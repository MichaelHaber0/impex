// Linux-style command lines, made to run in Windows PowerShell 5.1 (ADR-0525, E-2920).
//
// Models write bash by habit, whatever a tool's description says. On the owner's PC 404 of 1,545 commands failed, and
// about 125 of those for nothing but this: `a && b`, `a || b`, `2>/dev/null`, `| head -20`, `| grep x`, `ls -la`, `curl -s`.
// Each cost a model call, and many left a "failed" step in the task's record. Everything rewritten here is a form that
// ALWAYS fails in Windows PowerShell 5.1 (a parse error, a parameter that does not exist, a program that is not there).
// Valid PowerShell passes through untouched, and so does anything this file is not sure about: an unclosed quote, a
// here-string, an option it does not know.
//
// A line with `&&` was more than a failure: PowerShell 5.1 reads a script to its end before it starts, so NOTHING of it ran.
// Such a line is made to run only when each of its parts says the same in both shells (`same`). Otherwise `test -f .env || cp
// .env.example .env` writes over the file that is there, and `OUT=dist`, `rm -r $OUT/*` empties the drive.
//
// Nothing destructive is given a new meaning: `rm -rf` stays as it is (and fails as before).
import fs from "node:fs";
import path from "node:path";

export interface ForPowerShell {
  /** What to run. The command itself when nothing had to change. */
  script: string;
  /** What was put right, for the note behind a failure: "&&", "/dev/null", "head", "ls -la", ... */
  changed: string[];
}

export interface PowerShellOptions {
  /** Whether a program of this name can be started here (`head.exe` from Git for Windows, `curl.exe`). */
  has?: (program: string) => boolean;
}

// ------------------------------------------------------------------ reading a line as PowerShell reads it

interface Lexed {
  /** Per character: outside every quote and comment. */
  plain: boolean[];
  /** Per character: how many brackets `( { $( @( @{` are open around it. */
  depth: number[];
  /** Per character: in a '...' string, where both shells take every character as it is. */
  raw: boolean[];
}

/**
 * Marks what of `text` is code. `undefined` when the text is not surely readable: a quote or bracket left open, a
 * here-string. PowerShell's own rules, not bash's: what is "outside a quote" here is outside one for PowerShell, so a
 * `&&` found there is one PowerShell 5.1 refuses.
 */
function lex(text: string): Lexed | undefined {
  const plain = new Array<boolean>(text.length).fill(false), depth = new Array<number>(text.length).fill(0), raw = new Array<boolean>(text.length).fill(false);
  let i = 0;
  const closers: string[] = [];
  /** A double-quoted string from its opening quote; returns the index after its closing quote, or -1. */
  const double = (from: number): number => {
    let k = from + 1;
    while (k < text.length) {
      const c = text[k]!;
      if (c === "`") { k += 2; continue; }
      if (c === '"') { if (text[k + 1] === '"') { k += 2; continue; } return k + 1; }
      if (c === "$" && text[k + 1] === "(") { k = inner(k + 2); if (k < 0) return -1; continue; }
      k++;
    }
    return -1;
  };
  /** Code inside `$( ... )` of a string, from after the bracket; returns the index after the closing bracket, or -1. */
  const inner = (from: number): number => {
    let k = from, open = 1;
    while (k < text.length) {
      const c = text[k]!;
      if (c === "`") { k += 2; continue; }
      if (c === "'") { k = single(k); if (k < 0) return -1; continue; }
      if (c === '"') { k = double(k); if (k < 0) return -1; continue; }
      if (c === "(") open++;
      if (c === ")" && --open === 0) return k + 1;
      k++;
    }
    return -1;
  };
  const single = (from: number): number => {
    let k = from + 1;
    while (k < text.length) {
      if (text[k] === "'") { if (text[k + 1] === "'") { k += 2; continue; } return k + 1; }
      k++;
    }
    return -1;
  };
  while (i < text.length) {
    const c = text[i]!, next = text[i + 1];
    depth[i] = closers.length;
    if (c === "@" && (next === "'" || next === '"')) return undefined; // a here-string, or one in the making
    if (c === "'" || c === '"') {
      const end = c === "'" ? single(i) : double(i);
      if (end < 0) return undefined;
      for (let k = i; k < end; k++) { depth[k] = closers.length; raw[k] = c === "'"; }
      i = end;
      continue;
    }
    if (c === "`") { // the next character is itself, also a line break
      if (i + 1 < text.length) depth[i + 1] = closers.length;
      i += 2;
      continue;
    }
    const startsWord = i === 0 || /[\s;({|&]/.test(text[i - 1]!);
    if (c === "<" && next === "#") {
      const end = text.indexOf("#>", i + 2);
      if (end < 0) return undefined;
      for (let k = i; k < end + 2; k++) depth[k] = closers.length;
      i = end + 2;
      continue;
    }
    if (c === "#" && startsWord) {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      for (let k = i; k < end; k++) depth[k] = closers.length;
      i = end;
      continue;
    }
    plain[i] = true;
    if (c === "$" && next === "{") { // ${env:ProgramFiles(x86)}: a name, whatever stands in it
      const end = text.indexOf("}", i + 2);
      if (end < 0) return undefined;
      for (let k = i; k <= end; k++) { plain[k] = false; depth[k] = closers.length; }
      i = end + 1;
      continue;
    }
    if (c === "(") closers.push(")");
    else if (c === "{") closers.push("}");
    else if (c === ")" || c === "}") { if (closers.pop() !== c) return undefined; depth[i] = closers.length; }
    i++;
  }
  return closers.length ? undefined : { plain, depth, raw };
}

interface Piece { text: string; sep: string }

/** `text` cut at the separators that stand in code and inside no bracket. `sep` is the separator after each piece. */
function cut(text: string, separator: RegExp): Piece[] | undefined {
  const lexed = lex(text);
  if (!lexed) return undefined;
  const out: Piece[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (!lexed.plain[i] || lexed.depth[i] !== 0) continue;
    separator.lastIndex = i;
    const m = separator.exec(text);
    if (!m || m.index !== i) continue;
    out.push({ text: text.slice(from, i), sep: m[0] });
    from = i + m[0].length;
    i = from - 1;
  }
  out.push({ text: text.slice(from), sep: "" });
  return out;
}

/** The words of one simple command, quotes kept: `grep -i "a b" x` is four. `undefined` when it holds more than words. */
function words(text: string): string[] | undefined {
  const lexed = lex(text);
  if (!lexed) return undefined;
  const out: string[] = [];
  let word = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (lexed.plain[i] && /\s/.test(c)) { if (word) out.push(word); word = ""; continue; }
    if (lexed.plain[i] && /[(){}<>|;&]/.test(c)) return undefined; // brackets, redirections: more than a simple command
    word += c;
  }
  if (word) out.push(word);
  return out;
}

// ------------------------------------------------------------------ what is put right

const found = new Map<string, boolean>();
const onPath = (program: string): boolean => {
  const all = process.env.PATH ?? process.env.Path ?? "", key = `${program}\n${all}`;
  if (!found.has(key)) {
    const names = process.platform === "win32" ? [".exe", ".cmd", ".bat", ".com"].map((e) => program + e) : [program];
    found.set(key, all.split(path.delimiter).filter(Boolean).some((d) => names.some((n) => { try { return fs.statSync(path.join(d, n)).isFile(); } catch { return false; } })));
  }
  return found.get(key)!;
};

/** A redirection to bash's bin: `2>/dev/null`, `> /dev/null`, `&>/dev/null`; reading from it is dropped. */
const TO_NULL = /(&>|(?:\d|\*)?>>?)[ \t]*\/dev\/null(?![\w./-])/y;
const FROM_NULL = /<[ \t]*\/dev\/null(?![\w./-])/y;

function devNull(text: string, changed: Set<string>): string {
  const lexed = text.includes("/dev/null") ? lex(text) : undefined;
  if (!lexed) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (lexed.plain[i]) {
      TO_NULL.lastIndex = FROM_NULL.lastIndex = i;
      const to = TO_NULL.exec(text), from = to ? null : FROM_NULL.exec(text);
      if (to) { out += `${to[1] === "&>" ? "*>" : to[1]}$null`; i += to[0].length - 1; changed.add("/dev/null"); continue; }
      if (from) { i += from[0].length - 1; changed.add("/dev/null"); continue; }
    }
    out += text[i];
  }
  return out;
}

/** `2>$null`, `2>&1`, `> out.txt` at the end of a command: set aside while its words are read, and put back behind them. */
const REDIRECTION = /\s+(?:\d|\*)?>>?\s*(?:&\d|\$null|[^\s'"`$|;&<>(){}]+)\s*$/;
interface Redirected { body: string; tail: string; /** For a command that becomes a pipe: errors at its head, output at its end. */ err: string; out: string; file: boolean }
function redirections(part: string): Redirected {
  let body = part, tail = "";
  for (let m = REDIRECTION.exec(body); m; m = REDIRECTION.exec(body)) {
    if (lex(body)?.plain[m.index + m[0].indexOf(">")] !== true) break;
    tail = m[0].trimEnd() + tail;
    body = body.slice(0, m.index);
  }
  const out = /(?:^|[\s*])1?>>?\s*\$null/.test(tail) ? " >$null" : "";
  return { body, tail, out, err: /[2*]>>?\s*\$null/.test(tail) || (out && /2>&1/.test(tail)) ? " 2>$null" : "", file: writesFile(part) };
}

/**
 * Output that goes into a file. PowerShell 5.1 writes it as UTF-16, `>>` behind the UTF-8 text that is there (Microsoft, about
 * Character Encoding), a download loses its bytes, and a list of objects comes out as a table: never in a line that did not run before.
 */
function writesFile(text: string): boolean {
  const lexed = lex(text);
  return !lexed || [...text.matchAll(/>>?(?!>)[ \t]*(&\d|\$null\b|\/dev\/null(?![\w./-]))?/g)].some((m) => lexed.plain[m.index] && m[1] === undefined);
}

const COUNT = /^-n?(\d{1,6})$/;
/** `-20`, `-n 20`, `-n20`: how many lines, 10 when none is said; `undefined` for anything else. */
function lineCount(args: string[]): number | undefined {
  if (!args.length) return 10;
  if (args.length === 1 && COUNT.test(args[0]!)) return Number(COUNT.exec(args[0]!)![1]);
  if (args.length === 2 && args[0] === "-n" && /^\d{1,6}$/.test(args[1]!)) return Number(args[1]);
  return undefined;
}

/** A word as a PowerShell string that takes nothing in: 'it''s'. `undefined` for one that bash would have filled in. */
function literal(word: string): string | undefined {
  const m = /^'([^']*)'$/.exec(word) ?? /^"([^"`$\\]*)"$/.exec(word) ?? /^([^'"`$\\\s]+)$/.exec(word);
  return m ? `'${m[1]!.replaceAll("'", "''")}'` : undefined;
}

/** A path that PowerShell reads as bash meant it: no `$`, no backtick, no brackets (wildcards to PowerShell). */
const PATH_WORD = /^(?:'[^'[\]]*'|"[^"`$[\]]*"|[^'"`$\s()[\]{}<>|;&,]+)$/;

interface Grep { pattern: string; flags: Set<string>; include?: string; paths: string[] }
/** `grep [-ivEFnrR] [--include=GLOB] [-e] PATTERN [PATH...]`; anything else (-c, -o, -l, -q, -A, a second -e) is not read. */
function grepOf(args: string[]): Grep | undefined {
  const flags = new Set<string>(), rest: string[] = [];
  let include: string | undefined;
  for (const [k, a] of args.entries()) {
    const inc = /^--include=(.+)$/.exec(a);
    if (inc) { include = literal(inc[1]!); if (include === undefined || /[[\]]/.test(include)) return undefined; }
    else if (/^-[ivEFnrR]*e?$/.test(a) && a !== "-") {
      if (a.endsWith("e") && (rest.length || args.slice(k + 1).some((b) => /^-[a-zA-Z]*e/.test(b)))) return undefined;
      for (const f of a.slice(1)) flags.add(f === "R" ? "r" : f);
    }
    else if (a.startsWith("-")) return undefined;
    else rest.push(a);
  }
  const said = rest.length ? literal(rest[0]!) : undefined, paths = rest.slice(1);
  // grep without -E reads ( ) { } + ? | as letters and \| as "or", .NET the other way round; [[:space:]] is no set to .NET.
  const pattern = said === undefined || flags.has("F") ? said : said.includes("[:") ? undefined
    : (flags.has("E") ? said : said.replace(/\\([|(){}+?])|([|(){}+?])/g, (_, special: string | undefined, letter: string) => special ?? `\\${letter}`)).replace(/\\[<>]/g, "\\b");
  if (pattern === undefined || paths.some((p) => !PATH_WORD.test(p)) || (include !== undefined && !flags.has("r"))) return undefined;
  return { pattern, flags, paths, ...(include !== undefined ? { include } : {}) };
}
const selects = (g: Grep): string => `Select-String -Pattern ${g.pattern}${g.flags.has("i") ? "" : " -CaseSensitive"}${g.flags.has("v") ? " -NotMatch" : ""}${g.flags.has("F") ? " -SimpleMatch" : ""}`;

const NUMBERED = '"$($_.LineNumber):$($_.Line)"';

/** A part of a pipe after the first: the filters bash has and Windows lacks. */
function filter(part: string, has: (p: string) => boolean, changed: Set<string>): string {
  const { body, tail, err, out, file } = redirections(part), w = words(body.trim());
  if (!w?.length || file) return part;
  const [name, ...args] = w as [string, ...string[]];
  if (!/^(?:head|tail|grep|wc)$/.test(name) || has(name)) return part;
  if (name === "head" || name === "tail") {
    const n = lineCount(args);
    if (n === undefined) return part;
    changed.add(name);
    return ` Select-Object -${name === "head" ? "First" : "Last"} ${n}${tail}`;
  }
  if (name === "wc") {
    if (args.length !== 1 || args[0] !== "-l") return part;
    changed.add("wc -l");
    return ` Measure-Object | ForEach-Object { $_.Count }${out}`;
  }
  const g = grepOf(args);
  if (!g || g.paths.length || g.flags.has("r")) return part;
  changed.add("grep");
  return ` Out-String -Stream | ${selects(g)}${err} | ForEach-Object { ${g.flags.has("n") ? NUMBERED : "$_.Line"} }${out}`;
}

/** Options of `ls` that Get-ChildItem takes as its own (-l is -LiteralPath, -h is -Hidden): such a line is PowerShell already. */
const LS_OWN = /^-(?:l|r|h|s|a|ah|ar|as)$/i;
/** curl's short options, alone or in one word (-s, -sS, -fsSL), and its long ones. `-Uri`, `-Method`, `-OutFile` are Invoke-WebRequest's. */
const CURL_OPTION = /^(?:--[a-z][a-z0-9-]*(?:=.*)?|-[a-zA-Z#]{1,2}|-[sSLkfIXHdAuFmNGoOviq#]{3,6})$/;
const WEB_REQUEST_SHORT = /^-(?:sv|vb|db|ea|wa|ev|wv|iv|ov|ob|pv)$/i;

/** The first part of a pipe: commands that PowerShell lacks, or has under the same name with other options. */
function first(part: string, has: (p: string) => boolean, changed: Set<string>): string {
  const { body, tail, err, out, file } = redirections(part), lead = /^\s*/.exec(body)![0], w = words(body.trim());
  if (!w?.length || file) return part;
  const [name, ...args] = w as [string, ...string[]];
  const paths = (list: string[]): boolean => list.length > 0 && list.every((p) => !p.startsWith("-") && PATH_WORD.test(p));
  if (name === "ls") {
    const flags = args.filter((a) => /^-[a-zA-Z0-9]+$/.test(a)), rest = args.filter((a) => !flags.includes(a));
    if (!flags.length || !flags.every((f) => /^-[laAhRtrSFG1]+$/.test(f)) || (rest.length > 0 && !paths(rest))) return part;
    // `ls -l` and `ls -a` alone miss the value PowerShell wants behind them; with a path, `ls -l src` is PowerShell's own.
    if (flags.every((f) => LS_OWN.test(f)) && !(flags.length === 1 && rest.length === 0 && /^-[la]$/i.test(flags[0]!))) return part;
    const all = flags.map((f) => f.slice(1)).join(""), names = all.includes("1") && !all.includes("l");
    // The order is the answer to `ls -t | head -1`. Newest and largest come first, -r turns it round.
    const by = all.includes("S") ? "Length" : all.includes("t") ? "LastWriteTime" : all.includes("r") ? "Name" : "";
    if (by && (all.includes("R") || rest.length > 1)) return part; // bash sorts folder by folder
    const order = by ? ` | Sort-Object ${by}${(by === "Name") === all.includes("r") ? " -Descending" : ""}` : "";
    changed.add(`ls ${flags.join(" ")}`);
    return `${lead}Get-ChildItem${/[aA]/.test(all) ? " -Force" : ""}${all.includes("R") ? " -Recurse" : ""}${names && !by ? " -Name" : ""}${rest.length ? ` ${rest.join(", ")}` : ""}${tail}${order}${names && by ? " | ForEach-Object { $_.Name }" : ""}`;
  }
  if (name === "which") {
    if (has("which") || args.length !== 1 || !/^[\w.-]+$/.test(args[0]!)) return part;
    changed.add("which");
    return `${lead}where.exe ${args[0]}${tail}`;
  }
  if (name === "curl") { // in PowerShell 5.1 `curl` is Invoke-WebRequest, which takes none of curl's options
    if (!has("curl") || !args.some((a) => CURL_OPTION.test(a) && !WEB_REQUEST_SHORT.test(a)) || LOSES_QUOTES.test(body)) return part;
    changed.add("curl");
    return `${lead}curl.exe${part.trimStart().slice(4).replace(/(\s(?:-[a-zA-Z]*o|--output)[ =]?)\/dev\/null(?=\s|$)/g, "$1NUL")}`;
  }
  if (name === "mkdir") { // `mkdir -p x` is `mkdir -Path x` to PowerShell: it fails where bash is content, on a folder that is there
    if (args[0] !== "-p" || !paths(args.slice(1))) return part;
    changed.add("mkdir -p");
    return `${lead}New-Item -ItemType Directory -Force -Path ${args.slice(1).join(", ")}${err} | Out-Null`;
  }
  if ((name === "head" || name === "tail") && !has(name)) {
    const file = args.at(-1), n = file !== undefined && paths([file]) ? lineCount(args.slice(0, -1)) : undefined;
    if (n === undefined) return part;
    changed.add(name);
    return `${lead}Get-Content -Path ${file} -${name === "head" ? "TotalCount" : "Tail"} ${n}${tail}`;
  }
  if (name === "wc" && !has("wc")) {
    if (args.length !== 2 || args[0] !== "-l" || !paths([args[1]!])) return part;
    changed.add("wc -l");
    return `${lead}Get-Content -Path ${args[1]}${err} | Measure-Object | ForEach-Object { $_.Count }${out}`;
  }
  if (name === "grep" && !has("grep")) {
    const g = grepOf(args);
    if (!g || (!g.paths.length && !g.flags.has("r"))) return part; // without a file it reads what is typed
    changed.add("grep");
    const from = g.flags.has("r")
      ? `Get-ChildItem -Path ${g.paths.join(", ") || "."} -Recurse -File -Force${g.include ? ` -Include ${g.include}` : ""} -ErrorAction SilentlyContinue | ${selects(g)}`
      : `${selects(g)} -Path ${g.paths.join(", ")}`;
    // One file: its lines, as grep prints them. Several: "file:line:text" with the path from here. As text, not as the
    // object: PowerShell lays an object out for a window 120 wide and breaks a longer line in two.
    const lines = g.paths.length === 1 && !g.flags.has("r") && !g.flags.has("n") && !/[*?]/.test(g.paths[0]!);
    return `${lead}${from}${err} | ForEach-Object { ${lines ? "$_.Line" : "$_.ToString($PWD.Path)"} }${out}`;
  }
  if (name === "find") { const made = find(args, changed); return made === undefined ? part : lead + made.replace("\u0000", err) + out; }
  return part;
}

/**
 * `find DIR [-maxdepth N] [-type f|d] [-name|-iname GLOB [-o -name GLOB]...] [-not -path GLOB] [-print]`. Windows' own
 * `find` is another program, which fails on every one of these. Not from the root of a drive.
 */
function find(args: string[], changed: Set<string>): string | undefined {
  const [dir, ...opts] = args;
  if (!dir || dir.startsWith("-") || !PATH_WORD.test(dir) || /^["']?(?:[A-Za-z]:)?[\\/]*["']?$/.test(dir)) return undefined;
  let depth: number | undefined, type: string | undefined;
  const names: string[] = [], not: string[] = [];
  for (let k = 0; k < opts.length; k++) {
    const o = opts[k]!, v = opts[k + 1];
    if (o === "-print") continue;
    if (o === "-o" && names.length && /^-i?name$/.test(v ?? "")) continue;
    if ((o === "-not" || o === "!") && v === "-path" && opts[k + 2] !== undefined) {
      const glob = literal(opts[k + 2]!);
      if (glob === undefined || /[[\]]/.test(glob)) return undefined;
      not.push(glob.replaceAll("/", "\\"));
      k += 2;
      continue;
    }
    const glob = v === undefined ? undefined : literal(v);
    if (o === "-maxdepth" && /^[1-9]\d?$/.test(v ?? "") && depth === undefined) depth = Number(v);
    else if (o === "-type" && /^[fd]$/.test(v ?? "") && type === undefined) type = v;
    else if (/^-i?name$/.test(o) && glob !== undefined && !/[[\]]/.test(glob)) names.push(glob);
    else return undefined;
    k++;
  }
  changed.add("find");
  // Beside -Include, Windows PowerShell 5.1 takes no notice of -Depth and goes all the way down (seen on GitHub's Windows machine).
  const within = names.length && depth !== undefined ? ` | Where-Object { ${names.map((g) => `$_.Name -like ${g}`).join(" -or ")} }` : "";
  return `Get-ChildItem -Path ${dir} -Recurse -Force${depth === undefined ? "" : ` -Depth ${depth - 1}`}${type === "f" ? " -File" : type === "d" ? " -Directory" : ""}${names.length && depth === undefined ? ` -Include ${names.join(", ")}` : ""} -ErrorAction SilentlyContinue\u0000${within}${not.map((g) => ` | Where-Object { $_.FullName -notlike ${g} }`).join("")} | ForEach-Object { $_.FullName }`;
}

const PIPE = /\|(?!\|)/y, CHAIN = /&&|\|\|/y;
/** `curl URL | bash`: an installer for Linux. Nothing he needs on Windows, and no line to bring to life. */
const feedsShell = (pipe: Piece[]): boolean =>
  /^\s*(?:curl|wget)\b/.test(pipe[0]!.text) && pipe.slice(1).some((p) => /^\s*(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|iex|invoke-expression)\b|^\s*(?:node|python3?)\s*-?\s*$/i.test(p.text));

/** One command or pipe, with no `&&`, `||` or `;` outside brackets. */
function simple(text: string, has: (p: string) => boolean, changed: Set<string>): string {
  const nulled = devNull(text, changed);
  const parts = cut(nulled, PIPE);
  if (!parts || parts.some((p) => !p.text.trim()) || feedsShell(parts)) return nulled;
  return parts.map((p, i) => {
    const made = i === 0 ? first(p.text, has, changed) : filter(p.text, has, changed);
    return made + (made !== p.text && p.sep && !/\s$/.test(made) ? " " : "") + p.sep;
  }).join("");
}

/** bash's `true` and `false`, which end a chain (`npm test || true`) and are no commands on Windows. */
const ALWAYS = new Map([["true", "[void]0"], ["false", "Write-Error x -ErrorAction Ignore"]]);

/** How a part of a chain ended, as bash counts it: by its program's exit code where it ran one, else by `$?`. */
const ran = (code: string): string => `$global:LASTEXITCODE = $null; ${code.trim()}\n$__c = $?; if ($null -ne $LASTEXITCODE) { $__c = $LASTEXITCODE -eq 0 }\n`;
/** The end of a rewritten `grep`. There its hits decide, not the program before it: `npm test | grep FAIL || npm run deploy`. */
const HITS = /\{ (\$_\.Line|\$_\.ToString\(\$PWD\.Path\)|"\$\(\$_\.LineNumber\):\$\(\$_\.Line\)") \}( >\$null)?\s*$/;
const ranGrep = (code: string): string => `$__n = 0; ${code.trim().replace(HITS, (_, line: string, out = "") => `{ $__n++; ${line} }${out}`)}\n$__c = $__n -gt 0\n`;

/** `a && b || c` as PowerShell 5.1 can run it: each part runs or not by how the chain stands, left to right, as in bash. */
function chain(statement: string, has: (p: string) => boolean, changed: Set<string>): string {
  const parts = cut(statement, CHAIN);
  if (!parts) return statement;
  if (parts.length === 1) return simple(statement, has, changed);
  // A part that is empty or ends in a backtick is not a chain this file understands.
  if (parts.some((p) => !p.text.trim() || /`\s*$/.test(p.text))) return statement;
  changed.add(parts.some((p) => p.sep === "&&") ? "&&" : "||");
  if (parts.some((p) => p.sep === "||") && parts.some((p) => p.sep === "&&")) changed.add("||");
  const part = (text: string): string => {
    const code = ALWAYS.get(text.trim()) ?? simple(text, has, changed);
    return HITS.test(code) ? ranGrep(code) : ran(code);
  };
  let out = part(parts[0]!.text);
  for (let i = 1; i < parts.length; i++) out += `if (${parts[i - 1]!.sep === "&&" ? "$__c" : "-not $__c"}) {\n${part(parts[i]!.text)}}\n`;
  // The line ends as its chain did: a failed last part still makes the script end with code 1, with nothing printed.
  return `${out}if (-not $__c) { Write-Error x -ErrorAction Ignore }`;
}

// ------------------------------------------------------------------ what may be run at all

/**
 * What bash reads in another way than PowerShell. Typographic quotes are quotes to PowerShell; `command`, `\"` and a line that
 * goes on behind `\` differ everywhere but in '...'; `\;`, `\|` and a{b,c} differ outside quotes.
 */
const READ_OTHERWISE = /([\u201c-\u201e])|([\u2018-\u201b])|(`|\\(?:["']|\r?\n|$))|\\[;&|<>()]|[\w./*-]\{[^{}\s]*(?:,|\.\.)[^{}\s]*\}/g;
const readOtherwise = (text: string, l: Lexed): boolean => [...text.matchAll(READ_OTHERWISE)].some((m) =>
  m[1] ? true : m[2] ? l.plain[m.index] || l.raw[m.index] : m[3] !== undefined ? !l.raw[m.index] : l.plain[m.index]);
/** A line that gives a command name a meaning of its own. */
const DEFINES = /^\s*(?:function|filter|(?:set|new)-alias|[sn]al)\s/i;
/** Windows PowerShell 5.1 drops the inner quotes on the way to a program (Microsoft, about Parsing): '{"a":1}' arrives as {a:1}. */
const LOSES_QUOTES = /'[^']*"[^']*'/;

const KNOWN = /^(?:_|null|true|false|home|pwd|pid|args|input|psitem|host|error|matches|profile|lastexitcode|psversiontable|psscriptroot|pscommandpath|myinvocation)$/i;
/** A variable that is empty to PowerShell, which says nothing about it: bash's own (`$USER`, `$1`), or one that bash's `OUT=dist` was to set. */
const emptyName = (text: string, l: Lexed): boolean => [...text.matchAll(/\$\{?(\w+)(:\w)?/g)].some(({ index, 1: name, 2: scoped }) =>
  l.raw[index] ? false : scoped ? !/^(?:env|global|script|local|using|variable|function)$/i.test(name!)
    : !KNOWN.test(name!) && !new RegExp(String.raw`\$${name}\s*(?:[-+*/%]?=(?!=))|\(\s*\$${name}\s+in\b`, "i").test(text));

/** Commands of bash and Linux that Windows lacks. One that is on the PATH after all (Git's) is used as it is. */
const LINUX = new Set(("test command hash export unset source eval exec trap set shopt let read local declare typeset readonly alias shift wait umask printf seq " +
  "grep egrep fgrep sed awk cut tr uniq xargs head tail wc nl tac rev split paste join shuf yes xxd od base64 md5sum sha1sum sha256sum " +
  "touch ln stat file readlink realpath basename dirname mktemp chmod chown install dd du df free cmp which whereis locate zip unzip gzip gunzip rsync " +
  "pgrep pkill killall lsof nohup nice watch env printenv id uname sudo su crontab systemctl service journalctl apt apt-get yum dnf apk brew make sh bash zsh dash time less nc ss then elif fi done esac").split(" "));
/** Names that mean something else here whatever is on the PATH: PowerShell's own come first, and Windows has a `find` and a `timeout`. */
const OTHER = /^(?:cd(?: -)?|(?:sort|ps|date) \S.*|(?:diff|type|tee|timeout|find)(?: .*)?|echo -n?e .*|ping (?:.* )?-c .*|(?:curl|wget) (?:.* )?-[a-z-].*)$/;
/**
 * PowerShell's own commands under bash's names, and how many things each takes. With more of them (`cat a b`), or an option it does
 * not know (`cp -rf`), it does nothing and says so, and `; rm -r old` behind it would run on a copy that was not made.
 */
const TAKES = new Map(Object.entries({ cp: 2, copy: 2, mv: 2, move: 2, rm: 1, del: 1, rmdir: 1, rd: 1, mkdir: 1, md: 1, cat: 1, ls: 1, dir: 1, cd: 1, pwd: 0, sleep: 1, kill: 1 }));
const takes = (name: string, args: string[]): boolean => {
  const most = TAKES.get(name), options = args.filter((a) => a.startsWith("-"));
  return most === undefined || (options.every((a) => /^-(?:[rRl]|recurse|force|[A-Z][A-Za-z]{2,}(?::\S+)?)$/.test(a)) && (options.some((a) => a.length > 2) || args.length - options.length <= most));
};

/**
 * What passes in PowerShell either way, so that nothing may hang on it: a pattern without a match, a folder copied without -r
 * (an empty one is made), `Test-Path`, `Select-String`, a comparison or any other value.
 */
const NO_ANSWER = /^(?:(?:cp|copy|Copy-Item) (?!.*-r)(?:\S*[\\/])?[^\s.\\/]+[\\/]? |(?:ls|dir|gci|cp|mv|copy|move|(?:Get-Child|Copy-|Move-)Item)\b[^'"]*[*?]|(?:Test-\w+|Select-String|sls|where(?:-Object)?|Compare-Object|\?)(?: |$)|\$[\w:.]+(?![\w:.]| ?[-+*/%]?=(?!=))|['"\d-])/i;

/** Whether one part of a chain says the same in both shells. `decides`: another part hangs on how it ends. */
function same(part: string, decides: boolean, has: (p: string) => boolean): boolean {
  const pipe = cut(devNull(part, new Set()), PIPE);
  if (!pipe || feedsShell(pipe) || writesFile(part) || part.includes("$(")) return false;
  const last = pipe.at(-1)!.text.trim();
  if (decides && (NO_ANSWER.test(last) || (/^grep\b/.test(last) && /^\s*(?:ls|dir|gci|Get-ChildItem)\b/i.test(pipe[0]!.text)))) return false; // a list stands under the folder's own path
  return pipe.every((p, i) => {
    const text = p.text.trim().replace(/\s+/g, " "), name = /^[\w.+-]*/.exec(text)![0];
    // { } is a block that is printed, ( ) hides a failure, [ ] and ! are no test, NAME=value is no command, a .sh is opened and not run.
    if (/^(?:[{([!]|\w+\+?=)|^(?:\. )?["']?[^\s"']+\.sh\b/.test(text)) return false;
    if ((i === 0 ? first : filter)(p.text, has, new Set()) !== p.text) return true;
    return !OTHER.test(text) && takes(name, words(redirections(p.text).body.trim())?.slice(1) ?? []) && (!LINUX.has(name) || has(name)) && (!LOSES_QUOTES.test(text) || /^(?:echo|[a-z]+-[a-z]+)$/i.test(name));
  });
}

/**
 * `command` as Windows PowerShell 5.1 runs it. Only for a line a model wrote: IMPEX's own scripts are PowerShell already.
 */
export function forPowerShell(command: string, o: PowerShellOptions = {}): ForPowerShell {
  const has = o.has ?? onPath, asItWas: ForPowerShell = { script: command, changed: [] };
  const lexed = lex(command), statements = !lexed || readOtherwise(command, lexed) || emptyName(command, lexed) ? undefined : cut(command, /;|\r?\n/y);
  if (!statements || statements.some((s) => DEFINES.test(s.text))) return asItWas;
  const chains = statements.map((s) => cut(s.text, CHAIN) ?? []);
  // Until now PowerShell refused the whole of it, every statement: so each of them is looked at, not only the chain.
  const parts = chains.flat().filter((p) => p.text.trim()), refused = chains.some((c) => c.length > 1) || /&>|<[ \t]*\/dev\/null/.test(command);
  if (refused && !parts.every((p) => same(p.text, p.sep !== "", has))) return asItWas;
  const changed = new Set<string>();
  let script = "";
  for (const s of statements) {
    const fixed = s.text.trim() ? chain(s.text, has, changed) : s.text;
    // A chain is several lines: what follows it starts on a line of its own.
    script += fixed + (fixed !== s.text && fixed.includes("\n") && s.sep === ";" ? "\n" : s.sep);
  }
  return changed.size ? { script, changed: [...changed] } : asItWas;
}

/** Said behind a failure of a rewritten line, so the model reads the errors against what really ran. */
export const ranAsNote = (p: ForPowerShell): string =>
  p.changed.length ? `\n(Windows PowerShell 5.1 has no ${p.changed.join(", ")}: the line was run as\n${p.script}\n)` : "";
