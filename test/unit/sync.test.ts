import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeDocs, syncMemory, syncSoon } from "../../src/cli/sync.ts";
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
  fs.writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n', { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });
  let at = Date.parse("2026-12-24T20:00:00Z");
  const words = (dataDir: string) => createSafeword({ dataDir, now: () => (at += 1_000), zone: () => "America/New_York", home: dataDir === pc });
  const running = new Map([pc, server].map((d) => [d, words(d)]));
  const say = (dataDir: string, text: string) => running.get(dataDir)!.hear(text, "window").act?.() ?? "";
  return { pc, server, say, sync: () => syncMemory(pc, { host: "x", keyFile: "x", remoteDir: server }) };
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

test("a rule or a safeword he sets reaches the other computer within seconds: one sync for a burst of changes", async (t) => {
  const { app } = testApp({});
  t.after(() => app.close());
  let runs = 0;
  syncSoon(app, () => { runs++; }, 30);
  app.safeword.hear("set my safeword to Blue7Canoe!", "window").act?.();
  app.safeword.hear("Blue7Canoe!", "window").act?.();
  app.directives.add({ said: "Never email anyone before noon", actions: ["email"] });
  assert.equal(runs, 0);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(runs, 1);
});
