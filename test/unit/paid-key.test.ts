// ADR-0401: the key Michael enters for his organization, and the switch of the two paid Claude models. One small file on
// each of his two machines (data/paid-claude.json); the later change wins on both, and of two at once the one that stops.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKeyStore, hideClaudeKeys, type KeyStoreOptions } from "../../src/models/paid/key.ts";
import { KEY, ORG, OTHER_ORG } from "./claude-wire.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-key-"));
const BOTH = { sonnet: true, opus: true };
const entry = { key: KEY, organization: ORG, models: BOTH };
const KEY2 = KEY.replace("AA", "BB");
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 24, 12);

const store = (over: Partial<KeyStoreOptions> = {}) => {
  const d = dir();
  const file = over.file ?? path.join(d, "paid-claude.json");
  let t = T0;
  const make = (more: Partial<KeyStoreOptions> = {}) => createKeyStore({ file, now: () => t, ...over, ...more });
  return { d, file, keys: make(), again: make, clock: (ms: number) => void (t = ms), tick: (ms: number) => void (t += ms), text: () => fs.readFileSync(file, "utf8") };
};

test("paid key: nothing entered means no key, and asking writes nothing", () => {
  const s = store();
  assert.equal(s.keys.get(), undefined);
  assert.equal(s.keys.account(), undefined);
  assert.equal(s.keys.export(), "");
  assert.equal(fs.existsSync(s.file), false);
});

test("paid key: once entered it is used, also after a restart, and only this user can read the file", () => {
  const s = store();
  s.keys.enter(entry);
  assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG });
  assert.deepEqual(s.again().account(), { key: KEY, organization: ORG });
  assert.deepEqual(s.again().get()!.models, BOTH);
  if (process.platform !== "win32") assert.equal(fs.statSync(s.file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(s.d), ["paid-claude.json"], "no second copy of the key is left beside it");
});

test("paid key: switched off keeps the key and uses nothing; switched on it goes on", () => {
  const s = store();
  s.keys.enter(entry);
  s.keys.stop("owner");
  assert.equal(s.keys.account(), undefined);
  assert.equal(s.again().get()!.off, "owner");
  assert.equal(s.again().get()!.key, KEY);
  s.keys.enter(entry);
  assert.deepEqual(s.again().account(), { key: KEY, organization: ORG });
  assert.equal(s.keys.get()!.off, undefined);
});

test("paid key: an alarm switches it off for good, says why, and only he switches it on again", () => {
  const s = store();
  s.keys.enter(entry);
  s.keys.stop("organization");
  assert.equal(s.keys.account(), undefined);
  s.tick(30 * DAY);
  assert.equal(s.again().account(), undefined);
  for (const why of ["key", "owner"] as const) s.keys.stop(why);
  assert.equal(s.again().get()!.off, "organization", "the first reason stays");
  s.keys.enter(entry);
  assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG });
});

test("paid key: a stop that cannot be written down says so, and holds in this program all the same", () => {
  for (const why of ["owner", "cost"] as const) {
    const s = store({ write: () => { throw new Error("disk full"); } });
    createKeyStore({ file: s.file, now: () => T0 }).enter(entry);
    assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG });
    assert.throws(() => s.keys.stop(why), /disk full/);
    assert.equal(s.keys.account(), undefined);
    assert.deepEqual([s.keys.get()!.on, s.keys.get()!.off], [false, why]);
  }
});

test("paid key: a key that cannot be written down is not used, not even in this program", () => {
  const s = store({ write: () => { throw new Error("disk full"); } });
  assert.throws(() => s.keys.enter(entry), /disk full/);
  assert.equal(s.keys.account(), undefined);
});

test("paid key: a stop that could not be written at first is written as soon as it can be, and nothing undoes it before", () => {
  for (const then of ["account", "tellNow"] as const) {
    let broken = true;
    const s = store({ write: (file, text) => { if (broken) throw new Error("disk full"); fs.writeFileSync(file, text); } });
    createKeyStore({ file: s.file, now: () => T0 }).enter(entry);
    assert.throws(() => s.keys.stop("cost"), /disk full/);
    broken = false;
    if (then === "account") assert.equal(s.keys.account(), undefined);
    else s.keys.tellNow("credit");
    assert.equal(s.keys.account(), undefined, then);
    assert.equal(createKeyStore({ file: s.file, now: () => T0 }).get()!.off, "cost", then);
  }
});

test("paid key: once he switched it on again in another program, a stop that could not be written no longer holds", () => {
  const s = store({ write: () => { throw new Error("disk full"); } });
  const other = createKeyStore({ file: s.file, now: () => T0 + 1000 });
  other.enter(entry);
  assert.throws(() => s.keys.stop("cost"), /disk full/);
  assert.equal(s.keys.account(), undefined);
  other.enter({ ...entry, key: KEY2 });
  other.enter(entry);
  assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG });
});

test("paid key: removed means the key is nowhere in the file any more", () => {
  const s = store();
  s.keys.enter(entry);
  s.keys.remove();
  assert.equal(s.keys.account(), undefined);
  assert.equal(s.keys.get()!.key, undefined);
  assert.ok(!s.text().includes("sk-ant"));
  const text = s.text();
  s.keys.stop("owner");
  assert.equal(s.text(), text, "there is nothing left to switch off");
});

test("paid key: another program's change counts at once", () => {
  const s = store();
  const other = s.again();
  s.keys.enter(entry);
  assert.deepEqual(other.account(), { key: KEY, organization: ORG });
  s.tick(1000);
  other.stop("owner");
  assert.equal(s.keys.account(), undefined);
});

test("paid key: a file that is gone is no key any more; while one cannot be read, what this program did last holds", () => {
  const s = store();
  const unreadable = () => { fs.rmSync(s.file); fs.mkdirSync(s.file); }; // there, but not to be read, as for a moment on Windows
  s.keys.enter(entry);
  unreadable();
  assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG });
  assert.equal(s.again().account(), undefined, "a program that never read it has no key");
  fs.rmdirSync(s.file);
  assert.equal(s.keys.account(), undefined);
  s.keys.enter(entry);
  assert.ok(s.keys.account());
  s.keys.stop("owner");
  unreadable();
  assert.equal(s.keys.account(), undefined, "off is off");
});

test("paid key: a damaged file, or one that is not this file's, is no key", () => {
  for (const text of ["", "\0\0\0", "{", "[]", "null", '"x"', "{}", JSON.stringify({ v: 1, rev: 5, on: true }), JSON.stringify({ v: 1, rev: 5, on: true, key: "sk-ant-oat01-somebody-signed-in-xxxxxxxxxxxx", organization: ORG }),
    JSON.stringify({ v: 1, rev: 5, on: true, key: KEY }), JSON.stringify({ v: 1, rev: 5, on: true, key: KEY, organization: "mine" }), JSON.stringify({ v: 1, rev: "5", on: true, key: KEY, organization: ORG }), JSON.stringify({ v: 1, rev: 5, on: 1, key: KEY, organization: ORG })]) {
    const s = store();
    fs.writeFileSync(s.file, text);
    assert.equal(s.keys.account(), undefined, text);
    assert.equal(s.keys.export(), "", text);
    s.keys.enter(entry);
    assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG }, "entered again it works again");
  }
});

test("paid key: a text loses every kind of Claude key in it, and keeps what is only an example", () => {
  for (const kind of ["api03", "admin01", "oat01", "ort01"]) assert.equal(hideClaudeKeys(`use sk-ant-${kind}-${"aB3_".repeat(12)}, please`), "use [REDACTED], please", kind);
  for (const text of ["export ANTHROPIC_API_KEY=sk-ant-api03-your-key-here", "a key starts with sk-ant-api", "sk-ant-oat01-example"]) assert.equal(hideClaudeKeys(text), text);
});

// ---------- the PC and the server hold the same key ----------

test("paid key: the later change wins on both machines, whichever made it", () => {
  const pc = store();
  const server = store();
  pc.keys.enter(entry);
  assert.equal(server.keys.merge(pc.keys.export()), true);
  assert.deepEqual(server.keys.account(), { key: KEY, organization: ORG });
  assert.equal(server.keys.merge(pc.keys.export()), false, "nothing new");

  server.clock(T0 + 1000);
  server.keys.stop("owner");
  assert.equal(server.keys.merge(pc.keys.export()), false, "an older word changes nothing");
  assert.equal(pc.keys.merge(server.keys.export()), true);
  assert.equal(pc.keys.account(), undefined);

  pc.clock(T0 + 2000);
  pc.keys.enter({ ...entry, key: KEY2 });
  server.keys.merge(pc.keys.export());
  assert.equal(server.keys.account()!.key, KEY2);

  server.clock(T0 + 3000);
  server.keys.remove();
  pc.keys.merge(server.keys.export());
  assert.equal(pc.keys.account(), undefined);
  assert.ok(!pc.text().includes("sk-ant"), "removed on one machine is removed on both");
});

test("paid key: a clock that is behind does not lose a change made after the other machine's", () => {
  const pc = store();
  const server = store();
  pc.clock(T0 + 10 * DAY);
  pc.keys.enter(entry);
  server.keys.merge(pc.keys.export());
  server.keys.stop("owner"); // the server's clock is ten days behind
  assert.equal(pc.keys.merge(server.keys.export()), true);
  assert.equal(pc.keys.account(), undefined);
});

test("paid key: a key entered on a machine that lost its file is not removed by what the other one still remembers", () => {
  const pc = store();
  const server = store();
  pc.keys.enter(entry);
  pc.tick(1000);
  pc.keys.remove();
  server.keys.merge(pc.keys.export());
  fs.rmSync(pc.file);
  pc.tick(DAY);
  pc.keys.enter({ ...entry, key: KEY2 });
  assert.equal(pc.keys.merge(server.keys.export()), false);
  assert.equal(server.keys.merge(pc.keys.export()), true);
  assert.equal(server.keys.account()!.key, KEY2);
});

test("paid key: of two changes made at the same moment the one that stops wins, on both machines", () => {
  const [a, b] = [store(), store()];
  a.keys.enter(entry);
  b.keys.merge(a.keys.export());
  a.keys.enter({ ...entry, key: KEY2 });
  b.keys.stop("cost");
  const [fromA, fromB] = [a.keys.export(), b.keys.export()];
  a.keys.merge(fromB);
  b.keys.merge(fromA);
  assert.equal(a.keys.account(), undefined);
  assert.equal(b.keys.account(), undefined);
  assert.equal(a.keys.export(), b.keys.export());
});

test("paid key: two different keys entered at the same moment end as the same one on both machines", () => {
  const [a, b] = [store(), store()];
  a.keys.enter(entry);
  b.keys.enter({ ...entry, key: KEY2 });
  const [fromA, fromB] = [a.keys.export(), b.keys.export()];
  assert.notEqual(a.keys.merge(fromB), b.keys.merge(fromA), "one of the two gives way");
  assert.equal(a.keys.account()!.key, b.keys.account()!.key);
});

test("paid key: what comes from the other machine is taken only when it is whole", () => {
  const s = store();
  s.keys.enter(entry);
  const later = { v: 1, rev: T0 + DAY, on: true, key: KEY2, organization: ORG };
  for (const text of ["", "cat: no such file", "{", JSON.stringify({ ...later, key: "sk-ant-admin01-xxxxxxxxxxxxxxxxxxxxxxxx" }), JSON.stringify({ ...later, organization: undefined }), JSON.stringify({ ...later, rev: -1 }), JSON.stringify({ ...later, rev: 0 }), JSON.stringify({ ...later, rev: 1.5 }), JSON.stringify({ ...later, v: 2 })]) {
    assert.equal(s.keys.merge(text), false, text);
  }
  assert.equal(s.keys.account()!.key, KEY);
  assert.equal(s.keys.merge(JSON.stringify(later)), true);
  assert.equal(s.keys.account()!.key, KEY2);
});

test("paid key: only what the other machine lacks is handed over", () => {
  const pc = store();
  const server = store();
  pc.keys.enter(entry);
  assert.equal(pc.keys.export(server.keys.export()), pc.keys.export());
  server.keys.merge(pc.keys.export());
  assert.equal(pc.keys.export(server.keys.export()), "");
  server.tick(1000);
  server.keys.stop("owner");
  assert.equal(pc.keys.export(server.keys.export()), "", "the server's is newer");
  assert.notEqual(server.keys.export(pc.keys.export()), "");
});

test("paid key: the server takes in what the PC left for it, once, and does not keep a second copy of the key", () => {
  const pc = store();
  const d = dir();
  const inbox = path.join(d, "paid-claude.peer.json");
  const server = createKeyStore({ file: path.join(d, "paid-claude.json"), inbox, now: () => T0 });
  pc.keys.enter(entry);
  fs.writeFileSync(inbox, pc.keys.export());
  assert.deepEqual(server.account(), { key: KEY, organization: ORG });
  assert.equal(fs.existsSync(inbox), false);
  server.stop("owner");
  fs.writeFileSync(inbox, pc.keys.export());
  assert.equal(server.account(), undefined, "an older word of the PC does not switch it on again");
  assert.equal(fs.existsSync(inbox), false);
  fs.writeFileSync(inbox, "{ half a fi");
  assert.equal(server.account(), undefined);
  assert.equal(server.get()!.key, KEY);
});

// ---------- he is told once ----------

test("paid key: a problem is told once a week at most, also across restarts, and anew after he changed something", () => {
  const s = store();
  s.keys.enter(entry);
  assert.equal(s.keys.tellNow("credit"), true);
  assert.equal(s.keys.tellNow("credit"), false);
  assert.equal(s.again().tellNow("credit"), false);
  assert.equal(s.keys.tellNow("lifetime"), true, "another problem is another message");
  s.tick(7 * DAY - 1);
  assert.equal(s.keys.tellNow("credit"), false);
  s.tick(1);
  assert.equal(s.keys.tellNow("credit"), true);
  assert.equal(s.keys.tellNow("lifetime"), false, "what is over for good is said once");
  s.keys.stop("owner");
  assert.equal(s.keys.tellNow("credit"), false, "switched off, there is nothing new to hear");
  s.keys.enter(entry);
  assert.equal(s.keys.tellNow("credit"), true);
});

test("paid key: a clock that was set back does not silence a message for good", () => {
  const s = store();
  s.clock(T0 + 365 * DAY); // the computer started with a wrong date
  s.keys.enter(entry);
  assert.equal(s.keys.tellNow("credit"), true);
  s.clock(T0);
  assert.equal(s.keys.tellNow("credit"), true);
});

test("paid key: what he was told stays on this machine, and a change from the other one does not forget it", () => {
  const pc = store();
  const server = store();
  pc.keys.enter(entry);
  server.keys.merge(pc.keys.export());
  assert.equal(pc.keys.tellNow("credit"), true);
  assert.ok(!pc.keys.export().includes("credit"));
  assert.equal(pc.keys.export(server.keys.export()), "", "being told is not a change");
  server.tick(1000);
  server.keys.stop("owner");
  pc.keys.merge(server.keys.export());
  assert.equal(pc.keys.tellNow("credit"), false);
  server.tick(1000);
  server.keys.enter(entry);
  pc.keys.merge(server.keys.export());
  assert.equal(pc.keys.tellNow("credit"), true, "he switched it on again there, so he hears it anew here too");
});

test("paid key: a message about a problem never depends on the file being writable", () => {
  const s = store({ write: () => { throw new Error("disk full"); } });
  createKeyStore({ file: s.file, now: () => T0 }).enter(entry);
  assert.equal(s.keys.tellNow("credit"), true);
  assert.equal(s.keys.tellNow("credit"), false);
});
