// E-112..E-114 beyond Codex's reproductions (background-recovery-review.test.ts): the cases its acceptance criteria name.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { runGoalRound } from "../../src/goals/worker.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const T0 = Date.parse("2026-12-06T10:00:00Z");
const limited = { fail: { status: 429, retryAfterMs: 120_000 } };
const env = { GROQ_API_KEY: "", IMPEX_MODEL_ORDER: "gemini", IMPEX_GEMINI_MODEL: "gemini-2.5-flash", IMPEX_MAX_WAIT_MIN: "0", IMPEX_AUTONOMY: "full" };

function sampleTool(onRun: () => void) {
  return {
    name: "record_sample",
    description: "Record a sample in the local fixture.",
    risk: "reversible" as const,
    noReplay: true,
    input: z.object({ name: z.string() }),
    run: async () => { onRun(); return "Recorded the sample."; },
  };
}
const call = (id: string) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name: "record_sample", input: { name: "blue" } }] });

test("E-112: a goal rate-limited before doing anything starts its next session fresh", async (t) => {
  let time = T0;
  const now = () => time;
  let saved = 0;
  const { app } = testApp({ gemini: [limited, call("a"), { reply: "Recorded.\nGOAL: done" }] }, env, { now, extraTools: [sampleTool(() => saved++)] });
  t.after(() => app.close());
  const goal = app.goals.add({ title: "Record sample", objective: "Record one blue sample", maxRounds: 4 });
  const opts = { signal: new AbortController().signal, now };
  await runGoalRound(app, goal, opts);
  const waiting = app.goals.get(goal.id)!;
  assert.equal(waiting.cutOff, undefined, "nothing ran, so there is nothing to carry on");
  time = Date.parse(waiting.nextRunAt);
  await runGoalRound(app, waiting, opts);
  assert.equal(saved, 1);
  assert.equal(app.goals.get(goal.id)!.status, "done");
});

test("E-112: a second rate limit inside a carried-on session keeps it carried on, and the action still runs once", async (t) => {
  let time = T0;
  const now = () => time;
  let saved = 0;
  const { app } = testApp({
    gemini: [call("first"), limited, limited, call("again"), { reply: "Recorded the sample.\nGOAL: done" }],
  }, env, { now, extraTools: [sampleTool(() => saved++)] });
  t.after(() => app.close());
  const goal = app.goals.add({ title: "Record sample", objective: "Record one blue sample", maxRounds: 4 });
  const opts = { signal: new AbortController().signal, now };
  await runGoalRound(app, goal, opts);
  const first = app.goals.get(goal.id)!;
  assert.equal(first.cutOff?.round, 1, "the work done is carried on");
  time = Date.parse(first.nextRunAt);
  await runGoalRound(app, first, opts); // limited again before anything new ran
  const second = app.goals.get(goal.id)!;
  assert.equal(second.cutOff?.round, 1, "still the same session to carry on");
  assert.ok(Date.parse(second.nextRunAt) >= time + 120_000, "the retry hint is respected");
  time = Date.parse(second.nextRunAt);
  await runGoalRound(app, second, opts);
  assert.equal(saved, 1, "the receipts of the first part are still seen by the replay guard");
});

test("E-113: two passes advance a repeating job once per occurrence", async (t) => {
  const { app } = testApp({});
  t.after(() => app.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => T0);
  const first = schedule.add({ objective: "First reminder", message: "first", at: T0 - 2000, repeat: "none" });
  const daily = schedule.add({ objective: "Daily reminder", message: "water", at: T0 - 1000, repeat: "daily" });
  const delivered: string[] = [];
  const signal = new AbortController().signal;
  const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
  const { promise: mayFinish, resolve: finish } = Promise.withResolvers<void>();
  const original = runDueJobs(app, schedule, {
    signal,
    deliver: async (job) => {
      delivered.push(job.id);
      if (job.id === first.id) { markStarted(); await mayFinish; }
    },
  });
  await started;
  try {
    await runDueJobs(app, schedule, { signal, deliver: async (job) => { delivered.push(job.id); } });
  } finally {
    finish();
    await original;
  }
  assert.deepEqual(delivered, [first.id, daily.id]);
  assert.equal(schedule.list()[0]!.nextRunAt, new Date(T0 - 1000 + 86_400_000).toISOString(), "advanced one day, not two");
});

test("E-114: after a shutdown the next start carries the one-off on once, without repeating its finished action", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
  const file = path.join(dir, "schedule.json");
  let time = T0;
  let saved = 0;
  // First process: the model records the sample, then its next call waits until IMPEX shuts down.
  const stopped = new AbortController();
  const { promise: acted, resolve: markActed } = Promise.withResolvers<void>();
  const slow = new FakeProvider("gemini", [call("first"), { delayMs: 600_000, then: { reply: "late" } }]);
  const one = testApp({}, env, { adapters: [slow], now: () => time, extraTools: [sampleTool(() => { saved++; markActed(); })] });
  t.after(() => one.app.close());
  const before = createSchedule(file, () => time);
  const job = before.add({ objective: "Record one blue sample", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const running = runDueJobs(one.app, before, { signal: stopped.signal, deliver: async (_j, text) => { delivered.push(text); } });
  await acted;
  await new Promise((r) => setTimeout(r, 50)); // the next model call is waiting
  stopped.abort();
  await running;
  assert.equal(saved, 1);
  assert.deepEqual(before.list().map((j) => j.id), [job.id]);

  // Second process, same data folder: the store is read again and the job is due after its retry delay.
  time = Date.parse(before.list()[0]!.nextRunAt);
  const two = testApp({ gemini: [call("again"), { reply: "Recorded the blue sample." }] }, { ...env, IMPEX_DATA_DIR: one.dataDir }, { now: () => time, extraTools: [sampleTool(() => saved++)] });
  t.after(() => two.app.close());
  const after = createSchedule(file, () => time);
  await runDueJobs(two.app, after, { signal: new AbortController().signal, deliver: async (_j, text) => { delivered.push(text); } });
  assert.equal(saved, 1, "the action of the interrupted run is not repeated");
  assert.deepEqual(after.list(), [], "the carried-on one-off is done");
  assert.equal(delivered.length, 1);
  assert.ok(!delivered[0]!.startsWith("Scheduled task failed:"), delivered[0]);
});

test("E-114: a one-off cancelled while it runs is not put back", async (t) => {
  const { app } = testApp({ gemini: [{ reply: "Inventory: 3 items." }] }, env);
  t.after(() => app.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => T0);
  const once = schedule.add({ objective: "Summarize fixture inventory", at: T0 - 1000, repeat: "none" });
  await runDueJobs(app, schedule, {
    signal: new AbortController().signal,
    deliver: async () => { schedule.cancel(once.id); },
  });
  assert.deepEqual(schedule.list(), []);
});

test("E-114 review: a one-off carried on twice still sees the first try's action (third attempt)", async (t) => {
  let time = T0;
  let saved = 0;
  const { app } = testApp({
    gemini: [call("first"), limited, limited, call("again"), { reply: "Recorded the blue sample." }],
  }, env, { now: () => time, extraTools: [sampleTool(() => saved++)] });
  t.after(() => app.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => time);
  schedule.add({ objective: "Record one blue sample", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const opts = { signal: new AbortController().signal, deliver: async (_j: unknown, text: string) => { delivered.push(text); } };
  for (let i = 0; i < 3 && schedule.list().length; i++) {
    await runDueJobs(app, schedule, opts);
    if (schedule.list()[0]) time = Date.parse(schedule.list()[0]!.nextRunAt);
  }
  assert.equal(saved, 1, "the third attempt does not repeat the first try's action");
  assert.deepEqual(schedule.list(), []);
  assert.equal(delivered.length, 1);
});

test("E-114 review: a shutdown does not use up a try or push the job later", async (t) => {
  const stopped = new AbortController();
  const slow = new FakeProvider("gemini", [{ delayMs: 600_000, then: { reply: "late" } }]);
  const { app } = testApp({}, env, { adapters: [slow], now: () => T0 });
  t.after(() => app.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => T0);
  const once = schedule.add({ objective: "Summarize fixture inventory", at: T0 - 1000, repeat: "none" });
  const running = runDueJobs(app, schedule, { signal: stopped.signal, deliver: async () => {} });
  await new Promise((r) => setTimeout(r, 50));
  stopped.abort();
  await running;
  const [job] = schedule.list();
  assert.equal(job?.id, once.id);
  assert.equal(job?.attempts ?? 0, 0, "a shutdown is not a try");
  assert.ok(Date.parse(job!.nextRunAt) <= T0, "due again at the next start");
  assert.ok(job?.sessionId, "the conversation is kept for the carry-on");
});
