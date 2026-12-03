// P2: scheduled work that fails for a temporary reason, and two runs of the same schedule at once.
// See docs/audit/2026-12-02-independent-audit.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { testApp } from "../unit/helpers.ts";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-regress-sched-")), "schedule.json");
const T0 = Date.parse("2026-11-09T06:00:00Z");

// RED: a one-off job whose model call fails with a temporary error is removed before it runs, so the reminder is
// lost for ever. A permanent failure (a bad request) may be dropped; a 503 may not.
test("a one-off scheduled task is kept for a retry after a temporary model failure", async () => {
  const t = testApp({ gemini: [{ fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Remind Michael to call the bank", at: T0 - 1000, repeat: "none" });

  await runDueJobs(t.app, s, { deliver: async () => {}, signal: new AbortController().signal });
  t.app.close();

  assert.equal(s.list().length, 1, "a temporary failure must not silently delete a one-off reminder");
});

// GREEN (guards a strength): two passes over the same schedule at once run a due job once.
test("two concurrent passes over one schedule run a due job only once", async () => {
  const t = testApp({ gemini: [{ reply: "Only once." }, { reply: "Only once." }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Say it once", at: T0 - 1000, repeat: "none" });

  const delivered: string[] = [];
  const opts = {
    deliver: async (_job: unknown, text: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      delivered.push(text);
    },
    signal: new AbortController().signal,
  };
  const [a, b] = await Promise.all([runDueJobs(t.app, s, opts as never), runDueJobs(t.app, s, opts as never)]);
  t.app.close();

  assert.equal(a + b, 1, "one due job, one run");
  assert.equal(delivered.length, 1, "one delivery");
});
