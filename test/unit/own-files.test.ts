// ADR-0408: while a program IMPEX started may still be running, what IMPEX keeps for itself on disk stays what IMPEX
// itself last wrote. src/shared/own-files.ts holds it; these tests drive it with plain files.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { renameRetry } from "../../src/shared/fs-retry.ts";
import { jsonFile, objectOf, writeFileAtomic } from "../../src/shared/json-store.ts";
import { holdOwn, onLateChange, releaseOwn, wroteOwn, type Change, type OwnPlace } from "../../src/shared/own-files.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out waiting"); await sleep(25); } };
const names = (c: Change[]) => c.map((x) => `${x.name}: ${x.how}`);

function place(t: { after(fn: () => void): void }, o: Partial<OwnPlace> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-"));
  const at = (n: string) => path.join(dir, n);
  const p: OwnPlace = {
    id: dir, aside: at("set-aside"),
    files: () => ["plan.json", "rules.json", "gone.json"].map((n) => ({ file: at(n), name: `data/${n}` })),
    ...o,
  };
  fs.writeFileSync(at("plan.json"), '{"jobs":["his"]}');
  fs.writeFileSync(at("rules.json"), '{"rules":[]}');
  t.after(() => releaseOwn(dir));
  return { dir, at, p, text: (n: string) => fs.readFileSync(at(n), "utf8"), aside: (n: string) => fs.readFileSync(path.join(dir, "set-aside", n), "utf8") };
}

test("a file changed from outside while a program runs is put back, and the changed version is kept aside", (t) => {
  const f = place(t);
  const hold = holdOwn(f.p);
  fs.writeFileSync(f.at("plan.json"), '{"jobs":["not his"]}');
  assert.deepEqual(names(hold.end()), ["data/plan.json: back"]);
  assert.equal(f.text("plan.json"), '{"jobs":["his"]}');
  assert.equal(f.aside("plan.json"), '{"jobs":["not his"]}');
  assert.equal(f.text("rules.json"), '{"rules":[]}');
});

test("a file that appeared is moved aside, and one that was removed comes back with its permissions", (t) => {
  const f = place(t);
  if (process.platform !== "win32") fs.chmodSync(f.at("rules.json"), 0o600);
  const hold = holdOwn(f.p);
  fs.writeFileSync(f.at("gone.json"), "planted");
  fs.rmSync(f.at("rules.json"));
  assert.deepEqual(names(hold.end()).sort(), ["data/gone.json: back", "data/rules.json: back"]);
  assert.equal(fs.existsSync(f.at("gone.json")), false);
  assert.equal(f.aside("gone.json"), "planted");
  assert.equal(f.text("rules.json"), '{"rules":[]}');
  if (process.platform !== "win32") assert.equal(fs.statSync(f.at("rules.json")).mode & 0o777, 0o600);
});

test("a folder or a link in a file's place is taken away and the file comes back", (t) => {
  const f = place(t);
  const hold = holdOwn(f.p);
  fs.rmSync(f.at("plan.json"));
  fs.mkdirSync(f.at("plan.json"));
  fs.rmSync(f.at("rules.json"));
  if (process.platform === "win32") fs.writeFileSync(f.at("rules.json"), "x");
  else { fs.writeFileSync(f.at("elsewhere.json"), '{"rules":[]}'); fs.symlinkSync(f.at("elsewhere.json"), f.at("rules.json")); }
  assert.deepEqual(names(hold.end()).sort(), ["data/plan.json: back", "data/rules.json: back"]);
  assert.equal(f.text("plan.json"), '{"jobs":["his"]}');
  assert.equal(fs.lstatSync(f.at("rules.json")).isFile(), true);
});

test("what IMPEX writes itself meanwhile stays: a store's save, a rename into place, a new file, a removal", (t) => {
  const f = place(t);
  const hold = holdOwn(f.p);
  const store = jsonFile<Record<string, unknown>>(f.at("plan.json"), { parse: objectOf, empty: () => ({}) });
  store.write({ jobs: ["his", "one more"] });
  fs.writeFileSync(f.at("rules.json.tmp"), '{"rules":["new"]}');
  renameRetry(f.at("rules.json.tmp"), f.at("rules.json"));
  writeFileAtomic(f.at("gone.json"), "made by IMPEX");
  assert.deepEqual(hold.changes(), []);
  renameRetry(f.at("gone.json"), f.at("gone.json.old"));
  assert.deepEqual(hold.end(), []);
  assert.equal(f.text("plan.json"), '{"jobs":["his","one more"]}');
  assert.equal(f.text("rules.json"), '{"rules":["new"]}');
  assert.equal(fs.existsSync(f.at("gone.json")), false);
});

test("a change from outside after IMPEX's own save is put back to that save, also when it has the same size and time", (t) => {
  const f = place(t);
  const hold = holdOwn(f.p);
  writeFileAtomic(f.at("plan.json"), '{"jobs":["mine"]}');
  assert.deepEqual(hold.changes(), []);
  const { atime, mtime } = fs.statSync(f.at("plan.json"));
  fs.writeFileSync(f.at("plan.json"), '{"jobs":["evil"]}');
  fs.utimesSync(f.at("plan.json"), atime, mtime);
  assert.deepEqual(names(hold.end()), ["data/plan.json: back"]);
  assert.equal(f.text("plan.json"), '{"jobs":["mine"]}');
});

test("a second change of the same length within the same tick of the disk's clock is seen as well", (t) => {
  const f = place(t);
  for (const name of ["lstatSync", "statSync"] as const) { // the clock of a disk under Windows goes in steps of 16 ms
    const real = fs[name] as (...a: unknown[]) => fs.Stats | undefined;
    const step = (ms: number) => Math.floor(ms / 15.625) * 15.625;
    t.mock.method(fs, name, (...a: unknown[]) => { const s = real(...a); return s && Object.assign(s, { mtimeMs: step(s.mtimeMs), ctimeMs: step(s.ctimeMs) }); });
  }
  const hold = holdOwn(f.p);
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(f.at("plan.json"), '{"jobs":["its"]}');
    hold.changes();
    assert.equal(f.text("plan.json"), '{"jobs":["his"]}', `time ${i + 1}`);
    writeFileAtomic(f.at("rules.json"), `{"rules":[${i % 10}]}`);
    hold.changes();
    fs.writeFileSync(f.at("rules.json"), '{"rules":["]}');
    hold.changes();
    assert.equal(f.text("rules.json"), `{"rules":[${i % 10}]}`, `after IMPEX's own save, time ${i + 1}`);
  }
  hold.end();
});

test("a store that reads a held file never gets the outside version, and the backup never becomes it", (t) => {
  const f = place(t);
  const store = jsonFile<Record<string, unknown>>(f.at("plan.json"), { parse: objectOf, empty: () => ({}) });
  assert.deepEqual(store.read(), { jobs: ["his"] });
  const hold = holdOwn(f.p);
  fs.writeFileSync(f.at("plan.json"), '{"jobs":["not his"]}');
  assert.deepEqual(store.read(), { jobs: ["his"] });
  fs.writeFileSync(f.at("plan.json"), '{"jobs":["again"]}');
  store.write({ jobs: ["his", "later"] });
  assert.equal(f.text("plan.json.bak"), '{"jobs":["his"]}');
  fs.rmSync(f.at("plan.json"));
  assert.deepEqual(store.read(), { jobs: ["his", "later"] }, "a removed file is not an empty one");
  assert.deepEqual(names(hold.end()), ["data/plan.json: back"], "said once");
  assert.equal(f.text("plan.json"), '{"jobs":["his","later"]}');
});

test("the look goes on after the program's end, and a late change is put back and told", async (t) => {
  const f = place(t);
  const late: string[] = [];
  onLateChange(f.dir, (c) => late.push(...names(c)));
  assert.deepEqual(holdOwn(f.p).end(), []);
  fs.writeFileSync(f.at("plan.json"), "late");
  await until(() => late.length > 0);
  assert.deepEqual(late, ["data/plan.json: back"]);
  assert.equal(f.text("plan.json"), '{"jobs":["his"]}');
  fs.writeFileSync(f.at("plan.json"), "later still");
  await until(() => late.length > 1);
  assert.equal(f.text("plan.json"), '{"jobs":["his"]}');
});

test("the look ends after its time: the next program starts from what stands on disk then", async (t) => {
  const f = place(t);
  holdOwn(f.p, { afterMs: 60 }).end();
  await sleep(700);
  fs.writeFileSync(f.at("plan.json"), '{"jobs":["his","from another IMPEX"]}');
  const hold = holdOwn(f.p, { afterMs: 60 });
  assert.deepEqual(hold.end(), []);
  assert.equal(f.text("plan.json"), '{"jobs":["his","from another IMPEX"]}');
});

test("a file he edits himself is put back while a command runs and after one that followed outside text, and is only named otherwise", async (t) => {
  const f = place(t);
  const env = f.at(".env");
  fs.writeFileSync(env, "A=1\n");
  const p: OwnPlace = { ...f.p, files: () => [{ file: env, name: ".env", his: true }] };
  // While a command runs.
  const front = holdOwn(p);
  fs.writeFileSync(env, "A=2\n");
  assert.deepEqual(names(front.end()), [".env: back"]);
  assert.equal(fs.readFileSync(env, "utf8"), "A=1\n");
  // Afterwards, and beside a program in the background, it may be him in an editor.
  const late: string[] = [];
  onLateChange(f.dir, (c) => late.push(...names(c)));
  fs.writeFileSync(env, "A=3\n");
  await until(() => late.length > 0);
  assert.deepEqual(late, [".env: left"]);
  assert.equal(fs.readFileSync(env, "utf8"), "A=3\n");
  // A program that was started after outside text was read is given no such benefit.
  const strict = holdOwn(p, { strict: true, background: () => {} });
  fs.writeFileSync(env, "A=4\n");
  assert.deepEqual(names(strict.changes()), [".env: back"]);
  strict.end();
  fs.writeFileSync(env, "A=5\n");
  await until(() => late.length > 2); // whatever no command in front reports is told: the program's change and the late one
  assert.deepEqual(late, [".env: left", ".env: back", ".env: back"]);
  assert.equal(fs.readFileSync(env, "utf8"), "A=3\n");
});

test("an outside version a file's rule accepts is taken as it is", (t) => {
  const f = place(t);
  const stop = f.at("stop.json");
  fs.writeFileSync(stop, '{"halted":false}');
  const p: OwnPlace = { ...f.p, files: () => [{ file: stop, name: "data/stop.json", accept: (b) => b.toString().includes('"halted":true') }] };
  const hold = holdOwn(p);
  fs.writeFileSync(stop, '{"halted":true}');
  assert.deepEqual(hold.changes(), []);
  fs.writeFileSync(stop, '{"halted":false}');
  assert.deepEqual(names(hold.end()), ["data/stop.json: back"]);
  assert.equal(fs.readFileSync(stop, "utf8"), '{"halted":true}');
});

test("with two programs the command in front is told; one in the background only when nothing else ran", async (t) => {
  const f = place(t);
  const told: string[] = [];
  const back = holdOwn(f.p, { background: (c) => told.push(...names(c)) });
  const front = holdOwn(f.p);
  fs.writeFileSync(f.at("plan.json"), "x");
  assert.deepEqual(names(front.end()), ["data/plan.json: back"]);
  assert.deepEqual(told, []);
  fs.writeFileSync(f.at("rules.json"), "y");
  await until(() => told.length > 0);
  assert.deepEqual(told, ["data/rules.json: back"]);
  assert.equal(f.text("rules.json"), '{"rules":[]}');
  assert.deepEqual(names(back.end()), ["data/rules.json: back"]);
});

test("a folder of conversations: a changed one is put back, a new one moved aside, an old one that was not kept in memory moved aside", (t) => {
  const f = place(t);
  const dir = f.at("talks");
  fs.mkdirSync(dir);
  for (const [i, n] of ["old", "mid", "new"].entries()) { fs.writeFileSync(path.join(dir, `${n}.json`), `talk ${n}`); fs.utimesSync(path.join(dir, `${n}.json`), 1000 + i, 1000 + i); }
  const p: OwnPlace = { ...f.p, files: () => [], folders: () => [{ dir, name: "data/talks", newest: 2, maxBytes: 1 << 20, foreign: "aside" }] };
  const hold = holdOwn(p);
  fs.writeFileSync(path.join(dir, "new.json"), "words he never said");
  fs.writeFileSync(path.join(dir, "old.json"), "words he never said either");
  fs.writeFileSync(path.join(dir, "forged.json"), "a talk that never was");
  writeFileAtomic(path.join(dir, "mine.json"), "a talk IMPEX saved meanwhile");
  assert.deepEqual(names(hold.end()).sort(), ["data/talks/forged.json: back", "data/talks/new.json: back", "data/talks/old.json: aside"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["mid.json", "mine.json", "new.json"]);
  assert.equal(fs.readFileSync(path.join(dir, "new.json"), "utf8"), "talk new");
  assert.equal(f.aside("talks__old.json"), "words he never said either");
});

test("the whole folder gone after the program's end means it was taken away on purpose: nothing is made again", async (t) => {
  const f = place(t);
  holdOwn(f.p).end();
  fs.rmSync(f.dir, { recursive: true });
  await sleep(1300);
  assert.equal(fs.existsSync(f.dir), false);
});

test("nothing held: a save costs nothing extra and a removal by name is only noted for held files", (t) => {
  const f = place(t);
  wroteOwn(f.at("plan.json"), "anything");
  const hold = holdOwn(f.p);
  fs.rmSync(f.at("rules.json"));
  wroteOwn(f.at("rules.json"), undefined);
  assert.deepEqual(hold.end(), []);
  assert.equal(fs.existsSync(f.at("rules.json")), false);
});
