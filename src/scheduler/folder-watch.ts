// "When a PDF lands in Downloads, do X" (GitHub 218, ADR-0431): a folder of the computer IMPEX runs on, looked at by plain code.
// The names of what is there are compared with the last look; a file counts once it has stopped growing. What came is handed to
// the run as data: anyone who can send him a file chose its name.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { knownFolders, type KnownFolders } from "../shared/known-folders.ts";
import { realish, written } from "../shared/realpath.ts";
import { isSensitivePath, notThere } from "../tools/builtin/pc.ts";
import { nameFits } from "../tools/builtin/protected.ts";
import { localWhen, localZone } from "./time.ts";
import type { TriggerResult, TriggerState } from "./triggers.ts";

export interface FolderTrigger { kind: "folder"; path: string; pattern?: string; event?: "added" | "changed"; settleS?: number; notifyOnly?: boolean }
/** IMPEX's own folders, which are never watched, and (tests) his Desktop, Documents and Downloads. */
export interface FolderPlaces { selfRoot?: string | undefined; dataDir?: string | undefined; folders?: KnownFolders | undefined }

export const SETTLE_S = 10;
/** Looking costs no model and next to no work, so more often than at a website. */
export const FOLDER_MINUTES = 2;
/** Files that came together are one run; a slow download holds the others back no longer than this. */
const TOGETHER_MS = 120_000;
const LISTED = 20, TEXT_MAX = 3_500, FILES_MAX = 20_000;

const OWN_ROOT = path.resolve(import.meta.dirname, "../..");
/** Not finished yet, or nothing he would call a file that came: downloads under way, lock files of Office, hidden files. */
const NOT_A_FILE = /^(?:\.|~\$|desktop\.ini$|thumbs\.db$)|\.(?:crdownload|part|partial|tmp|temp|download|opdownload)$/i;
const SYSTEM = process.platform === "win32"
  ? /^[a-z]:\\(?:windows|program files(?: \(x86\))?|programdata|recovery|\$recycle\.bin|system volume information)(?:\\|$)/i
  : /^\/(?:etc|usr|bin|sbin|lib\w*|proc|sys|dev|boot|run|var|root|System|Library|private\/(?:etc|var))(?:\/|$)/;

const within = (dir: string, p: string): boolean => { const rel = path.relative(written(dir), written(p)); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };

/** Why this folder is not watched, judged where links really lead; undefined when it may be. */
export function folderRefusal(p: string, o: FolderPlaces = {}): string | undefined {
  if (/^[\\/]{2}/.test(p)) return "a folder on another computer is watched only through a drive letter or a mounted folder";
  if (!path.isAbsolute(p)) return "the full path of the folder is needed";
  if ([OWN_ROOT, o.selfRoot, o.dataDir].some((own) => own && within(own, p))) return "IMPEX's own folder is not watched";
  const full = written(p);
  for (const at of new Set([...(/^[\\/]{2}/.test(full) ? [] : [full]), path.resolve(p), realish(p)])) { // where it really leads first: that is the reason he is told
    if (/^[\\/]{2}/.test(at)) return "it leads to another computer";
    if (at === path.parse(at).root) return "a whole drive is not watched; name a folder on it";
    for (let d = at; d !== path.dirname(d); d = path.dirname(d)) if (isSensitivePath(d)) return "passwords, keys or browser data are kept there";
    const rest = within(os.tmpdir(), at) ? path.relative(written(os.tmpdir()), full) : at;
    if (rest === at && SYSTEM.test(at)) return "it belongs to the system";
    if (rest.split(/[\\/]/).some((s) => /^\.[^.]|^(?:appdata|node_modules)$/i.test(s))) return "it is where programs keep their own files";
  }
  return undefined;
}

/** The folder he means: "Downloads", "Documents/Invoices", "~/Scans" or a full path. */
export function folderFrom(text: string, o: FolderPlaces = {}): string {
  const said = text.trim().replace(/^["']|["']$/g, "");
  if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(said)) throw new Error(`${said} is a folder on a Windows PC, and this IMPEX runs on another computer. A folder is watched by the IMPEX on that PC: he can say it in the IMPEX window there.`);
  if (/^~(?:[\\/]|$)/.test(said)) return path.join(os.homedir(), said.slice(1));
  const [first = "", ...rest] = said.split(/[\\/]/);
  const his = /^(desktop|documents|downloads)$/i.exec(first)?.[1]?.toLowerCase() as keyof KnownFolders | undefined;
  if (!his) return path.normalize(said);
  return path.join((o.folders ?? knownFolders())[his] ?? path.join(os.homedir(), his[0]!.toUpperCase() + his.slice(1)), ...rest);
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Did he name this folder himself: one of the names in its path, not only "my computer"? */
export function namedByHim(folder: string, said: readonly string[]): boolean {
  const words = ` ${plain(said.join(" "))} `;
  const user = plain(path.basename(os.homedir()));
  return folder.split(/[\\/]/).map(plain).filter((s) => s.length > 1 && s !== user && !/^(?:users?|home|mnt|media|volumes|[a-z])$/.test(s)).some((s) => words.includes(` ${s} `) || (s.endsWith("s") && words.includes(` ${s.slice(0, -1)} `)));
}

/** Checked when the watch is set up: there, a folder, and one that may be watched. */
export function checkFolder(p: string, o: FolderPlaces = {}): void {
  const no = folderRefusal(p, o);
  if (no) throw new Error(`Refused: ${p} cannot be watched, because ${no}.`);
  let there = false;
  try { there = fs.statSync(p).isDirectory(); } catch { /* said below */ }
  if (!there) throw notThere(p, { folder: true });
}

const ENDING = /^(?:\*?\.\w+|pdf|docx?|xlsx?|pptx?|csv|txt|md|rtf|od[ts]|jpe?g|png|gif|heic|webp|bmp|tiff?|svg|mp[34]|m4a|wav|mov|zip|rar|7z|json|xml|html?|eml|ics|epub)$/;
/** "*.pdf, *.docx", "pdf docx", "PDF files"; "Bank statement*.pdf" is one name with its spaces, and a plain "invoice" a part of one. */
const patterns = (t: FolderTrigger): string[] => (t.pattern ?? "*").toLowerCase().split(/[,;\n]+/).map((p) => p.trim().replace(/\s+files?$/, "")).filter(Boolean)
  .flatMap((p) => (p.split(/\s+/).every((w) => ENDING.test(w)) ? p.split(/\s+/).map((w) => `*.${w.replace(/^\*?\./, "")}`) : p === "*.*" ? "*" : /[*?[]|\.\w{1,5}$/.test(p) ? p : `*${p}*`));
export function describeFolder(t: FolderTrigger): string {
  return `when ${t.pattern && t.pattern !== "*" ? `a file like ${t.pattern}` : "a file"} ${t.event === "changed" ? "is new or changes" : "arrives"} in ${t.path}`;
}

const keyOf = (name: string) => crypto.createHash("sha256").update(process.platform === "linux" ? name : name.toLowerCase()).digest("base64url").slice(0, 12);
/** A name on one line, without signs that print nothing or turn the reading direction round. */
const shown = (name: string) => name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").toWellFormed();
const sized = (n: number) => (n < 1024 ? `${n} bytes` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

/** What a drive was asked and has not answered. One that hangs keeps one of Node's few threads for every question, so it is asked nothing more until then. */
const open = new Map<string, Promise<unknown>>();
/** A network drive that hangs is a folder that is not there. */
async function answered<T>(dir: string, ask: () => Promise<T>): Promise<T> {
  let late: NodeJS.Timeout | undefined;
  const clock = new Promise<never>((_, no) => { late = setTimeout(() => no(new Error("it does not answer")), 15_000); });
  try {
    await Promise.race([open.get(dir), clock]);
    const answer = ask(), over = answer.then(() => {}, () => {}).then(() => { if (open.get(dir) === over) open.delete(dir); });
    open.set(dir, over);
    return await Promise.race([answer, clock]);
  } finally { clearTimeout(late); }
}

/** The names that count. */
async function names(t: FolderTrigger): Promise<string[]> {
  const like = patterns(t);
  const all = await answered(t.path, () => fs.promises.readdir(t.path, { withFileTypes: true }));
  const out = all.filter((e) => e.isFile() && !NOT_A_FILE.test(e.name) && like.some((p) => nameFits(p, e.name.toLowerCase()))).map((e) => e.name);
  if (out.length > FILES_MAX) throw new Error(`more than ${FILES_MAX} files are in it, too many to watch; a pattern such as *.pdf makes it fewer`);
  return out;
}

/** Size and time of last change, short; undefined for a file that is gone, still empty, or held by the program that writes it. */
async function look(dir: string, name: string): Promise<{ stamp: string; size: number; at: number } | undefined> {
  try {
    const s = await answered(dir, () => fs.promises.stat(path.join(dir, name)));
    return s.size > 0 ? { stamp: `${s.size.toString(36)}.${Math.round(s.mtimeMs).toString(36)}`, size: s.size, at: s.mtimeMs } : undefined;
  } catch (e) { if (code(e)) return undefined; throw e; }
}
async function held(dir: string, name: string): Promise<boolean> {
  try { await answered(dir, async () => (await fs.promises.open(path.join(dir, name), "r")).close()); return false; } catch (e) { if (code(e)) return code(e) === "EBUSY"; throw e; }
}

const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;
const why = (e: unknown): string => {
  if (code(e) === "ENOENT" || code(e) === "ENOTDIR") return "it is not there any more (moved, renamed, or its drive is not plugged in)";
  if (code(e) === "EACCES" || code(e) === "EPERM") return "Windows or the system does not let me read it";
  return code(e) ? `it cannot be read (${code(e)})` : (e as Error).message;
};

/** One look at the folder. `again`: look once more after so many milliseconds, a file is still settling. */
export async function lookAtFolder(t: FolderTrigger, prev: TriggerState, now: number, o: FolderPlaces = {}): Promise<TriggerResult> {
  try { return await lookOnce(t, prev, now, o); } catch (e) {
    // Once is a drive that wakes up; twice is a folder that is gone. He hears of it once, and it goes on by itself.
    const fails = (prev.fails ?? 0) + 1, tell = fails >= 2 && !prev.reported;
    return { fired: false, state: { ...prev, fails, reported: prev.reported === true || tell }, ...(tell ? { tell: `I paused watching ${t.path}: ${why(e)}. I go on by myself once it can be read again. If you no longer need it, tell me to stop watching it.` } : {}) };
  }
}

async function lookOnce(t: FolderTrigger, prev: TriggerState, now: number, o: FolderPlaces): Promise<TriggerResult> {
  const here = await names(t); // first: the check below waits for the drive with everything else, and this shows that it answers
  const no = folderRefusal(t.path, o); // what the name leads to can have changed since
  if (no) throw new Error(no);
  const known = new Map((prev.files ?? []).map((f): [string, string | undefined] => { const [key = "", stamp] = f.split(":"); return [key, stamp]; }));
  const changes = t.event === "changed", settle = (t.settleS ?? SETTLE_S) * 1000;
  const files: string[] = [], waiting: NonNullable<TriggerState["waiting"]> = {};
  const came: Array<{ name: string; key: string; stamp: string; size: number; at: number; isNew: boolean; since: number }> = [];
  for (const name of here) {
    const key = keyOf(name), had = known.has(key);
    if (prev.ready && had && !changes) { files.push(key); continue; }
    const is = !prev.ready && !changes ? undefined : await look(t.path, name);
    if (!prev.ready) { files.push(is ? `${key}:${is.stamp}` : key); continue; } // the baseline
    const was = known.get(key);
    if (!is) { if (had) files.push(was ? `${key}:${was}` : key); continue; }
    if (had && was === is.stamp) { files.push(`${key}:${was}`); continue; }
    if (had) files.push(was ? `${key}:${was}` : key); // as it was, until the change is told
    const before = prev.waiting?.[key], same = before?.stamp === is.stamp;
    waiting[key] = { stamp: is.stamp, at: same ? before!.at : now, since: before?.since ?? now };
    if (same && now - before!.at >= settle && !(await held(t.path, name))) came.push({ name, key, ...is, isNew: !had, since: waiting[key]!.since });
  }
  const more = Object.keys(waiting).length > came.length;
  const state: TriggerState = { files, ready: true, ...(Object.keys(waiting).length ? { waiting } : {}) };
  const again = Object.keys(waiting).length ? { again: settle } : {};
  if (!came.length || (more && !came.some((c) => now - c.since >= TOGETHER_MS))) return { fired: false, state, ...again };
  const told = new Set(came.map((c) => c.key));
  state.files = [...files.filter((f) => !told.has(f.split(":")[0]!)), ...came.map((c) => (changes ? `${c.key}:${c.stamp}` : c.key))];
  if (more) state.waiting = Object.fromEntries(Object.entries(waiting).filter(([k]) => !told.has(k))); else delete state.waiting;
  came.sort((a, b) => a.name.localeCompare(b.name));
  const zone = localZone(), lines: string[] = [];
  for (const c of came.slice(0, LISTED)) {
    const line = `- ${shown(c.name)} (${sized(c.size)}, ${localWhen(c.at, zone)}${changes ? `, ${c.isNew ? "new" : "changed"}` : ""})`;
    if (lines.length && lines.join("\n").length + line.length > TEXT_MAX) break;
    lines.push(line);
  }
  const left = came.length - lines.length;
  return { fired: true, state, ...(more ? again : {}), what: `${came.length} ${changes ? "new or changed" : "new"} file${came.length === 1 ? "" : "s"} in ${shown(t.path)}:\n${lines.join("\n")}${left > 0 ? `\n(+${left} more)` : ""}` };
}

/**
 * What the run itself put into the folder is not news: a summary saved beside the PDF would start the next run, and that one
 * another. `wrote`: what its calls that change something were given and answered.
 */
export async function ownWork(t: FolderTrigger, state: TriggerState, wrote: string): Promise<TriggerState> {
  const has = ` ${plain(wrote)} `;
  if (!has.trim()) return state;
  const files = new Map((state.files ?? []).map((f) => [f.split(":")[0]!, f]));
  let here: string[];
  try { here = await names(t); } catch { return state; }
  for (const name of here) {
    const key = keyOf(name);
    if ((files.has(key) && t.event !== "changed") || !has.includes(` ${plain(name)} `)) continue;
    const is = t.event === "changed" ? await look(t.path, name) : undefined;
    files.set(key, is ? `${key}:${is.stamp}` : key);
  }
  return { ...state, files: [...files.values()] };
}
