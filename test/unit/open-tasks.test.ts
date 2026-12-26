import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactRecord } from "../../src/shared/logger.ts";
import { beginOpenTask, describeInterrupted, openTasksFile, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { recentTasks } from "../../src/memory/tasks.ts";
import { testApp } from "./helpers.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-open-"));

// Bug B-10: a restart in the middle of a task left no record of it or of what it had already done.
test("a task cut off by a restart becomes an 'interrupted' record with the steps that ran; a finished one leaves nothing", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  const journal = openTasksFile(tasksFile);
  // What a process that died left behind (another pid): one task finished, one cut off after two steps.
  const lines = [
    { t: "start", id: "t-done", sessionId: "s1", objective: "say hello", startedAt: "2026-12-01T10:00:00.000Z", pid: 1 },
    { t: "start", id: "t-cut", sessionId: "s2", objective: "email the report to Bob and file it", startedAt: "2026-12-01T10:01:00.000Z", pid: 1 },
    { t: "step", id: "t-cut", tool: "read_file", ok: true },
    { t: "end", id: "t-done" },
    { t: "step", id: "t-cut", tool: "email_send", ok: true },
    { t: "step", id: "t-cut", tool: "write_file", ok: false },
  ];
  fs.writeFileSync(journal, lines.map((l) => JSON.stringify(l)).join("\n") + '\n{"t":"step","id":"t-cut","tool":"half-writ');
  const cut = recoverInterrupted(tasksFile, { now: () => Date.parse("2026-12-01T10:05:00Z") });
  assert.deepEqual(cut.map((r) => [r.id, r.status, r.sessionId]), [["t-cut", "interrupted", "s2"]]);
  assert.deepEqual(cut[0]!.steps.map((s) => [s.tool, s.ok]), [["read_file", true], ["email_send", true], ["write_file", false]]);
  assert.equal(recentTasks(tasksFile, 5)[0]?.status, "interrupted");
  assert.equal(fs.readFileSync(journal, "utf8"), "");
  assert.deepEqual(recoverInterrupted(tasksFile), [], "told once, not at every start");
  const text = describeInterrupted(cut, (tool) => tool !== "read_file");
  assert.match(text, /email the report to Bob/);
  assert.match(text, /2 steps had run, including ones that change things: email_send/);
  assert.match(text, /did not run it again/);
});

test("the journal follows a running task and is empty again when the last task ends", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  const a = beginOpenTask(tasksFile, { id: "a", sessionId: "s", objective: "first", startedAt: new Date().toISOString() });
  const b = beginOpenTask(tasksFile, { id: "b", sessionId: "s", objective: "second", startedAt: new Date().toISOString() });
  a.step({ tool: "web_search", ok: true });
  assert.match(fs.readFileSync(openTasksFile(tasksFile), "utf8"), /"tool":"web_search"/);
  assert.deepEqual(recoverInterrupted(tasksFile), [], "tasks still running in this process are not 'interrupted'");
  a.end();
  assert.match(fs.readFileSync(openTasksFile(tasksFile), "utf8"), /"id":"b"/);
  b.end();
  assert.equal(fs.readFileSync(openTasksFile(tasksFile), "utf8"), "");
});

test("a real task writes itself into the journal and clears it when it ends", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "get_datetime", input: {} }] }, { reply: "done" }] });
  const session = app.orchestrator.createSession();
  await app.orchestrator.handle(session, "what time is it");
  assert.equal(fs.readFileSync(path.join(dataDir, "tasks-open.jsonl"), "utf8"), "");
  const record = app.recentTasks(1)[0]!;
  assert.notEqual(record.status, "interrupted");
  assert.ok(record.steps.some((x) => x.tool === "get_datetime"));
});

// ISSUES E-87: the interrupted record was redacted as one serialized line, which cut `\"` in half; the line was then
// skipped by every reader, so the "it was cut off" record was lost.
test("E-87: an interrupted task whose words hold a quoted password is recorded as a line that parses", () => {
  const tasksFile = path.join(dir(), "tasks.jsonl");
  fs.writeFileSync(openTasksFile(tasksFile), JSON.stringify({ t: "start", id: "t-pw", sessionId: "s", objective: 'log in with "password: Secret12!" and pay', startedAt: "2026-12-01T10:01:00.000Z", pid: 1 }) + "\n");
  recoverInterrupted(tasksFile, { redact: (t) => redactRecord(t, []) });
  const line = fs.readFileSync(tasksFile, "utf8").trim();
  const rec = JSON.parse(line) as { objective: string; status: string };
  assert.equal(rec.status, "interrupted");
  assert.equal(rec.objective, 'log in with "password: [REDACTED]" and pay');
  assert.equal(recentTasks(tasksFile, 5)[0]?.id, "t-pw");
});

// ISSUES E-87, the live path: the task record and the saved conversation of a request with a quoted password. Before,
// the record line did not parse (the task vanished from history) and saving the conversation threw.
test("E-87: a real task with a quoted password keeps a parsable record and a saved conversation, secret removed", async () => {
  // A message with a password goes only to a model that keeps it private (E-93), so not to Gemini.
  const { app, dataDir } = testApp({ groq: [{ reply: "noted" }] });
  const session = app.orchestrator.createSession();
  await app.orchestrator.handle(session, 'my bank login is "password: Secret12!" remember nothing');
  const record = app.recentTasks(1)[0]!;
  assert.match(record.objective, /"password: \[REDACTED\]" remember/);
  const sessionsDir = path.join(dataDir, "sessions");
  const saved = fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".json")).map((f) => fs.readFileSync(path.join(sessionsDir, f), "utf8"));
  assert.ok(saved.length > 0);
  for (const text of saved) {
    JSON.parse(text);
    assert.doesNotMatch(text, /Secret12/);
  }
});
