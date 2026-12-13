// Correlation ids in the log (ADR-0200, E-466): every line written during a goal's work session or a scheduled run carries
// the goal or job it belongs to, so one grep shows everything that happened for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runGoalRound } from "../../src/goals/worker.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { createLogger, withLogContext } from "../../src/shared/logger.ts";
import { testApp } from "./helpers.ts";

const lines = (dir: string) => fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);

test("withLogContext tags what runs inside it, nests, and leaves other lines alone; a line's own fields win", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-corr-"));
  const log = createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] });
  log.info("before", {});
  withLogContext({ goal: "g_1" }, () => {
    log.info("inside", {});
    withLogContext({ round: 2 }, () => log.info("nested", { goal: "g_own" }));
  });
  log.info("after", {});
  const [before, inside, nested, after] = lines(dir);
  assert.equal(before!.goal, undefined);
  assert.equal(inside!.goal, "g_1");
  assert.deepEqual([nested!.goal, nested!.round], ["g_own", 2]);
  assert.equal(after!.goal, undefined);
});

test("a goal's work session writes its model calls under its goal id and round", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "Did it.\nGOAL: continue" }] });
  const g = app.goals.add({ title: "T", objective: "O", maxRounds: 3 });
  await runGoalRound(app, g, { signal: new AbortController().signal });
  const call = lines(dataDir).find((l) => l.event === "model_call");
  assert.deepEqual([call?.goal, call?.round], [g.id, 1]);
});

test("a scheduled model run writes its model calls under its job id", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "Nothing new." }] });
  const schedule = createSchedule(path.join(dataDir, "schedule.json"));
  schedule.add({ id: "j_00000009", objective: "Check the news", at: Date.now() - 1000, repeat: "daily" });
  await runDueJobs(app, schedule, { signal: new AbortController().signal, deliver: async () => {} });
  assert.equal(lines(dataDir).find((l) => l.event === "model_call")?.job, "j_00000009");
});
