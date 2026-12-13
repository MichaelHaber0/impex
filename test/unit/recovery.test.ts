// ADR-0243 (E-708, E-709, E-718, E-719, E-727): self-healing. A passing failure of a repeating task is waited out a bounded number
// of times without telling him; a failure that cannot pass is reported once with the exact blocker; he hears when it works
// again; the attempt count survives a kill (real SIGKILL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyFailure } from "../../src/recovery/classify.ts";
import { createRecovery, MAX_TRIES, RETRY_MIN } from "../../src/recovery/store.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { ModelError } from "../../src/models/errors.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
const T0 = Date.parse("2026-12-13T16:00:00Z");

test("E-708: failures are read by plain code into kind, temporary or not, and what changes", () => {
  const k = (e: unknown) => classifyFailure(e);
  assert.deepEqual([k(new Error("fetch failed: ECONNRESET")).kind, k(new Error("fetch failed: ECONNRESET")).temporary], ["network", true]);
  assert.equal(k(new Error("429 Too Many Requests")).kind, "rate_limit");
  assert.equal(k(new Error("token has expired, please sign in")).kind, "expired_session");
  assert.equal(k(new Error("token has expired, please sign in")).temporary, false);
  assert.equal(k(new Error("Cannot find module 'sharp'")).kind, "missing_dependency");
  assert.equal(k(new Error("tests failed: 3 failing")).kind, "build_failed");
  assert.equal(k(new Error("Target closed: browser has crashed")).kind, "browser_crash");
  assert.equal(k(new Error("SQLITE_BUSY: database is locked")).kind, "database");
  assert.equal(k(new Error("ENOSPC: no space left on device")).kind, "infrastructure");
  assert.equal(k(new Error("Outcome unknown: it may or may not have sent")).kind, "partial_execution");
  assert.equal(k(new ModelError("ALL_PROVIDERS_FAILED", "all failed")).temporary, true);
  assert.equal(k(new ModelError("BUDGET", "spent")).kind, "budget");
  assert.equal(k(new ModelError("CANCELLED", "stop")).kind, "cancelled");
  assert.equal(k(new Error("something odd happened")).kind, "tool_failure");
  assert.match(k(new Error("failed with key sk-abcdefghijklmnopqrstuvwxyz123456")).blocker, /\[hidden\]/, "a key never reaches the report");
});

test("E-709: a passing failure is retried a bounded number of times, then reported once; success after a report says so", () => {
  let now = T0;
  const rec = createRecovery({ dataDir: tmp(), now: () => now, warn: () => {} });
  const err = new Error("fetch failed: ETIMEDOUT");
  for (let i = 1; i < MAX_TRIES; i++) {
    const d = rec.fail("job:j1", err, "Weekly report");
    assert.equal(d.action, "retry");
    assert.equal(d.action === "retry" && d.retryInMs, RETRY_MIN[i - 1]! * 60_000);
    now += 60_000;
  }
  const last = rec.fail("job:j1", err, "Weekly report");
  assert.equal(last.action, "report");
  assert.match(last.action === "report" ? last.text : "", /Weekly report failed after 5 tries.*Exact error: fetch failed: ETIMEDOUT/);
  // Until the message has gone out it is not "told": a kill or a dropped message leaves it to be told next time (review).
  assert.match((rec.fail("job:j1", err, "Weekly report") as { text: string }).text, /failed after/);
  rec.markReported("job:j1");
  const again = rec.fail("job:j1", err, "Weekly report");
  assert.equal(again.action === "report" ? again.text : "x", "", "not announced again every cycle");
  const back = rec.ok("job:j1");
  assert.equal(back.recovered, true);
  assert.equal(rec.ok("job:j1").recovered, true, "still owed until the notice has gone out");
  rec.clear("job:j1");
  assert.equal(rec.ok("job:j1").recovered, false, "said once");
  assert.deepEqual(rec.lessons().map((l) => l.outcome), ["gave_up", "recovered"]);
  // A failure that mended itself within the retries is never mentioned.
  rec.fail("job:j2", err, "Check");
  assert.deepEqual(rec.ok("job:j2"), { recovered: false, failures: 1, what: "Check" });
});

test("E-709: review: a still-failing task is told again after a week and secrets never reach the text", async () => {
  let now = T0;
  const rec = createRecovery({ dataDir: tmp(), now: () => now, warn: () => {}, redact: (t) => t.replace(/hunter2/g, "[x]") });
  const d = rec.fail("job:j1", new Error("401 Unauthorized password=hunter2 x-api-key: AIzaSyA1234567890abcdefghijkl"), "Inbox check");
  assert.ok(d.action === "report" && !/hunter2|AIzaSy/.test(d.text), d.action === "report" ? d.text : "");
  rec.markReported("job:j1");
  now += 2 * 86_400_000;
  assert.equal((rec.fail("job:j1", new Error("401 Unauthorized"), "Inbox check") as { text: string }).text, "", "silent inside the week");
  now += 6 * 86_400_000;
  assert.match((rec.fail("job:j1", new Error("401 Unauthorized"), "Inbox check") as { text: string }).text, /failed/, "told again after a week");
});

test("E-709: a failure that cannot pass by itself is reported at once with its cause and what has to change", () => {
  const rec = createRecovery({ dataDir: tmp(), now: () => T0, warn: () => {} });
  const d = rec.fail("job:j9", new Error("401 Unauthorized: token expired"), "Inbox check");
  assert.equal(d.action, "report");
  assert.match(d.action === "report" ? d.text : "", /a sign-in expired.*Exact error: 401 Unauthorized.*Reconnect the account/);
});

const failing = (n: number) => Array.from({ length: n }, () => ({ fail: { status: 503, message: "fake outage" } }));

test("E-718: a repeating task that hits a passing outage is retried quietly; he is told once when it gives up and once when it is back", async () => {
  let now = T0;
  const { app } = testApp({ gemini: failing(60), groq: failing(60) });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => now);
  const job = s.add({ objective: "Check the supplier prices", at: T0 - 1000, repeat: "daily" });
  const delivered: string[] = [];
  const opts = { deliver: async (_j: unknown, text: string) => void delivered.push(text), signal: new AbortController().signal, now: () => now };
  await runDueJobs(app, s, opts as never);
  assert.deepEqual(delivered, [], "the first failure is waited out silently");
  const afterFirst = s.list()[0]!;
  assert.ok(afterFirst.retryAt, "a retry is set");
  assert.equal(afterFirst.nextRunAt, new Date(T0 - 1000 + 86_400_000).toISOString(), "the schedule did not move for the retry");
  assert.equal(app.recovery.streak(`job:${job.id}`)?.failures, 1);
  // Nothing is due until the retry time; then it runs as a retry (no schedule advance) and fails again.
  assert.equal(await runDueJobs(app, s, opts as never), 0);
  for (let i = 0; i < MAX_TRIES - 1; i++) {
    now = Date.parse(s.list()[0]!.retryAt ?? new Date(now + 1).toISOString()) + 1000;
    await runDueJobs(app, s, opts as never);
  }
  const told = delivered.filter((t) => /failed after/.test(t));
  assert.equal(told.length, 1, `told once: ${JSON.stringify(delivered)}`);
  assert.match(told[0]!, /Check the supplier prices failed after 5 tries/);
  assert.equal(s.list()[0]!.retryAt, undefined, "no retry loop after giving up");
});

test("E-719: a real SIGKILL right after a retry is scheduled keeps the attempt count and the retry", () => {
  const dir = tmp();
  const CHILD = path.resolve("test/fixtures/inject-recovery-child.ts");
  const first = spawnSync(process.execPath, [CHILD, "fail", dir], { encoding: "utf8" });
  if (process.platform !== "win32") assert.equal(first.signal, "SIGKILL");
  assert.match(first.stdout, /^retry 1/);
  const second = spawnSync(process.execPath, [CHILD, "resume", dir], { encoding: "utf8" });
  assert.match(second.stdout, /streak 1 due j_weekly:true/, "the failure count survived and the retry is due, as a retry");
});

test("E-727: when a task he was told had failed works again, he hears it once", async () => {
  const { app } = testApp({ gemini: [{ reply: "Prices unchanged." }] });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
  const job = s.add({ objective: "Check the supplier prices", at: T0 - 1000, repeat: "daily" });
  app.recovery.fail(`job:${job.id}`, new Error("401 Unauthorized: token expired"), "Check the supplier prices");
  app.recovery.markReported(`job:${job.id}`);
  const delivered: string[] = [];
  await runDueJobs(app, s, { deliver: async (_j, text) => void delivered.push(text), signal: new AbortController().signal });
  assert.ok(delivered.some((t) => /^Back to normal: Check the supplier prices ran fine again after 1 failed try/.test(t)), JSON.stringify(delivered));
  assert.equal(app.recovery.streak(`job:${job.id}`), undefined);
});
