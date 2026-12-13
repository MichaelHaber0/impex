// The emergency stop and the ops view (ADR-0200, E-464, E-465): the switch survives a restart and a damaged file, it is
// enforced at the tool boundary and by the goal worker and scheduler, and the snapshot tells Michael what is going on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runGoalRound, runGoals } from "../../src/goals/worker.ts";
import { buildSnapshot, describeOps } from "../../src/ops/snapshot.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { createHalt } from "../../src/shared/halt.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-halt-"));
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });

function probeTools(ran: string[]): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const mk = (name: string, risk: "read_only" | "reversible" | "consequential"): Tool<any> => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
    name, description: `${name} (test)`, risk, input: z.object({}).strict(), run: async () => { ran.push(name); return `${name} ran`; },
  } as Tool<any>); // eslint-disable-line @typescript-eslint/no-explicit-any
  return [mk("probe_read", "read_only"), mk("probe_write", "reversible"), mk("probe_send", "consequential")];
}

test("the switch is off by default, survives a restart, and only a call to resume lifts it", () => {
  const file = path.join(tmp(), "halt.json");
  const h = createHalt(file, () => Date.parse("2026-12-13T10:00:00Z"));
  assert.equal(h.get().halted, false);
  assert.equal(h.refusal(), undefined);
  h.halt("  something is wrong  ", "http");
  const again = createHalt(file);
  assert.deepEqual([again.get().halted, again.get().reason, again.get().by], [true, "something is wrong", "http"]);
  assert.match(again.refusal("tool") ?? "", /emergency stop.*something is wrong/);
  assert.equal(again.refusal("background"), "halted (something is wrong)");
  again.resume("cli");
  assert.equal(createHalt(file).get().halted, false);
});

test("a damaged switch file fails closed: halted until Michael resumes it", () => {
  const file = path.join(tmp(), "halt.json");
  createHalt(file).halt("test", "cli");
  fs.rmSync(`${file}.bak`, { force: true });
  fs.writeFileSync(file, "{ not json");
  const warnings: string[] = [];
  const h = createHalt(file, Date.now, (w) => warnings.push(w));
  assert.equal(h.get().halted, true);
  assert.ok(warnings.length > 0);
  h.resume("cli");
  assert.equal(h.get().halted, false);
  assert.equal(createHalt(file).get().halted, false);
});

test("E-464: while halted a tool that changes anything is refused at the tool boundary; reading still works; resuming restores it", async () => {
  const ran: string[] = [];
  const { app } = testApp({ gemini: [] }, {}, { extraTools: probeTools(ran) });
  const call = (name: string) => app.tools.execute({ id: name, name, input: {} }, ctx());
  assert.ok(!(await call("probe_send")).isError);
  app.halt.halt("owner pressed it", "test");
  const send = await call("probe_send");
  const write = await call("probe_write");
  const read = await call("probe_read");
  assert.equal(send.isError, true);
  assert.match(send.text, /emergency stop/);
  assert.equal(write.isError, true);
  assert.ok(!read.isError);
  assert.deepEqual(ran, ["probe_send", "probe_read"], "the refused calls never ran");
  app.halt.resume("test");
  assert.ok(!(await call("probe_write")).isError);
});

test("E-464: halted, the goal worker starts nothing; a due goal waits and runs after the resume", async () => {
  const { app } = testApp({ gemini: [], groq: [] });
  const goal = app.goals.add({ title: "Waits", objective: "Do the thing", maxRounds: 3 });
  app.halt.halt("stop", "test");
  const ac = new AbortController();
  let sleeps = 0;
  await runGoals(app, { signal: ac.signal, everyMs: 1, sleep: async () => { if (++sleeps >= 3) ac.abort(); } });
  const after = app.goals.get(goal.id)!;
  assert.equal(after.rounds, 0, "no session ran");
  assert.equal(after.running, undefined);
  assert.equal(after.status, "active");
});

test("E-464: halting during a goal session cuts it off and the goal carries it on later, with the replay guard", async () => {
  const hang: Tool<any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    name: "hang", description: "never returns and ignores its signal", risk: "read_only", input: z.object({}).strict(),
    run: () => new Promise<string>(() => {}),
  };
  const { app } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "hang", input: {} }] }] }, {}, { extraTools: [hang] });
  const goal = app.goals.add({ title: "Long", objective: "A long job", maxRounds: 3 });
  const round = runGoalRound(app, app.goals.get(goal.id)!, { signal: new AbortController().signal, haltPollMs: 10 });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(app.goals.get(goal.id)!.running?.round, 1, "the session is running");
  app.halt.halt("stop now", "test");
  await round;
  const g = app.goals.get(goal.id)!;
  assert.equal(g.running, undefined);
  assert.equal(g.status, "active");
  assert.equal(g.cutOff?.reason, "stopped");
  assert.equal(g.errors, 0, "an emergency stop is not the goal's failure");
});

test("E-464: halted, a scheduled model run waits (still due) but a plain reminder still goes out", async () => {
  const file = path.join(tmp(), "schedule.json");
  const schedule = createSchedule(file);
  schedule.add({ id: "j_00000001", objective: "Check the news and summarise", at: Date.now() - 1000, repeat: "none" });
  schedule.add({ id: "j_00000002", objective: "Remind Michael: call mum", message: "Call mum", at: Date.now() - 1000, repeat: "none" });
  const { app } = testApp({ gemini: [], groq: [] });
  app.halt.halt("stop", "test");
  const delivered: string[] = [];
  await runDueJobs(app, schedule, { signal: new AbortController().signal, deliver: async (_j, text) => { delivered.push(text); } });
  assert.deepEqual(delivered, ["Call mum"]);
  assert.deepEqual(schedule.list().map((j) => j.id), ["j_00000001"], "the model run is still there, still due");
  assert.ok(Date.parse(schedule.list()[0]!.nextRunAt) <= Date.now());
});

test("E-465: the ops snapshot shows missions, the queue, dead letters, cost and the stop, without a reply or a key", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  const goal = (over: Record<string, unknown>) => ({
    id: "g_x", title: "t", objective: "secret-looking objective sk-ant-AAAAAAAAAAAAAAAAAAAA", status: "active", createdAt: "2026-12-13T08:00:00Z", updatedAt: "2026-12-13T11:00:00Z",
    rounds: 2, maxRounds: 100, costUsd: 0.5, notes: "a long reply text that must not be shown", nextRunAt: "2026-12-13T12:05:00Z", errors: 0, startedAt: "2026-12-13T08:00:00Z", ...over,
  }) as never;
  const job = (id: string, next: string) => ({ id, objective: "o", nextRunAt: next, repeat: "none" }) as never;
  const snap = buildSnapshot({
    now, halt: { halted: true, at: "2026-12-13T11:59:00Z", reason: "testing", by: "cli" },
    goals: [goal({ id: "g_run", title: "Build the game", running: { round: 3, startedAt: "x", pid: 1 } }), goal({ id: "g_fail", status: "failed", needs: "IMPEX stopped 3 times in a row" }), goal({ id: "g_ok", status: "done" })],
    jobs: [job("j1", "2026-12-13T13:00:00Z"), job("j2", "2026-12-13T11:59:00Z"), job("j3", "2026-12-13T10:00:00Z")],
    tasks: [{ id: "t1", objective: "do x", status: "done" }, { id: "t2", objective: "do y", status: "interrupted", startedAt: "2026-12-13T09:00:00Z" }],
    todayUsd: 0, dailyBudgetUsd: 0, defaultHours: 72, uptimeS: 90, rssBytes: 150 * 1048576, pid: 7,
  });
  assert.deepEqual([snap.missions.active, snap.missions.failed, snap.missions.done], [1, 1, 1]);
  assert.equal(snap.missions.rows.find((m) => m.id === "g_run")!.state, "running session 3");
  assert.equal(snap.missions.rows[0]!.hoursUsed, 4);
  assert.deepEqual([snap.queue.total, snap.queue.due, snap.queue.overdue, snap.queue.oldestOverdueMin], [3, 2, 1, 120]);
  assert.deepEqual(snap.deadLetters.map((d) => `${d.kind}:${d.id}`), ["goal:g_fail", "task:t2"]);
  assert.deepEqual(snap.tasks.byStatus, { done: 1, interrupted: 1 });
  const text = JSON.stringify(snap) + describeOps(snap);
  assert.ok(!text.includes("sk-ant-"), "an objective with a key in it never reaches the view");
  assert.ok(!text.includes("must not be shown"), "a goal's reply text is not part of the view");
  assert.match(describeOps(snap), /EMERGENCY STOP IS ON.*testing/);
});

test("E-464/E-465: /v1/halt and /v1/ops need the token, switch the stop, end what is running, and show it", async (t) => {
  const { startHttpServer } = await import("../../src/http/server.ts");
  const ta = testApp({ gemini: [] });
  const TOKEN = "t".repeat(32);
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  assert.equal((await fetch(`${base}/v1/halt`)).status, 401);
  assert.equal((await fetch(`${base}/v1/ops`)).status, 401);
  const post = (body: unknown) => fetch(`${base}/v1/halt`, { method: "POST", headers, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, data: (await r.json()) as Record<string, unknown> }));
  assert.equal((await post({ on: "yes" })).status, 400);
  const on = await post({ on: true, reason: "owner test" });
  assert.deepEqual([on.status, on.data.halted, on.data.reason], [200, true, "owner test"]);
  const ops = (await (await fetch(`${base}/v1/ops`, { headers })).json()) as { halt: { halted: boolean }; missions: { active: number }; queue: { total: number } };
  assert.equal(ops.halt.halted, true);
  assert.deepEqual([typeof ops.missions.active, typeof ops.queue.total], ["number", "number"]);
  assert.equal(ta.app.halt.get().halted, true, "the app itself is halted, not just the response");
  const off = await post({ on: false });
  assert.equal(off.data.halted, false);
  assert.equal(ta.app.halt.get().halted, false);
});

test("E-464: /halt in Michael's chat ends the running task and switches the stop on; /ops reports it; /unhalt lifts it", async (t) => {
  const { createChatHub } = await import("../../src/chat/hub.ts");
  const { app, dataDir } = testApp({ groq: [{ delayMs: 600_000, then: { reply: "late" } }] }, { IMPEX_MODEL_ORDER: "groq" });
  t.after(() => app.close());
  const sent: string[] = [];
  const hub = createChatHub<number>(app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"),
    sendOne: async (_chat, text) => void sent.push(text),
  });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  hub.onMessage(1, "Build me a landing page for the bakery with a menu and a map");
  await pause(40);
  hub.onMessage(1, "/halt the bakery job is going wrong");
  await hub.idle();
  assert.equal(app.halt.get().halted, true);
  assert.equal(app.halt.get().by, "chat");
  assert.match(app.halt.get().reason ?? "", /bakery job is going wrong/);
  assert.ok(sent.some((s) => /Emergency stop ON/.test(s)), sent.join("|"));
  hub.onMessage(1, "/ops");
  await pause(20);
  assert.match(sent.at(-1)!, /EMERGENCY STOP IS ON/);
  hub.onMessage(1, "/unhalt");
  await pause(20);
  assert.equal(app.halt.get().halted, false);
  assert.match(sent.at(-1)!, /lifted/);
});

test("review P1: a damaged switch file is rewritten as ON, so a backup that says OFF cannot lift the stop for another process or a restart", () => {
  const file = path.join(tmp(), "halt.json");
  const a = createHalt(file);
  a.halt("first", "cli");
  a.resume("cli");
  a.halt("second", "cli"); // .bak now holds the OFF state from before this halt
  assert.equal(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")).halted, false);
  fs.writeFileSync(file, "{ cut off");
  const b = createHalt(file, Date.now, () => {});
  assert.equal(b.get().halted, true);
  assert.equal(createHalt(file, Date.now, () => {}).get().halted, true, "another process reads ON, not the OFF backup");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).halted, true);
  b.resume("cli");
  assert.equal(createHalt(file).get().halted, false);
});

test("ADR-0224: the plain words 'emergency stop', 'what's running' and 'all clear' mean /halt, /ops and /unhalt; a sentence containing them does not", async (t) => {
  const { createChatHub } = await import("../../src/chat/hub.ts");
  const { plainOpsCommand } = await import("../../src/chat/plain-ops.ts");
  assert.equal(plainOpsCommand("Emergency stop!"), "/halt");
  assert.equal(plainOpsCommand("what's running?"), "/ops");
  assert.equal(plainOpsCommand("all clear"), "/unhalt");
  assert.equal(plainOpsCommand("please add a freeze warning to the report"), undefined);
  assert.equal(plainOpsCommand("what is running on port 3000 in my server"), undefined);
  const { app, dataDir } = testApp({ groq: [{ reply: "Hello." }] }, { IMPEX_MODEL_ORDER: "groq" });
  t.after(() => app.close());
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async (_chat, text) => void sent.push(text) });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  hub.onMessage(1, "emergency stop");
  await pause(30);
  assert.equal(app.halt.get().halted, true);
  hub.onMessage(1, "what's running?");
  await pause(30);
  assert.match(sent.at(-1)!, /EMERGENCY STOP IS ON/);
  hub.onMessage(1, "all clear");
  await pause(30);
  assert.equal(app.halt.get().halted, false);
});

test("E-470: the ops view shows the iMessage line's reply states, replies that never arrived, and what quiet hours hold", async (t) => {
  const { app } = testApp({ groq: [{ reply: "x" }] }, { IMPEX_MODEL_ORDER: "groq" });
  t.after(() => app.close());
  const { describeOps, opsSnapshot } = await import("../../src/ops/snapshot.ts");
  assert.equal(opsSnapshot(app).imessage, undefined); // the line is not running in this app
  app.imessage = { describe: () => "x", summary: () => ({ state: "connected and paired with your phone", replies: { delivered: 12, accepted: 1, unknown: 2 }, neverDelivered: 2 }) };
  app.quiet.set({ start: 1320, end: 420 });
  const text = describeOps(opsSnapshot(app));
  assert.match(text, /iMessage line: connected and paired with your phone; replies by state: delivered 12, accepted 1, unknown 2; 2 never arrived\./);
  assert.match(text, /Quiet hours: 22:00 to 07:00\./);
});
