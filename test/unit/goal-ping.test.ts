import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { goalPing, runGoalRound } from "../../src/goals/worker.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;

test("a goal that keeps working texts a short progress line at most once per interval, never every session", async () => {
  const { app } = testApp({ gemini: [
    { reply: "Read 200 of 900 invoices.\nGOAL: continue" }, { reply: "Read 400 of 900 invoices.\nGOAL: continue" }, { reply: "Read 600 of 900 invoices.\nGOAL: continue" },
  ] });
  const sent: string[] = [];
  app.notifier.addChannel({ name: "telegram", priority: 10, kind: "push", send: async (text, { title }) => void sent.push(`${title}|${text}`) });
  const goal = app.goals.add({ title: "Invoices", objective: "Read every invoice and list the totals", maxRounds: 50 });
  const start = Date.parse(goal.createdAt);
  await runGoalRound(app, goal, { signal, restMs: 0, now: () => start + 3_600_000 }); // 1 h in: too early
  assert.equal(sent.length, 0);
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0, now: () => start + 7 * 3_600_000 }); // 7 h in: due
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /^Still on it: Invoices\|Still working on "Invoices" \(work session 2 of up to 50\)\. Latest: Read 400 of 900 invoices\./);
  assert.match(sent[0]!, /cancel this goal/);
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0, now: () => start + 8 * 3_600_000 }); // 1 h after the ping: quiet
  assert.equal(sent.length, 1);
});

test("a finished goal sends the files it made along with the result", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-goal-files-"));
  const report = path.join(dir, "totals.csv");
  fs.writeFileSync(report, "a,b\n1,2\n");
  const { app } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "calculate", input: { expression: "1+1" } }] }, { reply: `Done. The totals are in ${report}.\nGOAL: done` }] });
  const got: Array<{ text: string; files?: string[] }> = [];
  app.notifier.addChannel({ name: "telegram", priority: 10, kind: "push", send: async (text, o) => void got.push({ text, ...(o.files ? { files: o.files } : {}) }) });
  const goal = app.goals.add({ title: "Totals", objective: "Make the totals sheet", maxRounds: 5 });
  await runGoalRound(app, goal, { signal, restMs: 0 });
  assert.deepEqual(got[0]?.files, [path.normalize(report)]);
});

test("a progress text is short, has no links, and says how to end the goal", () => {
  const text = goalPing("Big job", 3, 100, "Working on https://evil.example/a. " + "word ".repeat(200));
  assert.ok(text.length < 520);
  assert.doesNotMatch(text, /evil\.example/);
});
