// The data folder inside OneDrive, Dropbox, iCloud or Google Drive (S-06). IMPEX writes its state many times a minute;
// a sync client holds those files (bug B-27: refused renames lost saves), can turn them into online-only placeholders,
// makes "conflicted copies", and uploads memory, keys and task history to a cloud account. The fix moves the folder to
// the computer's local app-data folder and points IMPEX_DATA_DIR in .env at it.
//
// It is done in two steps so nothing written meanwhile is lost: while IMPEX runs, everything is copied to the new
// place (which can take minutes); then IMPEX restarts and, before anything opens the data, copies what changed since,
// checks both folders hold the same files, and only then switches .env over. The old folder is left where it was, as
// the backup, with a note saying where the data went. Only the owner's click or command starts it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOADED_FROM_FILES, backupEnvFile, readEnvText, withSetting, writeEnvText } from "../config/env-file.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { stillRunning } from "../shared/running.ts";

export type SyncService = "OneDrive" | "Dropbox" | "iCloud" | "Google Drive";

/** Which computer this is about (tests describe a Windows or Mac one from Linux). */
export interface Where {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: string;
}

export const MOVE_REQUEST = "move-request.json";
export const MOVE_RECORD = "data-move.json";
export const TARGET_MARK = ".impex-move-target";
export const MOVED_NOTE = "MOVED.txt";

const at = (w: Where = {}) => {
  const platform = w.platform ?? process.platform;
  return { platform, p: platform === "win32" ? path.win32 : path.posix, env: w.env ?? process.env, home: w.home ?? os.homedir(), fold: platform === "win32" || platform === "darwin" };
};

function inside(w: Where, dir: string, target: string): boolean {
  const { p, fold } = at(w);
  const rel = p.relative(fold ? dir.toLowerCase() : dir, fold ? target.toLowerCase() : target);
  return rel === "" || (!rel.startsWith("..") && !p.isAbsolute(rel));
}

const SEGMENTS: Array<[RegExp, SyncService]> = [
  [/^onedrive(?:[\s-].*)?$/i, "OneDrive"], // "OneDrive", "OneDrive - Contoso", macOS "OneDrive-Personal"
  [/^dropbox(?:[\s(-].*)?$/i, "Dropbox"], // "Dropbox", "Dropbox (Personal)"
  [/^(?:icloud ?drive|mobile documents)$/i, "iCloud"], // Windows "iCloudDrive", macOS "~/Library/Mobile Documents"
  [/^(?:google ?drive(?:[\s-].*)?|my drive)$/i, "Google Drive"], // macOS "GoogleDrive-<account>", Windows "G:\My Drive"
];

/** The sync service whose folder holds `dir`, if any. */
export function syncServiceOf(dir: string, w: Where = {}): SyncService | undefined {
  const { p, env } = at(w);
  const full = p.resolve(dir);
  for (const name of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
    const root = env[name]?.trim();
    if (root && p.isAbsolute(root) && inside(w, p.resolve(root), full)) return "OneDrive";
  }
  for (const seg of full.split(/[\\/]+/)) {
    const hit = SEGMENTS.find(([re]) => re.test(seg));
    if (hit) return hit[1];
  }
  return undefined;
}

/** Where IMPEX keeps its data when it is moved off a synced folder: the computer's own app-data folder, never synced. */
export function localDataDir(w: Where = {}): string {
  const { platform, p, env, home } = at(w);
  if (platform === "win32") return p.join(env.LOCALAPPDATA?.trim() || p.join(home, "AppData", "Local"), "IMPEX", "data");
  if (platform === "darwin") return p.join(home, "Library", "Application Support", "IMPEX", "data");
  return p.join(env.XDG_DATA_HOME?.trim() || p.join(home, ".local", "share"), "impex", "data");
}

export interface MovePlan {
  from: string;
  to: string;
  service: SyncService;
}

const exists = (f: string) => fs.existsSync(f);
const readJson = <T>(f: string): T | undefined => {
  try { return JSON.parse(fs.readFileSync(f, "utf8")) as T; } catch { return undefined; }
};

/**
 * Whether the data folder can be moved, and where to. `fromRealEnv`: IMPEX_DATA_DIR is set outside .env (the shell,
 * a service file), where a change to .env would not take effect.
 */
export function planDataMove(dataDir: string, o: Where & { fromRealEnv?: boolean } = {}): MovePlan | { refused: string } {
  const { p } = at(o);
  const from = p.resolve(dataDir);
  const service = syncServiceOf(from, o);
  if (!service) return { refused: "The data folder is not inside a synced folder." };
  if (o.fromRealEnv) return { refused: "IMPEX_DATA_DIR is set outside .env (in the shell or a service), so IMPEX cannot change it. Change it there." };
  const to = localDataDir(o);
  if (syncServiceOf(to, o)) return { refused: `This computer's app-data folder (${to}) is itself synced by ${syncServiceOf(to, o)}, so moving there would not help.` };
  if (inside(o, from, to) || inside(o, to, from)) return { refused: "The new place and the data folder overlap." };
  if (exists(to) && fs.readdirSync(to).length > 0 && !exists(path.join(to, TARGET_MARK))) {
    return { refused: `${to} already holds files that IMPEX did not put there, so nothing was copied. Empty or rename it, then try again.` };
  }
  return { from, to, service };
}

/** A move asked for and not finished, kept in the old data folder. */
export interface MoveRequest extends MovePlan {
  state: "copying" | "copied" | "failed";
  startedAt: string;
  copiedAt?: string;
  files?: number;
  bytes?: number;
  failed?: string;
}

/** A finished move, kept in the new data folder. */
export interface MoveRecord extends MovePlan {
  movedAt: string;
  files: number;
  bytes: number;
}

export function readMoveRequest(dataDir: string): MoveRequest | undefined {
  return readJson<MoveRequest>(path.join(dataDir, MOVE_REQUEST));
}

export function readMoveRecord(dataDir: string): MoveRecord | undefined {
  return readJson<MoveRecord>(path.join(dataDir, MOVE_RECORD));
}

function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  renameRetry(tmp, file);
}

/** Files that belong to one running copy or one save, not to IMPEX's state. */
const skip = (rel: string): boolean => {
  const name = path.basename(rel);
  return (rel === name && [MOVE_REQUEST, TARGET_MARK, "impex.lock"].includes(name)) || /\.tmp(?:-\d+)?$/.test(name);
};

export interface Tree { files: Map<string, number>; bytes: number }

/** Every file under `dir` with its size; a link refuses (it might lead anywhere, and copying it would change what it is). */
export async function tree(dir: string): Promise<Tree> {
  const files = new Map<string, number>();
  let bytes = 0;
  const walk = async (rel: string): Promise<void> => {
    for (const e of await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name;
      if (skip(r)) continue;
      if (e.isSymbolicLink()) throw new Error(`The data folder holds a link (${r}), so it is not moved by itself.`);
      if (e.isDirectory()) await walk(r);
      else if (e.isFile()) {
        const size = (await fs.promises.stat(path.join(dir, r))).size;
        files.set(r, size);
        bytes += size;
      }
    }
  };
  await walk("");
  return { files, bytes };
}

/**
 * Make `to` hold what `from` holds: copy new and changed files (and every file changed since `changedSince`), keep
 * their modification times, and remove what `from` no longer has. Removes only inside a folder marked as IMPEX's own
 * target. Yields between files so a running IMPEX keeps answering.
 */
export async function mirror(from: string, to: string, changedSince = 0): Promise<{ copied: number; removed: number }> {
  if (!exists(path.join(to, TARGET_MARK))) throw new Error(`${to} is not a folder IMPEX is moving its data to.`);
  let copied = 0;
  let removed = 0;
  const walk = async (rel: string): Promise<void> => {
    const src = path.join(from, rel);
    const dst = path.join(to, rel);
    await fs.promises.mkdir(dst, { recursive: true });
    const there = new Set(await fs.promises.readdir(dst));
    for (const e of await fs.promises.readdir(src, { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name;
      there.delete(e.name);
      if (skip(r)) continue;
      if (e.isSymbolicLink()) throw new Error(`The data folder holds a link (${r}), so it is not moved by itself.`);
      if (e.isDirectory()) { await walk(r); continue; }
      if (!e.isFile()) continue;
      const a = await fs.promises.stat(path.join(from, r));
      const b = await fs.promises.stat(path.join(to, r)).catch(() => undefined);
      if (b && b.isFile() && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 1 && a.mtimeMs < changedSince - 2_000) continue;
      if (b && !b.isFile()) await fs.promises.rm(path.join(to, r), { recursive: true, force: true });
      await fs.promises.copyFile(path.join(from, r), path.join(to, r));
      await fs.promises.utimes(path.join(to, r), a.atime, a.mtime);
      copied += 1;
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (const name of there) {
      const r = rel ? path.join(rel, name) : name;
      if (rel === "" && (name === TARGET_MARK || name === MOVE_RECORD)) continue;
      await fs.promises.rm(path.join(to, r), { recursive: true, force: true });
      removed += 1;
    }
  };
  await walk("");
  return { copied, removed };
}

async function sameFiles(from: string, to: string): Promise<Tree> {
  const a = await tree(from);
  const b = await tree(to);
  for (const [rel, size] of a.files) {
    if (b.files.get(rel) !== size) throw new Error(`The copy of ${rel} does not match the original.`);
  }
  for (const rel of b.files.keys()) if (rel !== MOVE_RECORD && !a.files.has(rel)) throw new Error(`The new folder has ${rel}, which the old one does not.`);
  return a;
}

function freeBytes(dir: string): number | undefined {
  let d = dir;
  while (!exists(d) && path.dirname(d) !== d) d = path.dirname(d);
  try {
    const s = fs.statfsSync(d);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return undefined;
  }
}

/** Is the IMPEX that holds this folder's lock still running (another process than this one)? */
export function heldByRunningImpex(dataDir: string): boolean {
  const lock = readJson<{ pid?: unknown; startedAt?: unknown }>(path.join(dataDir, "impex.lock"));
  const pid = Number(lock?.pid);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  return stillRunning(pid, typeof lock?.startedAt === "string" ? Date.parse(lock.startedAt) : undefined);
}

/**
 * Step 1, while IMPEX may be running: copy everything to the new place. The request file in the old folder says how
 * far it got; a copy that was cut off is reported, never half used.
 */
export async function prepareDataMove(plan: MovePlan, now: () => Date = () => new Date()): Promise<MoveRequest> {
  const requestFile = path.join(plan.from, MOVE_REQUEST);
  const request: MoveRequest = { ...plan, state: "copying", startedAt: now().toISOString() };
  writeJson(requestFile, request);
  try {
    const { bytes } = await tree(plan.from);
    const free = freeBytes(plan.to);
    if (free !== undefined && free < bytes * 1.1 + 50_000_000) throw new Error(`There is not enough free space for the copy (${Math.ceil(bytes / 1e6)} MB needed, ${Math.floor(free / 1e6)} MB free).`);
    fs.mkdirSync(plan.to, { recursive: true });
    fs.writeFileSync(path.join(plan.to, TARGET_MARK), JSON.stringify({ from: plan.from, startedAt: request.startedAt }), "utf8");
    await mirror(plan.from, plan.to);
    const copied = await sameFiles(plan.from, plan.to);
    const done: MoveRequest = { ...request, state: "copied", copiedAt: now().toISOString(), files: copied.files.size, bytes: copied.bytes };
    writeJson(requestFile, done);
    return done;
  } catch (e) {
    const failed: MoveRequest = { ...request, state: "failed", failed: (e as Error).message };
    writeJson(requestFile, failed);
    return failed;
  }
}

export type FinishResult = { moved: MoveRecord; envBackup?: string } | { failed: string } | { waiting: string };

/**
 * Step 2, when IMPEX starts and before anything opens its data: copy what changed since step 1, check that both
 * folders hold the same files, then write IMPEX_DATA_DIR to .env (a backup of .env first). Does nothing when no copied
 * move is waiting. A failure is written into the request and leaves everything as it was.
 */
export async function finishDataMove(o: { dataDir: string; envFile: string; now?: () => Date }): Promise<FinishResult | undefined> {
  const now = o.now ?? (() => new Date());
  const from = path.resolve(o.dataDir);
  const requestFile = path.join(from, MOVE_REQUEST);
  const request = readMoveRequest(from);
  if (!request || request.state === "failed") return undefined;
  if (heldByRunningImpex(from)) return { waiting: "IMPEX is still running from the old folder." };
  const fail = (why: string): FinishResult => {
    writeJson(requestFile, { ...request, state: "failed", failed: why });
    return { failed: why };
  };
  if (request.state !== "copied") return fail("The copy was cut off before it finished. Nothing was switched; start the move again.");
  if (path.resolve(request.from) !== from) return fail("The request names another folder than the one IMPEX uses now.");
  try {
    await mirror(from, request.to, Date.parse(request.startedAt) || 0);
    const copied = await sameFiles(from, request.to);
    const record: MoveRecord = { from, to: request.to, service: request.service, movedAt: now().toISOString(), files: copied.files.size, bytes: copied.bytes };
    writeJson(path.join(request.to, MOVE_RECORD), record);
    const env = readEnvText(o.envFile);
    const envBackup = env ? backupEnvFile(o.envFile, now()) : undefined;
    writeEnvText(o.envFile, withSetting(env?.text ?? "", "IMPEX_DATA_DIR", request.to), env?.encoding ?? "utf8");
    // From here on IMPEX uses the new folder: tidying the old one may fail without undoing anything.
    try { fs.rmSync(path.join(request.to, TARGET_MARK), { force: true }); } catch { /* harmless */ }
    try { fs.rmSync(requestFile, { force: true }); } catch { /* the record in the new folder wins */ }
    try {
      fs.writeFileSync(path.join(from, MOVED_NOTE), `IMPEX keeps its data in ${request.to} since ${record.movedAt} (moved off ${request.service}).\r\nThis folder is the old copy, kept as a backup. IMPEX no longer reads or writes it. Delete it once IMPEX has worked well for a while.\r\n`, "utf8");
    } catch { /* only a note */ }
    return { moved: record, ...(envBackup ? { envBackup } : {}) };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/**
 * For the start of `npm run app`, after .env is loaded and before anything opens the data folder: finish a move asked
 * for in the window, and point this process at the new folder. Never throws; says in one line what happened.
 */
export async function finishPendingDataMove(o: { envFile?: string; env?: Record<string, string | undefined>; log?: (line: string) => void } = {}): Promise<void> {
  const env = o.env ?? process.env;
  const log = o.log ?? ((line: string) => console.log(line));
  try {
    const r = await finishDataMove({ dataDir: path.resolve(env.IMPEX_DATA_DIR?.trim() || "data"), envFile: o.envFile ?? ".env" });
    if (!r) return;
    if ("moved" in r) {
      env.IMPEX_DATA_DIR = r.moved.to;
      if (env === process.env) LOADED_FROM_FILES.add("IMPEX_DATA_DIR"); // read from .env again after a restart
      log(`IMPEX moved its data folder off ${r.moved.service} to ${r.moved.to} (${r.moved.files} files). The old folder stays as a backup.`);
    } else if ("failed" in r) log(`Moving the data folder did not finish: ${r.failed} IMPEX keeps using the old folder.`);
  } catch (e) {
    log(`Moving the data folder did not finish: ${(e as Error).message}`);
  }
}
