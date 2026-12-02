// Resuming interrupted work (ADR-0095): a task cut off by a restart is carried on by itself when nothing it did can
// have changed anything; a task that sent, wrote or paid is only reported, as before (B-10).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openTasksFile, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { resumeInterrupted, splitResumable } from "../../src/cli/resume.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

function journal(tasksFile: string, tasks: Array<{ id: string; sessionId: string; objective: string; steps: string[]; inflight?: string; startedAt?: string }>) {
  const lines = tasks.flatMap((t) => [
    { t: "start", id: t.id, sessionId: t.sessionId, objective: t.objective, startedAt: t.startedAt ?? "2026-12-02T11:50:00.000Z", pid: 1 },
    ...t.steps.map((tool) => ({ t: "step", id: t.id, tool, ok: true })),
    ...(t.inflight ? [{ t: "inflight", id: t.id, tool: t.inflight }] : []),
  ]);
  fs.mkdirSync(path.dirname(tasksFile), { recursive: true });
  fs.writeFileSync(openTasksFile(tasksFile), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

test("only tasks whose steps changed nothing, with no action in flight, recent, are resumable", () => {
  const { app, dataDir } = testApp({});
  const tasksFile = path.join(dataDir, "tasks.jsonl");
  journal(tasksFile, [
    { id: "read", sessionId: "s1", objective: "what is the weather in Rome", steps: ["get_weather", "update_plan"] },
    { id: "sent", sessionId: "s2", objective: "email Bob", steps: ["email_send"] },
    { id: "flight", sessionId: "s3", objective: "search then email", steps: ["web_search"], inflight: "email_send" },
    { id: "old", sessionId: "s4", objective: "an old question", steps: [], startedAt: "2026-11-30T10:00:00.000Z" },
    { id: "nothing", sessionId: "s5", objective: "tell me a joke", steps: [] },
  ]);
  const cut = recoverInterrupted(tasksFile, { now: () => NOW });
  const { resume, report } = splitResumable(cut, app.tools, NOW);
  assert.deepEqual(resume.map((r) => r.id).sort(), ["nothing", "read"]);
  assert.deepEqual(report.map((r) => r.id).sort(), ["flight", "old", "sent"]);
});

test("a resumable task is carried on in its conversation and Michael is told the result", async () => {
  const { app, dataDir, gemini } = testApp({ gemini: [toolCall("1", "get_datetime", {}), { reply: "It is noon in Rome." }] });
  const tasksFile = path.join(dataDir, "tasks.jsonl");
  // The conversation as the checkpoint left it: his message, and nothing after it.
  app.sessions.save({ id: "s1", messages: [{ role: "user", text: "what time is it in Rome?" }] });
  journal(tasksFile, [{ id: "t1", sessionId: "s1", objective: "what time is it in Rome?", steps: [] }]);
  const told: string[] = [];
  const notify = app.notifier.notify.bind(app.notifier);
  app.notifier.notify = (text, o) => { told.push(text); return notify(text, o); };
  const cut = recoverInterrupted(tasksFile, { now: () => NOW });
  const results = await resumeInterrupted(app, splitResumable(cut, app.tools, NOW).resume);
  assert.deepEqual(results.map((r) => r.status), ["done"]);
  const s = app.sessions.load("s1")!;
  assert.equal(s.messages.at(-1)!.text, "It is noon in Rome.");
  // His question is not asked twice in the conversation.
  assert.equal(s.messages.filter((m) => m.role === "user" && m.text === "what time is it in Rome?").length, 1);
  assert.ok(told.some((t) => /carried on/i.test(t) && /It is noon in Rome/.test(t)), told.join("\n"));
  assert.equal(gemini.calls.length, 2);
});

test("a task whose conversation is gone is reported, not resumed", async () => {
  const { app, dataDir } = testApp({});
  const tasksFile = path.join(dataDir, "tasks.jsonl");
  journal(tasksFile, [{ id: "t1", sessionId: "gone", objective: "hello", steps: [] }]);
  const cut = recoverInterrupted(tasksFile, { now: () => NOW });
  const results = await resumeInterrupted(app, splitResumable(cut, app.tools, NOW).resume);
  assert.deepEqual(results.map((r) => r.status), ["skipped"]);
});
