// B-27: the rename at the end of an atomic save waits out a brief Windows lock (OneDrive, antivirus) instead of losing the save.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renameRetry } from "../../src/shared/fs-retry.ts";

const busy = (code: string, times: number) => {
  let n = 0;
  const calls: string[] = [];
  return {
    calls,
    rename: (from: string, to: string) => {
      calls.push(`${from}->${to}`);
      if (n++ < times) throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
    },
  };
};

test("B-27: a rename Windows briefly refuses (EPERM, EBUSY, EACCES) is retried until it works", () => {
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    const r = busy(code, 3);
    const waits: number[] = [];
    renameRetry("a.tmp", "a", { platform: "win32", rename: r.rename, sleep: (ms) => void waits.push(ms) });
    assert.equal(r.calls.length, 4, code);
    assert.deepEqual(waits, [20, 50, 100]);
  }
});

test("B-27: a lasting refusal, another error, or any error off Windows is thrown as it was", () => {
  const lasting = busy("EPERM", 99);
  assert.throws(() => renameRetry("a.tmp", "a", { platform: "win32", rename: lasting.rename, sleep: () => {} }), /EPERM/);
  assert.equal(lasting.calls.length, 6);
  const missing = busy("ENOENT", 1);
  assert.throws(() => renameRetry("a.tmp", "a", { platform: "win32", rename: missing.rename, sleep: () => {} }), /ENOENT/);
  assert.equal(missing.calls.length, 1);
  const linux = busy("EBUSY", 1);
  assert.throws(() => renameRetry("a.tmp", "a", { platform: "linux", rename: linux.rename, sleep: () => {} }), /EBUSY/);
  assert.equal(linux.calls.length, 1);
});

test("B-27: a plain rename on disk still works", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-rename-"));
  fs.writeFileSync(path.join(dir, "x.tmp"), "new");
  fs.writeFileSync(path.join(dir, "x"), "old");
  renameRetry(path.join(dir, "x.tmp"), path.join(dir, "x"));
  assert.equal(fs.readFileSync(path.join(dir, "x"), "utf8"), "new");
});
