// What kind of command a step ran, by its own words (E-1642, E-1643). It decides which failed commands leave something
// undone and which commands can make that good: `ls` that works does not make up for a `tar` that failed, and a failed
// `test -f report.csv` is an answer about the work, not a wrong turn. When in doubt a command does something.
import { lettersAway, splitCommand } from "../shared/command-text.ts";
import { TEST_COMMAND } from "../shared/exit-codes.ts";
import type { StepRecord } from "./agent.ts";
import { commandsOf, pipeExits } from "./code-modes.ts";

/** The words of a command and where its output goes: `>`, `>>`, `2>`, `&>` stand alone, quotes stay on the words. */
const TOKENS = /(?:(?<!\S)\d+|&)?(?:>>|>\||>&|<<<|<<|<&|<>|>|<)|(?:"[^"]*"|'[^']*'|[^\s"'<>])+/g;
/** Its words without quotes, and the files its output or its errors go to. */
function wordsOf(raw: string): { words: string[]; into: string[]; errors: string[] } {
  const tokens = (raw.match(TOKENS) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/s, "$2"));
  const words: string[] = [], into: string[] = [], errors: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!/^(?:\d+|&)?[<>]/.test(t)) { words.push(t); continue; }
    const to = tokens[++i] ?? "";
    if (/^(?:1|&)?(?:>>?|>\|)$/.test(t)) into.push(to); else if (/^\d+(?:>>?|>\|)$/.test(t)) errors.push(to);
  }
  return { words, into, errors };
}
/** Brackets, `if`s and loops: what in them ran is not plain to see. */
const GROUPED = /(?:^|[\s;&|])\{\s|(?<!\$)\(|(?:^|[;&|\n])\s*(?:if|for|foreach|while|until|case|select|switch|function)\s/i;
const hideQuoted = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => `'${"_".repeat(q.length - 2)}'`);

/** Programs that only read, and what makes one of them do more (undefined: nothing). */
const LOOKS = new Map<string, ((rest: string[]) => boolean) | undefined>([
  // "-v node" is what is left of "command -v node".
  ...("ls dir cat type head tail wc grep egrep fgrep findstr pwd cut tr nl tac rev comm stat file tree du df ps free uptime id basename dirname realpath readlink zipinfo which where whoami uname printenv jq -v "
    + "gci gc select-string sls test-path resolve-path gl measure-object select-object sort-object format-list format-table fl ft out-string").split(" ").map((n) => [n, undefined] as const),
  ["tree", (r) => r.includes("-o")],
  ["tar", (r) => !/^-?[a-z]*t[a-z]*$/i.test(r[0] ?? "") && !r.includes("--list")], // an archive that is listed
  ["unzip", (r) => !/^-[lztv]+$/i.test(r[0] ?? "")],
  ["gzip", (r) => !/^-[ltv]+$/.test(r[0] ?? "")],
  ["7z", (r) => r[0] !== "l" && r[0] !== "t"],
  ["find", (r) => r.some((w) => /^-(?:exec|ok|delete|fprint|fls)/.test(w))],
  ["rg", (r) => r.some((w) => w.startsWith("--pre"))],
  ["sort", (r) => r.some((w) => /^(?:-[A-Za-z]*o|--(?:output|compress))/.test(w))],
  ["uniq", (r) => r.filter((w) => w === "-" || !w.startsWith("-")).length > 1], // the second file is written
  ["date", (r) => r.some((w) => !w.startsWith("+"))],
  ["sed", (r) => r[0] !== "-n" || !/^\d+(?:,(?:\d+|\$))?p$/.test(r[1] ?? "") || r.slice(2).some((w) => w.startsWith("-"))],
  ["git", (r) => { const at = r[0] === "-C" ? 2 : 0; return !/^(?:status|log|diff|show|ls-files|rev-parse|blame|describe|shortlog|grep)$/.test(r[at] ?? "") || r.some((w) => /^(?:--output|--ext-diff|-O)/.test(w)); }],
]);
const SEARCHES = new Set(["grep", "egrep", "fgrep", "rg", "findstr"]);
const BESIDE = new Set(["cd", "pushd", "popd", "set-location", "echo", "printf", "true", "false", ":", "sleep", "write-output", "write-host"]);
const NOWHERE = /^(?:\/dev\/null|\$null|nul)$/i;
const reads = (name: string, rest: string[]): boolean => /^get-[a-z]+$/.test(name) || (rest.length === 1 && /^(?:--version|--help|-V|-v)$/.test(rest[0]!)) || (LOOKS.has(name) && !LOOKS.get(name)?.(rest));
/** Its exit code is the answer to a question about the work: whether a file is there, whether two are the same. */
const checks = (name: string, rest: string[]): boolean => name === "test" || name === "[" || name === "[[" || name === "diff" || name === "cmp"
  || (SEARCHES.has(name) && rest.some((w) => /^-[A-Za-z]*q|^--(?:quiet|silent)$/.test(w))) || (name === "jq" && rest.some((w) => /^-[A-Za-z]*e|^--exit-status$/.test(w)))
  || (name === "git" && rest.includes("diff") && rest.some((w) => /^--(?:exit-code|quiet|check)$/.test(w)));

export interface CommandKind {
  /** look: only reads. check: asks something about the work. test: runs tests, a typecheck or a build and does nothing else.
   *  talk: `cd` and `echo`, which show nothing. act: anything else. */
  kind: "look" | "check" | "test" | "talk" | "act";
  /** It ends in a search and nothing before it can have failed unseen: exit code 1 then means "not found". */
  search?: true;
}

export function kindOf(command: string): CommandKind {
  const { command: plain, texts, runs, quoted } = splitCommand(command, process.platform === "win32");
  if (texts.length || runs.length || quoted.length || GROUPED.test(hideQuoted(lettersAway(plain)))) return { kind: "act" };
  let looks = 0, asks = false, tests = false, silent = false, last = "";
  for (const { raw, words: bare } of commandsOf(command)) {
    if (!raw) continue;
    if (TEST_COMMAND.exec(bare)?.index === 0) { tests = true; continue; } // its log may go to a file
    const { words, into, errors } = wordsOf(raw), name = (words[0] ?? "").toLowerCase(), rest = words.slice(1);
    if (![...into, ...errors].every((f) => NOWHERE.test(f))) return { kind: "act" };
    if (BESIDE.has(name)) continue;
    last = name;
    silent ||= errors.length + into.length > 0;
    if (checks(name, rest)) asks = true;
    else if (reads(name, rest)) looks++;
    else return { kind: "act" };
  }
  if (tests || asks) return { kind: tests ? "test" : "check" };
  return looks ? { kind: "look", ...(SEARCHES.has(last) && (looks === 1 || !silent) ? { search: true as const } : {}) } : { kind: "talk" };
}

/** Commands of which passing tests show that nothing is missing any more: a run of the project's own code, a package, a folder. Not a build, an archive, a push, nor a file that was to be moved. */
export const TRIED = /^(?:node|python3?|py|ruby|php|java|deno|bun|tsx|ts-node|bash|sh|pwsh|npx|npm (?:install|i|ci|init|exec|pkg|start)|pnpm|yarn|pip3?|uv|poetry|mkdir|md|touch|chmod|sed|tee|new-item|set-content|add-content|out-file|\.{0,2}[\\/]\S+)(?=\s|$)/i;

/** What a command line does, one entry for each program it runs: the program and the word that says what of it ("npm test", "git push"). */
export function doings(command: string): string[] {
  const out: string[] = [];
  for (const { raw } of commandsOf(command)) {
    const { words } = wordsOf(raw), name = (words[0] ?? "").toLowerCase();
    if (!name || BESIDE.has(name) || checks(name, words.slice(1)) || reads(name, words.slice(1))) continue;
    out.push(words.slice(0, /^(?:run|-m|exec|x)$/.test(words[1] ?? "") ? 3 : 2).join(" "));
  }
  return out;
}

/** Whether all it runs is a program given in the line itself that writes nothing by its words: `node -e 'JSON.parse(readFileSync("a.json"))'`. */
export function onlyShows(command: string): boolean {
  const all = doings(command);
  return all.length > 0 && all.every((d) => /^(?:python3?|py|node|ruby|php)(?: -[a-z]*)?$/i.test(d)) && !/write|append|dump|rename|replace|copy|move|unlink|remove|delete|\brm|mkdir|save|truncate|exec|spawn|run\(|system|popen|>|open\([^)]*,\s*\\?["'][rbt]*[wax+]/i.test(command);
}

/** Cut off by the program behind it (a shell's, Node's and Python's code for that), by a time limit or a signal: no failure of what it did. */
const CUT_OFF: ReadonlySet<number> = new Set([141, 7, 120, 124, 137, 143]);
/** Programs that pass text on or fetch a page, unless they are told to write or to send. */
function passesOn(raw: string): boolean {
  const { words } = wordsOf(raw), name = (words[0] ?? "").toLowerCase(), rest = words.slice(1);
  if (/^(?:g?awk|sed|perl)$/.test(name)) return !rest.some((w) => /^(?:-[A-Za-z]*i|--in-place)/.test(w));
  if (/^(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name)) return !rest.some((w) => /^(?:-[A-Za-z]*[oOXdFT]|--(?:output|remote-name|request|data|json|form|upload|post|method))/.test(w));
  return name === "xargs" && rest.some((w) => SEARCHES.has(w));
}
/**
 * Whether what a piped line did worked, where the line's own exit code does not say it (E-1643): false for
 * `git commit -m x | tail -1` when git failed, true for `git push 2>&1 | grep -i error` when only the search found nothing.
 */
export function pipeWorked(s: StepRecord): boolean | undefined {
  const all = pipeExits(s);
  const did = all.filter(({ words, raw }) => TEST_COMMAND.exec(words)?.index !== 0 && doings(raw).length > 0 && !onlyShows(raw) && !passesOn(raw));
  if (did.some(({ code }) => code !== 0 && !CUT_OFF.has(code))) return false;
  const last = all.find((p) => p.last);
  return did.length && last?.code === 1 && SEARCHES.has((last.raw.split(/\s/)[0] ?? "").toLowerCase()) ? true : undefined;
}

/**
 * What a command that failed was about: the files its output was to go to, else the names it gives to a program that does one
 * plain thing (`tar czf out.tgz dist`, `curl -o a.svg URL`). Empty for a script or a build, whose names say nothing of what it does.
 */
export function objectsOf(command: string): string[] {
  const into: string[] = [], named: string[] = [];
  let plain = true;
  for (const { raw } of commandsOf(command)) {
    const { words, into: to } = wordsOf(raw), name = (words[0] ?? "").toLowerCase(), rest = words.slice(1);
    into.push(...to.filter((f) => f && !NOWHERE.test(f)));
    if (!name || BESIDE.has(name) || checks(name, rest) || reads(name, rest) || /^(?:mkdir|md)$/.test(name)) continue;
    if (!/^(?:tar|zip|unzip|gzip|gunzip|7z|curl|wget|cp|mv|ln|copy|move|scp|rsync|git|copy-item|move-item|compress-archive|expand-archive|invoke-webrequest|iwr)$/.test(name)) plain = false;
    named.push(...rest.filter((w) => !/^-/.test(w)));
  }
  const last = (w: string) => w.replace(/[\\/]+$/, "").split(/[\\/]/).pop()!.toLowerCase();
  return [...new Set([...(filesChangedBy(command) ?? []), ...(into.length ? into : plain ? named : [])].map(last))].filter((w) => w.length > 1);
}

/** What a program given in the line itself writes: `open("a.json", "w")`, `writeFileSync("a.json", ...)`. */
const WRITTEN_BY_CODE = /\bopen\(\s*\\?["']([^"'\\]+)\\?["']\s*,\s*\\?["'][wax]|\bwriteFile(?:Sync)?\(\s*\\?["'`]([^"'`\\]+)|\bPath\(\s*\\?["']([^"'\\]+)\\?["']\)\.write_/g;
/**
 * The files that a command line changes, when that is all it does (`jq ... a.json > b && mv b a.json`, `sed -i ... a.json`): a file
 * tool can do the same. Undefined for any other: what a script, a build or an archive was to do no change of a file makes good.
 */
export function filesChangedBy(command: string): string[] | undefined {
  const files = new Set<string>();
  for (const { raw } of commandsOf(command)) {
    const { words, into } = wordsOf(raw), name = (words[0] ?? "").toLowerCase(), rest = words.slice(1), named = rest.filter((w) => !w.startsWith("-"));
    for (const f of into) if (!NOWHERE.test(f) && f) files.add(f);
    if (!name || BESIDE.has(name) || checks(name, rest) || reads(name, rest) || /^(?:mkdir|md|rm|del|remove-item|chmod)$/.test(name)) continue;
    if (/^(?:mv|move|move-item|cp|copy|copy-item)$/.test(name) && named.length === 2) { if (/^m/.test(name)) files.delete(named[0]!); files.add(named[1]!); }
    else if (/^(?:tee|touch|set-content|add-content|out-file)$/.test(name) && named.length) files.add(named[0]!);
    else if (name === "sed" && rest.some((w) => /^(?:-[a-zA-Z]*i|--in-place)/.test(w))) for (const f of named.slice(rest.some((w) => /^-e/.test(w)) ? 0 : 1)) files.add(f);
    else if (/^(?:python3?|py|node)$/.test(name) && /^-[ec]?$/.test(rest[0] ?? "-")) {
      const written = [...command.matchAll(WRITTEN_BY_CODE)].map((m) => m[1] ?? m[2] ?? m[3]!);
      if (!written.length) return undefined;
      for (const f of written) files.add(f);
    } else if (!(/^(?:sed|awk|perl)$/.test(name) && into.length)) return undefined;
  }
  return files.size ? [...files] : undefined;
}
