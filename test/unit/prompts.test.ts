// A question to Michael in the middle of a task (`ask_michael`, ADR-0051).
// E-1407: a website run on the free models (2026-12-22) lost 900 s on a question nobody could see, and the task ran out of time.
// E-1410: asked from iMessage or Telegram, his reply started a second task while the first went on waiting for the pop-up.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { createChatHub } from "../../src/chat/hub.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { createPrompts, promptTool } from "../../src/notify/prompts.ts";
import type { HandleOptions } from "../../src/orchestrator.ts";
import type { ToolContext } from "../../src/tools/registry.ts";
import { testApp, type TestApp } from "./helpers.ts";

const REQUEST = "Make a plan for my shop's opening day.";
const QUESTION = "Which colour is the shop's sign?";
const asks = (id = "q1", input: Record<string, unknown> = { question: QUESTION, kind: "text" }): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "ask_michael", input }] });
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string, ms = 4_000): Promise<void> {
  for (const end = Date.now() + ms; !ok(); await wait(5)) if (Date.now() > end) assert.fail(`${what} did not happen within ${ms} ms`);
}

/** One task; stopped after `limitMs`, so a question that waits for nobody fails its test instead of holding it for 15 minutes. */
async function task(t: TestApp, o: HandleOptions = {}, limitMs = 4_000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limitMs);
  try {
    return await t.app.orchestrator.handle(t.app.orchestrator.createSession(), REQUEST, { ...o, signal: stop.signal });
  } catch (e) {
    if (stop.signal.aborted) assert.fail("the task was still waiting for an answer");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
const answerOf = (r: { steps: Array<{ tool: string; output: string }> }) => r.steps.find((s) => s.tool === "ask_michael")!.output;
const app = (...steps: FakeStep[]) => testApp({ gemini: [...steps, { reply: "Here is the plan. I assumed a green sign." }], groq: [] });
const phone = (send: (text: string) => Promise<void>) => ({ name: "phone", priority: 1, kind: "push" as const, send });

test("E-1407: started by a program with no way to ask him, the question is answered at once and nobody is told about it", async () => {
  const t = app(asks());
  const told: string[] = [];
  t.app.notifier.addChannel(phone(async (text) => void told.push(text)));
  const r = await task(t); // no `approve`: a caller that cannot put a question to him
  assert.match(answerOf(r), /^Nobody can answer now/);
  assert.match(answerOf(r), /Do not ask again/);
  assert.deepEqual(told, [], "a question he cannot answer in time is not texted to him");
  assert.equal(t.app.prompts.open().length, 0);
  assert.equal(r.status, "done");
});

test("E-1407: with the window closed and no phone channel that took it, the task does not wait", async () => {
  const none = await task(app(asks()), { approve: async () => true });
  assert.match(answerOf(none), /^Nobody can answer now/);
  const t = app(asks());
  t.app.notifier.addChannel(phone(async () => { throw new Error("the phone is not reachable"); }));
  assert.match(answerOf(await task(t, { approve: async () => true })), /^Nobody can answer now/);
  assert.equal(t.app.prompts.open().length, 0, "nothing stays open for a task that went on");
});

test("a question that reaches him still waits: in the open window, and on a phone that took it", async () => {
  const win = app(asks());
  win.app.windowSeen();
  let done = false;
  const first = task(win, { approve: async () => true }).finally(() => { done = true; });
  await until(() => win.app.prompts.open().length === 1, "the pop-up");
  await wait(60);
  assert.equal(done, false, "it waits for him");
  assert.equal(win.app.prompts.answer(win.app.prompts.open()[0]!.id, "dark green"), true);
  assert.match(answerOf(await first), /^Michael answered: dark green/);

  const away = app(asks());
  const told: string[] = [];
  away.app.notifier.addChannel(phone(async (text) => void told.push(text)));
  const second = task(away, { approve: async () => true });
  await until(() => told.length === 1, "the text to his phone");
  assert.match(told[0]!, /colour is the shop's sign/);
  const id = away.app.prompts.open()[0]!.id;
  assert.ok(told[0]!.includes(`/answer ${id}`), told[0]);
  away.app.prompts.answer(id, "red");
  assert.match(answerOf(await second), /^Michael answered: red/);
});

test("E-1407: after a question he left unanswered, the next one of the same task does not wait again; another task may ask", async () => {
  let opened = 0;
  const prompts = createPrompts({ reach: async () => { opened++; return true; }, waitMs: 40 });
  const tool = promptTool(prompts);
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, canAsk: true } satisfies ToolContext;
  const put = (question: string) => tool.run({ question, kind: "text" }, ctx) as Promise<string>;
  await runWithOrigin({ said: [] }, async () => {
    assert.match(await put("Which colour is the sign?"), /did not answer in time/);
    const began = Date.now();
    assert.match(await put("And which font?"), /^Nobody can answer now/);
    assert.ok(Date.now() - began < 30, "no second wait");
    assert.equal(opened, 1, "and he is not told about it either");
  });
  await runWithOrigin({ said: [] }, async () => { assert.match(await put("Which colour is the sign?"), /did not answer in time/); });
  assert.equal(opened, 2);
});

test("something he must do himself: \"not now\" is not taken for done", async () => {
  const prompts = createPrompts({ reach: async () => true });
  const tool = promptTool(prompts);
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, canAsk: true } satisfies ToolContext;
  const said = async (answer: string) => {
    const r = tool.run({ question: "Please sign in on my browser, then press Done.", kind: "done" }, ctx) as Promise<string>;
    prompts.answer(prompts.open()[0]!.id, answer);
    return r;
  };
  assert.match(await said("done"), /^Michael did it/);
  assert.match(await said("Done, signed in with the shop account"), /^Michael did it, and said: Done, signed in with the shop account/);
  assert.match(await said("(Michael could not do it now)"), /^Michael did not do it: \(Michael could not do it now\)/);
  assert.match(await said("no"), /^Michael did not do it: no/);
});

function chat(t: TestApp) {
  const sent: string[] = [];
  const hub = createChatHub<number>(t.app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(t.dataDir, "chat.json"),
    sendOne: async (_chat, text) => void sent.push(text),
  });
  return { hub, sent };
}

test("E-1410: asked from a chat, the question comes in that chat and his next message is the answer, not a new task", async () => {
  const t = app(asks());
  const told: string[] = [];
  t.app.notifier.addChannel(phone(async (text) => void told.push(text)));
  const { hub, sent } = chat(t);
  hub.onMessage(1, REQUEST);
  await until(() => sent.some((s) => s.includes(QUESTION)), "the question in the chat");
  assert.equal(hub.asking(1), true);
  hub.onMessage(1, "dark green");
  await hub.idle();
  const steps = t.app.sessions.list(5).flatMap((s) => t.app.sessions.load(s.id)!.messages.filter((m) => m.role === "tool").map((m) => m.text));
  assert.ok(steps.some((s) => /Michael answered: dark green/.test(s)), steps.join("\n"));
  assert.equal(t.gemini.calls.length, 2, "one task: the question and the answer");
  assert.match(sent.at(-1)!, /Here is the plan/);
  assert.deepEqual(told, [], "asked once, in the chat he wrote in");
  assert.equal(t.app.prompts.open().length, 0, "the pop-up in the window is closed too");
});

test("review of PR 210: a message about the question that fails does not end it while the window is open", async () => {
  const t = app(asks());
  t.app.windowSeen();
  t.app.notifier.deliver = async () => { throw new Error("the disk is full"); };
  const first = task(t, { approve: async () => true });
  await until(() => t.app.prompts.open().length === 1, "the pop-up");
  await wait(60);
  assert.equal(t.app.prompts.answer(t.app.prompts.open()[0]?.id ?? "", "dark green"), true, "it is still open");
  assert.match(answerOf(await first), /^Michael answered: dark green/);
});

test("review of PR 210: a chat that fails after the question was answered in the window tells him nothing more", async () => {
  let told = 0;
  const prompts = createPrompts({ reach: async () => { told++; return true; } });
  const answer = prompts.ask({ question: QUESTION, kind: "text" }, new AbortController().signal, (signal) => new Promise((_, no) => { signal.addEventListener("abort", () => no(new Error("not sent"))); }));
  prompts.answer(prompts.open()[0]!.id, "blue");
  assert.deepEqual(await answer, { text: "blue" });
  await wait(20);
  assert.equal(told, 0);
});

test("E-1410: the window can answer a chat's question as well, and a stop word is never an answer", async () => {
  const t = app(asks());
  const { hub, sent } = chat(t);
  hub.onMessage(1, REQUEST);
  await until(() => t.app.prompts.open().length === 1 && hub.asking(1), "the question in both places");
  t.app.prompts.answer(t.app.prompts.open()[0]!.id, "blue");
  await hub.idle();
  assert.match(sent.at(-1)!, /Here is the plan/);
  assert.equal(hub.asking(1), false, "the chat no longer waits for an answer");

  const s = app(asks());
  const other = chat(s);
  other.hub.onMessage(1, REQUEST);
  await until(() => other.hub.asking(1), "the question");
  other.hub.onMessage(1, "stop");
  await other.hub.idle();
  assert.equal(s.gemini.calls.length, 1, "stopped: no further model call");
});

test("E-2169: what is taken in of a typed answer goes through `read` (his safeword goes out there)", async () => {
  const prompts = createPrompts({ reach: async () => true, read: (text) => text.replace("secret", "").trim() });
  const answer = prompts.ask({ question: "Which colour?", kind: "text" }, new AbortController().signal);
  prompts.answer(prompts.open()[0]!.id, "blue secret");
  assert.deepEqual(await answer, { text: "blue" });
});
