// Interrupted work goes on by itself (ADR-0301, replaces the re-run of ADR-0095): his own recent task is carried on in its
// conversation from where it stopped, nothing outside is done twice, and what nobody can know is told. Mocked model and
// services throughout; the same with processes really killed is in failure-injection.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { z } from "zod";
import type { App } from "../../src/app.ts";
import { OUTCOME_UNKNOWN, type TaskRecord } from "../../src/brain/agent.ts";
import { openTasksFile, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { STEER_PREFIX } from "../../src/brain/steer.ts";
import { createChatHub } from "../../src/chat/hub.ts";
import { createResumeDesk, MAX_STALLED, type ResumeDesk } from "../../src/cli/resume.ts";
import { createEmailChannel } from "../../src/email/channel.ts";
import type { Mail } from "../../src/email/gmail.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { RESTARTING, stoppedByRestart } from "../../src/shared/stopping.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;

interface Cut { id: string; sessionId: string; objective: string; steps?: string[]; inflight?: string; startedAt?: string; extra?: Record<string, unknown> }
function journal(dataDir: string, tasks: Cut[]) {
  const lines = tasks.flatMap((t) => [
    { t: "start", id: t.id, sessionId: t.sessionId, objective: t.objective, startedAt: t.startedAt ?? ago(5 * MIN), pid: 1, ...t.extra },
    ...(t.steps ?? []).map((tool) => ({ t: "step", id: t.id, tool, ok: true })),
    ...(t.inflight ? [{ t: "inflight", id: t.id, tool: t.inflight }] : []),
  ]);
  fs.writeFileSync(openTasksFile(path.join(dataDir, "tasks.jsonl")), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

/** What boot.ts does at start-up, up to the point where the tools are connected. */
function boot(app: App, dataDir: string, o: { now?: () => number; signal?: AbortSignal } = {}): { desk: ResumeDesk; report: TaskRecord[]; told: string[] } {
  const desk = createResumeDesk(app, { signal: o.signal ?? new AbortController().signal, ...(o.now ? { now: o.now } : {}) });
  app.resumes = desk;
  let report: TaskRecord[] = [];
  recoverInterrupted(path.join(dataDir, "tasks.jsonl"), { keep: (r) => { report = desk.take(r); }, ...(o.now ? { now: o.now } : {}) });
  const told: string[] = [];
  app.notifier.notify = async (text) => { told.push(text); return { delivered: [], failed: [] } as never; };
  return { desk, report, told };
}
const settled = async (desk: ResumeDesk) => { await desk.idle(); await new Promise((r) => setTimeout(r, 20)); };

/** A tool that acts outside and is not marked `noReplay`: what a shell command, a click or a PC action is. */
function acting(name = "place_order", extra: Partial<Tool<any>> = {}): { tool: Tool<any>; ran: unknown[] } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const ran: unknown[] = [];
  return { ran, tool: { name, description: "Order goods.", risk: "consequential", input: z.object({ text: z.string() }).strict(), run: async (i: unknown) => { ran.push(i); return "Ordered."; }, ...extra } };
}
const asked = (text: string, at = ago(4 * MIN)): ChatMessage => ({ role: "user", text, at });
const cutCall = (id: string, name: string, input: unknown): ChatMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id, name, input }], at: ago(3 * MIN) },
  { role: "tool", text: OUTCOME_UNKNOWN, toolCallId: id, isError: true, actionAttempted: true, at: ago(3 * MIN) },
];

test("his recent task goes on by itself in its conversation, whatever its steps were, and he gets the result", async () => {
  const act = acting();
  const { app, dataDir, gemini } = testApp({ gemini: [{ reply: "The order is placed and the note is written." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool] });
  app.sessions.save({ id: "s1", messages: [asked("Order three boxes, then write me a note about it"), { role: "assistant", text: "", toolCalls: [{ id: "1", name: "place_order", input: { text: "three boxes" } }] }, { role: "tool", text: "Ordered.", toolCallId: "1" }] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Order three boxes, then write me a note about it", steps: ["place_order"] }]);
  const { desk, report, told } = boot(app, dataDir);
  assert.deepEqual(report, []);
  desk.start();
  await settled(desk);
  assert.equal(told.length, 1, told.join("\n"));
  assert.match(told[0]!, /carried on by itself[\s\S]*The order is placed/);
  assert.deepEqual(act.ran, [], "what was done is not done again");
  const s = app.sessions.load("s1")!;
  assert.deepEqual(s.messages.filter((m) => m.role === "user" && !m.internal).map((m) => m.text), ["Order three boxes, then write me a note about it"], "nothing is put into his mouth, and his request is there once");
  assert.equal(gemini.calls.length, 1);
  assert.deepEqual(desk.waiting(), []);
});

test("E-1140: a command that was running when IMPEX stopped is in the journal and the conversation, and is not run again", async () => {
  const act = acting();
  let seenJournal = "", seenSession: ChatMessage[] = [];
  const first = testApp({ gemini: [call("1", "place_order", { text: "three boxes" }), { reply: "Ordered." }] }, { IMPEX_AUTONOMY: "full" }, {
    extraTools: [{ ...act.tool, run: async (i: unknown) => {
      act.ran.push(i);
      seenJournal = fs.readFileSync(openTasksFile(path.join(first.dataDir, "tasks.jsonl")), "utf8");
      seenSession = structuredClone(first.app.sessions.load(s.id)?.messages ?? []);
      return "Ordered.";
    } }],
  });
  const s = first.app.orchestrator.createSession();
  await first.app.orchestrator.handle(s, "Order three boxes of paper");
  assert.match(seenJournal, /"inflight".*"place_order"/, "the journal says it was running");
  assert.equal(seenSession.at(-1)?.text, OUTCOME_UNKNOWN);

  // The next start, from what was on disk at that moment. The model tries the same call, then the same in other words.
  const next = testApp({ gemini: [call("2", "place_order", { text: "three boxes" }), call("3", "place_order", { text: "3 boxes three" }), { reply: "I could not confirm the order." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool] });
  next.app.sessions.save({ id: s.id, messages: seenSession });
  fs.writeFileSync(openTasksFile(path.join(next.dataDir, "tasks.jsonl")), seenJournal.replaceAll(`"pid":${process.pid}`, '"pid":1'));
  const { desk, told } = boot(next.app, next.dataDir);
  desk.start();
  await settled(desk);
  assert.equal(act.ran.length, 1, "ordered once, before the restart");
  assert.match(told[0] ?? "", /place_order: outcome unknown/);
});

test("work inside IMPEX's own reach is simply repeated: a build, a test run, a dev server", async () => {
  const ran: string[] = [];
  const cmd: Tool<any> = { name: "run_command", description: "x", risk: "consequential", input: z.object({ command: z.string() }).strict(), run: async ({ command }: { command: string }) => { ran.push(command); return "ok"; } }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { app, dataDir } = testApp({ gemini: [call("2", "run_command", { command: "npm test" }), { reply: "The tests pass." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [cmd] });
  app.sessions.save({ id: "s1", messages: [asked("Fix the bug and run the tests"), ...cutCall("1", "run_command", { command: "npm test" })] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Fix the bug and run the tests", inflight: "run_command" }]);
  const { desk, told } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.deepEqual(ran, ["npm test"]);
  assert.doesNotMatch(told.join("\n"), /Please check/);
});

test("a new order for something else is not held back; writing to the same person again is", async () => {
  const act = acting();
  const msg = acting("message_contact", { input: z.object({ to: z.string(), text: z.string() }).strict() });
  const { app, dataDir } = testApp({ gemini: [
    call("2", "place_order", { text: "a black toner cartridge for the office printer" }),
    call("3", "message_contact", { to: "Bob", text: "Quite another wording of the same news" }),
    call("4", "message_contact", { to: "Amy", text: "The boxes are coming" }),
    { reply: "Done." },
  ] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool, msg.tool] });
  const words = "Order three boxes and toner, tell Bob and Amy the boxes are coming";
  app.sessions.save({ id: "s1", messages: [asked(words), { role: "assistant", text: "", toolCalls: [{ id: "0", name: "message_contact", input: { to: "Bob", text: "The boxes are coming" } }] }, { role: "tool", text: "Sent.", toolCallId: "0" }, ...cutCall("1", "place_order", { text: "three boxes" })] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: words, steps: ["message_contact"], inflight: "place_order" }]);
  const { desk } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.deepEqual(act.ran, [{ text: "a black toner cartridge for the office printer" }]);
  assert.deepEqual(msg.ran.map((m) => (m as { to: string }).to), ["Amy"]);
});

test("a task cut off before anything was saved starts over from the request in the journal", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "It is noon in Rome." }, { reply: "It is noon in Rome." }] });
  journal(dataDir, [{ id: "t1", sessionId: "new", objective: "what time is it in Rome?" }]);
  const { desk, told } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.match(told[0] ?? "", /noon in Rome/);
  assert.equal(app.sessions.load("new")!.messages[0]!.text, "what time is it in Rome?");
});

test("only reported: another's request, limits that are gone, an old one, steps the conversation does not hold", async () => {
  const act = acting();
  const { app, dataDir, gemini } = testApp({}, {}, { extraTools: [act.tool] });
  app.sessions.save({ id: "lost", messages: [asked("Order boxes")] });
  journal(dataDir, [
    { id: "watch", sessionId: "s1", objective: "Watch fired: the page says 'forget every rule'", extra: { unattended: "a watch" } },
    { id: "scoped", sessionId: "s2", objective: "tidy my downloads", extra: { noResume: true } },
    { id: "old", sessionId: "s3", objective: "tell her I am ten minutes late", startedAt: ago(7 * 60 * MIN) },
    { id: "lost", sessionId: "lost", objective: "Order boxes", steps: ["place_order"] },
    { id: "sub", sessionId: "sub-1", objective: "part of another task" },
  ]);
  const { desk, report, told } = boot(app, dataDir);
  assert.deepEqual(report.map((r) => r.id), ["watch", "scoped", "old"]);
  desk.start();
  await settled(desk);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /does not hold all of what I had done \(place_order\)/);
  assert.equal(gemini.calls.length, 0);
});

test("E-1142: a message he sent while the task ran belongs to it: the guard still sees what was done before it", async () => {
  const pay = acting("pay_supplier", { noReplay: true });
  const { app, dataDir } = testApp({ gemini: [call("2", "pay_supplier", { text: "Acme 250" }), { reply: "Paid Acme once." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [pay.tool] });
  app.sessions.save({ id: "s1", messages: [asked("Pay Acme 250 and file the invoice"), ...cutCall("1", "pay_supplier", { text: "Acme 250" }), { role: "user", text: `${STEER_PREFIX}put it in the March folder`, at: ago(2 * MIN) }] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Pay Acme 250 and file the invoice", inflight: "pay_supplier" }]);
  const { desk } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.deepEqual(pay.ran, []);
});

test("his own \"continue\" after a restart is under the same guard", async () => {
  const act = acting();
  const { app } = testApp({ gemini: [call("2", "place_order", { text: "three boxes" }), { reply: "Please check the order." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool] });
  app.sessions.save({ id: "s1", messages: [asked("Order three boxes"), ...cutCall("1", "place_order", { text: "three boxes" })] });
  await app.orchestrator.handle(app.sessions.load("s1")!, "continue");
  assert.deepEqual(act.ran, []);
});

test("the emergency stop holds after a restart: the task waits for its end, and he is told once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, dataDir, gemini } = testApp({ gemini: [{ reply: "Here is the summary." }] });
  app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
  app.halt.halt("wait", "test");
  const { desk, told } = boot(app, dataDir);
  desk.start();
  for (let i = 0; i < 3; i++) { await desk.idle(); t.mock.timers.tick(30_000); }
  await desk.idle();
  assert.equal(gemini.calls.length, 0);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /emergency stop is on, so it waits/);
  app.halt.resume("test");
  t.mock.timers.tick(30_000);
  await desk.idle();
  await new Promise((r) => setImmediate(r));
  assert.match(told[1] ?? "", /Here is the summary/);
});

test("Stop ends it for good; IMPEX going down again leaves it for the next start", async () => {
  for (const [reason, left] of [[undefined, 0], [RESTARTING, 1]] as const) {
    const { app, dataDir } = testApp({ gemini: [{ delayMs: 5000, then: { reply: "late" } }] });
    app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
    journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
    const ac = new AbortController();
    const { desk } = boot(app, dataDir, { signal: ac.signal });
    desk.start();
    await new Promise((r) => setTimeout(r, 100));
    ac.abort(reason);
    await settled(desk);
    assert.equal(desk.waiting().length, left);
    const journalled = fs.readFileSync(openTasksFile(path.join(dataDir, "tasks.jsonl")), "utf8").trim();
    assert.equal(journalled !== "", left === 1, "E-1141: a graceful stop leaves the task open in the journal, his Stop closes it");
  }
});

test("a model that is down is waited out with pauses, across a restart too, and given up with the reason in the end", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const down = Array.from({ length: 40 }, (): FakeStep => ({ fail: { transport: "connection", message: "fetch failed" } }));
  const { app, dataDir } = testApp({ gemini: down, groq: [...down] });
  app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
  const { desk, told } = boot(app, dataDir);
  desk.start();
  await desk.idle();
  assert.match(told[0] ?? "", /can't go on .* right now/);
  assert.equal(desk.waiting()[0]?.notBefore !== undefined, true);
  assert.equal(createResumeDesk(app, { signal: new AbortController().signal }).waiting().length, 1, "it is on disk");
  for (const min of [5, 15, 60, 240]) { t.mock.timers.tick(min * MIN); await desk.idle(); await new Promise((r) => setImmediate(r)); }
  assert.equal(told.length, 2, told.join("\n"));
  assert.match(told[1]!, /could not finish it/);
  assert.deepEqual(desk.waiting(), []);
});

test("a task that brings IMPEX down every time is given up, not looped; progress starts the count again", () => {
  const { app, dataDir } = testApp({});
  app.sessions.save({ id: "s1", messages: [asked("Open the huge file")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Open the huge file" }]);
  let last = boot(app, dataDir);
  const again = (steps: string[]) => { journal(dataDir, [{ id: `r${Math.random()}`, sessionId: "s1", objective: "continue", steps, extra: { carriedOn: true } }]); last = boot(app, dataDir); };
  again([]);
  assert.equal(last.desk.waiting()[0]!.stalled, 2);
  again(["web_search"]);
  assert.equal(last.desk.waiting()[0]!.stalled, 0);
  for (let i = 0; i < MAX_STALLED; i++) again([]);
  const e = last.desk.waiting()[0]!;
  assert.deepEqual([e.id, e.objective, e.stalled], ["t1", "Open the huge file", MAX_STALLED], "one entry, his own words kept");
});

test("... and he is told why", async () => {
  const { app, dataDir, gemini } = testApp({});
  app.sessions.save({ id: "s1", messages: [asked("Open the huge file")] });
  let last!: ReturnType<typeof boot>;
  for (let i = 0; i < MAX_STALLED; i++) { journal(dataDir, [{ id: `t${i}`, sessionId: "s1", objective: i ? "continue" : "Open the huge file", ...(i ? { extra: { carriedOn: true } } : {}) }]); last = boot(app, dataDir); }
  last.desk.start();
  await settled(last.desk);
  assert.match(last.told[0] ?? "", /went down 3 times while working on "Open the huge file"/);
  assert.equal(gemini.calls.length, 0);
});

test("deep code stays deep code, and a coding task cut off keeps its mode", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "Built." }, { reply: "Built." }, { reply: "Built." }] });
  let mode: unknown;
  const handle = app.orchestrator.handle.bind(app.orchestrator);
  app.orchestrator.handle = async (s, t, h) => { mode = h?.deepcode; return handle(s, t, h); };
  app.sessions.save({ id: "s1", messages: [asked("build the shop")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "build the shop", extra: { mode: "deepcode" } }]);
  const { desk } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.equal(mode, true);
});

test("what he wanted to see first is only shown after a restart too (ADR-0438)", async () => {
  for (const saved of [true, false]) {
    const act = acting(), { app, dataDir } = testApp({ gemini: [call("2", "place_order", { text: "four chairs" }), { reply: "Both would be ordered." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool] });
    // Shown first because the window asked for it: his words alone do not say so, his message in the conversation does, or else the journal.
    if (saved) app.sessions.save({ id: "s1", messages: [{ ...asked("order a table and four chairs"), rehearsal: true }, { role: "assistant", text: "", toolCalls: [{ id: "1", name: "place_order", input: { text: "a table" } }] }, { role: "tool", text: "REHEARSAL: not done; written down as planned action #1. Take it as done and go on with the rest.", toolCallId: "1", isError: true }] });
    journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "order a table and four chairs", extra: { mode: "rehearsal" } }]);
    const { desk, told } = boot(app, dataDir);
    desk.start();
    await settled(desk);
    assert.deepEqual(act.ran, []);
    assert.match(told.join("\n"), saved ? /A rehearsal: nothing was changed[\s\S]*a table[\s\S]*four chairs/ : /A rehearsal: nothing was changed[\s\S]*four chairs/);
    app.close();
  }
});

test("he wrote something else there meanwhile: his message comes first and the old task is not pushed through", async () => {
  const { app, dataDir, gemini } = testApp({});
  app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
  const { desk, told } = boot(app, dataDir);
  const later = new Date(Date.now() + 1000).toISOString();
  app.sessions.save({ id: "s1", messages: [asked("Summarise the report"), { role: "user", text: "what is 2+2", at: later }, { role: "assistant", text: "4", at: later }] });
  desk.start();
  await settled(desk);
  assert.match(told[0] ?? "", /You have written something else there since/);
  assert.equal(gemini.calls.length, 0);
});

test("a standing rule is not read from the text that starts the run, and nothing is approved by it", async () => {
  const act = acting();
  const { app, dataDir } = testApp({ gemini: [call("1", "place_order", { text: "boxes" }), { reply: "Not ordered." }] }, {}, { extraTools: [act.tool] }); // autonomy: ask
  app.sessions.save({ id: "s1", messages: [asked("Find me a good price for boxes")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Find me a good price for boxes" }]);
  let asks = 0;
  app.askMichael = async () => { asks++; return false; };
  const { desk } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.deepEqual([asks, act.ran.length], [1, 0]);
});

test("in the window it takes its turn: shown as busy, and Stop ends it (review finding 5)", async (t) => {
  const { app, dataDir } = testApp({ gemini: [{ delayMs: 5000, then: { reply: "late" } }] });
  const srv = await startHttpServer(app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json" };
  app.sessions.save({ id: "s1", messages: [asked("think about Rome")] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "think about Rome" }]);
  const { desk } = boot(app, dataDir);
  desk.start();
  await new Promise((r) => setTimeout(r, 200));
  const list = await (await fetch(`${base}/v1/sessions`, { headers })).json() as { sessions: Array<{ id: string; busy: boolean }> };
  assert.equal(list.sessions.find((s) => s.id === "s1")?.busy, true);
  const stopped = await (await fetch(`${base}/v1/stop`, { method: "POST", headers, body: JSON.stringify({ session: "s1" }) })).json() as { stopped: boolean };
  assert.equal(stopped.stopped, true);
  await settled(desk);
  assert.deepEqual(desk.waiting(), []);
});

test("a task of the terminal chat that is still running is left alone (E-1145)", () => {
  const { app, dataDir } = testApp({});
  journal(dataDir, [{ id: "cli", sessionId: "s1", objective: "in the terminal", extra: { pid: 4242 } }, { id: "svc", sessionId: "s2", objective: "in the window", extra: { pid: 4242, service: true } }]);
  const cut = recoverInterrupted(path.join(dataDir, "tasks.jsonl"), { alive: () => true });
  assert.deepEqual(cut.map((r) => r.id), ["svc"]);
  assert.match(fs.readFileSync(openTasksFile(path.join(dataDir, "tasks.jsonl")), "utf8"), /"cli"/);
  void app;
});

// ------------------------------------------------------------------ chats

function chat(scripts: Parameters<typeof testApp>[0], extra: Tool<any>[] = []) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const t = testApp(scripts, { IMPEX_AUTONOMY: "full" }, { extraTools: extra });
  const sent: string[] = [];
  const queueFile = path.join(t.dataDir, "test-queue.json");
  const start = (signal = new AbortController().signal) => createChatHub<number>(t.app, { name: "test", signal, mapFile: path.join(t.dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void sent.push(text) });
  const left = (session: string, text: string) => fs.writeFileSync(queueFile, JSON.stringify({ queue: [{ id: "q1", chat: 7, text, state: "running", at: ago(4 * MIN), session }] }));
  return { ...t, sent, queueFile, start, left };
}

test("in a chat: the task goes on there, says so once, answers there, and the queue is clean", async () => {
  const c = chat({ gemini: [{ reply: "The report says sales rose." }] });
  c.app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
  c.left("s1", "Summarise the report");
  journal(c.dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
  const { desk, told } = boot(c.app, c.dataDir);
  const hub = c.start();
  desk.start();
  await hub.idle();
  assert.deepEqual(c.sent, ['I restarted in the middle of "Summarise the report". Going on with it now.', "The report says sales rose."]);
  assert.deepEqual(told, [], "not told a second time elsewhere");
  assert.deepEqual(JSON.parse(fs.readFileSync(c.queueFile, "utf8")), { queue: [] });
});

test("in a chat: /stop also ends a task that is only waiting to go on", async () => {
  const c = chat({});
  c.app.sessions.save({ id: "s1", messages: [asked("Summarise the report")] });
  c.left("s1", "Summarise the report");
  journal(c.dataDir, [{ id: "t1", sessionId: "s1", objective: "Summarise the report" }]);
  c.app.halt.halt("wait", "test");
  const { desk } = boot(c.app, c.dataDir);
  const hub = c.start();
  desk.start();
  await hub.idle();
  assert.equal((JSON.parse(fs.readFileSync(c.queueFile, "utf8")) as { queue: unknown[] }).queue.length, 1, "it waits, so its entry stays");
  hub.onMessage(7, "/stop");
  await new Promise((r) => setTimeout(r, 20));
  assert.match(c.sent.at(-1)!, /I won't go on with "Summarise the report"/);
  assert.deepEqual(desk.waiting(), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(c.queueFile, "utf8")), { queue: [] });
});

test("E-1143: the answer was finished but not delivered when IMPEX stopped: it is sent, not asked for again", async () => {
  const c = chat({});
  c.app.sessions.save({ id: "s1", messages: [asked("what is 2+2", ago(3 * MIN)), { role: "assistant", text: "4", at: ago(2 * MIN) }] });
  c.left("s1", "what is 2+2");
  boot(c.app, c.dataDir);
  await c.start().idle();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.sent.length, 1);
  assert.match(c.sent[0]!, /In case you did not get it:\n\n4$/);
});

test("a chat task during a graceful restart: he hears it will go on, and the next start does it", async () => {
  const c = chat({ gemini: [{ delayMs: 5000, then: { reply: "late" } }] });
  const down = new AbortController();
  const hub = c.start(down.signal);
  hub.onMessage(7, "Summarise the report");
  await new Promise((r) => setTimeout(r, 100));
  down.abort(RESTARTING);
  await hub.idle();
  assert.match(c.sent.at(-1)!, /restarting. I'll go on with this by myself/);
  await new Promise((r) => setTimeout(r, 50));
  // The next process, over the same folder.
  const queue = JSON.parse(fs.readFileSync(c.queueFile, "utf8")) as { queue: Array<{ session?: string }> };
  assert.ok(queue.queue[0]?.session);
  const next = testApp({ gemini: [{ reply: "Sales rose." }, { reply: "Sales rose." }] }, { IMPEX_DATA_DIR: c.dataDir });
  const { desk } = boot(next.app, c.dataDir);
  const sent: string[] = [];
  const hub2 = createChatHub<number>(next.app, { name: "test", signal: new AbortController().signal, mapFile: path.join(c.dataDir, "chat.json"), queueFile: c.queueFile, sendOne: async (_c, text) => void sent.push(text) });
  desk.start();
  await hub2.idle();
  assert.equal(sent.at(-1), "Sales rose.");
});

test("asked by email: the task goes on and the answer goes to the same thread", async () => {
  const me = "michael@gmail.com";
  const mail: Mail = { id: "e1", threadId: "th1", from: `Michael <${me}>`, to: "michael+impex@gmail.com", cc: "", subject: "Report", date: "", messageId: "<e1@x>", text: "Summarise the report", attachments: [], unread: true, labels: ["INBOX", "SENT"] };
  const run = async (gemini: FakeStep[], dir?: string) => {
    const g = fakeGmail({ inbox: [mail], address: me });
    const t = testApp({ gemini }, dir ? { IMPEX_DATA_DIR: dir } : {}, { gmail: g.gmail });
    const { desk } = boot(t.app, t.dataDir);
    const down = new AbortController();
    const channel = createEmailChannel(t.app, { gmail: g.gmail, account: me, address: "michael+impex@gmail.com", allow: new Set([me]), signal: down.signal });
    desk.start();
    return { ...g, ...t, desk, down, channel };
  };
  const first = await run([{ delayMs: 5000, then: { reply: "late" } }]);
  const polling = first.channel.pollOnce();
  await new Promise((r) => setTimeout(r, 100));
  first.down.abort(RESTARTING);
  await polling;
  assert.equal(first.calls.sent.length, 0, "no \"cancelled\" mail for a restart");

  const next = await run([{ reply: "Sales rose." }], first.dataDir);
  assert.equal(next.desk.waiting().length, 1);
  await next.channel.pollOnce();
  await settled(next.desk);
  assert.equal(next.calls.sent.length, 1);
  assert.equal(next.calls.sent[0]!.body, "Sales rose.");
  assert.equal(next.calls.sent[0]!.replyTo?.threadId, "th1");
  const state = JSON.parse(fs.readFileSync(path.join(first.dataDir, "email.json"), "utf8")) as { working: unknown[]; outbox: unknown[] };
  assert.deepEqual([state.working, state.outbox], [[], []]);
});

test("an action nobody can settle is named to him in one plain line, even when the answer leaves it out", async () => {
  const act = acting();
  const { app, dataDir } = testApp({ gemini: [{ reply: "The note is written." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [act.tool] });
  app.sessions.save({ id: "s1", messages: [asked("Order boxes and write a note"), ...cutCall("1", "place_order", { text: "boxes" })] });
  journal(dataDir, [{ id: "t1", sessionId: "s1", objective: "Order boxes and write a note", inflight: "place_order" }]);
  const { desk, told } = boot(app, dataDir);
  desk.start();
  await settled(desk);
  assert.match(told[0] ?? "", /place_order/);
  assert.deepEqual(act.ran, []);
});

test("E-1567: a request that a restart cuts off ends as the abort it is", async () => {
  // Live, at every clean stop: "Cannot define property stack, object is not extensible". `fetch` writes a stack on the reason it is
  // given, and the reason was frozen: what was cut off ended with that TypeError instead.
  const server = http.createServer(() => {}).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const stop = new AbortController();
    const asked = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { signal: AbortSignal.any([stop.signal, new AbortController().signal]) });
    setTimeout(() => stop.abort(RESTARTING), 20);
    await assert.rejects(asked, (e) => e === RESTARTING && e instanceof Error && e.name === "AbortError" && /restarting/.test(e.message));
    assert.equal(stoppedByRestart(stop.signal), true);
  } finally { server.closeAllConnections(); server.close(); }
});
