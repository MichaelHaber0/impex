// E-417: behaviour of the running-task journal (src/brain/open-tasks.ts) that the first tests did not reach:
// unknown outcomes, plans and denied steps carried into the interrupted record, a journal or task log that cannot be
// written, and the message to Michael when many tasks or open plan steps were cut off.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beginOpenTask, describeInterrupted, openTasksFile, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import type { TaskRecord } from "../../src/brain/agent.ts";
import type { Plan } from "../../src/brain/plan.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-open-rec-"));
const journalOf = (lines: unknown[]) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
const OTHER_PID = 1; // a process that is gone
const plan = (statuses: string[]): Plan => ({ steps: statuses.map((status, i) => ({ id: `s${i + 1}`, text: `step ${i + 1}`, status })) }) as unknown as Plan;

test("no journal at all: nothing was interrupted and nothing is written", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  assert.deepEqual(recoverInterrupted(tasksFile), []);
  assert.equal(fs.existsSync(tasksFile), false);
  assert.equal(fs.existsSync(openTasksFile(tasksFile)), false);
});

test("an action that was running when IMPEX died is recorded as 'outcome unknown'; one that returned is not", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  fs.writeFileSync(openTasksFile(tasksFile), journalOf([
    { t: "start", id: "pay", sessionId: "s1", objective: "pay the invoice and email Rita", startedAt: "2026-12-01T10:00:00.000Z", pid: OTHER_PID },
    { t: "inflight", id: "pay", tool: "payment_send" },
    { t: "step", id: "pay", tool: "payment_send", ok: true }, // it returned: no longer running
    { t: "inflight", id: "pay", tool: "email_send" }, // died here
  ]));
  const [r] = recoverInterrupted(tasksFile);
  assert.ok(r);
  assert.deepEqual(r.steps.map((s) => [s.tool, s.ok, Boolean(s.unknown)]), [["payment_send", true, false], ["email_send", false, true]]);
  assert.equal(r.steps[1]!.risk, "consequential");
  assert.match(r.steps[1]!.output, /Outcome unknown/);
  const text = describeInterrupted([r], () => true);
  assert.match(text, /email_send was running when IMPEX stopped: its outcome is unknown, so check it before doing it again\./);
  assert.match(text, /1 step had run, including ones that change things: payment_send/);
});

test("lines that are not the journal's (no id, no objective, unknown task, broken plan) are skipped", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  fs.writeFileSync(openTasksFile(tasksFile), [
    "null",
    JSON.stringify({ t: "start", sessionId: "s", objective: "no id" }),
    JSON.stringify({ t: "start", id: "no-objective", sessionId: "s", startedAt: "2026-12-01T10:00:00.000Z", pid: OTHER_PID }),
    JSON.stringify({ t: "step", id: "ghost", tool: "shell", ok: true }),
    JSON.stringify({ t: "inflight", id: "ghost", tool: "email_send" }),
    JSON.stringify({ t: "plan", id: "ghost", plan: { steps: [] } }),
    JSON.stringify({ t: "start", id: "real", sessionId: "s", objective: "file the receipts", startedAt: "2026-12-01T10:00:00.000Z", pid: OTHER_PID }),
    JSON.stringify({ t: "plan", id: "real", plan: { steps: "not a list" } }),
    JSON.stringify({ t: "inflight", id: "real" }),
    "",
  ].join("\n"));
  const cut = recoverInterrupted(tasksFile);
  assert.deepEqual(cut.map((r) => r.id), ["real"]);
  assert.deepEqual(cut[0]!.steps, []);
  assert.equal(cut[0]!.plan, undefined);
});

test("the interrupted record keeps the newest plan, denied steps and the unattended source", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  fs.writeFileSync(openTasksFile(tasksFile), journalOf([
    { t: "start", id: "g", sessionId: "s", objective: "clean up the inbox", startedAt: "2026-12-01T10:00:00.000Z", pid: OTHER_PID, unattended: "goal" },
    { t: "plan", id: "g", plan: plan(["pending", "pending", "pending"]) },
    { t: "step", id: "g", tool: "email_search", ok: true },
    { t: "step", id: "g", tool: "email_delete", ok: false, denied: true },
    { t: "plan", id: "g", plan: plan(["done", "in_progress", "pending"]) },
  ]));
  const [r] = recoverInterrupted(tasksFile);
  assert.ok(r);
  assert.equal(r.unattended, "goal");
  assert.deepEqual(r.plan?.steps.map((s) => s.status), ["done", "in_progress", "pending"]);
  assert.deepEqual(r.steps.map((s) => [s.tool, s.ok, s.denied === true]), [["email_search", true, false], ["email_delete", false, true]]);
  // The record on disk is the same, so Tasks shows it after a restart.
  const saved = JSON.parse(fs.readFileSync(tasksFile, "utf8").trim()) as TaskRecord;
  assert.deepEqual(saved.plan?.steps.map((s) => s.status), ["done", "in_progress", "pending"]);
  // A denied step did not run: it is neither counted nor listed as a change.
  const text = describeInterrupted([r], () => true);
  assert.match(text, /1 step had run, including ones that change things: email_search\./);
  assert.match(text, / 2 of its 3 plan steps were still open\./);
});

test("a task this process is still running stays in the journal with its plan and running action", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  const live = beginOpenTask(tasksFile, { id: "live", sessionId: "s", objective: "send the weekly report", startedAt: new Date().toISOString() });
  live.plan(plan(["in_progress"]));
  live.inflight("email_send");
  assert.deepEqual(recoverInterrupted(tasksFile), []);
  const kept = fs.readFileSync(openTasksFile(tasksFile), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { t: string });
  assert.deepEqual(kept.map((l) => l.t), ["start", "plan", "inflight"]);
  live.end();
  assert.equal(fs.readFileSync(openTasksFile(tasksFile), "utf8"), "");
});

test("a task handle writes nothing after it ended, and ending twice is harmless", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  const a = beginOpenTask(tasksFile, { id: "a", sessionId: "s", objective: "first", startedAt: new Date().toISOString() });
  const b = beginOpenTask(tasksFile, { id: "b", sessionId: "s", objective: "second", startedAt: new Date().toISOString() });
  a.end();
  a.end();
  a.step({ tool: "shell", ok: true });
  a.inflight("email_send");
  a.plan(plan(["pending"]));
  const lines = fs.readFileSync(openTasksFile(tasksFile), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { t: string; id: string });
  assert.deepEqual(lines.map((l) => `${l.t}:${l.id}`), ["start:a", "start:b", "end:a"], "one end line, nothing after it");
  b.end();
});

test("a journal that cannot be written never stops the task", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  fs.mkdirSync(openTasksFile(tasksFile)); // a folder where the journal file should be
  const t = beginOpenTask(tasksFile, { id: "x", sessionId: "s", objective: "anything", startedAt: new Date().toISOString() });
  assert.doesNotThrow(() => {
    t.step({ tool: "shell", ok: true });
    t.inflight("email_send");
    t.plan(plan(["pending"]));
    t.end();
  });
  assert.ok(fs.statSync(openTasksFile(tasksFile)).isDirectory());
});

test("when the task log cannot be written, recovery reports nothing and leaves the journal for the next start", () => {
  const base = dir();
  const tasksFile = path.join(base, "tasks.jsonl");
  fs.mkdirSync(tasksFile); // the task log cannot be appended to
  const journal = journalOf([{ t: "start", id: "cut", sessionId: "s", objective: "back up the photos", startedAt: "2026-12-01T10:00:00.000Z", pid: OTHER_PID }]);
  fs.writeFileSync(openTasksFile(tasksFile), journal);
  assert.deepEqual(recoverInterrupted(tasksFile), []);
  assert.equal(fs.readFileSync(openTasksFile(tasksFile), "utf8"), journal, "nothing lost: told at the next start instead");
  fs.rmdirSync(tasksFile);
  assert.deepEqual(recoverInterrupted(tasksFile).map((r) => r.id), ["cut"]);
});

test("the message lists five interrupted tasks, counts the rest, and speaks of them in the plural", () => {
  const record = (n: number): TaskRecord => ({
    id: `t${n}`, sessionId: "s", objective: `task number ${n}`, status: "interrupted", startedAt: "", endedAt: "", modelCalls: 0,
    tokens: { input: 0, output: 0 }, costUsd: 0, steps: [{ tool: "read_file", input: {}, ok: true, output: "", latencyMs: 0 }],
  }) as TaskRecord;
  const text = describeInterrupted([1, 2, 3, 4, 5, 6, 7].map(record), () => false);
  assert.match(text, /^IMPEX restarted while 7 tasks were still running\. I did not run them again/);
  assert.equal(text.split("\n").filter((l) => l.startsWith("- ")).length, 5);
  assert.match(text, /"task number 5"/);
  assert.doesNotMatch(text, /"task number 6"/);
  assert.match(text, /\(and 2 more, under Tasks\)/);
  assert.match(text, /1 step had run, none that change anything\./);
});
