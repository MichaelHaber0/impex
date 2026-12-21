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
import path from "node:path";

const LANDS_HERE = /(?:^|\/)(?:downloads?|node_modules|site-packages|\.git|temp|tmp|attachments?|screenshots|workspace\/repos)(?:\/|$)/i;

/** A path where text written by others lands: downloads, dependencies, cloned repositories, temporary files, attachments. */
export function thirdPartyPath(p: string): boolean {
  return LANDS_HERE.test(p.replace(/\\/g, "/"));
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
  "set-strictmode", "get-executionpolicy", "unblock-file", "get-itemchilditem", "out-gridview", "get-culture",
]);

// Package managers and registries: what they print can come from a package's author (install scripts, notices, the
// registry). Only the subcommands listed here keep a command local; any other subcommand is third-party.
const PM_LOCAL: Record<string, Set<string>> = {
  npm: new Set(["test", "t", "tst", "run", "run-script", "rum", "urn", "start", "stop", "restart", "ls", "list", "ll", "la", "version", "-v", "--version", "help", "prefix", "root", "config", "pack", "prune", "rebuild", "explain", "why"]),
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
const KEYWORD_HEADER = new Set(["for", "foreach", "case", "esac", "function", "param", "switch", "fi", "done", "in", "return", "break", "continue", "catch", "trap", "local", "declare", "typeset", "readonly", "let", "eval"]);
const MAX_DEPTH = 3;

export interface TrustOptions {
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
  return thirdPartyPath(rel) || /^repos(?:[\\/]|$)/i.test(rel) || inForeignRepo(abs, o);
}

/** A place where others' text lands, or a repository cloned from someone else. */
export function thirdPartyPlace(p: string, o: TrustOptions = {}): boolean {
  return thirdPartyPath(p) || inForeignRepo(p, o);
}

/** Splits a command line into the simple commands in it, each a list of words, quotes kept on the words. */
function segments(command: string): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quote: string | undefined;
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endSegment = () => { endWord(); if (words.length) out.push(words); words = []; };
  for (const c of command) {
    if (quote) {
      word += c;
      if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') {
      quote = c;
      word += c;
    } else if (/[;|&\n\r{}()`]/.test(c)) endSegment();
    else if (/\s/.test(c)) endWord();
    else word += c;
  }
  endSegment();
  return out;
}

const unquote = (w: string): string => w.replace(/^(["'])([\s\S]*)\1$/, "$2");
const programName = (w: string): string => path.basename(unquote(w).replace(/\\/g, "/")).toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");
const isRedirect = (w: string): boolean => /^\d?[<>]/.test(w);

interface Ctx {
  cwd: string;
  depth: number;
  o: TrustOptions;
  read: (f: string) => string | undefined;
}

/** Whether running this script file can bring third-party text: it lives where others' text lands, cannot be read, or uses the network. */
function scriptIsThirdParty(file: string, ctx: Ctx): boolean {
  const abs = path.resolve(ctx.cwd, unquote(file));
  if (thirdPartyPlace(abs, ctx.o)) return true;
  const text = ctx.read(abs);
  if (text === undefined) return true; // what cannot be read cannot be judged
  if (NETWORK_CODE.test(text)) return true;
  if (SHELL_SCRIPT.test(abs)) {
    const code = text.split(/\r?\n/).filter((l) => !/^\s*(?:#|::|rem\b|@echo\s+off\b)/i.test(l)).join("\n"); // comments run nothing
    return ctx.depth >= MAX_DEPTH || judge(code, { ...ctx, cwd: path.dirname(abs), depth: ctx.depth + 1 });
  }
  return false;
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
  if (found.command.startsWith("\u0000") || ctx.depth >= MAX_DEPTH) return true;
  return judge(found.command, { ...ctx, cwd: found.dir, depth: ctx.depth + 1 });
}

const NODE_VALUE_FLAGS = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--env-file", "--env-file-if-exists", "--title", "--input-type", "--test-name-pattern", "--test-reporter", "--test-reporter-destination", "--watch-path", "--stack-size", "--max-old-space-size"]);
const PY_VALUE_FLAGS = new Set(["-W", "-X", "-Q"]);

/** An interpreter (node, python, ...): code given inline is judged by what it uses; a script file by its content. */
function interpreterIsThirdParty(program: string, args: string[], ctx: Ctx): boolean {
  const py = /^(?:python3?|py)$/.test(program);
  for (let i = 0; i < args.length; i++) {
    const a = unquote(args[i]!);
    if (/^(?:-e|--eval|-p|--print|-c|-r)$/.test(a) && !(program === "node" && a === "-r")) return NETWORK_CODE.test(args.slice(i + 1).join(" "));
    if (py && a === "-m") return !PY_MODULES.has(unquote(args[i + 1] ?? "").toLowerCase());
    if (a === "--test" || a === "-") return a === "-"; // node's test runner over the project: local; code from stdin: unknown
    if (a.startsWith("-")) {
      if (!a.includes("=") && (NODE_VALUE_FLAGS.has(a) || PY_VALUE_FLAGS.has(a))) i++;
      continue;
    }
    return scriptIsThirdParty(a, ctx);
  }
  return false; // an interactive prompt
}

/** Whether one simple command can bring third-party text. */
function segmentIsThirdParty(raw: string[], ctx: Ctx): boolean {
  let words = raw.filter((w) => !isRedirect(w));
  // Leading assignments (`X=1 npm test`, `$r = Get-Content a`), wrappers and keywords do not run anything themselves.
  for (;;) {
    const first = words[0];
    if (first === undefined) return false;
    const w = unquote(first);
    const lower = w.toLowerCase();
    if (/^[A-Za-z_][\w]*=/.test(w) && !w.startsWith("$")) { words = words.slice(1); continue; }
    if (/^\$[\w:.]+$/.test(w) && /^[+\-*/]?=$/.test(words[1] ?? "")) { words = words.slice(2); continue; }
    if (/^\$[\w:.]+[+\-*/]?=./.test(w)) { words = [w.replace(/^\$[\w:.]+[+\-*/]?=/, ""), ...words.slice(1)]; continue; }
    if (KEYWORD_SKIP.has(lower) || WRAPPERS.has(lower) || lower === "&" || lower === "-wait") { words = words.slice(1); continue; }
    if (lower === "-filepath" || lower === "-argumentlist") { words = words.slice(1); continue; }
    if (KEYWORD_HEADER.has(lower)) return false; // a loop or function header: what it runs is its own segment
    break;
  }
  const first = unquote(words[0]!);
  const args = words.slice(1);
  if (/^\$/.test(first) || /^-?\d/.test(first) || /^@/.test(first) || first === "") return false; // a value or variable (PowerShell)
  if (/^\.[A-Za-z_]/.test(first) && !/[\\/]/.test(first)) return false; // a member of the value before it: `(Get-Content a).Length`
  if (/^["']/.test(words[0]!) && !/[\\/]/.test(first)) return false; // a string value: an argument inside parentheses, or PowerShell output
  if (/^\[/.test(first)) return !/^\[\[?$|^\[(?:System\.)?(?:IO\.|Math\]|DateTime|String\]|Convert\]|Text\.|Environment\]|Guid\]|int\]|string\]|bool\]|regex\]|char\]|array\]|TimeSpan\])/i.test(first);
  if (first === ".") return args[0] ? scriptIsThirdParty(args[0], ctx) : false; // dot-sourcing a script
  const program = programName(first);
  // A script named as the program: judged by its content.
  if (SCRIPT_EXT.test(unquote(first)) && (/[\\/]/.test(first) || first.startsWith("."))) return scriptIsThirdParty(first, ctx);
  if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/.test(program)) {
    const target = args.find((a) => !unquote(a).startsWith("-"));
    if (target) {
      ctx.cwd = path.resolve(ctx.cwd, unquote(target));
      return thirdPartyPlace(ctx.cwd, ctx.o);
    }
    return false;
  }
  if (SHELLS.has(program)) {
    for (let i = 0; i < args.length; i++) {
      const a = unquote(args[i]!).toLowerCase();
      if (/^(?:-c|-command|--command|\/c|\/k|\/s)$/.test(a)) return ctx.depth >= MAX_DEPTH || judge(args.slice(i + 1).map(unquote).join(" "), { ...ctx, depth: ctx.depth + 1 });
      if (/^-(?:encodedcommand|enc|e|ec)$/.test(a)) return true; // encoded: cannot be judged
      if (/^-(?:file|f)$/.test(a)) return args[i + 1] ? scriptIsThirdParty(args[i + 1]!, ctx) : false;
      if (!a.startsWith("-") && !a.startsWith("/")) return scriptIsThirdParty(args[i]!, ctx);
    }
    return false;
  }
  if (INTERPRETERS.has(program)) return interpreterIsThirdParty(program, args, ctx);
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
  return !LOCAL.has(program);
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

function judge(command: string, ctx: Ctx): boolean {
  if (fetchesRemote(command) || thirdPartyPath(command)) return true;
  return segments(command).some((s) => segmentIsThirdParty(s, ctx));
}

/**
 * Whether a shell command's output is third-party text: it fetches from the network, runs a program or script that
 * may, or works in or on a place where others' text lands. Unknown programs count as third-party (allow-list, E-03).
 */
export function commandIsThirdParty(command: string, cwd?: string, o: TrustOptions = {}): boolean {
  const dir = path.resolve(cwd ?? process.cwd());
  if (cwd && thirdPartyPlace(dir, o)) return true;
  return judge(command, { cwd: dir, depth: 0, o, read: o.read ?? readSmall });
}
