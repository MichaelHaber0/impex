import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filesUnder } from "../../scripts/files-under.ts";

test("E-2173: a folder that is deleted while the list is made holds nothing; a missing root is still an error", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "files-under-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const d of ["a", "gone", "z/deep"]) { fs.mkdirSync(path.join(root, d), { recursive: true }); fs.writeFileSync(path.join(root, d, "f.txt"), "x"); }
  const real = fs.readdirSync;
  // As Chrome did on GitHub: the folder goes between the listing of its parent and its own.
  t.mock.method(fs, "readdirSync", ((dir: string, o: object) => {
    if (path.basename(dir) === "gone") fs.rmSync(dir, { recursive: true, force: true });
    return Reflect.apply(real, fs, [dir, o]);
  }) as typeof fs.readdirSync);
  assert.deepEqual(filesUnder(root).sort(), ["a/f.txt", "z/deep/f.txt"]);
  assert.throws(() => filesUnder(path.join(root, "never")), /ENOENT/);
});
