// Self-heal (ADR-0065): a change to IMPEX's code that stops it from starting is rolled back by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGuard, guarded, sourceStamp } from "../../src/self/guard.ts";

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-heal-"));
  fs.mkdirSync(path.join(root, "src", "models"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "app.ts"), "export const ok = 1;\n");
  fs.writeFileSync(path.join(root, "src", "models", "catalog.ts"), "export function findModel() {}\n");
  return root;
}

test("a start that ran is remembered; two failed starts with changed code put it back, keeping the broken one", () => {
  const root = project();
  let t = Date.parse("2026-11-19T23:20:00Z");
  const g = createGuard({ root, dataDir: "data", now: () => t });
  assert.equal(g.good(), true, "first good start saves the source");
  assert.equal(g.good(), false, "unchanged source is not saved again");

  // A change that breaks start-up, plus a file it added.
  fs.writeFileSync(path.join(root, "src", "app.ts"), "findModel();\n");
  fs.writeFileSync(path.join(root, "src", "extra.ts"), "export {};\n");
  assert.equal(g.failed("ReferenceError: findModel is not defined"), "counted", "one failure might be bad luck");
  t += 13_000;
  assert.equal(g.failed("ReferenceError: findModel is not defined"), "restored");
  assert.equal(fs.readFileSync(path.join(root, "src", "app.ts"), "utf8"), "export const ok = 1;\n");
  assert.equal(fs.existsSync(path.join(root, "src", "extra.ts")), false, "files the broken change added are gone");
  const note = g.takeNote();
  assert.ok(note && /findModel/.test(note.reason));
  assert.equal(fs.readFileSync(path.join(note!.broken, "app.ts"), "utf8"), "findModel();\n", "the broken source is kept");
  assert.equal(g.takeNote(), undefined, "told once");
});

test("no rollback when the code is not what changed, when nothing ran before, or for failures far apart", () => {
  const root = project();
  let t = Date.parse("2026-11-19T10:00:00Z");
  const g = createGuard({ root, dataDir: "data", now: () => t });
  assert.equal(g.failed("port in use"), "counted");
  assert.equal(g.failed("port in use"), "nothing-to-restore", "no good start on record yet");
  g.good();
  g.failed("port in use");
  assert.equal(g.failed("port in use"), "nothing-to-restore", "the code is the good code: a rollback would not help");
  fs.writeFileSync(path.join(root, "src", "app.ts"), "changed\n");
  g.good(); // the changed code ran fine
  fs.writeFileSync(path.join(root, "src", "app.ts"), "broken\n");
  g.failed("x");
  t += 11 * 60_000;
  assert.equal(g.failed("x"), "counted", "failures more than ten minutes apart start the count again");
});

test("guarded: a start that cannot even load counts as a failure; a start that ran does not", async () => {
  const root = project();
  const lines: string[] = [];
  const before = sourceStamp(path.join(root, "src"));
  createGuard({ root, dataDir: "data" }).good();
  fs.writeFileSync(path.join(root, "src", "app.ts"), "broken\n");
  const saved = process.exitCode;
  try {
    await guarded({ root, dataDir: path.join(root, "data"), log: (l) => lines.push(l), exit: () => {}, start: async () => { throw new SyntaxError("Unexpected token"); } });
    await guarded({ root, dataDir: path.join(root, "data"), log: (l) => lines.push(l), exit: () => {}, start: async () => { throw new SyntaxError("Unexpected token"); } });
    assert.equal(sourceStamp(path.join(root, "src")), before, "back on the last good code");
    assert.ok(lines.some((l) => /last good version/.test(l)));
    fs.writeFileSync(path.join(root, "pc-app.json"), '{"version":"1.0.2"}'); // a downloaded copy: its code comes from releases (ADR-0412)
    fs.writeFileSync(path.join(root, "src", "app.ts"), "of the new release\n");
    const released = sourceStamp(path.join(root, "src"));
    for (let i = 0; i < 3; i++) await guarded({ root, dataDir: path.join(root, "data"), log: (l) => lines.push(l), exit: () => {}, start: async () => { throw new SyntaxError("Unexpected token"); } });
    assert.equal(sourceStamp(path.join(root, "src")), released, "older code is not put under the new version number");
    process.exitCode = 0;
    let ran = false;
    await guarded({ root, dataDir: path.join(root, "data"), log: (l) => lines.push(l), exit: () => {}, start: async (onRunning) => { onRunning(); ran = true; } });
    assert.ok(ran);
    // E-2981: a release on the server lies in a folder of root's. Its code is not this process's to put back, and nothing is noted there.
    fs.rmSync(path.join(root, "pc-app.json"));
    fs.writeFileSync(path.join(root, "src", "app.ts"), "of the release the updater placed\n");
    const placed = sourceStamp(path.join(root, "src")), noted = fs.readFileSync(path.join(root, "data", "self-heal", "boot.json"), "utf8");
    for (let i = 0; i < 3; i++) await guarded({ root, dataDir: path.join(root, "data"), writable: () => false, log: (l) => lines.push(l), exit: () => {}, start: async () => { throw new SyntaxError("Unexpected token"); } });
    assert.equal(sourceStamp(path.join(root, "src")), placed, "code this process may not write is left as the updater placed it");
    assert.equal(fs.readFileSync(path.join(root, "data", "self-heal", "boot.json"), "utf8"), noted, "and no failure is counted for a copy that cannot be made");
    process.exitCode = 0;
  } finally {
    process.exitCode = saved;
  }
});
