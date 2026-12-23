// What counts as third-party text on this computer (ADR-0086). The injection guard (READ.md §7) makes a task that
// has read third-party text ask Michael before every further action. It used to treat every command's output and
// every file outside IMPEX's own source as third-party, so in any coding task the first `shell` call made every
// later one ask: 126 shell questions in 250 tasks at autonomy "full". Michael, 2026-12-01: "IMPEX decides, IMPEX
// does, no asking me."
// The guard stays for what really comes from others: the web, email, connectors, the screen, the clipboard,
// sub-agent reports, and here: commands that fetch from the network, programs this file does not know, and files in
// the places where other people's text lands (including a repository cloned from someone else).
// Commands are judged by an allow-list (E-03): a command is Michael's own computer only when every program in it is
// one known to work locally (with its arguments), a script it runs uses no network, and it does not work in someone
// else's place. Anything else, a program this file has never heard of included, counts as third-party.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { jsonFile, type JsonFile } from "../../shared/json-store.ts";
import { carriedIn, filledIn, handedOn, ranInText, splitCommand, unfilled, type CarriedText, type SplitCommand } from "../../shared/command-text.ts";
import { markScratch, nobodyElses, ownScratch, watchScratch, type NamedFile } from "./scratch.ts";

const LANDS_HERE = /(?:^|\/)(?:downloads?|node_modules|site-packages|\.git|attachments?|screenshots)(?:\/|$)/i;
const CLONES = /(?:^|\/)workspace\/repos(?:\/|$)/i;
// The system's temporary folders, where browsers, mail and installers put what they fetch (E-326). A folder that is
// merely named tmp or temp inside a project is the project's own.
const TEMP_ROOTS = /^(?:\/tmp|\/var\/tmp|\/private\/tmp|\/private\/var\/folders|\/var\/folders|\/dev\/shm)(?:\/|$)|^[a-z]:\/(?:windows\/temp|temp|tmp)(?:\/|$)|\/appdata\/local\/temp(?:\/|$)/i;

const slashed = (p: string) => p.replace(/\\/g, "/").replace(/(.)\/+$/, "$1");
let ownPlaces: string[] = [];
/** IMPEX's own folders (its program and its workspace): wherever they are, their parents' names say nothing about them (E-326). The app sets them once at start. */
export function setOwnPlaces(places: readonly string[]): void {
  ownPlaces = places.map((p) => slashed(/^(?:[A-Za-z]:)?[\\/]/.test(p) ? p : path.resolve(p)).toLowerCase());
}

/** What follows IMPEX's own folder that holds this absolute path, or undefined outside them. */
function insideOwnPlace(p: string): string | undefined {
  const lower = p.toLowerCase();
  let best: string | undefined;
  for (const root of ownPlaces) {
    if (lower === root || lower.startsWith(root.endsWith("/") ? root : `${root}/`)) if (best === undefined || root.length < best.length) best = root;
  }
  return best === undefined ? undefined : p.slice(best.length);
}

function inSystemTemp(p: string): boolean {
  if (TEMP_ROOTS.test(p)) return true;
  const t = slashed(os.tmpdir()).toLowerCase();
  const lower = p.toLowerCase();
  return t.length > 3 && (lower === t || lower.startsWith(`${t}/`));
}

// Files IMPEX wrote in a task that had read outside text (E-1290): what is in them may be somebody else's words, so
// reading one later counts as outside text again. Without this, a document saved after reading a web page came back as
// the owner's own. The newest MAX_CARRIERS paths are kept, in `data/outside-text.json`.
const MAX_CARRIERS = 2_000;
let carriers = new Set<string>();
let carriersFile: JsonFile<string[]> | undefined;
const carrierKey = (p: string) => slashed(path.resolve(p)).toLowerCase();

/** Where the list is kept between runs. The app sets it once at start; without it the list lasts as long as the process. */
export function keepCarriersIn(file: string | undefined): void {
  carriersFile = file === undefined ? undefined : jsonFile<string[]>(file, {
    parse: (d) => { if (!Array.isArray(d)) throw new Error("not a list"); return d.filter((x): x is string => typeof x === "string"); },
    empty: () => [],
  });
  carriers = new Set(carriersFile?.read() ?? []);
}

/** A tool wrote this file: marked when the task had read outside text, unmarked when a clean task wrote it anew. */
export function noteWritten(file: string, tainted: boolean | undefined): void {
  const k = carrierKey(file);
  if (tainted ? carriers.has(k) : !carriers.has(k)) return;
  if (tainted) carriers.add(k); else carriers.delete(k);
  while (carriers.size > MAX_CARRIERS) carriers.delete(carriers.values().next().value as string);
  try { carriersFile?.write([...carriers]); } catch { /* the mark holds in this process, and the next write saves it */ }
}

/** A command that names one of those files, by its path or its bare name. */
function namesCarrier(command: string): boolean {
  if (!carriers.size) return false;
  const c = command.toLowerCase();
  return [...carriers].some((k) => c.includes(path.posix.basename(k)));
}

/** Whether text written by others lands at this path; "temp" for the system's temporary folders, where a task's own scratch files are too. */
function landing(p: string): "others" | "temp" | undefined {
  const s = slashed(p);
  if (CLONES.test(s) || (carriers.size > 0 && carriers.has(carrierKey(p)))) return "others";
  const rest = insideOwnPlace(s);
  if (rest !== undefined) return LANDS_HERE.test(rest) ? "others" : undefined;
  return LANDS_HERE.test(s) ? "others" : inSystemTemp(s) ? "temp" : undefined;
}

/** A path where text written by others lands: downloads, dependencies, cloned repositories, the system's temporary folders, attachments. */
export function thirdPartyPath(p: string): boolean {
  const where = landing(p);
  return where === "others" || (where === "temp" && !ownScratch(p));
}

// The temporary folder by its variable: `$TMPDIR/x`, `${TMPDIR:-/tmp}/x`, `$env:TEMP\x`, `%TEMP%\x` (E-1547). `$tmp` is a script's own name.
const TEMP_NAME = /^(?:\$TMPDIR|\$\{TMPDIR(?::?-[^}]*)?\}|\$[Ee][Nn][Vv]:[Tt][Ee]?[Mm][Pp]|%TE?MP%)(?=[\\/]|$)/;
const tempNamed = (w: string): string => w.replace(TEMP_NAME, () => os.tmpdir());
/** `"$TMPDIR"/x` is `"$TMPDIR/x"`. */
const joinTempName = (command: string): string => command.replace(/"(\$\{?TMPDIR[^"\s]*)"(?=\/)/g, "$1");

/** An escaped quote (a letter of its own, see command-text.ts) ends a path like a plain one: `bash -c "cat \"/tmp/x\""`. */
const PATH_WORD = /[^\s"'`;|&<>()=,\ue000-\ue07f]+/g;
const QUOTE = /["'`\ue022\ue027\ue060]/;
const isUrl = (w: string): boolean => /^[a-z][\w+.-]*:\/\//i.test(w);

/** Whether `at` is inside a `quote` that opened before it. */
function insideQuote(text: string, at: number, quote: string): boolean {
  let open: string | undefined;
  for (let k = 0; k < at; k++) if (open === undefined ? /["']/.test(text[k]!) : text[k] === open) open = open === undefined ? text[k] : undefined;
  return open === quote;
}

/**
 * The file that the path word at `i`..`j` names, when that word is surely all of its name. A part of one (`"/tmp/my file"`,
 * `'/tmp/a' + name`, `/tmp/a,b`, `/tmp/*.txt`) says nothing about whose file it is.
 */
function fileNamed(text: string, i: number, j: number): string | undefined {
  const name = tempNamed(text.slice(i, j)).replace(/(.):+$/, "$1"); // "reading /tmp/x.json:"
  if (!path.isAbsolute(name) || /[*?[\]{}$%:]/.test(name.replace(/^[A-Za-z]:/, "")) || (name.includes("\\") && process.platform !== "win32")) return undefined;
  const before = text[i - 1] ?? " ";
  const after = text[j] ?? " ";
  if (!QUOTE.test(before)) return /[\s;|&<>)]/.test(after) || (/["']/.test(after) && insideQuote(text, i, after)) ? name : undefined;
  // All of a string, and the string joined to nothing: not `a'/tmp/x'`, `'/tmp/a'"b"` or `'/tmp/a' + name`.
  const ends = (c: string) => /[\s([{,=:<>|&;)\]}]/.test(c) || (/["']/.test(c) && c !== before && insideQuote(text, i - 1, c));
  const joined = /^\s*(?:\+|%|\.\.?\s*["'$\w(])/.test(text.slice(j + 1, j + 40));
  return after === before && ends(text[i - 2] ?? " ") && ends(text[j + 1] ?? " ") && !joined ? name : undefined;
}

/** The folder of `/tmp/w/*.txt`: such a word is judged by it. */
function globFolder(w: string): string | undefined {
  const s = process.platform === "win32" ? w.replace(/\\/g, "/") : w;
  return s.includes("*") && !/(?:^|\/)\.\.(?:\/|$)/.test(s) ? /^([^*?[\]{}$]*\/)[^{}$]*$/.exec(s)?.[1] : undefined;
}

// What a search leaves out is not read (E-1546): `find . -not -path "*/node_modules/*"` was taken for a look into node_modules.
// A word that runs a command (`"$(cat file)"`) is not left out.
const WORD = "(?:\"(?:[^\"$`]|\\$(?!\\())*\"|'[^']*'|(?:[^\\s;|&()$`]|\\$(?!\\())+)";
/** Every name of a folder: `rm` tells which folders it left there. */
const ALL_OF_IT = "(?:[^\\s;|&()]*[\\\\/\"'])?\\*(?:\\.\\*)?[\"']?(?=[\\s;|&()]|$)";
const LEFT_OUT = [
  new RegExp(String.raw`(?<=\s)(?:-not|\\?!)\s+-i?(?:path|name|wholename|regex)\s+${WORD}`, "g"),
  new RegExp(String.raw`(?<=\s)-i?(?:path|name|wholename)\s+${WORD}(?:\s+-o\s+-i?(?:path|name|wholename)\s+${WORD})*\s+(?:(?:\ue029|\\?\))\s+)?-prune(?=\s|$)`, "g"),
  new RegExp(String.raw`(?<=\s)--(?:exclude|exclude-dir|ignore|ignore-dir)(?:=|\s+)${WORD}`, "g"),
  new RegExp(String.raw`(?<=\s)(?:-g|--i?glob)(?:=|\s*)(?:"![^"]*"|'![^']*'|![^\s;|&()]+)`, "g"),
  new RegExp(String.raw`\b[ef]?grep\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*v[A-Za-z]*\s+(?:-[A-Za-z]+\s+)*${WORD}`, "g"),
  new RegExp(String.raw`(?<=\s)-(?:Exclude|c?notmatch|c?notlike)\s+${WORD}(?:\s*,\s*${WORD})*`, "gi"),
  // `./node_modules/.bin/vitest` is `npx vitest`: judged by the program's name.
  /(?<=^|[\n;|&(])[ \t]*(?:\.[\\/])?node_modules[\\/]\.bin[\\/](?=[\w.-]+(?:[\s;|&)]|$))/g,
  // Its own name says nothing: `echo $env:TEMP`.
  /(?<=^|[\n;])[ \t]*(?:(?:echo|Write-Output|Write-Host)[ \t]+)?(["']?)(?:\$env:(?:TEMP|TMP)|\$\{?TMPDIR\}?|%TE?MP%)\1[ \t]*(?=$|[\n;])/gi,
  // Nor is what it only removes or makes (E-1547).
  new RegExp(String.raw`(?<=^|[\n;|&(])[ \t]*(?:(?:then|else|do|sudo)[ \t]+)*(?:rm|rmdir|unlink|mkdir|touch|Remove-Item)(?=[ \t])(?:[ \t]+(?!-[A-Za-uw-z]*v|--verbose|${ALL_OF_IT})${WORD}(?=[\s;|&()]|$))+`, "gi"),
];

/** A word of a command that names a path where others' text lands. */
function namesThirdPartyPath(given: string): boolean {
  let command = joinTempName(given);
  for (const out of LEFT_OUT) command = command.replace(out, " ");
  for (const m of command.matchAll(PATH_WORD)) {
    const w = tempNamed(m[0]);
    if (!/[\\/]/.test(w) || isUrl(w)) continue;
    const where = landing(w);
    if (where === undefined) continue;
    const named = where === "temp" ? fileNamed(command, m.index, m.index + m[0].length) ?? globFolder(w) : undefined;
    if (named === undefined || !ownScratch(named)) return true;
  }
  return false;
}

/** From inside a temporary folder (`cd /tmp/w && cat ../mail.txt`) `..` may lead to somebody else's file. */
function climbsOut(text: string, ctx: Ctx): boolean {
  if (!ctx.temps.size || !text.includes("..")) return false;
  return [...text.matchAll(PATH_WORD)].some(([w]) => /(?:^|[\\/{])\.\.(?:[\\/}]|$)/.test(w) && !path.isAbsolute(w)
    && (ctx.temps.has(UNKNOWN) || /[$%*?[{]/.test(w) || [...ctx.temps].some((d) => thirdPartyPath(path.resolve(d, w)))));
}
/** `cd "$D"`, in a command that names or makes a temporary folder. */
const UNKNOWN = "?";

/** The word at `i`..`j` is what the command empties or removes: `> file`, `| tee file`, `rm -f file`, `Set-Content file`. */
function emptiesIt(text: string, i: number, j: number): boolean {
  const before = text.slice(Math.max(0, i - 300), i);
  return /(?<![<>&\d=-])(?:&|\d)?>\|?[ \t]*["']?$/.test(before)
    || /(?:^|[\n;|&(){}])[ \t]*(?:sudo[ \t]+)?(?:tee[ \t]+["']?|(?:rm|rmdir|unlink|Remove-Item)[ \t][^\n;|&(){}]*)$/i.test(before)
    || (/\b(?:Set-Content|Out-File)[ \t]+(?:-(?:Literal|File)?Path[ \t]+)?["']?$/i.test(before) && !/^[^\n;|]*[ \t]-Append\b/i.test(text.slice(j, j + 300)));
}

/**
 * Nothing that stands before it decides whether it runs: no branch or loop is open, and only what does not fail comes before
 * an `&&`. `false && echo new > file; cat file` shows what was there.
 */
function surelyRuns(before: string): boolean {
  const plain = before.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "_");
  const count = (r: RegExp): number => plain.match(r)?.length ?? 0;
  if (count(/\b(?:if|case|do)\b/g) !== count(/\b(?:fi|esac|done)\b/g) || count(/\(/g) !== count(/\)/g) || count(/\{/g) !== count(/\}/g)) return false;
  const steps = plain.slice(Math.max(plain.lastIndexOf(";"), plain.lastIndexOf("\n")) + 1);
  return !steps.includes("||") && steps.split("&&").slice(0, -1).every((s) => /^\s*(?:mkdir|cd|pushd|echo|printf|export|set|umask|rm|touch|true|:|cat|tee|New-Item|Set-Location)(?=\s|$)/i.test(s));
}

// Time passes here, in which somebody else can put a file there or add to it.
const PAUSE = /\b(?:sleep|settimeout|setinterval|inotifywait|watch(?:file)?)\b|\btail\s+-\w*f/i;
const LOOP = /\b(?:while|until)\b/i;
/** The part that only looks at a file: `cat file`, `[ -f file ]`, `existsSync("file")`. */
const LOOKS = /(?:(?:^|[\n;|&(){}])[ \t]*(?:(?:if|then|else|do)[ \t]+)?(?:cat|head|tail|less|more|wc|grep|ls|stat|find|test|\[|type|gc|get-content|test-path)[ \t][^\n;|&(){}]*|\bexists\w*\(["']?)$/i;

/** What a command first does with the file named at `i`..`j`. */
function firstUse(text: string, i: number, j: number): { emptied: boolean; awaited: boolean } {
  const before = text.slice(0, i);
  const waitsAfter = PAUSE.test(text.slice(j)) || LOOP.test(text.slice(j));
  if (emptiesIt(text, i, j)) {
    const sure = surelyRuns(before);
    return { emptied: sure && !waitsAfter, awaited: !sure && waitsAfter };
  }
  if (/>>[ \t]*["']?$/.test(before)) return { emptied: false, awaited: false }; // the command itself makes it here
  return { emptied: false, awaited: PAUSE.test(before) || LOOP.test(before.slice(before.lastIndexOf("\n") + 1)) || (waitsAfter && LOOKS.test(before)) };
}

const MAX_NAMED = 100;

/** The files in a temporary folder that a command names, and what it first does with each. */
function scratchNamedIn(command: string, powershell: boolean): NamedFile[] {
  let { command: line, texts } = splitCommand(command, powershell);
  if (texts.some((t) => !t.closed)) [line, texts] = [command, []];
  const out = new Map<string, NamedFile>();
  for (const [n, text] of [joinTempName(line), ...texts.map((t) => t.body)].entries()) {
    for (const m of text.matchAll(PATH_WORD)) {
      const end = m.index + m[0].length;
      const named = landing(tempNamed(m[0])) === "temp" ? fileNamed(text, m.index, end) : undefined;
      if (named === undefined) continue;
      const file = path.resolve(named);
      const known = out.get(file);
      if (known && n === 0) continue;
      const use = firstUse(text, m.index, end);
      // A script that is given to a program may read the file before the command empties it.
      if (known) [known.emptied, known.awaited] = [false, known.awaited || use.awaited];
      else if (out.size < MAX_NAMED) out.set(file, { file, emptied: use.emptied && n === 0, awaited: use.awaited });
    }
  }
  return [...out.values()];
}

/**
 * Runs a command and remembers what it left in the system's temporary folder (E-1547): the task's own, unless the command or
 * the task brought outside text. That is judged after the run by `commandIsThirdParty`, as the agent does.
 */
export async function keepingScratch<T>(command: string, cwd: string | undefined, ctx: { tainted?: boolean }, run: () => Promise<T>, o: TrustOptions = {}): Promise<T> {
  const tainted = Boolean(ctx.tainted);
  const watch = watchScratch(scratchNamedIn(command, (o.platform ?? process.platform) === "win32"));
  try {
    return await run();
  } finally {
    watch.settle(() => !tainted && !ctx.tainted && !commandIsThirdParty(command, cwd, o));
  }
}

/** The same for a file tool that writes `file` and makes the folders it needs. `whole`: nothing of what was there before is left in it. */
export function writingScratch<T>(file: string, ctx: { tainted?: boolean }, whole: boolean, write: () => T): T {
  if (landing(file) !== "temp") return write();
  const own = !ctx.tainted && (whole || nobodyElses(file));
  let made: string | undefined;
  for (let d = path.dirname(file); landing(d) === "temp" && !fs.existsSync(d); d = path.dirname(d)) made = d;
  const out = write();
  markScratch(file, own);
  if (made !== undefined) markScratch(made, own);
  return out;
}

const FETCHES = /(?:^|[\s;|&(`"'])(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|gh|ssh|scp|sftp|ftp|nc|ncat|telnet|lynx|w3m|aria2c|yt-dlp)(?:\.exe)?(?=\s|$)|\bgit\s+(?:clone|pull|fetch|push|submodule|ls-remote)\b|https?:\/\/|\b(?:WebClient|DownloadString|DownloadFile|HttpClient|urllib|urlopen)\b|requests\.(?:get|post)\(|\bfetch\(/i;

/** A command whose output can carry text from the network (it downloads, or talks to another machine). */
export function fetchesRemote(command: string): boolean {
  return FETCHES.test(command);
}

/** Program code that talks to the network: a script, `node -e` or `python -c` with this in it fetches. */
const NETWORK_CODE = new RegExp([
  String.raw`\bfetch\s*\(`,
  String.raw`\b(?:axios|superagent|node-fetch|undici|XMLHttpRequest|WebSocket|EventSource)\b`,
  String.raw`\brequire\s*\(\s*["'](?:node:)?(?:https?|http2|net|tls|dgram|dns|got|ky|axios|ws)["']\s*\)`,
  String.raw`\bfrom\s+["'](?:node:)?(?:https?|http2|net|tls|dgram|dns|got|ky|axios|ws)["']`,
  String.raw`\bimport\s+(?:[\w.]+\s*,\s*)*(?:requests|httpx|aiohttp|urllib3?|urllib\.request|socket|http\.client|ftplib|smtplib|imaplib|poplib|websockets?|paramiko|selenium|playwright)\b`,
  String.raw`\bfrom\s+(?:requests|httpx|aiohttp|urllib3?|urllib\.request|urllib|socket|http\.client|ftplib|smtplib|imaplib|poplib|websockets?|paramiko|selenium|playwright|bs4)\b`,
  String.raw`\b(?:urlopen|urlretrieve)\b`,
  String.raw`\b(?:Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|Net\.WebClient|HttpClient|DownloadString|DownloadFile)\b`,
  String.raw`(?:^|[\s;|&(\x60"'])(?:curl|wget|ssh|scp|nc)(?=\s)`,
].join("|"), "i");

// Programs whose output is what is on this computer, whatever their arguments (a URL or a fetching program inside
// them is caught by FETCHES on the whole command). Lower case, without .exe.
const LOCAL = new Set([
  // files and text (POSIX and cmd)
  "ls", "dir", "cat", "type", "head", "tail", "more", "less", "wc", "grep", "egrep", "fgrep", "rg", "findstr", "find", "fd",
  "echo", "printf", "pwd", "cd", "chdir", "pushd", "popd", "mkdir", "md", "rmdir", "rd", "rm", "del", "erase", "cp", "copy",
  "xcopy", "robocopy", "mv", "move", "ren", "rename", "touch", "chmod", "chown", "ln", "sort", "uniq", "cut", "tr", "sed", "awk",
  "diff", "cmp", "comm", "file", "stat", "du", "df", "tree", "basename", "dirname", "realpath", "readlink", "tee", "xargs",
  "which", "where", "whoami", "hostname", "date", "printenv", "true", "false", "test", "[", "[[", "sleep", "read", "set",
  "export", "unset", "source", "exit", "clear", "cls", "ver", "attrib", "icacls", "fc", "clip", "tar", "zip", "unzip", "gzip",
  "gunzip", "7z", "jq", "yq", "column", "nl", "seq", "md5sum", "sha256sum", "sha1sum", "certutil", "base64", "iconv", "dos2unix",
  "mktemp", "tac", "rev", "paste", "fold", "od", "xxd", "hexdump", "strings", "expr", "bc", "shasum", "cksum", "truncate", ":", "umask", "ulimit", "shift", "shopt",
  "uuidgen", "yes", "tput", "split", "join", "jobs", "disown", "history", "hash",
  // processes and the machine itself
  "ps", "kill", "pkill", "killall", "top", "htop", "free", "uptime", "uname", "id", "groups", "nproc", "lscpu", "lsblk",
  "systemctl", "journalctl", "tasklist", "taskkill", "systeminfo", "ipconfig", "ifconfig", "ip", "ss", "netstat", "lsof",
  "wmic", "reg", "sc", "nvidia-smi", "timeout", "wait",
  // editors and windows
  "code", "notepad", "explorer", "nano", "vim", "vi",
  // build, test and lint tools that read the project
  "tsc", "eslint", "prettier", "biome", "jest", "vitest", "mocha", "ava", "c8", "nyc", "pytest", "mypy", "ruff", "black",
  "flake8", "pylint", "isort", "pyright", "make", "cmake", "ninja", "meson", "gcc", "g++", "cc", "clang", "clang++", "javac",
  "rustc", "rustfmt", "gofmt", "msbuild", "vite", "webpack", "rollup", "esbuild", "parcel", "next", "nuxt", "astro",
  "svelte-kit", "stylelint", "rimraf", "del-cli", "shx", "tsup", "tsdx", "babel", "swc", "jasmine", "karma", "pip-audit",
  // PowerShell cmdlets and their aliases that work on this computer
  "get-childitem", "gci", "get-content", "gc", "set-content", "sc", "add-content", "ac", "out-file", "select-string", "sls",
  "get-item", "gi", "get-itemproperty", "gp", "test-path", "new-item", "ni", "remove-item", "ri", "copy-item", "cpi",
  "move-item", "mi", "rename-item", "rni", "set-location", "sl", "get-location", "gl", "push-location", "pop-location",
  "resolve-path", "rvpa", "split-path", "join-path", "write-output", "write", "write-host", "write-error", "write-warning",
  "write-verbose", "out-host", "out-null", "out-string", "measure-object", "measure", "sort-object", "select-object",
  "select", "where-object", "where", "?", "foreach-object", "%", "format-table", "ft", "format-list", "fl", "format-wide",
  "group-object", "group", "compare-object", "tee-object", "get-process", "gps", "stop-process", "spps", "get-service",
  "get-date", "get-command", "gcm", "get-help", "get-member", "gm", "get-filehash", "compress-archive", "expand-archive",
  "convertto-json", "convertfrom-json", "convertto-csv", "convertfrom-csv", "import-csv", "export-csv", "get-acl",
  "get-psdrive", "get-volume", "get-ciminstance", "get-computerinfo", "start-sleep", "get-variable", "set-variable",
  "new-object", "get-random", "get-uptime", "clear-host", "get-hotfix", "get-netipaddress", "get-history", "get-alias",
  "measure-command", "wait-job", "receive-job", "remove-job", "stop-job", "get-job", "get-nettcpconnection",
  "set-strictmode", "get-executionpolicy", "unblock-file", "get-itemchilditem", "out-gridview", "get-culture",
]);

// Package managers and registries: what they print can come from a package's author (install scripts, notices, the
// registry). Only the subcommands listed here keep a command local; any other subcommand is third-party.
const PM_LOCAL: Record<string, Set<string>> = {
  npm: new Set(["test", "t", "tst", "run", "run-script", "rum", "urn", "start", "stop", "restart", "ls", "list", "ll", "la", "version", "-v", "--version", "help", "prefix", "root", "config", "pack", "prune", "rebuild", "explain", "why", "pkg"]),
  pnpm: new Set(["test", "t", "run", "start", "ls", "list", "why", "-v", "--version", "help", "exec", "root", "prune", "rebuild", "store"]),
  yarn: new Set(["test", "run", "start", "list", "why", "-v", "--version", "help", "exec", "bin", "workspaces", "workspace"]),
  bun: new Set(["test", "run", "--version", "-v", "pm", "build"]),
  cargo: new Set(["build", "b", "check", "c", "test", "t", "run", "r", "fmt", "clippy", "doc", "bench", "clean", "tree", "metadata", "--version", "-V"]),
  go: new Set(["build", "test", "vet", "fmt", "run", "list", "env", "version", "doc", "tool", "generate", "clean"]),
  dotnet: new Set(["build", "test", "run", "format", "clean", "--version", "--info", "--list-sdks", "--list-runtimes", "sln", "publish", "pack", "msbuild", "watch"]),
  mvn: new Set(["-o", "--offline"]),
  gradle: new Set(["--offline"]),
  deno: new Set(["run", "test", "fmt", "lint", "check", "task", "bench", "doc", "info", "--version", "-v", "repl", "eval"]),
};
// What follows a package manager's own name when it runs one of the package's scripts (`yarn build`, `bun dev`).
const RUNS_SCRIPTS = new Set(["npm", "pnpm", "yarn", "bun"]);
const PY_MODULES = new Set(["pytest", "unittest", "venv", "py_compile", "compileall", "json.tool", "mypy", "black", "ruff", "flake8", "pylint", "isort", "doctest", "timeit", "cprofile", "pdb", "tabnanny", "pydoc", "pyright", "coverage", "this", "platform", "sysconfig", "site"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "fish", "powershell", "pwsh", "cmd"]);
const INTERPRETERS = new Set(["node", "nodejs", "tsx", "ts-node", "python", "python3", "py", "ruby", "perl", "php", "lua", "rscript"]);
const WRAPPERS = new Set(["sudo", "time", "nohup", "exec", "command", "builtin", "env", "call", "cross-env", "dotenv", "nice", "ionice", "stdbuf", "start-process"]);
const SCRIPT_EXT = /\.(?:sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|mts|cts|rb|pl|php)$/i;
const SHELL_SCRIPT = /\.(?:sh|bash|zsh|ps1|psm1|bat|cmd)$/i;
const KEYWORD_SKIP = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "-not", "elseif", "try", "finally", "begin", "process", "end", "time"]);
const KEYWORD_HEADER = new Set(["for", "foreach", "case", "esac", "function", "param", "switch", "default", "fi", "done", "in", "return", "break", "continue", "catch", "trap", "local", "declare", "typeset", "readonly", "let", "eval"]);
/** What follows a value in brackets is no command: `(Get-Content a.txt) -replace "a", "b"`. */
const PS_OPERATOR = /^-(?:[ci]?(?:replace|split|eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin)|join|is|isnot|as|f|and|or|xor|not|band|bor|bxor|shl|shr)$/i;
const MAX_DEPTH = 3;

export interface TrustOptions {
  /** Whose shell the command is written for: PowerShell on "win32", bash elsewhere. Default: this computer. */
  platform?: NodeJS.Platform;
  /** Reads a small text file; undefined when it is missing, too large or unreadable (tests inject it). */
  read?: (file: string) => string | undefined;
  /** Git account names whose repositories are Michael's. Default: the owner of IMPEX's own repository plus IMPEX_OWN_GIT_OWNERS. */
  ownOwners?: string[];
}

const readSmall = (file: string): string | undefined => {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 512_000) return undefined;
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

// IMPEX's own repository root: this file is src/tools/builtin/trust.ts.
const SELF_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
let defaultOwners: string[] | undefined;
let configuredOwners: string[] = [];
/** The extra own Git accounts from IMPEX_OWN_GIT_OWNERS, read by `loadConfig`; the app sets them once at start. */
export function setOwnGitOwners(owners: readonly string[]): void {
  configuredOwners = owners.map((o) => o.toLowerCase());
  defaultOwners = undefined;
}
function ownOwnersDefault(): string[] {
  if (!defaultOwners) {
    const fromEnv = configuredOwners;
    const self = repoRemotes(SELF_ROOT, readSmall)?.map(ownerOf).filter((o): o is string => Boolean(o)) ?? [];
    defaultOwners = [...new Set([...fromEnv, ...self])];
  }
  return defaultOwners;
}

/** The account a remote URL belongs to (`github.com/<owner>/<repo>`), or undefined for a local path. */
export function ownerOf(url: string): string | undefined {
  const u = url.trim();
  let p: string;
  const scp = /^[\w.-]+@[\w.-]+:(.+)$/.exec(u);
  if (scp) p = scp[1]!;
  else if (/^[a-z][\w+.-]*:\/\//i.test(u)) {
    if (/^file:/i.test(u)) return undefined;
    try { p = new URL(u).pathname; } catch { return "?"; }
  } else return undefined; // a folder on this computer
  const parts = p.split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2]!.toLowerCase() : "?";
}

/** The remote URLs of the repository holding `dir`; undefined when `dir` is in no repository. */
function repoRemotes(dir: string, read: (f: string) => string | undefined): string[] | undefined {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    let config = read(path.join(d, ".git", "config"));
    if (config === undefined) {
      const link = /^gitdir:\s*(.+)$/m.exec(read(path.join(d, ".git")) ?? "");
      if (link) {
        const gd = path.resolve(d, link[1]!.trim());
        const common = read(path.join(gd, "commondir"))?.trim();
        config = read(path.join(common ? path.resolve(gd, common) : gd, "config")) ?? "";
      }
    }
    if (config !== undefined) return [...config.matchAll(/^\s*url\s*=\s*(.+?)\s*$/gm)].map((m) => m[1]!);
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

/** Inside a git repository cloned from someone else's account: its files and history are their text, not Michael's. */
export function inForeignRepo(p: string, o: TrustOptions = {}): boolean {
  const read = o.read ?? readSmall;
  const remotes = repoRemotes(p, read);
  if (!remotes?.length) return false; // no repository, or one that was never cloned: made here
  const own = (o.ownOwners ?? ownOwnersDefault()).map((s) => s.toLowerCase());
  return remotes.map(ownerOf).some((owner) => owner !== undefined && !own.includes(owner));
}

/**
 * `thirdPartyPlace` for a path under a root IMPEX owns (its workspace): inside the root only the place within it counts
 * (`downloads/...`), so a workspace that itself sits under a temp folder does not make all its files third-party (E-1030).
 */
export function thirdPartyIn(root: string, p: string, o: TrustOptions = {}): boolean {
  const abs = path.resolve(p);
  const rel = path.relative(path.resolve(root), abs);
  if (rel === "") return inForeignRepo(abs, o); // the root itself: where it sits says nothing about its files
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return thirdPartyPlace(abs, o);
  // `repos/` in the workspace holds cloned projects, and a clone anywhere in it is its author's text (E-1182).
  return carriers.has(carrierKey(abs)) || thirdPartyPath(rel) || /^repos(?:[\\/]|$)/i.test(rel) || inForeignRepo(abs, o);
}

/** A place where others' text lands, or a repository cloned from someone else. */
export function thirdPartyPlace(p: string, o: TrustOptions = {}): boolean {
  return thirdPartyPath(p) || inForeignRepo(p, o);
}

/**
 * Splits a command line into the simple commands in it, each a list of words, quotes kept on the words. `{}` (the
 * placeholder of find and xargs) and `\;` (find's end) stay words of the command they belong to.
 */
const WORD_BRACES = /^(?:\$\{[^\s{}]*\}|\{(?:[^\s{}'"`$();|&<>]|\{[^\s{}'"`$();|&<>]*\})*(?:,|\.\.)(?:[^\s{}'"`$();|&<>]|\{[^\s{}'"`$();|&<>]*\})*\})/;
/** `whole`: `${name}` and `src/{a,b}` stay a part of their word (E-1581). */
export function commandSegments(command: string, whole = false): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quote: string | undefined;
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endSegment = () => { endWord(); if (words.length) out.push(words); words = []; };
  for (let k = 0; k < command.length; k++) {
    const c = command[k]!;
    if (quote) {
      word += c;
      if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') {
      quote = c;
      word += c;
    } else if (c === "{" && command[k + 1] === "}") {
      word += "{}";
      k++;
    } else if (whole && (c === "{" || (c === "$" && command[k + 1] === "{")) && WORD_BRACES.test(command.slice(k, k + 500))) {
      const braces = WORD_BRACES.exec(command.slice(k, k + 500))![0];
      word += braces;
      k += braces.length - 1;
    } else if (c === "\\" && command[k + 1] === ";") {
      word += "\\;";
      k++;
    } else if (/[;|&\n\r{}()`]/.test(c)) endSegment();
    else if (/\s/.test(c)) endWord();
    else word += c;
  }
  endSegment();
  return out;
}
const segments = (command: string): string[][] => commandSegments(command, true);

const unquote = (w: string): string => w.replace(/^(["'])([\s\S]*)\1$/, "$2");
const programName = (w: string): string => path.basename(unquote(w).replace(/\\/g, "/")).toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");
const isRedirect = (w: string): boolean => /^\d?[<>]/.test(w);
/** Without `2>file`, `> file`, `< file`. */
const withoutRedirects = (words: string[]): string[] => words.filter((w, i) => !isRedirect(w) && !/^\d?(?:>>?|<|<>|>\|)$/.test(words[i - 1] ?? ""));

type Shell = "bash" | "powershell" | "cmd";

interface Ctx {
  cwd: string;
  depth: number;
  o: TrustOptions;
  read: (f: string) => string | undefined;
  /** Whose words the command is in. */
  shell: Shell;
  /** The texts the command line carries (a here-document), in the order of their marks. */
  texts: CarriedText[];
  /** What runs in its `$(...)`, in the order of their marks. */
  runs: string[];
  /** Files the command line wrote such a text to: what is in them is known, also when it removes them at its end. */
  written: Map<string, string>;
  /** The temporary folders it has worked in, and `UNKNOWN` for one whose name cannot be told. */
  temps: Set<string>;
  /** It names a temporary folder, or makes one with mktemp. */
  namesTemp: boolean;
}

/** The texts given to these words. */
const ownTexts = (words: string[], ctx: Ctx): CarriedText[] => carriedIn(words.map((w) => unfilled(w, ctx.runs))).map((n) => ctx.texts[n]).filter((t) => t !== undefined);
/** The texts a program that runs its input would run: those given to it, else every one of the line (a pipe may hand it on). */
const fedTexts = (words: string[], ctx: Ctx): CarriedText[] => { const own = ownTexts(words, ctx); return own.length ? own : ctx.texts; };
const runAsCommands = (texts: CarriedText[], ctx: Ctx, shell: Shell = ctx.shell): boolean =>
  texts.some((t) => ctx.depth >= MAX_DEPTH || judge(t.body, { ...ctx, shell, depth: ctx.depth + 1 }));
const runAsCode = (texts: CarriedText[], ctx: Ctx): boolean => texts.some((t) => fetchesRemote(t.body) || namesThirdPartyPath(t.body) || climbsOut(t.body, ctx) || NETWORK_CODE.test(t.body));

/** `cat > run.js <<'EOF'`: remembers what run.js holds. */
function noteWrittenText(raw: string[], ctx: Ctx): void {
  const own = ownTexts(raw, ctx);
  if (!own.length) return;
  raw.forEach((w, i) => {
    const to = /^1?(>>?)(.*)$/.exec(w);
    const target = to && (to[2] || raw[i + 1]);
    if (!target) return;
    const file = path.resolve(ctx.cwd, unquote(target));
    ctx.written.set(file, (to[1] === ">>" ? ctx.written.get(file) ?? "" : "") + own.map((t) => t.body).join(""));
  });
}

/** `cp /tmp/a.js b.js && node b.js; rm b.js`: remembers that b.js held what a.js holds. */
function noteCopied(args: string[], ctx: Ctx): void {
  const names = args.map(unquote).filter((a) => !a.startsWith("-"));
  if (names.length !== 2) return;
  const [from, to] = names.map((n) => path.resolve(ctx.cwd, tempNamed(n))) as [string, string];
  const text = ctx.read(from) ?? ctx.written.get(from);
  if (text !== undefined) for (const file of [to, path.join(to, path.basename(from))]) if (!ctx.written.has(file)) ctx.written.set(file, text);
}

/** Whether running this script file can bring third-party text: it lives where others' text lands, cannot be read, or uses the network. */
function scriptIsThirdParty(file: string, ctx: Ctx): boolean {
  const abs = path.resolve(ctx.cwd, unquote(file));
  if (thirdPartyPlace(abs, ctx.o)) return true;
  const text = ctx.read(abs) ?? ctx.written.get(abs);
  if (text === undefined) return true; // what cannot be read cannot be judged
  if (!SHELL_SCRIPT.test(abs)) return NETWORK_CODE.test(text);
  const shell = /\.psm?1$/i.test(abs) ? "powershell" : /\.(?:bat|cmd)$/i.test(abs) ? "cmd" : "bash";
  // Comments run nothing: `#` ones go in `judge`, where the text of a file the script writes is told from its commands.
  const code = shell === "cmd" ? text.split(/\r?\n/).filter((l) => !/^\s*(?:::|rem\b|@echo\s+off\b)/i.test(l)).join("\n") : text;
  if (NETWORK_CODE.test(shell === "cmd" ? code : handedOn(splitCommand(code, shell === "powershell").command))) return true;
  return ctx.depth >= MAX_DEPTH || judge(code, { ...ctx, shell, cwd: path.dirname(abs), depth: ctx.depth + 1 });
}

/** The scripts `npm run <name>` (and its pre/post scripts) would run, from the nearest package.json. */
function packageScript(name: string, ctx: Ctx): { command: string; dir: string } | undefined {
  let d = ctx.cwd;
  for (let i = 0; i < 8; i++) {
    const text = ctx.read(path.join(d, "package.json"));
    if (text !== undefined) {
      try {
        const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
        const parts = [`pre${name}`, name, `post${name}`].map((k) => scripts[k]).filter((s): s is string => typeof s === "string");
        return { command: parts.join(" ; "), dir: d };
      } catch {
        return { command: "\u0000unreadable", dir: d };
      }
    }
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

function runsPackageScript(name: string, ctx: Ctx): boolean {
  const found = packageScript(name, ctx);
  if (!found || !found.command) return false; // no such script: the package manager only prints an error
  if (found.command.startsWith("\u0000") || ctx.depth >= MAX_DEPTH || (found.dir !== ctx.cwd && thirdPartyPath(found.dir))) return true;
  return judge(found.command, { ...ctx, cwd: found.dir, depth: ctx.depth + 1 });
}

const NODE_VALUE_FLAGS = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--env-file", "--env-file-if-exists", "--title", "--input-type", "--test-name-pattern", "--test-reporter", "--test-reporter-destination", "--watch-path", "--stack-size", "--max-old-space-size"]);
const PY_VALUE_FLAGS = new Set(["-W", "-X", "-Q"]);

/** An interpreter (node, python, ...): code given inline is judged by what it uses; a script file by its content. `raw`: all words of the command. */
function interpreterIsThirdParty(program: string, args: string[], ctx: Ctx, raw: string[] = args): boolean {
  const py = /^(?:python3?|py)$/.test(program);
  for (let i = 0; i < args.length; i++) {
    const a = unquote(args[i]!);
    if (/^node(?:js)?$/.test(program) && /^(?:-c|--check)$/.test(a)) return false; // it reads the file and runs nothing
    if (/^(?:-e|--eval|-p|--print|-c|-r)$/.test(a) && !(program === "node" && a === "-r")) return NETWORK_CODE.test(handedOn(args.slice(i + 1).join(" "))) || runAsCode(ownTexts(args, ctx), ctx);
    if (py && a === "-m") return !PY_MODULES.has(unquote(args[i + 1] ?? "").toLowerCase());
    if (a === "--test") return false; // node's test runner over the project
    if (a === "-") return ctx.texts.length ? runAsCode(fedTexts(raw, ctx), ctx) : true; // code from stdin: unknown unless the line carries it
    if (a.startsWith("-")) {
      if (!a.includes("=") && (NODE_VALUE_FLAGS.has(a) || PY_VALUE_FLAGS.has(a))) i++;
      continue;
    }
    return scriptIsThirdParty(a, ctx);
  }
  return runAsCode(fedTexts(raw, ctx), ctx); // code it is given, or an interactive prompt
}

/** Whether one simple command can bring third-party text. */
function segmentIsThirdParty(raw: string[], ctx: Ctx): boolean {
  const ps = ctx.shell === "powershell";
  if (climbsOut(raw.join(" "), ctx)) return true;
  // What runs to fill in a part of its words, where the command itself runs.
  if (filledIn(raw).some((n) => segments(ctx.runs[n] ?? "").some((s) => segmentIsThirdParty(s, { ...ctx })))) return true;
  let words = withoutRedirects(raw);
  // Leading assignments (`X=1 npm test`, `$r = Get-Content a`), wrappers and keywords do not run anything themselves.
  for (;;) {
    const first = words[0];
    if (first === undefined) return false;
    const w = unquote(first);
    const lower = w.toLowerCase();
    if (/^[A-Za-z_][\w]*=/.test(w) && !w.startsWith("$")) { words = words.slice(1); continue; }
    if (/^\$[\w:.]+$/.test(w) && /^[+\-*/]?=$/.test(words[1] ?? "")) { words = words.slice(2); continue; }
    if (/^\$[\w:.]+[+\-*/]?=./.test(w)) { words = [w.replace(/^\$[\w:.]+[+\-*/]?=/, ""), ...words.slice(1)]; continue; }
    if (ps && words[1] === "=") { words = words.slice(2); continue; } // `@{ name = value }`
    if (lower === "command" && /^-[vV]$/.test(words[1] ?? "")) return false; // it only tells where the program is
    if (lower === "env") { words = words.slice(1); while (words[0] !== undefined && filledIn([words[0]]).length) words = words.slice(1); continue; } // `env $(cat .env) node a.js`
    if (KEYWORD_SKIP.has(lower) || WRAPPERS.has(lower) || lower === "&" || lower === "-wait") { words = words.slice(1); continue; }
    if (lower === "-filepath" || lower === "-argumentlist") { words = words.slice(1); continue; }
    // A loop or function header: what it runs is its own segment. A text given to `eval` or to a whole loop may be run.
    if (KEYWORD_HEADER.has(lower)) return runAsCommands(lower === "eval" ? fedTexts(raw, ctx) : ownTexts(raw, ctx), ctx);
    break;
  }
  const first = unquote(words[0]!);
  const args = words.slice(1);
  if (/^\$/.test(first) || /^-?\d/.test(first) || /^@/.test(first) || first === "") return false; // a value or variable (PowerShell)
  if (filledIn([first]).length) return !ps; // bash runs what comes out, PowerShell shows it
  if (ps && (PS_OPERATOR.test(first) || /^(["']).*\1,$/.test(words[0]!))) return false; // `(Get-Content a) -replace "b"`, `Method("a", 1)`
  if (/^\.[A-Za-z_]/.test(first) && !/[\\/]/.test(first)) return false; // a member of the value before it: `(Get-Content a).Length`
  if (/^["']/.test(words[0]!) && !/[\\/]/.test(first)) return false; // a string value: an argument inside parentheses, or PowerShell output
  if (/^\[/.test(first)) return !/^\[\[?$|^\[(?:System\.)?(?:IO\.|Math\]|DateTime|String\]|Convert\]|Text\.|Environment\]|Guid\]|int\]|string\]|bool\]|regex\]|char\]|array\]|TimeSpan\]|Console\]|pscustomobject\]|ordered\]|hashtable\]|void\]|double\]|float\]|decimal\]|long\]|byte\]|object\]|version\]|Collections\.|Globalization\.|Diagnostics\.Stopwatch\])/i.test(first);
  if (first === ".") return args[0] ? scriptIsThirdParty(args[0], ctx) : false; // dot-sourcing a script
  if (first === "\\;" || first === "+" || first === "{}") return false; // the end of find -exec, left on its own
  const program = programName(first);
  noteWrittenText(raw, ctx);
  if (program === "cp") noteCopied(args, ctx);
  // A script named as the program: judged by its content.
  if (SCRIPT_EXT.test(unquote(first)) && (/[\\/]/.test(first) || first.startsWith("."))) return scriptIsThirdParty(first, ctx);
  if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/.test(program)) {
    const target = args.find((a) => !unquote(a).startsWith("-"));
    if (!target) return false;
    const to = tempNamed(unquote(target));
    if (ctx.namesTemp && /[$`]/.test(to)) ctx.temps.add(UNKNOWN);
    ctx.cwd = path.resolve(ctx.cwd, to);
    if (landing(ctx.cwd) === "temp") ctx.temps.add(ctx.cwd);
    return thirdPartyPlace(ctx.cwd, ctx.o);
  }
  if (SHELLS.has(program)) {
    const shell: Shell = /^(?:powershell|pwsh)$/.test(program) ? "powershell" : program === "cmd" ? "cmd" : "bash";
    for (let i = 0; i < args.length; i++) {
      const a = unquote(args[i]!).toLowerCase();
      if (/^(?:-c|-command|--command|\/c|\/k|\/s)$/.test(a)) return ctx.depth >= MAX_DEPTH || judge(args.slice(i + 1).map((w) => handedOn(unfilled(unquote(w), ctx.runs))).join(" "), { ...ctx, shell, depth: ctx.depth + 1 }) || runAsCommands(ownTexts(args, ctx), ctx, shell);
      if (/^-(?:encodedcommand|enc|e|ec)$/.test(a)) return true; // encoded: cannot be judged
      if (/^-(?:file|f)$/.test(a)) return args[i + 1] ? scriptIsThirdParty(args[i + 1]!, ctx) : false;
      if (!a.startsWith("-") && !a.startsWith("/")) return scriptIsThirdParty(args[i]!, ctx);
    }
    return runAsCommands(fedTexts(raw, ctx), ctx, shell);
  }
  if (INTERPRETERS.has(program)) return interpreterIsThirdParty(program, args, ctx, raw);
  if (program === "npx" || program === "pnpx" || program === "bunx" || (program === "pnpm" && unquote(args[0] ?? "") === "dlx")) {
    // A tool already in the project runs locally; anything else is downloaded from the registry first.
    const rest = (program === "pnpm" ? args.slice(1) : args).map(unquote);
    const at = rest.findIndex((a) => !a.startsWith("-"));
    const tool = rest[at];
    if (!tool || rest.slice(0, at).some((a) => /^(?:-y|--yes|-p|--package)(?:=|$)/.test(a)) || /@/.test(tool.slice(1))) return true;
    return !LOCAL.has(programName(tool));
  }
  if (program === "git") return gitIsThirdParty(args.map(unquote), ctx);
  const pm = PM_LOCAL[program];
  if (pm) {
    if (program !== "bun" && args.some((a) => unquote(a) === "init") && args.every((a) => /^(?:init$|-)/.test(unquote(a)))) return false; // its own package.json; `npm init <name>` downloads
    const sub = unquote(args.find((a) => !/^--?(?:prefix|silent|s|q|quiet|loglevel|workspace|w|filter|cwd|dir|C)(?:=|$)/.test(unquote(a))) ?? "");
    if (!sub) return program === "yarn" || program === "bun" || program === "deno"; // bare `yarn`/`bun` installs
    if (program === "go" && args.some((a) => /@/.test(unquote(a)))) return true; // `go run pkg@version` downloads
    if (RUNS_SCRIPTS.has(program)) {
      if (/^(?:run|run-script|rum|urn)$/.test(sub)) {
        const name = unquote(args[args.indexOf(args.find((a) => unquote(a) === sub)!) + 1] ?? "");
        return name ? runsPackageScript(name, ctx) : false;
      }
      if (/^(?:test|t|tst|start|stop|restart)$/.test(sub)) return runsPackageScript(sub === "t" || sub === "tst" ? "test" : sub, ctx);
      if (pm.has(sub)) return false;
      // `yarn build`, `pnpm lint`, `bun dev`: a script of the package when it has one; anything else (add, install) fetches.
      if (program !== "npm" && !sub.startsWith("-") && packageScript(sub, ctx)?.command) return runsPackageScript(sub, ctx);
      return true;
    }
    if (program === "deno" && sub === "run") return interpreterIsThirdParty("node", args.slice(args.indexOf(args.find((a) => unquote(a) === sub)!) + 1), ctx);
    return !pm.has(sub);
  }
  if (program === "concurrently" || program === "npm-run-all" || program === "run-s" || program === "run-p") {
    const items = args.map(unquote).filter((a) => !a.startsWith("-"));
    return items.some((a) => (program === "concurrently" ? judge(a, { ...ctx, depth: ctx.depth + 1 }) : runsPackageScript(a, ctx)));
  }
  // Programs that run other programs or code (E-445): judged by what they run.
  if (program === "find") return findIsThirdParty(args, ctx);
  if (program === "xargs") return runsNext(skipOptions(args, XARGS_VALUE_FLAGS), ctx) || runAsCommands(fedTexts(raw, ctx), ctx);
  if (program === "source") return runAsCommands(ownTexts(raw, ctx), ctx);
  if (program === "timeout") return /^\//.test(unquote(args[0] ?? "")) ? false : runsNext(skipOptions(args, TIMEOUT_VALUE_FLAGS).slice(1), ctx); // cmd's timeout /t 5 only waits
  if (program === "awk") return awkIsThirdParty(args, ctx);
  if (program === "sed") return sedIsThirdParty(args, ctx);
  if (program === "sqlite3") return sqliteIsThirdParty(args, raw, ctx);
  if (program === "openssl") return !/^(?:rand|dgst|enc|genrsa|genpkey|rsa|pkey|req|x509|passwd|version|sha\d+|md5|prime|verify|ec|ecparam)$/.test(unquote(args[0] ?? ""));
  if (program === "start-job") return args.some((a) => /^-(?!s|n)/i.test(unquote(a))); // a block is judged by itself; `-FilePath` is a script
  if (program === "tar") return tarIsThirdParty(args);
  if (program === "zip") return args.some((a) => /^(?:-TT|--unzip-command)(?:=|$)/.test(unquote(a)));
  return !LOCAL.has(program);
}

/** What its own commands can run or load: `.shell docker ...`, `.import '|docker ...'`, `load_extension(...)`. */
const SQLITE_RUNS = /(?:^|[\s"'])(?:\.(?:shell|system|load|import|output|once|excel|open|read)\b|-init\b)|\b(?:load_extension|readfile|writefile|edit)\s*\(/i;
/** Judged by the SQL it is given; one that comes from a pipe or a file is not known. */
function sqliteIsThirdParty(args: string[], raw: string[], ctx: Ctx): boolean {
  const texts = ownTexts(raw, ctx).map((t) => t.body);
  return SQLITE_RUNS.test([...args.map(unquote), ...texts].join("\n")) || (texts.length === 0 && args.filter((a) => !a.startsWith("-")).length < 2);
}

const XARGS_VALUE_FLAGS = new Set(["-I", "-i", "-L", "-l", "-n", "-P", "-d", "-E", "-e", "-s", "-a", "--arg-file", "--delimiter", "--max-args", "--max-procs", "--max-lines", "--replace", "--eof", "--max-chars", "--process-slot-var"]);
const TIMEOUT_VALUE_FLAGS = new Set(["-s", "-k", "--signal", "--kill-after"]);

/** The words after a program's own options (`-x`, `-n 5`, `--opt=value`): the command it runs, then that command's arguments. */
function skipOptions(args: string[], valueFlags: Set<string>): string[] {
  let k = 0;
  for (; k < args.length; k++) {
    const a = unquote(args[k]!);
    if (!a.startsWith("-") || a === "-") break;
    if (a === "--") { k++; break; }
    if (valueFlags.has(a)) k++;
  }
  return args.slice(k);
}

/** A command given as words to another program (xargs, timeout, find -exec): judged as a command of its own. */
function runsNext(words: string[], ctx: Ctx): boolean {
  if (!words.length) return false; // xargs alone runs echo
  if (ctx.depth >= MAX_DEPTH) return true;
  return segmentIsThirdParty(words, { ...ctx, depth: ctx.depth + 1 });
}

/** find: -exec, -execdir, -ok and -okdir run a command for each file. */
function findIsThirdParty(args: string[], ctx: Ctx): boolean {
  for (let k = 0; k < args.length; k++) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(unquote(args[k]!))) continue;
    const words: string[] = [];
    for (k++; k < args.length && !/^(?:\\?;|\+)$/.test(args[k]!); k++) words.push(args[k]!);
    if (!words.length || runsNext(words, ctx)) return true;
  }
  return false;
}

/** awk programs that start other programs: system(), a pipe into or out of a command, the coprocess `|&`. */
const AWK_RUNS = /\bsystem\s*\(|\|\s*&|\|\s*getline\b|\bprintf?\b[^;{}]*?\|(?!\|)/;
function awkIsThirdParty(args: string[], ctx: Ctx): boolean {
  const programs: string[] = [];
  let inline = true;
  for (let k = 0; k < args.length; k++) {
    const a = unquote(args[k]!);
    if (a === "-f" || a === "--file") {
      const text = ctx.read(path.resolve(ctx.cwd, unquote(args[++k] ?? "")));
      if (text === undefined) return true; // what cannot be read cannot be judged
      programs.push(text);
      inline = false;
    } else if (a === "-F" || a === "-v" || a === "--assign" || a === "--field-separator") k++;
    else if (a.startsWith("-")) continue;
    else if (inline) { programs.push(a); break; }
    else break;
  }
  return programs.some((p) => AWK_RUNS.test(p));
}

/** sed: GNU's `e` command and the `e` flag of `s` run the pattern space as a command. */
function sedIsThirdParty(args: string[], ctx: Ctx): boolean {
  const scripts: string[] = [];
  let explicit = false;
  for (let k = 0; k < args.length; k++) {
    const a = unquote(args[k]!);
    if (a === "-e" || a === "--expression") { scripts.push(unquote(args[++k] ?? "")); explicit = true; }
    else if (a.startsWith("--expression=")) { scripts.push(a.slice(13)); explicit = true; }
    else if (a === "-f" || a === "--file" || a.startsWith("--file=")) {
      const file = a.startsWith("--file=") ? a.slice(7) : unquote(args[++k] ?? "");
      const text = ctx.read(path.resolve(ctx.cwd, file));
      if (text === undefined) return true;
      scripts.push(text);
      explicit = true;
    } else if (a === "-l" || a === "--line-length") k++;
    else if (a.startsWith("-")) continue;
    else if (!explicit) { scripts.push(a); break; }
    else break;
  }
  return scripts.some(sedExecutes);
}

/** Whether a sed script holds an `e` command or an `s` command with the `e` flag. */
export function sedExecutes(script: string): boolean {
  const s = script;
  let k = 0;
  const skipDelimited = (delim: string) => { // from just after an opening delimiter to just after the closing one
    for (; k < s.length && s[k] !== delim; k++) if (s[k] === "\\") k++;
    k++;
  };
  const skipAddress = () => {
    if (/\d/.test(s[k] ?? "")) { while (/[\d~]/.test(s[k] ?? "")) k++; }
    else if (s[k] === "$") k++;
    else if (s[k] === "/") { k++; skipDelimited("/"); while (/[IM]/.test(s[k] ?? "")) k++; }
    else if (s[k] === "\\" && k + 1 < s.length) { const d = s[k + 1]!; k += 2; skipDelimited(d); while (/[IM]/.test(s[k] ?? "")) k++; }
  };
  const toLineEnd = () => { while (k < s.length && s[k] !== "\n") k++; };
  while (k < s.length) {
    while (k < s.length && /[\s;{}!]/.test(s[k]!)) k++;
    if (k >= s.length) break;
    skipAddress();
    if (s[k] === ",") { k++; skipAddress(); }
    while (k < s.length && /[\s!]/.test(s[k]!)) k++;
    const cmd = s[k];
    if (cmd === undefined) break;
    if (cmd === "e") return true;
    if (cmd === "s" || cmd === "y") {
      const d = s[k + 1];
      if (d === undefined) break;
      k += 2;
      skipDelimited(d);
      skipDelimited(d);
      if (cmd === "s") {
        const start = k;
        while (k < s.length && /[a-zA-Z0-9]/.test(s[k]!)) k++;
        const flags = s.slice(start, k);
        if (flags.includes("e")) return true;
        if (flags.includes("w")) toLineEnd(); // the rest of the line is a file name
      }
    } else if ("aicrRwWbtT:#".includes(cmd)) toLineEnd();
    else k++;
  }
  return false;
}

/** tar: options that run a program, and an archive on another machine (`host:file`). */
function tarIsThirdParty(args: string[]): boolean {
  const remote = (v: string | undefined) => v !== undefined && /^[^/\\:]+:/.test(v) && !/^[A-Za-z]:[\\/]/.test(v);
  for (let k = 0; k < args.length; k++) {
    const a = unquote(args[k]!);
    if (/^--(?:to-command|use-compress-program|checkpoint-action|info-script|new-volume-script|rsh-command|rmt-command)(?:=|$)/.test(a)) return true;
    if (a === "--file" || a.startsWith("--file=")) { if (remote(a.includes("=") ? a.slice(7) : unquote(args[k + 1] ?? ""))) return true; continue; }
    const bundle = /^-[A-Za-z]+$/.test(a) ? a.slice(1) : k === 0 && /^[A-Za-z]+$/.test(a) ? a : undefined;
    if (bundle === undefined) continue;
    if (/[IF]/.test(bundle)) return true;
    if (bundle.endsWith("f") && remote(unquote(args[k + 1] ?? ""))) return true;
  }
  return false;
}

const GIT_NETWORK = new Set(["clone", "fetch", "pull", "push", "submodule", "ls-remote", "request-pull", "send-email", "svn", "p4", "daemon", "http-fetch"]);
/** git: the network commands bring others' text; so does looking at a repository cloned from someone else. */
function gitIsThirdParty(args: string[], ctx: Ctx): boolean {
  let dir = ctx.cwd;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-C" && args[i + 1]) { dir = path.resolve(dir, args[++i]!); continue; }
    if (a === "-c" || a === "--git-dir" || a === "--work-tree" || a === "--namespace") { i++; continue; }
    if (a.startsWith("-")) continue;
    break;
  }
  const sub = args[i] ?? "";
  if (GIT_NETWORK.has(sub)) return true;
  if (sub === "remote" && /^(?:show|update|prune|set-head)$/.test(args[i + 1] ?? "")) return true;
  if (sub === "archive" && args.some((a) => a.startsWith("--remote"))) return true;
  return thirdPartyPlace(dir, ctx.o);
}

function judge(command: string, outer: Ctx): boolean {
  const ps = outer.shell === "powershell";
  const asIs = (quoted: string[] = []): SplitCommand => ({ command, texts: [], quoted, line: command, runs: [] });
  // The text of a file being written is not a list of commands (E-1546). One that is never closed is judged as it stands.
  let split = outer.shell === "cmd" ? asIs() : splitCommand(command, ps);
  const open = split.texts.some((t) => !t.closed);
  if (open) split = asIs(split.quoted);
  if (fetchesRemote(split.command) || namesThirdPartyPath(split.command)) return true;
  const namesTemp = outer.namesTemp || /\bmktemp\b/.test(split.command) || [...split.command.matchAll(PATH_WORD)].some(([w]) => /[\\/]/.test(w) && landing(tempNamed(w)) === "temp");
  const ctx: Ctx = { ...outer, texts: split.texts, runs: split.runs, namesTemp };
  if (split.texts.some((t) => !t.literal && ranInText(t.body, ps).some((c) => ctx.depth >= MAX_DEPTH || judge(c, { ...ctx, depth: ctx.depth + 1 })))) return true;
  if (open && split.quoted.some((c) => segments(c).some((s) => segmentIsThirdParty(s, { ...ctx })))) return true;
  return segments(split.line).some((s) => segmentIsThirdParty(s, ctx));
}

/**
 * Whether a shell command's output is third-party text: it fetches from the network, runs a program or script that
 * may, or works in or on a place where others' text lands. Unknown programs count as third-party (allow-list, E-03).
 */
export function commandIsThirdParty(command: string, cwd?: string, o: TrustOptions = {}): boolean {
  const dir = path.resolve(cwd ?? process.cwd());
  if ((cwd && thirdPartyPlace(dir, o)) || namesCarrier(command)) return true;
  return judge(command, {
    cwd: dir, depth: 0, o, read: o.read ?? readSmall, shell: (o.platform ?? process.platform) === "win32" ? "powershell" : "bash",
    texts: [], runs: [], written: new Map(), temps: new Set(landing(dir) === "temp" ? [dir] : []), namesTemp: false,
  });
}
