// Files that hold Michael's private business data (E-93, ADR-0373): a list of customers saved from his mail is as private as
// the mail, also when another conversation opens it next week. Two ways a file is known to be one, both decided by code:
//  - a task that held private data wrote it, or a business tool read it: marked by path in `data/private-files.json`;
//  - what it is: saved mail, contact cards and calendars, and a table whose shown rows hold an email address or phone number.
// Reading one, or naming it in a command, makes the reading task private; another file of the same name does not. Known limits:
// a copy a command makes under a new name, a wildcard ("cat *.md"), and a document he drops in himself without saying that it is
// confidential.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { jsonFile, type JsonFile } from "../shared/json-store.ts";

/** Documents and data. A web page, a program or a picture is made to be published or run and carries no mark. */
const RECORDS = "md|markdown|txt|rtf|csv|tsv|xlsx?|ods|docx?|odt|pdf|pptx?|odp|jsonl?|ndjson|xml|ya?ml|eml|mbox|msg|ics|vcf|log|sqlite|db";
const HOLDS_RECORDS = new RegExp(String.raw`\.(?:${RECORDS})$`, "i");
const PROJECT_FILE = /(?:^|\/)(?:package(?:-lock)?|tsconfig[\w.-]*|jsconfig|composer|manifest|credits)\.json$|(?:^|\/)(?:robots|humans|requirements)\.txt$|(?:^|\/)sitemap\.xml$|\.config\.json$/i;
const MAIL_OR_CONTACTS = /\.(?:eml|mbox|msg|pst|vcf|ics)$/i;
const TABLE = /\.(?:csv|tsv|xlsx?|ods)$/i;
const A_PERSON = /[\w.+-]+@[\w-]+\.[\w.-]*[a-z]{2}|(?<![\w.+-])\+?\(?\d{2,4}\)?[ .-]\d{3}[ .-]?\d{4}(?![\w.-])/i;
/** A path in a tool's answer: absolute, or a file name with one of those endings. */
const ABSOLUTE = new RegExp(String.raw`(?:[A-Za-z]:[\\/]|(?<![\w:/])/)[^\n"'<>|*?]*?\.(?:${RECORDS})(?![\w.])`, "gi");
const RELATIVE = new RegExp(String.raw`(?<![\w./\\-])[\w-][\w./\\-]*\.(?:${RECORDS})(?![\w./\\-]*\w)`, "gi");
/** Tools that only replace a file: what they return says nothing of what was in it. */
const REPLACES = new Set(["write_file", "write_document", "workspace_write"]);
const WORKSPACE_ID = /^w-[a-z0-9]{12}$/;
/** Inputs that are words, not a path: a search for ".ics" names no calendar of his. */
const WORDS = /^(?:query|q|question|objective|task|goal|text|content|body|subject|message|title|prompt|note|reason|description|pattern|instructions?)$/i;
const MAX_MARKS = 5_000;
/** The next word of a command is a folder it goes on in. */
const INTO = /^(?:cd|chdir|pushd|sl|(?:set|push)-location)$/i;
const INTO_OPTION = /^(?:-C|--(?:prefix|cwd|directory|work-tree))$/;
/** A command that goes through folders by itself. */
const ROAMS = /(?:^|[\s;|&(])(?:find|fd|xargs|rg|git\s+grep|gci|get-childitem|rsync|robocopy)\b|\s-(?!raw\b|force\b)(?:[a-z]{0,3}r[a-z]{0,3}|recurse)(?=\s|$)|--(?:recursive|include)\b|\*\*/i;
const MAX_FOLDERS = 16;

let marks = new Set<string>();
let file: JsonFile<string[]> | undefined;
let workspaceRoot = path.resolve("workspace");

/** Where the list is kept between runs, and the folder relative names are under. The app sets them once at start. */
export function keepPrivateFilesIn(list: string | undefined, workspace?: string): void {
  file = list === undefined ? undefined : jsonFile<string[]>(list, {
    holds: "marks of private files",
    parse: (d) => { if (!Array.isArray(d)) throw new Error("not a list"); return d.filter((x): x is string => typeof x === "string"); },
    empty: () => [],
  });
  marks = new Set(file?.read() ?? []);
  if (workspace) workspaceRoot = path.resolve(workspace);
}

const keyOf = (p: string) => p.replace(/\\/g, "/").replace(/(.)\/+$/, "$1").toLowerCase();
const nameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
const roots = (cwd?: unknown) => [process.cwd(), workspaceRoot, ...(typeof cwd === "string" ? [path.resolve(cwd)] : [])];

interface Named {
  /** Mark key -> the path on disk; undefined for a file inside a project workspace (`w-<id>/<path>`). */
  paths: Map<string, string | undefined>;
  /** The bare file names in a command. */
  words: Set<string>;
  /** Where a command runs: the folder it starts in, and each it changes to. */
  folders: string[];
  /** It goes through folders by itself ("find . -name notes.md"). */
  roams: boolean;
  /** It changes to a folder that only the shell knows ("cd $DIR"). */
  lost: boolean;
  workspace?: string;
}

/** The files and folders a call names: paths in its input, the words of a command, a project workspace's own files by its id. */
function named(input: unknown): Named {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const n: Named = { paths: new Map(), words: new Set(), folders: [], roams: false, lost: false, ...(typeof i.workspace === "string" && WORKSPACE_ID.test(i.workspace) ? { workspace: i.workspace } : {}) };
  const add = (p: string, from: readonly string[]) => {
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(p)) return; // an address on the web is not a file of his
    if (n.workspace) n.paths.set(`${n.workspace}/${keyOf(p).replace(/^(?:\.?\/)+/, "")}`, undefined);
    else for (const r of from) { const abs = path.resolve(r, p); n.paths.set(keyOf(abs), abs); }
  };
  let into = false; // the word before was "cd"
  const command = (text: string) => {
    for (const m of text.matchAll(/"([^"\n]+)"|'([^'\n]+)'|[^\s"'`;|&<>()=,]+/g)) {
      const quoted = m[1] ?? m[2], w = quoted ?? m[0];
      if (into && !/^(?:\/d|-\w*path)$/i.test(w)) {
        into = false;
        if (/[$%]|^-$/.test(w) || n.folders.length >= MAX_FOLDERS) n.lost = true;
        else n.folders = [...new Set([...n.folders, ...n.folders.map((f) => path.resolve(f, w.replace(/^~(?=$|[\\/])/, os.homedir())))])];
      }
      into ||= INTO.test(w) || INTO_OPTION.test(w);
      if (w.length <= 500) { add(w, n.folders); n.words.add(nameOf(keyOf(w))); }
      if (quoted && /\s/.test(quoted)) command(quoted); // bash -c "cat notes.md"
    }
  };
  const walk = (v: unknown, key: string, depth: number) => {
    if (typeof v === "string") {
      if (/^(?:command|script|args?)$/.test(key)) {
        if (!n.folders.length) n.folders.push(...(typeof i.cwd === "string" ? [path.resolve(i.cwd)] : roots()));
        n.roams ||= ROAMS.test(v);
        command(v.slice(0, 20_000));
      } else if (v.length <= 500 && !v.includes("\n") && !WORDS.test(key)) add(v, roots(i.cwd));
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

function save(): void {
  while (marks.size > MAX_MARKS) marks.delete(marks.values().next().value as string);
  try { file?.write([...marks]); } catch { /* the marks hold in this process, and the next write saves them */ }
}

/** Whether this finished call shows what is in a file that holds his private business data. */
export function readsPrivateFile(tool: string, input: unknown, result: string): boolean {
  if (REPLACES.has(tool)) return false;
  const n = named(input);
  const keys = [...n.paths.keys()];
  if (keys.some((p) => marks.has(p) || MAIL_OR_CONTACTS.test(p)) || (keys.some((p) => TABLE.test(p)) && A_PERSON.test(result))) return true;
  if (!marks.size) return false;
  if (tool === "workspace_run" && n.workspace) return [...marks].some((m) => m.startsWith(`${n.workspace}/`));
  const folders = new Set([...(keys.length ? keys : n.workspace ? [n.workspace] : roots().map(keyOf)), ...n.folders.map(keyOf)]);
  const text = result.replace(/\\/g, "/").toLowerCase();
  const stands = (name: string) => [...n.paths].some(([key, p]) => p !== undefined && nameOf(key) === name && fs.existsSync(p));
  return [...marks].some((m) => {
    const rest = below(m, folders), name = nameOf(m);
    // The name alone, where the command itself looks for the file: "find . -name notes.md", "cat */notes.md", "cd $DIR && cat notes.md".
    if (n.words.has(name) && (n.lost || (rest.length > 0 && (n.roams || !stands(name))))) return true;
    return rest.length > 0 && [m, ...rest].some((r) => hitIn(text, r));
  });
}

/**
 * After a call that changes something: the documents and data it wrote carry the mark when its task holds private data
 * (`since`: when the call began, so a file it only names is left alone), and a file it replaced in a task that holds none
 * loses it.
 */
export function noteFiles(tool: string, input: unknown, result: string, o: { holds: boolean; since: number }): void {
  if (tool.startsWith("site_")) return; // a website is made to be published
  const n = named(input);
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
    for (const r of n.folders.length ? n.folders : roots()) { const abs = path.resolve(r, m[0]); n.paths.set(keyOf(abs), abs); }
  }
  const changed = (p: string) => { try { const s = fs.statSync(p); return s.isFile() && s.mtimeMs >= o.since - 2_000; } catch { return false; } };
  let added = false;
  for (const [key, p] of n.paths) {
    if (marks.has(key) || !HOLDS_RECORDS.test(key) || PROJECT_FILE.test(key) || (p !== undefined && !changed(p))) continue;
    marks.add(key);
    added = true;
  }
  if (added) save();
}
