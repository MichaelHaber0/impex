// E-1498 (ADR-0373): what a task that read his mail writes down for later (a list, a reminder, a goal, a skill, a message to his
// phone, the talk itself) is as private as the mail when another conversation, a due job or a goal's session reads it. Each case
// also runs with the same words from an ordinary note: that must stay ordinary, or most free models are lost for nothing.
// All mocked: two scripted models, "gemini" (its free terms allow training) and "groq" (they do not); temporary files.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import type { AppOverrides } from "../../src/app.ts";
import { startEmailWatch } from "../../src/automations/email-watch.ts";
import { cloudGoals } from "../../src/execution/tools.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import { manageAction } from "../../src/manage.ts";
import { carriesPrivate, holdPrivate, inTaskScope, keptPrivate } from "../../src/models/private-data.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { ModelRequest } from "../../src/models/types.ts";
import type { HandleOptions } from "../../src/orchestrator.ts";
import { handleScheduleCommand } from "../../src/scheduler/remote.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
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
    await runGoalRound(w.app, w.app.goals.list()[0]!, { signal });
    assert.deepEqual(w.since(n), { asked: [isPrivate ? "groq" : "gemini"], leaked: !isPrivate });
    assert.equal(/in three parts/.test(String(w.calls[n]!.req.system) + JSON.stringify(w.calls[n]!.req.messages)), isPrivate, "his private note");
    // A goal that only now reads his mail: its report is kept on the goal, so the goal is private from here on.
    if (isPrivate) continue;
    w.script(step("a", "mail_read", {}), { reply: `Dana's mail says 1,840 dollars by Friday.\nGOAL: continue` });
    await runGoalRound(w.app, w.app.goals.list()[0]!, { signal });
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
