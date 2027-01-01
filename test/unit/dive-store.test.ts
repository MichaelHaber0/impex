// What IMPEX Dive keeps between two times (ADR-0393).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDiveStore } from "../../src/dive/store.ts";

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-"));

test("settings are kept, and one that no longer fits does not cost the others", () => {
  const dir = folder();
  const store = createDiveStore(dir);
  assert.equal(store.settings().mode, undefined, "nobody chose yet");
  assert.equal(store.settings().shortcut, "Control+Shift+Space");
  store.change({ mode: "live", mouseSpeed: "fast" });
  store.change({ textColor: "white" });
  assert.deepEqual([store.settings().mode, store.settings().mouseSpeed, store.settings().textColor], ["live", "fast", "white"]);
  assert.throws(() => store.change({ shortcut: "Space" }), /Ctrl, Alt, Shift/);
  const file = path.join(dir, "dive.json");
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { settings: Record<string, unknown> };
  raw.settings.mouseSpeed = "warp";
  fs.writeFileSync(file, JSON.stringify(raw));
  const again = createDiveStore(dir).settings();
  assert.deepEqual([again.mode, again.mouseSpeed, again.textColor], ["live", "balanced", "white"]);
});

test("notes: kept once, never a password, none while memory is off, all gone on reset", () => {
  const store = createDiveStore(folder());
  assert.equal(store.remember("My mail is in Outlook"), undefined);
  assert.equal(store.remember("my mail is in  outlook"), undefined);
  assert.deepEqual(store.notes(), ["my mail is in outlook"]);
  assert.match(store.remember(`my key is ${"gsk" + "_"}abcdefghijklmnopqrstuvwxyz0123456789ABCD`) ?? "", /never kept/);
  store.change({ memory: false });
  assert.match(store.remember("x likes y") ?? "", /switched off/);
  assert.equal(store.forgetAll(), 1);
  assert.deepEqual(store.notes(), []);
});

test("it types like a person unless the user wants it quick, and both helpers know the setting", () => {
  const dir = folder(), store = createDiveStore(dir);
  assert.equal(store.settings().typing, "person");
  store.change({ typing: "quick" });
  assert.equal(createDiveStore(dir).settings().typing, "quick");
  for (const f of ["src/dive/windows/Hands.cs", "src/dive/mac/Hands.swift"]) assert.match(fs.readFileSync(f, "utf8"), /"typing"\) == "person"/, f);
  store.change({ typing: "slow" }); // owner, 2026-12-31: "slow writing so it writes like a human"
  assert.equal(createDiveStore(dir).settings().typing, "slow");
  for (const f of ["src/dive/windows/Hands.cs", "src/dive/mac/Hands.swift"]) assert.match(fs.readFileSync(f, "utf8"), /"typing"\) == "slow"/, f);
});

test("the setting for a 10th grader's voice is gone: a choice saved earlier is dropped and costs no other setting (owner, 2027-01-01)", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "dive.json"), JSON.stringify({ settings: { human: true, humanStyle: "student", typing: "slow" } }));
  const store = createDiveStore(dir), s = store.change({ memory: false });
  assert.deepEqual([s.human, s.typing, s.memory, "humanStyle" in s], [true, "slow", false, false]);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "dive.json"), "utf8"), /humanStyle/);
});
