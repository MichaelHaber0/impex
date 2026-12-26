// E-930, E-1480 (ADR-0372): the IMPEX message Michael replied to inline, or reacted to, is context for the model and never his own
// words: it names no recipient, sets no rule, answers no question by itself, and a bare "yes" to a question is a yes.
// Mocked: Photon is a stub fetch, the model is FakeProvider; no phone and no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { saidIn } from "../../src/brain/initiative.ts";
import { createChatHub } from "../../src/chat/hub.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createCourier } from "../../src/notify/courier.ts";
import { createAggregator, type BatchMeta } from "../../src/photon/aggregate.ts";
import { answersQuestion, quotedFrom, quotedNote, quotesMessage, repliesTo, replyContextLine } from "../../src/shared/quoted.ts";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { testApp } from "./helpers.ts";
import { setup } from "./photon-kit.ts";

const noPc = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
const step = (id: string, name: string, input: unknown) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name, input }] });
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
/** A tool that would write to someone: it only records the call. */
const mailer = (to: string[]) => ({
  name: "email_draft", description: "Save a draft", risk: "consequential" as const,
  input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(),
  run: async (i: { to: string }) => (to.push(i.to), `Draft saved to ${i.to}.`),
});
const draftTo = (id: string, to: string) => step(id, "email_draft", { to, subject: "The rent", body: "Hello." });

type Line = ReturnType<typeof setup>;
/** The provider id of the message IMPEX sent that says this (the stub numbers what was sent). */
const idOf = (line: Line, says: RegExp) => {
  const n = line.sent.findIndex((m) => says.test(m.content.text ?? ""));
  assert.ok(n >= 0, `nothing sent says ${says}`);
  return "pho_msg_out" + (n + 1);
};
/** Texts IMPEX, as an inline reply to the message that says `to` when given, and waits for the answer. */
const say = async (line: Line, text: string, to?: RegExp) => {
  line.ingest({ type: "text", text }, to ? { parentMessageId: idOf(line, to) } : {});
  await line.channel.kick();
  await line.channel.idle();
};

test("E-930: an address that stands only in the message he replied to inline is not one he named", async (t) => {
  const line = setup(t, [
    "Mark says the rent goes up. He writes from mark@flats.test.",
    draftTo("a", "mark@flats.test"), "I could not draft it.",
    draftTo("b", "mark@flats.test"), "Drafted.",
  ], noPc, {}, { IMPEX_AUTONOMY: "full" });
  const drafts: string[] = [];
  line.app.tools.add([mailer(drafts)] as never);
  await say(line, "What did the landlord want?");
  await say(line, "Draft a polite answer to him.", /Mark says/);
  assert.deepEqual(drafts, [], "IMPEX's own earlier text names no recipient");
  assert.match(JSON.stringify(line.groq.calls[2]!.messages), /mark@flats\.test appears nowhere in Michael's words/);
  await say(line, "Draft it to mark@flats.test.", /Mark says/);
  assert.deepEqual(drafts, ["mark@flats.test"], "an address he wrote himself still counts");
});

test("E-930: the conversation keeps his words as his, and the quote as IMPEX's own note", async (t) => {
  const line = setup(t, ["Here is the plan: first the logo, then the site.", "Done: darker."], noPc);
  await say(line, "Make me a plan.");
  await say(line, "Make it darker.", /Here is the plan/);
  const seen = line.groq.calls[1]!.messages;
  assert.ok(seen.some((m) => m.role === "user" && !m.internal && m.text === "Make it darker."), "his message is exactly what he wrote");
  const note = seen.find((m) => m.role === "user" && m.internal && /inline reply to IMPEX's earlier message/.test(m.text));
  assert.match(note?.text ?? "", /Here is the plan: first the logo/, "the model is told which message he means");
  assert.match(note?.text ?? "", /not his words/);
  const saved = line.app.sessions.load(line.app.sessions.list(1)[0]!.id)!.messages.filter((m) => m.role === "user" && !m.internal).map((m) => m.text);
  assert.deepEqual(saved, ["Make me a plan.", "Make it darker."]);
});

test("E-1480: 'yes' sent as an inline reply to IMPEX's question is a yes", async (t) => {
  const line = setup(t, [draftTo("a", "bob@example.com"), "Drafted."], noPc);
  const drafts: string[] = [];
  line.app.tools.add([mailer(drafts)] as never);
  line.ingest({ type: "text", text: "Draft a note to bob@example.com about the rent." });
  await line.channel.kick();
  const asked = () => line.sent.some((m) => /yes or no/i.test(m.content.text ?? ""));
  for (let i = 0; i < 250 && !asked(); i++) await tick();
  assert.deepEqual(drafts, [], "he is asked first");
  await say(line, "yes", /yes or no/i);
  assert.deepEqual(drafts, ["bob@example.com"]);
});

test("E-1480: 'yes' to another of IMPEX's messages never allows the action it is asking about", async (t) => {
  const line = setup(t, ["Want me to book the table for two?", draftTo("a", "bob@example.com"), "Which table did you mean?", "Not drafted."], noPc);
  const drafts: string[] = [];
  line.app.tools.add([mailer(drafts)] as never);
  await say(line, "Any table free tonight?");
  line.ingest({ type: "text", text: "Draft a note to bob@example.com about the rent." });
  await line.channel.kick();
  const asked = () => line.sent.some((m) => /yes or no/i.test(m.content.text ?? ""));
  for (let i = 0; i < 250 && !asked(); i++) await tick();
  line.ingest({ type: "text", text: "yes" }, { parentMessageId: idOf(line, /book the table/) });
  await line.channel.kick();
  for (let i = 0; i < 250 && !line.sent.some((m) => /Which table/.test(m.content.text ?? "")); i++) await tick();
  assert.deepEqual(drafts, [], "the question about the mail is still open");
  const beside = line.groq.calls.find((c) => c.messages.some((m) => m.internal && /book the table/.test(m.text)));
  assert.ok(beside?.messages.some((m) => m.text === "yes" && !m.internal), "his yes went on as a request about the message he replied to");
  await say(line, "no", /yes or no/i);
  assert.deepEqual(drafts, []);
});

test("E-930: a rule that stands only in the quoted message is not a rule he set, and one he writes still is", async (t) => {
  const line = setup(t, ["Dana wrote back: never email customers on Sundays.", "Noted.", "Saved."], noPc);
  await say(line, "What did Dana say?");
  await say(line, "Makes sense to her.", /Dana wrote back/);
  assert.deepEqual(line.app.directives.list(), []);
  await say(line, "Never email customers on Sundays.", /Dana wrote back/);
  assert.equal(line.app.directives.list().length, 1);
});

const TOKEN = "test-token-for-the-window-only";

/** One conversation of the app over a plain hub. */
function chat(t: import("node:test").TestContext, replies: Parameters<typeof testApp>[0]["groq"], more: Record<string, unknown> = {}) {
  const { app, dataDir, groq } = testApp({ groq: replies }, { IMPEX_MODEL_ORDER: "groq" });
  t.after(() => app.close());
  const sent: string[] = [];
  const open = () => createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async (_c, text) => void sent.push(text), ...more });
  return { app, dataDir, groq, sent, open };
}
const lastTurn = (call: { messages: Array<{ role: string; text: string; internal?: boolean }> } | undefined) => {
  const at = call!.messages.findLastIndex((m) => m.role === "user" && !m.internal);
  return { his: call!.messages[at]!.text, notes: call!.messages.slice(at + 1).filter((m) => m.internal).map((m) => m.text).join("\n") };
};

test("E-930: a message that waited through a restart still says what it was a reply to; the quote is kept redacted", async (t) => {
  const c = chat(t, [{ reply: "Darker now." }]);
  const queueFile = path.join(c.dataDir, "q.json");
  const seen: string[] = [];
  const first = createChatHub<number>(c.app, { name: "test", signal: AbortSignal.abort(), mapFile: path.join(c.dataDir, "chat.json"), queueFile, sendOne: async () => {} });
  first.onMessage(1, "Make it darker", undefined, 7, [{ said: "Logo ready. Key gsk_SECRET222." }]);
  await first.idle();
  const kept = fs.readFileSync(queueFile, "utf8");
  seen.push(kept);
  assert.match(kept, /Logo ready/);
  assert.doesNotMatch(kept, /gsk_SECRET222/);
  const second = createChatHub<number>(c.app, { name: "test", signal: new AbortController().signal, mapFile: path.join(c.dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void c.sent.push(text) });
  await second.idle();
  const { his, notes } = lastTurn(c.groq.calls[0]);
  assert.equal(his, "Make it darker");
  assert.match(notes, /inline reply to IMPEX's earlier message: "Logo ready/);
});

test("E-930: a request that starts beside a running one, and one that is paused and continued, keep what they point at", async (t) => {
  const c = chat(t, [{ delayMs: 600_000, then: { reply: "late" } }, { reply: "Side done." }, { delayMs: 600_000, then: { reply: "late" } }, { reply: "Went on." }]);
  const hub = c.open();
  hub.onMessage(1, "Build the bakery page");
  await tick(60);
  hub.onMessage(1, "Shorten it", undefined, 2, [{ said: "Draft of the newsletter: spring offers." }]);
  for (let i = 0; i < 200 && !c.sent.includes("Side done."); i++) await tick();
  assert.match(lastTurn(c.groq.calls[1]).notes, /spring offers/);
  hub.onMessage(1, "/stop");
  await hub.idle();
  hub.onMessage(1, "Make it darker", undefined, 3, [{ said: "Here is the logo for the bakery." }]);
  await tick(60);
  hub.onMessage(1, "pause", undefined, 4, [{ said: "Here is the logo for the bakery." }]); // a control word works as an inline reply too
  await tick(60);
  assert.ok(c.sent.some((s) => /^Paused: "Make it darker"/.test(s)), c.sent.join("|"));
  hub.onMessage(1, "continue", undefined, 5, [{ said: "Paused: \"Make it darker\". Say continue and I'll pick it up again." }]);
  await hub.idle();
  const { his, notes } = lastTurn(c.groq.calls[3]);
  assert.match(his, /^Continue the request that was paused/);
  assert.match(notes, /Here is the logo for the bakery/);
});

test("E-1480 (review of PR 207): 'yes' to an earlier question never allows the new one, however alike they begin", async (t) => {
  const mail = (id: string, body: string) => step(id, "email_draft", { to: "bob@example.com", subject: "Our offer", body });
  const long = "Thank you for showing us round. ".repeat(12);
  for (const [old, now, unclear] of [
    ["We can do the garden for 1,900 dollars.", "We can do the garden for 2,900 dollars.", false],
    [`${long}1,900 dollars.`, `${long}2,900 dollars.`, true], // the phone's note of what was sent ends after 300 letters: nothing tells these two apart
  ] as const) {
    const c = chat(t, [mail("a", old), { reply: "Not drafted." }, mail("b", now), ...(unclear ? [] : [{ reply: "Which offer?" }]), { reply: "Drafted." }]);
    const drafts: string[] = [];
    c.app.tools.add([{ ...mailer([]), run: async (i: { body: string }) => (drafts.push(i.body), "Draft saved.") }] as never);
    const hub = c.open();
    const questions = () => c.sent.filter((m) => /Reply yes or no\.$/.test(m)).map((m) => ({ said: m.replace(/\s+/g, " ").slice(0, 300) }));
    const until = async (done: () => boolean) => { for (let i = 0; i < 250 && !done(); i++) await tick(); assert.ok(done(), c.sent.join(" | ")); };
    hub.onMessage(1, "Draft our offer for the garden to bob@example.com");
    await until(() => questions().length === 1);
    hub.onMessage(1, "no");
    await hub.idle();
    hub.onMessage(1, "Draft bob@example.com the offer again with the right price");
    await until(() => questions().length === 2);
    hub.onMessage(1, "yes", undefined, 4, [questions()[0]!]);
    await until(() => c.sent.some((m) => (unclear ? /^Two of my questions start with the same words/ : /Which offer/).test(m)));
    assert.deepEqual(drafts, [], "the yes was for the other question");
    hub.onMessage(1, "yes", undefined, 5, unclear ? undefined : [questions()[1]!]);
    await hub.idle();
    assert.deepEqual(drafts, [now]);
  }
});

test("E-1480 (second look): after a restart 'yes' to a question asked before it allows nothing, and to the new one it is a yes", async (t) => {
  const mail = (id: string, price: string) => step(id, "email_draft", { to: "bob@example.com", subject: "Our offer", body: `We can do the garden for ${price} dollars.` });
  const c = chat(t, [mail("a", "1,900"), { reply: "Not drafted." }, mail("b", "2,900"), { reply: "Which offer do you mean?" }, { reply: "Drafted." }]);
  const drafts: string[] = [];
  c.app.tools.add([{ ...mailer([]), run: async (i: { body: string }) => (drafts.push(i.body), "Draft saved.") }] as never);
  const asked: Array<{ said: string; at: number }> = [];
  const open = () => createChatHub<number>(c.app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(c.dataDir, "chat.json"),
    sendOne: async (_c, text) => { c.sent.push(text); if (/Reply yes or no\.$/.test(text)) asked.push({ said: text.replace(/\s+/g, " ").slice(0, 300), at: Date.now() }); },
  });
  const until = async (done: () => boolean) => { for (let i = 0; i < 250 && !done(); i++) await tick(); assert.ok(done(), c.sent.join(" | ")); };
  const before = open();
  before.onMessage(1, "Draft our offer for the garden to bob@example.com");
  await until(() => asked.length === 1);
  before.onMessage(1, "no");
  await before.idle();
  await tick(5); // the clock moves on
  const after = open(); // it remembers nothing of the first question
  after.onMessage(1, "Draft bob@example.com the offer again with the right price");
  await until(() => asked.length === 2);
  after.onMessage(1, "yes", undefined, 4, [asked[0]!]);
  await until(() => c.sent.includes("Which offer do you mean?"));
  assert.deepEqual(drafts, [], "the yes was for the first offer");
  after.onMessage(1, "yes", undefined, 5, [asked[1]!]);
  await after.idle();
  assert.deepEqual(drafts, ["We can do the garden for 2,900 dollars."]);
});

test("E-930: a bare 'yes' answers the message he replied to, not the last task", async (t) => {
  const c = chat(t, [
    { reply: "The report is ready. Shall I send it to the accountant?" },
    { reply: "It is 21 degrees. Shall I check tomorrow too?" },
    { reply: "On it." }, { reply: "Tomorrow: 19." },
  ]);
  const hub = c.open();
  for (const text of ["Make the tax report", "How warm is it in Tel Aviv?"]) { hub.onMessage(1, text); await hub.idle(); }
  hub.onMessage(1, "yes", undefined, 3, [{ said: "The report is ready. Shall I send it to the accountant?" }]);
  await hub.idle();
  assert.doesNotMatch(c.groq.calls[2]!.system, /Continuing: /, "not carried on as the weather question");
  assert.match(lastTurn(c.groq.calls[2]).notes, /Shall I send it to the accountant/);
  // Replying to the last answer is the ordinary "yes".
  hub.onMessage(1, "How warm is it in Haifa?");
  await hub.idle();
  hub.onMessage(1, "continue", undefined, 5, [{ said: c.sent.at(-1)! }]);
  await hub.idle();
  assert.match(c.groq.calls.at(-1)!.system, /Continuing: How warm is it in Haifa\?/);
});

test("E-930: whose idea a reminder is follows the message he answered, never words that only stand in a quote", () => {
  const history = [
    { role: "user", text: "What is on today?" }, { role: "assistant", text: "The dentist at 4. Want me to remind you at 3?" },
    { role: "user", text: "Thanks" }, { role: "assistant", text: "Anytime. Want a joke?" },
  ];
  assert.ok(!saidIn("yes", history).some((s) => /remind/.test(s)), "a plain yes answers the last offer");
  assert.ok(saidIn("yes", history, "The dentist at 4. Want me to remind you at 3?").some((s) => /remind you at 3/.test(s)));
  assert.deepEqual(saidIn("Move it to Friday", history, "The dentist at 4. Want me to remind you at 3?"), ["Move it to Friday", "What is on today?"]);
  assert.deepEqual(saidIn("Shorter please", history, "Your weekly schedule and reminders report is ready."), ["Shorter please"], "the quote itself is not his words");
});

test("E-930: a short reply sent inline is tied to the mission of the notification it replies to, not to the newest one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-quoted-"));
  const courier = createCourier({ file: path.join(dir, "h.json"), prefsFile: path.join(dir, "p.json") });
  courier.admit({ title: "Goal stopped: Bakery site", text: "The bakery site needs a map key before it can go on.", missionId: "g_bakery", category: "problem" });
  courier.admit({ title: "Goal stopped: Tax papers", text: "The tax papers are missing the October invoice.", missionId: "g_tax", category: "problem" });
  assert.equal(courier.followUp("fix it", ["Good morning! Here is your day."]), undefined, "a message that is no notification of a mission");
  assert.match(courier.followUp("fix it", ["Goal stopped: Bakery site The bakery site needs a map key before it can go on."]) ?? "", /mission g_bakery/);
  assert.match(courier.followUp("fix it") ?? "", /mission g_tax/, "without a quote the newest one, as before");
});

test("E-930: each bubble keeps its own quote when texts are held together, and one that goes through at once never takes another's", () => {
  const out: Array<{ text: string; meta: BatchMeta | undefined }> = [];
  const a = createAggregator({ deliver: (_c, text, _f, meta) => void out.push({ text, meta }), setTimer: () => 1, clearTimer: () => {} });
  const logo = { said: "The logo.", at: 5 }, question = { said: "May I send it? yes or no", at: 9 };
  a.push("c", "Make it darker", undefined, "idle", { messageId: "m1", quoted: { ...logo } });
  a.push("c", "and bigger", undefined, "idle", { messageId: "m2", quoted: { ...logo } });
  a.push("c", "yes", undefined, "asking", { messageId: "m3", quoted: question });
  assert.deepEqual(out.map((o) => [o.text, o.meta?.quoted]), [["Make it darker\nand bigger", [logo]], ["yes", [question]]]);
});

test("E-930: the window keeps a reaction beside his message too", async (t) => {
  const { app, groq } = testApp({ groq: [{ reply: "Mark writes from mark@flats.test." }, { reply: "Glad you like it." }] }, { IMPEX_MODEL_ORDER: "groq" });
  const server = await startHttpServer(app, { port: 0, token: TOKEN });
  t.after(async () => { await server.close(); app.close(); });
  const post = async (route: string, body: unknown) => (await fetch(`http://127.0.0.1:${server.port}${route}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<{ session: string }>;
  const { session } = await post("/v1/messages", { text: "Who wrote?" });
  await post("/v1/react", { session, emoji: "👍", snippet: "Mark writes from mark@flats.test." });
  await post("/v1/messages", { text: "next", session });
  const { his, notes } = lastTurn(groq.calls[1]);
  assert.equal(his, "next");
  assert.match(notes, /\[Michael reacted 👍 to: "Mark writes from mark@flats\.test\."\]/);
  assert.deepEqual(app.sessions.load(session)!.messages.filter((m) => m.role === "user" && !m.internal).map((m) => m.text), ["Who wrote?", "next"]);
});

test("E-930: reading what a quote was cut from", () => {
  assert.ok(quotedFrom("Found 3 stores with emails.", "**Found 3 stores**\n- with emails."), "rendered for the phone");
  assert.ok(quotesMessage("The bakery site needs a map key", "Goal stopped\nThe bakery site needs a map key before it can go on."));
  assert.ok(!quotesMessage("Done.", "The work is done and saved."), "a word somewhere inside is not the message");
  assert.ok(quotesMessage("Done.", "Done!"));
  assert.ok(!quotedFrom("...", "Anything"));
  const open = "Send it to Bob?\nReply yes or no.", answers = (...quotes: Parameters<typeof answersQuestion>[0]) => answersQuestion(quotes, open, 9);
  assert.equal(answers({ said: "Send it to Bob? Reply", at: 9 }), "yes", "cut short, but sent as this question was asked");
  assert.equal(answers({ said: "Send it to Bob? Reply yes or no.", at: 5 }), "yes", "asked twice in the same words: the same thing is allowed");
  assert.deepEqual([answers({ said: "Send it to Bob? Reply", at: 5 }), answers({ said: "Send it to Bob?" })], ["unclear", "unclear"], "an earlier message, or nobody knows when: it may have gone on differently");
  assert.deepEqual([answers({ said: "Something else", at: 12 }), answers({ said: "Send it to Bob? Reply yes or no. Or Dana?", at: 5 }), answers({ said: open, reaction: "👍", at: 9 }), answers()], ["no", "no", "no", "no"]);
  assert.equal(quotedNote([]), undefined);
  assert.match(quotedNote([{ reaction: "❤️" }]) ?? "", /reacted ❤️ to: one of the messages in this chat/);
  assert.ok((quotedNote([{ said: "x".repeat(9000) }]) ?? "").length < 2300);
  // "No" as an inline reply to the last answer is about it, like a "no" without one; to an older message it is about that one.
  const song = 'That\'s "Daisy Bell" by The Bicycles. It goes on: ...';
  assert.equal(repliesTo(song, undefined), true);
  assert.equal(repliesTo(song, [replyContextLine(song)]), true);
  assert.equal(repliesTo(song, [replyContextLine(song), replyContextLine('Dana wrote: "see you at 5"')]), false);
});

test("E-1480: on Telegram too, 'yes' as a reply to an older message leaves the open question open, and to the question itself is a yes", async (t) => {
  const { app, groq } = testApp({ groq: [{ reply: "Want me to book the table for two?" }, draftTo("a", "bob@example.com"), { reply: "Which table did you mean?" }, { reply: "Drafted." }] }, { IMPEX_MODEL_ORDER: "groq" });
  t.after(() => app.close());
  const drafts: string[] = [];
  app.tools.add([mailer(drafts)] as never);
  const ME = 111, sent: Array<{ id: number; text: string }> = [], stop = new AbortController();
  const incoming: TgUpdate[] = [];
  let id = 0;
  const tg: TelegramApi = {
    async getUpdates() { await tick(5); return incoming.splice(0); },
    async sendMessage(_chat, text) { sent.push({ id: 500 + ++id, text }); return 500 + id; },
  };
  const write = (text: string, to?: RegExp) => {
    const m = to && sent.findLast((x) => to.test(x.text))!;
    incoming.push({ update_id: ++id, message: { message_id: id, chat: { id: ME, type: "private" }, from: { id: ME }, text, ...(m ? { reply_to_message: { message_id: m.id, from: { id: 9, is_bot: true }, text: m.text } } : {}) } });
  };
  const until = async (re: RegExp) => { for (let i = 0; i < 250 && !sent.some((x) => re.test(x.text)); i++) await tick(); assert.ok(sent.some((x) => re.test(x.text)), sent.map((x) => x.text).join(" | ")); };
  const bot = runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: stop.signal });
  t.after(async () => { stop.abort(); await bot; });
  write("Any table free tonight?");
  await until(/book the table/);
  write("Draft a note to bob@example.com about the rent.");
  await until(/yes or no/i);
  write("yes", /book the table/);
  await until(/Which table/);
  assert.deepEqual(drafts, [], "the question about the mail is still open");
  assert.ok(groq.calls.some((c) => c.messages.some((m) => m.internal && /inline reply to IMPEX's earlier message: "Want me to book/.test(m.text))));
  write("yes", /yes or no/i);
  await until(/Drafted/);
  assert.equal(drafts.length, 1);
});
