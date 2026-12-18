// E-417: what the JSON state store (src/shared/json-store.ts) does when its repair steps themselves fail: the damaged
// file cannot be copied aside, the good copy cannot be written back, the damaged file cannot be moved, the backup
// cannot be kept. In each case the store must still give a usable value, say what happened, and never lose the good copy.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JsonFileUnreadable, jsonFile, objectOf } from "../../src/shared/json-store.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-json-repair-"));
type Doc = { items: string[] };
const NOW = 1_765_000_000_000;
const opts = (told: string[], extra: Partial<{ backup: boolean }> = {}) => ({
  indent: 2,
  holds: "items",
  now: () => NOW,
  warn: (d: string) => void told.push(d),
  parse: (data: unknown): Doc => {
    const d = objectOf(data);
    if (!Array.isArray(d.items)) throw new Error("no items");
    return { items: d.items.filter((x): x is string => typeof x === "string") };
  },
  empty: (): Doc => ({ items: [] }),
  ...extra,
});
/** A store with a good backup (["a"]) and a damaged current file. */
function damagedWithBackup(told: string[]) {
  const f = path.join(dir(), "store.json");
  const store = jsonFile(f, opts(told));
  store.write({ items: ["a"] });
  store.write({ items: ["a", "b"] }); // ["a"] is now the backup
  fs.writeFileSync(f, '{"items": ["a", "b"'); // cut off
  return { f, store };
}

test("a damaged file that cannot be copied aside is left as it is, and the good copy is used from memory", () => {
  const told: string[] = [];
  const { f, store } = damagedWithBackup(told);
  fs.mkdirSync(`${f}.corrupt-${NOW}`); // the place for the damaged copy is taken
  assert.deepEqual(store.read(), { items: ["a"] });
  assert.equal(told.length, 1);
  assert.doesNotMatch(told[0]!, /copied to/);
  assert.match(told[0]!, /restored from the last good copy \(store\.json\.bak\), in memory only until the next save\./);
  assert.equal(fs.readFileSync(f, "utf8"), '{"items": ["a", "b"', "the damaged file is not overwritten before it is kept");
  // The next save writes the good value, and the damaged file never becomes the backup.
  store.write({ items: ["a", "c"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")), { items: ["a", "c"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8")), { items: ["a"] });
});

test("a damaged file kept aside whose good copy cannot be written back still gives the good value", () => {
  const told: string[] = [];
  const { f, store } = damagedWithBackup(told);
  fs.mkdirSync(`${f}.${process.pid}.tmp`); // the temporary file of the atomic write cannot be made
  assert.deepEqual(store.read(), { items: ["a"] });
  assert.ok(told[0]!.includes(`; it was copied to ${f}.corrupt-${NOW} and the items were restored`), told[0]);
  assert.match(told[0]!, /in memory only until the next save\.$/);
  assert.equal(fs.readFileSync(`${f}.corrupt-${NOW}`, "utf8"), '{"items": ["a", "b"');
  fs.rmdirSync(`${f}.${process.pid}.tmp`);
});

test("a damaged file with no good copy that cannot be moved aside is not used, and the store starts empty", () => {
  const told: string[] = [];
  const f = path.join(dir(), "store.json");
  fs.writeFileSync(f, "{ not json");
  fs.mkdirSync(`${f}.corrupt-${NOW}`);
  fs.writeFileSync(path.join(`${f}.corrupt-${NOW}`, "taken"), "x"); // a folder with something in it: the move fails
  const store = jsonFile(f, opts(told));
  assert.deepEqual(store.read(), { items: [] });
  assert.equal(told.length, 1);
  assert.match(told[0]!, /could not be moved aside; no good copy was left, so its items are not used\./);
  assert.equal(fs.readFileSync(f, "utf8"), "{ not json", "left where it is for inspection");
});

test("with backups off, a damaged file is moved aside without looking for a .bak", () => {
  const told: string[] = [];
  const f = path.join(dir(), "item.json");
  fs.writeFileSync(`${f}.bak`, JSON.stringify({ items: ["old"] })); // not this store's: backups are off
  fs.writeFileSync(f, "[]");
  const store = jsonFile(f, opts(told, { backup: false }));
  assert.deepEqual(store.read(), { items: [] });
  assert.match(told[0]!, /\(not a JSON object\) and was moved to .*item\.json\.corrupt-/);
  assert.equal(fs.existsSync(f), false);
  store.write({ items: ["new"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8")), { items: ["old"] }, "a store without backups never writes one");
});

test("a backup that cannot be kept never stops the save", () => {
  const told: string[] = [];
  const f = path.join(dir(), "store.json");
  const store = jsonFile(f, opts(told));
  store.write({ items: ["a"] });
  fs.mkdirSync(`${f}.bak`); // the backup's place is taken
  assert.doesNotThrow(() => store.write({ items: ["b"] }));
  assert.deepEqual(store.read(), { items: ["b"] });
  assert.deepEqual(told, []);
});

test("a parse that throws something other than an Error is still reported with its reason", () => {
  const told: string[] = [];
  const f = path.join(dir(), "store.json");
  fs.writeFileSync(f, JSON.stringify({ version: 9 }));
  const store = jsonFile<Doc>(f, { ...opts(told), parse: () => { throw "unknown version"; } }); // eslint-disable-line no-throw-literal
  assert.deepEqual(store.read(), { items: [] });
  assert.match(told[0]!, /store\.json could not be read \(unknown version\)/);
});

test("without a warn function the damaged-file notice goes to stderr as one IMPEX line", () => {
  const f = path.join(dir(), "store.json");
  fs.writeFileSync(f, "{");
  const { warn: _ignored, ...rest } = opts([]);
  const err = mock.method(console, "error", () => {});
  try {
    assert.deepEqual(jsonFile(f, rest).read(), { items: [] });
    assert.equal(err.mock.callCount(), 1);
    assert.match(String(err.mock.calls[0]!.arguments[0]), /^IMPEX: store\.json could not be read \(/);
  } finally {
    err.mock.restore();
  }
});

test("JsonFileUnreadable names the file and the cause, whatever was thrown", () => {
  const withError = new JsonFileUnreadable(path.join("data", "rules.json"), new Error("EBUSY: resource busy"));
  assert.equal(withError.message, "rules.json could not be read (EBUSY: resource busy)");
  assert.equal(withError.name, "JsonFileUnreadable");
  assert.equal(withError.file, path.join("data", "rules.json"));
  assert.equal(new JsonFileUnreadable("notes.json", "held by a scan").message, "notes.json could not be read (held by a scan)");
});
