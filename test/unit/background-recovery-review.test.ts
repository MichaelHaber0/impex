import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { runGoalRound } from "../../src/goals/worker.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { testApp } from "./helpers.ts";

const T0 = Date.parse("2026-12-06T10:00:00Z");

test("a rate-limited goal resumes the same round without repeating a completed action", async (t) => {
  let time = T0;
  const now = () => time;
  let saved = 0;
  const call = (id: string) => ({
    reply: "",
    stopReason: "tool_use" as const,
    toolCalls: [{ id, name: "record_sample", input: { name: "blue" } }],
  });
  const limited = { fail: { status: 429, retryAfterMs: 120_000 } };
  const { app } = testApp({
    gemini: [call("first"), limited, call("second"), { reply: "Recorded the sample.\nGOAL: done" }],
  }, {
    GROQ_API_KEY: "",
    IMPEX_MODEL_ORDER: "gemini",
    IMPEX_GEMINI_MODEL: "gemini-2.5-flash",
    IMPEX_MAX_WAIT_MIN: "0",
    IMPEX_AUTONOMY: "full",
  }, {
    now,
    extraTools: [{
      name: "record_sample",
      description: "Record a sample in the local fixture.",
      risk: "reversible",
      noReplay: true,
      input: z.object({ name: z.string() }),
      run: async () => { saved++; return "Recorded the sample."; },
    }],
  });
  t.after(() => app.close());
  const goal = app.goals.add({ title: "Record sample", objective: "Record one blue sample", maxRounds: 4 });
  const opts = { signal: new AbortController().signal, now };
  await runGoalRound(app, goal, opts);

  const deferred = app.goals.get(goal.id)!;
  assert.equal(saved, 1, "the first round recorded the sample");
  assert.equal(deferred.rounds, 0, "the rate-limited round is unfinished");
  assert.equal(deferred.errors, 0, "a retry hint deferred the round without counting an error");
  assert.equal(Date.parse(deferred.nextRunAt), T0 + 125_000, "the provider retry hint controls the next run");
  time = Date.parse(deferred.nextRunAt);

  await runGoalRound(app, deferred, opts);
  assert.equal(saved, 1, "the resumed round must not record a second sample");
});

function scheduleFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-review-"));
  return createSchedule(path.join(dir, "schedule.json"), () => T0);
}

function reminders() {
  const schedule = scheduleFixture();
  const first = schedule.add({ objective: "First reminder", message: "first", at: T0 - 2000, repeat: "none" });
  const second = schedule.add({ objective: "Second reminder", message: "second", at: T0 - 1000, repeat: "none" });
  return { schedule, first, second };
}

test("cancelling a queued reminder during an earlier delivery prevents it from firing", async (t) => {
  const { app } = testApp({});
  t.after(() => app.close());
  const { schedule, first, second } = reminders();
  const delivered: string[] = [];
  let cancelled = false;
  await runDueJobs(app, schedule, {
    signal: new AbortController().signal,
    deliver: async (job) => {
      delivered.push(job.id);
      if (job.id === first.id) cancelled = schedule.cancel(second.id);
    },
  });
  assert.equal(cancelled, true);
  assert.deepEqual(delivered, [first.id]);
});

test("an overlapping scheduler pass does not deliver a one-off reminder twice", async (t) => {
  const { app } = testApp({});
  t.after(() => app.close());
  const { schedule, first, second } = reminders();
  const delivered: string[] = [];
  const signal = new AbortController().signal;
  const { promise: firstStarted, resolve: markStarted } = Promise.withResolvers<void>();
  const { promise: firstMayFinish, resolve: finishFirst } = Promise.withResolvers<void>();
  const original = runDueJobs(app, schedule, {
    signal,
    deliver: async (job) => {
      delivered.push(job.id);
      if (job.id === first.id) {
        markStarted();
        await firstMayFinish;
      }
    },
  });
  await firstStarted;
  try {
    await runDueJobs(app, schedule, { signal, deliver: async (job) => { delivered.push(job.id); } });
  } finally {
    finishFirst();
    await original;
  }
  assert.deepEqual(delivered, [first.id, second.id]);
});

test("shutdown during a one-off scheduled task leaves it queued for recovery", async (t) => {
  const stopped = new AbortController();
  let clock = T0;
  let calls = 0;
  let reads = 0;
  const { promise: modelStarted, resolve: markStarted } = Promise.withResolvers<void>();
  const { app } = testApp({}, {
    GROQ_API_KEY: "",
    IMPEX_MODEL_ORDER: "gemini",
    IMPEX_GEMINI_MODEL: "gemini-2.5-flash",
    IMPEX_MAX_WAIT_MIN: "0",
  }, {
    extraTools: [{
      name: "read_inventory_fixture",
      description: "Read the sample inventory.",
      risk: "read_only",
      input: z.object({}).strict(),
      run: async () => { reads++; return "One blue sample."; },
    }],
    adapters: [{
      id: "gemini",
      async complete({ signal }) {
        const model = "gemini-2.5-flash";
        const tokens = { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 };
        calls++;
        if (calls === 1) return {
          text: "", model, tokens, native: null, stopReason: "tool_use",
          toolCalls: [{ id: "inventory", name: "read_inventory_fixture", input: {} }],
        };
        if (calls > 2) return {
          text: "Fixture inventory summarized.", model, tokens, native: null, stopReason: "end",
        };
        markStarted();
        return new Promise<never>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    }],
    now: () => clock,
  });
  t.after(() => app.close());
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-scheduled-recovery-")), "schedule.json");
  const schedule = createSchedule(file, () => clock);
  const once = schedule.add({ objective: "Summarize fixture inventory", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const running = runDueJobs(app, schedule, {
    signal: stopped.signal,
    deliver: async (_job, text) => { delivered.push(text); },
  });
  await modelStarted;
  assert.equal(reads, 1);
  stopped.abort();
  await running;
  assert.deepEqual({
    queued: schedule.list().map((job) => job.id),
    reportedFailure: delivered.some((text) => text.startsWith("Scheduled task failed:")),
  }, { queued: [once.id], reportedFailure: false });

  const queued = createSchedule(file, () => clock);
  const pending = queued.list()[0]!;
  assert.ok(pending.sessionId);
  clock = Date.parse(pending.nextRunAt);
  const sessions: (string | undefined)[] = [];
  assert.equal(await runDueJobs(app, queued, {
    signal: new AbortController().signal,
    deliver: async (_job, text, sessionId) => { delivered.push(text); sessions.push(sessionId); },
  }), 1);
  assert.equal(delivered.length, 1);
  assert.match(delivered[0]!, /Fixture inventory summarized/);
  assert.deepEqual(sessions, [pending.sessionId]);
  assert.deepEqual(queued.list(), []);
});
