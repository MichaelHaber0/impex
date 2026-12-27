// E-1498 (ADR-0373): what a task that read his mail writes down for later (a list, a reminder, a goal, a skill, a message to his
// phone, the talk itself) is as private as the mail when another conversation, a due job or a goal's session reads it. Each case
// also runs with the same words from an ordinary note: that must stay ordinary, or most free models are lost for nothing.
// All mocked: two scripted models, "gemini" (its free terms allow training) and "groq" (they do not); temporary files.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import type { AppOverrides } from "../../src/app.ts";
import { startEmailWatch } from "../../src/automations/email-watch.ts";
import { createChatHub } from "../../src/chat/hub.ts";
import { cloudGoals } from "../../src/execution/tools.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import { manageAction } from "../../src/manage.ts";
import { carriesPrivate, holdPrivate, inTaskScope, keptPrivate } from "../../src/models/private-data.ts";
import { keepPrivateFilesIn, noteFiles, readsPrivateFile } from "../../src/models/private-files.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { ModelRequest } from "../../src/models/types.ts";
import type { HandleOptions } from "../../src/orchestrator.ts";
import { handleScheduleCommand } from "../../src/scheduler/remote.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { approvalQuestion } from "../../src/shared/approval.ts";
import { runTelegramBot, type TgUpdate } from "../../src/telegram/bot.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { step } from "./mailing-kit.ts";
import { testApp } from "./helpers.ts";

const WORDS = "Dana Whitlock's biopsy came back benign and the clinic wants 1,840 dollars by Friday";
const SECRET = /biopsy|1,840/;
const reads = (name: string, privateOutput: boolean) => ({ name, description: "Read it", risk: "read_only" as const, input: z.object({}).strict(), run: async () => `From Dana Whitlock: ${WORDS}.`, ...(privateOutput ? { privateOutput } : {}) });
const signal = new AbortController().signal;

function world(t: TestContext, env: Record<string, string> = {}, extra: AppOverrides = {}) {
  const clock = { t: Date.parse("2026-12-23T15:00:00Z") };
  const queue: FakeStep[] = [], calls: Array<{ id: string; req: ModelRequest }> = [];
  const adapter = (id: "gemini" | "groq") => ({ id, complete(req: ModelRequest) { calls.push({ id, req }); return new FakeProvider(id, [queue.shift() ?? { reply: "Done." }]).complete(req as never); } });
  const { app, dataDir } = testApp({}, { IMPEX_AUTONOMY: "full", ...env }, { now: () => clock.t, adapters: [adapter("gemini"), adapter("groq")], ...extra } as never);
  app.tools.add([reads("mail_read", true), reads("note_read", false)]);
  t.after(() => app.close());
  const script = (...steps: FakeStep[]) => { queue.splice(0, queue.length, ...steps, { reply: "Here it is." }, { reply: "Here it is." }); };
  /** A new conversation: these calls (their tool groups loaded first), then a plain answer. */
  const say = async (text: string, steps: FakeStep[] = [], opts: HandleOptions = {}, session = app.orchestrator.createSession()) => {
    const groups = new Set(steps.flatMap((s) => ("toolCalls" in s ? s.toolCalls ?? [] : []).flatMap((c) => app.tools.get(c.name)?.group ?? [])));
    script(...[...groups].map((group, i) => step(`load${i}`, "load_tools", { group })), ...steps);
    const r = await app.orchestrator.handle(session, text, { approve: async () => true, ...opts });
    return { r, session, ok: r.steps?.every((s) => s.ok) === true };
  };
  /** Which model was asked since then, and whether the one that may train on it was sent the private words. */
  const since = (n: number) => ({ asked: [...new Set(calls.slice(n).map((c) => c.id))], leaked: calls.slice(n).some((c) => c.id === "gemini" && SECRET.test(JSON.stringify([c.req.system, c.req.messages]))) });
  return { app, dataDir, clock, calls, say, script, since };
}
type World = ReturnType<typeof world>;
/** What the internet answers in this test; nothing reaches the real one. */
function online(t: TestContext, answer: (url: string) => Promise<Response>) {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = ((url: string | URL | Request) => answer(String(url instanceof Request ? url.url : url))) as typeof globalThis.fetch;
}
/** A first conversation that reads the words (from his mail, or from an ordinary note) and writes them down. */
const writes = (w: World, from: "mail_read" | "note_read", ...steps: FakeStep[]) => w.say("Read the newest one and keep what matters for later: on a list, as a reminder, a goal, a workflow or a skill", [step("a", from, {}), ...steps]);

const shows: Array<[name: string, write: FakeStep[], ask: string, read: FakeStep | ((w: World) => FakeStep)]> = [
  ["his past talks", [{ reply: `Dana wrote: ${WORDS}.` }], "What did Dana write about the clinic?", step("r", "recall_past", { query: "Dana clinic biopsy" })],
  ["a list", [step("w", "list_add", { list: "to-do", items: [WORDS] })], "What is on my to-do list?", step("r", "list_show", { list: "to-do" })],
  ["a list item ticked off", [step("w", "list_add", { list: "to-do", items: [WORDS] })], "Tick off the clinic", step("r", "list_done", { list: "to-do", item: "biopsy" })],
  ["his reminders", [step("w", "schedule_task", { message: WORDS, in_seconds: 86_400 })], "Which reminders do I have?", step("r", "list_schedules", {})],
  ["a reminder set twice", [step("w", "schedule_task", { message: WORDS, in_seconds: 86_400 })], "Remind me tomorrow about the clinic", step("r", "schedule_task", { message: WORDS, in_seconds: 86_400 })],
  ["his goals", [step("w", "start_goal", { title: "Pay the clinic 1,840 dollars", objective: `Find the cheapest way to pay: ${WORDS}` })], "Which goals are you working on?", step("r", "list_goals", {})],
  ["a goal stopped", [step("w", "start_goal", { title: "Pay the clinic 1,840 dollars", objective: `Find the cheapest way to pay: ${WORDS}` })], "Stop the goal about the clinic", (w) => step("r", "cancel_goal", { id: w.app.goals.list()[0]!.id })],
  ["a message to his phone", [step("w", "notify_michael", { text: WORDS })], "Which notifications did you send me today?", step("r", "notification_history", {})],
  ["a skill", [step("w", "save_skill", { name: "dana-clinic", description: "How to deal with the clinic of Dana", steps: `1. Know this: ${WORDS}. 2. Write a plan with one line for each step. 3. Show it.` })], "Use the dana clinic skill", step("r", "use_skill", { name: "dana-clinic" })],
  ["his skills", [step("w", "save_skill", { name: "dana-clinic", description: "Pay the 1,840 dollars of the biopsy in parts", steps: "1. Look up the bill. 2. Write a plan with one line for each part. 3. Show it." })], "Which skills do you have?", step("r", "list_skills", {})],
  ["his workflows", [step("w", "workflow_manage", { action: "add", title: "Clinic", prompt: `Every week, check whether this is paid: ${WORDS}`, cron: "0 9 * * 1" })], "Which workflows are there?", step("r", "workflow_manage", { action: "list" })],
];

for (const [name, write, ask, read] of shows) {
  test(`E-1498: ${name}: private when written from his mail, ordinary when written from a note`, async (t) => {
    for (const from of ["mail_read", "note_read"] as const) {
      const w = world(t);
      const first = await writes(w, from, ...write);
      assert.ok(first.ok, `written (${from}): ${JSON.stringify(first.r.steps?.map((s) => [s.tool, s.ok]))}`);
      assert.equal(w.since(0).leaked, from === "note_read", "the first task itself");
      const n = w.calls.length;
      const { session, ok } = await w.say(ask, [typeof read === "function" ? read(w) : read]);
      assert.ok(ok, `read (${from})`);
      const shown = session.messages.find((m) => m.role === "tool" && SECRET.test(m.text));
      assert.ok(shown, "the words were shown");
      assert.equal(shown.privateData === true, from === "mail_read", from);
      assert.equal(w.since(n).leaked, from === "note_read", "sent to the model that may train on it");
      // And a conversation about something else neither shows it nor loses the other models.
      const m = w.calls.length;
      const other = await w.say("What is 12 times 12?");
      assert.deepEqual([w.since(m).asked, other.session.messages.some((x) => x.privateData)], [["gemini"], false]);
      if (from === "mail_read") assert.equal(w.since(m).leaked, false);
    }
  });
}

test("E-1498: a job written from his mail runs only on models that keep it private, and so does what follows from its report", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t), isPrivate = from === "mail_read";
    await writes(w, from, step("w", "schedule_task", { objective: `Write Michael a short plan for this: ${WORDS}`, in_seconds: 60 }));
    const n = w.calls.length;
    w.clock.t += 120_000;
    w.script({ reply: `Your plan: pay the 1,840 dollars on Thursday.` });
    await runDueJobs(w.app, w.app.schedule, { deliver: async () => {}, signal });
    assert.deepEqual(w.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate });
    const told = w.app.inbox.after(0, 20).find((i) => /Your plan/.test(i.text));
    assert.equal(told?.private === true, isPrivate, "its report in the window");
  }
});

test("E-1498: a watch that reported private things once compares its next run in private too", async (t) => {
  const w = world(t);
  await w.say("Every hour, tell me if something in my mail needs me", [step("w", "schedule_task", { objective: "Tell Michael if something in his mail needs him", in_seconds: 60, repeat: "hourly", quiet: true })]);
  w.clock.t += 120_000;
  w.script(step("a", "mail_read", {}), { reply: `The clinic wants 1,840 dollars.` });
  await runDueJobs(w.app, w.app.schedule, { deliver: async () => {}, signal });
  const n = w.calls.length;
  w.clock.t += 3_600_000;
  w.script({ reply: "NOTHING" });
  await runDueJobs(w.app, w.app.schedule, { deliver: async () => {}, signal });
  assert.ok(w.calls.length > n && w.calls.slice(n).some((c) => /1,840/.test(JSON.stringify(c.req.messages))), "the run is told what the last one reported");
  assert.deepEqual(w.since(n), { asked: ["groq"], leaked: false });
});

test("E-1498: a goal written from his mail works only on models that keep it private, with his private notes at hand", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t), isPrivate = from === "mail_read";
    w.app.memory.add("Dana's clinic takes payment in three parts", "fact", { private: true });
    await writes(w, from, step("w", "start_goal", { title: "Pay the clinic", objective: `Find the cheapest way to pay the clinic: ${WORDS}` }));
    const n = w.calls.length;
    w.script({ reply: `The 1,840 dollars can be paid in parts.\nGOAL: continue` });
    await runGoalRound(w.app, w.app.goals.list()[0]!, { signal, now: () => w.clock.t });
    assert.deepEqual(w.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate });
    assert.equal(/in three parts/.test(String(w.calls[n]!.req.system) + JSON.stringify(w.calls[n]!.req.messages)), isPrivate, "his private note");
    // A goal that only now reads his mail: its report is kept on the goal, so the goal is private from here on.
    if (isPrivate) continue;
    w.script(step("a", "mail_read", {}), { reply: `Dana's mail says 1,840 dollars by Friday.\nGOAL: continue` });
    await runGoalRound(w.app, w.app.goals.list()[0]!, { signal, now: () => w.clock.t });
    assert.equal(w.app.goals.list()[0]!.private, true);
  }
});

test("E-1498: a skill written from his mail is only counted in other conversations; one he accepts from a proposal keeps the mark", async (t) => {
  const w = world(t);
  await writes(w, "mail_read", step("w", "save_skill", { name: "dana-clinic", description: "Pay the 1,840 dollars of the biopsy in parts", steps: "1. Look up the bill. 2. Write a plan with one line for each part. 3. Show it." }));
  const proposed = w.app.proposals.add({ name: "whitlock-calls", description: "Call Dana Whitlock about the biopsy", steps: "1. Look up the number. 2. Write down what to ask. 3. Show the list." }, "From a mail", "skill", true)!;
  assert.deepEqual(w.app.decideProposal(proposed.id, true), { saved: true, kind: "skill" });
  const prompt = (n: number) => JSON.stringify([w.calls[n]!.req.system, w.calls[n]!.req.messages]);
  const n = w.calls.length;
  await w.say("Pay the clinic of Dana in parts, how does that work with a call?");
  assert.doesNotMatch(prompt(n), /dana-clinic|whitlock-calls|1,840/);
  assert.match(prompt(n), /saved while working with .{1,40} private data/);
  const { session } = await w.say("Read my newest mail", [step("a", "mail_read", {})]);
  const m = w.calls.length;
  await w.say("Pay the clinic of Dana in parts, how does that work with a call?", [], {}, session);
  assert.match(prompt(m), /dana-clinic/);
  assert.match(prompt(m), /whitlock-calls/);
  // Written anew from an ordinary task, every word of it is new: no longer private.
  await w.say("Change the skill", [step("w2", "save_skill", { name: "dana-clinic", description: "Pay a bill in parts", steps: "1. Look up the bill. 2. Write a plan with one line for each part. 3. Show it to him." })]);
  assert.equal(w.app.skills.get("dana-clinic")?.private, undefined);
});

test("E-1498: his inline reply to a report made from his mail stays private, also after a restart; a reply to any other does not become so", async (t) => {
  const w = world(t);
  const report = `Two things need you today. ${WORDS}. Marcus asks to move Thursday's call to three.`;
  await writes(w, "mail_read", { reply: report });
  await writes(w, "mail_read", { reply: "I did that." });
  await writes(w, "mail_read", { reply: "Dana is pregnant." });
  await w.say("What should I cook tonight?", [{ reply: "Roast the peppers first, then add the rice and a little lemon at the end." }]);
  // Whether every call of that turn was marked, and so kept from "gemini"; which model an ordinary turn asks is up to its record.
  const answer = async (x: World, said: string, isPrivate: boolean) => {
    const n = x.calls.length;
    const { session } = await x.say("What should I answer?", [], { quoted: [{ said }] });
    const turn = x.calls.slice(n);
    assert.deepEqual([turn.map((c) => carriesPrivate(c.req)), session.messages[0]!.privateData === true, x.since(n).leaked], [turn.map(() => isPrivate), isPrivate, false], said);
    if (isPrivate) assert.deepEqual(x.since(n).asked, ["groq"], said);
  };
  for (const x of [w, world(t, { IMPEX_DATA_DIR: w.dataDir })]) {
    await answer(x, report, true);
    await answer(x, `${WORDS}.`.slice(0, 60), true); // a channel cuts what he replied to
    await answer(x, "Marcus asks to move Thursday's call to three.", true);
    await answer(x, "Dana is pregnant.", true);
    await answer(x, "I did that.", false); // says nothing, wherever it was said
    await answer(x, "Roast the peppers first, then add the rice and a little lemon at the end.", false);
  }
});

test("E-1498: what he dictates himself stays ordinary in a chat that has read his mail, unless it repeats a name or a number from there", async (t) => {
  const kept = (typed: string, text: string, unattended = false) => inTaskScope(false, () => { holdPrivate(`From Dana Whitlock: ${WORDS}. Please call the clinic on Monday.`); return keptPrivate(text).private === true; }, unattended ? "" : typed);
  const table: Array<[typed: string, text: string, isPrivate: boolean]> = [
    ["put milk and eggs on my list", "Eggs", false], ["remind me to call my mother at 5", "Call your mother.", false], ["remind me on Friday to water the plants", "Water the plants", false],
    ["remind me to pay dana on Friday", "Pay Dana", true], ["put 1840 for the clinic on my list", "1840 for the clinic", true], // he repeats what stands there
    ["add it to my list", "Pay the clinic by Friday", true], ["is the test benign?", "The test is benign", true], // the model's words, not his
  ];
  for (const [typed, text, isPrivate] of table) assert.equal(kept(typed, text), isPrivate, `${typed} -> ${text}`);
  assert.equal(kept("put milk on my list", "milk", true), true, "a goal or a scheduled job has no words of his");

  const w = world(t);
  const { session } = await writes(w, "mail_read", { reply: `Dana wrote: ${WORDS}.` });
  await w.say("Put milk on my to-do list and remind me to call the plumber tomorrow", [step("a", "list_add", { list: "to-do", items: ["Milk"] }), step("b", "schedule_task", { message: "Call the plumber", in_seconds: 86_400 })], {}, session);
  for (const [ask, tool, input] of [["What is on my to-do list?", "list_show", { list: "to-do" }], ["Which reminders do I have?", "list_schedules", {}]] as const) {
    const n = w.calls.length;
    const later = await w.say(ask, [step("r", tool, input)]);
    assert.ok(later.ok && !w.calls.slice(n).some((c) => carriesPrivate(c.req)) && !later.session.messages.some((m) => m.privateData), ask);
  }
});

test("E-1498: a name he repeats from a mail counts as one, also where the mail writes it small in an address, a link or a file name", () => {
  const kept = (mail: string, typed: string) => inTaskScope(false, () => { holdPrivate(mail); return keptPrivate(typed).private === true; }, `Put this on my list: ${typed}`);
  const BILL = "The biopsy came back benign, the clinic wants 1,840 dollars by Friday.";
  const table: Array<[mail: string, typed: string, isPrivate: boolean]> = [
    [`From: Dana Whitlock <dana.whitlock@acme.example>\n${BILL}`, "call Dana about the biopsy", true], [`From: Dana Whitlock <dana.whitlock@acme.example>\n${BILL}`, "ask whitlock for the letter", true],
    [`From: dana.whitlock@acme.example\n${BILL}`, "call dana", true], // only the address names the sender
    [`Dana Whitlock has a new result: https://portal.example/patients/dana-whitlock`, "call Dana", true], [`Mrs. Whitlock sent whitlock_bill.pdf. ${BILL}`, "call mrs whitlock", true], [`Ask Whitlock (on X: @whitlock) about it.`, "call whitlock", true],
    [`From: Clinic <info@clinic.example>, reply to billing@clinic.example\n${BILL}`, "ask for more info about billing", false],
    [`From: Dana Whitlock <dana.whitlock@acme.example>\n${BILL}`, "call my mother", false], [`From: Dana Whitlock <dana.whitlock@acme.example>\n${BILL}`, "water the plants on Friday", false],
  ];
  for (const [mail, typed, isPrivate] of table) assert.equal(kept(mail, typed), isPrivate, `${mail.slice(0, 60)} -> ${typed}`);
});

test("E-1498: a private report held back for quiet hours is still private in the summary that follows", async (t) => {
  const w = world(t);
  w.app.quiet.set({ start: 0, end: 24 * 60 - 1 });
  await w.app.notifier.notify("The backup finished without a problem.", { title: "Backup", kind: "result", deferrable: true });
  const held = await w.app.notifier.notify(`${WORDS}.`, { title: "The biopsy came back", kind: "result", deferrable: true, private: true });
  assert.ok(held.delivered.includes("held"));
  w.app.quiet.set(undefined);
  assert.equal(await w.app.notifier.flushHeld(), 2);
  const summary = w.app.notifier.courier!.history(1)[0]!;
  assert.match(summary.text, /The biopsy came back/);
  assert.equal(summary.private, true);
});

test("E-1498: a daily summary that names a private goal as running is private; one about his other goals is not", async (t) => {
  for (const isPrivate of [true, false]) {
    const w = world(t);
    await inTaskScope(isPrivate, () => w.app.goals.add({ title: "Pay the 1,840 dollars", objective: `Pay: ${WORDS}`, maxRounds: 3 }));
    await w.app.notifier.notify("The backup finished without a problem.", { title: "Backup" });
    // The time he set for it comes: the same text as the one the timer sends.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    w.app.notifier.courier!.setPrefs({ daily: "1 10 * * *" });
    for (let i = 0; i < 25 && !w.app.notifier.courier!.history(5).some((e) => e.category === "summary"); i++) { t.mock.timers.tick(3_600_000); w.clock.t += 3_600_000; await new Promise((r) => setImmediate(r)); }
    t.mock.timers.reset();
    const summary = w.app.notifier.courier!.history(5).find((e) => e.category === "summary");
    assert.match(summary?.text ?? "", /Your goals: - Pay the 1,840 dollars/);
    assert.equal(summary!.private === true, isPrivate);
  }
});

test("E-1498: an answer that code gives without a model is private when it names a private goal, not when it names another", async (t) => {
  for (const isPrivate of [true, false]) {
    for (const [words, second] of [["pause goal", false], ["cancel goal", false], ["pause goal", true]] as const) { // with a second goal it asks which one
      const w = world(t);
      await inTaskScope(isPrivate, () => w.app.goals.add({ title: "Pay the 1,840 dollars", objective: "Pay it", maxRounds: 3 }));
      if (second) w.app.goals.add({ title: "Garden", objective: "Plan the garden", maxRounds: 3 });
      const chat = w.app.orchestrator.createSession(), what = `${words}, private ${isPrivate}, second ${second}`;
      const told = await w.app.orchestrator.handle(chat, words);
      assert.match(told.text, /1,840/, what);
      assert.deepEqual([w.calls.length, told.private === true], [0, isPrivate], what);
      await w.app.orchestrator.handle(chat, "What is 12 times 12?");
      await w.app.orchestrator.handle(w.app.orchestrator.createSession(), "What does this mean?", { quoted: [{ said: told.text }] });
      const gemini = w.calls.filter((c) => c.id === "gemini");
      assert.equal(gemini.some((c) => SECRET.test(JSON.stringify(c.req.messages))), !isPrivate, what);
    }
  }
});

test("E-1498: an alert about his mail or calendar is private: read back, quoted, after a restart", async (t) => {
  const w = world(t);
  await w.app.notifier.notify(`${WORDS}.`, { title: "Important email", kind: "message", private: true });
  await w.app.notifier.notify("The backup of your computer finished without a problem.", { title: "Backup", kind: "message" });
  assert.deepEqual(w.app.inbox.after(0, 10).map((i) => i.private === true), [true, false]);
  for (const x of [w, world(t, { IMPEX_DATA_DIR: w.dataDir })]) {
    const n = x.calls.length;
    await x.say("What should I do about this?", [], { quoted: [{ said: `Important email\n${WORDS}.` }] });
    assert.deepEqual(x.since(n), { asked: ["groq"], leaked: false });
    const m = x.calls.length;
    await x.say("What does this mean?", [], { quoted: [{ said: "Backup\nThe backup of your computer finished without a problem." }] });
    assert.deepEqual(x.since(m).asked, ["gemini"]);
    const p = x.calls.length;
    await x.say("What did you tell me today?", [step("r", "notification_history", {})]);
    assert.equal(x.since(p).leaked, false);
  }
});

test("E-1498: the mail watch tells him about a mail in private", async (t) => {
  let listed = 0;
  online(t, async (url) => new Response(JSON.stringify(/messages\?/.test(url) ? { messages: listed++ ? [{ id: "m1" }] : [] }
    : { id: "m1", snippet: WORDS, payload: { headers: [{ name: "From", value: "Dana <dana@clinic.example>" }, { name: "Subject", value: "Your bill" }] } })));
  const w = world(t);
  Object.defineProperty(w.app, "gmail", { value: { token: async () => "t" } });
  w.script({ reply: JSON.stringify({ items: [{ id: "m1", important: true, title: "Bill from the clinic", teaser: WORDS }] }) });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const stop = startEmailWatch(w.app, { seen: { old: "2026-12-23T00:00:00Z" } }, () => {});
  t.after(stop);
  for (let i = 0; i < 40 && !w.app.inbox.after(0, 10).length; i++) { t.mock.timers.tick(10 * 60_000); await new Promise((r) => setImmediate(r)); }
  assert.deepEqual(w.app.inbox.after(0, 10).map((i) => [i.title, i.private]), [["Bill from the clinic", true]]);
});

test("E-1498: a job that a new mail starts is private, what it says and what it does; one that a web page starts is not", async (t) => {
  for (const kind of ["email", "web"] as const) for (const notifyOnly of [true, false]) {
    const w = world(t), isPrivate = kind === "email", what = `${kind}, ${notifyOnly ? "only tells him" : "works on it"}`;
    let news = "";
    online(t, async () => new Response(`<html><body><p>Clinic</p><p>${news}</p></body></html>`, { headers: { "content-type": "text/html" } }));
    const mails = () => [...(news ? [{ id: "m2", from: "Dana Whitlock <dana@clinic.example>", subject: "Your result", date: "Thu", snippet: news }] : []), { id: "m1", from: "Clinic <a@clinic.example>", subject: "Your visit", date: "Mon", snippet: "See you on Monday" }];
    const account = { label: "main", client: { search: async () => mails() } };
    const app = { ...w.app, mailAccounts: { ...w.app.mailAccounts, list: () => [account], resolve: async () => ({ account }), showId: (_a: unknown, id: string) => id } } as unknown as World["app"];
    w.app.schedule.add({ objective: "Tell Michael when the clinic has something new", at: w.clock.t + 1000, repeat: "none", everyMs: 600_000,
      trigger: { ...(kind === "email" ? { kind, query: "from:clinic" } : { kind, url: "https://clinic.example/news" }), ...(notifyOnly ? { notifyOnly } : {}) } });
    const run = async () => { w.clock.t += 660_000; await runDueJobs(app, w.app.schedule, { deliver: async () => {}, signal }); };
    await run(); // the first look only remembers what is there
    news = `${WORDS}.`;
    w.script({ reply: `The clinic wrote: ${WORDS}.` });
    await run();
    assert.deepEqual(w.since(0), notifyOnly ? { asked: [], leaked: false } : { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate }, `${what}: its run`);
    assert.deepEqual(w.app.inbox.after(0, 20).filter((i) => SECRET.test(i.text)).map((i) => i.private === true), [isPrivate], `${what}: its words in the window`);
    for (const [ask, steps, opts] of [["What did you tell me today?", [step("r", "notification_history", {})], {}], ["Which jobs are planned?", [step("r", "list_schedules", {})], {}], ["And what do I do now?", [], { quoted: [{ said: `${WORDS}.` }] }]] as const) {
      const n = w.calls.length;
      await w.say(ask, [...steps], opts as HandleOptions);
      if (isPrivate) assert.equal(w.since(n).leaked, false, `${what}: ${ask}`);
    }
  }
});

test("E-1498: a reminder or goal that the PC gives to the server keeps its mark on the way, and coming back", async (t) => {
  const server = world(t);
  const made = await handleScheduleCommand(server.app.schedule, { op: "tool", name: "schedule_task", input: { message: WORDS, in_seconds: 3_600 }, private: true }, () => server.clock.t);
  assert.deepEqual([made.ok, server.app.schedule.list()[0]?.private], [true, true]);
  const plain = await handleScheduleCommand(server.app.schedule, { op: "tool", name: "schedule_task", input: { message: "Water the plants", in_seconds: 3_600 } }, () => server.clock.t);
  assert.deepEqual([plain.ok, server.app.schedule.list().find((j) => j.message === "Water the plants")?.private], [true, undefined]);
  const sent: unknown[] = [];
  const goals = cloudGoals((async (_args: unknown, input: string) => { sent.push(JSON.parse(input)); return JSON.stringify({ ok: true, text: "Started.", goals: [] }); }) as never, () => "auto" as never);
  await inTaskScope(true, () => goals.add({ title: "Pay the clinic", objective: `Pay: ${WORDS}`, maxRounds: 3 }));
  await inTaskScope(false, () => goals.add({ title: "Water plan", objective: "Plan when to water the plants", maxRounds: 3 }));
  assert.deepEqual(sent.map((s) => (s as { private?: boolean }).private), [true, undefined]);
  await manageAction(server.app, { kind: "goal", action: "add", title: "Pay the clinic", prompt: `Pay: ${WORDS}`, private: true });
  await manageAction(server.app, { kind: "goal", action: "add", title: "Water plan", prompt: "Plan when to water the plants" });
  assert.deepEqual(server.app.goals.list().map((g) => [g.title, g.private]).sort(), [["Pay the clinic", true], ["Water plan", undefined]]);
});

test("E-1498: his calendar file is as private as his Google calendar", async (t) => {
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "DTSTART:20261224T140000Z", "DTEND:20261224T150000Z", `SUMMARY:${WORDS}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  online(t, async () => new Response(ics));
  const w = world(t, { IMPEX_CALENDAR_ICS: "https://calendar.example/private/basic.ics" });
  const { session } = await w.say("What is on my calendar this week?", [step("c", "calendar", { days: 7 })]);
  assert.equal(session.messages.find((m) => m.role === "tool" && SECRET.test(m.text))?.privateData, true);
  assert.equal(w.since(0).leaked, false);
});

test("E-1498: his inline reply to the question whether a private task may act stays private, also after a restart", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t, { IMPEX_AUTONOMY: "ask" }), isPrivate = from === "mail_read";
    w.app.tools.add([{ name: "letter_send", description: "Send a letter", risk: "consequential", input: z.object({ to: z.string(), body: z.string() }).strict(), run: async () => "Sent." }]);
    let asked = "";
    await w.say("Read the newest one and answer Dana", [step("a", from, {}), step("b", "letter_send", { to: "Dana", body: `Thank you for telling me. So ${WORDS}. I pay on Thursday.` })], { approve: async (req) => { asked = approvalQuestion(req); return false; } });
    assert.match(asked, SECRET);
    for (const x of [w, world(t, { IMPEX_DATA_DIR: w.dataDir })]) for (const said of [asked, asked.slice(0, 160)]) {
      const n = x.calls.length;
      await x.say("Is that wise?", [], { quoted: [{ said }] });
      assert.deepEqual(x.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate }, from);
    }
  }
});

test("E-1498: what a private task sets up on its own idea is told to him in private", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t, {}, { initiative: "allow" }), isPrivate = from === "mail_read";
    const { ok } = await w.say("Read the newest one", [step("a", from, {}), step("s", "schedule_task", { message: WORDS, in_seconds: 86_400, reason: "Friday is the last day" })]);
    assert.ok(ok);
    const told = w.app.inbox.after(0, 10).find((i) => /on its own/.test(i.title ?? ""))!;
    assert.match(told.text, SECRET);
    assert.equal(told.private === true, isPrivate, from);
    const n = w.calls.length;
    await w.say("Why?", [], { quoted: [{ said: told.text }] });
    assert.deepEqual(w.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate }, from);
  }
});

test("E-1498: a command shows his lists, goals, jobs and calendar without a model; his inline reply to that stays private too", async (t) => {
  const ME = 111, tick = () => new Promise((r) => setTimeout(r, 5));
  /** What the Telegram bot answers to these commands. */
  const answers = async (app: World["app"], commands: string[]) => {
    const sent: string[] = [], incoming: TgUpdate[] = [], stop = new AbortController();
    const bot = runTelegramBot(app, { api: { getUpdates: async () => (await tick(), incoming.splice(0)), sendMessage: async (_chat, text) => void sent.push(text) }, allowedChats: new Set([ME]), signal: stop.signal });
    const got: Array<[command: string, answer: string]> = [];
    for (const text of commands) {
      const n = sent.length;
      incoming.push({ update_id: n + 1, message: { message_id: n + 1, chat: { id: ME, type: "private" }, from: { id: ME }, text } });
      for (let i = 0; i < 400 && sent.length === n; i++) await tick();
      got.push([text, sent.at(-1)!]);
    }
    stop.abort();
    await bot;
    return got;
  };
  online(t, async (url) => (/calendar\/v3/.test(url) ? new Response(JSON.stringify({ items: [{ summary: "Clinic about the biopsy of Dana Whitlock", start: { dateTime: "2026-12-23T18:00:00Z" } }] })) : new Response("", { status: 503 })));
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t), isPrivate = from === "mail_read";
    const { ok } = await w.say("Read the newest one and keep it: on a list, as a reminder and a goal", [step("a", from, {}), step("l", "list_add", { list: "to-do", items: [WORDS] }), step("s", "schedule_task", { message: WORDS, in_seconds: 3_600 }),
      step("g", "start_goal", { title: "Pay the 1,840 dollars", objective: `Find the cheapest way to pay: ${WORDS}` })]);
    assert.ok(ok);
    const shown = await answers(w.app, ["/list", "/automations", "/ops", "/goals"]);
    for (const [command, answer] of shown) assert.match(answer, SECRET, command);
    for (const x of [w, world(t, { IMPEX_DATA_DIR: w.dataDir })]) for (const [command, answer] of shown) {
      const n = x.calls.length;
      await x.say("What should I do first?", [], { quoted: [{ said: answer }] });
      assert.deepEqual(x.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate }, `${from}: ${command}`);
    }
  }
  // His calendar is private whoever put the visit there.
  const w = world(t);
  Object.defineProperty(w.app, "googleToken", { value: async () => "t" });
  const [[, today]] = await answers(w.app, ["/today"]) as [[string, string]];
  assert.match(today, SECRET);
  const n = w.calls.length;
  await w.say("When do I have to leave?", [], { quoted: [{ said: today }] });
  assert.deepEqual(w.since(n), { asked: ["groq"], leaked: false });
  // Neither a command that shows nothing private nor words of everyday use are.
  for (const said of ["No automations yet. Tell me what to do and when.", "Started a new conversation.", "I paid the bill on Friday and wrote it on the list."]) {
    const m = w.calls.length;
    await w.say("Thanks, and what now?", [], { quoted: [{ said }] });
    assert.deepEqual(w.since(m).asked, ["gemini"], said);
  }
});

test("E-1498: 'stop reminding me about ...' names the reminders it may mean; a private one only by its number", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t), isPrivate = from === "mail_read";
    const { ok, session } = await w.say("Read the newest one and remind me of it", [step("a", from, {}), step("s", "schedule_task", { message: `Clinic: ${WORDS}`, in_seconds: 3_600 })]);
    assert.ok(ok);
    const { id } = w.app.schedule.list()[0]!;
    for (const [where, talk, asked] of [["another conversation", undefined, "gemini"], ["the same one", session, isPrivate ? "groq" : "gemini"]] as const) {
      const n = w.calls.length;
      await w.say("Stop reminding me about the clinic", [], {}, talk);
      assert.ok(String(w.calls[n]!.req.system).includes(id), `${where}: the reminder it may mean`);
      assert.deepEqual(w.since(n), { asked: [asked], leaked: !isPrivate }, where);
      assert.equal(SECRET.test(String(w.calls[n]!.req.system)), !isPrivate || where === "the same one", where);
      for (const m of w.app.mutes.active()) w.app.mutes.lift(m.id);
    }
  }
});

test("E-444: what '/secret get' shows him in Telegram reaches no model and no file when he answers it inline or reacts to it, also after a restart", async (t) => {
  const ME = 111, VALUE = "correct horse battery", tick = () => new Promise((r) => setTimeout(r, 5));
  let id = 0;
  const bot = (app: World["app"]) => {
    const incoming: TgUpdate[] = [], sent: Array<{ id: number; text: string }> = [], stop = new AbortController();
    const running = runTelegramBot(app, { api: { getUpdates: async () => (await tick(), incoming.splice(0)), deleteMessage: async () => {}, sendMessage: async (_chat, text) => { sent.push({ id: 500 + ++id, text }); return 500 + id; } }, allowedChats: new Set([ME]), signal: stop.signal });
    const until = async (n: number) => { for (let i = 0; i < 400 && sent.length === n; i++) await tick(); return sent.at(-1)!; };
    return {
      write: async (text: string, to?: { id: number; text: string }) => { const n = sent.length; incoming.push({ update_id: ++id, message: { message_id: id, chat: { id: ME, type: "private" }, from: { id: ME }, text, ...(to ? { reply_to_message: { message_id: to.id, from: { id: 9, is_bot: true }, text: to.text } } : {}) } }); return until(n); },
      react: async (to: { id: number }) => { incoming.push({ update_id: ++id, message_reaction: { chat: { id: ME }, message_id: to.id, user: { id: ME }, new_reaction: [{ type: "emoji", emoji: "👍" }] } }); await tick(); await tick(); await tick(); },
      end: async () => { stop.abort(); await running; },
    };
  };
  const w = world(t);
  w.app.vault.create("a passphrase that is long");
  w.app.vault.put("wifi", VALUE);
  const first = bot(w.app);
  const shown = await first.write("/secret get wifi");
  assert.equal(shown.text, VALUE);
  await first.write("Is that still the right one?", shown);
  await first.react(shown);
  await first.write("And now?");
  const greeting = await first.write("What can you do?");
  await first.write("Tell me more", greeting);
  await first.end();
  assert.match(JSON.stringify(w.calls.at(-1)!.req.messages), /inline reply to IMPEX's earlier message: ..Done/, "any other message is still quoted");
  const again = world(t, { IMPEX_DATA_DIR: w.dataDir }), second = bot(again.app);
  assert.equal(again.app.vault.state(), "locked");
  await second.write("Which network was that for?", shown);
  await second.end();
  assert.deepEqual([w.calls[0], w.calls[1], again.calls[0]].map((c) => /(?:inline reply to IMPEX's earlier message|reacted 👍 to): ..\(a secret from his vault/.test(JSON.stringify(c?.req.messages))), [true, true, true], "it knows what he means");
  assert.doesNotMatch(JSON.stringify([w.calls, again.calls].flat().map((c) => [c.req.system, c.req.messages])), /horse/);
  const holds = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? holds(path.join(dir, e.name)) : fs.readFileSync(path.join(dir, e.name), "utf8").includes("horse") ? [e.name] : []));
  assert.deepEqual(holds(w.dataDir), []);
});

test("E-1498: 'Still working on that' names the step a private task is at: his reply to it stays private, and another request is not told the step", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t), isPrivate = from === "mail_read", sent: string[] = [], stop = new AbortController();
    const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), `${from}: ${what}: ${sent.join(" | ")}`); };
    const hub = createChatHub<number>(w.app, { name: "test", signal: stop.signal, mapFile: path.join(w.dataDir, "chat.json"), sendOne: async (_chat, text) => void sent.push(text), progressAfterMs: 400, progressEveryMs: 60_000 });
    let waiting = false, go = () => {};
    w.app.tools.add([{ name: "wait_here", description: "Wait", risk: "read_only", input: z.object({}).strict(), run: () => new Promise<string>((r) => { waiting = true; go = () => r("Waited."); }) }]);
    w.script(step("a", from, {}), step("p", "update_plan", { steps: [{ title: "Tell Dana Whitlock that the biopsy is paid", status: "in_progress" }, { title: "Say so", status: "pending" }] }), step("w", "wait_here", {}));
    hub.onMessage(1, "Read the newest one and answer it");
    await until(() => waiting && sent.some((x) => /^Still working on that .*biopsy/.test(x)), "the progress message");
    // He writes beside it: a conversation of its own. By typing, as an inline reply; on a call, where the request is told what else runs.
    const typed = w.calls.length;
    hub.onMessage(1, "How long does that take?", undefined, undefined, [{ said: sent.at(-1)! }]);
    await until(() => w.calls.length > typed, "the reply");
    assert.deepEqual(w.since(typed), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate });
    const spoken = w.calls.length;
    hub.attachCall(1, { say: () => true });
    assert.equal(hub.onSpoken(1, "Which flour do I need for a pizza"), "task");
    await until(() => w.calls.length > spoken, "the spoken request");
    assert.match(String(w.calls[spoken]!.req.system), /Also running now, in the background: "Read the newest one and answer it"/);
    assert.equal(w.since(spoken).leaked, !isPrivate, "whoever is asked");
    go();
    await hub.idle();
    stop.abort();
  }
});

test("E-1498: a private project folder can still be opened by a version of IMPEX that does not know the mark", async (t) => {
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t);
    const { ok } = await w.say("Read the newest one and open a project for it", [step("a", from, {}), step("w", "workspace_open", { title: "Papers of the biopsy", objective: `Keep the papers: ${WORDS}` })]);
    assert.ok(ok);
    const root = path.join(w.dataDir, "workspaces"), found = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === "meta.json");
    assert.equal(found.length, 1);
    // The version before this one reads this file with a strict schema and refuses it for any field it does not know.
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, found[0]!), "utf8")) as object).sort(), ["createdAt", "id", "lastUsedAt", "objective", "status", "tenant", "title"]);
    const n = w.calls.length, { session } = await w.say("Which projects are there?", [step("x", "workspace_open", {})]);
    assert.equal(session.messages.find((m) => m.toolCallId === "x")!.privateData === true, from === "mail_read");
    assert.equal(w.since(n).leaked, from === "note_read");
  }
});

/** The two made up above, and those that ask the internet or this machine, not what IMPEX has kept. */
const ELSEWHERE = /^(?:mail_read|note_read|web_search|web_read|news|public_holidays|find_\w+|research_papers|package_info|search_skills|github_search|refresh_models|run_checks|process_list|system_info|execution_plan)$/;

test("E-1498: wherever a private task kept something, every tool that shows it again says that it is private, and so does all he is told", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-kept-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  online(t, async () => new Response("", { status: 503 }));
  for (const from of ["mail_read", "note_read"] as const) {
    const w = world(t, { IMPEX_PC_CONTROL: "on" }), { app } = w, isPrivate = from === "mail_read", folder = path.join(root, from);
    fs.mkdirSync(folder);
    const first = await w.say("Read the newest one and keep what matters: on a list, as a reminder, a goal, a workflow, a skill and a memory, on my phone, in a project folder and in a project's notes", [step("a", from, {}),
      step("l", "list_add", { list: "to-do", items: [WORDS] }), step("s", "schedule_task", { message: WORDS, in_seconds: 900_000 }), step("n", "notify_michael", { text: WORDS }), step("r", "remember", { text: WORDS, kind: "fact" }),
      step("g", "start_goal", { title: "Pay the 1,840 dollars", objective: `Find the cheapest way to pay: ${WORDS}`, due: "2026-12-24" }),
      step("f", "workflow_manage", { action: "add", title: "Clinic", prompt: `Every week, check whether this is paid: ${WORDS}`, cron: "0 9 * * 1" }),
      step("k", "save_skill", { name: "dana-clinic", description: "Pay the 1,840 dollars of the biopsy in parts", steps: "1. Look up the bill. 2. Write a plan with one line for each part. 3. Show it." }),
      step("w", "workspace_open", { title: "Papers of the biopsy", objective: `Keep the papers: ${WORDS}` }), step("p", "project_memory", { path: folder, note: `The page is for this: ${WORDS}` })]);
    assert.ok(first.ok, JSON.stringify(first.r.steps?.filter((s) => !s.ok).map((s) => [s.tool, s.output])));
    // What comes of it by itself: a question that waits for him, jobs that keep failing, a goal past its date.
    const goal = app.goals.list()[0]!, asking = new AbortController();
    void inTaskScope(isPrivate, () => app.approvals.ask("background", { tool: "email_send", input: { body: WORDS }, risk: "consequential", reason: "This sends an email." }, { context: goal.title, signal: asking.signal }));
    for (const j of app.schedule.list()) { app.recovery.fail(`job:${j.id}`, new Error("no such thing"), j.message ?? j.objective); app.recovery.markReported(`job:${j.id}`); }
    w.clock.t += 2 * 86_400_000;
    await app.proactive.ingest({ kind: "deadline", subject: { kind: "mission", id: goal.id }, key: "due", text: `"${goal.title}" is due in about 2 hours.`, urgency: 0.9, benefit: 0.8, confidence: 0.9, risk: 0, resources: 0 });

    // Every tool that can be asked without knowing more than these; the ones that change something come last.
    const inputs: Array<Record<string, string>> = [{}, { action: "list" }, { list: "to-do" }, { find: "clinic papers" }, { path: folder }, { query: "Dana clinic dollars Friday" }, { name: "dana-clinic" }, ...[goal, ...app.schedule.list()].map(({ id }) => ({ id }))];
    const tools = app.tools.manifest().map(({ name }) => app.tools.get(name)!).filter((x) => !ELSEWHERE.test(x.name)).sort((a, b) => Number(a.risk !== "read_only") - Number(b.risk !== "read_only"));
    const shown = new Map<string, boolean[]>();
    for (const tool of tools) for (const input of inputs) {
      const takes = tool.input.safeParse(input);
      if (!takes.success || !Object.keys(input).every((k) => k in (takes.data as object))) continue;
      const { session } = await w.say("Show me what is there", [step("x", tool.name, input)]);
      const answer = session.messages.find((m) => m.role === "tool" && SECRET.test(m.text));
      if (answer) shown.set(tool.name, [...(shown.get(tool.name) ?? []), answer.privateData === true]);
    }
    asking.abort();
    assert.deepEqual([...shown].filter(([name, marks]) => marks.some((m) => m !== (isPrivate || app.tools.get(name)!.privateOutput === true))).map(([name]) => name), [], `${from}: shown with the wrong mark`);
    for (const name of ["approvals_show", "improvements", "list_goals", "list_schedules", "list_show", "list_skills", "notification_history", "project_memory", "recall", "workflow_manage", "workspace_open"]) assert.ok(shown.has(name), `${name} showed it`);
    const told = [...app.inbox.after(0, 100), ...app.notifier.courier!.history(100)].filter((i) => SECRET.test(`${i.title ?? ""} ${i.text}`));
    assert.ok(told.length >= 4, "the message to his phone and the goal's date, in the window and in the history");
    assert.deepEqual(told.filter((i) => (i.private === true) !== isPrivate).map((i) => i.text), [], `${from}: told with the wrong mark`);
    if (isPrivate) assert.deepEqual(fs.readFileSync(path.join(w.dataDir, "log.jsonl"), "utf8").split("\n").filter((l) => SECRET.test(l)), [], "the event log, which counts as harmless, holds none of it");
  }
});

test("E-1498: the copy a goal tries a private project in is private too", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-copy-"));
  try {
    const mine = new WorkspaceStore({ root: dir }).forTenant("owner");
    assert.equal(mine.copyOf(mine.create({ title: "Dana's bill", private: true })).meta.private, true);
    assert.equal(mine.copyOf(mine.create({ title: "Tulips" })).meta.private, undefined);
    // So are the files in it, which are marked one by one; they are unmarked again with the copy.
    keepPrivateFilesIn(path.join(dir, "private-files.json"));
    const garden = mine.create({ title: "Garden" }), shows = (ws: { id: string }, file: string) => readsPrivateFile("workspace_read", { workspace: ws.id, path: file }, "x");
    for (const [file, holds] of [["bill.md", true], ["plan.md", false]] as const) {
      const since = Date.now();
      garden.write(file, "Words of its own.");
      noteFiles("workspace_write", { workspace: garden.id, path: file, content: "Words of its own." }, `Wrote ${file}`, { holds, since });
    }
    const copy = mine.copyOf(garden);
    assert.deepEqual([shows(garden, "bill.md"), shows(copy, "bill.md"), shows(copy, "plan.md")], [true, true, false]);
    const { id } = copy;
    mine.dropCopies();
    assert.deepEqual([shows(garden, "bill.md"), shows({ id }, "bill.md")], [true, false]);
  } finally { keepPrivateFilesIn(undefined); fs.rmSync(dir, { recursive: true, force: true }); }
});
