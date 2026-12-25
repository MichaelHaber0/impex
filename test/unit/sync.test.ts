import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeDocs, syncMemory, syncSoon, syncWordSoon } from "../../src/cli/sync.ts";
import { reloading } from "../../src/memory/reload.ts";
import { createMemoryStore } from "../../src/memory/store.ts";
import { createSafeword } from "../../src/override/safeword.ts";
import { testApp } from "./helpers.ts";

test("sync merges both sides, newer wins; a store reloads when its file changes (ADR-0037)", () => {
  const local = { version: 1, items: [{ id: "a", text: "old", updatedAt: "2026-01-01" }, { id: "b", text: "pc only", updatedAt: "2026-01-02" }] };
  const remote = { version: 1, items: [{ id: "a", text: "new", updatedAt: "2026-02-01" }, { id: "c", text: "server only", updatedAt: "2026-01-03" }] };
  const merged = mergeDocs(local, remote, "items", "id") as { items: Array<{ id: string; text: string }> };
  assert.deepEqual(merged.items.map((i) => i.id + ":" + i.text).sort(), ["a:new", "b:pc only", "c:server only"]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-")), "memory.json");
  const store = reloading(file, () => createMemoryStore(file));
  store.add("first note", "fact" as never);
  assert.equal(store.list().length, 1);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.items.push({ id: "m_x", text: "from the server", kind: "fact", createdAt: "2026-01-01", updatedAt: "2026-01-01" });
  fs.writeFileSync(file, JSON.stringify(data));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(store.list().length, 2);
});

test("memory deletion survives stale replicas, restart and subsequent writes", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-")), "memory.json");
  const first = createMemoryStore(file);
  const { item } = first.add("obsolete note", "fact");
  const stale = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(first.remove(item.id), true);
  const restarted = createMemoryStore(file);
  restarted.add("new note", "fact");
  const current = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [local, remote] of [[stale, current], [current, stale]]) {
    const merged = mergeDocs(local, remote, "items", "id");
    assert.deepEqual(merged.deletedIds, [item.id]);
    fs.writeFileSync(file, JSON.stringify(merged));
    const store = createMemoryStore(file);
    assert.equal(store.get(item.id), undefined);
    assert.deepEqual(store.list().map(({ text }) => text), ["new note"]);
  }
});

// ---- the safeword (ADR-0404) ----------------------------------------------------------------------------------------

/** The PC and the server as two folders on this machine: `ssh` is a script that runs the command right here. */
function twoComputers(t: import("node:test").TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-"));
  const place = (name: string) => { const d = path.join(dir, name); fs.mkdirSync(d); return d; };
  const bin = place("bin"), pc = place("pc"), server = place("server");
  fs.writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\n[ -e '${bin}/down' ] && exit 255\nfor last; do :; done\nexec sh -c "$last"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });
  let at = Date.parse("2026-12-24T20:00:00Z");
  const words = (dataDir: string) => createSafeword({ dataDir, now: () => (at += 1_000), zone: () => "America/New_York", home: dataDir === pc, other: dataDir === pc ? "server" : "pc" });
  const running = new Map([pc, server].map((d) => [d, words(d)]));
  const say = (dataDir: string, text: string) => running.get(dataDir)!.hear(text, "window").act?.() ?? "";
  const target = { host: "x", keyFile: "x", remoteDir: server };
  /** The server cannot be reached from now on, or again. */
  const link = (up: boolean) => (up ? fs.rmSync(path.join(bin, "down")) : fs.writeFileSync(path.join(bin, "down"), ""));
  return { pc, server, say, link, target, on: (d: string) => running.get(d)!, sync: (byHand = false) => syncMemory(pc, target, byHand ? undefined : running.get(pc)) };
}

test("a safeword set on one computer counts on the other after the sync, and so does a removal; only he can read the file", { skip: process.platform === "win32" }, (t) => {
  const x = twoComputers(t);
  x.say(x.server, "set my safeword to Blue7Canoe!");
  assert.match(x.say(x.server, "Blue7Canoe!"), /is set/);
  assert.match(x.sync().join(), /safeword\.json: 1/);
  assert.match(x.say(x.pc, "Blue7Canoe!"), /Full access is open/);
  assert.doesNotMatch(x.say(x.pc, "Green9Lamp?"), /Full access is open/);
  for (const d of [x.pc, x.server]) assert.equal(fs.statSync(path.join(d, "safeword.json")).mode & 0o777, 0o600, d);
  assert.match(x.say(x.pc, "Blue7Canoe! remove my safeword"), /is gone/);
  x.sync();
  assert.match(x.say(x.server, "is my safeword set?"), /no safeword yet/);
});

test("the sync by hand, with no IMPEX running, carries the safeword too, and leaves the server's file alone when nothing changed", { skip: process.platform === "win32" }, (t) => {
  const x = twoComputers(t), file = path.join(x.server, "safeword.json");
  x.sync(true);
  assert.equal(fs.existsSync(file) || fs.existsSync(path.join(x.pc, "safeword.json")), false, "no word anywhere: no file is made");
  x.say(x.pc, "set my safeword to Blue7Canoe!");
  x.say(x.pc, "Blue7Canoe!");
  assert.match(x.sync(true).join(), /safeword\.json: 1/);
  assert.match(x.say(x.server, "Blue7Canoe!"), /Full access is open/);
  x.sync(true);
  const { ino } = fs.statSync(file);
  x.sync(true);
  x.sync();
  assert.equal(fs.statSync(file).ino, ino);
});

test("what he changes about his safeword on the PC is on the server at once, and as soon as the link is back when it was down", { skip: process.platform === "win32" }, async (t) => {
  const x = twoComputers(t);
  t.after(syncWordSoon(x.on(x.pc), x.target, { firstWaitMs: 20 }));
  const until = async (ready: () => boolean) => { for (let i = 0; i < 300; i++) { if (ready()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail("never happened"); };
  const onServer = () => { x.on(x.server).check(); return x.on(x.server); };
  x.say(x.pc, "set my safeword to Blue7Canoe!");
  x.say(x.pc, "Blue7Canoe!");
  await until(() => onServer().isSet());
  assert.match(x.say(x.server, "Blue7Canoe!"), /Full access is open/);
  x.link(false);
  x.say(x.pc, "close full access");
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(onServer().access.until(), "the server cannot know yet");
  x.link(true);
  await until(() => onServer().access.until() === undefined);
  // The server says that there is something new: the PC fetches it.
  x.say(x.server, "Blue7Canoe! remove my safeword");
  assert.equal(x.on(x.pc).isSet(), true);
  assert.equal(x.on(x.pc).refresh(), true);
  await until(() => !x.on(x.pc).isSet());
});

test("a rule he sets reaches the other computer within seconds: one sync for a burst of changes", async (t) => {
  const { app } = testApp({});
  t.after(() => app.close());
  let runs = 0;
  syncSoon(app, () => { runs++; }, 30);
  app.directives.add({ said: "Never post anything before noon", actions: ["posting"] });
  app.directives.add({ said: "Never email anyone before noon", actions: ["email"] });
  assert.equal(runs, 0);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(runs, 1);
});
