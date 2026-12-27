// What IMPEX keeps for itself stays what IMPEX wrote while a program runs (ADR-0408). Dive's window is another process and writes its code itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDiveStore } from "../../src/dive/store.ts";
import { holdOwn, releaseOwn } from "../../src/shared/own-files.ts";
import { ownStateFiles } from "../../src/shared/own-state.ts";

test("while a program runs, a new code of Dive's window counts, and the wishes for Dive change only through IMPEX", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-own-")), at = (f: string) => path.join(data, f);
  const store = createDiveStore(data);
  store.change({ mode: "private" });
  fs.writeFileSync(at("dive.key"), "a".repeat(40));
  const hold = holdOwn({ id: data, aside: at("aside"), files: () => ownStateFiles(data, data, false, []), folders: () => [] });
  fs.writeFileSync(at("dive.key"), "b".repeat(40));
  fs.writeFileSync(at("dive.json"), fs.readFileSync(at("dive.json"), "utf8").replace("private", "live"));
  hold.end();
  assert.equal(store.fromWindow("b".repeat(40)), true);
  assert.equal(createDiveStore(data).settings().mode, "private");
  store.change({ mode: "live" });
  assert.equal(createDiveStore(data).settings().mode, "live");
  releaseOwn(data);
});
