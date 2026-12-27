// Files that hold Michael's private business data (E-93, ADR-0373): a list of customers saved from his mail is as private as
// the mail, also when another conversation opens it next week. Three ways a file is known to be one, all decided by code:
//  - a task that held private data wrote it, or a business tool read it: marked by path in `data/private-files.json`; a copy or
//    a new name that a command gives it carries the mark on;
//  - what it is: saved mail, contact cards and calendars, and a table whose shown rows hold an email address or phone number;
//  - where it is: IMPEX's own records in `data/` say what every task was about (`tasks.jsonl`, `sessions/`, `goals.json`).
// Reading one, or naming it in a command, makes the reading task private; another file of the same name does not. Known limits:
// a program that opens files by itself, what is unpacked without being named, and a document he drops in himself without saying
// that it is confidential.
import fs from "node:fs";
import path from "node:path";
import { jsonFile, type JsonFile } from "../shared/json-store.ts";
import { filesOfCommand, fitsName, fitsPath, type CommandFiles } from "./command-files.ts";

/** Documents and data. A web page, a program or a picture is made to be published or run and carries no mark. */
const RECORDS = "md|markdown|txt|rtf|csv|tsv|xlsx?|ods|docx?|odt|pdf|pptx?|odp|jsonl?|ndjson|xml|ya?ml|eml|mbox|msg|ics|vcf|log|sqlite|db";
const HOLDS_RECORDS = new RegExp(String.raw`\.(?:${RECORDS}|zip|tar|t?gz|7z|bak|old|orig)$`, "i");
const PROJECT_FILE = /(?:^|\/)(?:package(?:-lock)?|tsconfig[\w.-]*|jsconfig|composer|manifest|credits)\.json$|(?:^|\/)(?:robots|humans|requirements)\.txt$|(?:^|\/)sitemap\.xml$|\.config\.json$/i;
const MAIL_OR_CONTACTS = /\.(?:eml|mbox|msg|pst|vcf|ics)$/i;
const TABLE = /\.(?:csv|tsv|xlsx?|ods)$/i;
const A_PERSON = /(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.-]*[a-z]{2}|(?<![\w.+-])\+?\(?\d{2,4}\)?[ .-]\d{3}[ .-]?\d{4}(?![\w.-])/i;
/** A path in a tool's answer: absolute, or a file name with one of those endings. */
const ABSOLUTE = new RegExp(String.raw`(?:[A-Za-z]:[\\/]|(?<![\w:/])/)[^\n"'<>|*?]*?\.(?:${RECORDS})(?!\.?\w)`, "gi");
const RELATIVE = new RegExp(String.raw`(?<![\w./\\-])[\w-][\w./\\-]*\.(?:${RECORDS})(?![\w./\\-]*\w)`, "gi");
/** Tools that only replace a file: what they return says nothing of what was in it. */
const REPLACES = new Set(["write_file", "write_document", "workspace_write"]);
const WORKSPACE_ID = /^w-[a-z0-9]{12}$/;
/** Inputs that are words, not a path: a search for ".ics" names no calendar of his. */
const WORDS = /^(?:query|q|question|objective|task|goal|text|content|body|subject|message|title|prompt|note|reason|description|pattern|instructions?)$/i;
const MAX_MARKS = 5_000, MAX_LINES = 5_000, MAX_FROM = 32, MAX_LINKS = 300, MAX_FILES = 20_000;
/**
 * What lies in IMPEX's own `data/` and says nothing of him: events, counts, its models' limits, programs and copies of its source; and
 * the places of a task's own files, which carry their own marks. Everything else there says what his tasks were about, so a file
 * this list does not know is private.
 */
const OWN_ORDINARY = /^(?:(?:log|usage|strategy)\.jsonl|(?:health|pet|code-scores|self-update|model-(?:limits|rotation|scout|speed))\.json(?:\.bak)?|relaunch-last\.log|impex\.lock)$|^(?:logs|tools|adapters|piper|kokoro|sites|screenshots|photon-files|self-heal|self-backups|claude-fixes)(?:\/|$)/;
/** A project workspace's file by its place on the disk: the tools name it by the workspace's id. */
const WORKSPACE_FILE = /^workspaces\/[^/]+\/(w-[a-z0-9]{12})\/files\/(.+)$/;

let marks = new Set<string>();
let file: JsonFile<string[]> | undefined;
let workspaceRoot = path.resolve("workspace");
let ownFolder: string | undefined;
/** The work folder's place below `data/`, should it lie in there. */
let workInOwn: string | undefined;

/** Where the list is kept between runs (IMPEX's own `data/`), and the folder relative names are under. The app sets them once at start. */
export function keepPrivateFilesIn(list: string | undefined, workspace?: string): void {
  file = list === undefined ? undefined : jsonFile<string[]>(list, {
    holds: "marks of private files",
    parse: (d) => { if (!Array.isArray(d)) throw new Error("not a list"); return d.filter((x): x is string => typeof x === "string"); },
    empty: () => [],
  });
  marks = new Set(file?.read() ?? []);
  ownFolder = list === undefined ? undefined : path.resolve(path.dirname(list));
  if (workspace) workspaceRoot = path.resolve(workspace);
  workInOwn = inOwn(keyOf(workspaceRoot));
}

const keyOf = (p: string) => p.replace(/\\/g, "/").replace(/(.)\/+$/, "$1").toLowerCase();
const nameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
const under = (key: string, folder: string) => key.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
const roots = (cwd?: unknown) => [process.cwd(), workspaceRoot, ...(typeof cwd === "string" ? [path.resolve(cwd)] : [])];
const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isFolder = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
/** Where a link leads. */
const real = (p: string) => { try { return fs.realpathSync(p); } catch { return p; } };
/** The files there now, by their path below this folder; a very wide or deep tree is not read to its end. */
function filesBelow(folder: string, wanted: (rel: string) => boolean, deepest: number): string[] {
  const names: string[] = [];
  const look = (rel: string, depth: number) => {
    try {
      for (const e of fs.readdirSync(path.join(folder, rel), { withFileTypes: true })) {
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (names.length >= MAX_FILES || !wanted(p)) continue;
        if (!e.isDirectory()) names.push(p); else if (depth < deepest) look(p, depth + 1);
      }
    } catch { /* gone meanwhile */ }
  };
  look("", 0);
  return names;
}

/** The part of this path below IMPEX's own `data/`. */
const inOwn = (key: string): string | undefined => (ownFolder && under(key, keyOf(ownFolder)) ? key.slice(keyOf(ownFolder).length + 1) : undefined);
/** One of IMPEX's own records of him, by its path below `data/`. */
const isRecord = (rel: string) => !OWN_ORDINARY.test(rel) && !WORKSPACE_FILE.test(rel) && !(workInOwn !== undefined && `${rel}/`.startsWith(`${workInOwn}/`));
/** Where a marked file lies: a project workspace's own is marked by the workspace's id. */
const onDisk = (mark: string) => (ownFolder && WORKSPACE_ID.test(mark.slice(0, 14)) ? `${keyOf(ownFolder)}/workspaces/owner/${mark.slice(0, 14)}/files${mark.slice(14)}` : mark);
/** Every private file by its place, for a command that does not name what it opens. Its own records are looked up only when it may get to `data/`. */
function* privateFiles(mayReach: (own: string) => boolean): Generator<string> {
  for (const m of marks) yield onDisk(m);
  const own = ownFolder && keyOf(ownFolder);
  if (own && mayReach(own)) for (const rel of filesBelow(ownFolder!, (r) => isRecord(r.toLowerCase()), 3)) yield `${own}/${rel.toLowerCase()}`;
}
/** Whether this shape can stand for a path in or above that folder. */
const reachedBy = (glob: string, folder: string) => fitsPath(folder, glob.split("/").slice(0, folder.split("/").length).join("/"));
/** The mark a file by this path has, or would get. */
const markOf = (key: string) => inOwn(key)?.match(WORKSPACE_FILE)?.slice(1).join("/") ?? key;
/** Marked, or one of IMPEX's own records. */
function holdsPrivate(p: string): boolean {
  const key = keyOf(p), own = inOwn(key);
  return marks.has(markOf(key)) || (own !== undefined && isRecord(own) && isFile(p));
}

interface Named {
  /** Mark key -> the path on disk; undefined for a file inside a project workspace (`w-<id>/<path>`). */
  paths: Map<string, string | undefined>;
  /** Of these, the ones a command names without showing what is in them. */
  quiet: Set<string>;
  commands: CommandFiles[];
  workspace?: string;
}

/** The files and folders a call names: paths in its input, those of its command, a project workspace's own files by its id. */
function named(tool: string, input: unknown): Named {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const n: Named = { paths: new Map(), quiet: new Set(), commands: [], ...(typeof i.workspace === "string" && WORKSPACE_ID.test(i.workspace) ? { workspace: i.workspace } : {}) };
  const add = (p: string) => {
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(p)) return; // an address on the web is not a file of his
    if (n.workspace) n.paths.set(`${n.workspace}/${keyOf(p).replace(/^(?:\.?\/)+/, "")}`, undefined);
    else for (const r of roots(i.cwd)) { const abs = path.resolve(r, p); n.paths.set(keyOf(abs), abs); }
  };
  const walk = (v: unknown, key: string, depth: number) => {
    if (typeof v === "string") {
      if (/^(?:command|script|args?)$/.test(key)) {
        const c = filesOfCommand(tool === "git" ? `git ${v}` : v, typeof i.cwd === "string" ? [path.resolve(i.cwd)] : roots());
        n.commands.push(c);
        for (const p of c.paths) if (n.workspace) add(path.relative(c.folders.values().next().value!, p)); else { n.paths.set(keyOf(p), p); if (!c.shown.has(p)) n.quiet.add(keyOf(p)); }
      } else if (v.length <= 500 && !v.includes("\n") && !WORDS.test(key)) add(v);
    } else if (v && typeof v === "object" && depth < 4) for (const [k, x] of Object.entries(v)) if (k !== "workspace") walk(x, Array.isArray(v) ? key : k, depth + 1);
  };
  walk(i, "", 0);
  return n;
}

/** What is left of this mark's path below each of these folders. */
function below(mark: string, folders: ReadonlySet<string>): string[] {
  const rest: string[] = [];
  for (let at = mark.indexOf("/"); at >= 0; at = mark.indexOf("/", at + 1)) if (folders.has(mark.slice(0, at) || "/")) rest.push(mark.slice(at + 1));
  return rest;
}

/** A search names the file of each hit, as seen from the folder it went through or with its whole path: "shop/owing.md:12: ...". */
function hitIn(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (text[at + name.length] === ":" && /(?:^|[^\w./-])(?:\.\/)?$/.test(text.slice(Math.max(0, at - 3), at))) return true;
  }
  return false;
}
/** The file a line of output begins with: a hit ("../shop/owing.md:12: ..."), a heading of `head` or `git diff`. */
const HEADING = /^(?:==> (.{1,400}) <==|(?:\+\+\+|---) [ab]\/(.{1,400})|\s*((?:[A-Za-z]:)?[^:\n]{1,400}?):.*)$/;

function save(): void {
  while (marks.size > MAX_MARKS) marks.delete(marks.values().next().value as string);
  try { file?.write([...marks]); } catch { /* the marks hold in this process, and the next write saves them */ }
}

/** A file that came out of his mailbox: as private as the mail, whatever its ending (a web page or a picture gets no mark by its name). */
export function markPrivateFile(p: string): void {
  marks.add(markOf(keyOf(path.resolve(p))));
  save();
}

/** Whether this very file is known to hold his private business data. */
export const isPrivateFile = (p: string): boolean => holdsPrivate(path.resolve(p));

/** Whether a command opens a private file that it does not name: by a wildcard, in a folder only the shell knows, by `grep -rh` or `find -exec cat`. */
function opensPrivate(c: CommandFiles): boolean {
  const names = [...c.names], patterns = [...c.patterns].map(keyOf), unseen = c.unseen.map((u) => ({ names: u.names, folders: u.folders?.map(keyOf) }));
  const opened = (key: string) => names.some((g) => fitsName(nameOf(key), g)) || patterns.some((g) => fitsPath(key, g))
    || unseen.some((u) => (!u.names.length || u.names.some((g) => fitsName(nameOf(key), g))) && (!u.folders || u.folders.some((f) => under(key, f))));
  if (!names.length && !patterns.length && !unseen.length) return false;
  for (const key of privateFiles((own) => names.length > 0 || patterns.some((g) => reachedBy(g, own)) || unseen.some((u) => !u.folders || u.folders.some((f) => f === own || under(own, f) || under(f, own))))) if (opened(key)) return true;
  return false;
}

/** Whether this finished call shows what is in a file that holds his private business data. */
export function readsPrivateFile(tool: string, input: unknown, result: string): boolean {
  if (REPLACES.has(tool)) return false;
  const n = named(tool, input);
  if (n.commands.length && n.commands.every((c) => c.listsOnly)) return false; // names, sizes and counts
  const keys = [...n.paths.keys()], shown = [...n.paths].filter(([key]) => !n.quiet.has(key));
  if (shown.some(([key, p], i) => MAIL_OR_CONTACTS.test(key) || (p === undefined ? marks.has(key) : holdsPrivate(p) || (i < MAX_LINKS && holdsPrivate(real(p))))) || (shown.some(([key]) => TABLE.test(key)) && A_PERSON.test(result))) return true;
  if (n.commands.some(opensPrivate)) return true;
  if (tool === "workspace_run" && n.workspace) return [...marks].some((m) => m.startsWith(`${n.workspace}/`));
  // What a search or a program tells about names each file it tells of, as seen from the folder it went through or from where it ran.
  const text = result.replace(/\r\n/g, "\n").replace(/\\/g, "/"), small = text.toLowerCase(), at = [...new Set(n.commands.flatMap((c) => [...c.folders]))];
  const folders = new Set([...(keys.length ? keys : n.workspace ? [n.workspace] : roots().map(keyOf)), ...at.map(keyOf)]);
  for (const m of marks) {
    const rest = below(m, folders);
    if (rest.length && [m, ...rest].some((r) => hitIn(small, r))) return true;
  }
  if (n.workspace) return false;
  const from = [...new Set([...at, ...[...n.paths.values()].filter((p): p is string => p !== undefined)])].slice(0, MAX_FROM);
  return text.split("\n", MAX_LINES).some((line) => {
    const m = HEADING.exec(line.slice(0, 500)), name = m?.[1] ?? m?.[2] ?? m?.[3];
    return name !== undefined && from.some((f) => holdsPrivate(path.resolve(f, name)));
  });
}

/**
 * The copies of private files a command just made, or their new places, which it may not name: "cp -r shop new" makes
 * new/owing.md or new/shop/owing.md, "mv owing.md old.txt" just another name.
 */
function copiesOf(n: Named, changed: (p: string) => boolean): string[] {
  const commands = n.commands.filter((c) => c.copies), places = [...n.paths].filter((e): e is [string, string] => e[1] !== undefined).slice(0, MAX_FROM);
  if (!commands.length) return [];
  const shapes = commands.flatMap((c) => [...c.patterns]).map(keyOf), made: string[] = [];
  /** How a copy's path can end below its new folder, the likelier first; and whether the file was moved: then only its folder shows a change. */
  const ends: Array<[first: string, second: string, moved: boolean]> = [];
  for (const key of privateFiles((own) => places.some(([s]) => s === own || under(own, s) || under(s, own)) || shapes.some((g) => reachedBy(g, own)))) {
    for (const [s, p] of places) {
      if (key === s) made.push(...places.filter(([d, there]) => d !== s && isFile(there) && changed(there)).map(([, there]) => there));
      if (key === s || under(key, s)) ends.push([`/${nameOf(s)}${key.slice(s.length)}`, key.slice(s.length), !fs.existsSync(p)]);
    }
    for (const g of shapes) if (fitsPath(key, g)) ends.push([`/${nameOf(key)}`, key.slice(g.slice(0, g.search(/[*?[]/)).lastIndexOf("/")), false]);
  }
  if (ends.length) for (const [, folder] of places) {
    if (!isFolder(folder)) continue;
    const there = new Map(filesBelow(folder, (r) => !/(?:^|\/)(?:node_modules|\.git)$/.test(r), 8).map((r) => [`/${r.toLowerCase()}`, path.join(folder, r)]));
    for (const [first, second, moved] of ends) {
      const p = there.get(first) ?? there.get(second);
      if (p !== undefined && (moved || changed(p))) made.push(p);
    }
  }
  return made;
}

/** A copy of a project workspace keeps the marks of its files. */
export function copyMarks(from: string, to: string): void {
  const before = marks.size, at = `${keyOf(from)}/`;
  for (const m of [...marks]) if (m.startsWith(at)) marks.add(`${keyOf(to)}/${m.slice(at.length)}`);
  if (marks.size !== before) save();
}
/** A deleted copy needs none: its marks would push older ones out of the list (MAX_MARKS). */
export function dropMarks(workspace: string): void {
  const before = marks.size;
  for (const m of [...marks]) if (m.startsWith(`${keyOf(workspace)}/`)) marks.delete(m);
  if (marks.size !== before) save();
}

/**
 * After a call that changes something: the documents and data it wrote carry the mark when its task holds private data
 * (`since`: when the call began, so a file it only names is left alone), and a file it replaced in a task that holds none
 * loses it.
 */
export function noteFiles(tool: string, input: unknown, result: string, o: { holds: boolean; since: number }): void {
  if (tool.startsWith("site_")) return; // a website is made to be published
  const n = named(tool, input);
  const before = marks.size;
  if (!o.holds) {
    if (!marks.size || !REPLACES.has(tool) || (input as { append?: unknown } | null)?.append === true) return;
    for (const p of n.paths.keys()) marks.delete(p);
    if (marks.size !== before) save();
    return;
  }
  const said = result.slice(0, 4000); // "Wrote <path> (12 KB ...)": where a tool saved it itself
  for (const m of said.matchAll(ABSOLUTE)) n.paths.set(keyOf(path.resolve(m[0])), path.resolve(m[0]));
  for (const m of said.matchAll(RELATIVE)) {
    if (n.workspace) n.paths.set(`${n.workspace}/${keyOf(m[0]).replace(/^(?:\.?\/)+/, "")}`, undefined);
    for (const r of n.commands.length ? n.commands.flatMap((c) => [...c.folders]) : roots()) { const abs = path.resolve(r, m[0]); n.paths.set(keyOf(abs), abs); }
  }
  const changed = (p: string) => { try { const s = fs.statSync(p); return s.isFile() && Math.max(s.mtimeMs, s.ctimeMs) >= o.since - 2_000; } catch { return false; } }; // `mv` and `cp -p` keep the time of the last change
  for (const [key, p] of n.paths) if (HOLDS_RECORDS.test(key) && !PROJECT_FILE.test(key) && (p === undefined || changed(p))) marks.add(markOf(key));
  for (const p of copiesOf(n, changed)) marks.add(markOf(keyOf(p)));
  if (marks.size !== before) save();
}
