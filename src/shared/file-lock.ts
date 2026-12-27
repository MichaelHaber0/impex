// One process at a time over a small file that two of them change (#328, E-2241): the running IMPEX and the command the PC sends
// over SSH each read the schedule, added to it and wrote it, and the later one left out what the other had just added.
import fs from "node:fs";

const STALE_MS = 5_000, WAIT_MS = 2_000;
const sleep = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * Runs `change` while no other process does the same. The work inside takes a few milliseconds, so a lock that is seconds old belongs
 * to a process that died. When it cannot be had (a folder that takes no new files), the change is made anyway: a reminder not saved is worse.
 */
export function withFileLock<T>(file: string, change: () => T): T {
  const lock = `${file}.lock`, until = Date.now() + WAIT_MS;
  let mine: number | undefined;
  while (mine === undefined) {
    try { mine = fs.openSync(lock, "wx"); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EEXIST" && code !== "EPERM" && code !== "EACCES") || Date.now() >= until) break;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > STALE_MS) { fs.rmSync(lock, { force: true }); continue; } } catch { /* it has just gone */ }
      sleep(3 + Math.floor(Math.random() * 8));
    }
  }
  try { return change(); } finally {
    if (mine !== undefined) { try { fs.closeSync(mine); fs.rmSync(lock, { force: true }); } catch { /* it goes stale */ } }
  }
}
