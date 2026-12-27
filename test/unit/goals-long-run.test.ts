// Long goals (ADR-0182): a coding job of a day or more is not stopped by a count of sessions, a short watchdog or a
// few hours of provider trouble; it is bounded by wall-clock time, and real progress starts every clock again.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { loadConfig } from "../../src/config/index.ts";
import { goalTools } from "../../src/goals/tools.ts";
import { createGoalStore } from "../../src/goals/store.ts";
import { PASSING_OUTAGE_MS, runGoalRound, runGoals } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { missionRow } from "../../src/ops/snapshot.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const signal = new AbortController().signal;
const ok: Tool<any> = { name: "build", description: "test", risk: "read_only", input: z.object({}).strict(), run: async () => "built" }; // eslint-disable-line @typescript-eslint/no-explicit-any
const hang: Tool<any> = { name: "hang", description: "never returns", risk: "read_only", input: z.object({}).strict(), run: () => new Promise<string>(() => {}) }; // eslint-disable-line @typescript-eslint/no-explicit-any

test("defaults allow a day-long goal: 100 sessions, 72 hours, 2-hour sessions; the settings are bounded", () => {
  const goals = loadConfig({ GROQ_API_KEY: "g" } as NodeJS.ProcessEnv).goals;
  assert.deepEqual([goals.maxRounds, goals.maxHours, goals.sessionMs, goals.maxCostUsd], [100, 72, 120 * 60_000, 2]);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "g", IMPEX_GOAL_HOURS: "100000" } as NodeJS.ProcessEnv), /IMPEX_GOAL_HOURS/);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "g", IMPEX_GOAL_SESSION_MIN: "1" } as NodeJS.ProcessEnv), /IMPEX_GOAL_SESSION_MIN/);
  assert.equal(loadConfig({ GROQ_API_KEY: "g", IMPEX_GOAL_HOURS: "168", IMPEX_GOAL_ROUNDS: "500" } as NodeJS.ProcessEnv).goals.maxHours, 168);
});

test("a goal past its wall-clock allowance pauses and says so; resume gives it a fresh allowance", async () => {
  const { app } = testApp({ gemini: [{ reply: "More done.\nGOAL: continue" }] });
  const goal = app.goals.add({ title: "Game", objective: "Build and finish a small game", maxRounds: 50, maxHours: 24 });
  const start = Date.parse(goal.startedAt!);
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0, now: () => start + 23 * 3_600_000 });
  assert.equal(app.goals.get(goal.id)!.status, "active", "23 hours in: still working");
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0, now: () => start + 25 * 3_600_000 });
  const g = app.goals.get(goal.id)!;
  assert.equal(g.status, "blocked");
  assert.match(g.needs ?? "", /24-hour allowance/);
  app.goals.resume(goal.id);
  const again = app.goals.get(goal.id)!;
  assert.equal(again.status, "active");
  assert.ok(Date.parse(again.startedAt!) > start, "the allowance starts again");
  assert.equal(again.maxHours, 24, "its own hours are kept");
});

test("E-1792: hours in which IMPEX was off, or its computer slept, are not hours a goal worked", async () => {
  // Live: a goal with twelve hours, on a machine that was off for four of them, would have been told "It worked for its 12-hour allowance".
  const H = 3_600_000, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-goals-off-")), "goals.json"), start = Date.now() - 30 * H;
  let now = start;
  const clock = () => now;
  const first = createGoalStore(file, clock);
  const { id } = first.add({ title: "Game", objective: "Build and finish a small game", maxRounds: 50, maxHours: 24 });
  for (; now < start + 10 * H; now += 60_000) first.beat(); // ten hours of work, then the power is cut
  assert.equal(first.get(id)!.offMs, undefined, "an hour with a sign of life counts");
  now = start + 25 * H; // the next morning
  const { app } = testApp({ gemini: [{ reply: "More done.\nGOAL: continue" }, { reply: "More done.\nGOAL: continue" }] });
  const goals = createGoalStore(file, clock), stop = new AbortController();
  (app as { goals: unknown }).goals = goals;
  await runGoals(app, { signal: stop.signal, restMs: 0, now: clock, sleep: async () => { stop.abort(); } });
  assert.deepEqual([goals.get(id)!.status, goals.get(id)!.rounds], ["active", 1], goals.get(id)!.needs);
  assert.ok(Math.abs(goals.get(id)!.offMs! - 15 * H) < 5 * 60_000, String(goals.get(id)!.offMs));
  // The lid is closed for eight hours: no restart, only a long gap between two signs of life.
  now += 8 * H;
  goals.beat();
  assert.ok(Math.abs(goals.get(id)!.offMs! - 23 * H) < 5 * 60_000);
  for (const end = now + 14 * H + 10 * 60_000; now < end; now += 60_000) goals.beat();
  await runGoalRound(app, goals.get(id)!, { signal, restMs: 0, now: clock });
  assert.deepEqual([goals.get(id)!.status, /24-hour allowance/.test(goals.get(id)!.needs ?? "")], ["blocked", true], "24 hours of work are the end all the same");
  goals.resume(id);
  assert.equal(goals.get(id)!.offMs, undefined);
});

test("E-1796: hours a goal stood still because he paused it, or stopped everything, are not hours it worked either", async () => {
  // "pause goal" on Friday and "resume goal" on Tuesday: "It worked for its 72-hour allowance without finishing."
  const H = 3_600_000, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-goals-still-")), "goals.json"), start = Date.now() - 200 * H;
  let now = start;
  const clock = () => now;
  const { app } = testApp({ gemini: Array.from({ length: 4 }, () => ({ reply: "More done.\nGOAL: continue" })) });
  const goals = createGoalStore(file, clock);
  (app as { goals: unknown }).goals = goals;
  const { id } = goals.add({ title: "Game", objective: "Build and finish a small game", maxRounds: 50, maxHours: 24 });
  const worked = (hours: number) => { for (const end = now + hours * H; now < end; now += 60_000) goals.beat(); };
  const off = () => Math.round((goals.get(id)!.offMs ?? 0) / H);
  worked(2);
  // Paused for 30 hours, in ten of which the computer was off as well: no hour is taken off twice.
  goals.pause(id);
  worked(10);
  now += 10 * H;
  worked(10);
  goals.resume(id);
  assert.equal(off(), 30);
  await runGoalRound(app, goals.get(id)!, { signal, restMs: 0, now: clock });
  assert.deepEqual([goals.get(id)!.status, goals.get(id)!.rounds], ["active", 1], goals.get(id)!.needs);
  // The emergency stop for 30 hours, with IMPEX running: the first look after it takes them off before any goal is measured.
  app.halt.halt("stop", "test");
  const stop = new AbortController();
  let naps = 0;
  await runGoals(app, { signal: stop.signal, restMs: 0, now: clock, sleep: async () => {
    if (++naps < 30) now += H;
    else if (naps === 30) { now += H; app.halt.resume("test"); } else stop.abort();
  } });
  assert.equal(off(), 60);
  assert.deepEqual([goals.get(id)!.status, goals.get(id)!.rounds], ["active", 2], goals.get(id)!.needs);
  // What it shows him counts the same hours.
  assert.equal(missionRow(goals.get(id)!, now, 72).hoursUsed, 2);
  worked(23);
  await runGoalRound(app, goals.get(id)!, { signal, restMs: 0, now: clock });
  assert.deepEqual([goals.get(id)!.status, /24-hour allowance/.test(goals.get(id)!.needs ?? "")], ["blocked", true], "24 hours of work are the end all the same");
  app.close();
});

test("E-1796: an outage is not a day old because the computer was off for a day", async () => {
  // The last thing before the lid was closed was a failed call, the first thing after the weekend another one (the network was not up yet): "Goal stopped".
  const H = 3_600_000, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-goals-outage-")), "goals.json"), start = Date.now() - 100 * H;
  let now = start;
  const clock = () => now;
  const down = Array.from({ length: 30 }, (): FakeStep => ({ fail: { status: 503 } }));
  const { app } = testApp({ gemini: down, groq: down });
  const goals = createGoalStore(file, clock);
  (app as { goals: unknown }).goals = goals;
  const { id } = goals.add({ title: "Outage", objective: "Keep building through trouble with the models", maxRounds: 50 });
  const session = () => runGoalRound(app, goals.get(id)!, { signal, now: clock });
  goals.beat();
  await session();
  now += H;
  goals.beat(); // an hour without a sign of life
  now += 60 * H; // the weekend
  goals.beat();
  await session();
  assert.equal(goals.get(id)!.status, "active", goals.get(id)!.needs);
  assert.ok(now - Date.parse(goals.get(id)!.faultSince!) < 60_000, "neither hour was one in which a model was asked");
  for (const end = now + PASSING_OUTAGE_MS; now < end; now += 60_000) goals.beat();
  await session();
  assert.equal(goals.get(id)!.status, "failed", "a day of real trouble is the end all the same");
  app.close();
});

test("start_goal takes its own hours, within the machine's limit", async () => {
  const { app } = testApp({ gemini: [] });
  const start = goalTools(app.goals, { maxRounds: 100, maxHours: 72 }).find((t) => t.name === "start_goal")!;
  assert.equal(start.input.safeParse({ title: "Game", objective: "Build a whole game over a day", max_hours: 30 }).success, true);
  assert.equal(start.input.safeParse({ title: "Game", objective: "Build a whole game over a day", max_hours: 73 }).success, false);
});

test("a session the watchdog stops after real work is a long session, not a hang: it carries on and never fails the goal", async () => {
  const { app } = testApp({ gemini: Array(8).fill(null).flatMap((_, i) => [toolCall(`b${i}`, "build", {}), toolCall(`h${i}`, "hang", {})]) }, {}, { extraTools: [ok, hang] });
  const now = Date.parse("2026-12-10T10:00:00Z");
  const goal = app.goals.add({ title: "Long", objective: "A job whose sessions each run past the watchdog", maxRounds: 50 });
  for (let i = 0; i < 6; i++) {
    await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0, roundLimitMs: 150, now: () => now });
    const g = app.goals.get(goal.id)!;
    assert.deepEqual([g.status, g.errors, g.cutOff?.reason], ["active", 0, "timeout"], `session ${i + 1}`);
    app.goals.update(goal.id, { nextRunAt: new Date(now).toISOString() });
  }
});

test("an outage after real work restarts the outage clock; one with no work in it ends the goal after a day", async () => {
  const outage: FakeStep = { fail: { status: 503 } };
  const down = Array.from({ length: 20 }, () => outage); // a provider that is down is waited for and asked again (E-1709)
  const { app } = testApp({ gemini: [toolCall("1", "build", {}), ...down], groq: down }, {}, { extraTools: [ok] });
  let now = Date.parse("2026-12-10T10:00:00Z");
  const goal = app.goals.add({ title: "Outage", objective: "Keep building through trouble with the models", maxRounds: 50 });
  await runGoalRound(app, goal, { signal, now: () => now });
  let g = app.goals.get(goal.id)!;
  assert.deepEqual([g.status, g.errors, g.faultSince], ["active", 1, new Date(now).toISOString()], "progress, then the outage: the clock starts at this moment");
  now += 3_600_000;
  await runGoalRound(app, g, { signal, now: () => now });
  g = app.goals.get(goal.id)!;
  assert.equal(g.faultSince, new Date(now - 3_600_000).toISOString(), "no work in this session: the clock keeps its start");
  now += PASSING_OUTAGE_MS;
  await runGoalRound(app, g, { signal, now: () => now });
  assert.equal(app.goals.get(goal.id)!.status, "failed");
});
