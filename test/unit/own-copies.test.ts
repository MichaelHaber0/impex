// ADR-0408: the copies IMPEX puts its own source back from are only used while they are what IMPEX made, and an older
// checkpoint never brings older safety code back.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkpoint, restoreCheckpoint } from "../../src/self/checkpoint.ts";
import { createGuard } from "../../src/self/guard.ts";
import { releaseOwn, takeData } from "../../src/shared/own-files.ts";
import { watchProgram } from "../../src/tools/builtin/protected.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-copies-"));
const put = (root: string, rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const get = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

test("the last good copy of the source is put back only when nothing else was put into it", () => {
  const root = tmp();
  put(root, "src/a.ts", "good");
  const guard = createGuard({ root, dataDir: "data" });
  assert.equal(guard.good(), true);
  put(root, "src/a.ts", "broken");
  put(root, "data/self-heal/last-good/a.ts", "planted");
  assert.equal(guard.failed("x"), "counted");
  assert.equal(guard.failed("x"), "nothing-to-restore");
  assert.equal(get(root, "src/a.ts"), "broken");
  put(root, "src/a.ts", "good");
  assert.equal(guard.good(), true, "a copy that is not whole is made again");
  put(root, "src/a.ts", "broken");
  guard.failed("x");
  assert.equal(guard.failed("x"), "restored");
  assert.equal(get(root, "src/a.ts"), "good");
});

test("restoring a checkpoint leaves the safety code as it is now, and says so", () => {
  const root = tmp();
  const git = (...a: string[]) => assert.equal(spawnSync("git", a, { cwd: root }).status, 0);
  git("init", "-q");
  put(root, "src/governor.ts", "old rules");
  put(root, "src/secrets/seal.ts", "old seal");
  put(root, "src/a.ts", "old");
  const name = checkpoint(root, "one")!;
  put(root, "src/governor.ts", "new rules");
  put(root, "src/a.ts", "new");
  const r = restoreCheckpoint(root, name, () => Date.now() + 5000);
  assert.equal(get(root, "src/a.ts"), "old");
  assert.equal(get(root, "src/governor.ts"), "new rules");
  assert.deepEqual(r.kept, ["src/governor.ts"]);
});

test("beside another IMPEX that runs on the same data folder only the safety code is looked after; the one that holds the lock looks after all", (t) => {
  const root = tmp(), data = path.join(root, "data");
  put(root, "src/governor.ts", "rules");
  put(root, "data/schedule.json", "{}");
  put(root, "data/impex.lock", JSON.stringify({ pid: process.ppid }));
  const watch = watchProgram({ selfRoot: root, dataDir: data })!;
  put(root, "data/schedule.json", '{"jobs":[]}');
  put(root, "src/governor.ts", "none");
  assert.match(watch.end() ?? "", /governor/);
  assert.equal(get(root, "data/schedule.json"), '{"jobs":[]}');
  releaseOwn(data);
  takeData(data);
  t.after(() => releaseOwn(data));
  const mine = watchProgram({ selfRoot: root, dataDir: data })!;
  put(root, "data/schedule.json", "{}");
  assert.match(mine.end() ?? "", /schedule/);
  assert.equal(get(root, "data/schedule.json"), '{"jobs":[]}');
});

test("he is told once about a change no command reported", async (t) => {
  const self = tmp();
  const { app, dataDir } = testApp({}, {}, { selfRoot: self });
  t.after(() => app.close());
  watchProgram({ selfRoot: self, dataDir: path.resolve(dataDir) }, { tainted: true })!.end();
  const told = () => app.inbox.after(0, 50).filter((i) => /goals\.json/.test(i.text));
  put(dataDir, "goals.json", "planted");
  for (let i = 0; i < 60 && !told().length; i++) await new Promise((r) => setTimeout(r, 100));
  put(dataDir, "goals.json", "planted again");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(told().length, 1);
  assert.equal(fs.existsSync(path.join(dataDir, "goals.json")), false);
});
