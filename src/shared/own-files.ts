// What IMPEX keeps for itself on disk stays what IMPEX wrote, while a program it started may still be running (ADR-0408).
// Its plans, rules, grants, waiting messages, conversations and safety code are read back as its own; a program runs as
// the same user and could write the same files. So from the start of a program until some time after its end this module
// knows, for each of these files, what IMPEX itself last put there:
// - IMPEX's own saves say so here (`wroteOwn`: writeFileAtomic, renameRetry and the few places that write directly);
// - a file that differs was changed from outside: it is put back, and the changed version is kept in the `aside` folder;
// - a store that reads one of them gets IMPEX's version (`ownBytes`), never the other.
// A file he also edits by hand (.env) is put back only while a command runs, or when the program was started after outside
// text had been read; otherwise the change is only named. Nothing is held while no program ran: another IMPEX of his, or he
// himself, may change the files then. Not seen: a change made after the last look, or while no IMPEX runs.
import fs from "node:fs";
import path from "node:path";

export interface OwnFile {
  file: string;
  /** How it is named to him: data/schedule.json. */
  name: string;
  /** He edits it by hand too. */
  his?: boolean;
  /** An outside version that is taken as it is (the emergency stop, switched on). */
  accept?: (now: Buffer, was: Buffer | undefined) => boolean;
}

/** A folder whose files are all IMPEX's own: the newest are kept in memory, the older ones are only recognised as changed. */
export interface OwnFolder {
  dir: string;
  name: string;
  newest: number;
  maxBytes: number;
  /** A file that appears in it from outside: moved aside, or left (it does nothing there). */
  foreign: "aside" | "leave";
  /** Folders inside it count too. */
  deep?: boolean;
  /** Read every file again at a program's end, not only those whose size or times changed. */
  reread?: boolean;
}

/** One IMPEX: the files it keeps, by its data folder. */
export interface OwnPlace {
  id: string;
  files(): OwnFile[];
  folders?(): OwnFolder[];
  /** Where a changed version is kept for him. */
  aside: string;
}

/**
 * back: it stands there again as IMPEX left it. aside: an older conversation, moved aside. left: his file, left as it was
 * changed. gone: an older conversation that was removed. stuck: could not be put back yet, tried again at every look.
 */
export interface Change { name: string; how: "back" | "aside" | "left" | "gone" | "stuck" }

export interface HoldOptions {
  /** The program was started after outside text had been read: his own files are put back as well, and the look goes on longer. */
  strict?: boolean;
  /** A program that goes on in the background: told of a change that no command in front can have made. */
  background?: (changes: Change[]) => void;
  /** How long the look goes on after the end. */
  afterMs?: number;
}

export interface Hold {
  /** Looks now; every change seen while this program ran. */
  changes(): Change[];
  /** The program ended: a last thorough look. The place is watched for a while longer. */
  end(): Change[];
}

const AFTER_MS = 60_000;
const AFTER_OUTSIDE_MS = 10 * 60_000;
const FAST_MS = 500;
const SLOW_MS = 3000;
const FAST_FOR_MS = 10_000;
const KEEP_ASIDE = 200;

/** `bytes` undefined: there is no such file. null: too old to be kept in memory, known by its size and times only. */
interface Held extends OwnFile { bytes: Buffer | undefined | null; stamp: string; young: boolean; mode: number | undefined; link: boolean; reread: boolean; folder?: OwnFolder; place: Place; stuck: boolean }
interface Holding { seen: Change[]; strict: boolean; background: HoldOptions["background"] }
interface Place { o: OwnPlace; files: Map<string, Held>; folders: OwnFolder[]; holds: Set<Holding>; until: number; strictUntil: number; fastUntil: number }

const places = new Map<string, Place>();
const index = new Map<string, Held>();
const late = new Map<string, (changes: Change[]) => void>();
let timer: NodeJS.Timeout | undefined;
let exitHooked = false;

const clock = () => performance.now(); // a test or the system may set the wall clock
const key = (file: string) => { const p = path.resolve(file); return process.platform === "win32" ? p.toLowerCase() : p; };
const isMissing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");

const NONE = "none", OTHER = "not a file", UNKNOWN = "unknown";
/** Size, times and place on the disk: a program can set a file's own time back, not the time of its last change. */
function stat(h: Pick<Held, "file" | "link">): { stamp: string; mode?: number } {
  try {
    const s = h.link ? fs.statSync(h.file) : fs.lstatSync(h.file);
    return s.isFile() ? { stamp: `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}`, mode: s.mode & 0o777 } : { stamp: OTHER };
  } catch (e) {
    return { stamp: isMissing(e) ? NONE : UNKNOWN };
  }
}
/**
 * A disk's clock goes in steps (16 ms under Windows, 2 s on some disks): a file changed this moment may be changed once more, to the
 * same length, without a sign of it. Until it is older than that, its bytes are compared and not only its size and times.
 */
const STEP_MS = 2500;
const mark = (h: Held, stamp: string): void => { h.stamp = stamp; h.young = Number(stamp.split(":")[2]) > Date.now() - STEP_MS; };
/** The same size and the same own time: only its rights or marks were touched. */
const onlyTouched = (a: string, b: string) => { const [s, m] = a.split(":"), [t, n] = b.split(":"); return s === t && m !== undefined && m === n; };

/** The file as it stands on the disk now, for the first time or because IMPEX has just been asked to look. */
function first(o: OwnFile, place: Place, extra: { folder?: OwnFolder; keep?: boolean; reread?: boolean } = {}): void {
  const k = key(o.file);
  let link = false;
  try { link = fs.lstatSync(o.file).isSymbolicLink(); } catch { /* not there */ }
  const h: Held = { ...o, bytes: undefined, stamp: NONE, young: false, mode: undefined, link, reread: extra.reread ?? true, place, stuck: false, ...(extra.folder ? { folder: extra.folder } : {}) };
  const s = stat(h);
  mark(h, s.stamp);
  h.mode = s.mode;
  if (s.stamp === OTHER || s.stamp === UNKNOWN) return; // nothing IMPEX could have written there: left alone
  if (extra.keep === false) h.bytes = null;
  else if (s.stamp !== NONE) {
    try { h.bytes = fs.readFileSync(o.file); } catch { return; }
  }
  place.files.set(k, h);
  index.set(k, h);
}

function drop(h: Held): void {
  const k = key(h.file);
  h.place.files.delete(k);
  if (index.get(k) === h) index.delete(k);
}

/** Every file of the folder, newest first. */
function filesIn(f: OwnFolder, dir = f.dir, prefix = f.name): { file: string; name: string; size: number; mtimeMs: number }[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => {
    const file = path.join(dir, e.name), name = `${prefix}/${e.name}`;
    if (e.isDirectory()) return f.deep ? filesIn(f, file, name) : [];
    if (/\.(?:tmp|own)$/.test(e.name)) return []; // half-written files of a save
    try { const s = fs.lstatSync(file); return [{ file, name, size: s.size, mtimeMs: s.mtimeMs }]; } catch { return []; }
  }).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function take(p: Place): void {
  for (const f of p.o.files()) if (!p.files.has(key(f.file))) first(f, p);
  for (const f of p.o.folders?.() ?? []) {
    if (p.folders.some((x) => key(x.dir) === key(f.dir))) continue; // what appeared in it since is found by the look
    p.folders.push(f);
    let bytes = 0;
    filesIn(f).forEach((x, i) => {
      if (p.files.has(key(x.file))) return;
      const keep = i < f.newest && (bytes += x.size) <= f.maxBytes;
      first({ file: x.file, name: x.name }, p, { folder: f, keep, reread: f.reread === true });
    });
  }
}

const asideName = (name: string) => name.replace(/^data\//, "").replace(/[\\/]+/g, "__");
function asideFile(p: Place, name: string): string {
  fs.mkdirSync(p.o.aside, { recursive: true, mode: 0o700 });
  const old = fs.readdirSync(p.o.aside).map((n) => path.join(p.o.aside, n));
  if (old.length >= KEEP_ASIDE) {
    const age = (f: string) => { try { return fs.lstatSync(f).mtimeMs; } catch { return 0; } };
    for (const f of old.sort((a, b) => age(a) - age(b)).slice(0, old.length - KEEP_ASIDE + 1)) fs.rmSync(f, { recursive: true, force: true });
  }
  const to = path.join(p.o.aside, asideName(name));
  fs.rmSync(to, { recursive: true, force: true });
  return to;
}
/** Out of the way as it is, whatever it is; nothing is destroyed. */
function moveAside(p: Place, file: string, name: string): boolean {
  try { fs.renameSync(file, asideFile(p, name)); return true; } catch { /* another disk, or held open */ }
  try { const bytes = fs.readFileSync(file); fs.writeFileSync(asideFile(p, name), bytes, { mode: 0o600 }); fs.rmSync(file, { force: true }); return true; } catch { return false; }
}

function putBack(h: Held, now: Buffer | typeof OTHER | undefined): boolean {
  try {
    if (now === OTHER || (now !== undefined && h.bytes === undefined)) { if (!moveAside(h.place, h.file, h.name)) return false; }
    else if (now !== undefined) try { fs.writeFileSync(asideFile(h.place, h.name), now, { mode: 0o600 }); } catch { /* the copy for him is lost, the file is what counts */ }
    if (h.bytes) {
      fs.mkdirSync(path.dirname(h.file), { recursive: true });
      const tmp = `${h.file}.${process.pid}.own`;
      fs.writeFileSync(tmp, h.bytes, { mode: h.mode ?? 0o600 });
      try { if (h.mode !== undefined) fs.chmodSync(tmp, h.mode); } catch { /* Windows */ }
      try { fs.renameSync(tmp, h.file); } catch { fs.rmSync(tmp, { force: true }); fs.writeFileSync(h.file, h.bytes); } // held open there: written in place
    }
    h.link = false;
    mark(h, stat(h).stamp);
    return true;
  } catch {
    return false;
  }
}

/** Compares one file with what IMPEX last put there. */
function settle(h: Held, strict: boolean, full = false): Change["how"] | undefined {
  const { stamp, mode } = stat(h);
  if (stamp === UNKNOWN || (stamp === h.stamp && !(h.bytes && (h.young || (full && h.reread))))) return undefined;
  if (h.bytes === null) {
    if (stamp === h.stamp || onlyTouched(stamp, h.stamp)) { h.stamp = stamp; return undefined; }
    drop(h);
    return stamp === NONE ? "gone" : moveAside(h.place, h.file, h.name) ? "aside" : "stuck";
  }
  let now: Buffer | typeof OTHER | undefined;
  try { now = stamp === NONE ? undefined : stamp === OTHER ? OTHER : fs.readFileSync(h.file); } catch (e) {
    if (!isMissing(e)) return undefined; // held open this moment: the next look sees it
  }
  if (now === undefined ? h.bytes === undefined : now !== OTHER && h.bytes?.equals(now)) {
    mark(h, stamp);
    if (mode !== undefined) h.mode = mode;
    h.stuck = false;
    return undefined;
  }
  const accepted = Buffer.isBuffer(now) && h.accept?.(now, h.bytes) === true;
  if (now !== OTHER && (accepted || (h.his && !strict))) {
    h.bytes = now;
    mark(h, stamp);
    if (mode !== undefined) h.mode = mode;
    return accepted ? undefined : "left";
  }
  if (putBack(h, now)) { h.stuck = false; return "back"; }
  if (h.stuck) return undefined; // said already
  h.stuck = true;
  return "stuck";
}

const isStrict = (p: Place) => clock() < p.strictUntil || [...p.holds].some((x) => x.strict || !x.background);

function check(p: Place, full: boolean): Change[] {
  const strict = isStrict(p);
  const out: Change[] = [];
  for (const h of [...p.files.values()]) {
    if (h.bytes === null && !full) continue;
    const how = settle(h, strict, full);
    if (how) out.push({ name: h.name, how });
  }
  for (const f of p.folders) {
    if (f.foreign !== "aside") continue;
    for (const x of filesIn(f)) if (!p.files.has(key(x.file))) out.push({ name: x.name, how: moveAside(p, x.file, x.name) ? "back" : "stuck" });
  }
  return out;
}

/** Whose doing it was: the commands in front, else the programs in the background, or something left over from one that ended. */
function tell(p: Place, changes: Change[]): void {
  if (!changes.length) return;
  const front = [...p.holds].filter((x) => !x.background);
  const to = front.length ? front : [...p.holds];
  for (const x of to) x.seen.push(...changes.filter((c) => !x.seen.some((s) => s.name === c.name && s.how === c.how)));
  if (front.length) return;
  for (const say of [...to.map((x) => x.background!), late.get(p.o.id)]) try { say?.(changes); } catch { /* whoever is told never stops the look */ }
}

function forget(p: Place): void {
  for (const h of [...p.files.values()]) drop(h);
  if (places.get(p.o.id) === p) places.delete(p.o.id);
}

function look(): void {
  timer = undefined;
  for (const p of [...places.values()]) {
    if (!p.holds.size && !fs.existsSync(p.o.id)) { forget(p); continue; } // taken away as a whole, after the program's end
    const over = !p.holds.size && clock() >= p.until;
    tell(p, check(p, over));
    if (over) forget(p);
  }
  arm();
}

function arm(): void {
  if (!places.size) return;
  const fast = [...places.values()].some((p) => clock() < p.fastUntil);
  if (timer) { if (!fast) return; clearTimeout(timer); }
  timer = setTimeout(look, fast ? FAST_MS : SLOW_MS);
  timer.unref?.();
}

/** From now on, until `end()` and a while longer, what IMPEX keeps for itself stays what IMPEX wrote. */
export function holdOwn(o: OwnPlace, opts: HoldOptions = {}): Hold {
  let p = places.get(o.id);
  if (p) { p.o = o; tell(p, check(p, false)); }
  else { p = { o, files: new Map(), folders: [], holds: new Set(), until: 0, strictUntil: 0, fastUntil: 0 }; places.set(o.id, p); }
  const place = p;
  take(place);
  const mine: Holding = { seen: [], strict: opts.strict === true, background: opts.background };
  place.holds.add(mine);
  place.fastUntil = clock() + FAST_FOR_MS;
  arm();
  if (!exitHooked) {
    exitHooked = true;
    process.once("exit", () => { for (const x of places.values()) if (fs.existsSync(x.o.id)) try { check(x, true); } catch { /* going down */ } });
  }
  return {
    changes() { if (place.holds.has(mine)) tell(place, check(place, false)); return [...mine.seen]; },
    end() {
      if (!place.holds.has(mine)) return [...mine.seen];
      tell(place, check(place, true));
      place.holds.delete(mine);
      const now = clock();
      const until = now + (opts.afterMs ?? (mine.strict ? AFTER_OUTSIDE_MS : AFTER_MS));
      place.until = Math.max(place.until, until);
      if (mine.strict) place.strictUntil = Math.max(place.strictUntil, until);
      place.fastUntil = now + FAST_FOR_MS;
      arm();
      return [...mine.seen];
    },
  };
}

/** Who is told about a change that no command in front has reported. */
export function onLateChange(id: string, fn: (changes: Change[]) => void): void { late.set(id, fn); }

/** This IMPEX is closed: nothing of it is looked after any longer. */
export function releaseOwn(id: string): void {
  const p = places.get(id);
  if (p) { tell(p, check(p, true)); forget(p); }
  late.delete(id);
}

const folderOf = (k: string): [Place, OwnFolder] | undefined => {
  for (const p of places.values()) for (const f of p.folders) {
    const dir = key(f.dir);
    if (path.dirname(k) === dir || (f.deep && k.startsWith(dir + path.sep))) return [p, f];
  }
  return undefined;
};

const owned = new Set<string>();
/** This process holds the lock of this data folder: it is the IMPEX that runs. */
export function takeData(dataDir: string): void { owned.add(key(dataDir)); }
export const ownsData = (dataDir: string): boolean => owned.has(key(dataDir));

/** Is this file looked after now? */
export function isHeld(file: string): boolean {
  if (!places.size) return false;
  const k = key(file);
  return index.has(k) || folderOf(k) !== undefined;
}

/** IMPEX itself has just written this file (or, without bytes, removed it): from now on that is how it stands. */
export function wroteOwn(file: string, bytes: string | Buffer | undefined): void {
  if (!places.size) return;
  const k = key(file);
  const h = index.get(k);
  if (h && bytes === undefined && h.folder) { drop(h); return; }
  const now = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  if (h) { h.bytes = now; h.stamp = ""; h.link = false; return; }
  const at = now && folderOf(k);
  if (!at) return;
  const [place, folder] = at;
  const made: Held = { file: path.resolve(file), name: `${folder.name}/${path.relative(folder.dir, file).split(path.sep).join("/")}`, bytes: now, stamp: "", young: true, mode: undefined, link: false, reread: folder.reread === true, folder, place, stuck: false };
  place.files.set(k, made);
  index.set(k, made);
}

/** What IMPEX itself last put into this file, when it is looked after now; a changed one is put back first. */
export function ownBytes(file: string): { bytes: Buffer | undefined } | undefined {
  if (!places.size) return undefined;
  const h = index.get(key(file));
  if (!h || h.bytes === null) return undefined;
  const how = settle(h, isStrict(h.place));
  if (how) tell(h.place, [{ name: h.name, how }]);
  return { bytes: h.bytes };
}

/** Reads one of IMPEX's own files: what IMPEX itself last put there while it is looked after, the file on the disk otherwise. */
export function readOwn(file: string): Buffer {
  const own = ownBytes(file);
  if (!own) return fs.readFileSync(file);
  if (!own.bytes) throw Object.assign(new Error(`ENOENT: no such file, open '${file}'`), { code: "ENOENT" });
  return own.bytes;
}

/** Adds to the end of one of IMPEX's own files. */
export function appendOwn(file: string, text: string): void {
  const own = ownBytes(file);
  fs.appendFileSync(file, text, "utf8");
  if (own) wroteOwn(file, Buffer.concat([own.bytes ?? Buffer.alloc(0), Buffer.from(text, "utf8")]));
}

/** Removes one of IMPEX's own files. */
export function removeOwn(file: string): void {
  fs.rmSync(file, { force: true });
  wroteOwn(file, undefined);
}

/**
 * IMPEX itself changes files under `dir` in its own way (copies, git): what stands there afterwards is its own. What a program
 * had changed before is put back first.
 */
export function ownWork<T>(dir: string, work: () => T): T {
  const at = key(dir) + path.sep;
  const touches = (file: string) => (key(file) + path.sep).startsWith(at);
  const mine = [...places.values()].filter((p) => p.folders.some((f) => touches(f.dir) || at.startsWith(key(f.dir) + path.sep)) || [...p.files.values()].some((h) => touches(h.file)));
  for (const p of mine) tell(p, check(p, true));
  try { return work(); } finally {
    for (const p of mine) {
      const again = p.folders.filter((f) => touches(f.dir) || at.startsWith(key(f.dir) + path.sep));
      p.folders = p.folders.filter((f) => !again.includes(f));
      for (const h of [...p.files.values()]) if (touches(h.file) || (h.folder && again.some((f) => key(f.dir) === key(h.folder!.dir)))) drop(h);
      take(p);
    }
  }
}
