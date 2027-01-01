// Linux-style command lines, made to run in Windows PowerShell 5.1 (ADR-0525, E-2920).
//
// Models write bash by habit, whatever a tool's description says. On the owner's PC 404 of 1,545 commands failed, and
// about 125 of those for nothing but this: `a && b`, `a || b`, `2>/dev/null`, `| head -20`, `| grep x`, `ls -la`, `curl -s`.
// Each cost a model call, and many left a "failed" step in the task's record. Everything rewritten here is a form that
// ALWAYS fails in Windows PowerShell 5.1 (a parse error, a parameter that does not exist, a program that is not there),
// so a rewrite can only turn a failure into the thing that was meant. Valid PowerShell passes through untouched, and so
// does anything this file is not sure about: an unclosed quote, a here-string, an option it does not know.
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
}

/**
 * Marks what of `text` is code. `undefined` when the text is not surely readable: a quote or bracket left open, a
 * here-string. PowerShell's own rules, not bash's: what is "outside a quote" here is outside one for PowerShell, so a
 * `&&` found there is one PowerShell 5.1 refuses.
 */
function lex(text: string): Lexed | undefined {
  const plain = new Array<boolean>(text.length).fill(false), depth = new Array<number>(text.length).fill(0);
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
      for (let k = i; k < end; k++) depth[k] = closers.length;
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
  return closers.length ? undefined : { plain, depth };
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
function redirections(part: string): { body: string; tail: string } {
  let body = part, tail = "";
  for (let m = REDIRECTION.exec(body); m; m = REDIRECTION.exec(body)) {
    if (lex(body)?.plain[m.index + m[0].indexOf(">")] !== true) break;
    tail = m[0].trimEnd() + tail;
    body = body.slice(0, m.index);
  }
  return { body, tail };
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
/** `grep [-ivEFnrR] [--include=GLOB] [-e] PATTERN [PATH...]`; anything else (-c, -o, -l, -q, -A) is not read. */
function grepOf(args: string[]): Grep | undefined {
  const flags = new Set<string>(), rest: string[] = [];
  let include: string | undefined;
  for (const a of args) {
    const inc = /^--include=(.+)$/.exec(a);
    if (inc) { include = literal(inc[1]!); if (include === undefined || /[[\]]/.test(include)) return undefined; }
    else if (/^-[ivEFnrRe]+$/.test(a)) for (const f of a.slice(1)) flags.add(f === "R" ? "r" : f);
    else if (a.startsWith("-")) return undefined;
    else rest.push(a);
  }
  const pattern = rest.length ? literal(rest[0]!) : undefined, paths = rest.slice(1);
  if (pattern === undefined || paths.some((p) => !PATH_WORD.test(p)) || (include !== undefined && !flags.has("r"))) return undefined;
  return { pattern, flags, paths, ...(include !== undefined ? { include } : {}) };
}
const selects = (g: Grep): string => `Select-String -Pattern ${g.pattern}${g.flags.has("i") ? "" : " -CaseSensitive"}${g.flags.has("v") ? " -NotMatch" : ""}${g.flags.has("F") ? " -SimpleMatch" : ""}`;

/** A part of a pipe after the first: the filters bash has and Windows lacks. */
function filter(part: string, has: (p: string) => boolean, changed: Set<string>): string {
  const { body, tail } = redirections(part), w = words(body.trim());
  if (!w?.length) return part;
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
    return ` Measure-Object${tail} | ForEach-Object { $_.Count }`;
  }
  const g = grepOf(args);
  if (!g || g.paths.length || g.flags.has("r")) return part;
  changed.add("grep");
  return ` Out-String -Stream | ${selects(g)}${tail} | ForEach-Object { $_.Line }`;
}

/** Options of `ls` that Get-ChildItem takes as its own (-l is -LiteralPath, -h is -Hidden): such a line is PowerShell already. */
const LS_OWN = /^-(?:l|r|h|s|a|ah|ar|as)$/i;
/** curl's short options, alone or in one word (-s, -sS, -fsSL), and its long ones. `-Uri`, `-Method`, `-OutFile` are Invoke-WebRequest's. */
const CURL_OPTION = /^(?:--[a-z][a-z0-9-]*(?:=.*)?|-[a-zA-Z#]{1,2}|-[sSLkfIXHdAuFmNGoOviq#]{3,6})$/;
const WEB_REQUEST_SHORT = /^-(?:sv|vb|db|ea|wa|ev|wv|iv|ov|ob|pv)$/i;

/** The first part of a pipe: commands that PowerShell lacks, or has under the same name with other options. */
function first(part: string, has: (p: string) => boolean, changed: Set<string>): string {
  const { body, tail } = redirections(part), lead = /^\s*/.exec(body)![0], w = words(body.trim());
  if (!w?.length) return part;
  const [name, ...args] = w as [string, ...string[]];
  const paths = (list: string[]): boolean => list.length > 0 && list.every((p) => !p.startsWith("-") && PATH_WORD.test(p));
  if (name === "ls") {
    const flags = args.filter((a) => /^-[a-zA-Z0-9]+$/.test(a)), rest = args.filter((a) => !flags.includes(a));
    if (!flags.length || !flags.every((f) => /^-[laAhRtrSFG1]+$/.test(f)) || (rest.length > 0 && !paths(rest))) return part;
    // `ls -l` and `ls -a` alone miss the value PowerShell wants behind them; with a path, `ls -l src` is PowerShell's own.
    if (flags.every((f) => LS_OWN.test(f)) && !(flags.length === 1 && rest.length === 0 && /^-[la]$/i.test(flags[0]!))) return part;
    const all = flags.map((f) => f.slice(1)).join("");
    changed.add(`ls ${flags.join(" ")}`);
    return `${lead}Get-ChildItem${/[aA]/.test(all) ? " -Force" : ""}${all.includes("R") ? " -Recurse" : ""}${all.includes("1") && !all.includes("l") ? " -Name" : ""}${rest.length ? ` ${rest.join(", ")}` : ""}${tail}`;
  }
  if (name === "which") {
    if (has("which") || args.length !== 1 || !/^[\w.-]+$/.test(args[0]!)) return part;
    changed.add("which");
    return `${lead}where.exe ${args[0]}${tail}`;
  }
  if (name === "curl") { // in PowerShell 5.1 `curl` is Invoke-WebRequest, which takes none of curl's options
    if (!has("curl") || !args.some((a) => CURL_OPTION.test(a) && !WEB_REQUEST_SHORT.test(a))) return part;
    changed.add("curl");
    return `${lead}curl.exe${part.trimStart().slice(4)}`;
  }
  if (name === "mkdir") { // `mkdir -p x` is `mkdir -Path x` to PowerShell: it fails where bash is content, on a folder that is there
    if (args[0] !== "-p" || !paths(args.slice(1))) return part;
    changed.add("mkdir -p");
    return `${lead}New-Item -ItemType Directory -Force -Path ${args.slice(1).join(", ")}${tail} | Out-Null`;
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
    return `${lead}Get-Content -Path ${args[1]}${tail} | Measure-Object | ForEach-Object { $_.Count }`;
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
    return `${lead}${from}${tail} | ForEach-Object { ${lines ? "$_.Line" : "$_.ToString($PWD.Path)"} }`;
  }
  if (name === "find") { const made = find(args, changed); return made === undefined ? part : lead + made.replace("\u0000", tail); }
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
  return `Get-ChildItem -Path ${dir} -Recurse -Force${depth === undefined ? "" : ` -Depth ${depth - 1}`}${type === "f" ? " -File" : type === "d" ? " -Directory" : ""}${names.length ? ` -Include ${names.join(", ")}` : ""} -ErrorAction SilentlyContinue\u0000${not.map((g) => ` | Where-Object { $_.FullName -notlike ${g} }`).join("")} | ForEach-Object { $_.FullName }`;
}

/** One command or pipe, with no `&&`, `||` or `;` outside brackets. */
function simple(text: string, has: (p: string) => boolean, changed: Set<string>): string {
  const nulled = devNull(text, changed);
  const parts = cut(nulled, /\|(?!\|)/y);
  if (!parts || parts.some((p) => !p.text.trim())) return nulled;
  return parts.map((p, i) => {
    const made = i === 0 ? first(p.text, has, changed) : filter(p.text, has, changed);
    return made + (made !== p.text && p.sep && !/\s$/.test(made) ? " " : "") + p.sep;
  }).join("");
}

/** bash's `true` and `false`, which end a chain (`npm test || true`) and are no commands on Windows. */
const ALWAYS: Record<string, string> = { true: "[void]0", false: "Write-Error x -ErrorAction Ignore" };

/** How a part of a chain ended, as bash counts it: by its program's exit code where it ran one, else by `$?`. */
const ran = (code: string): string => `$global:LASTEXITCODE = $null; ${code.trim()}\n$__c = $?; if ($null -ne $LASTEXITCODE) { $__c = $LASTEXITCODE -eq 0 }\n`;

/** `a && b || c` as PowerShell 5.1 can run it: each part runs or not by how the chain stands, left to right, as in bash. */
function chain(statement: string, has: (p: string) => boolean, changed: Set<string>): string {
  const parts = cut(statement, /&&|\|\|/y);
  if (!parts) return statement;
  if (parts.length === 1) return simple(statement, has, changed);
  // A part that is empty or ends in a backtick is not a chain this file understands.
  if (parts.some((p) => !p.text.trim() || /`\s*$/.test(p.text))) return statement;
  changed.add(parts.some((p) => p.sep === "&&") ? "&&" : "||");
  if (parts.some((p) => p.sep === "||") && parts.some((p) => p.sep === "&&")) changed.add("||");
  const part = (text: string): string => ran(ALWAYS[text.trim()] ?? simple(text, has, changed));
  let out = part(parts[0]!.text);
  for (let i = 1; i < parts.length; i++) out += `if (${parts[i - 1]!.sep === "&&" ? "$__c" : "-not $__c"}) {\n${part(parts[i]!.text)}}\n`;
  // The line ends as its chain did: a failed last part still makes the script end with code 1, with nothing printed.
  return `${out}if (-not $__c) { Write-Error x -ErrorAction Ignore }`;
}

/**
 * `command` as Windows PowerShell 5.1 runs it. Only for a line a model wrote: IMPEX's own scripts are PowerShell already.
 */
export function forPowerShell(command: string, o: PowerShellOptions = {}): ForPowerShell {
  const has = o.has ?? onPath;
  const statements = cut(command, /;|\r?\n/y);
  if (!statements) return { script: command, changed: [] };
  const changed = new Set<string>();
  let script = "";
  for (const s of statements) {
    const fixed = s.text.trim() ? chain(s.text, has, changed) : s.text;
    // A chain is several lines: what follows it starts on a line of its own.
    script += fixed + (fixed !== s.text && fixed.includes("\n") && s.sep === ";" ? "\n" : s.sep);
  }
  return changed.size ? { script, changed: [...changed] } : { script: command, changed: [] };
}

/** Said behind a failure of a rewritten line, so the model reads the errors against what really ran. */
export const ranAsNote = (p: ForPowerShell): string =>
  p.changed.length ? `\n(Windows PowerShell 5.1 has no ${p.changed.join(", ")}: the line was run as\n${p.script}\n)` : "";
