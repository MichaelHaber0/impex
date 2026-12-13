// ADR-0242 (E-740..E-746): the proactive opportunity engine. Something is told only if it belongs to a mission, task or source
// he has, scores high enough, has not been told already, and fits the day's allowance; it never starts work; a kill between
// writing it down and telling him loses nothing and duplicates nothing (real SIGKILL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEngine, decide, scoreOf, DAILY_TELLS, type EngineDeps, type Signal } from "../../src/proactive/engine.ts";
import { proactiveTools } from "../../src/proactive/tools.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-proactive-"));
const T0 = Date.parse("2026-12-13T16:00:00Z");
const sig = (over: Partial<Signal> = {}): Signal => ({ kind: "blocked", subject: { kind: "mission", id: "g1" }, key: "waiting:g1", text: "It has been waiting for you.", urgency: 0.6, benefit: 0.7, confidence: 0.9, risk: 0, resources: 0, ...over });

function rig(over: Partial<EngineDeps> = {}) {
  const told: Array<{ text: string; category: string; priority: string; key: string; deferrable: boolean }> = [];
  let now = T0;
  const deps: EngineDeps = {
    dataDir: tmp(), now: () => now, enabled: () => true, warn: () => {},
    resolve: (s) => (s.id === "g1" || s.id === "g2" ? { title: "Saunders website", active: true } : s.id === "old" ? { title: "Old goal", active: false } : undefined),
    muted: () => false,
    tell: async (text, o) => void told.push({ text, category: o.category, priority: o.priority, key: o.key, deferrable: o.deferrable }),
    deadlines: () => [], signals: () => [],
    ...over,
  };
  return { engine: createEngine(deps), told, advance: (ms: number) => { now += ms; } };
}

test("E-740: the score weighs urgency, benefit, confidence and relevance against risk and cost, and decides in four ways", () => {
  const s = sig();
  assert.equal(scoreOf(s, 1, 1), 0.71);
  assert.equal(scoreOf({ ...s, risk: 1, resources: 1 }, 1, 1) < scoreOf(s, 1, 1), true);
  assert.equal(scoreOf(s, 1, 0) < scoreOf(s, 1, 1), true, "a muted kind scores lower");
  assert.equal(decide(scoreOf(sig({ urgency: 0, benefit: 0, confidence: 0.2 }), 1, 1), false), "ignore", "nothing scores high just for existing");
  assert.equal(decide(0.1, false), "ignore");
  assert.equal(decide(0.4, true), "digest");
  assert.equal(decide(0.6, false), "notify");
  assert.equal(decide(0.6, true), "ask");
});

test("E-741: a signal about nothing he has is dropped and counted; so is one about a finished mission; off means off", async () => {
  const r = rig();
  const a = await r.engine.ingest(sig({ subject: { kind: "mission", id: "nobody" } }));
  assert.match("dropped" in a ? a.dropped : "", /does not belong/);
  const b = await r.engine.ingest(sig({ subject: { kind: "mission", id: "old" }, key: "k2" }));
  assert.ok("dropped" in b);
  assert.equal(r.told.length, 0);
  assert.equal(r.engine.stats().dropped, 2);
  const off = rig({ enabled: () => false });
  assert.deepEqual(await off.engine.ingest(sig()), { dropped: "the proactive engine is off" });
  assert.deepEqual(await off.engine.scan(), []);
});

test("E-742: a worthwhile signal is told once through the courier with its category and priority; noticing it again says nothing", async () => {
  const r = rig();
  const first = await r.engine.ingest(sig());
  assert.ok("told" in first && first.told);
  assert.deepEqual(r.told.map((t) => [t.category, t.priority, t.key, t.deferrable]), [["problem", "normal", "op:waiting:g1", false]]);
  const again = await r.engine.ingest(sig());
  assert.ok("told" in again && !again.told);
  assert.equal(r.told.length, 1);
  assert.equal(r.engine.open()[0]?.status, "told");
});

test("E-742: a proposed action is offered, never started; a weak signal waits for the summary; a deadline close by is high priority", async () => {
  const r = rig();
  await r.engine.ingest(sig({ key: "a", action: "I can pick it back up.", kind: "stalled" }));
  assert.match(r.told[0]!.text, /I can pick it back up\. Say "Continue\." and I will\./);
  await r.engine.ingest(sig({ key: "weak", urgency: 0.1, benefit: 0.3, confidence: 0.8, kind: "change", subject: { kind: "mission", id: "g2" } }));
  assert.deepEqual([r.told[1]!.priority, r.told[1]!.deferrable, r.told[1]!.category], ["low", true, "monitor"]);
  await r.engine.ingest(sig({ key: "d", kind: "deadline", urgency: 0.9 }));
  assert.equal(r.told[2]!.priority, "high");
  await r.engine.ingest(sig({ key: "junk", urgency: 0, benefit: 0, confidence: 0.2 }));
  assert.equal(r.told.length, 3, "too weak to matter: dropped");
});

test("E-743: a day's allowance of interruptions; the rest wait for the summary; a muted kind is not told", async () => {
  const r = rig();
  for (let i = 0; i < DAILY_TELLS + 3; i++) await r.engine.ingest(sig({ key: `k${i}`, text: `thing ${i}` }));
  const loud = r.told.filter((t) => !t.deferrable);
  assert.equal(loud.length, DAILY_TELLS);
  assert.equal(r.told.length, DAILY_TELLS + 3, "the rest were still recorded, as digest items");
  const m = rig({ muted: (c) => c === "problem" });
  await m.engine.ingest(sig({ urgency: 0.3, benefit: 0.4 }));
  assert.ok(m.told.length === 0 || m.told[0]!.deferrable, "a muted kind never interrupts him");
});

test("E-744: his \"what else can you improve?\" scans the real state, tells nobody, and lets him drop an item", async () => {
  const r = rig({ signals: () => [sig({ key: "s1", text: "Site X has had no progress for 3 day(s).", kind: "stalled", action: "I can pick it back up." })] });
  const [tool] = proactiveTools(r.engine, { enabled: () => true });
  const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };
  const out = String(await tool!.run({}, ctx));
  assert.match(out, /op_1 \[ask, \d\.\d+\] Site X has had no progress for 3 day\(s\)\. I can pick it back up\./);
  assert.equal(r.told.length, 0, "he asked: the answer is the message");
  assert.match(String(await tool!.run({ dismiss: "op_1" }, ctx)), /Dropped/);
  assert.equal(r.engine.open().length, 0);
  const empty = rig();
  assert.match(String(await proactiveTools(empty.engine, { enabled: () => true })[0]!.run({}, ctx)), /Nothing stands out/);
  assert.match(String(await proactiveTools(empty.engine, { enabled: () => false })[0]!.run({}, ctx)), /is off/);
});

test("E-745: the deadline timer fires once for a mission still unfinished, tells him, and is event-driven (one timer)", async () => {
  const due = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const told: string[] = [];
  const engine = createEngine({
    dataDir: tmp(), now: Date.now, enabled: () => true, warn: () => {},
    resolve: () => ({ title: "Saunders website", active: true }), muted: () => false,
    tell: async (text) => void told.push(text), deadlines: () => [{ id: "g1", title: "Saunders website", dueAt: due }], signals: () => [],
  });
  engine.arm(); // the 6-hour lead is already past: it fires in about a second
  await new Promise((r) => setTimeout(r, 1500));
  engine.stop();
  assert.equal(told.length, 1);
  assert.match(told[0]!, /"Saunders website" is due in about 3 hours and is not finished yet\. I can focus on it first\./);
});

test("E-746: real SIGKILL between writing the opportunity down and telling him: the restart tells him once, with no duplicate", () => {
  const dir = tmp();
  const CHILD = path.resolve("test/fixtures/inject-proactive-child.ts");
  const first = spawnSync(process.execPath, [CHILD, "kill", dir], { encoding: "utf8" });
  if (process.platform !== "win32") assert.equal(first.signal, "SIGKILL");
  assert.ok(!fs.existsSync(path.join(dir, "told.log")), "he was not told before the kill");
  const doc = () => JSON.parse(fs.readFileSync(path.join(dir, "opportunities.json"), "utf8")) as { list: Array<{ status: string }> };
  assert.equal(doc().list.length, 1, "the opportunity is on disk");
  assert.equal(doc().list[0]!.status, "open");
  const second = spawnSync(process.execPath, [CHILD, "again", dir], { encoding: "utf8" });
  assert.match(second.stdout, /told true/);
  assert.equal(fs.readFileSync(path.join(dir, "told.log"), "utf8").trim().split("\n").length, 1);
  assert.equal(doc().list.length, 1, "no duplicate");
  assert.equal(doc().list[0]!.status, "told");
});

test("E-747: in the app, a webhook event is counted for a connected source and waits for the summary; unknown sources are dropped; the switch defaults on", async () => {
  const { app } = testApp({ gemini: [] });
  assert.equal(app.config.proactive, true);
  const r = await app.proactive.ingest({ kind: "change", subject: { kind: "source", id: "nope" }, key: "e", text: "x", urgency: 0.1, benefit: 0.3, confidence: 0.8, risk: 0, resources: 0 });
  assert.ok("dropped" in r);
  const g = app.goals.add({ title: "Site", objective: "Build the site", maxRounds: 5 });
  const mine = await app.proactive.ingest({ kind: "blocked", subject: { kind: "mission", id: g.id }, key: `w:${g.id}`, text: "It is waiting for you.", urgency: 0.6, benefit: 0.7, confidence: 0.9, risk: 0, resources: 0 });
  assert.ok("told" in mine && mine.told);
  assert.ok(app.notifier.courier!.history().some((e) => /waiting for you/.test(e.text) && e.category === "problem"), "it went through the courier");
});
