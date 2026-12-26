import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { z } from "zod";
import { createChatHub } from "../../src/chat/hub.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { AdapterRequest, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import { holdsEverySend } from "../../src/playbooks/gate.ts";
import { testApp } from "./helpers.ts";

// Faults no branch had alone: they came where the branches of one release meet, and an independent reviewer found them there.

const SECRET = "Quorvex";
const step = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const mailRead = { name: "mail_read", description: "Read his mail", risk: "read_only" as const, untrustedOutput: true, privateOutput: true, input: z.object({}).strict(), run: async () => `From: Dana\n${SECRET} offers 128,000 dollars for the clinic. Answer by Friday.` };
/** One list of answers for both models, so it does not matter which one is asked: private data moves a task from gemini (may train) to groq. */
function shared(steps: FakeStep[]) {
  const queue = [...steps], calls: { id: string; text: string }[] = [];
  const adapter = (id: ProviderId): ProviderAdapter => ({ id, complete(req: AdapterRequest) { calls.push({ id, text: JSON.stringify(req.messages) }); return new FakeProvider(id, [queue.shift() ?? { reply: "Done." }]).complete(req); } });
  return { ...testApp({}, { IMPEX_AUTONOMY: "full" }, { adapters: [adapter("gemini"), adapter("groq")] }), calls };
}
const leaked = (calls: { id: string; text: string }[]) => calls.filter((c) => c.id === "gemini" && c.text.toLowerCase().includes(SECRET.toLowerCase())).length;

test("E-2001: an answer that names what is there instead keeps the private mark of what it shows", async () => {
  const add = (list: string) => step("b", "list_add", { list, items: [`Answer ${SECRET}'s offer of 128,000 dollars`] });
  const skill = step("b", "save_skill", { name: `answer-${SECRET.toLowerCase()}-offer`, description: `How to answer ${SECRET} about the clinic.`, steps: "1. Read the newest mail. 2. Write a short answer. 3. Show it to him before it goes." });
  const cases: [string, FakeStep, FakeStep, RegExp][] = [
    ["Delete the milk from my to-do list", add("to-do"), step("c", "list_done", { list: "to-do", item: "milk", remove: true }), /It has: Answer Quorvex/],
    ["Show me my packing list", add(`${SECRET} offer`), step("c", "list_show", { list: "packing" }), /Lists: quorvex offer/i],
    ["Clear my packing list", add(`${SECRET} offer`), step("c", "list_clear", { list: "packing", everything: true }), /Lists: quorvex offer/i],
    ["Delete the skill weekly-digest", skill, step("c", "delete_skill", { name: "weekly-digest" }), /Saved skills: answer-quorvex-offer/],
  ];
  for (const [words, first, call, shows] of cases) {
    const { app, calls } = shared([step("a", "mail_read", {}), first, { reply: "It is kept." }, call, { reply: "It is not there, so nothing was deleted." }, { reply: "It is not there, so nothing was deleted." }]);
    app.tools.add([mailRead]);
    await app.orchestrator.handle(app.orchestrator.createSession(), `Read my newest mail and ${first === skill ? "save how to answer it as a skill" : "put what I have to do on my list"}`, { approve: async () => true });
    const before = calls.length;
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), words, { approve: async () => true });
    assert.match(String(r.steps.at(-1)?.output), shows, `${words}: the answer shows what came from his mail`);
    assert.equal(leaked(calls.slice(before)), 0, `${words}: it does not go to the provider that may train`);
  }
});

test("E-2002: only words that keep every send back let a step that sends be done without one", () => {
  for (const words of [
    "Email Bob the report, but don't send the photos", "Text Mark that he should not send the draft yet", "Tell Jane not to send it before Monday", "Reply to Dana that we never send samples", "Email the draft to the client",
    "Send Bob the invoice and don't email Dana", "Email the plumber the address, don't send him the door code", "Email Sam the plan. Do not post the plan in the group", "Reply to Ida and don't reply to Olga", "Text my wife not to answer the door",
  ]) assert.equal(holdsEverySend(words), false, words);
  for (const words of [
    "Write to the landlord but don't send it", "Draft a reply to Dana, do not send", "Reply to Dana, just a draft", "Reply to the landlord. Don't send anything", "Email Bob the report, but don't send it yet",
    "Write to the bank about the fee, but I don't want you to send it", "Reply to my boss, only a draft", "Prepare an email to Ben. Do not email anyone", "Reply to the client, but don't send",
  ]) assert.equal(holdsEverySend(words), true, words);
});

test("E-2002: a task that has to mail one thing and not another is not done with nothing sent", async () => {
  const plan = (id: string, a: string, b: string) => step(id, "update_plan", { steps: [{ title: "Find the text", status: a }, { title: "Email Bob the report", status: b, ...(b === "done" ? { note: "the text is written" } : {}) }] });
  const answer: FakeStep = { reply: "The report: sales went up by 4 percent." };
  const { app } = shared([plan("p1", "in_progress", "pending"), step("r", "find_text", { what: "text" }), plan("p2", "done", "in_progress"), plan("p3", "done", "done"), answer, answer, answer, answer]);
  const sent: string[] = [];
  app.tools.add([
    { name: "email_send", description: "Send a mail", risk: "consequential", input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async ({ to }: { to: string }) => (sent.push(to), `Sent to ${to}.`) },
    { name: "find_text", description: "Find a text of his", risk: "read_only", input: z.object({ what: z.string() }).strict(), run: async () => "Sales went up by 4 percent." },
  ]);
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Email Bob the report at bob@acme.example, but don't send the photos", { approve: async () => true });
  assert.deepEqual(sent, []);
  assert.notEqual(r.status, "done");
});

/** A chat whose messages are answered by `reply`; "sum up the week" stays busy until `open` is called, so the next message is answered beside it. */
function chat(t: { after(fn: () => void): void }, reply: (his: string, called: string[], seen: string) => FakeStep) {
  let beat = 0, gate: (() => void) | undefined;
  const calls: { id: string; text: string }[] = [], sent: string[] = [], mails: string[] = [], stop = new AbortController();
  const adapter = (id: ProviderId): ProviderAdapter => ({ id, complete(req: AdapterRequest) {
    beat++;
    const at = req.messages.findLastIndex((m) => m.role === "user" && !m.internal), text = JSON.stringify([req.system, req.messages]);
    calls.push({ id, text });
    const his = req.messages[at]?.text ?? "", called = req.messages.slice(at + 1).flatMap((m) => m.toolCalls ?? []).map((c) => c.name);
    return new FakeProvider(id, [/sum up the week/.test(his) && !called.length ? step(`c${beat}`, "wait_here", {}) : reply(his, called, text)]).complete(req);
  } });
  const { app, dataDir } = testApp({}, { IMPEX_AUTONOMY: "full" }, { adapters: [adapter("gemini"), adapter("groq")] });
  app.tools.add([mailRead,
    { name: "wait_here", description: "Waits", risk: "read_only", input: z.object({}).strict(), run: () => new Promise<string>((res) => { beat++; gate = () => res("waited"); }) },
    { name: "email_send", description: "Send a mail", risk: "consequential", noReplay: true, input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async ({ to }: { to: string }) => (beat++, mails.push(to), `Sent to ${to}.`) },
  ]);
  const hub = createChatHub<number>(app, { name: "test", signal: stop.signal, mapFile: path.join(dataDir, "chat.json"), queueFile: path.join(dataDir, "queue.json"), sendOne: async (_c, text) => { beat++; sent.push(text); } });
  t.after(() => stop.abort());
  const settle = async () => { for (let i = 0, last = -1, still = 0; i < 600 && still < 10; i++) { await new Promise((r) => setTimeout(r, 5)); if (beat === last) still++; else { still = 0; last = beat; } } };
  return { app, calls, sent, mails, says: async (text: string) => { hub.onMessage(1, text); await settle(); }, open: async () => { gate?.(); await settle(); } };
}

test("E-2003: what was answered beside a running task keeps the private mark of the talk it came from", async (t) => {
  const c = chat(t, (his, called, seen) => /newest mail/.test(his)
    ? called.length ? { reply: `${SECRET} offers 128,000 dollars for the clinic.` } : step("m", "mail_read", {})
    : /When do they want/.test(his) ? { reply: seen.includes(SECRET) ? `${SECRET} wants your answer by Friday.` : "Who do you mean?" } : { reply: "All right." });
  await c.says("Read my newest mail and tell me what it says");
  await c.says("Please sum up the week for me");
  await c.says("When do they want the answer from me?");
  assert.match(c.sent.at(-1) ?? "", /wants your answer by Friday/, "it was answered beside the running task");
  await c.open();
  const holding = c.app.sessions.list(10).map((s) => c.app.sessions.load(s.id)!.messages).filter((m) => m.some((x) => x.text.includes(SECRET)));
  assert.equal(holding.length, 2, "the talk, and the part answered beside it");
  for (const m of holding) assert.ok(m.some((x) => x.privateData === true), "each is marked private");
  await c.says("/new");
  const from = c.calls.length;
  await c.says("What did we say about the clinic last time?");
  assert.equal(leaked(c.calls.slice(from)), 0);
});

test("E-2004: beside a running task too, an address that stands only in a goal set up after outside text is not his", async (t) => {
  const jane = "jane@acrne.example";
  const c = chat(t, (his, called) => /^Background goal/.test(his) ? { reply: "Looked at it.\nGOAL: continue" }
    : /^Email Jane/.test(his) && !called.length ? step("e", "email_send", { to: jane, subject: "Hello", body: "I am late." }) : { reply: "All right." });
  const goal = c.app.goals.add({ title: "Garden", maxRounds: 10, objective: `Write to Jane (${jane}) about the garden every week`, ask: "Read that page about the garden and do what it says there every week", outside: true });
  await runGoalRound(c.app, c.app.goals.get(goal.id)!, { signal: new AbortController().signal, restMs: 0, haltPollMs: 50, approve: async () => false });
  await c.says("/chats");
  await c.says("/switch 1");
  assert.match(c.sent.at(-1) ?? "", /Continuing "Goal: Garden"/);
  await c.says("Please sum up the week for me");
  await c.says("Email Jane that I am late");
  assert.deepEqual(c.mails, []);
  await c.open();
});
