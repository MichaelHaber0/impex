// What kind of command a step ran, by its own words (E-1642, E-1643). It decides which failed commands leave something
// undone and which commands can make that good: `ls` that works does not make up for a `tar` that failed, and a failed
// `test -f report.csv` is an answer about the work, not a wrong turn. When in doubt a command does something.
import { lettersAway, splitCommand } from "../shared/command-text.ts";
import { TEST_COMMAND } from "../shared/exit-codes.ts";
import { commandsOf } from "./code-modes.ts";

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
  ...("ls dir cat type head tail wc grep egrep fgrep findstr pwd cut tr nl tac rev comm stat file tree du df ps free uptime id basename dirname realpath readlink which where whoami uname printenv jq -v "
    + "gci gc select-string sls test-path resolve-path gl measure-object select-object sort-object format-list format-table fl ft out-string").split(" ").map((n) => [n, undefined] as const),
  ["tree", (r) => r.includes("-o")],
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

/** Commands of which passing tests show that nothing is missing any more: a run of the project's own code, a package, a folder. Not a build, an archive, a push. */
export const TRIED = /^(?:node|python3?|py|ruby|php|java|deno|bun|tsx|ts-node|bash|sh|pwsh|npx|npm (?:install|i|ci|init|exec|pkg|start)|pnpm|yarn|pip3?|uv|poetry|mkdir|md|cp|mv|rm|rmdir|touch|chmod|ln|sed|tee|copy|move|del|new-item|copy-item|move-item|remove-item|set-content|add-content|out-file|\.{0,2}[\\/]\S+)(?=\s|$)/i;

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
