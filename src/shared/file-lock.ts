// One process at a time over a small file that two of them change (#328, E-2241): the running IMPEX and the command the PC sends
// over SSH each read the schedule, added to it and wrote it, and the later one left out what the other had just added.
import { randomUUID } from "node:crypto";
import fs from "node:fs";

/** Longer than STALE_MS, so that whoever finds the lock of a dead process outlasts it. */
const STALE_MS = 5_000, WAIT_MS = 7_000;
const sleep = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const read = (file: string): string | undefined => { try { return fs.readFileSync(file, "utf8"); } catch { return undefined; } };
/** The process that wrote this lock is gone. One that may not be asked about is there. */
function ended(mark: string): boolean {
  const pid = Number(mark.split(" ")[0]);
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try { process.kill(pid, 0); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
}
/** Takes away a lock that nobody holds. It is moved aside first: if another process was quicker and this is its new one, it goes back. */
function clear(lock: string, mark: string): void {
  const aside = `${lock}.${randomUUID()}`;
  try { fs.renameSync(lock, aside); } catch { return; }
  if (read(aside) !== mark) try { fs.linkSync(aside, lock); } catch { /* a newer one stands there already */ }
  fs.rmSync(aside, { force: true });
}
/**
 * Runs `change` while no other process does the same. The work inside takes a few milliseconds, so a lock that is seconds old, or whose
 * process has ended, is taken over. When it cannot be had (a folder that takes no new files), the change is made anyway: a reminder not saved is worse.
 */
export function withFileLock<T>(file: string, change: () => T): T {
  const lock = `${file}.lock`, until = Date.now() + WAIT_MS, mine = `${process.pid} ${randomUUID()}`;
  let held = false, refused = 0;
  while (!held) {
    try { fs.writeFileSync(lock, mine, { flag: "wx" }); held = true; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EEXIST" && code !== "EPERM" && code !== "EACCES") || Date.now() >= until) break;
      const mark = read(lock);
      if (code !== "EEXIST" && mark === undefined && ++refused > 50) break; // no lock stands there: this folder takes no new file
      try { if (mark !== undefined && (ended(mark) || Date.now() - fs.statSync(lock).mtimeMs > STALE_MS)) { clear(lock, mark); continue; } } catch { /* it has just gone */ }
      sleep(3 + Math.floor(Math.random() * 8));
    }
  }
  try { return change(); } finally {
    if (held && read(lock) === mine) try { fs.rmSync(lock, { force: true }); } catch { /* it goes stale */ }
  }
}
