// "/goal <what>" (ADR-0448, owner 2026-12-27: "add /goal to IMPEX where it dosent stop until the full goal is completed at high
// standard"). Scripted models; the real worker, store, workspaces and conversations.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseInput } from "../../src/cli/commands.ts";
import { MAX_STUCK, pointsBack, STANDARD, titleFrom, wantsFull } from "../../src/goals/full.ts";
import type { Goal } from "../../src/goals/store.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
const noModel: FakeStep = { fail: { status: 429 } };
const call = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${Math.random().toString(36).slice(2)}`, name, input: input() }]; } } as FakeStep);
const look = () => call("calculate", () => ({ expression: "1+1" }));

/** A goal started by the command, run `rounds` times. `at`: moves the clock before each round, so a wait is over. */
async function run(words: string, script: (write: (file: string, text: string) => FakeStep) => FakeStep[], rounds: number, patch: Partial<Goal> = {}, extra: Record<string, unknown> = {}) {
  let dataDir = "";
  const ws = () => fs.readdirSync(path.join(dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  const t = testApp({ gemini: script((file, text) => call("workspace_write", () => ({ workspace: ws(), path: file, content: text }))) }, {}, extra as never);
  dataDir = t.dataDir;
  const told: string[] = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, o) { told.push(`${o.title ?? ""}\n${text}`); } });
  const started = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), `/goal ${words}`, { signal });
  assert.equal(t.gemini.calls.length, 0, "started without a model");
  const { id } = t.app.goals.list()[0]!;
  if (Object.keys(patch).length) t.app.goals.update(id, patch);
  const states: string[] = [];
  for (let n = 0; n < rounds; n++) { await runGoalRound(t.app, t.app.goals.get(id)!, { signal, restMs: 0 }); states.push(t.app.goals.get(id)!.status); }
  const goal = t.app.goals.get(id)!;
  t.app.close();
  const prompts = [...new Set(t.gemini.calls.flatMap((c) => c.messages).filter((m) => m.role === "user").map((m) => m.text))];
  return { goal, told, prompts, states, started: started.text, checks: prompts.filter((p) => p.startsWith("Independent audit")) };
}
const open = call("workspace_open", () => ({ title: "Work", objective: "The work" }));
const done: FakeStep = { reply: "Your greeting is in hello.md.\nGOAL: done" };
const HELLO = "Write hello.md with a warm greeting for new customers";
const holds = (n: number, but: Record<number, string> = {}) => ({ reply: [...Array.from({ length: n }, (_, i) => (but[i + 1] ? `FAIL: ${i + 1}. ${but[i + 1]}` : `HOLDS: ${i + 1}. seen`)), `AUDIT: ${Object.keys(but).length} failed of ${n}`].join("\n") });

test("/goal starts a goal at once and without a model, shows it, holds it, goes on with it and ends it", async () => {
  const { app, gemini, groq } = testApp({ gemini: [noModel], groq: [noModel] });
  const session = app.orchestrator.createSession(), say = async (t: string) => (await app.orchestrator.handle(session, t, { signal })).text;
  assert.match(await say("/goal"), /^No goal is running\. Send \/goal and what you want done/);
  const words = "Please write a course on bees in eight lessons. Each lesson has a quiz.";
  assert.match(await say(`/goal ${words}`), /^Goal started: "Write a course on bees in eight lessons"\. I keep at it.*until the whole of it is done/);
  const g = app.goals.list()[0]!;
  assert.deepEqual([g.full, g.objective, g.status, g.parentSession], [true, words, "active", session.id]);
  assert.match(await say("/goal"), /^- Write a course on bees in eight lessons: working\n\/goal stop holds it/);
  assert.match(await say(`/goal ${words}`), /is a goal already\. It goes on now/);
  assert.equal(app.goals.list().length, 1);
  assert.match(await say("/goal stop"), /^Paused/);
  assert.ok(app.goals.get(g.id)!.paused);
  assert.match(await say("/GOAL resume"), /^Resumed/);
  assert.match(await say(`/goal cancel ${g.id}`), /^Cancelled/);
  assert.match(await say("/goal stop"), /^No goal is running\.$/);
  assert.match(await say("/goal hi"), /Tell me a little more/);
  assert.equal(gemini.calls.length + groq.calls.length, 0);
  app.close();
});

test("words that point back at the conversation go to a model, whose goal does not stop either; plain words for it count too", async () => {
  for (const w of ["finish that", "do it", "the second one", "build what we discussed", "make this perfect"]) assert.equal(pointsBack(w), true, w);
  for (const w of ["write a book about dogs and send it to me", "Make sure that my shop has a page for each product", "plan a week in Rome"]) assert.equal(pointsBack(w), false, w);
  for (const w of ["/goal finish that", "Build me a site and don't stop until it's done", "keep going, never stop until everything is finished", "do not give up until the tests work"]) assert.equal(wantsFull(w), true, w);
  for (const w of ["don't stop until 5 pm", "my goal is to run", "what does /goal do", "/goals", "stop when it's done"]) assert.equal(wantsFull(w), false, w);
  assert.equal(titleFrom("# Launch kit\nfor my shop"), "Launch kit");
  assert.deepEqual([parseInput("/goal write a book").type, parseInput("/goals").type], ["message", "command"]);
  const t = testApp({ gemini: [call("start_goal", () => ({ title: "The bee course", objective: "Finish the course on bees that was begun here" })), { reply: "Started." }] });
  await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "/goal finish that", { signal, approve: async () => true });
  assert.equal(t.app.goals.list()[0]?.full, true);
  t.app.close();
});

test("a short request is checked too, for its quality as well; what does not hold comes back, and only a check that finds nothing ends it", async () => {
  const weak = "The result is good work of its kind - hello.md line 1 is a single word";
  const r = await run(HELLO, (write) => [
    open, write("hello.md", "Hello"), done,
    look(), look(), look(), holds(5, { 4: weak }), look(), { reply: `FAIL: 1. ${weak}\nAUDIT: 1 failed of 1` },
    write("hello.md", "Welcome! We are glad that you are here."), done,
    look(), look(), look(), holds(2),
  ], 2);
  assert.deepEqual([r.states, r.goal.audits], [["active", "done"], 2], r.goal.notes);
  const first = r.checks[0]!;
  assert.match(first, /1\. Write hello\.md with a warm greeting for new customers\n/);
  for (const s of STANDARD) assert.ok(first.includes(`${s} [standard]`), s);
  assert.match(first, /hold every date against today's/);
  assert.match(first, /"""Your greeting is in hello\.md\."""/);
  const next = r.prompts.find((p) => /work session 2 of as many as it takes/.test(p))!;
  assert.match(next, /refuted 1 point of the work: "The result is good work/);
  assert.match(r.checks.at(-1)!, /The result is good work[\s\S]*What the closing message says/, "a new session has a new closing message, so that is looked at again");
  assert.equal(r.told.length, 1);
  assert.match(r.told[0]!, /^Goal finished: /);
});

test("sessions and hours do not end it", async () => {
  const on: FakeStep = { reply: "One more part is written.\nGOAL: continue" };
  const r = await run(HELLO, () => [look(), on, look(), on], 2, { maxRounds: 1, maxHours: 1, startedAt: new Date(Date.now() - 200 * 3_600_000).toISOString(), costUsd: 1e6 });
  assert.deepEqual([r.goal.status, r.goal.rounds], ["active", 2], r.goal.needs);
});

test("it gives up only the second time in a row, and then says plainly what it needs or that it cannot be done", async () => {
  const no: FakeStep = { reply: "I read the rules of the contest.\nGOAL: impossible - the contest closed in 2019; the nearest is the one in May" };
  const r = await run("Enter my poem in the 2019 contest", () => [look(), no, look(), no], 2);
  assert.deepEqual([r.states, r.told.length], [["active", "failed"], 1]);
  assert.match(r.prompts.find((p) => /work session 2/.test(p))!, /ended with "impossible: the contest closed[\s\S]*Look for another way now/);
  assert.match(r.told[0]!, /^This cannot be done: [\s\S]*the contest closed in 2019/);
  const ask: FakeStep = { reply: "The order needs a size.\nGOAL: blocked - the size of the shirt" }, on: FakeStep = { reply: "Found it in his notes.\nGOAL: continue" };
  const found = await run("Order the shirt for the team party", () => [look(), ask, look(), on, look(), ask], 3);
  assert.deepEqual([found.states, found.told.length], [["active", "active", "active"], 0], "it found another way in between");
});

test("a lasting fault holds it up and does not end it: he is told once, and it tries on", async () => {
  const r = await run(HELLO, () => Array.from({ length: 30 }, () => ({ fail: { status: 401 } }) as FakeStep), 6);
  assert.deepEqual([r.goal.status, r.goal.errors], ["active", 6]);
  assert.equal(r.told.filter((t) => t.startsWith("Held up: ")).length, 1, r.told.join("\n"));
  assert.ok(Date.parse(r.goal.nextRunAt) - Date.now() > 50 * 60_000);
});

test("a check that cannot be made is made again, not skipped; a long string of updates does not end it", async () => {
  const r = await run(HELLO, (write) => [open, write("hello.md", "Hello"), done, ...Array.from({ length: 6 }, () => ({ reply: "Looks fine to me." }) as FakeStep).flatMap((x) => [x, x])], 6);
  assert.equal(r.goal.status, "active");
  assert.ok(r.goal.auditMisses! >= 5 && r.goal.auditMisses! < MAX_STUCK, String(r.goal.auditMisses));
  const { app } = testApp({});
  const g = app.goals.add({ title: "Long", objective: HELLO, maxRounds: 9, full: true });
  for (let i = 0; i < 4; i++) { app.goals.update(g.id, { running: { round: 1, startedAt: new Date().toISOString(), pid: 1 } }); app.goals.recoverRunning(); }
  assert.equal(app.goals.get(g.id)!.status, "active");
  app.close();
});
