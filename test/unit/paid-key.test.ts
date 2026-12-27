// ADR-0401: the key Michael enters for his organization, and the switch of the two paid Claude models. One small file on
// each of his two machines (data/paid-claude.json); the later change wins on both, and of two at once the one that stops.
// The key itself lies there locked: by Windows on the PC, by the password both machines know on the server and on the way.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKeyStore, hideClaudeKeys, isClaudeKey, type KeyStoreOptions } from "../../src/models/paid/key.ts";
import { accountLock, linkLock } from "../../src/models/paid/lock.ts";
import { windowsSealer, type Sealer } from "../../src/secrets/seal.ts";
import { KEY, ORG, OTHER_ORG } from "./claude-wire.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-key-"));
const BOTH = { sonnet: true, opus: true };
const entry = { key: KEY, organization: ORG, models: BOTH };
const KEY2 = KEY.replace("AA", "BB");
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 24, 12);

const LINK = linkLock("the password both machines know");
/** Stands in for Windows: it opens only what was sealed in the same account. Counts how often it is asked. */
function windowsLike(user: string): Sealer & { calls: number; broken: boolean } {
  const s: Sealer & { calls: number; broken: boolean } = { calls: 0, broken: false, protect: (b: Buffer) => { s.calls++; if (s.broken) throw new Error("Windows could not seal"); return Buffer.from(`${user}|${[...b].map((x) => x ^ 0x5a).join(",")}`); },
    unprotect: (b: Buffer) => { s.calls++; const [who, bytes] = b.toString().split("|"); if (s.broken || who !== user) throw new Error("Windows could not open"); return Buffer.from(bytes!.split(",").map((x) => Number(x) ^ 0x5a)); } };
  return s;
}
const store = (over: Partial<KeyStoreOptions> = {}) => {
  const d = dir();
  const file = over.file ?? path.join(d, "paid-claude.json");
  let t = T0;
  const make = (more: Partial<KeyStoreOptions> = {}) => createKeyStore({ file, lock: LINK, now: () => t, ...over, ...more });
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
  assert.equal(s.again().key(), KEY);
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
    createKeyStore({ file: s.file, lock: LINK, now: () => T0 }).enter(entry);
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
    createKeyStore({ file: s.file, lock: LINK, now: () => T0 }).enter(entry);
    assert.throws(() => s.keys.stop("cost"), /disk full/);
    broken = false;
    if (then === "account") assert.equal(s.keys.account(), undefined);
    else s.keys.tellNow("credit");
    assert.equal(s.keys.account(), undefined, then);
    assert.equal(createKeyStore({ file: s.file, lock: LINK, now: () => T0 }).get()!.off, "cost", then);
  }
});

test("paid key: once he switched it on again in another program, a stop that could not be written no longer holds", () => {
  const s = store({ write: () => { throw new Error("disk full"); } });
  const other = createKeyStore({ file: s.file, lock: LINK, now: () => T0 + 1000 });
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
  assert.equal(s.keys.key(), undefined);
  assert.deepEqual(Object.keys(JSON.parse(s.text()) as object), ["v", "rev", "on"], "neither the key, locked or not, nor whose it was");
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

/** A whole file, with some of its fields changed (undefined: left out). */
const whole = (over: Record<string, unknown> = {}, key = KEY): string => {
  const s = store();
  s.keys.enter({ ...entry, key });
  return JSON.stringify({ ...(JSON.parse(s.text()) as object), ...over });
};

test("paid key: a damaged file, or one that is not this file's, is no key", () => {
  for (const text of ["", "\0\0\0", "{", "[]", "null", '"x"', "{}", JSON.stringify({ v: 1, rev: 5, on: true }), whole({ key: undefined }), whole({ key: KEY }), whole({ key: 5 }), whole({ id: undefined }), whole({ id: "x" }),
    whole({ organization: undefined }), whole({ organization: "mine" }), whole({ rev: "5" }), whole({ on: 1 }), whole({ v: 2 }), whole({ on: false, id: undefined })]) {
    const s = store();
    fs.writeFileSync(s.file, text);
    assert.equal(s.keys.account(), undefined, text);
    assert.equal(s.keys.ready(), false, text);
    assert.equal(s.keys.export(), "", text);
    s.keys.enter(entry);
    assert.deepEqual(s.keys.account(), { key: KEY, organization: ORG }, "entered again it works again");
  }
});

test("paid key: a text loses every kind of Claude key in it, and keeps what is only an example", () => {
  for (const kind of ["api03", "admin01", "oat01", "ort01", "usr", "usr01", "svc"]) assert.equal(hideClaudeKeys(`use sk-ant-${kind}-${"aB3_".repeat(12)}, please`), "use [REDACTED], please", kind);
  for (const text of ["export ANTHROPIC_API_KEY=sk-ant-api03-your-key-here", "a key starts with sk-ant-api", "sk-ant-oat01-example"]) assert.equal(hideClaudeKeys(text), text);
});

test("paid key: whatever counts as a key is also taken out of every text, whatever its form", () => {
  const tail = (n: number) => "Ab1_".repeat(120).slice(0, n);
  const forms = [`sk-ant-api03-${tail(95)}`, `sk-ant-api03-${tail(40)}`, `sk-ant-api03-${tail(39)}`, `sk-ant-api03-${tail(25)}`, `sk-ant-api04${tail(95)}`, `sk-ant-api-${tail(95)}`, `sk-ant-api-prod-${tail(95)}`, `sk-ant-api03-${tail(400)}`, `sk-ant-api03-${tail(480)}`, `sk-ant-usr-${tail(60)}`, `sk-ant-usr01-${tail(95)}`, `sk-ant-svc-${tail(50)}.${tail(9)}=`];
  for (const key of forms) assert.ok(!isClaudeKey(key) || !hideClaudeKeys(`my key is ${key} ok`).includes(key), key);
  assert.deepEqual(forms.slice(0, 4).map(isClaudeKey), [true, true, false, false]);
  assert.deepEqual(forms.slice(-3).map(isClaudeKey), [true, true, true]);
  assert.deepEqual(["oat01", "ort01", "sid01", "admin01"].map((k) => isClaudeKey(`sk-ant-${k}-${tail(95)}`)), [false, false, false, false]);
  assert.deepEqual([`${KEY} x`, `x${KEY}`, `sk-ant-api03-${"a".repeat(600)}`].map(isClaudeKey), [false, false, false]);
  assert.equal(hideClaudeKeys(`${KEY} and ${KEY2}`), "[REDACTED] and [REDACTED]");
});

// ---------- the key lies there locked ----------

/** Whether the key, or a good part of it, can be read from this text without opening a lock. */
const readable = (text: string): boolean => {
  const forms = [text, text.replace(/\s/g, ""), [...text].reverse().join(""), ...[...text.matchAll(/[\w+/=-]{24,}/g)].flatMap((m) => [0, 1, 2, 3].map((n) => Buffer.from(m[0].slice(n), "base64").toString("latin1"))), ...[...text.matchAll(/[0-9a-f]{24,}/gi)].map((m) => Buffer.from(m[0], "hex").toString("latin1"))];
  return forms.some((f) => f.includes("sk-ant") || Array.from({ length: KEY.length - 12 }, (_, i) => KEY.slice(i, i + 12)).some((part) => f.includes(part)));
};

test("paid key: neither the file nor what travels shows the key, in no form", () => {
  assert.ok(readable(`x ${Buffer.from(KEY).toString("base64")}`) && readable(Buffer.from(KEY).toString("hex")) && readable([...KEY].reverse().join("")), "the check itself sees it");
  const server = store();
  const pc = store({ lock: accountLock(windowsLike("haber")), link: LINK });
  pc.keys.enter(entry);
  server.keys.merge(pc.keys.export());
  assert.deepEqual([server.keys.key(), pc.keys.key()], [KEY, KEY]);
  for (const text of [pc.text(), server.text(), pc.keys.export(), server.keys.export()]) assert.equal(readable(text), false, text);
});

test("paid key: the file alone opens nowhere else, and a changed one not at all", () => {
  const s = store();
  s.keys.enter(entry);
  const elsewhere = s.again({ lock: linkLock("another password") });
  assert.equal(elsewhere.account(), "locked");
  assert.equal(elsewhere.key(), undefined);
  const pc = store({ lock: accountLock(windowsLike("haber")), link: LINK });
  pc.keys.enter(entry);
  assert.equal(pc.again({ lock: accountLock(windowsLike("somebody else")) }).account(), "locked");
  assert.equal(pc.again({ lock: LINK }).account(), "locked", "one kind of lock does not open the other");
  const d = JSON.parse(s.text()) as { key: string; id: string };
  const cut = d.key.slice(0, -4);
  const turned = `${d.key.slice(0, 30)}${d.key[30] === "A" ? "B" : "A"}${d.key.slice(31)}`;
  const another = store();
  another.keys.enter({ ...entry, key: KEY2 });
  for (const over of [{ key: cut }, { key: turned }, { key: (JSON.parse(another.text()) as { key: string }).key }]) {
    fs.writeFileSync(s.file, JSON.stringify({ ...d, ...over }));
    assert.equal(s.again().account(), "locked", "the lock's text was changed, or is another key's");
  }
});

test("paid key: Windows is asked only when the key is entered, first used, or handed over; never for the switch", () => {
  const win = windowsLike("haber");
  const pc = store({ lock: accountLock(win), link: LINK });
  const server = store();
  const asked = (what: () => unknown) => { const before = win.calls; what(); return win.calls - before; };
  assert.equal(asked(() => pc.keys.enter(entry)), 1);
  assert.equal(asked(() => { for (let i = 0; i < 5; i++) pc.keys.account(); server.keys.merge(pc.keys.export(server.keys.export())); }), 0, "what was just entered need not be opened");
  const later = pc.again();
  const both = () => { later.merge(server.keys.export()); return server.keys.merge(later.export(server.keys.export())); };
  assert.equal(asked(() => { later.get(); later.ready(); both(); }), 0, "a restart, an exchange with nothing new");
  pc.tick(1000);
  assert.equal(asked(() => { later.stop("owner"); assert.equal(both(), true); }), 0, "switched off on the PC");
  assert.deepEqual([server.keys.account(), server.keys.ready()], [undefined, false]);
  server.tick(5000);
  assert.equal(asked(() => { server.keys.enter(entry); both(); }), 0, "switched on again on the server");
  assert.deepEqual(asked(() => assert.deepEqual([later.account(), later.account()], [{ key: KEY, organization: ORG }, { key: KEY, organization: ORG }])), 1, "the first use opens it, the next one does not");
  assert.equal(asked(() => { server.tick(1000); server.keys.enter({ ...entry, key: KEY2 }); both(); }), 1, "another key is locked anew");
  assert.equal(later.key(), KEY2);
});

test("paid key: a computer that can no longer open its key gets it again from the other one, by itself", () => {
  // The password of the link was changed on both: the server's copy was locked with the old one.
  const win = windowsLike("haber");
  const pc = store({ lock: accountLock(win), link: LINK });
  const server = store({ lock: linkLock("the old password") });
  pc.keys.enter(entry);
  server.keys.merge(pc.again({ link: linkLock("the old password") }).export());
  assert.equal(server.keys.key(), KEY);
  const now = server.again({ lock: LINK });
  assert.equal(now.account(), "locked");
  assert.equal(now.ready(), true, "it is still switched on: it only cannot be opened");
  assert.equal(now.merge(pc.keys.export(now.export())), true);
  assert.deepEqual(now.account(), { key: KEY, organization: ORG });
  assert.equal(pc.keys.export(now.export()), "", "and then there is nothing more to hand over");
  // The same the other way: Windows forgot the PC's lock.
  const reset = pc.again({ lock: accountLock(windowsLike("a new account")) });
  assert.equal(reset.account(), "locked");
  assert.equal(reset.merge(now.export()), true);
  assert.deepEqual(reset.account(), { key: KEY, organization: ORG });
  assert.equal(reset.merge(now.export()), false);
});

test("paid key: off holds everywhere, also where the key can be neither opened nor locked", () => {
  const win = windowsLike("haber");
  const pc = store({ lock: accountLock(win), link: LINK });
  pc.keys.enter(entry);
  const server = store({ lock: linkLock("not the PC's password") });
  assert.equal(server.keys.merge(pc.keys.export()), false, "a key it cannot open does not switch it on");
  assert.equal(server.keys.get(), undefined);
  server.keys.enter({ ...entry, key: KEY2 });
  pc.tick(1000);
  pc.keys.stop("owner");
  assert.equal(server.keys.merge(pc.keys.export()), true);
  assert.equal(server.keys.account(), undefined, "but his off does");
  // And back: another key, switched off there, while Windows locks nothing.
  const there = store();
  there.tick(9000);
  there.keys.enter({ ...entry, key: KEY2 });
  there.keys.stop("key");
  pc.keys.enter(entry);
  win.broken = true;
  assert.equal(pc.keys.merge(there.keys.export()), true);
  assert.equal(pc.keys.ready(), false);
  win.broken = false;
  assert.equal(pc.keys.key(), undefined, "the key that could not be locked is not kept");
  const on = store();
  on.tick(20_000);
  on.keys.enter(entry);
  win.broken = true;
  assert.throws(() => pc.keys.merge(on.keys.export()), /could not seal/, "tried again at the next exchange");
  assert.throws(() => pc.keys.enter(entry), /could not seal/);
  assert.equal(pc.keys.ready(), false);
  win.broken = false;
  assert.equal(pc.keys.merge(on.keys.export()), true);
  assert.equal(pc.keys.key(), KEY);
  // A PC that cannot open its own key hands over his off, without the key.
  pc.tick(30_000);
  pc.keys.stop("owner");
  win.broken = true;
  const off = pc.again().export();
  assert.deepEqual([JSON.parse(off).on, JSON.parse(off).key], [false, undefined]);
  assert.equal(on.keys.merge(off), true);
  assert.equal(on.keys.account(), undefined);
});

test("paid key: another key entered on the PC replaces the one the server has", () => {
  const pc = store({ lock: accountLock(windowsLike("haber")), link: LINK });
  const server = store();
  pc.keys.enter(entry);
  server.keys.merge(pc.keys.export());
  pc.tick(1000);
  pc.keys.enter({ ...entry, key: KEY2 });
  assert.equal(server.keys.merge(pc.keys.export(server.keys.export())), true);
  assert.equal(server.keys.key(), KEY2);
  assert.notEqual(LINK.close(KEY), LINK.close(KEY), "the same key never looks the same twice");
});

test("paid key: a computer that cannot open its key takes no older change for it, and no key it cannot open", () => {
  const old = store({ lock: linkLock("a new password") }); // this one it could open
  old.keys.enter(entry);
  const s = store();
  s.tick(1000);
  s.keys.enter({ ...entry, key: KEY2 });
  const later = s.again({ lock: linkLock("a new password") });
  assert.equal(later.account(), "locked");
  const before = s.text();
  assert.equal(later.merge(old.keys.export()), false);
  assert.equal(later.merge(before), false, "the other computer's copy does not open here either");
  assert.equal(s.text(), before);
  s.keys.stop("owner");
  assert.equal(later.key(), undefined);
  const off = s.text();
  assert.equal(later.merge(off), false);
  assert.equal(s.text(), off);
  const far = store({ lock: linkLock("somebody's") });
  far.tick(5000);
  far.keys.enter(entry);
  far.keys.stop("owner");
  assert.equal(s.keys.merge(far.keys.export()), true);
  assert.equal(s.keys.get()!.key, undefined, "his off counts; a text nobody here can open is not kept");
});

test("paid key: Windows itself locks and opens it", { skip: process.platform !== "win32" }, () => {
  const lock = accountLock(windowsSealer()!);
  const closed = lock.close(KEY);
  assert.equal(readable(closed), false);
  assert.equal(lock.open(closed), KEY);
  assert.equal(lock.open(`${closed.slice(0, -8)}AAAAAAAA`), undefined);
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
  assert.equal(server.keys.key(), KEY2);

  server.clock(T0 + 3000);
  server.keys.remove();
  pc.keys.merge(server.keys.export());
  assert.equal(pc.keys.account(), undefined);
  assert.equal(pc.keys.key(), undefined, "removed on one machine is removed on both");
  assert.ok(!/link:|account:/.test(pc.text() + server.text()));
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
  assert.equal(server.keys.key(), KEY2);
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
  assert.deepEqual([a.keys.export(b.keys.export()), b.keys.export(a.keys.export())], ["", ""], "both hold the same change");
});

test("paid key: two different keys entered at the same moment end as the same one on both machines", () => {
  const [a, b] = [store(), store()];
  a.keys.enter(entry);
  b.keys.enter({ ...entry, key: KEY2 });
  const [fromA, fromB] = [a.keys.export(), b.keys.export()];
  assert.notEqual(a.keys.merge(fromB), b.keys.merge(fromA), "one of the two gives way");
  assert.equal(a.keys.key(), b.keys.key());
});

test("paid key: what comes from the other machine is taken only when it is whole", () => {
  const s = store();
  s.keys.enter(entry);
  const later = (over: Record<string, unknown> = {}) => whole({ rev: T0 + DAY, ...over }, KEY2);
  for (const text of ["", "cat: no such file", "{", later({ key: LINK.close("sk-ant-admin01-xxxxxxxxxxxxxxxxxxxxxxxx") }), later({ key: KEY2 }), later({ organization: undefined }), later({ rev: -1 }), later({ rev: 0 }), later({ rev: 1.5 }), later({ v: 2 }), later({ id: "0".repeat(16) })]) {
    assert.equal(s.keys.merge(text), false, text);
  }
  assert.equal(s.keys.key(), KEY);
  assert.equal(s.keys.merge(later()), true);
  assert.equal(s.keys.key(), KEY2);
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
  const server = createKeyStore({ file: path.join(d, "paid-claude.json"), lock: LINK, inbox, now: () => T0 });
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
  assert.equal(server.key(), KEY);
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
  createKeyStore({ file: s.file, lock: LINK, now: () => T0 }).enter(entry);
  assert.equal(s.keys.tellNow("credit"), true);
  assert.equal(s.keys.tellNow("credit"), false);
});
