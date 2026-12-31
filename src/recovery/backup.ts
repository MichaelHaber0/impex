// A backup of what IMPEX knows for him, and the way back (GitHub 303, ADR-0419): one .tar.gz a time, with a list of what is in it
// and a fingerprint of each file. Never in it: keys, sign-ins and what says how much IMPEX may do. A restore is only prepared while
// IMPEX runs; it is put in place at the next start, before anything opens the data, so nothing running writes the old state back.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { setImmediate as breathe } from "node:timers/promises";
import { createGunzip, createGzip } from "node:zlib";
import { nextCron } from "../scheduler/cron.ts";
import { nextRun, type Job } from "../scheduler/store.ts";
import { withFileLock } from "../shared/file-lock.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { jsonFile, objectOf, writeFileAtomic } from "../shared/json-store.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { removeOwn } from "../shared/own-files.ts";
import { BadArchive, readTar, TAR_END, tarHeader, tarPadding, tarReader } from "../shared/tar.ts";

/** Files of `data/` that go in and come back as they were. */
export const BACKED_UP: readonly string[] = [
  "memory.json", "memory-import.json", "learning.json", "skills.json", "skill-proposals.json", "insights.json", "knowledge.json", "contacts.json", "lists.json", "people.json", "obligations.json", "records.json", "flashcards.json", "meetings.json", "writing-style.json", "places.json", "forgotten-talk.json",
  "schedule.json", "goals.json", "workflows.json", "opportunities.json", "followups.json", "inbox.json", "quiet-hours.json", "email-wish.json", "notify-prefs.json", "voice-replies.json", "window-look.json",
];
/** These go in too and come back only where there is none, as on a new computer: an older one must not lift a rule he gave since, forget a private file, or replace a vault that holds more. */
export const ONLY_WHERE_MISSING: readonly string[] = ["directives.json", "alert-mutes.json", "private-files.json", "outside-text.json", "vault.json"];
/** Conversations (the deleted ones too) and what he exported. What was added since stays. */
const FOLDERS = ["sessions", "exports"] as const;
/** What is in `data/` and in no backup, by reason; backup.test.ts fails on a name of own-state.ts that is in no list here. */
export const NOT_IN_IT: ReadonlyArray<readonly [why: string, names: RegExp]> = [
  ["a key or a sign-in", /^(?:connections(?:\.device)?|model-keys|paid-claude|account|push|imessage-link|hooks|safeword|safeword-local|dive|dive-phone|iphone-shortcuts)\.json$|\.key$|^vault\.json\.sealed$|^pc-bridge\.ready$/],
  ["says what IMPEX may do; it is never set by a file", /^(?:authorizations|directives-held|pc-control|playbook-go-aheads|playbook-go-ahead-counts|halt|settings|task-resume)\.json$|^tasks-open\.jsonl$/],
  ["work or messages that are under way: brought back, they would be done or sent twice", /^(?:recovery|initiative|observers|rehearsals|accounts-waiting|photon-queue|imessage-link-queue|imessage-link-chats|telegram-queue|whatsapp-queue|photon-chats|telegram|whatsapp|email|quiet-held|email-sent|telegram-offset|photon-welcomed)\.json$|^photon-receipts\.sqlite$/],
  ["a record or a measurement of this computer", /\.jsonl$|^(?:notify-history|claude-spend|code-scores|model-(?:limits|rotation|scout|speed|stress)|health|accounts-health|automations|second-opinion|research-cache|pet|self-update)\.json$|^(?:relaunch-last\.log|impex\.lock|observer-hooks|account-before)$/],
  ["programs, and the businesses' own books", /^(?:maintenance|adapters|tools|businesses|self-heal|backups|restore)\/|^(?:business\.db|engineering\.sqlite)$/],
  ["goes back by \"undo that\"", /^changes\.json$/],
];

const FORMAT = 1, LIST = "manifest.json", FOLDER = "backups", STAGE = "restore", READY = "ready.json", /** Unpacked and checked, but he has not said yes. */ CHECKED = "checked.json";
const DAY = 86_400_000, MB = 1024 * 1024;
/** All archives together, unless the only one is larger. They lie in the data folder, which the server's updater copies whole at every release. */
export const TOTAL_BYTES = 200 * MB;
/** What stays free on the disk after a backup: for the daily one what the updater needs for its own copies and what the health check calls almost full. */
const LEAVE_FREE: Record<BackupKind, number> = { daily: 2048 * MB, asked: 200 * MB, "before-restore": 200 * MB };

interface Counts { notes: number; reminders: number; conversations: number; contacts: number; goals: number }
const NONE: Counts = { notes: 0, reminders: 0, conversations: 0, contacts: 0, goals: 0 };
interface Manifest { format: number; made: string; app: string; files: Array<{ path: string; entry: string; bytes: number; sha256: string }>; counts: Counts; vault: boolean }
export type BackupKind = "asked" | "daily" | "before-restore";
/** `was`: the fingerprint it had before it was written anew without his safeword, should that have been cut off at the very end. */
export interface Backup { id: string; at: string; kind: BackupKind; bytes: number; sha256: string; was?: string; counts: Counts; vault: boolean }
/** `put`, `gone`: what of it goes into the data folder, and which lists of now it does not have. `say`: what he is told besides. */
interface Ready { id: string; at: string; files: Array<{ path: string; sha256: string }>; safety?: string; put?: string[]; gone?: string[]; say?: string[] }

export interface BackupPlace {
  dataDir: string;
  /** Where the archives lie; the list of them stays in the data folder. */
  dir?: string | undefined;
  now?: () => number;
  /** The bytes free on the disk of a folder; the tests give their own. */
  free?: (dir: string) => number;
  /** How much all archives may take together. */
  total?: number;
}
const freeOn = (dir: string): number => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; };
class NoRoom extends Error {}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const folderOf = (o: BackupPlace) => o.dir ? path.resolve(o.dir) : path.join(o.dataDir, FOLDER);
export const backupFile = (o: BackupPlace, b: Pick<Backup, "id">) => path.join(folderOf(o), `impex-backup-${b.id}.tar.gz`);
/** The list says which archives IMPEX made, and their fingerprints: a file put there by anything else is not restored by a word in a chat. */
const listFile = (o: BackupPlace) => path.join(o.dataDir, FOLDER, "index.json");
const listOf = (o: BackupPlace) => jsonFile<{ backups: Backup[] }>(listFile(o), {
  holds: "list of backups", now: o.now ?? Date.now, mode: 0o600,
  parse: (d) => { const l = objectOf(d).backups; return { backups: Array.isArray(l) ? (l as Backup[]).filter((b) => b && /^[\w-]{1,40}$/.test(b.id) && typeof b.sha256 === "string" && b.counts) : [] }; },
  empty: () => ({ backups: [] }),
});

/** Newest first; one whose file is gone is not named. */
export const listBackups = (o: BackupPlace): Backup[] => listOf(o).read().backups.filter((b) => fs.existsSync(backupFile(o, b))).sort((a, b) => b.at.localeCompare(a.at));

/** A plain file of his at this path below `data/`; a link is never followed. */
function plainFile(dataDir: string, rel: string): boolean {
  try { return fs.lstatSync(path.join(dataDir, rel)).isFile(); } catch { return false; }
}
function covered(dataDir: string): string[] {
  const out = [...BACKED_UP, ...ONLY_WHERE_MISSING].filter((n) => plainFile(dataDir, n));
  const walk = (rel: string, depth: number) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(path.join(dataDir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (e.isFile() && mayHold(p)) out.push(p);
    }
  };
  for (const f of FOLDERS) if (fs.existsSync(path.join(dataDir, f)) && !fs.lstatSync(path.join(dataDir, f)).isSymbolicLink()) walk(f, 0);
  return out;
}
/** A path a backup may hold: nothing else is ever written into the data folder by a restore. */
function mayHold(rel: string): boolean {
  if (BACKED_UP.includes(rel) || ONLY_WHERE_MISSING.includes(rel)) return true;
  const parts = rel.split("/");
  return FOLDERS.some((f) => f === parts[0]) && parts.length > 1 && parts.length < 6 && parts.every((p) => p !== "" && p !== "." && p !== ".." && !/[\\:\0]/.test(p)) && !/\.(?:bak|tmp(?:-\d+)?|corrupt-\d+)$/.test(rel);
}

function count(counts: Counts, rel: string, bytes: Buffer): void {
  if (/^sessions\/[^/]+\.json$/.test(rel) && !rel.endsWith("/_threads.json")) { counts.conversations++; return; }
  const of: Record<string, [keyof Counts, string]> = { "memory.json": ["notes", "items"], "schedule.json": ["reminders", "jobs"], "contacts.json": ["contacts", "contacts"], "goals.json": ["goals", "goals"] };
  const what = of[rel];
  if (!what) return;
  try { const l = (JSON.parse(bytes.toString("utf8")) as Record<string, unknown>)[what[1]]; if (Array.isArray(l)) counts[what[0]] = l.length; } catch { /* a damaged file goes in as it is */ }
}

export const countsLine = (c: Counts): string => [[c.notes, "note"], [c.reminders, "reminder"], [c.contacts, "contact"], [c.goals, "goal"], [c.conversations, "conversation"]]
  .map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(", ");

const KIND: Record<Backup["kind"], string> = { asked: "made when asked", daily: "daily", "before-restore": "how it was before a restore" };
export const backupLine = (b: Backup): string => `${b.id}  ${localWhen(Date.parse(b.at), localZone())}, ${KIND[b.kind]}, ${b.bytes < 1_000_000 ? `${Math.max(1, Math.round(b.bytes / 1000))} KB` : `${(b.bytes / 1e6).toFixed(1)} MB`}: ${countsLine(b.counts)}${b.vault ? ", the locked vault" : ""}`;

/** Which daily ones stay: the last seven, and before these the newest of each of four weeks. Of those he asked for ten, of the ones made before a restore three. */
export function toKeep(all: readonly Backup[], total = TOTAL_BYTES): Set<string> {
  const newest = [...all].sort((a, b) => b.at.localeCompare(a.at)), keep = new Set<string>();
  for (const [kind, n] of [["asked", 10], ["before-restore", 3], ["daily", 7]] as const) for (const b of newest.filter((x) => x.kind === kind).slice(0, n)) keep.add(b.id);
  const weeks = new Set<number>();
  for (const b of newest.filter((x) => x.kind === "daily").slice(7)) {
    const week = Math.floor((Date.parse(b.at) / DAY + 3) / 7);
    if (weeks.size < 4 && !weeks.has(week)) { weeks.add(week); keep.add(b.id); }
  }
  // Too much together: the oldest daily ones go first, then the oldest of the others; the newest always stays.
  const kept = newest.filter((b) => keep.has(b.id)), last = kept[0]?.id;
  let sum = kept.reduce((n, b) => n + (b.bytes || 0), 0);
  for (const b of [...kept.filter((x) => x.kind === "daily").reverse(), ...kept.filter((x) => x.kind !== "daily").reverse()]) {
    if (sum <= total) break;
    if (b.id !== last) { keep.delete(b.id); sum -= b.bytes || 0; }
  }
  return keep;
}

let last: Promise<unknown> = Promise.resolve();
/** One at a time in this process. */
export function createBackup(o: BackupPlace & { kind: BackupKind; app?: string }): Promise<Backup> {
  const run = last.then(() => make(o));
  last = run.catch(() => {});
  return run;
}

async function make(o: BackupPlace & { kind: BackupKind; app?: string }): Promise<Backup> {
  const now = (o.now ?? Date.now)(), dir = folderOf(o), at = new Date(now).toISOString();
  const id = `${at.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${randomBytes(2).toString("hex")}`;
  const file = backupFile(o, { id }), part = `${file}.part`;
  const counts: Counts = { ...NONE }, files: Manifest["files"] = [];
  const names = covered(o.dataDir);
  if (!names.length) throw new Error("There is nothing to back up yet.");
  const size = names.reduce((n, rel) => { try { return n + fs.statSync(path.join(o.dataDir, rel)).size; } catch { return n; } }, 0);
  const whole = createHash("sha256");
  async function* pieces() {
    for (const [i, rel] of names.entries()) {
      let bytes: Buffer;
      try { bytes = fs.readFileSync(path.join(o.dataDir, rel)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; throw e; } // deleted meanwhile
      const entry = `files/${i}`;
      files.push({ path: rel, entry, bytes: bytes.length, sha256: sha(bytes) });
      count(counts, rel, bytes);
      await breathe(); // what he writes meanwhile is answered between two files
      yield tarHeader(entry, bytes.length, now);
      yield bytes;
      yield tarPadding(bytes.length);
    }
    const list = Buffer.from(JSON.stringify({ format: FORMAT, made: at, app: o.app ?? "", files, counts, vault: files.some((f) => f.path === "vault.json") } satisfies Manifest, null, 1));
    yield tarHeader(LIST, list.length, now);
    yield list;
    yield tarPadding(list.length);
    yield TAR_END;
  }
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (dir === path.join(o.dataDir, FOLDER)) fs.chmodSync(dir, 0o700); // it may be there from before; another folder is his to set
    // What a run that was cut off left behind; a new one may be written just now by another program (`npm run backup` beside IMPEX).
    for (const n of fs.readdirSync(dir).filter((x) => /^impex-backup-[\w-]+\.tar\.gz\.part$/.test(x))) try { if (Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 3_600_000) fs.rmSync(path.join(dir, n)); } catch { /* gone already */ }
    // Before a byte is written; as if nothing got smaller, though it does. A disk that cannot be asked is tried.
    let free = Infinity;
    try { free = (o.free ?? freeOn)(dir); } catch { /* try */ }
    if (free < size + LEAVE_FREE[o.kind]) throw new NoRoom(`There is not enough room for a backup in ${dir}: ${Math.round(free / MB)} MB are free. Nothing was saved.`);
    await pipeline(pieces, createGzip(), async function* (packed: AsyncIterable<Buffer>) { for await (const b of packed) { whole.update(b); yield b; } }, fs.createWriteStream(part, { flags: "wx", mode: 0o600 }));
    if (o.kind === "daily" && fs.statSync(part).size > (o.total ?? TOTAL_BYTES)) throw new NoRoom("One backup alone is larger than all may be together.");
    renameRetry(part, file);
  } catch (e) {
    try { fs.rmSync(part, { force: true }); } catch { /* the folder itself is what is wrong */ }
    if (e instanceof NoRoom) throw e;
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(code === "ENOSPC" ? `There is no room for a backup in ${dir}. Nothing was saved.` : code === "EROFS" || code === "EACCES" || code === "EPERM" ? `I may not write in ${dir}, so no backup was made.` : `No backup was made: ${(e as Error).message}`);
  }
  const made: Backup = { id, at, kind: o.kind, bytes: fs.statSync(file).size, sha256: whole.digest("hex"), counts, vault: files.some((f) => f.path === "vault.json") };
  withFileLock(listFile(o), () => {
    const list = listOf(o), all = [...list.read().backups, made], keep = toKeep(all, o.total);
    const gone = (b: Backup) => { try { fs.rmSync(backupFile(o, b), { force: true }); return true; } catch { return false; } }; // open in another program: it goes the next time
    list.write({ backups: all.filter((b) => keep.has(b.id) || !gone(b)) });
  });
  return made;
}

/** The backup he means: its id, "latest", or a day ("yesterday" is given as a date). */
export function findBackup(o: BackupPlace, which: string): Backup {
  const all = listBackups(o), w = which.trim().toLowerCase(), zone = localZone();
  const day = (b: Backup) => new Date(b.at).toLocaleDateString("en-CA", { timeZone: zone });
  const hit = all.find((b) => b.id === w) ?? (w === "latest" || w === "newest" ? all[0] : /^\d{4}-\d\d-\d\d$/.test(w) ? all.find((b) => day(b) === w) : undefined);
  if (!hit) throw new Error(all.length ? `There is no backup "${which}". There are: ${all.slice(0, 12).map((b) => `${b.id} (${localWhen(Date.parse(b.at), zone)})`).join(", ")}.` : "There is no backup yet.");
  return hit;
}

/** IMPEX itself takes the prepared one away, or it would be put back as a file a program had removed (own-files.ts). */
function clear(stage: string): void {
  removeOwn(path.join(stage, READY));
  fs.rmSync(stage, { recursive: true, force: true });
}

const DAMAGED = "This backup is damaged, so nothing was changed.";
const fingerprint = async (file: string): Promise<string> => { const h = createHash("sha256"); for await (const b of fs.createReadStream(file)) h.update(b as Buffer); return h.digest("hex"); };
/** The archive IMPEX made, by its fingerprint. */
const ours = (b: Backup, sha256: string): boolean => sha256 === b.sha256 || sha256 === b.was;
/** Every file of an archive under its number in that folder. */
const unpack = (from: string, to: string): Promise<Manifest> => readArchive(from, (entry) => {
  const fd = fs.openSync(path.join(to, entry.slice(6)), "wx", 0o600);
  return (b) => { if (b) fs.writeSync(fd, b); else fs.closeSync(fd); };
});
/** Reads an archive to its end and checks each file with the fingerprint the archive's own list gives it. `take`: as for `readTar`. */
async function readArchive(from: string, take: (entry: string) => (b: Uint8Array | null) => void): Promise<Manifest> {
  const got = new Map<string, string>();
  let list = Buffer.alloc(0);
  await pipeline(fs.createReadStream(from), createGunzip(), async (unpacked: AsyncIterable<Buffer>) => readTar(unpacked, (name, size) => {
    if (name === LIST) { if (size > 64 * 1024 * 1024) throw new BadArchive(DAMAGED); return (b) => { if (b) list = Buffer.concat([list, b]); }; }
    if (!/^files\/\d{1,7}$/.test(name) || got.has(name)) throw new BadArchive("This is not an IMPEX backup.");
    const h = createHash("sha256"), next = take(name);
    return (b) => { next(b); if (b) h.update(b); else got.set(name, h.digest("hex")); };
  }));
  let m: Manifest;
  try { m = objectOf(JSON.parse(list.toString("utf8"))) as unknown as Manifest; } catch { throw new BadArchive("This is not an IMPEX backup."); }
  if (m.format !== FORMAT) throw new Error("This backup was made by a newer IMPEX. Update IMPEX first; nothing was changed.");
  if (!Array.isArray(m.files) || m.files.length !== got.size || !Number.isFinite(Date.parse(m.made)) || Object.keys(NONE).some((k) => typeof m.counts?.[k as keyof Counts] !== "number")) throw new BadArchive(DAMAGED);
  for (const f of m.files) {
    if (typeof f?.path !== "string" || !mayHold(f.path)) throw new BadArchive("This backup holds a file that does not belong in one, so nothing was changed.");
    if (typeof f.sha256 !== "string" || got.get(f.entry) !== f.sha256) throw new BadArchive(DAMAGED); // so `entry` is one of those unpacked here, not a path of its own
  }
  if ([m.files.map((f) => f.path.toLowerCase()), m.files.map((f) => f.entry)].some((names) => new Set(names).size !== m.files.length)) throw new BadArchive(DAMAGED);
  return m;
}
/**
 * Unpacks a backup beside the data and checks every file of it; nothing of his is touched, and nothing is put in place before `goAhead`.
 * `file`: an archive from another computer, which only he names, at the command line.
 */
export async function checkRestore(o: BackupPlace & { backup?: Backup; file?: string }): Promise<{ made: string; counts: Counts; vault: boolean }> {
  const from = o.file ?? backupFile(o, o.backup!), stage = path.join(o.dataDir, STAGE);
  if (!fs.existsSync(from)) throw new Error(`There is no backup at ${from}.`);
  if (o.backup && !ours(o.backup, await fingerprint(from))) throw new Error(DAMAGED);
  clear(stage);
  fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
  try {
    const m = await unpack(from, stage);
    const ready: Ready = { id: o.backup?.id ?? path.basename(from), at: m.made, files: m.files.map((f) => ({ path: f.path, sha256: f.sha256 })) };
    // The files get their own names again, in their folders, for `apply`.
    for (const f of m.files) { const to = path.join(stage, "data", f.path); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(path.join(stage, f.entry.slice(6)), to); }
    writeFileAtomic(path.join(stage, CHECKED), JSON.stringify(ready), 0o600);
    return { made: m.made, counts: m.counts, vault: m.vault === true };
  } catch (e) {
    clear(stage);
    const code = (e as NodeJS.ErrnoException).code;
    throw code === "Z_DATA_ERROR" || code === "Z_BUF_ERROR" ? new Error(DAMAGED) : code === "ENOSPC" ? new Error("There is no room to unpack this backup. Nothing was changed.") : e;
  }
}

/** His yes: from here on the next start puts it in place. Whatever ends before this (Ctrl+C, a closed window) leaves his data as it is. */
export function goAhead(dataDir: string): void {
  const checked = path.join(dataDir, STAGE, CHECKED);
  if (!fs.existsSync(checked)) throw new Error("This backup is not ready any more, because IMPEX has started since. Nothing was changed; ask for it again.");
  renameRetry(checked, path.join(dataDir, STAGE, READY));
}
/** Both, where he has said yes already. */
export async function prepareRestore(o: Parameters<typeof checkRestore>[0]): ReturnType<typeof checkRestore> {
  const about = await checkRestore(o);
  goAhead(o.dataDir);
  return about;
}

/** A prepared restore he no longer wants. */
export function dropRestore(dataDir: string): boolean {
  const there = fs.existsSync(path.join(dataDir, STAGE, READY));
  clear(path.join(dataDir, STAGE));
  return there;
}
export const restoreWaiting = (dataDir: string): boolean => fs.existsSync(path.join(dataDir, STAGE, READY));

const readJson = (file: string): Record<string, unknown> => { try { return objectOf(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { return {}; } };

/**
 * Reminders as they can be brought back: nothing goes off late. A mail for later is an order on its way, not something he knows: each stays
 * exactly as it waits here now, and none comes back that he took back or that went out meanwhile. One whose time has passed stays away
 * (or as he has put it off since), a repeating one goes on with its next turn.
 */
export function remindersNow(then: Job[], here: Job[], now: number): { jobs: Job[]; passed: string[] } {
  const passed: string[] = [], jobs: Job[] = [];
  const asNow = (j: Job) => { const still = here.find((h) => h.id === j.id && !h.mail === !j.mail); if (still) jobs.push(still); else passed.push(said(j)); };
  for (const j of then) {
    if (j.mail) { asNow(j); continue; }
    const due = Date.parse(j.nextRunAt), { retryAt: _r, ...job } = j;
    if (due > now) { jobs.push(job); continue; }
    const next = j.cron ? nextCron(j.cron, now) : nextRun(due, j.repeat, now, j.everyMs);
    if (next === undefined) asNow(j); else jobs.push({ ...job, nextRunAt: new Date(next).toISOString() });
  }
  return { jobs: [...jobs, ...here.filter((h) => h.mail && !jobs.some((j) => j.id === h.id))], passed };
}
const said = (j: Job): string => j.message ?? j.objective;
const named = (title: string, all: readonly string[]): string[] => all.length ? [`${title}: ${all.slice(0, 5).map((t) => `"${t.replace(/\s+/g, " ").slice(0, 60)}"`).join(", ")}${all.length > 5 ? ` and ${all.length - 5} more` : ""}.`] : [];

/** Why a file could not be put in its place, for him. */
function plainly(e: unknown): string {
  const { code = "", path: file, message } = e as NodeJS.ErrnoException;
  return code === "ENOSPC" ? "the disk is full." : /^(?:EBUSY|EPERM|EACCES)$/.test(code) ? `another program is using ${file ? path.basename(file) : "a file"}, or I may not write it.` : `${message.replace(/[.\s]+$/, "")}.`;
}

/**
 * Puts a prepared restore in place: for the start of IMPEX, before anything opens the data. First a backup of how things are, so this can be
 * taken back too. All of it or nothing: when a file cannot be replaced, those before it get their old content again, since IMPEX goes on
 * with what stands there. Cut off in the middle, the next start goes on with it. Gives back what he is told, undefined when none was waiting.
 */
export async function applyRestore(o: BackupPlace & { app?: string }): Promise<string | undefined> {
  const stage = path.join(o.dataDir, STAGE), now = (o.now ?? Date.now)();
  if (!fs.existsSync(stage)) return undefined;
  const ready = readJson(path.join(stage, READY)) as unknown as Ready;
  if (!Array.isArray(ready.files)) { clear(stage); return undefined; } // unpacking was cut off, or he has not said yes
  const drop = (why: string) => { clear(stage); return `The backup was not restored: ${why} Your data is as it was.`; };
  const at = (rel: string) => path.join(o.dataDir, rel), its = (rel: string) => path.join(stage, "data", rel), anew = (rel: string) => path.join(stage, "now", rel), was = (rel: string) => path.join(stage, "was", rel);
  const REWRITTEN = ["schedule.json", "goals.json", "sessions/_threads.json"] as const;
  if (!ready.put) {
    // Everything is checked once more before the first file is replaced.
    for (const f of ready.files) {
      if (!mayHold(f.path)) return drop("it holds a file that does not belong in one.");
      let bytes: Buffer;
      try { bytes = fs.readFileSync(its(f.path)); } catch { return drop("a part of it is missing."); }
      if (sha(bytes) !== f.sha256) return drop("a part of it was changed since it was checked.");
    }
    if (covered(o.dataDir).length) {
      try { ready.safety = (await createBackup({ ...o, kind: "before-restore" })).id; } catch (e) { return drop(`${(e as Error).message} Without a backup of how things are now I replace nothing.`); }
    } else ready.safety = "none";
    try {
      // What must not come back as it was is written anew beside the checked files, which stay as they are should this be cut off here.
      const [schedule, goals, threads] = REWRITTEN, held = ready.files.map((f) => f.path);
      const write = (rel: string, value: unknown) => { fs.mkdirSync(path.dirname(anew(rel)), { recursive: true }); writeFileAtomic(anew(rel), JSON.stringify(value, null, 2), 0o600); };
      ready.say = [];
      if (held.includes(schedule)) {
        const then = readJson(its(schedule)), list = readJson(at(schedule)).jobs, here = (Array.isArray(list) ? list : []) as Job[];
        const { jobs, passed } = remindersNow((Array.isArray(then.jobs) ? then.jobs : []) as Job[], here, now), not = (a: Job[], b: Job[]) => a.filter((x) => !b.some((y) => y.id === x.id)).map(said);
        write(schedule, { ...then, jobs });
        ready.say.push(...named("Not set again, because the time has passed or the mail no longer waits", passed), ...(list ? named("Set again, because the backup has them", not(jobs, here)) : []),
          ...named("Set after that backup, so gone now", not(here, jobs)));
      }
      if (held.includes(goals)) {
        // A goal that has been finished or stopped since would begin again by itself: it waits until he says "resume".
        const then = readJson(its(goals)), stamp = new Date(now).toISOString();
        if (Array.isArray(then.goals)) write(goals, { ...then, goals: (then.goals as Array<{ status?: string; paused?: unknown }>).map((g) => (g.status === "active" && !g.paused ? { ...g, paused: { at: stamp } } : g)) });
        ready.say.push("Background goals wait until you say which to resume.");
      }
      if (held.includes(threads)) write(threads, { ...readJson(at(threads)), ...readJson(its(threads)) });
      ready.put = held.filter((rel) => !ONLY_WHERE_MISSING.includes(rel) || !fs.existsSync(at(rel)));
      ready.gone = BACKED_UP.filter((rel) => !held.includes(rel)); // a list he began after the backup was made; the copy made just now has it
      writeFileAtomic(path.join(stage, READY), JSON.stringify(ready), 0o600);
    } catch (e) { return drop(plainly(e)); }
  }
  const put = new Set(ready.put), all = [...put, ...(ready.gone ?? [])];
  const move = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); renameRetry(from, to); };
  try {
    for (const rel of REWRITTEN) if (fs.existsSync(anew(rel))) move(anew(rel), its(rel));
    for (const rel of all) {
      const waits = fs.existsSync(its(rel));
      if (put.has(rel) && !waits) continue; // done before this was cut off
      if (fs.existsSync(at(rel))) move(at(rel), was(rel));
      if (waits) move(its(rel), at(rel));
    }
    removeOwn(path.join(stage, READY)); // it is restored, whatever happens to what is left of this folder
  } catch (e) {
    let stuck: unknown;
    for (const rel of all.reverse()) {
      try {
        if (put.has(rel) && !fs.existsSync(its(rel))) move(at(rel), its(rel));
        if (fs.existsSync(was(rel))) move(was(rel), at(rel));
      } catch (x) { stuck = x; }
    }
    if (stuck) throw new Error(`a part of your data is from the backup and a part is not, since ${plainly(stuck)} Start IMPEX again before you go on.`);
    return drop(`${plainly(e)} Ask for it again when that is settled.`);
  }
  try { for (const rel of all) fs.rmSync(`${at(rel)}.bak`, { force: true }); clear(stage); } catch { /* only older copies; the next start takes the folder away */ }
  return [
    `Your data is back as it was on ${localWhen(Date.parse(ready.at), localZone())}.`,
    ready.safety && ready.safety !== "none" ? `How it was before is kept as backup ${ready.safety}: restore that one to take this back.` : "",
    ...(ready.say ?? []),
  ].filter(Boolean).join(" ");
}

/** The daily one, when today has none yet; "no room" when the disk is too full for it. */
export async function dailyBackup(o: BackupPlace & { app?: string; busy?: () => boolean }): Promise<Backup | "no room" | undefined> {
  const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: localZone() });
  const now = (o.now ?? Date.now)(), last = listBackups(o).find((b) => b.kind === "daily");
  if (last && day(Date.parse(last.at)) === day(now) || !covered(o.dataDir).length) return undefined;
  if (o.busy?.() && last && now - Date.parse(last.at) < 2 * DAY) return undefined; // the next look is in an hour; one that always works is not without a backup for ever, so the first one does not wait
  try { return await createBackup({ ...o, kind: "daily" }); } catch (e) { if (e instanceof NoRoom) return "no room"; throw e; }
}

/**
 * Takes something out of every archive that has it (his safeword, once he has set one: ADR-0404), since a restore would bring it back.
 * `clean` gives back the text without it. What cannot be written anew now (a full disk, a file in use, a disk that is not there) is `left`
 * as it is for the next time. Only one that is damaged is `removed`: it may have it, and it can never be put back.
 */
export function cleanBackups(o: BackupPlace & { clean: (text: string) => string; since?: number }): Promise<{ cleaned: number; removed: number; left: number }> {
  const run = last.then(() => cleanAll(o));
  last = run.catch(() => {});
  return run;
}
async function cleanAll(o: BackupPlace & { clean: (text: string) => string; since?: number }): Promise<{ cleaned: number; removed: number; left: number }> {
  const done = { cleaned: 0, removed: 0, left: 0 }, list = listOf(o), named = list.read().backups.length;
  if (named && !fs.existsSync(folderOf(o))) return { ...done, left: named };
  for (const b of listBackups(o)) {
    const file = backupFile(o, b), part = `${file}.part`;
    try {
      if (o.since !== undefined && fs.statSync(file).mtimeMs <= o.since) continue;
      const anew = await cleanOne(o, b, file, part);
      if (!anew) continue;
      withFileLock(listFile(o), () => {
        const all = list.read().backups;
        // The list first: cut off between the two, the archive is still the old one, which `was` names, and the next cleaning takes it up again.
        list.write({ backups: all.map((x) => (x.id === b.id ? { ...x, ...anew } : x)) });
        try { renameRetry(part, file); } catch (e) { list.write({ backups: all }); throw e; }
      });
      done.cleaned++;
    } catch (e) {
      try {
        fs.rmSync(part, { force: true });
        if (!(e instanceof BadArchive || /^Z_/.test((e as NodeJS.ErrnoException).code ?? ""))) throw e;
        fs.rmSync(file, { force: true });
        withFileLock(listFile(o), () => list.write({ backups: list.read().backups.filter((x) => x.id !== b.id) }));
        done.removed++;
      } catch { done.left++; }
    }
  }
  return done;
}
/** One archive without it, written to `part`; undefined when it is not in there. One of its files at a time is in memory, and none is unpacked onto the disk. */
async function cleanOne(o: BackupPlace & { clean: (text: string) => string }, b: Backup, file: string, part: string): Promise<Pick<Backup, "bytes" | "sha256" | "was"> | undefined> {
  const without = (bytes: Buffer): Buffer | undefined => {
    if (bytes.subarray(0, 8000).includes(0)) return undefined; // a picture
    const text = bytes.toString("utf8"), clean = o.clean(text);
    return clean === text ? undefined : Buffer.from(clean);
  };
  const whole = (each: (entry: string, bytes: Buffer) => void) => (entry: string) => { const got: Uint8Array[] = []; return (x: Uint8Array | null) => { if (x) got.push(x); else each(entry, Buffer.concat(got)); }; };
  // First it is only read: one that does not have it stays as it is, however full the disk is.
  const found = new Set<string>(), m = await readArchive(file, whole((entry, bytes) => { if (without(bytes)) found.add(entry); }));
  for (const f of m.files) if (f.path === "vault.json") found.delete(f.entry); // sealed
  if (!found.size) return undefined;
  const was = await fingerprint(file);
  if (!ours(b, was)) throw new BadArchive(DAMAGED); // not the one IMPEX made: it must not get a fingerprint here
  if (fs.statSync(file).size + 20 * MB > (o.free ?? freeOn)(folderOf(o))) throw new NoRoom("There is no room to write a backup anew.");
  const at = Date.parse(m.made), of = new Map(m.files.map((f) => [f.entry, f])), ready: Buffer[] = [], outer = createHash("sha256");
  let bytes = 0;
  const tar = tarReader(whole((entry, old) => {
    const f = of.get(entry);
    if (!f) return; // the old list
    const its = (found.has(entry) && without(old)) || old;
    Object.assign(f, { bytes: its.length, sha256: sha(its) });
    ready.push(tarHeader(entry, its.length, at), its, tarPadding(its.length));
  }));
  fs.rmSync(part, { force: true });
  await pipeline(fs.createReadStream(file), createGunzip(), async function* (unpacked: AsyncIterable<Buffer>) {
    for await (const piece of unpacked) { tar.push(piece); yield* ready.splice(0); }
    tar.end();
    const list = Buffer.from(JSON.stringify(m, null, 1));
    yield tarHeader(LIST, list.length, at); yield list; yield tarPadding(list.length); yield TAR_END;
  }, createGzip(), async function* (packed: AsyncIterable<Buffer>) { for await (const x of packed) { outer.update(x); bytes += x.length; yield x; } }, fs.createWriteStream(part, { flags: "wx", mode: 0o600 }));
  return { bytes, sha256: outer.digest("hex"), was };
}
