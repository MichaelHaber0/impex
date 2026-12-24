// Which changes the desktop window acts on (E-1960). 2026-12-24 on the owner's PC: two minutes after its start the window restarted
// itself although nobody had changed it. IMPEX had only read its files, for the copy it keeps of a version that works, and Windows
// reports the first reading of a file in an hour as a change of its folder. Real files and a real watcher.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const { watchFolder } = createRequire(import.meta.url)("../../src/desktop/electron/changes.cjs") as {
  watchFolder(dir: string, onChange: () => void, quietMs?: number): fs.FSWatcher;
};
const LAST_WEEK = new Date("2026-12-17T12:00:00Z");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A folder with two files and one in a folder below, watched; `settle` waits until it is quiet and says how many changes were reported. */
function folder(t: { after(fn: () => void): void }): { dir: string; watcher: fs.FSWatcher; settle: () => Promise<number> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-changes-"));
  fs.mkdirSync(path.join(dir, "fonts"));
  for (const f of ["main.cjs", "icon.ico", "fonts/a.woff2"]) {
    fs.writeFileSync(path.join(dir, f), `the content of ${f}`);
    fs.utimesSync(path.join(dir, f), LAST_WEEK, LAST_WEEK);
  }
  let seen = 0;
  const watcher = watchFolder(dir, () => { seen++; }, 100);
  t.after(() => { watcher.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, watcher, settle: async () => { await sleep(600); return seen; } };
}

test("E-1960: a file that was only read is no change, however the system reports it", async (t) => {
  const f = folder(t);
  let reported = 0;
  const system = fs.watch(f.dir, { recursive: true }, () => { reported++; });
  t.after(() => system.close());
  await sleep(100);
  // What reading does to a file on the owner's PC: a new time of its last reading, nothing else.
  for (const name of ["icon.ico", "fonts/a.woff2"]) fs.utimesSync(path.join(f.dir, name), new Date(), LAST_WEEK);
  assert.equal(await f.settle(), 0);
  assert.ok(reported > 0, "the system did report it");
  // Not after an update either: the page loads again once, not at every reading from then on.
  fs.writeFileSync(path.join(f.dir, "main.cjs"), "new content");
  assert.equal(await f.settle(), 1);
  fs.utimesSync(path.join(f.dir, "icon.ico"), new Date(), LAST_WEEK);
  assert.equal(await f.settle(), 1);
});

test("E-1960: what is written, added, renamed or deleted is a change, once for an update of several files", async (t) => {
  const f = folder(t);
  await sleep(100);
  fs.writeFileSync(path.join(f.dir, "main.cjs"), "new content");
  fs.writeFileSync(path.join(f.dir, "icon.ico"), "a new icon");
  assert.equal(await f.settle(), 1, "two files of one update");
  fs.writeFileSync(path.join(f.dir, "main.cjs"), "new CONTENT");
  assert.equal(await f.settle(), 2, "as long as before");
  fs.writeFileSync(path.join(f.dir, "fonts/b.woff2"), "added");
  assert.equal(await f.settle(), 3, "a file added in a folder below");
  fs.renameSync(path.join(f.dir, "main.cjs"), path.join(f.dir, "program.cjs"));
  assert.equal(await f.settle(), 4, "renamed");
  fs.rmSync(path.join(f.dir, "icon.ico"));
  assert.equal(await f.settle(), 5, "deleted");
  fs.writeFileSync(path.join(f.dir, ".hidden"), "x");
  fs.writeFileSync(path.join(f.dir, "main.cjs.tmp"), "x");
  assert.equal(await f.settle(), 5, "what an editor keeps for itself does not count");
});

test("E-1960: Windows' list of changes ran over: one event without a name stands for all of them", async (t) => {
  let give: (event: string, file: string | null) => void = () => {};
  const held = t.mock.method(fs, "watch", ((_dir: string, _options: object, listener: typeof give) => {
    give = listener;
    return Object.assign(new EventEmitter(), { close() {} });
  }) as unknown as typeof fs.watch);
  const f = folder(t);
  held.mock.restore();
  give("change", null);
  assert.equal(await f.settle(), 0, "nothing had changed");
  fs.writeFileSync(path.join(f.dir, "main.cjs"), "new content");
  give("change", null);
  assert.equal(await f.settle(), 1);
});

test("E-1960: a watcher that breaks, as when its folder goes away, does not end the window", (t) => {
  const { watcher } = folder(t);
  assert.doesNotThrow(() => watcher.emit("error", new Error("EPERM: operation not permitted, watch"))); // what Windows says then; an error nobody takes ends the program
});
