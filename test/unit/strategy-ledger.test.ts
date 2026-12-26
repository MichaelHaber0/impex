// ADR-0252/0253: the strategy ledger counts what tasks did; a team of specialists is judged on those counts, never assumed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TaskRecord } from "../../src/brain/agent.ts";
import { categoryOf, createStrategyLedger, estimate, modelScore, modelStats, rowOf, teamVerdict, MIN_TASKS, type StrategyRow } from "../../src/strategy/ledger.ts";

const row = (over: Partial<StrategyRow> = {}): StrategyRow => ({
  at: "2026-12-13T10:00:00.000Z", category: "research", models: ["groq/a"], team: false, delegate: false, outcome: "done",
  costUsd: 0, ms: 60_000, calls: 6, tokens: 9000, steps: 5, failedSteps: 0, tools: {}, ...over,
});
const many = (n: number, over: Partial<StrategyRow>): StrategyRow[] => Array.from({ length: n }, () => row(over));

const record = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: "t1", sessionId: "s", objective: "research the history of the Suez canal and summarise it", status: "done",
  startedAt: "2026-12-13T10:00:00.000Z", endedAt: "2026-12-13T10:01:30.000Z", modelCalls: 4, tokens: { input: 8000, output: 1000 }, costUsd: 0,
  steps: [
    { tool: "web_search", input: {}, ok: true, output: "", latencyMs: 10 }, { tool: "web_search", input: {}, ok: false, output: "", latencyMs: 10 },
    { tool: "team", input: {}, ok: true, output: "", latencyMs: 10 },
  ], models: ["groq/openai/gpt-oss-120b"], ...over,
});

test("the kind of task comes from the words of the request", () => {
  assert.equal(categoryOf("fix the failing unit tests in the repo"), "code");
  assert.equal(categoryOf("find me 20 wholesale customers"), "business");
  assert.equal(categoryOf("make a spreadsheet of my expenses"), "documents");
  assert.equal(categoryOf("remind me every monday to pay rent"), "schedule");
  assert.equal(categoryOf("compare the best three bicycle helmets for commuting"), "research");
  assert.equal(categoryOf("hi there"), "chat");
  assert.equal(categoryOf("tell me a long story about my childhood summer by the sea when we were small"), "other");
});

test("a row holds counts and names, never the request", () => {
  const r = rowOf(record({ objective: "SECRET plan for Dana's surprise party budget spreadsheet" }), "documents");
  assert.equal(r.team, true);
  assert.deepEqual(r.tools["web_search"], [2, 1]);
  assert.equal(r.ms, 90_000);
  assert.equal(r.tokens, 9000);
  assert.ok(!JSON.stringify(r).includes("SECRET"));
});

test("the ledger is a file that grows by one row per task, survives a restart and skips a damaged row", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ledger-")), "strategy.jsonl");
  const a = createStrategyLedger({ file });
  a.record(record());
  a.record(record({ steps: [], modelCalls: 0 })); // nothing was tried: says nothing about a strategy
  fs.appendFileSync(file, "{not json\n");
  const b = createStrategyLedger({ file });
  assert.equal(b.rows().length, 1);
  assert.equal(b.reliability("web_search").calls, 2);
  assert.equal(b.reliability("web_search").failureRate, null, "two calls are too few to rate");
  for (let i = 0; i < 4; i++) b.record(record());
  assert.equal(b.reliability("web_search").calls, 10);
  assert.equal(b.reliability("web_search").failureRate, 0.5);
});

test("a model is rated only with enough tasks, and the score is a small nudge", () => {
  const rows = [...many(10, { models: ["groq/good"], outcome: "done" }), ...many(10, { models: ["groq/bad"], outcome: "failed" }), ...many(3, { models: ["groq/new"], outcome: "failed" })];
  assert.equal(modelScore(rows, "groq/good", "research"), 3);
  assert.equal(modelScore(rows, "groq/bad", "research"), -3);
  assert.equal(modelScore(rows, "groq/new", "research"), 0, "three tasks are not enough to judge on");
  assert.equal(modelScore(rows, "groq/good", "code"), 0, "a score is for one kind of task");
  assert.deepEqual(modelStats(rows, "research").map((m) => m.model), ["groq/good", "groq/bad"]);
});

test("a team is unproven until both ways have enough tasks, then judged on finishing and time at a bounded cost", () => {
  assert.equal(teamVerdict(many(20, {}), "research").verdict, "unproven");
  assert.match(teamVerdict(many(20, {}), "research").reason, /0 team tasks and 20 single-agent tasks/);
  const single = [...many(8, { outcome: "done" }), ...many(2, { outcome: "failed" })]; // 80%
  const better = [...many(10, { team: true, outcome: "done" })]; // 100%
  assert.equal(teamVerdict([...single, ...better], "research").verdict, "use");
  const worse = [...many(5, { team: true, outcome: "done" }), ...many(5, { team: true, outcome: "failed" })];
  const v = teamVerdict([...single, ...worse], "research");
  assert.equal(v.verdict, "avoid");
  assert.match(v.reason, /50% against 80%/);
  // Same finishing rate: faster counts, but not when it costs far more.
  const fast = many(10, { team: true, outcome: "done", ms: 30_000 });
  const sameRate = many(10, { outcome: "done" });
  assert.equal(teamVerdict([...sameRate, ...fast], "research").verdict, "use");
  assert.equal(teamVerdict([...sameRate, ...fast.map((r) => ({ ...r, costUsd: 0.2 }))], "research").verdict, "unproven");
  assert.equal(teamVerdict([...many(MIN_TASKS - 1, { team: true }), ...many(10, {})], "research").verdict, "unproven");
  // A delegate-only task is neither a team nor a single agent.
  assert.equal(teamVerdict([...many(10, { delegate: true }), ...many(10, { team: true })], "research").verdict, "unproven");
});

test("an estimate is the median and the slow end of finished tasks of that kind, and absent without evidence", () => {
  assert.equal(estimate(many(2, {}), "research"), undefined);
  const rows = [...many(8, { calls: 5, ms: 60_000 }), ...many(2, { calls: 40, ms: 600_000 })];
  const e = estimate(rows, "research")!;
  assert.equal(e.basedOn, 10);
  assert.equal(e.calls, 5);
  assert.equal(e.minutes, 1);
  assert.equal(e.worst.calls, 40);
  assert.equal(e.worst.minutes, 10);
  assert.equal(estimate([...rows, ...many(10, { outcome: "cancelled" })], "research")!.basedOn, 10, "a cancelled task says nothing about how long one takes");
});

test("the report says what is measured and what is not", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ledger-")), "strategy.jsonl");
  const l = createStrategyLedger({ file });
  assert.match(l.report(), /nothing is measured/);
  for (let i = 0; i < 6; i++) l.record(record());
  const r = l.report("research please");
  assert.match(r, /research: 6 tasks, 100% finished/);
  assert.match(r, /models with enough tasks to rate: groq\/openai\/gpt-oss-120b 100% of 6/);
  assert.match(r, /team of specialists: unproven/);
  assert.ok(!r.includes("Suez"), "no task text");
});

test("review finding: a task Michael stopped or a restart cut off does not lower a model's score or a team's record", () => {
  const row = (outcome: string, model = "groq/a", team = false) => ({ at: "2026-12-13T10:00:00Z", category: "research", outcome, models: [model], calls: 3, tokens: 100, ms: 1000, costUsd: 0, team, delegate: false, tools: {} }) as never;
  const rows = [...Array.from({ length: 9 }, () => row("done")), ...Array.from({ length: 20 }, () => row("cancelled"))];
  assert.equal(modelStats(rows, "research")[0]!.doneRate, 1);
  assert.ok(modelScore(rows, "groq/a", "research") > 0);
});

test("E-775: a poor record counts for a month, so a model that was put last is tried again", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ledger-")), "strategy.jsonl");
  const start = Date.parse("2026-12-01T10:00:00.000Z"), day = 86_400_000;
  let now = start;
  const l = createStrategyLedger({ file, now: () => now });
  const finish = (status: TaskRecord["status"], at = now) => l.record(record({ status, startedAt: new Date(at - 60_000).toISOString(), endedAt: new Date(at).toISOString() }));
  for (let i = 0; i < 8; i++) finish("failed");
  const score = () => l.modelScore("groq/openai/gpt-oss-120b", "research");
  assert.equal(score(), -3);
  now = start + 29 * day;
  assert.equal(score(), -3, "a month has not passed");
  now = start + 31 * day;
  assert.equal(score(), 0, "nobody asked it for a month because of that record: it is an unknown model again");
  // It does well now: its old failures no longer hold it back. It fails again: it is put last again.
  for (let i = 0; i < 8; i++) finish("done");
  assert.equal(score(), 3);
  now += 31 * day;
  for (let i = 0; i < 8; i++) finish("failed");
  assert.equal(score(), -3);
});

test("the score of every free model is worked out once per finished task, not once per comparison", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ledger-")), "strategy.jsonl");
  const at = new Date().toISOString();
  fs.writeFileSync(file, Array.from({ length: 2000 }, (_, i) => JSON.stringify(row({ at, models: [`groq/m${i % 4}`], outcome: i % 5 ? "done" : "failed" }))).join("\n") + "\n");
  const l = createStrategyLedger({ file });
  const t = performance.now();
  // Ordering 100 free models for one request asks about 500 times: this is 40 requests. It took 0.3 s for each of them.
  for (let i = 0; i < 20_000; i++) l.modelScore(`groq/m${i % 100}`, "research");
  const ms = performance.now() - t;
  assert.ok(ms < 2_000, `${Math.round(ms)} ms`);
  assert.equal(l.modelScore("groq/m1", "research"), 2);
});
