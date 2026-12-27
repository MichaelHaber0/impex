// One way to keep IMPEX's state on disk (S-09, the way goals already kept theirs: ADR-0104). A JSON file is
// - read with a check of its shape (`parse`), and a missing file is the store's empty value;
// - written whole to a temporary file of this process, flushed to the disk, then renamed over the real one, so a kill
//   or a power cut leaves the old file or the new one, never half of one;
// - backed up: the file a save replaces is kept as <file>.bak (only when it is whole), so one good copy is always left;
// - repaired: a damaged file (cut off, emptied, not this store's JSON) is copied aside as <file>.corrupt-<time> for
//   inspection and the last good copy is put back in its place. With no good copy it is moved aside and the store
//   starts empty, as before. A file that could not be read this time (Windows: a sync client or a scan holding it) is
//   never moved: `read` throws JsonFileUnreadable and the store decides, so a save never erases a file it never read.
// The text written is JSON.stringify(value, null, indent): every store keeps its file format byte for byte.
import fs from "node:fs";
import path from "node:path";
import { renameRetry, whileLocked } from "./fs-retry.ts";
import { isHeld, ownBytes, wroteOwn } from "./own-files.ts";

export interface JsonFileOptions<T> {
  /**
   * What the file must hold. Returns the value to use (dropping entries it cannot use, as each store always has) and
   * throws when the content is not this file's at all, which counts as damage. A zod schema's `parse` fits.
   */
  parse(data: unknown): T;
  /** The value of a missing file, and of a damaged one when no good copy is left. */
  empty(): T;
  /** JSON.stringify's spacing, as the file has always been written. */
  indent?: number;
  /** Permissions of a new file, e.g. 0o600 for Michael's rules. */
  mode?: number;
  /** Keep the replaced file as <file>.bak and restore from it (default true). Off for large one-per-item files. */
  backup?: boolean;
  /** What the file holds, for the message about a damaged file ("reminders", "notes"). */
  holds?: string;
  /** Told when a damaged file was found, and what was done about it. Default: one line on stderr. */
  warn?: (detail: string) => void;
  now?: () => number;
}

/** The file is there but could not be read this time; nothing was moved or changed. */
export class JsonFileUnreadable extends Error {
  readonly file: string;
  constructor(file: string, cause: unknown) {
    super(`${path.basename(file)} could not be read (${cause instanceof Error ? cause.message : String(cause)})`, { cause });
    this.name = "JsonFileUnreadable";
    this.file = file;
  }
}

export interface JsonFile<T> {
  readonly file: string;
  /** The file's value: `empty()` when there is none, the last good copy when it was damaged. */
  read(): T;
  /** Replace the file with this value: flushed, renamed into place, the replaced file kept as the backup. */
  write(value: T): void;
}

/** For `parse`: the data is a JSON object (not null, an array or a bare value), else the file counts as damaged. */
export function objectOf(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a JSON object");
  return data as Record<string, unknown>;
}

/**
 * For `parse`: the list this file is about. A file without one (`{}`, `{"jobs":"oops"}`) is damage like half a file: read as an empty
 * list it said nothing, and the next save put the damaged one over the last good copy (GitHub 247).
 */
export function listIn<T>(data: unknown, name: string): T[] {
  const list = objectOf(data)[name];
  if (!Array.isArray(list)) throw new Error(`it has no list of ${name}`);
  return list as T[];
}

const errorCode = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;
const stampOf = (st: fs.Stats) => `${st.mtimeMs}:${st.size}`;

function copyOwn(from: string, to: string): void {
  whileLocked(() => fs.copyFileSync(from, to));
  if (isHeld(to)) wroteOwn(to, fs.readFileSync(to));
}

/**
 * Write `text` to `file` so that a crash leaves the old file or the new one: a temporary file of this process (two
 * processes never write into each other's), flushed, then renamed over the real one (patient with Windows locks).
 */
export function writeFileAtomic(file: string, text: string, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.rmSync(tmp, { force: true }); // a leftover of a crashed process with this pid keeps its own permissions
    const fd = fs.openSync(tmp, "w", mode ?? 0o666);
    try {
      fs.writeFileSync(fd, text, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameRetry(tmp, file, { text });
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the error that matters is the one below */ }
    throw e;
  }
}

export function jsonFile<T>(file: string, o: JsonFileOptions<T>): JsonFile<T> {
  const name = path.basename(file);
  const bak = `${file}.bak`;
  const backup = o.backup ?? true;
  const now = o.now ?? Date.now;
  const warn = o.warn ?? ((detail: string) => console.error(`IMPEX: ${detail}`));
  const holds = o.holds ?? "contents";
  // mtime and size of the file as this store last read or wrote it whole: a file still like that needs no check
  // before it becomes the backup.
  let known = "";

  const valid = (text: string): T => o.parse(JSON.parse(text));
  const put = (text: string) => {
    writeFileAtomic(file, text, o.mode);
    try { known = stampOf(fs.statSync(file)); } catch { known = ""; }
  };

  /** The file a save is about to replace becomes the backup, but only when it is whole. */
  const keepBackup = () => {
    ownBytes(file); // changed by a program IMPEX started: put back first (ADR-0408)
    let stamp: string;
    try { stamp = stampOf(fs.statSync(file)); } catch { return; } // the first save has nothing to keep
    if (stamp !== known) {
      // Changed by someone else since (the memory sync, another IMPEX): kept only if it reads.
      try { valid(fs.readFileSync(file, "utf8")); } catch { return; }
    }
    try { copyOwn(file, bak); } catch { /* a missed copy never stops the save */ }
  };

  const recover = (error: unknown): T => {
    const reason = error instanceof Error ? error.message : String(error);
    const aside = `${file}.corrupt-${now()}`;
    let good: { text: string; value: T } | undefined;
    if (backup) {
      try {
        const text = fs.readFileSync(bak, "utf8");
        good = { text, value: valid(text) };
      } catch { /* no good copy */ }
    }
    if (good) {
      // The damaged file is copied aside first, so it is never lost; then the good copy takes its place. Copying (not
      // moving) means there is no moment without a file, which a crash right then would turn into an empty store.
      let kept = false;
      try { copyOwn(file, aside); kept = true; } catch { /* left as it is */ }
      let back = false;
      if (kept) try { put(good.text); back = true; } catch { /* the value is still used; the next save writes it */ }
      warn(`${name} could not be read (${reason})${kept ? `; it was copied to ${aside}` : ""} and the ${holds} were restored from the last good copy (${name}.bak)${back ? "" : ", in memory only until the next save"}.`);
      return good.value;
    }
    let moved = false;
    try { renameRetry(file, aside); moved = true; } catch { /* left where it is */ }
    known = "";
    warn(moved
      ? `${name} could not be read (${reason}) and was moved to ${aside}; no good copy was left, so the ${holds} in it are missing until it is put back.`
      : `${name} could not be read (${reason}) and could not be moved aside; no good copy was left, so its ${holds} are not used.`);
    return o.empty();
  };

  return {
    file,
    read() {
      let text: string;
      let stamp: string;
      const own = ownBytes(file); // while a program IMPEX started may run: what IMPEX itself last wrote (ADR-0408)
      try {
        if (own && !own.bytes) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
        ({ text, stamp } = own ? { text: own.bytes!.toString("utf8"), stamp: "" } : whileLocked(() => {
          const fd = fs.openSync(file, "r");
          try {
            return { stamp: stampOf(fs.fstatSync(fd)), text: fs.readFileSync(fd, "utf8") };
          } finally {
            fs.closeSync(fd);
          }
        }));
      } catch (e) {
        if (errorCode(e) === "ENOENT") {
          known = "";
          return o.empty();
        }
        throw new JsonFileUnreadable(file, e);
      }
      let value: T;
      try {
        value = valid(text);
      } catch (e) {
        return recover(e);
      }
      known = stamp;
      return value;
    },
    write(value) {
      const text = JSON.stringify(value, null, o.indent);
      if (backup) keepBackup();
      put(text);
    },
  };
}
