// Missions (ADR-0241, E-710..E-716): the twelve states read from facts, pause and cancel that stop a running session at once,
// goals that work side by side without sharing context, and the text IMPEX sends when a held-up goal is working again.
// The model is a fake; the goal worker, store, notifier and courier are the real ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../../src/app.ts";
import { describeGoal } from "../../src/goals/tools.ts";
import { runGoalRound, runGoals } from "../../src/goals/worker.ts";
import { createGoalStore, type Goal } from "../../src/goals/store.ts";
import { MISSION_STATES, missionState, nextPhase } from "../../src/missions/state.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { opsSnapshot } from "../../src/ops/snapshot.ts";
import { testApp, testConfig } from "./helpers.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const goal = (patch: Partial<Goal> = {}): Goal => ({
  id: "g_00000001", title: "Site", objective: "Build the site", status: "active", createdAt: iso(NOW - 3_600_000), updatedAt: iso(NOW), rounds: 1, maxRounds: 100, costUsd: 0, notes: "",
  nextRunAt: iso(NOW), errors: 0, ...patch,
});

test("E-710: every one of the twelve states is read from a fact, never stored as a claim", () => {
  const f = { now: NOW };
  const seen = new Set<string>();
  const state = (g: Goal, facts: { now: number; halted?: boolean; asking?: boolean } = f) => { const s = missionState(g, facts).state; seen.add(s); return s; };
  assert.equal(state(goal({ rounds: 0 })), "queued");
  assert.equal(state(goal({ rounds: 0, nextRunAt: iso(NOW + 3_600_000) })), "scheduled");
  assert.equal(state(goal({ running: { round: 2, startedAt: iso(NOW), pid: 1 }, phase: "researching" })), "researching");
  assert.equal(state(goal({ running: { round: 1, startedAt: iso(NOW), pid: 1 }, phase: "planning" })), "planning");
  assert.equal(state(goal({ running: { round: 2, startedAt: iso(NOW), pid: 1 } })), "executing");
  assert.equal(state(goal({ running: { round: 2, startedAt: iso(NOW), pid: 1 }, phase: "testing" })), "testing");
  assert.equal(state(goal({ running: { round: 2, startedAt: iso(NOW), pid: 1 }, phase: "improving" })), "improving");
  assert.equal(state(goal({ status: "blocked", needs: "I need the logo file." })), "waiting_for_authorization");
  assert.equal(state(goal(), { now: NOW, asking: true }), "waiting_for_authorization");
  assert.equal(state(goal({ status: "blocked", needs: "It used all 100 work sessions without finishing." })), "temporarily_blocked");
  assert.equal(state(goal({ paused: { at: iso(NOW) } })), "temporarily_blocked");
  assert.equal(state(goal(), { now: NOW, halted: true }), "temporarily_blocked");
  assert.equal(state(goal({ faultSince: iso(NOW - 600_000) })), "temporarily_blocked");
  assert.equal(state(goal({ status: "done" })), "completed");
  assert.equal(state(goal({ status: "failed", needs: "no model" })), "failed");
  assert.equal(state(goal({ status: "cancelled" })), "cancelled");
  assert.deepEqual([...seen].sort(), [...MISSION_STATES].sort(), "all twelve were reached");
});

test("E-710: a session that is not running never reads as researching, planning, testing or improving", () => {
  for (const phase of ["researching", "planning", "testing", "improving"] as const) {
    const s = missionState(goal({ phase }), { now: NOW }).state;
    assert.equal(s, "executing", `${phase} while idle read as ${s}`);
  }
});

test("E-711: the phase follows the tools a session really uses; a repair after a failed check is improving", () => {
  let p = nextPhase(undefined, { tool: "web_search", ok: true }, false);
  assert.equal(p.phase, "researching");
  p = nextPhase(p.phase, { tool: "write_file", ok: true }, p.failedCheck);
  assert.equal(p.phase, "executing");
  p = nextPhase(p.phase, { tool: "run_checks", ok: false }, p.failedCheck);
  assert.deepEqual([p.phase, p.failedCheck], ["testing", true]);
  p = nextPhase(p.phase, { tool: "edit_code", ok: true }, p.failedCheck);
  assert.equal(p.phase, "improving");
  p = nextPhase(p.phase, { tool: "run_checks", ok: true }, p.failedCheck);
  assert.deepEqual([p.phase, p.failedCheck], ["testing", false]);
  assert.equal(nextPhase("executing", { tool: "web_search", ok: true }, false).phase, "executing", "a lookup in the middle of building is still building");
});

test("E-711: describeGoal adds the twelve-state word and the due date after the plain status (old format kept)", () => {
  const text = describeGoal(goal({ rounds: 0, dueAt: iso(NOW + 86_400_000) }), NOW);
  assert.match(text, /\(active, session 0\/100, \$0\.00, queued, due 2026-12-15\)/);
});

test("E-712: pausing a goal while a session runs stops that session now; resuming carries it on; nothing starts while paused", async () => {
  const { app } = testApp({ groq: [{ delayMs: 600_000, then: { reply: "late" } }, { reply: "All done.\nGOAL: continue" }] }, { IMPEX_MODEL_ORDER: "groq" });
  const g = app.goals.add({ title: "Slow job", objective: "Work for a very long time on the report", maxRounds: 5 });
  const ac = new AbortController();
  const run = runGoalRound(app, g, { signal: ac.signal, restMs: 1 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(app.goals.get(g.id)!.running?.round, 1, "a session is running");
  const t0 = Date.now();
  app.goals.pause(g.id);
  await run;
  assert.ok(Date.now() - t0 < 2000, `stopped at once, not at the watchdog (${Date.now() - t0} ms)`);
  const after = app.goals.get(g.id)!;
  assert.equal(after.running, undefined);
  assert.equal(after.status, "active");
  assert.ok(after.paused);
  assert.equal(after.cutOff?.reason, "stopped", "the cut session is carried on after the resume");
  assert.equal(app.goals.due().length, 0, "a paused goal is never due");
  assert.equal(missionState(after, { now: Date.now() }).why, "paused by you");
  app.goals.resume(g.id);
  assert.equal(app.goals.get(g.id)!.paused, undefined);
  assert.equal(app.goals.due().length, 1);
});

test("E-712: cancelling a running goal stops its session at once and nothing carries on", async () => {
  const { app } = testApp({ groq: [{ delayMs: 600_000, then: { reply: "late" } }] }, { IMPEX_MODEL_ORDER: "groq" });
  const g = app.goals.add({ title: "Doomed", objective: "Do a very long piece of work for the report", maxRounds: 5 });
  const run = runGoalRound(app, g, { signal: new AbortController().signal });
  await new Promise((r) => setTimeout(r, 50));
  const t0 = Date.now();
  app.goals.update(g.id, { status: "cancelled" });
  await run;
  assert.ok(Date.now() - t0 < 2000);
  const after = app.goals.get(g.id)!;
  assert.equal(after.status, "cancelled");
  assert.equal(after.running, undefined);
  assert.equal(after.cutOff, undefined, "a cancelled goal has nothing to carry on");
  assert.equal(app.goals.due().length, 0);
});

class SlowEcho extends FakeProvider {
  inFlight = 0;
  maxInFlight = 0;
  readonly seen: Array<{ goal: string; text: string }> = [];
  constructor() { super("gemini", []); }
  override async complete(req: AdapterRequest): Promise<AdapterResult> {
    const all = req.messages.map((m) => m.text).join("\n");
    const id = /Background goal \[(g_[0-9a-f]{8})\]/.exec(all)?.[1] ?? "?";
    this.seen.push({ goal: id, text: all });
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((r) => setTimeout(r, 150));
    this.inFlight--;
    return { text: `Progress on ${id}.\nGOAL: continue`, model: req.model.id, stopReason: "end", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, native: [{ type: "text", text: "x" }] };
  }
}

test("E-713: with concurrency 2, two unrelated goals work at the same moment and neither sees the other's objective", async () => {
  const echo = new SlowEcho();
  const config = testConfig({ IMPEX_GOAL_CONCURRENCY: "2", IMPEX_MODEL_ORDER: "gemini" });
  const app = createApp(config, { adapters: [echo], stderr: { write: () => {} }, sleep: async () => {} });
  const a = app.goals.add({ title: "Bakery site", objective: "Build the website for the bakery with a menu page", maxRounds: 3 });
  const b = app.goals.add({ title: "Tax research", objective: "Research the quarterly tax deadlines for LLCs in Ohio", maxRounds: 3 });
  const ac = new AbortController();
  const started = Date.now();
  const worker = runGoals(app, { signal: ac.signal, everyMs: 20, restMs: 60_000 });
  while (echo.seen.length < 2 && Date.now() - started < 8000) await new Promise((r) => setTimeout(r, 20));
  ac.abort();
  await worker;
  assert.equal(echo.maxInFlight, 2, "both goals were inside a model call at the same time");
  const forA = echo.seen.filter((s) => s.goal === a.id), forB = echo.seen.filter((s) => s.goal === b.id);
  assert.ok(forA.length >= 1 && forB.length >= 1);
  for (const s of forA) assert.ok(!/Ohio|tax deadlines/i.test(s.text), "the bakery goal never saw the tax goal's text");
  for (const s of forB) assert.ok(!/bakery|menu page/i.test(s.text), "the tax goal never saw the bakery goal's text");
  assert.notEqual(app.goals.get(a.id)!.sessionId, app.goals.get(b.id)!.sessionId, "each goal has a conversation of its own");
  app.close();
});

test("E-713: the default is one goal at a time, as before", async () => {
  const echo = new SlowEcho();
  const app = createApp(testConfig({ IMPEX_MODEL_ORDER: "gemini" }), { adapters: [echo], stderr: { write: () => {} }, sleep: async () => {} });
  app.goals.add({ title: "One", objective: "Do the first piece of long work please", maxRounds: 3 });
  app.goals.add({ title: "Two", objective: "Do the second piece of long work please", maxRounds: 3 });
  const ac = new AbortController();
  const worker = runGoals(app, { signal: ac.signal, everyMs: 20, restMs: 60_000 });
  const t0 = Date.now();
  while (echo.seen.length < 2 && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 20));
  ac.abort();
  await worker;
  assert.equal(echo.maxInFlight, 1);
  app.close();
});

test("E-714: a goal held up by a fault for an hour or more tells him once when it is working again", async () => {
  const { app } = testApp({ groq: [{ reply: "Back on it.\nGOAL: continue" }] }, { IMPEX_MODEL_ORDER: "groq" });
  const g = app.goals.add({ title: "Weekly report", objective: "Build the weekly sales report from the sheets", maxRounds: 5 });
  app.goals.update(g.id, { faultSince: new Date(Date.now() - 3 * 3_600_000).toISOString(), errors: 3 });
  await runGoalRound(app, app.goals.get(g.id)!, { signal: new AbortController().signal, restMs: 1 });
  const e = app.notifier.courier!.history(10).find((x) => x.category === "resolved");
  assert.ok(e, "a resolved notice was recorded");
  assert.equal(e!.missionId, g.id);
  assert.match(e!.text, /held up for about 3 hours/);
  assert.equal(app.goals.get(g.id)!.faultSince, undefined);
  app.close();
});

test("E-714: a goal that was not held up says nothing extra, and its finish carries the mission id for 'continue'", async () => {
  const { app } = testApp({ groq: [{ reply: "Needs a file.\nGOAL: blocked - I need the logo file" }] }, { IMPEX_MODEL_ORDER: "groq" });
  const g = app.goals.add({ title: "Brand kit", objective: "Build the brand kit for the new bakery", maxRounds: 5 });
  await runGoalRound(app, g, { signal: new AbortController().signal });
  const hist = app.notifier.courier!.history(10);
  assert.equal(hist.filter((x) => x.category === "resolved").length, 0);
  const needs = hist.find((x) => x.title?.startsWith("Goal needs you"));
  assert.ok(needs && needs.missionId === g.id && needs.priority === "high");
  assert.match(app.notifier.followUp("continue") ?? "", new RegExp(g.id));
  app.close();
});

test("E-715: a goal that stops carries what it already finished in the message, not only the failure", async () => {
  const { stoppedText } = await import("../../src/goals/worker.ts");
  const text = stoppedText({ id: "g_00000009", title: "Site", notes: "Pages 1 to 4 are built and tested; the checkout is left.", rounds: 3 }, "No model was available for a day.");
  assert.match(text, /No model was available for a day/);
  assert.match(text, /Pages 1 to 4 are built and tested/);
  assert.match(text, /resume goal g_00000009/);
});

test("E-716: the ops view shows each mission's real state and how long until its due date", async () => {
  const { buildSnapshot } = await import("../../src/ops/snapshot.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ms-"));
  const store = createGoalStore(path.join(dir, "goals.json"), () => NOW);
  const g = store.add({ title: "Launch", objective: "Prepare the launch plan", maxRounds: 5, dueAt: iso(NOW + 48 * 3_600_000) });
  store.update(g.id, { running: { round: 1, startedAt: iso(NOW), pid: 1 }, phase: "researching" });
  const snap = (halted: boolean) => buildSnapshot({ now: NOW, halt: { halted }, goals: store.list(), jobs: [], tasks: [], todayUsd: 0, dailyBudgetUsd: 0, defaultHours: 72, uptimeS: 1, rssBytes: 1, pid: 1 });
  const row = snap(false).missions.rows[0]!;
  assert.deepEqual([row.stage, row.dueInHours], ["researching", 48]);
  assert.equal(snap(true).missions.rows[0]!.stage, "temporarily_blocked", "the emergency stop is shown as what holds it");
  store.pause(g.id);
  assert.equal(snap(false).missions.rows[0]!.stageWhy, "paused by you");
  assert.ok(store.get(g.id)!.history!.some((h) => h.event === "paused by you"));
});

test("E-717: the ops view shows what the courier, the proactive engine, recovery and standing authorizations are holding", async () => {
  const { describeOps } = await import("../../src/ops/snapshot.ts");
  const { app } = testApp({ gemini: [] });
  app.recovery.fail("job:j1", new Error("401 Unauthorized"), "Inbox check");
  app.recovery.markReported("job:j1");
  app.standing.grant({ scope: "run_code", said: "you may run code", total: 10 });
  const text = describeOps(opsSnapshot(app));
  assert.match(text, /Notifications: 0 waiting for a retry, 0 gave up/);
  assert.match(text, /Proactive: 0 open opportunities, 0 told today/);
  assert.match(text, /Recovering: 1\.\n {2}Inbox check: failed 1x \(expired_session\), told/);
  assert.match(text, /Standing authorizations: 1\.\n {2}1\. running code and commands, anywhere, 10 of 10 uses left/);
});

test("E-712 review: resuming a goal that was only paused keeps its allowance; resuming a stopped one renews it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-resume-"));
  const store = createGoalStore(path.join(dir, "goals.json"), () => Date.parse("2026-12-13T16:00:00Z"));
  const g = store.add({ title: "Site", objective: "Build it", maxRounds: 5 });
  store.update(g.id, { rounds: 3 });
  store.pause(g.id);
  const back = store.resume(g.id)!;
  assert.equal(back.rounds, 3, "pause and resume is not a way to a fresh allowance");
  assert.equal(back.paused, undefined);
  store.update(g.id, { status: "failed", rounds: 5 });
  assert.equal(store.resume(g.id)!.rounds, 0, "a stopped goal's resume renews it, as before");
});

test("E-712 review: how he is reached and what is dropped from his list change only by his own message", async () => {
  const { app } = testApp({ gemini: [] });
  const { runWithOrigin } = await import("../../src/brain/initiative.ts");
  const ctx = { signal: new AbortController().signal, now: () => Date.now(), fetch: globalThis.fetch };
  const prefs = app.tools.get("notification_preferences")!;
  const out = await runWithOrigin({ said: [], unattended: "a background goal" }, () => prefs.run({ category: "problem", mode: "off" } as never, ctx));
  assert.match(JSON.stringify(out), /Not changed: this run was started by a background goal/);
  assert.notEqual(app.notifier.courier!.prefs().categories.problem, "off");
  const imp = app.tools.get("improvements")!;
  await assert.rejects(runWithOrigin({ said: [], unattended: "a scheduled task" }, () => imp.run({ dismiss: "op_1" } as never, ctx)), /Not changed/);
});
