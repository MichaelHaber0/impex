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
import { BLOCK, commandParts, noteValues, redirected, sayings, withoutRedirects, WORD_BRACES, type Part, type Step, type Values } from "../../shared/command-parts.ts";
import { readStart } from "../../shared/read-start.ts";
import { realish } from "../../shared/realpath.ts";
import { FETCHES, fetchesInCode, NETWORK_CODE, programsStarted, recipes, talksToNetwork, unknownLibraries, VALUE } from "./code-reach.ts";
import { NewFiles } from "./new-files.ts";
import { besideOthers, markScratch, nobodyElses, ownScratch, watchScratch, type NamedFile } from "./scratch.ts";

const LANDS_HERE = /(?:^|\/)(?:downloads?|node_modules|site-packages|\.git|\.playwright-mcp|attachments?|screenshots)(?:\/|$)/i;
/** Where mail, chats and browsers keep what others wrote. */
const MAIL_AND_CHATS = /\/library\/(?:messages|mail)(?:\/|$)|^\/var\/(?:spool\/)?mail(?:\/|$)|\/(?:\.?thunderbird|\.mozilla|\.config\/(?:google-chrome|chromium)|appdata\/(?:local|roaming)\/(?:google|mozilla|microsoft\/(?:edge|outlook)))(?:\/|$)/i;
/** Another name for the folder a program works in, or for `/`: what lies behind it is not looked up. */
const PROC = /^\/proc\/[^/]+\/(?:cwd|root)\/./;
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

/** A tool wrote this file (or a folder with everything in it): marked when the task had read outside text, unmarked when a clean task wrote it anew. */
export function noteWritten(file: string, tainted: boolean | undefined): void {
  const k = carrierKey(file);
  if (tainted ? carriers.has(k) : !carriers.has(k)) return;
  if (tainted) carriers.add(k); else carriers.delete(k);
  while (carriers.size > MAX_CARRIERS) carriers.delete(carriers.values().next().value as string);
  try { carriersFile?.write([...carriers]); } catch { /* the mark holds in this process, and the next write saves it */ }
}

/** Whether IMPEX wrote this file, or the folder it lies in, in a task that had read outside text. */
export function carriesOutsideText(file: string): boolean {
  if (carriers.size) for (let k = carrierKey(file), up; ; k = up) { if (carriers.has(k)) return true; if ((up = path.posix.dirname(k)) === k) break; }
  return false;
}

/** Only the names of files are shown. */
const LISTS = /^\s*(?:ls|dir|gci|get-childitem)\b[^|;&\n]*$/i;
/** Every file below a folder is read: `grep -r x .`, `rg x`, `Get-ChildItem -Recurse | Select-String x`, `find . -exec cat {} +`. */
const READS_BELOW = /\brg\b|\b[ef]?grep\b[^|;&]*\s(?:-\w*r\w*|--(?:dereference-)?recursive)\b|\b(?:gci|get-childitem|dir|ls)\b[^|;&]*\s-r\w*\b|\bfindstr\b[^|;&]*\s\/s\b|\bfind\b.*(?:\s-exec\b|\bxargs\b)/i;
const wildcard = (name: string): RegExp => new RegExp(`^${name.toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")}$`);
const isFolder = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

/** A command that names one of those files: by its path, its bare name, a wildcard, or the folder it reads as a whole (E-1518). */
function namesCarrier(command: string, dir: string): boolean {
  if (!carriers.size) return false;
  const c = command.toLowerCase();
  const words = [...new Set([...command.matchAll(/[^\s"'`;|&<>()=,]+/g)].map((m) => slashed(m[0])))];
  const names = [...carriers].map((k) => path.posix.basename(k)).filter((name) => c.includes(name));
  const below = READS_BELOW.test(command);
  const wild = words.filter((w) => /[*?]/.test(w)).map((w) => {
    const at = w.slice(0, w.search(/[*?]/)).lastIndexOf("/") + 1;
    return { folder: w.slice(0, at), deep: w.slice(at).includes("/"), name: wildcard(w.slice(w.lastIndexOf("/") + 1)) };
  });
  if (!names.length && (LISTS.test(command) || (!below && !wild.length))) return false;
  const named = words.filter((w) => !/^-|[*?]/.test(w)).map((w) => path.resolve(dir, w)).filter(isFolder);
  // The name of one, unless another file is there under it: "index.html" is not always the page that was marked.
  const another = (w: string) => { const at = [dir, ...named].map((f) => path.resolve(f, w)); return !at.some(carriesOutsideText) && at.some((f) => fs.existsSync(f)); };
  if (names.some((name) => { const uses = words.filter((w) => w.toLowerCase().includes(name)); return !uses.length || !uses.every(another); })) return true;
  if (LISTS.test(command) || (!below && !wild.length)) return false;
  const inside = (k: string, folder: string, deep: boolean) => (deep ? k.startsWith(`${carrierKey(folder)}/`) : path.posix.dirname(k) === carrierKey(folder));
  // A Word, Excel or PDF file shows nothing of its text in a command.
  return [...carriers].filter((k) => !/\.(?:docx|xlsx|pdf)$/.test(k)).some((k) => below
    ? (named.length ? named : [dir]).some((f) => inside(k, f, true)) && (!wild.length || wild.some((w) => w.name.test(path.posix.basename(k))))
    : wild.some((w) => w.name.test(path.posix.basename(k)) && [dir, ...named].some((f) => inside(k, path.resolve(f, w.folder), w.deep))));
}

/** Whether text written by others lands at this path; "temp" for the system's temporary folders, where a task's own scratch files are too. */
function landing(p: string): "others" | "temp" | undefined {
  const s = slashed(p);
  if (CLONES.test(s) || PROC.test(s) || carriesOutsideText(p)) return "others";
  const rest = insideOwnPlace(s);
  if (rest !== undefined) return LANDS_HERE.test(rest) ? "others" : undefined;
  return LANDS_HERE.test(s) || MAIL_AND_CHATS.test(s) ? "others" : inSystemTemp(s) ? "temp" : undefined;
}

const HOME_NAME = /^(?:~|\$HOME|\$\{HOME\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%)(?=[\\/]|$)/i;
/** The home folder, or one above it: Downloads lies in it, though nobody names it. */
function holdsDownloads(folder: string): boolean {
  const s = slashed(folder.replace(HOME_NAME, () => os.homedir())).toLowerCase();
  return s === "/" || /^[a-z]:\/?$/.test(s) || `${slashed(os.homedir()).toLowerCase()}/`.startsWith(`${s}/`);
}
const atHome = (word: string, cwd: string): boolean => holdsDownloads(HOME_NAME.test(word) ? word : path.resolve(cwd, word));
/** `~/*` with more behind it: the folder that such a pattern goes through. */
const PATTERN_THROUGH = /^((?:[~$%]|[A-Za-z]:|[\\/]\w)[^*?[]*)[\\/][^\\/]*[*?[][^\\/]*[\\/]./;

/** A path where text written by others lands: downloads, dependencies, cloned repositories, the system's temporary folders, attachments. */
export function thirdPartyPath(p: string): boolean {
  const where = landing(p);
  return where === "others" || (where === "temp" && !ownScratch(p));
}

// The temporary folder by its variable: `$TMPDIR/x`, `${TMPDIR:-/tmp}/x`, `$env:TEMP\x`, `%TEMP%\x` (E-1547). `$tmp` is a script's own name.
const TEMP_NAME = /^(?:\$TMPDIR|\$\{TMPDIR(?::?-[^}]*)?\})(?=[\\/]|$)/;
const WINDOWS_TEMP_NAME = /^(?:\$env:(?:TEMP|TMP)|\$\{env:TE?MP\}|%TE?MP%|(?:\$env:LOCALAPPDATA|\$\{env:LOCALAPPDATA\}|%LOCALAPPDATA%)[\\/]Temp)(?=[\\/]|$)/i;
/** `%LOCALAPPDATA%\Temp` is it too, unless somebody moved TEMP. */
const localTemp = (): string => (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Temp") : os.tmpdir());
const tempNamed = (w: string): string => w.replace(TEMP_NAME, () => os.tmpdir()).replace(WINDOWS_TEMP_NAME, (name) => (/LOCAL/i.test(name) ? localTemp() : os.tmpdir()));
/** An option that its value is glued to: `-Path:C:\x`, `-f/tmp/x`. */
const OPTION = /^--?[A-Za-z][\w-]*:?(?=[\\/~$%]|[A-Za-z]:[\\/])/;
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
  // The pattern of `grep -v`, unless an option brings its own: in `grep -e foo -v file` the word is the file.
  new RegExp(String.raw`\b[ef]?grep\s+(?:-[abcEFGHhIiLlnoPqRrsTUwxyZz]+\s+)*-[abcEFGHhIiLlnoPqRrsTUvwxyZz]*v[abcEFGHhIiLlnoPqRrsTUvwxyZz]*\s+(?:-[abcEFGHhIiLlnoPqRrsTUvwxyZz]+\s+)*(?!-)${WORD}`, "g"),
  new RegExp(String.raw`(?<=\s)-(?:Exclude|c?notmatch|c?notlike)\s+${WORD}(?:\s*,\s*${WORD})*`, "gi"),
  // `./node_modules/.bin/vitest` is `npx vitest`: judged by the program's name.
  /(?<=^|[\n;|&(])[ \t]*(?:\.[\\/])?node_modules[\\/]\.bin[\\/](?=[\w.-]+(?:[\s;|&)]|$))/g,
  // Its own name says nothing: `echo $env:TEMP`.
  /(?<=^|[\n;])[ \t]*(?:(?:echo|Write-Output|Write-Host)[ \t]+)?(["']?)(?:\$env:(?:TEMP|TMP)|\$\{env:TE?MP\}|\$\{?TMPDIR\}?|%TE?MP%)\1[ \t]*(?=$|[\n;])/gi,
  // Nor is what it only removes or makes (E-1547).
  new RegExp(String.raw`(?<=^|[\n;|&(])[ \t]*(?:(?:then|else|do|sudo)[ \t]+)*(?:rm|rmdir|unlink|mkdir|touch|Remove-Item)(?=[ \t])(?:[ \t]+(?!-[A-Za-uw-z]*v|--verbose|${ALL_OF_IT})${WORD}(?=[\s;|&()]|$))+`, "gi"),
];

/** The word before which this text ends goes to a program that takes it as it is, or is written to. A blank belongs to no word: 30 file names could be cut in 2^30 ways (E-2350). */
const TAKEN_AS_IT_IS = /(?:^|[\n;|&({])[ \t]*(?:(?:if|then|else|do|while|until|!|sudo|time)[ \t]+)*(?:cat|cd|pushd|ls|find|mkdir|rmdir|rm|touch|cp|mv|ln|head|tail|wc|grep|sort|diff|stat|chmod|test|\[|Set-Location|sl|Push-Location|Get-ChildItem|gci|Get-Content|gc|New-Item|ni|Remove-Item|ri|Copy-Item|Move-Item|Set-Content|Out-File|Test-Path)(?:[ \t]+[^ \t\n;|&(){}"'`$<>]+)*[ \t]+["']?$|>[ \t]*["']?$/i;

/** A word of a command that names a path where others' text lands. */
function namesThirdPartyPath(given: string): boolean {
  let command = joinTempName(given);
  for (const out of LEFT_OUT) command = command.replace(out, " ");
  for (const m of command.matchAll(PATH_WORD)) {
    const option = OPTION.exec(m[0])?.[0].length ?? 0;
    const w = tempNamed(m[0].slice(option));
    if (!/[\\/]/.test(w) || isUrl(w)) continue;
    const through = PATTERN_THROUGH.exec(w);
    if (through && holdsDownloads(through[1]!)) return true;
    const where = landing(w);
    if (where === undefined) continue;
    const named = where === "temp" ? (option ? undefined : fileNamed(command, m.index, m.index + m[0].length)) ?? globFolder(w) : undefined;
    if (named === undefined || !ownScratch(named)) return true;
    // `p=/tmp/x/mail; cat "$p.txt"`: a name that is put together later may be the one of a file beside it (E-1644).
    if (besideOthers(named) && !TAKEN_AS_IT_IS.test(command.slice(0, m.index))) return true;
  }
  return /\bGetTempPath\(\)/i.test(command);
}

/**
 * Whether a path leads to somebody else's place from where the command works: `cat ../mail.txt` in a temporary folder, `cat tmp/a.txt`
 * in `/`. One whose start cannot be told (`$D/../mail.txt`) may do so as soon as a temporary folder plays a part.
 */
function leadsOut(text: string, known: Known, dirs: Iterable<string> = known.dirs): boolean {
  for (const [w] of text.matchAll(PATH_WORD)) {
    const up = /(?:^|[\\/{])\.\.(?:[\\/}]|$)/.test(w);
    if (!(up || /[\\/]/.test(w)) || isUrl(w) || path.isAbsolute(w)) continue; // a whole path is judged by its own words
    if (up && (known.temps.has(UNKNOWN) || (/[$%*?[{]/.test(w) && (known.namesTemp || known.temps.size > 0)))) return true;
    if (/[$%*?[{~]/.test(w) || (!up && landing(w) !== undefined)) continue;
    for (const d of dirs) if (thirdPartyPath(path.resolve(d, w))) return true;
  }
  return false;
}
/** `cd "$D"`, in a command that names or makes a temporary folder. */
const UNKNOWN = "?";

// Time passes here, in which somebody else can put a file there or add to it.
const PAUSE = /\b(?:sleep|settimeout|setinterval|inotifywait|fswatch|entr|chokidar|nodemon|flock|watch(?:file)?|wait(?:[-_]\w+)?)\b|\btail\s+-\w*f/i;
const LOOP = /\b(?:while|until)\b/i;
/** The part that only looks at a file: `cat file`, `[ -f file ]`, `existsSync("file")`. */
const LOOKS = /(?:(?:^|[\n;|&(){}])[ \t]*(?:(?:if|then|else|do)[ \t]+)?(?:cat|head|tail|less|more|wc|grep|ls|stat|find|test|\[|type|gc|get-content|test-path)[ \t][^\n;|&(){}]*|\bexists\w*\(["']?)$/i;
/** A part of its own at the start of a line or after `;`, with nothing before it that decides whether it runs. */
const SURELY = /^(?:(?!\b(?:if|for|while|until|case|function|exit|return|exec)\b)[^{}()|&])*(?:^|[;\n])[^{}()|&;\n]*$/;

/** Whether the file named at `i`..`j` may be one that a command waits for until somebody else puts it there. */
function awaited(text: string, i: number, j: number): boolean {
  const before = text.slice(0, i), after = text.slice(j);
  const waitsAfter = PAUSE.test(after) || LOOP.test(after);
  if (/>\|?[ \t]*["']?$/.test(before)) return waitsAfter && !SURELY.test(before); // the command itself makes it here
  return PAUSE.test(before) || LOOP.test(before.slice(before.lastIndexOf("\n") + 1)) || (waitsAfter && LOOKS.test(before));
}

const MAX_NAMED = 100;

/** The files in a temporary folder that a command names, or the scripts of earlier steps that it runs. */
function scratchNamedIn(command: string, powershell: boolean, scripts: readonly string[]): NamedFile[] {
  let { command: line, texts } = splitCommand(command, powershell);
  if (texts.some((t) => !t.closed)) [line, texts] = [command, []];
  const out = new Map<string, NamedFile>();
  for (const [n, text] of [joinTempName(line), ...texts.map((t) => t.body), ...scripts].entries()) {
    for (const m of text.matchAll(PATH_WORD)) {
      const end = m.index + m[0].length;
      const named = landing(tempNamed(m[0])) === "temp" ? fileNamed(text, m.index, end) : undefined;
      if (named === undefined) continue;
      const file = path.resolve(named);
      const known = out.get(file);
      if (known) known.awaited ||= n > 0 && awaited(text, m.index, end);
      else if (out.size < MAX_NAMED) out.set(file, { file, awaited: awaited(text, m.index, end) });
    }
  }
  return [...out.values()];
}

/**
 * What a command line met when it last began to run, by its folder and its words: the time (E-1991), what was in the files that it
 * may have read and that have changed since, and which of them an earlier step had written (E-1992).
 */
const began = new Map<string, { at: number; was: Map<string, string>; fresh: string[] }>();
/** Characters that are kept for a command while it runs. */
const MAX_KEPT = 20_000_000;
const lineOf = (command: string, cwd: string | undefined): string => `${path.resolve(cwd ?? process.cwd())}\n${command}`;

/**
 * Runs a command and remembers what it left in the system's temporary folder (E-1547): the task's own, unless the command or
 * the task brought outside text. That is judged after the run by `commandIsThirdParty`, as the agent does.
 */
export async function keepingScratch<T>(command: string, cwd: string | undefined, ctx: { tainted?: boolean }, run: () => Promise<T>, o: TrustOptions = {}): Promise<T> {
  const tainted = Boolean(ctx.tainted);
  const line = lineOf(command, cwd), read = o.read ?? readSmall, was = new Map<string, string>();
  let left = MAX_KEPT;
  const noting = (f: string): string | undefined => { const text = read(f); if (text !== undefined && !was.has(f) && (left -= text.length) > 0) was.set(f, text); return text; };
  began.delete(line);
  const scripts = judgeCommand(command, cwd, { ...o, read: noting }, true).read;
  began.set(line, { at: Date.now(), was, fresh: scripts.map((t) => t.to[0]!) });
  if (began.size > 20) began.delete(began.keys().next().value!);
  const watch = watchScratch(scratchNamedIn(command, (o.platform ?? process.platform) === "win32", scripts.map((t) => t.body)));
  try {
    return await run();
  } finally {
    for (const [f, text] of was) if (read(f) === text) was.delete(f);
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

/** A command whose output can carry text from the network (it downloads, or talks to another machine). */
export function fetchesRemote(command: string): boolean {
  return FETCHES.test(command);
}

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
  "mktemp", "tac", "rev", "paste", "fold", "od", "xxd", "hexdump", "expr", "bc", "shasum", "cksum", "truncate", ":", "umask", "ulimit", "shift", "shopt",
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
/** An option of a package manager whose value is a word of its own: `npm run --prefix web build`. */
const PM_VALUE = /^(?:--(?:prefix|dir|cwd|loglevel|workspace|filter|reporter|script-shell)|-[CwF])$/;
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
/** `$(...)` in `$(...)`: nobody writes that many. */
const MAX_WITHIN = 40;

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
    const { data, more } = readStart(file, 512_000); // it may hold more than it says (E-1767)
    return more ? undefined : data.toString("utf8");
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

/** The settings of the git repository holding `dir`; undefined when `dir` is in no repository. */
function repoConfig(dir: string, read: (f: string) => string | undefined): string | undefined {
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
    if (config !== undefined) return config;
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

export const gitConfigAt = (dir: string): string | undefined => repoConfig(dir, readSmall);

/** The remote URLs of the repository holding `dir`; undefined when `dir` is in no repository. */
const repoRemotes = (dir: string, read: (f: string) => string | undefined): string[] | undefined => {
  const config = repoConfig(dir, read);
  return config === undefined ? undefined : [...config.matchAll(/^\s*url\s*=\s*(.+?)\s*$/gm)].map((m) => m[1]!);
};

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
  return carriesOutsideText(abs) || thirdPartyPath(rel) || /^repos(?:[\\/]|$)/i.test(rel) || inForeignRepo(abs, o);
}

/** A place where others' text lands, or a repository cloned from someone else. */
export function thirdPartyPlace(p: string, o: TrustOptions = {}): boolean {
  return thirdPartyPath(p) || inForeignRepo(p, o);
}

/**
 * Splits a command line into the simple commands in it, each a list of words, quotes kept on the words. `{}` (the
 * placeholder of find and xargs) and `\;` (find's end) stay words of the command they belong to.
 */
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

type Shell = "bash" | "powershell" | "cmd";

/** A text of the command line, and the files it is written to. `disk`: it comes from a file that was there before. */
interface Text extends CarriedText { to: string[]; depth: number; disk?: true }
/** A program that ran. `fills`: a part of its words is what another program prints. */
interface Ran { program: string; args: string[]; fills: boolean }

/** What is known of a whole command line, with the shells and scripts it runs. */
interface Known {
  ran: Ran[];
  texts: Text[];
  /** What the line wrote to a file, one after the other, also when it removes the file at its end. Undefined: that cannot be told. */
  written: Map<string, (string | undefined)[]>;
  /** A program got a file that held something which cannot be told, and which the line wrote over later. */
  lost: boolean;
  /** The folders it worked in, and the temporary ones of them, with `UNKNOWN` for one whose name cannot be told. */
  dirs: Set<string>;
  temps: Set<string>;
  /** It names a temporary folder, or makes one with mktemp. */
  namesTemp: boolean;
  /** The folders of the scripts and packages it runs: what those name may lie there. */
  near: Set<string>;
  /**
   * For `node x.js` without an x.js (E-1991): when the line began to run, every folder it may be in, as each `cd` can fail, and
   * whether nobody can tell where it looks or what `node` is there.
   */
  since: number | undefined;
  places: Set<string>;
  unsure: boolean;
  /** Only what the line reads is asked for: it is followed to its end, also behind a part that brings outside text. */
  all: boolean;
}

interface Ctx {
  cwd: string;
  /** The folders it may still be in, as a `cd` can fail, and whether the last `cd` surely did not. */
  maybe: string[];
  sure: boolean;
  depth: number;
  /** In how many `$(...)` it stands. */
  within: number;
  o: TrustOptions;
  read: (f: string) => string | undefined;
  /** Whose words the command is in. */
  shell: Shell;
  /** The texts the command line carries (a here-document), in the order of their marks. */
  texts: Text[];
  /** What runs in its `$(...)`, in the order of their marks. */
  runs: string[];
  /** What the names in it stand for. */
  values: Values;
  /** What a pipe brings: texts, or "unknown" for what another program prints. Undefined: there is no pipe. */
  fed: Text[] | "unknown" | undefined;
  /** What the command prints, in the same way. */
  gives: Text[] | "unknown";
  /** What runs when the shell ends: `trap '...' EXIT`. */
  later: string[];
  known: Known;
}

// ------------------------------------------------------------------ texts: what a command is given, prints and writes

/** The texts given to these words by a here-document. */
const ownTexts = (words: string[], ctx: Ctx): Text[] => carriedIn(words.map((w) => unfilled(w, ctx.runs))).map((n) => ctx.texts[n]).filter((t) => t !== undefined);
const newText = (body: string, ctx: Ctx, more: Partial<Text> = {}): Text => ({ body, literal: true, closed: true, to: [], depth: ctx.depth, ...more });

/** What a word says when its shell has filled it in; undefined when that cannot be told. */
const said = (word: string, ctx: Ctx): string[] | undefined => (ctx.shell === "bash" ? sayings(word, ctx.values) : /^'[^']*'$|^"[^"$`]*"$|^[^"'$`\u0002]+$/.test(word) ? [handedOn(unquote(word))] : undefined);
/** The files that a word may name. */
const filesNamed = (word: string, ctx: Ctx): string[] => (said(word, ctx) ?? [unquote(word)]).map((n) => path.resolve(ctx.cwd, tempNamed(n)));
const isText = (t: string | undefined): t is string => t !== undefined;
/** What is in a file: all that this command line wrote there and what is there now. Empty when the last of it cannot be told. */
const contentsOf = (file: string, ctx: Ctx): string[] => (lastIn(file, ctx) === undefined ? [] : [...new Set([...(ctx.known.written.get(file) ?? []), ctx.read(file)])].filter(isText));
const lastIn = (file: string, ctx: Ctx): string | undefined => ctx.known.written.get(file)?.at(-1) ?? ctx.read(file);
const noteWrote = (file: string, text: string | undefined, { written }: Known): void => { written.set(file, [...(written.get(file) ?? []), text]); };

/** What a command reads: the text or file given to it, else what a pipe brings. Undefined: nothing is given to it. */
function inputOf(raw: string[], ctx: Ctx): Text[] | "unknown" | undefined {
  const out = ownTexts(raw, ctx);
  for (const { word } of redirected(raw, "<<<")) {
    const values = said(word, ctx);
    if (!values) return "unknown";
    out.push(...values.map((v) => newText(`${v}\n`, ctx)));
  }
  for (const file of redirected(raw, "<").flatMap(({ word }) => filesNamed(word, ctx))) {
    const texts = contentsOf(file, ctx);
    if (!texts.length) return "unknown";
    out.push(...texts.map((t) => newText(t, ctx, { disk: true })));
  }
  return out.length ? out : ctx.fed;
}
/** The code that a shell or an interpreter without a script gets. A loop or a group may hand on any text of the line. */
const codeGiven = (raw: string[], ctx: Ctx): Text[] | "unknown" => inputOf(raw, ctx) ?? ctx.texts;

/** Programs that print what they are told, and those that print what they read as it is, or lines of it. */
const SAYS = new Set(["echo", "printf", "write-output", "write-host", "write"]);
const AS_IT_IS = new Set(["cat", "type", "get-content", "gc", "tee", "tee-object", "head", "tail", "grep"]);
const PS_WRITES = new Set(["set-content", "sc", "add-content", "ac", "out-file", "tee-object", "new-item", "ni"]);

/** Remembers what a command prints, and what it writes to files. */
function handOn(program: string, args: string[], raw: string[], ctx: Ctx): void {
  const input = inputOf(raw, ctx);
  const names = args.filter((a, i) => !/^-./.test(unquote(a)) && !/^-(?:encoding|width|value|delimiter|inputobject|stream|itemtype|type)$/i.test(unquote(args[i - 1] ?? "")));
  if (SAYS.has(program)) {
    const words = args.filter((a) => !/^-\w$/.test(a)).map((a) => said(a, ctx)?.[0]);
    ctx.gives = Array.isArray(input) && input.length ? input : words.includes(undefined) ? "unknown" : [newText(`${words.join(" ").replaceAll("\\n", "\n")}${program === "printf" || args[0] === "-n" ? "" : "\n"}`, ctx)];
  } else if (AS_IT_IS.has(program)) {
    const files = /^tee/.test(program) ? [] : program === "grep" ? names.slice(1) : names.filter((n) => n !== "-");
    const texts = files.flatMap((n) => filesNamed(n, ctx)).map((f) => contentsOf(f, ctx).map((t) => newText(t, ctx, { disk: true })));
    ctx.gives = !files.length ? input ?? [] : texts.some((t) => !t.length) ? "unknown" : texts.flat();
  } else if (program === "") ctx.gives = input ?? [];
  for (const { word, append } of redirected(raw, ">")) noteFile(word, ctx.gives, append, ctx);
  if (program === "tee") for (const n of names) noteFile(n, input ?? [], args.some((a) => /^(?:-a|--append)$/.test(a)), ctx);
  if (PS_WRITES.has(program)) {
    const at = args.findIndex((a) => /^-(?:path|literalpath|filepath|lp)$/i.test(a));
    const to = at < 0 ? names[0] : args[at + 1];
    if (to) noteFile(to, input ?? "unknown", /^a/.test(program) || args.some((a) => /^-append$/i.test(a)), ctx);
  }
  if (program === "sed" && args.some((a) => /^(?:-[a-zA-Z]*i|--in-place)/.test(unquote(a)))) for (const n of names) for (const f of filesNamed(n, ctx)) if (ctx.known.written.has(f)) noteWrote(f, undefined, ctx.known);
}

function noteFile(word: string, texts: Text[] | "unknown", append: boolean, ctx: Ctx): void {
  const { texts: all } = ctx.known;
  for (const file of filesNamed(word, ctx)) {
    if (texts === "unknown") { if (!append) noteWrote(file, undefined, ctx.known); continue; }
    for (const t of texts) if (!t.disk) { t.to.push(file); if (!all.includes(t)) all.push(t); }
    noteWrote(file, (append ? lastIn(file, ctx) ?? "" : "") + texts.map((t) => t.body).join(""), ctx.known);
  }
}

/** `cp /tmp/a.js b.js && node b.js; rm b.js`: remembers that b.js held what a.js holds. So does a link. */
function noteCopied(args: string[], ctx: Ctx): void {
  const names = args.filter((a, i) => !/^-/.test(unquote(a)) && !/^-(?:e(?:rror)?a(?:ction)?|filter|include|exclude)$/i.test(unquote(args[i - 1] ?? ""))).map((n) => filesNamed(n, ctx)[0]!);
  const to = names.pop();
  if (to === undefined) return;
  for (const from of names) {
    const text = lastIn(from, ctx);
    if (text !== undefined) for (const file of [...(names.length > 1 ? [] : [to]), path.join(to, path.basename(from))]) noteWrote(file, text, ctx.known);
  }
}

// ------------------------------------------------------------------ texts: what they reach for when a program reads or runs them

const names = (s: string): Set<string> => new Set(s.split(" "));
/** Programs that write, move, show or compare files, or only say something: a text goes through them as it is and nothing in it runs. */
const HANDLES = names("= : true false test [ [[ exit return break continue shift set shopt umask export unset local declare typeset readonly let trap for foreach case esac fi done in if switch function param timeout cd chdir pushd popd pwd ls dir tree mkdir md rmdir rd rm del unlink touch cp copy mv move ln chmod chown cat type tee echo printf head tail wc nl tac rev cut tr uniq sort comm diff cmp grep egrep fgrep rg paste join fold column seq yes od xxd hexdump strings base64 md5sum sha1sum sha256sum shasum cksum truncate split basename dirname realpath readlink stat file du df date whoami hostname uname id uptime free nproc which where hash jobs wait sleep kill pkill killall ps clear history tput mktemp jq yq tsc "
  + "set-content sc add-content ac out-file get-content gc get-childitem gci new-item ni remove-item ri copy-item cpi move-item mi rename-item rni test-path set-location sl get-location gl push-location pop-location resolve-path rvpa split-path join-path write-output write write-host write-error write-warning write-verbose out-null out-host out-string select-string sls select-object select sort-object measure-object measure where-object ? format-table ft format-list fl get-filehash get-date get-item gi get-command gcm convertto-json convertfrom-json compare-object start-sleep get-process gps");
const GIT_HANDLES = names("add commit status init diff log show rm mv branch checkout switch restore tag stash rev-parse ls-files blame reset apply reflog shortlog describe check-ignore --version");
/** Programs that read code and run none of it, unless a text of the line is their own configuration. */
const READS_CODE = names("eslint prettier biome stylelint ruff black flake8 pylint isort mypy pyright tsc rustfmt gofmt gcc g++ cc clang clang++ javac rustc");
const CONFIGURES = /(?:^|[\\/])\.?(?:eslint|prettier|biome|stylelint|ruff|flake8|pylint|mypy|pyproject|setup|tsconfig)[\w.-]*$/i;
/** Programs that run the tests of a project or pack its code. */
const TESTS_OR_PACKS = names("jest vitest mocha ava c8 nyc jasmine karma pytest vite webpack rollup esbuild parcel next nuxt astro svelte-kit tsup tsdx babel swc");
/** The program that `npx x` or `python3 -m x` runs, else the program itself. */
const reallyRan = ({ program, args }: Ran): string => (/^(?:npx|pnpx|bunx)$/.test(program) ? programName(args.find((a) => !a.startsWith("-")) ?? "") : /^(?:python3?|py)$/.test(program) && args[0] === "-m" ? (args[1] ?? "").toLowerCase() : program);
const readsCode = (r: Ran): boolean => READS_CODE.has(reallyRan(r)) && !r.fills;
const testsOrPacks = (r: Ran): boolean => TESTS_OR_PACKS.has(reallyRan(r)) || (/^node(?:js)?$/.test(r.program) && r.args.includes("--test")) || (/^py/.test(r.program) && /^(?:unittest|doctest|coverage)$/.test(reallyRan(r)));

/** What a program prints that no text can decide. */
const SAYS_LITTLE = names("mktemp pwd get-location gl date get-date dirname basename split-path join-path whoami hostname uname id nproc which where command get-command wc seq uuidgen");

const isMessage = (r: Pick<Ran, "program" | "args">): boolean => r.program === "git" && /^(?:commit|tag)$/.test(r.args[0] ?? "");

/** Whether this program can do nothing with a text of the line but write it, move it or show it. */
function onlyHandles(r: Ran): boolean {
  const { program, args } = r;
  const first = args[0] ?? "";
  if (r.fills && !SAYS.has(program) && !isMessage(r)) return false;
  if (args.some((a) => /^--(?:filter|compress-program|files0-from|pre|pathspec-from-file|hostname-bin)\b/.test(a))) return false;
  if (program === "git") return GIT_HANDLES.has(first) || (first === "config" && args.some((a) => /^(?:user|init|commit|color|advice)\.|^core\.(?:autocrlf|eol|quotepath|safecrlf|filemode)$/i.test(a)));
  if (/^node(?:js)?$/.test(program)) return /^(?:-c|--check|-v|--version)$/.test(first);
  if (/^(?:python3?|py)$/.test(program)) return /^(?:-V|--version)$/.test(first) || (first === "-m" && /^(?:py_compile|compileall|json\.tool)$/.test(args[1] ?? ""));
  if (RUNS_SCRIPTS.has(program)) return /^(?:init|pkg|-v|--version|run|run-script|test|t|tst|start)$/.test(first); // what a script runs is judged by itself
  if (program === "find") return !args.some((a) => /^-(?:exec|execdir|ok|okdir|files0-from)$/.test(a));
  if (program === "sed") return !args.some((a) => /^(?:-[a-zA-Z]*f|--file)/.test(a));
  if (program === "awk") return !args.some((a) => /^(?:-f|--file)|getline/.test(a));
  return HANDLES.has(program);
}

/** Lists of what a tool leaves out, and where a package says that it comes from: nothing is read there. */
const LEFT_ALONE = [/["'\w]*(?:exclude|ignore)\w*["']?\s*[:=(]\s*\[[^\]]*\]/gi, /"(?:repository|homepage|bugs|funding|author|\$schema)"\s*:\s*(?:"[^"\n]*"|\{[^{}]*\})/g];
/** A folder where others' text lands, by its name alone: `path.join(home, "Downloads", name)`. */
const OTHERS_FOLDER = /["'`](?:downloads?|attachments?|screenshots)["'`]/i;
const DOCUMENT = /\.(?:md|markdown|rst|adoc|html?|css|s[ac]ss|less|svg)$/i;
const DATA = /\.(?:jsonl?|json5|ndjson|ya?ml|toml|ini|cfg|conf|env|csv|tsv|txt|xml|sql|lock|log|properties)$|(?:^|[\\/])(?:\.[\w.-]+|license|notice|changelog|readme)$/i;
const OTHER_LANGUAGE = /\.(?:pl|pm|rb|php|go|rs|java|c|cc|cpp|cxx|h|hpp|cs|fs|vb|kts?|swift|scala|lua|r|jl|dart|exs?|clj|hs|ml|groovy|gradle|tcl)$/i;
const MAKEFILE = /(?:^|[\\/])(?:gnu)?makefile$|\.(?:mk|mak)$/i;
const MAKES = /^(?:g|mingw32-)?make$/;

/** The shell that reads a script, by its name or its first line. */
function shellOf(file: string, body: string): Shell | undefined {
  if (/\.psm?1$/i.test(file)) return "powershell";
  if (/\.(?:bat|cmd)$/i.test(file)) return "cmd";
  return /\.(?:sh|bash|zsh)$|(?:^|[\\/])\.(?:bash|zsh)?(?:rc|env|_?profile)$|[\\/](?:\.husky|hooks)[\\/][^\\/]+$/i.test(file) || /^#!.*\b(?:ba|z|da)?sh\b/.test(body) ? "bash" : undefined;
}

const RELATIVE = /(\bfrom\s*|\b(?:require|import)\s*\(\s*|\bimport\s+)(["'`])(\.{1,2}\/[^"'`\n]*)\2/g;
const FROM_ITS_FOLDER = /(?:\b__dirname|\bimport\.meta\.dirname|\bdirname\((?:[^()\n]|\([^()\n]*\))*\))\s*,\s*((?:(["'])[^"'\n]*\2\s*,?\s*)+)/g;
const strings = (list: string): string => [...list.matchAll(/(["'])([^"'\n]*)\1/g)].map((m) => m[2]!).join("/");

/** `leadsOut` for program code: what it loads, and what it joins to its own folder, is looked up from there. */
function codeLeadsOut(code: string, file: string | undefined, known: Known): boolean {
  if (!/\.\./.test(code)) return leadsOut(code, known);
  const own: string[] = [];
  const rest = code.replace(RELATIVE, (_, before: string, _q, p: string) => { own.push(p); return before; }).replace(FROM_ITS_FOLDER, (_, list: string) => { own.push(strings(list)); return ""; })
    .replace(/(["'])\.\.\1(?:\s*,\s*(["'])[^"'\n]*\2)+/g, (list) => `"${strings(list)}"`);
  return leadsOut(rest, known) || own.some((p) => leadsOut(p, known, file ? [path.dirname(file)] : known.dirs));
}

/** A Python module that is a file of the project. */
function isOwnModule(module: string, file: string | undefined, ctx: Ctx): boolean {
  const [first, ...rest] = module.split(".") as [string, ...string[]];
  return [...ctx.known.dirs, ...(file ? [path.dirname(file)] : [])].some((d) => ["", "src", "lib"].some((sub) => {
    const at = path.join(d, sub, first);
    return [`${at}.py`, path.join(at, "__init__.py"), `${path.join(at, ...rest)}.py`].some((f) => contentsOf(f, ctx).length > 0);
  }));
}

/**
 * JavaScript or Python that the line carries: judged as strictly as a command, by all that it names (E-1644). In a file that an
 * earlier step wrote (E-1646) an address alone brings nothing, and code that is only tested or packed is not asked about its
 * network calls and libraries, as it never was.
 */
function codeReaches(given: string, ctx: Ctx, file?: string, from: "line" | "step" | "tests" = "line"): boolean {
  const code = LEFT_ALONE.reduce((c, out) => c.replace(out, " "), given);
  return (from === "line" ? talksToNetwork(code) : from === "step" && fetchesInCode(code)) || namesThirdPartyPath(code) || OTHERS_FOLDER.test(code) || codeLeadsOut(code, file, ctx.known)
    || (from !== "tests" && unknownLibraries(code, (m) => isOwnModule(m, file, ctx)).length > 0) || startsOthers(code, ctx);
}
/** The programs that such code starts, each judged as a command. A script of theirs that is not there says nothing. */
const startsOthers = (code: string, ctx: Ctx): boolean =>
  programsStarted(code).some((c) => judgeAnew(c, "bash", { ...ctx, read: (f) => ctx.read(f) ?? "" }));

/** A command line in a shell of its own. */
const judgeAnew = (command: string, shell: Shell, ctx: Ctx, cwd = ctx.cwd): boolean => ctx.depth >= MAX_DEPTH || judge(command, { ...ctx, shell, cwd, values: new Map(), depth: ctx.depth + 1 });

/** Whether a text of the line can bring outside text in, now that one of its programs may read or run it. */
function textReaches(t: Text, outer: Ctx): boolean {
  const ctx = { ...outer, depth: t.depth };
  return (t.to.length ? [...new Set(t.to)] : [undefined]).some((file) => {
    const at = file ?? "";
    if (/(?:^|[\\/])\.\w*ignore$/i.test(at)) return false;
    // Nobody follows what a document says, unless it is given to a program by its name.
    if (DOCUMENT.test(at) && !ctx.known.ran.some((r) => !onlyHandles(r) && r.args.some((a) => a.includes(path.basename(at))))) return false;
    const shell = shellOf(at, t.body);
    if (shell) return judgeAnew(t.body, shell, ctx);
    if (MAKEFILE.test(at)) return ctx.known.ran.some((r) => MAKES.test(r.program)) && recipes(t.body).some((c) => judgeAnew(c, "bash", ctx));
    if (OTHER_LANGUAGE.test(at) && !t.disk) return true;
    if (!OTHER_LANGUAGE.test(at) && !DATA.test(at) && !DOCUMENT.test(at)) return codeReaches(t.body, ctx, file, !t.disk ? "line" : ctx.known.ran.every((r) => onlyHandles(r) || readsCode(r) || testsOrPacks(r) || MAKES.test(r.program)) ? "tests" : "step");
    const data = LEFT_ALONE.reduce((c, out) => c.replace(out, " "), t.body);
    return (OTHER_LANGUAGE.test(at) ? STARTS.test(data) || OTHERS_FOLDER.test(data) || NETWORK_CODE.test(data) : !t.disk && talksToNetwork(data)) || namesThirdPartyPath(data) || leadsOut(data, ctx.known);
  });
}

// ------------------------------------------------------------------ programs

/** Whether running this script file can bring third-party text: it lives where others' text lands, cannot be read, or uses the network. `by`: the shell that is told to run it. */
function scriptIsThirdParty(word: string, ctx: Ctx, by?: Shell): boolean {
  return filesNamed(word, ctx).some((file) => {
    if (thirdPartyPlace(file, ctx.o)) return true;
    const texts = contentsOf(file, ctx);
    if (!texts.length) return true; // what cannot be read cannot be judged
    return texts.some((text) => {
      const shell = shellOf(file, SCRIPT_EXT.test(file) ? "" : text) ?? (/(?:^|[\\/])(?:bin|scripts)[\\/]activate$/i.test(file) ? undefined : by);
      if (!shell) return NETWORK_CODE.test(text);
      // Comments run nothing: `#` ones go in `judge`, where the text of a file the script writes is told from its commands.
      const code = shell === "cmd" ? text.split(/\r?\n/).filter((l) => !/^\s*(?:::|rem\b|@echo\s+off\b)/i.test(l)).join("\n") : text;
      ctx.known.near.add(path.dirname(file));
      return NETWORK_CODE.test(shell === "cmd" ? code : handedOn(splitCommand(code, shell === "powershell").command)) || judgeAnew(code, shell, ctx, path.dirname(file));
    });
  });
}

/** A path that means itself, letter by letter. */
const isPlainPath = (p: string, ctx: Ctx): boolean => (ctx.shell === "bash" ? /^[\w ./@+-]+$/ : /^(?:[A-Za-z]:)?[\w ./\\@+-]+$/).test(p);
/** What can make `node` another program, let it load more than the file it is given, or let `cd` go somewhere else; and a `cd` that may run more than once. */
const SETS_NODE = /\b(?:export|declare|typeset|source|eval|trap|shopt|hash|[sn]al|alias|function|filter|environment)\b|\bset\s+(?![-+][eux]*(?:o\s+pipefail)?\s*(?:[;&|\n]|$))|(?:^|[\s;&|({])\.\s|\(\)|\benv:|(?:path|\bnode_\w+|\bpython\w+)\s*\+?=/i;
const LOOPS = /\b(?:for|foreach|while|until)\b|(?:^|[\s|])%(?=[\s{])/i, GOES = /\b(?:cd|chdir|pushd|sl|set-location|push-location)\b/i;
/**
 * `node cli.js` in the wrong folder (E-1991): no folder that the line may be in has the file, and it was never there while the line
 * ran. Then node or Python only said that it did not find it. Anything that is not certain is no such case.
 */
function neverThere(args: string[], raw: string[], ctx: Ctx): boolean {
  const { since, unsure, places } = ctx.known;
  if (since === undefined || unsure || ctx.depth > 0 || !/^(?:node|python3?|py)$/.test(raw[0] ?? "")) return false;
  const names = said(args[0] ?? "", ctx), name = names?.[0] ?? "";
  if (names?.length !== 1 || !isPlainPath(name, ctx) || !/\S\.(?:[cm]?[jt]s|py)$/.test(name) || /(?:^|[\\/])(?!\.\.?[\\/])[^\\/]+[\\/]+\.\.[\\/]/.test(name)) return false;
  // In a linked folder a program goes up from the real one (on Windows from the link), as the shell does from the link.
  return [...places].flatMap((d) => [d, realish(d)]).every((d) => absentSince(path.resolve(d, name), since));
}

/**
 * There is nothing at this path, and in the folder that would hold it nothing was added or removed since then (nor in the second
 * before: a disk's clock is coarse). Nor is there a longer name beside it: `node cli.js` takes `cli.js.js`, too.
 */
function absentSince(file: string, since: number): boolean {
  for (let at = file; at !== path.dirname(at); at = path.dirname(at)) {
    const name = path.basename(at).toLowerCase();
    try {
      const st = fs.statSync(path.dirname(at));
      return Math.max(st.mtimeMs, st.ctimeMs) < since - 1_000 && !fs.readdirSync(path.dirname(at)).some((n) => (at === file ? n.toLowerCase().startsWith(name) : n.toLowerCase() === name));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
  }
  return false;
}

/** The scripts `npm run <name>` (and its pre/post scripts) would run, from the nearest package.json. */
function packageScripts(name: string, ctx: Ctx): { commands: string[]; dir: string } | undefined {
  let d = ctx.cwd;
  for (let i = 0; i < 8; i++) {
    const texts = contentsOf(path.join(d, "package.json"), ctx);
    if (texts.length) {
      try {
        const commands = texts.map((text) => {
          const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
          return [`pre${name}`, name, `post${name}`].map((k) => scripts[k]).filter((s): s is string => typeof s === "string").join(" ; ");
        });
        return { commands: commands.filter(Boolean), dir: d };
      } catch {
        return { commands: ["\u0000unreadable"], dir: d };
      }
    }
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

function runsPackageScript(name: string, ctx: Ctx): boolean {
  const found = packageScripts(name, ctx);
  if (!found?.commands.length) return false; // no such script: the package manager only prints an error
  if (found.commands.some((c) => c.startsWith("\u0000")) || ctx.depth >= MAX_DEPTH || (found.dir !== ctx.cwd && thirdPartyPath(found.dir))) return true;
  ctx.known.near.add(found.dir);
  return found.commands.some((c) => judge(c, { ...ctx, values: new Map(), cwd: found.dir, depth: ctx.depth + 1 }));
}

const NODE_VALUE_FLAGS = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--env-file", "--env-file-if-exists", "--title", "--input-type", "--test-name-pattern", "--test-reporter", "--test-reporter-destination", "--watch-path", "--stack-size", "--max-old-space-size"]);
const PY_VALUE_FLAGS = new Set(["-W", "-X", "-Q"]);
/** Perl, Ruby, PHP, Lua or R that starts a program. */
const STARTS = /\b(?:system|exec|popen|proc_open|shell_exec|passthru|spawn|fork|open3|qx|capture[23]e?)\b|`[^`]+`|%x\W|\|\s*["']/;

/** An interpreter (node, python, ...): code given inline is judged by what it uses; a script file by its content. `raw`: all words of the command. */
function interpreterIsThirdParty(program: string, args: string[], ctx: Ctx, raw: string[] = args): boolean {
  const py = /^(?:python3?|py)$/.test(program), node = /^node(?:js)?$/.test(program);
  const known = py || node || /^(?:tsx|ts-node)$/.test(program);
  const inline = known ? /^(?:-e|--eval|-p|--print|-pe|-c|-r)$/ : /^-(?:[a-zA-Z0-9]*[eE]|r)$/;
  const given = (): boolean => { const code = codeGiven(raw, ctx); return code === "unknown" || (known ? code.some((t) => codeReaches(t.body, ctx)) : code.length > 0); };
  for (let i = 0; i < args.length; i++) {
    const a = unquote(args[i]!);
    if (node && /^(?:-c|--check)$/.test(a)) return false; // it reads the file and runs nothing
    if (inline.test(a) && !(node && a === "-r")) {
      const code = handedOn(args.slice(i + 1).join(" "));
      return NETWORK_CODE.test(code) || OTHERS_FOLDER.test(code) || (known ? startsOthers(unquote(handedOn(args[i + 1] ?? "")), ctx) : STARTS.test(code)) || ownTexts(args, ctx).some((t) => codeReaches(t.body, ctx));
    }
    if (py && a === "-m") return !PY_MODULES.has(unquote(args[i + 1] ?? "").toLowerCase());
    if (a === "--test") return false; // node's test runner over the project
    if (a === "-") return ctx.fed || inputOf(raw, ctx) || ctx.texts.length ? given() : true; // code from stdin: unknown unless the line carries it
    if (a.startsWith("-")) {
      if (!a.includes("=") && (NODE_VALUE_FLAGS.has(a) || PY_VALUE_FLAGS.has(a))) i++;
      continue;
    }
    return scriptIsThirdParty(args[i]!, ctx);
  }
  return given(); // code it is given, or an interactive prompt
}

/** `bash -c "..."`, `bash script.sh`, or a shell that reads its commands. */
function shellIsThirdParty(program: string, args: string[], ctx: Ctx, raw: string[]): boolean {
  const shell: Shell = /^(?:powershell|pwsh)$/.test(program) ? "powershell" : program === "cmd" ? "cmd" : "bash";
  for (let i = 0; i < args.length; i++) {
    const a = unquote(args[i]!).toLowerCase();
    if (shell === "bash" ? /^-[a-z]*c$/.test(a) : /^(?:-c|-command|--command|\/c|\/k|\/s)$/.test(a)) {
      const rest = args.slice(i + 1);
      const known = shell === "bash" && rest.length === 1 ? said(rest[0]!, ctx) : undefined;
      const commands = known ?? [rest.map((w) => handedOn(unfilled(unquote(w), ctx.runs))).join(" ")];
      return commands.some((c) => judgeAnew(c, shell, ctx)) || ownTexts(args, ctx).some((t) => judgeAnew(t.body, shell, ctx));
    }
    if (shell === "bash" ? a === "-n" : /^-(?:encodedcommand|enc|e|ec)$/.test(a)) return shell !== "bash"; // it only reads the script; encoded: cannot be judged
    if (/^-(?:file|f)$/.test(a) && shell !== "bash") return args[i + 1] ? scriptIsThirdParty(args[i + 1]!, ctx, shell) : false;
    if (shell === "bash" && /^[-+][a-z]*o$/.test(a)) i++; // `-o pipefail`
    else if (shell === "bash" && /^-[a-z]*s/.test(a)) break; // it reads its commands
    else if (!a.startsWith("-") && !a.startsWith("/dev/stdin") && (shell === "bash" || !a.startsWith("/"))) return scriptIsThirdParty(args[i]!, ctx, shell);
  }
  const code = codeGiven(raw, ctx);
  return code === "unknown" || code.some((t) => judgeAnew(t.body, shell, ctx));
}

/** `eval "..."`: a command line of this very shell. */
function evalIsThirdParty(words: string[], ctx: Ctx): boolean {
  const commands = said(words.join(" "), ctx);
  return !commands || ctx.depth >= MAX_DEPTH || commands.some((c) => judge(c, { ...ctx, depth: ctx.depth + 1 }));
}

/** The program's name stands in a variable: every value that the line gives it, else the last part of its path. */
function namedByVariable(word: string, args: string[], ctx: Ctx): boolean {
  const bash = ctx.shell === "bash";
  const name = /^["']?\$\{?([\w:]+)\}?["']?$/.exec(word)?.[1]?.toLowerCase() ?? "";
  const values = bash ? sayings(word, ctx.values) : ctx.values.get(name);
  if (values && !values.includes(undefined)) return (values as string[]).some((v) => v !== BLOCK && runsNext([...(!bash ? ["&", `"${v}"`] : /^"/.test(word) ? [`"${v}"`] : v.split(/\s+/).filter(Boolean)), ...args], ctx));
  const last = /[\\/]([\w.+-]+)["']?$/.exec(word)?.[1];
  return !last || runsNext([last, ...args], ctx);
}

/** `& { ... }`: its commands are judged by themselves. */
const BLOCK_WORD = /^\{\u0002/;
/** Whether one simple command can bring third-party text. */
function partIsThirdParty(part: Part, ctx: Ctx): boolean {
  const ps = ctx.shell === "powershell";
  const bash = ctx.shell === "bash";
  const raw = part.words;
  if (leadsOut(raw.join(" "), ctx.known, ctx.sure ? [ctx.cwd] : [ctx.cwd, ...ctx.maybe]) && !ctx.known.all) return true;
  // What runs to fill in a part of its words, where the command itself runs.
  let fills = Boolean(part.opens);
  for (const n of filledIn(raw)) {
    const from = ctx.known.ran.length;
    const inner: Ctx = { ...ctx, fed: undefined, within: ctx.within + 1 };
    if (ctx.within >= MAX_WITHIN || judgeLine(ctx.runs[n] ?? "", inner)) return true;
    if (ps) { ctx.maybe = inner.maybe; ctx.cwd = inner.cwd; ctx.sure = false; } // bash gives it a shell of its own
    const ran = ctx.known.ran.slice(from);
    fills ||= !ran.length || ran.some((r) => !SAYS_LITTLE.has(r.program));
  }
  const note = (program: string, args: string[] = []) => { ctx.known.ran.push({ program, args: args.map(unquote), fills }); };
  if (part.value) { note("="); return false; }
  let words = withoutRedirects(raw);
  let called = false; // PowerShell's `&`: a program follows, however it is written
  // Leading assignments (`X=1 npm test`, `$r = Get-Content a`), wrappers and keywords do not run anything themselves.
  for (;;) {
    const first = words[0];
    if (first === undefined) { note("="); handOn("", [], raw, ctx); return false; }
    const w = unquote(first);
    const lower = w.toLowerCase();
    if (ps && /^[A-Za-z_]\w*=./.test(w)) { words = [w.replace(/^\w+=/, ""), ...words.slice(1)]; continue; } // `@{a=docker}` runs it
    if (/^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/.test(w) && !/^["']/.test(first)) { words = words.slice(1); continue; }
    if (/^\$[\w:.]+$/.test(w) && /^[+\-*/]?=$/.test(words[1] ?? "")) { words = words.slice(2); continue; }
    if (/^\$[\w:.]+[+\-*/]?=./.test(w)) { words = [w.replace(/^\$[\w:.]+[+\-*/]?=/, ""), ...words.slice(1)]; continue; }
    if (ps && /^(?:=|in)$/i.test(words[1] ?? "")) { words = words.slice(2); continue; } // `@{ name = value }`, `foreach ($i in docker ps)`
    if (lower === "command" && /^-[vV]$/.test(words[1] ?? "")) return false; // it only tells where the program is
    if (lower === "env") { words = words.slice(1); while (words[0] !== undefined && filledIn([words[0]]).length) words = words.slice(1); continue; } // `env $(cat .env) node a.js`
    if (ps && /^(?:return|exit|throw)$/.test(lower)) { words = words.slice(1); continue; } // `return docker ps` runs it
    if (KEYWORD_SKIP.has(lower) || WRAPPERS.has(lower) || lower === "&" || lower === "-wait") { called ||= ps && lower === "&"; words = words.slice(1); continue; }
    if (lower === "-filepath" || lower === "-argumentlist") { words = words.slice(1); continue; }
    if (bash && lower === "eval") return words.length > 1 && evalIsThirdParty(words.slice(1), ctx);
    if (bash && lower === "trap") {
      const body = words[1]?.replace(/\u0002\d+\u0002/g, VALUE);
      if (body !== undefined && words.length > 2 && !/^-/.test(body)) ctx.later.push(...(said(body, ctx) ?? [handedOn(unquote(body))]));
    }
    if (KEYWORD_HEADER.has(lower) || (ps && /^(?:filter|class|enum)$/.test(lower))) { note(lower, words.slice(1)); return false; } // a loop or function header: what it runs is a command of its own
    break;
  }
  const word = words[0]!;
  const args = words.slice(1);
  if (word === BLOCK || word === "") return false;
  if (bash ? /\$[^"'\s]/.test(word.replace(/'[^']*'/g, "")) : called && /^["']?\$(?!\()/.test(word)) return namedByVariable(word, args, ctx);
  if (filledIn([word]).length) return bash || (called && !BLOCK_WORD.test(word)); // bash runs what comes out, PowerShell shows it
  const first = bash ? (sayings(word, ctx.values)?.[0] ?? unquote(word)).replace(/^\\(?=\w)/, "") : unquote(word);
  if (!bash && !called) { // a value, not a command
    if (/^\$/.test(first) || /^-?\d/.test(first) || /^@/.test(first) || first === "") { ctx.gives = "unknown"; return false; }
    if (ps && (PS_OPERATOR.test(first) || /^(["']).*\1,$/.test(word))) return false; // `(Get-Content a) -replace "b"`, `Method("a", 1)`
    if ((/^\.[A-Za-z_]/.test(first) && !/[\\/]/.test(first)) || (ps && /^\[[-\d$]/.test(first))) return false; // a member of the value before it: `(Get-Content a).Length`, `$x.Split(",")[-1]`
    if (/^["']/.test(word) && (ps || !/[\\/]/.test(first))) { ctx.gives = words.length === 1 ? inputOf(raw, ctx) ?? [newText(`${first}\n`, ctx)] : "unknown"; return false; } // an argument inside parentheses, or PowerShell output
    if (first === "{}") return false;
  }
  if (first === "") return false;
  if (/^\[/.test(first)) { note(bash ? "[" : first, args); return !/^\[\[?$|^\[(?:System\.)?(?:IO\.|Math\]|DateTime|String\]|Convert\]|Text\.|Environment\]|Guid\]|int\]|string\]|bool\]|regex\]|char\]|array\]|TimeSpan\]|Console\]|pscustomobject\]|ordered\]|hashtable\]|void\]|double\]|float\]|decimal\]|long\]|byte\]|object\]|version\]|Collections\.|Globalization\.|Diagnostics\.Stopwatch\])/i.test(first); }
  if (first === "\\;" || first === "+") return false; // the end of find -exec, left on its own
  const program = programName(first);
  // Dot-sourcing a script: its commands are this shell's own. One that cannot be read says nothing under its full name.
  if (first === "." || program === "source") {
    const file = args[0];
    if (!file) return false;
    if (filledIn([file]).length) return bash || !BLOCK_WORD.test(file); // `source <(...)`: what comes out runs
    if (/^\/dev\/stdin$/.test(unquote(file))) return shellIsThirdParty("bash", [], ctx, raw);
    if (first !== "." && !filesNamed(file, ctx).some((f) => contentsOf(f, ctx).length)) { note("source"); return false; }
    return scriptIsThirdParty(file, ctx, ctx.shell);
  }
  const ranNothing = neverThere(args, raw, ctx);
  if (!SHELLS.has(program) && !ranNothing) note(program, args); // what a shell runs is noted by itself
  handOn(program, args, raw, ctx);
  if (ranNothing) return false;
  if (/^(?:cp|mv|ln|copy-item|cpi|move-item|mi|copy|move|rename-item|rni|ren)$/.test(program)) noteCopied(args, ctx);
  if (isMessage({ program, args: args.map(unquote) })) for (const t of ownTexts(raw, ctx)) t.to.push(path.join(ctx.cwd, "message.md"));
  // A script named as the program: judged by its content.
  if (SCRIPT_EXT.test(first) && (/[\\/]/.test(first) || first.startsWith("."))) return scriptIsThirdParty(word, ctx);
  if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/.test(program)) {
    const target = args.find((a) => !unquote(a).startsWith("-"));
    const values = target === undefined ? undefined : said(target, ctx);
    ctx.known.unsure ||= values?.length !== 1 || !isPlainPath(values[0]!, ctx) || args.length !== (/^-(?:literal)?path$/i.test(args[0]!) ? 2 : 1);
    if (!ctx.known.unsure) for (const d of [...ctx.known.places]) ctx.known.places.add(path.resolve(d, values![0]!));
    ctx.known.unsure ||= ctx.known.places.size > 100;
    if (!target) return false;
    const to = tempNamed(values?.length === 1 ? values[0]! : unquote(target)).replace(HOME_NAME, () => os.homedir());
    if (ctx.known.namesTemp && /[$`\u0002]/.test(to)) ctx.known.temps.add(UNKNOWN);
    ctx.maybe = [...ctx.maybe, ctx.cwd];
    ctx.sure = true;
    ctx.cwd = path.resolve(ctx.cwd, to);
    ctx.known.dirs.add(ctx.cwd);
    if (landing(ctx.cwd) === "temp") ctx.known.temps.add(ctx.cwd);
    return thirdPartyPlace(ctx.cwd, ctx.o);
  }
  if (SHELLS.has(program)) return shellIsThirdParty(program, args, ctx, raw);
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
        const rest = args.slice(args.findIndex((a) => unquote(a) === sub) + 1).map(unquote);
        const at = rest.findIndex((a, i) => !a.startsWith("-") && !PM_VALUE.test(rest[i - 1] ?? ""));
        const from = rest.findIndex((a) => /^(?:--prefix|--dir|--cwd|-C)$/.test(a));
        return at >= 0 && runsPackageScript(rest[at]!, from < 0 ? ctx : { ...ctx, cwd: path.resolve(ctx.cwd, rest[from + 1] ?? "") });
      }
      if (/^(?:test|t|tst|start|stop|restart)$/.test(sub)) return runsPackageScript(sub === "t" || sub === "tst" ? "test" : sub, ctx);
      if (pm.has(sub)) return false;
      // `yarn build`, `pnpm lint`, `bun dev`: a script of the package when it has one; anything else (add, install) fetches.
      if (program !== "npm" && !sub.startsWith("-") && packageScripts(sub, ctx)?.commands.length) return runsPackageScript(sub, ctx);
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
  if (program === "xargs") return xargsIsThirdParty(args, ctx);
  if (program === "timeout") return /^\//.test(unquote(args[0] ?? "")) ? false : runsNext(skipOptions(args, TIMEOUT_VALUE_FLAGS).slice(1), ctx); // cmd's timeout /t 5 only waits
  if (program === "awk") return awkIsThirdParty(args, ctx);
  if (program === "sed") return sedIsThirdParty(args, ctx);
  if (MAKES.test(program)) return makeIsThirdParty(args, ctx, raw);
  if (/^(?:[ef]?grep|rg)$/.test(program) && searchesHome(program, args, ctx)) return true;
  if (program === "sqlite3") return sqliteIsThirdParty(args, raw, ctx);
  if (program === "openssl") return !/^(?:rand|dgst|enc|genrsa|genpkey|rsa|pkey|req|x509|passwd|version|sha\d+|md5|prime|verify|ec|ecparam)$/.test(unquote(args[0] ?? ""));
  if (program === "start-job") return args.some((a) => /^-(?!s|n)/i.test(unquote(a))); // a block is judged by itself; `-FilePath` is a script
  if (program === "tar") return tarIsThirdParty(args);
  if (program === "zip") return args.some((a) => /^(?:-TT|--unzip-command)(?:=|$)/.test(unquote(a)));
  return !LOCAL.has(program);
}

/** A search through all of the home folder shows what lies in Downloads, too. */
function searchesHome(program: string, args: string[], ctx: Ctx): boolean {
  const given = args.map(unquote);
  if (program !== "rg" && !given.some((a) => /^-(?!-)\w*[rR]|^--(?:dereference-)?recursive$/.test(a))) return false;
  const places = args.filter((_, i) => !given[i]!.startsWith("-")).slice(given.some((a) => /^(?:-\w*[ef]|--(?:regexp|file|files)\b.*)$/.test(a)) ? 0 : 1);
  return (places.length ? places.flatMap((a) => said(a, ctx) ?? [unquote(a)]) : [ctx.cwd]).some((a) => atHome(a, ctx.cwd));
}
/** What a walk through the home folder finds goes on to a program that shows it: `find ~ -name '*.csv' | xargs cat`. */
function showsFound(command: string, known: Known): boolean {
  if (!/\|\s*(?:xargs|while|get-content|gc|select-string|sls|foreach(?:-object)?|%|copy-item)\b|\b(?:cat|head|tail|less|more|[ef]?grep|sed|awk|for)\b[^;&|]*(?:\$\(|`)\s*find\b/i.test(command)) return false;
  const walks = known.ran.filter((r) => r.program === "find" || (/^(?:get-childitem|gci|ls|dir)$/.test(r.program) && r.args.some((a) => /^-(?:r(?:ec\w*)?|\w*R\w*)$/i.test(a))));
  return walks.some((r) => { const places = r.args.filter((a) => /^[~$%./\\]|^[A-Za-z]:/.test(a)); return (places.length ? places : ["."]).some((a) => [...known.dirs].some((d) => atHome(a, d))); });
}

/** What its own commands can run or load: `.shell docker ...`, `.import '|docker ...'`, `load_extension(...)`. */
const SQLITE_RUNS = /(?:^|[\s"'])(?:\.(?:shell|system|load|import|output|once|excel|open|read)\b|-init\b)|\b(?:load_extension|readfile|writefile|edit)\s*\(/i;
/** Judged by the SQL it is given, and by where the database lies: one outside the project is another program's. SQL that comes from a pipe or a file is not known. */
function sqliteIsThirdParty(args: string[], raw: string[], ctx: Ctx): boolean {
  const [start] = ctx.known.dirs;
  const away = args.flatMap((a) => said(a, ctx) ?? [unquote(a)]).filter((a) => /^[~$%]/.test(a) || (/^(?:[A-Za-z]:)?[\\/]|\.\.[\\/]/.test(a) && !path.resolve(ctx.cwd, a).startsWith(start! + path.sep)));
  if (away.some((a) => { const f = path.resolve(ctx.cwd, tempNamed(a)); return insideOwnPlace(slashed(f)) === undefined && !ownScratch(f); })) return true;
  const input = inputOf(raw, ctx);
  const texts = Array.isArray(input) ? input.map((t) => t.body) : [];
  return SQLITE_RUNS.test([...args.map(unquote), ...texts].join("\n")) || (texts.length === 0 && args.filter((a) => !a.startsWith("-")).length < 2);
}

/** make: a Makefile of the project is its own; one that it reads from its input is judged by what it runs. */
function makeIsThirdParty(args: string[], ctx: Ctx, raw: string[]): boolean {
  const all = args.map(unquote).join(" ");
  if (/(?:^|\s)--eval\b/.test(all)) return true;
  if (!/(?:^|\s)(?:-\w*f\s*|--(?:file|makefile)[= ])(?:-|\/dev\/stdin)(?:\s|$)/.test(all)) return false;
  const code = codeGiven(raw, ctx);
  return code === "unknown" || !code.length || code.some((t) => recipes(t.body).some((c) => judgeAnew(c, "bash", ctx)));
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
  return partIsThirdParty({ words }, { ...ctx, depth: ctx.depth + 1 });
}

/** xargs: the command it runs gets words that nobody knows here, at its end or in the place of `-I {}`. */
function xargsIsThirdParty(args: string[], ctx: Ctx): boolean {
  const next = skipOptions(args, XARGS_VALUE_FLAGS);
  if (!next.length) return false;
  const options = args.slice(0, args.length - next.length).map(unquote);
  const at = options.findIndex((a) => /^-(?:I|-replace)/.test(a) || a === "-i");
  const place = at < 0 ? undefined : /^(?:-I|--replace=)(.+)$/.exec(options[at]!)?.[1] ?? (options[at] === "-I" ? options[at + 1] : "{}");
  return runsNext(place ? next.map((w) => w.replaceAll(place, VALUE)) : [...next, VALUE], { ...ctx, fed: "unknown" });
}

/** find: -exec, -execdir, -ok and -okdir run a command for each file. */
function findIsThirdParty(args: string[], ctx: Ctx): boolean {
  for (let k = 0; k < args.length; k++) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(unquote(args[k]!))) continue;
    const words: string[] = [];
    for (k++; k < args.length && !/^(?:\\?;|\+)$/.test(unquote(args[k]!)); k++) words.push(args[k]!.replaceAll("{}", VALUE));
    if (!words.length || runsNext(words, ctx) || atHome(unquote(args[0]!), ctx.cwd)) return true;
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
      const texts = filesNamed(args[++k] ?? "", ctx).flatMap((f) => contentsOf(f, ctx));
      if (!texts.length) return true; // what cannot be read cannot be judged
      programs.push(...texts);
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
      const texts = filesNamed(a.startsWith("--file=") ? a.slice(7) : args[++k] ?? "", ctx).flatMap((f) => contentsOf(f, ctx));
      if (!texts.length) return true;
      scripts.push(...texts);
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

/** Settings of git that name a program to run: `git -c alias.x='!docker ps' x`. */
const GIT_RUNS = /^(?:alias|filter|credential|pager|difftool|mergetool)\.|^core\.(?:editor|sshcommand|hookspath|fsmonitor|gitproxy|askpass)=|^(?:core\.pager|sequence\.editor|diff\.external|gpg\.program)=(?!(?:cat|true|false|:)?$)|^(?:diff|merge)\..*\.(?:command|textconv|driver)=/i;
const GIT_NETWORK = new Set(["clone", "fetch", "pull", "push", "submodule", "ls-remote", "request-pull", "send-email", "svn", "p4", "daemon", "http-fetch"]);
/** git: the network commands bring others' text; so does looking at a repository cloned from someone else. */
function gitIsThirdParty(args: string[], ctx: Ctx): boolean {
  let dir = ctx.cwd;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-C" && args[i + 1]) { dir = path.resolve(dir, args[++i]!); continue; }
    if (a === "-c" && GIT_RUNS.test(unquote(args[i + 1] ?? "").replace(/^([^=]*=)["'](.*)["']$/, "$1$2"))) return true;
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

/** The simple commands of a line, one after the other, as its shell goes through them. */
function judgeLine(line: string, ctx: Ctx): boolean {
  const steps: Step[] = ctx.shell === "cmd" ? segments(line).map((words) => ({ words })) : commandParts(line, ctx.shell === "powershell");
  if (ctx.shell !== "cmd") noteValues(steps, ctx.values, ctx.shell === "powershell");
  const back: string[] = [];
  let gives: Ctx["gives"] = "unknown";
  for (const s of steps) {
    if (s === "(") { back.push(ctx.cwd); continue; }
    if (s === ")") { const was = back.pop(); if (was !== undefined && ctx.shell === "bash") ctx.cwd = was; continue; } // `(cd sub && make)`
    ctx.sure &&= s.and === true;
    ctx.fed = s.fed === "pipe" ? gives : s.fed && "unknown";
    ctx.gives = "unknown";
    if (partIsThirdParty(s, ctx) && !ctx.known.all) return true;
    gives = ctx.gives;
  }
  return false;
}

function judge(command: string, outer: Ctx): boolean {
  const ps = outer.shell === "powershell";
  const known = outer.known;
  // The text of a file being written is not a list of commands (E-1546). One that is never closed may be anything.
  const split: SplitCommand = outer.shell === "cmd" ? { command, texts: [], quoted: [], line: command, runs: [] } : splitCommand(command, ps);
  if (split.texts.some((t) => !t.closed && t.body.trim())) return true;
  if (fetchesRemote(split.command) || (namesThirdPartyPath(split.command) && !known.all)) return true;
  known.namesTemp ||= /\bmktemp\b/.test(split.command) || [...split.command.matchAll(PATH_WORD)].some(([w]) => /[\\/]/.test(w) && landing(tempNamed(w)) === "temp");
  const texts = split.texts.map((t): Text => ({ ...t, to: [], depth: outer.depth }));
  known.texts.push(...texts);
  const ctx: Ctx = { ...outer, texts, runs: split.runs, fed: undefined, gives: "unknown", later: [] };
  if (ps) for (const r of split.runs) noteValues(commandParts(r, true), ctx.values, true); // a block sets names for the whole line
  if (split.texts.some((t) => !t.literal && ranInText(t.body, ps).some((c) => ctx.depth >= MAX_DEPTH || judge(c, { ...ctx, depth: ctx.depth + 1 })))) return true;
  return judgeLine(split.line, ctx) || ctx.later.some((c) => ctx.depth >= MAX_DEPTH || judge(c, { ...ctx, depth: ctx.depth + 1 }));
}

/**
 * Whether a shell command's output is third-party text: it fetches from the network, runs a program or script that
 * may, or works in or on a place where others' text lands. Unknown programs count as third-party (allow-list, E-03).
 * `node a.js; echo 1 > a.js`: when a file that it read has changed since it began, it is judged by what was there then, too (E-1992).
 */
export function commandIsThirdParty(command: string, cwd?: string, o: TrustOptions = {}): boolean {
  if (judgeCommand(command, cwd, o, false).outside) return true;
  const { was, fresh } = began.get(lineOf(command, cwd)) ?? {}, read = o.read ?? readSmall;
  return Boolean(was?.size) && judgeCommand(command, cwd, { ...o, read: (f) => was!.get(f) ?? read(f) }, false, fresh).outside;
}

/** `read`: the new files that its programs get, with their texts; `all` of them (see `Known`). `were`: new files that may be gone by now. */
function judgeCommand(command: string, cwd: string | undefined, o: TrustOptions, all: boolean, were: readonly string[] = []): { outside: boolean; read: Text[] } {
  const dir = path.resolve(cwd ?? process.cwd());
  if ((cwd && thirdPartyPlace(dir, o)) || namesCarrier(command, dir)) return { outside: true, read: [] };
  const known: Known = { ran: [], texts: [], written: new Map(), lost: false, dirs: new Set([dir]), temps: new Set(landing(dir) === "temp" ? [dir] : []), namesTemp: false, near: new Set(), since: began.get(lineOf(command, cwd))?.at, all, places: new Set([dir]), unsure: SETS_NODE.test(command) || (LOOPS.test(command) && GOES.test(command)) };
  const ctx: Ctx = {
    cwd: dir, maybe: [], sure: false, depth: 0, within: 0, o, read: o.read ?? readSmall, shell: (o.platform ?? process.platform) === "win32" ? "powershell" : "bash",
    texts: [], runs: [], values: new Map(), fed: undefined, gives: "unknown", later: [], known,
  };
  if (judge(command, ctx) || showsFound(command, known)) return { outside: true, read: [] };
  // The texts it carries are its own words. But a program that it runs may read or run them: `cat > a.js <<EOF ... EOF; node a.js`.
  const configured = known.texts.some((t) => t.to.some((f) => CONFIGURES.test(f)));
  const uses = (r: Ran): boolean => !onlyHandles(r) && (configured || !readsCode(r));
  if (!known.ran.some(uses)) return { outside: false, read: [] };
  const found = new NewFiles([...were, ...known.written.keys()]);
  let outside = false;
  addNewFiles(command, known, 0, ctx.read, uses, found);
  for (let i = 0, ran = known.ran.length; i < known.texts.length; i++) {
    const t = known.texts[i]!; // a script among them may bring more
    if (textReaches(t, ctx)) { outside = true; if (!all) break; }
    addTexts(found.named(t.body, [...t.to.map((f) => path.dirname(f)), ...known.dirs, ...known.near], false), known, ctx.read);
    if (i === known.texts.length - 1 && known.ran.length > ran) { addNewFiles("", known, ran, ctx.read, uses, found); ran = known.ran.length; }
  }
  return { outside: outside || known.lost, read: known.texts.filter((t) => t.disk) };
}

const MAX_NEW = 200;
/** Files that an earlier step wrote, with what is in them and what this line writes there. */
function addTexts(files: readonly string[], known: Known, read: (f: string) => string | undefined): void {
  for (const file of files) {
    if (known.texts.length >= MAX_NEW || known.texts.some((t) => t.disk && t.to[0] === file)) continue;
    known.lost ||= (known.written.get(file) ?? []).slice(0, -1).includes(undefined);
    for (const body of new Set([...(known.written.get(file) ?? []), read(file)])) {
      if (body === undefined || known.texts.some((t) => t.body === body && t.to.includes(file))) continue;
      known.texts.push({ body, literal: true, closed: true, to: [file], depth: 0, disk: true });
    }
  }
}

/** What goes from one command to another, also in a variable: then a file may be meant that only the first of them names. */
const HANDS_OVER = /[|<`]|\$[\w({]|\b(?:for|foreach|while|until|xargs)\b/i;
/** The new files that the programs from the one at `from` on are given (E-1646). */
function addNewFiles(command: string, known: Known, from: number, read: (f: string) => string | undefined, uses: (r: Ran) => boolean, found: NewFiles): void {
  const dirs = [...known.dirs, ...known.near];
  const ran = known.ran.slice(from).filter(uses);
  if (HANDS_OVER.test(command)) addTexts(found.named(command, dirs, true), known, read);
  for (const r of ran) {
    const files = found.named(r.args.join(" "), dirs, true);
    if (MAKES.test(r.program)) files.push(...found.named("GNUmakefile makefile Makefile", dirs, true));
    if (testsOrPacks(r) && !files.length) files.push(...dirs.flatMap((d) => found.tests(d)));
    addTexts(files, known, read);
  }
}
