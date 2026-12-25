// E-1571: a goal that ends without being finished handed over nothing. After many work sessions he read "Goal needs you" or "Goal
// paused", with the name of a folder inside IMPEX: the files a finished goal attaches (E-1424) were there and he could not open
// one, just when he is the one who has to look at them. Scripted model, real workspace files and downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type GoalRunOptions, recoverGoals, runGoalRound } from "../../src/goals/worker.ts";
import type { Goal } from "../../src/goals/store.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { readArtifact } from "../../src/tools/builtin/artifacts.ts";
import { readZip } from "../../src/workspace/artifacts.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
type Script = (ws: () => string) => FakeStep[];
const calls = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${name}-${Math.random().toString(36).slice(2)}`, name, input: input() }]; } } as FakeStep);
const open = calls("workspace_open", () => ({ title: "Coffee course", objective: "A course" }));
const write = (ws: () => string, file: string, content = `# ${file}\n`) => calls("workspace_write", () => ({ workspace: ws(), path: file, content }));
const read = (ws: () => string, file: string) => calls("workspace_read", () => ({ workspace: ws(), path: file }));

/** A goal run until it is no longer active, and the last thing he was told. */
async function run(objective: string, script: Script, o: { maxRounds?: number; now?: GoalRunOptions["now"]; between?: (t: ReturnType<typeof testApp>, g: Goal) => void } = {}) {
  const at = { dataDir: "" };
  const t = testApp({ gemini: script(() => fs.readdirSync(path.join(at.dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!) }, { IMPEX_MODEL_ORDER: "gemini" });
  at.dataDir = t.dataDir;
  const told: Array<{ text: string; title: string; files: string[] }> = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, m) { told.push({ text, title: m.title ?? "", files: m.files ?? [] }); } });
  const goal = t.app.goals.add({ title: "Coffee course", objective, maxRounds: o.maxRounds ?? 9 });
  for (let i = 0; i < 9 && t.app.goals.get(goal.id)!.status === "active"; i++) {
    await runGoalRound(t.app, t.app.goals.get(goal.id)!, { signal, restMs: 0, ...(o.now ? { now: o.now } : {}) });
    o.between?.(t, t.app.goals.get(goal.id)!);
  }
  const end = told.at(-1)!;
  const links = [...(end?.text ?? "").matchAll(/\[([^\]]+)\]\(\/v1\/artifacts\/([a-f0-9-]{36})\)/g)].map((m) => ({ name: m[1]!, file: readArtifact(t.dataDir, m[2]!) }));
  t.app.close();
  return { goal: t.app.goals.get(goal.id)!, end, links, told };
}

test("E-1571: a goal whose result IMPEX's own check does not accept hands over what is there, and says how to go on", async () => {
  const claim: FakeStep = { reply: "The script is written.\nGOAL: done" };
  const r = await run("Write a small script, total.js, that adds numbers up.", (ws) => [open, write(ws, "total.js", "console.log(1 + 1);\n"), ...Array.from({ length: 20 }, (_, i) => (i % 2 ? read(ws, "total.js") : claim))]);
  assert.equal(r.goal.status, "blocked", r.goal.notes);
  assert.equal(r.end.title, "Goal needs you: Coffee course");
  assert.match(r.end.text, /never tested or run to its end/);
  assert.deepEqual(r.links.map((l) => [l.name, l.file!.bytes.toString()]), [["total.js", "console.log(1 + 1);\n"]], r.end.text);
  assert.equal(r.end.files.length, 1, "a phone gets the file itself");
  assert.match(r.end.text, /As it is now: \[total\.js\]/);
  assert.match(r.end.text, new RegExp(`resume goal ${r.goal.id}`));
  assert.doesNotMatch(r.goal.notes, /\/v1\/artifacts\//, "its notes are for the next work session");
});

test("E-1571: a goal that used up its work sessions, its hours or stopped on faults hands over what there is", async () => {
  const some: Script = (ws) => [open, write(ws, "lesson-1.md"), { reply: "One lesson of four is written.\nGOAL: continue" }];
  const sessions = await run("Write a coffee course of four lessons.", some, { maxRounds: 1 });
  assert.equal(sessions.end.title, "Goal paused: Coffee course");
  assert.deepEqual(sessions.links.map((l) => l.name), ["lesson-1.md"], sessions.end.text);
  assert.equal(sessions.end.files.length, 1);

  let now = Date.now();
  const hours = await run("Write a coffee course of four lessons.", some, { now: () => now, between: () => { now += 100 * 3_600_000; } });
  assert.match(hours.end.text, /72-hour allowance/);
  assert.deepEqual(hours.links.map((l) => l.name), ["lesson-1.md"], hours.end.text);

  const refused: FakeStep = { fail: { status: 401 } };
  const stopped = await run("Write a coffee course of four lessons.", (ws) => [...some(ws), refused, refused, refused, refused, refused, refused]);
  assert.equal(stopped.goal.status, "failed");
  assert.equal(stopped.end.title, "Goal stopped: Coffee course");
  assert.deepEqual(stopped.links.map((l) => l.name), ["lesson-1.md"], stopped.end.text);
});

test("E-1571: a goal that took IMPEX down three times hands over what there is too", async () => {
  const r = await run("Write a coffee course of four lessons.", (ws) => [open, write(ws, "lesson-1.md"), { reply: "One lesson is written.\nGOAL: continue" }], { maxRounds: 1 });
  assert.equal(r.goal.status, "blocked");
  const t = testApp({});
  const ws = t.app.workspaces.create({ title: "Coffee course" });
  const told: Array<{ text: string; files: string[] }> = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, m) { told.push({ text, files: m.files ?? [] }); } });
  const goal = t.app.goals.add({ title: "Coffee course", objective: "Write a coffee course of four lessons.", maxRounds: 9 });
  ws.write("lesson-1.md", "# 1\n");
  t.app.goals.update(goal.id, { did: [{ tool: "workspace_write", input: { workspace: ws.id, path: "lesson-1.md" } }], interrupted: 2, running: { round: 2, startedAt: new Date().toISOString(), pid: 1 } });
  await recoverGoals(t.app);
  assert.equal(t.app.goals.get(goal.id)!.status, "failed");
  assert.match(told.at(-1)!.text, /As it is now: \[lesson-1\.md\]/);
  assert.equal(told.at(-1)!.files.length, 1);
  t.app.close();
});

test("E-1571: a goal's own question to him comes without the half-made files", async () => {
  const r = await run("Write a coffee course of four lessons.", (ws) => [open, write(ws, "lesson-1.md"), { reply: "One lesson is written.\nGOAL: blocked - Should the course be for beginners?" }]);
  assert.equal(r.end.title, "Goal needs you: Coffee course");
  assert.match(r.end.text, /^Should the course be for beginners\?/);
  assert.deepEqual([r.links, r.end.files], [[], []], r.end.text);
});

test("E-1952: a goal that he resumed hands over everything it made, not only what changed since then", async () => {
  // The third live goal: "Goal finished: Compare free invoicing tools ... Files: data.csv (3 KB)", without the report and the six notes.
  const objective = "Compare two tools: notes/<tool>.md for each, data.csv and report.md in the folder comparison.";
  const at = { dataDir: "" };
  const ws = () => fs.readdirSync(path.join(at.dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  const read1 = () => ["notes/wave.md", "notes/zoho.md", "report.md", "data.csv"].map((f) => read(ws, f));
  const t = testApp({ gemini: [
    open, write(ws, "notes/wave.md"), write(ws, "notes/zoho.md"), write(ws, "report.md"), write(ws, "data.csv", "tool\nWave\n"), { reply: "Zoho's page did not open.\nGOAL: blocked - Zoho's price" },
    write(ws, "data.csv", "tool\nWave\nZoho\n"), ...read1(), { reply: "All is there: two notes, data.csv and report.md.\nGOAL: done" },
  ] }, { IMPEX_MODEL_ORDER: "gemini" });
  at.dataDir = t.dataDir;
  const told: Array<{ text: string; title: string }> = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, m) { told.push({ text, title: m.title ?? "" }); } });
  const goal = t.app.goals.add({ title: "Compare tools", objective, maxRounds: 5 });
  await runGoalRound(t.app, goal, { signal, restMs: 0 });
  assert.equal(t.app.goals.get(goal.id)?.status, "blocked");
  // It is the next morning.
  const dir = path.join(at.dataDir, "workspaces", "owner", ws(), "files"), night = new Date(Date.now() - 10 * 3_600_000);
  for (const f of ["notes/wave.md", "notes/zoho.md", "report.md", "data.csv"]) fs.utimesSync(path.join(dir, f), night, night);
  Object.assign(t.app.goals.get(goal.id)!, { createdAt: new Date(night.getTime() - 60_000).toISOString() });
  t.app.goals.resume(goal.id, undefined, "Zoho is free");
  for (let i = 0; i < 4 && t.app.goals.get(goal.id)!.status === "active"; i++) await runGoalRound(t.app, t.app.goals.get(goal.id)!, { signal, restMs: 0 });
  const end = told.at(-1)!;
  assert.equal(end.title, "Goal finished: Compare tools", end.text);
  const link = end.text.match(/\[([^\]]+\.zip)\]\(\/v1\/artifacts\/([a-f0-9-]{36})\)/);
  assert.ok(link, end.text);
  assert.deepEqual([...readZip(readArtifact(t.dataDir, link[2]!)!.bytes)].map(([f]) => f).sort(), ["data.csv", "notes/wave.md", "notes/zoho.md", "report.md"]);
  t.app.close();
});
