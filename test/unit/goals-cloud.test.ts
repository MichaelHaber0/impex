import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { cloudGoals, type CloudRunner } from "../../src/execution/tools.ts";
import { createGoalStore } from "../../src/goals/store.ts";
import { goalTools, type CloudGoals } from "../../src/goals/tools.ts";
import { manageAction } from "../../src/manage.ts";
import { testApp } from "./helpers.ts";

function setup(t: TestContext, cloud?: Partial<CloudGoals> & { added?: unknown[] }) {
  const dir = mkdtempSync(join(tmpdir(), "impex-goals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createGoalStore(join(dir, "goals.json"));
  const added: unknown[] = cloud?.added ?? [];
  const c: CloudGoals | undefined = cloud ? {
    mode: cloud.mode ?? (() => "both"),
    add: cloud.add ?? (async (g) => { added.push(g); return `Started goal [g_0000aaaa] "${g.title}".`; }),
    list: cloud.list ?? (async () => "[g_0000aaaa] Server goal (active, session 1/20, $0.00)"),
  } : undefined;
  const tools = goalTools(store, { maxRounds: 20 }, c);
  const tool = (name: string) => tools.find((x) => x.name === name)!;
  const run = (name: string, input: unknown) => tool(name).run(tool(name).input.parse(input), { signal: AbortSignal.timeout(1000), now: Date.now, fetch, sessionId: "s1" } as never);
  return { store, added, tool, run };
}
const goal = { title: "Watch prices", objective: "Check the kettle price daily and tell me when it drops" };

test("without a linked server start_goal has no `where` and starts the goal here", async (t) => {
  const { store, tool, run } = setup(t);
  assert.ok(!("where" in (z.toJSONSchema(tool("start_goal").input) as { properties: object }).properties));
  assert.match(String(await run("start_goal", goal)), /^Started goal/);
  assert.equal(store.list().length, 1);
});

test("where: cloud puts the goal on the always-on server and nothing here; the default stays here", async (t) => {
  const { store, added, run } = setup(t, {});
  assert.match(String(await run("start_goal", { ...goal, where: "cloud" })), /^On the cloud server: Started goal/);
  assert.deepEqual(added, [{ title: goal.title, objective: goal.objective, maxRounds: 20 }]);
  assert.equal(store.list().length, 0);
  await run("start_goal", { title: "Local job", objective: "Tidy the downloads folder on this computer" });
  assert.equal(store.list().length, 1);
  assert.equal(added.length, 1);
});

test("Michael's 'Where work runs' setting decides: cloud only sends every goal there, computer only refuses the server", async (t) => {
  const cloudOnly = setup(t, { mode: () => "cloud" });
  await cloudOnly.run("start_goal", { ...goal, where: "here" });
  assert.equal(cloudOnly.added.length, 1);
  assert.equal(cloudOnly.store.list().length, 0);
  const pcOnly = setup(t, { mode: () => "computer" });
  await assert.rejects(pcOnly.run("start_goal", { ...goal, where: "cloud" }), /computer only/);
  assert.equal(pcOnly.added.length, 0);
});

test("a server that cannot take the goal is reported as nothing started", async (t) => {
  const { store, run } = setup(t, { add: async () => { throw new Error("ssh exit 255"); } });
  await assert.rejects(run("start_goal", { ...goal, where: "cloud" }), /nothing was started there: ssh exit 255/);
  assert.equal(store.list().length, 0);
});

test("list_goals shows this computer's goals and the server's, and still answers when the server cannot be read", async (t) => {
  const { run } = setup(t, {});
  await run("start_goal", goal);
  const out = String(await run("list_goals", {}));
  assert.match(out, /On this computer:\n\[g_[0-9a-f]{8}\] Watch prices/);
  assert.match(out, /On the cloud server.*\n\[g_0000aaaa\] Server goal/);
  const down = setup(t, { list: async () => { throw new Error("timed out"); } });
  assert.match(String(await down.run("list_goals", {})), /could not be read: timed out/);
});

test("cloudGoals speaks the cloud link's one-line JSON and reports an older server plainly", async () => {
  const sent: [string, string][] = [];
  const answers = [
    JSON.stringify({ ok: true, text: "Started goal [g_12345678] \"Watch prices\"." }),
    JSON.stringify({ ok: true, goals: [{ id: "g_12345678", title: "Watch prices", status: "active", rounds: 2, maxRounds: 20, costUsd: 0 }] }),
    JSON.stringify({ ok: false, error: "Five goals are already running." }),
    "Use: machine | task",
  ];
  const run: CloudRunner = async (command, stdin) => { sent.push([command, stdin]); return `noise\n${answers.shift()}\n`; };
  const c = cloudGoals(run, () => "both");
  assert.equal(await c.add({ title: "Watch prices", objective: "x".repeat(20), maxRounds: 5 }), "Started goal [g_12345678] \"Watch prices\".");
  assert.deepEqual(JSON.parse(sent[0]![1]), { op: "add", title: "Watch prices", objective: "x".repeat(20), maxRounds: 5 });
  assert.equal(sent[0]![0], "goal");
  assert.equal(await c.list(), "[g_12345678] Watch prices (active, session 2/20, $0.00)");
  await assert.rejects(c.add({ title: "a", objective: "b", maxRounds: 1 }), /Five goals/);
  await assert.rejects(c.list(), /older IMPEX/);
});

test("E-1696: a goal written after outside text says so on the server, with what he wrote himself", async () => {
  const { app } = testApp({});
  const run: CloudRunner = async (_command, stdin) => { // what the server's script does with it (src/cli/cloud.ts goal)
    const { title, objective, maxRounds } = JSON.parse(stdin) as { title: string; objective: string; maxRounds: number };
    const r = await manageAction(app, { kind: "goal", action: "add", title, prompt: objective, sessions: maxRounds });
    return JSON.stringify(r.data);
  };
  const c = cloudGoals(run, () => "both"), said = 'look at the "kettle" page and keep watching it';
  await c.add({ ...goal, maxRounds: 5 });
  await c.add({ title: "Kettle report", objective: "k".repeat(2000), maxRounds: 5, outside: true, said });
  await c.add({ title: "Kettle prices", objective: "p".repeat(2000), maxRounds: 5, outside: true, said: `${"\n".repeat(8000)}${said}` }); // as long as it gets
  const marks = Object.fromEntries(app.goals.list().map((g) => [g.title, [g.objective, g.outside, g.ask]]));
  assert.deepEqual(marks, {
    [goal.title]: [goal.objective, undefined, undefined], "Kettle report": ["k".repeat(2000), true, said], "Kettle prices": ["p".repeat(2000), true, said],
  });
});
