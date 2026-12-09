// S-09: one way to keep state on disk (src/shared/json-store.ts). Written whole, flushed and renamed into place; the
// replaced file kept as .bak; a damaged file kept aside and the last good copy put back; a file that could not be read
// this time never moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { JsonFileUnreadable, jsonFile, objectOf, writeFileAtomic } from "../../src/shared/json-store.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-json-store-"));
type Doc = { items: string[] };
const opts = (told: string[] = []) => ({
  indent: 2,
  holds: "items",
  warn: (d: string) => void told.push(d),
  parse: (data: unknown): Doc => {
    const d = objectOf(data);
    if (!Array.isArray(d.items)) throw new Error("no items");
    return { items: d.items.filter((x): x is string => typeof x === "string") };
  },
  empty: (): Doc => ({ items: [] }),
});
const cutInHalf = (f: string) => {
  const text = fs.readFileSync(f, "utf8");
  fs.writeFileSync(f, text.slice(0, Math.floor(text.length / 2)));
};
const asides = (f: string) => fs.readdirSync(path.dirname(f)).filter((n) => n.startsWith(`${path.basename(f)}.corrupt-`));

test("json-store: a missing file is the empty value; a save writes exactly JSON.stringify(value, null, indent) and leaves no temporary file", () => {
  const f = path.join(dir(), "nested", "state.json");
  const store = jsonFile(f, opts());
  assert.deepEqual(store.read(), { items: [] });
  store.write({ items: ["a"] });
  assert.equal(fs.readFileSync(f, "utf8"), JSON.stringify({ items: ["a"] }, null, 2));
  assert.equal(fs.existsSync(`${f}.bak`), false, "the first save has nothing to keep");
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ["state.json"]);
  const plain = path.join(dir(), "plain.json");
  jsonFile(plain, { ...opts(), indent: undefined }).write({ items: ["a"] });
  assert.equal(fs.readFileSync(plain, "utf8"), '{"items":["a"]}');
});

test("json-store: each save keeps the file it replaces as the one backup", () => {
  const f = path.join(dir(), "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["a"] });
  store.write({ items: ["a", "b"] });
  assert.equal(fs.readFileSync(`${f}.bak`, "utf8"), JSON.stringify({ items: ["a"] }, null, 2));
  store.write({ items: ["a", "b", "c"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8")), { items: ["a", "b"] });
  assert.deepEqual(fs.readdirSync(path.dirname(f)).sort(), ["state.json", "state.json.bak"]);
});

test("json-store: a file cut off mid-write is kept aside and the last good copy is put back in its place", () => {
  const f = path.join(dir(), "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["a"] });
  store.write({ items: ["a", "b"] });
  cutInHalf(f);
  const damaged = fs.readFileSync(f, "utf8");
  const told: string[] = [];
  assert.deepEqual(jsonFile(f, opts(told)).read(), { items: ["a"] }, "the previous state comes back");
  assert.equal(fs.readFileSync(f, "utf8"), fs.readFileSync(`${f}.bak`, "utf8"), "the file itself is whole again");
  const [aside] = asides(f);
  assert.ok(aside, "the damaged file is kept for inspection");
  assert.equal(fs.readFileSync(path.join(path.dirname(f), aside), "utf8"), damaged);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /state\.json could not be read .*copied to .*corrupt-.* and the items were restored from the last good copy \(state\.json\.bak\)/);
  // A second read finds a whole file: nothing more is moved or told.
  assert.deepEqual(jsonFile(f, opts(told)).read(), { items: ["a"] });
  assert.equal(asides(f).length, 1);
  assert.equal(told.length, 1);
});

test("json-store: an emptied file (a power cut after the rename) and a file of the wrong shape count as damaged too", () => {
  for (const content of ["", "   ", "null", "[]", '{"other":1}']) {
    const f = path.join(dir(), "state.json");
    const store = jsonFile(f, opts());
    store.write({ items: ["a"] });
    store.write({ items: ["b"] });
    fs.writeFileSync(f, content);
    assert.deepEqual(jsonFile(f, opts()).read(), { items: ["a"] }, JSON.stringify(content));
  }
});

test("json-store: a damaged file with no good copy is moved aside and the store starts empty (as before)", () => {
  const f = path.join(dir(), "state.json");
  fs.writeFileSync(f, '{"items": ["a"');
  const told: string[] = [];
  const store = jsonFile(f, opts(told));
  assert.deepEqual(store.read(), { items: [] });
  assert.equal(fs.existsSync(f), false);
  assert.equal(asides(f).length, 1);
  assert.match(told[0]!, /was moved to .*corrupt-.*no good copy was left, so the items in it are missing until it is put back/);
  // A damaged backup is no good copy either.
  const g = path.join(dir(), "state.json");
  fs.writeFileSync(g, "{");
  fs.writeFileSync(`${g}.bak`, '{"items":');
  assert.deepEqual(jsonFile(g, opts()).read(), { items: [] });
});

test("json-store: a damaged file never becomes the backup, so the good copy survives the next save", () => {
  const f = path.join(dir(), "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["a"] });
  store.write({ items: ["b"] });
  fs.writeFileSync(f, '{"items": ['); // damaged by someone else after this store read it
  store.write({ items: ["c"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8")), { items: ["a"] }, "the damaged file was not kept over the good copy");
  assert.deepEqual(store.read(), { items: ["c"] });
  // A whole file written by someone else (the memory sync) is kept as usual.
  fs.writeFileSync(f, JSON.stringify({ items: ["synced"] }));
  store.write({ items: ["d"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8")), { items: ["synced"] });
});

test("json-store: a file that is there but cannot be read this time is never moved; read throws and the store decides", () => {
  const f = path.join(dir(), "state.json");
  fs.mkdirSync(f); // anything but a readable file (on Windows: one held by a sync client)
  const told: string[] = [];
  assert.throws(() => jsonFile(f, opts(told)).read(), (e: unknown) => e instanceof JsonFileUnreadable && e.file === f && /state\.json could not be read/.test(e.message));
  assert.ok(fs.statSync(f).isDirectory(), "left where it is");
  assert.equal(told.length, 0);
});

test("json-store: a missing file with a backup beside it is a fresh start, not a restore (deleting the file resets it)", () => {
  const f = path.join(dir(), "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["a"] });
  store.write({ items: ["b"] });
  fs.rmSync(f);
  assert.deepEqual(store.read(), { items: [] });
});

test("json-store: a save that fails before its rename leaves the old file whole and no temporary file", () => {
  const f = path.join(dir(), "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["a"] });
  const real = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" }); };
  try {
    assert.throws(() => store.write({ items: ["b"] }), /EIO/);
  } finally {
    fs.renameSync = real;
  }
  assert.deepEqual(store.read(), { items: ["a"] });
  assert.deepEqual(fs.readdirSync(path.dirname(f)).filter((n) => n.endsWith(".tmp")), []);
});

test("json-store: permissions given for the file hold for the backup and a restored file", { skip: process.platform === "win32" }, () => {
  const f = path.join(dir(), "rules.json");
  const store = jsonFile(f, { ...opts(), mode: 0o600 });
  store.write({ items: ["a"] });
  store.write({ items: ["b"] });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(fs.statSync(`${f}.bak`).mode & 0o777, 0o600);
  cutInHalf(f);
  jsonFile(f, { ...opts(), mode: 0o600 }).read();
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test("json-store: writeFileAtomic replaces a file whole", () => {
  const f = path.join(dir(), "a", "conversation.json");
  writeFileAtomic(f, "one");
  writeFileAtomic(f, "two");
  assert.equal(fs.readFileSync(f, "utf8"), "two");
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ["conversation.json"]);
});

// Starts a writer script. `exited` is made once, at spawn, so an exit that comes at any time (before "ready", between "ready"
// and the kill, or after it) settles it: a listener added later would miss an exit that already happened and wait forever.
const startWriter = (script: string) => {
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (b) => void (stderr += String(b)));
  const exited = new Promise<number | null>((resolve) => child.once("close", (code) => resolve(code)));
  const ready = Promise.race([
    new Promise<void>((resolve) => child.stdout.once("data", () => resolve())),
    exited.then((code) => {
      throw new Error(`the writer stopped (exit ${code}) before it began saving: ${stderr.trim().slice(0, 500)}`);
    }),
  ]);
  return { child, ready, exited };
};

test("json-store: a process killed while it saves over and over leaves a whole file", async () => {
  const d = dir();
  const f = path.join(d, "state.json");
  const store = jsonFile(f, opts());
  store.write({ items: ["start"] });
  // .mts, not .ts: a package.json with "type": "commonjs" above the temp folder (the owner's PC has one in his user folder)
  // made Node load writer.ts as CommonJS, so the writer died on its import and self_check failed there (2026-12-09).
  // The test puts such a package.json next to it, so every machine runs it the way that PC does.
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ type: "commonjs" }));
  const writer = path.join(d, "writer.mts");
  // A file URL, not a path: on Windows an absolute path ("D:\...") is not a valid import specifier, the writer died at once
  // and the test waited for its "ready" until the Windows job was cancelled 30 minutes later (2026-12-05).
  const lib = pathToFileURL(path.resolve("src/shared/json-store.ts")).href;
  fs.writeFileSync(writer, [
    `import { jsonFile } from ${JSON.stringify(lib)};`,
    `const store = jsonFile(${JSON.stringify(f)}, { indent: 2, parse: (d) => d, empty: () => ({ items: [] }) });`,
    `const big = Array.from({ length: 20000 }, (_, i) => "item number " + i);`,
    `console.log("ready");`,
    `for (let n = 0; ; n++) store.write({ items: [String(n), ...big] });`,
  ].join("\n"));
  const run = startWriter(writer);
  await run.ready;
  await new Promise((r) => setTimeout(r, 300));
  run.child.kill("SIGKILL");
  await run.exited;
  const after = jsonFile(f, opts()).read();
  assert.ok(after.items.length === 1 || after.items.length === 20001, `a whole file (${after.items.length} items)`);
  assert.equal(asides(f).length, 0, "nothing was damaged");
});

test("json-store: a writer that cannot start fails the kill test at once instead of hanging (E-108 follow-up)", async () => {
  const d = dir();
  const writer = path.join(d, "writer.mts");
  fs.writeFileSync(writer, `import { jsonFile } from ${JSON.stringify(pathToFileURL(path.join(d, "missing.ts")).href)};\nconsole.log("ready");\n`);
  const started = Date.now();
  const run = startWriter(writer);
  await assert.rejects(run.ready, /the writer stopped \(exit [1-9]\d*\) before it began saving/);
  assert.notEqual(await run.exited, 0);
  assert.ok(Date.now() - started < 20_000, "it failed fast");
});

test("json-store: a writer that dies after \"ready\" but before the kill still ends the wait (E-108 follow-up)", async () => {
  const d = dir();
  const writer = path.join(d, "writer.mts");
  fs.writeFileSync(writer, `console.log("ready");\nprocess.exit(3);\n`);
  const run = startWriter(writer);
  await run.ready;
  await new Promise((r) => setTimeout(r, 300)); // the writer is gone before the kill, as in the crash this guards against
  run.child.kill("SIGKILL");
  assert.equal(await run.exited, 3);
});
