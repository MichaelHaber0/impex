// Files the in-process tools open by a path the model gave (E-11, security audit 2026-12-02 "Open" 3). The guard
// (`hiddenInput`) checks the path before the tool runs, with links resolved; but between that check and the open, a
// link on the way could be swapped to lead into IMPEX's state or keys. Here the file that was actually opened is
// checked: on Linux, `/proc/self/fd/<n>` names what the descriptor holds, links and all resolved by the kernel at
// open time, and the tool then reads or writes through that descriptor only. A new file is created inside a folder
// opened and checked first (through `/proc/self/fd/<dir>/<name>`, without following a link at the name), so nothing
// is created or truncated before the check. With no check set (not on a fenced server) these are plain file calls.
import fs from "node:fs";
import path from "node:path";
import { NO_WAIT, readStart } from "../shared/read-start.ts";
import { isHeld, wroteOwn } from "../shared/own-files.ts";

/** Whether this real path is off limits (true) for reading or writing. Set by the app when a fence is on. */
export type OpenCheck = (realPath: string, write: boolean) => boolean;

let check: OpenCheck | undefined;

export function setOpenCheck(fn: OpenCheck | undefined): void {
  check = fn;
}

const PROC_FD = "/proc/self/fd";
const procWorks = (): boolean => process.platform === "linux" && fs.existsSync(PROC_FD);

export class OffLimitsError extends Error {
  constructor(p: string) {
    super(`${p} is off limits: it leads into IMPEX's rules, keys or private state. Do the job without that path.`);
    this.name = "OffLimitsError";
  }
}

/** The path the kernel holds for an open descriptor. */
const heldPath = (fd: number): string => fs.readlinkSync(`${PROC_FD}/${fd}`).replace(/ \(deleted\)$/, "");

/** Throws when the descriptor holds an off-limits file; the caller closes it either way. */
function verify(fd: number, shown: string, write: boolean): void {
  if (!check) return;
  let real: string;
  try {
    real = heldPath(fd);
  } catch {
    throw new OffLimitsError(shown); // what cannot be checked is refused
  }
  if (check(real, write)) throw new OffLimitsError(shown);
}

const active = (): boolean => Boolean(check) && procWorks();

/** Opens a file for reading and checks what was opened. */
export function openForRead(file: string): number {
  const fd = fs.openSync(file, NO_WAIT);
  try {
    if (active()) verify(fd, file, false);
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
  return fd;
}

/** A file that is being written grows a little while it is read; one that the system makes up may never end (E-1767). */
const MAY_GROW = 8 * 1024 * 1024;

/** Reads a whole file, checking the file that was opened. The caller has looked at its size. */
export function readChecked(file: string): Buffer;
export function readChecked(file: string, encoding: BufferEncoding): string;
export function readChecked(file: string, encoding?: BufferEncoding): Buffer | string {
  const fd = openForRead(file);
  try {
    const { data, more } = readStart(fd, fs.fstatSync(fd).size + MAY_GROW);
    if (more) throw new Error(`${file} holds far more than it says it does: it is not a file that can be read whole.`);
    return encoding ? data.toString(encoding) : data;
  } finally {
    fs.closeSync(fd);
  }
}

/** The start of a file, checking the file that was opened. */
export function startChecked(file: string, max: number): { data: Buffer; more: boolean } {
  const fd = openForRead(file);
  try {
    return readStart(fd, max);
  } finally {
    fs.closeSync(fd);
  }
}

/** Lists a folder, checking the folder that was opened. */
export function readdirChecked(dir: string): fs.Dirent[] {
  if (!active()) return fs.readdirSync(dir, { withFileTypes: true });
  const fd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    verify(fd, dir, false);
    return fs.readdirSync(`${PROC_FD}/${fd}`, { withFileTypes: true });
  } finally {
    fs.closeSync(fd);
  }
}

export interface WriteOptions {
  append?: boolean;
  /** Fail when the file exists (`wx`). */
  exclusive?: boolean;
  encoding?: BufferEncoding;
}

/** Told before and after a tool writes his file, so that it can be put back (E-2232). Set by the app. */
export type WriteWatch = (file: string) => ((ok: boolean) => void) | undefined;
let watch: WriteWatch | undefined;
export function setWriteWatch(fn: WriteWatch | undefined): void {
  watch = fn;
}

/** Writes a file: the folder is opened and checked, the file is opened in it without following a link, checked, and only then truncated. */
export function writeChecked(file: string, data: string | Uint8Array, o: WriteOptions = {}): void {
  const done = watch?.(file);
  try { writeThere(file, data, o); } catch (e) { done?.(false); throw e; }
  done?.(true);
  if (isHeld(file)) wroteOwn(file, fs.readFileSync(file)); // IMPEX's own edit, let through by its guard (ADR-0408)
}

function writeThere(file: string, data: string | Uint8Array, o: WriteOptions): void {
  if (!active()) {
    const flag = o.append ? "a" : o.exclusive ? "wx" : "w";
    fs.writeFileSync(file, data, { flag, ...(o.encoding ? { encoding: o.encoding } : {}) });
    return;
  }
  const abs = path.resolve(file);
  const dirFd = fs.openSync(path.dirname(abs), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  let fd: number | undefined;
  try {
    verify(dirFd, abs, true);
    const c = fs.constants;
    const flags = c.O_WRONLY | c.O_CREAT | c.O_NOFOLLOW | (o.append ? c.O_APPEND : 0) | (o.exclusive ? c.O_EXCL : 0);
    fd = fs.openSync(`${PROC_FD}/${dirFd}/${path.basename(abs)}`, flags, 0o666);
    verify(fd, abs, true);
    if (!o.append) fs.ftruncateSync(fd, 0);
    const buf = typeof data === "string" ? Buffer.from(data, o.encoding ?? "utf8") : data;
    for (let at = 0; at < buf.length;) at += fs.writeSync(fd, buf, at, buf.length - at);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.closeSync(dirFd);
  }
}
