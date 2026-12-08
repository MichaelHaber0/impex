// The last step of every atomic save (write a .tmp, then rename it over the real file), made patient on Windows
// (bug B-27). IMPEX's data/ folder sits inside OneDrive, and a sync client, an antivirus scan or the search indexer
// can hold a file for a moment; Windows then refuses the rename with EPERM, EBUSY or EACCES, and the save was lost.
// Such a refusal is retried a few times over about 0.8 s. Anything else, and every error off Windows, is thrown at once.
import fs from "node:fs";

const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);
const WAITS_MS = [20, 50, 100, 200, 400];

const sleepSync = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export interface RenameOptions {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => void;
  sleep?: (ms: number) => void;
}

/** fs.renameSync, retried while Windows briefly refuses it. */
export function renameRetry(from: string, to: string, o: RenameOptions = {}): void {
  const rename = o.rename ?? fs.renameSync;
  whileLocked(() => rename(from, to), o);
}

/** Runs `fn`, again while Windows briefly refuses it (the same waits as a rename); its last error is thrown. */
export function whileLocked<T>(fn: () => T, o: Pick<RenameOptions, "platform" | "sleep"> = {}): T {
  const platform = o.platform ?? process.platform;
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (platform !== "win32" || !TRANSIENT.has((e as NodeJS.ErrnoException).code ?? "") || i >= WAITS_MS.length) throw e;
      (o.sleep ?? sleepSync)(WAITS_MS[i]!);
    }
  }
}
