import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSchedule, nextRun } from "../../src/scheduler/store.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { checkTool } from "../../src/governor.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York"; // results are shown in Michael's zone
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sched-")), "schedule.json");
const T0 = Date.parse("2026-11-09T06:00:00Z");
const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };

test("nextRun: one-off, hourly, daily, weekly", () => {
  const at = Date.parse("2026-11-09T08:00:00Z");
  assert.equal(nextRun(at, "none", at), undefined);
  assert.equal(nextRun(at, "hourly", at), at + 3_600_000);
  assert.equal(nextRun(at, "daily", at + 5 * 86_400_000 + 1), at + 6 * 86_400_000); // skips missed days
  assert.equal(nextRun(at, "weekly", at), at + 7 * 86_400_000);
});

test("jobs persist; due() returns only jobs whose time has come", () => {
  const f = file();
  const s = createSchedule(f, () => T0);
  const a = s.add({ objective: "news digest", at: T0 + 60_000, repeat: "daily", chatId: 111 });
  s.add({ objective: "later", at: T0 + 3_600_000, repeat: "none" });
  const again = createSchedule(f, () => T0 + 120_000);
  assert.deepEqual(again.due().map((j) => j.id), [a.id]);
  assert.equal(again.list().length, 2);
});

test("completing a job: repeating jobs move forward, one-off jobs are removed", () => {
  let now = T0;
  const s = createSchedule(file(), () => now);
  const daily = s.add({ objective: "d", at: T0, repeat: "daily" });
  const once = s.add({ objective: "o", at: T0, repeat: "none" });
  now = T0 + 1000;
  s.complete(daily.id);
  s.complete(once.id);
  assert.deepEqual(s.list().map((j) => [j.objective, j.nextRunAt]), [["d", new Date(T0 + 86_400_000).toISOString()]]);
});

test("schedule_task asks first (reversible, not granted) and validates the time", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule, list, cancel] = scheduleTools(s);
  assert.equal(checkTool(schedule!, new Set()).decision, "ask");
  const out = String(await schedule!.run({ objective: "Check the weather in Tel Aviv", at: "2026-11-09T08:00:00Z", repeat: "daily" } as never, ctx));
  assert.match(out, /Scheduled \[j_[0-9a-f]+\] daily from .*\(2026-11-09T03:00:00-05:00, in 2 h 0 min\): Check the weather in Tel Aviv/);
  await assert.rejects(schedule!.run({ objective: "x", at: "tomorrow-ish" } as never, ctx), /time/i);
  await assert.rejects(schedule!.run({ objective: "x", at: "2020-01-01T00:00:00Z" } as never, ctx), /past/);
  assert.match(String(await list!.run({} as never, ctx)), /Check the weather/);
  const id = s.list()[0]!.id;
  assert.match(String(await cancel!.run({ id } as never, ctx)), /Cancelled/);
  assert.equal(s.list().length, 0);
});

test("runDueJobs runs each due job as a task and delivers the reply", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "Sunny, 24°C." }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Weather in Tel Aviv?", at: T0 - 1000, repeat: "daily", chatId: 111 });
  const delivered: string[] = [];
  const ran = await runDueJobs(app, s, { deliver: async (job, text) => void delivered.push(`${job.chatId}:${text}`), signal: new AbortController().signal });
  assert.equal(ran, 1);
  assert.match(gemini.calls[0]?.messages.at(-1)?.text ?? "", /Scheduled task \(you set this up earlier\): Weather in Tel Aviv\?/);
  assert.deepEqual(delivered, ["111:Scheduled: Weather in Tel Aviv?\n\nSunny, 24°C."]);
  assert.equal(s.due().length, 0);
});

test("a failing job reports the error and still moves on (no tight retry loop)", async () => {
  // Two providers refuse the request in the same words: the request is at fault, which waiting will not fix. (One
  // refusal with nobody else to ask is "all providers failed", a failure that may pass and is tried again: E-33, E-60.)
  const { app } = testApp({ gemini: [{ fail: { status: 400 } }], groq: [{ fail: { status: 400 } }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "x", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  await runDueJobs(app, s, { deliver: async (_j, text) => void delivered.push(text), signal: new AbortController().signal });
  assert.match(delivered[0] ?? "", /failed/i);
  assert.equal(s.list().length, 0);
});

test("deliver receives the job's session id, so a reply can continue that conversation", async () => {
  const { app } = testApp({ gemini: [{ reply: "Done." }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "x", at: T0 - 1000, repeat: "none" });
  const sessions: string[] = [];
  await runDueJobs(app, s, { deliver: async (_j, _t, sessionId) => void sessions.push(sessionId ?? ""), signal: new AbortController().signal });
  assert.equal(sessions.length, 1);
  assert.ok(app.sessions.load(sessions[0]!), "the session was saved");
});

test("runScheduler checks for due jobs on an interval until aborted", async () => {
  const { runScheduler } = await import("../../src/scheduler/runner.ts");
  const { app } = testApp({ gemini: [{ reply: "one" }, { reply: "two" }] });
  let t = T0;
  const s = createSchedule(file(), () => t);
  s.add({ objective: "hourly thing", at: T0 - 1000, repeat: "hourly" });
  const ac = new AbortController();
  const delivered: string[] = [];
  await runScheduler(app, s, {
    signal: ac.signal, everyMs: 30 * 60_000,
    deliver: async (_j, text) => {
      delivered.push(text);
      if (delivered.length === 2) ac.abort();
    },
    sleep: async (ms) => void (t += ms),
  });
  assert.equal(delivered.length, 2); // T0 and an hour later; the half-hour check in between found nothing due
});

test("a reminder never waits for a long job: it goes out first, and as often as it falls due while the job works (E-1489)", async () => {
  const start = Date.now();
  const { app } = testApp({ gemini: [{ delayMs: 1500, then: { reply: "The market report." } }] });
  const s = createSchedule(file(), () => T0 + (Date.now() - start) * 1000); // a second here is about 17 minutes there
  s.add({ objective: "write the market report", at: T0 - 1000, repeat: "none" });
  s.add({ objective: "due together", message: "due together", at: T0 - 500, repeat: "none" });
  s.add({ objective: "medicine", message: "take the medicine", at: T0 + 300_000, repeat: "none" });
  s.add({ objective: "water", message: "drink water", at: T0 + 400_000, repeat: "none", everyMs: 300_000 });
  const got: string[] = [];
  const ran = await runDueJobs(app, s, { remindersEveryMs: 20, deliver: async (_j, text) => void got.push(text.split("\n")[0]!), signal: new AbortController().signal });
  const report = got.indexOf("Scheduled: write the market report");
  assert.equal(got[0], "due together");
  assert.ok(got.indexOf("take the medicine") > 0 && got.indexOf("take the medicine") < report, got.join(" | "));
  assert.ok(got.slice(0, report).filter((t) => t === "drink water").length >= 2, `the repeating one came once and then waited: ${got.join(" | ")}`);
  assert.equal(got.filter((t) => t === "take the medicine").length, 1);
  assert.equal(ran, got.length, "each is counted once");
});

test("a scheduled task that never comes to an end is stopped after the longest unattended session, says what it has, and the next one runs (E-412)", async () => {
  let now = T0;
  let looked = 0;
  const { app, gemini } = testApp({}, { IMPEX_GOAL_SESSION_MIN: "30" }, { now: () => now });
  // A model that always finds one more thing to look at: every call another input and another answer, five minutes each.
  gemini.complete = async (req) => {
    const said = { model: req.model.id, stopReason: "end" as const, tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 }, native: [] };
    if (req.messages.some((m) => /second task/.test(m.text))) return { ...said, text: "The second one is done." };
    if (/limit for this task/i.test(req.messages.at(-1)!.text)) return { ...said, text: "So far I looked at a few sums." };
    if (++looked > 40) throw new Error("ran away");
    now += 5 * 60_000;
    return { ...said, text: "", stopReason: "tool_use" as never, toolCalls: [{ id: `c${looked}`, name: "calculate", input: { expression: `${looked}+1` } }] };
  };
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "look at sums", at: T0 - 1000, repeat: "none" });
  s.add({ objective: "second task", at: T0 - 500, repeat: "none" });
  const got: string[] = [];
  await runDueJobs(app, s, { deliver: async (_j, text) => void got.push(text), signal: new AbortController().signal });
  assert.equal(looked, 6);
  assert.match(got[0]!, /So far I looked at a few sums\.\n\n\(Stopped at the time limit \(30 min\)\.\)/);
  assert.match(got[1]!, /The second one is done\./);
  assert.equal(s.list().length, 0);
});

test("a channel that throws does not lose the reminder or stop the other due jobs (audit B-04)", async () => {
  const { app } = testApp({ gemini: [] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Remind Michael: first", message: "first", at: T0 - 2000, repeat: "none" });
  s.add({ objective: "Remind Michael: second", message: "second", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const ran = await runDueJobs(app, s, {
    deliver: async (_j, text) => {
      delivered.push(text);
      if (text === "first") throw new Error("Telegram is down");
    },
    signal: new AbortController().signal,
  });
  assert.equal(ran, 2);
  assert.deepEqual(delivered, ["first", "second"]);
  assert.ok(app.inbox.after(0).some((i) => i.text === "first"), "the reminder is still in the inbox");
});

test("a damaged schedule file is set aside and reported; a read that merely failed leaves the file alone (audit B-25)", () => {
  const f = file();
  const s0 = createSchedule(f, () => T0);
  s0.add({ objective: "keep me", at: T0 + 60_000, repeat: "none" });
  fs.writeFileSync(f, "{ not json");
  const told: string[] = [];
  const s = createSchedule(f, () => T0, (d) => told.push(d));
  assert.equal(s.list().length, 0);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /moved to/);
  assert.ok(fs.readdirSync(path.dirname(f)).some((n) => n.includes(".corrupt-")));
});
