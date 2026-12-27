// What counts as his answer when a task asks him something in the chat it runs in (E-1410). A cut-off review found that every
// message was one: "/help", "pause" and IMPEX's own internal text came back as "Michael answered: ...", "can't" as "Michael did
// it", a photo as nothing at all, and a "yes" written before an approval was shown approved it.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createChatHub, type Attachments } from "../../src/chat/hub.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ApprovalRequest } from "../../src/orchestrator.ts";
import { replyContextLine } from "../../src/shared/quoted.ts";
import { createPrompts, promptTool } from "../../src/notify/prompts.ts";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import type { ToolContext } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const REQUEST = "Make a plan for my shop's opening day.", COLOUR = "Which colour is the shop's sign?", SIGN_IN = "Please sign in to the shop's account in my browser.";
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string, ms = 4_000): Promise<void> {
  for (const end = Date.now() + ms; !ok(); await wait(5)) if (Date.now() > end) assert.fail(`${what} did not happen within ${ms} ms`);
}
/** A task that has asked its question in the chat and waits for him. */
async function asked(kind: "text" | "done" = "text", o: { fails?: (text: string) => boolean; question?: string } = {}) {
  const question = o.question ?? (kind === "text" ? COLOUR : SIGN_IN);
  const t = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "q1", name: "ask_michael", input: { question, kind } }] } as FakeStep, { reply: "Here is the plan." }, { reply: "second" }, { reply: "third" }], groq: [] });
  const sent: string[] = [], stop = new AbortController();
  let restarts = 0;
  (t.app as { restart: unknown }).restart = () => { restarts++; return true; };
  const hub = createChatHub<number>(t.app, { name: "test", signal: stop.signal, mapFile: path.join(t.dataDir, "chat.json"), sendOne: async (_c, text) => { if (o.fails?.(text)) throw new Error("502 Bad Gateway"); sent.push(text); } });
  hub.onMessage(1, REQUEST);
  if (!o.fails) await until(() => hub.asking(1), "the question");
  /** What the task was told by its question, once it was told anything. */
  const told = () => t.app.sessions.list(5).flatMap((s) => t.app.sessions.load(s.id)!.messages.filter((m) => m.role === "tool")).at(-1);
  /** The task is over; a question that waits for nobody fails its test instead of holding it for 15 minutes. */
  const over = async (ms = 4_000) => { if (await Promise.race([hub.idle().then(() => false), wait(ms).then(() => true)])) { stop.abort(); assert.fail(`the task was still waiting; last sent: ${sent.at(-1)}`); } };
  return { t, hub, sent, told, over, say: (text: string, files?: Attachments) => hub.onMessage(1, text, files), restarts: () => restarts, end: () => { stop.abort(); t.app.close(); } };
}
/** What the task is told when he writes this. */
async function answer(kind: "text" | "done", text: string, files?: Attachments): Promise<string> {
  const x = await asked(kind);
  x.say(text, files);
  await x.over();
  const got = x.told()?.text ?? "";
  x.end();
  return got;
}

test("a command is no answer: what only shows something is shown at once, and the question goes on waiting", async () => {
  const x = await asked();
  for (const [word, shows] of [["/help", /\/stop/], ["/today", /Enjoy it|Today/], ["/list", /list|empty|nothing/i], ["/chats", /conversations|No conversations/], ["/automations", /automations/i], ["/deleted", /No deleted conversations/], ["/history", /nothing|today/i], ["/restore 3", /No deleted conversations/]] as const) {
    const before = x.sent.length;
    x.say(word);
    await until(() => x.sent.length > before, `the answer to ${word}`);
    assert.match(x.sent.at(-1)!, shows, word);
    assert.equal(x.hub.asking(1), true, `${word}: the question still waits`);
  }
  x.say("status");
  await until(() => /Working on/.test(x.sent.at(-1)!), "the status");
  assert.ok(x.sent.at(-1)!.includes(COLOUR), `the status says what it waits for: ${x.sent.at(-1)}`);
  x.say("dark green");
  await x.over();
  assert.match(x.told()!.text, /^Michael answered: dark green$/m);
  x.end();
});

test("pause holds the task, and a command that ends the talk ends the question: neither is told to the task as his words", async () => {
  for (const word of ["pause", "/pause"]) {
    const x = await asked();
    x.say(word);
    await x.over();
    assert.match(x.sent.join("\n"), /^Paused: "Make a plan/m, word);
    assert.equal(x.t.gemini.calls.length, 1, `${word}: the task does not go on`);
    x.end();
  }
  for (const [word, done] of [["/new", /Started a new conversation/], ["/reset", /Restarting IMPEX/], ["/switch 9", /No conversation with that number/]] as const) {
    const x = await asked();
    x.say(word);
    await x.over();
    assert.doesNotMatch(x.told()!.text, /Michael answered/, word);
    assert.ok(x.sent.some((said) => done.test(said)), `${word}: ${x.sent.join(" | ")}`); // a restart is said at once, before the task it cuts short is done (E-1492)
    assert.equal(x.restarts(), word === "/reset" ? 1 : 0);
    x.end();
  }
});

test("asked for a moment, the question waits longer; a page address with a slash is an answer", async () => {
  for (const word of ["wait a minute", "hold on", "give me 5 minutes", "one sec", "let me check", "רגע"]) {
    const x = await asked();
    const before = x.sent.length;
    x.say(word);
    await until(() => x.sent.length > before, `a word back to ${word}`);
    assert.match(x.sent.at(-1)!, /Take your time/, word);
    assert.equal(x.hub.asking(1), true, word);
    x.say("blue");
    await x.over();
    assert.match(x.told()!.text, /^Michael answered: blue/, word);
    x.end();
  }
  assert.match(await answer("text", "/contact"), /^Michael answered: \/contact/);
  assert.match(await answer("text", "wait for the paint to dry, then dark green"), /^Michael answered: wait for the paint/);
});

test("a file is an answer: the task gets its place, and a picture to look at", async () => {
  assert.match(await answer("text", "", { files: ["/tmp/inbox/logo.pdf"] }), /^Michael answered: \(Michael sent a file, saved at: \/tmp\/inbox\/logo\.pdf\)/);
  assert.match(await answer("text", "here it is", { files: ["/tmp/inbox/logo.pdf"] }), /^Michael answered: here it is\s+\(Michael sent a file, saved at: \/tmp\/inbox\/logo\.pdf\)/);
  const x = await asked();
  x.say("like this one", { files: ["/tmp/inbox/sign.png"], images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] });
  await x.over();
  assert.match(x.told()!.text, /like this one/);
  assert.equal(x.t.gemini.calls.at(-1)!.messages.find((m) => m.role === "tool")!.images?.length, 1, "the model sees the picture");
  x.end();
  // A screenshot is no "done".
  assert.doesNotMatch(await answer("done", "", { files: ["/tmp/inbox/error.png"] }), /Michael did it/);
});

test("\"done\" is said, never guessed: whatever else he writes is passed on as what it is", async () => {
  for (const word of ["can’t", "don’t have it here", "I can't right now", "nope", "nah", "no", "לא", "nein"]) assert.match(await answer("done", word), /^Michael did not do it: /, word);
  for (const word of ["what do you mean?", "it says wrong password", "done? it says wrong password", "yes but which account?", "I tried, it does not work", "which site"]) {
    const got = await answer("done", word);
    assert.match(got, /^Michael wrote: /, word);
    assert.ok(got.includes(word), word);
    assert.match(got, /not say that he did it/, word);
  }
  for (const word of ["done", "Done!", "ok done", "yes", "yep, signed in", "I'm signed in now", "signed in", "I did it", "all set", "finished", "👍", "כן", "עשיתי", "Done, signed in with the shop account"]) assert.match(await answer("done", word), /^Michael did it/, word);
  // E-2138: "in" ends the sentence, or it is where he is; a part is not the whole.
  for (const word of ["I'm in", "in now", "I'm in, thanks"]) assert.match(await answer("done", word), /^Michael did it/, word);
  for (const word of ["I'm in a meeting", "I am in the car", "in a call", "done with the first half", "partly done", "done with half of it"]) assert.match(await answer("done", word), /^Michael wrote: /, word);
});

test("the words a channel puts around his message are not his answer", async () => {
  assert.match(await answer("done", `${replyContextLine(SIGN_IN)}\nno`), /^Michael did not do it: no/);
  assert.match(await answer("done", `${replyContextLine(SIGN_IN)}\ndone`), /^Michael did it/);
  assert.match(await answer("done", "I sent this voice note. Its transcription is: No, I can't do that."), /^Michael did not do it: No, I can't do that\. Go on without it/);
  assert.match(await answer("text", `${replyContextLine(COLOUR)}\ndark green`), /^Michael answered: dark green$/m);
  // An inline reply to something else keeps the line that says to what.
  assert.match(await answer("text", `${replyContextLine("Here are three fonts.")}\nthe second one`), /Here are three fonts.*\nthe second one/);
});

test("a yes he wrote before the next question was shown approves nothing: he is asked again", async () => {
  const req = { tool: "send_email", input: { to: "someone@example.com" }, reason: "sends an email", risk: "consequential" } as ApprovalRequest;
  const x = await asked("text", { question: "Shall I make the sign blue?" });
  let got: boolean | undefined;
  const approval = x.hub.askApproval(1, req).then((v) => { got = v; });
  x.say("yes");
  await until(() => x.sent.some((s) => /send email/.test(s)), "the approval question");
  x.say("ok");
  await until(() => /yes or no/i.test(x.sent.at(-1)!) && !/send email/.test(x.sent.at(-1)!), "being asked again");
  assert.equal(got, undefined, "still open");
  x.say("no");
  await approval;
  assert.equal(got, false);
  x.end();
});

test("a question that could not be sent waits for nobody", async () => {
  const x = await asked("text", { fails: (text) => text.includes("colour") });
  await x.over();
  assert.match(x.told()!.text, /^Nobody can answer now/);
  assert.equal(x.sent.at(-1), "Here is the plan.");
  x.end();
});

test("a window's \"not now\" is no answer, and the same task does not ask again", async () => {
  const prompts = createPrompts({ reach: async () => true });
  const tool = promptTool(prompts);
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, canAsk: true } satisfies ToolContext;
  const r = tool.run({ question: COLOUR, kind: "text" }, ctx) as Promise<string>;
  prompts.answer(prompts.open()[0]!.id, "(Michael chose not to answer now)");
  assert.match(await r, /^Michael chose not to answer/);
});

test("Telegram: IMPEX's own note that a voice talk is over never answers a question, and is written once the question is settled", async () => {
  const ME = 111, realNow = Date.now, realInterval = globalThis.setInterval;
  let ahead = 0;
  const { app } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "q1", name: "ask_michael", input: { question: COLOUR, kind: "text" } }] } as FakeStep, { reply: "Here is the plan." }, { reply: "The summary." }], groq: [] });
  (app.voice as { canTranscribe: unknown }).canTranscribe = () => true;
  (app.voice as { transcribe: unknown }).transcribe = async () => REQUEST;
  const sent: string[] = [], ac = new AbortController(), inbox: TgUpdate[] = [{ update_id: 1, message: { message_id: 1, chat: { id: ME, type: "private" }, from: { id: ME }, voice: { file_id: "v", mime_type: "audio/ogg" } } } as TgUpdate];
  const api = {
    async getUpdates() { await wait(10); return inbox.splice(0); },
    async sendMessage(_c: number, text: string) { sent.push(text); },
    async getFile() { return { data: Buffer.from("x"), path: "voice.oga" }; },
  } as unknown as TelegramApi;
  const told = () => app.sessions.list(5).flatMap((s) => app.sessions.load(s.id)!.messages.filter((m) => m.role === "tool").map((m) => m.text));
  try {
    Date.now = () => realNow() + ahead; // three minutes pass at once, and the bot looks every 20 ms instead of every 30 s
    globalThis.setInterval = ((f: () => void, ms?: number, ...a: unknown[]) => realInterval(f, ms === 30_000 ? 20 : ms, ...(a as []))) as typeof setInterval;
    const bot = runTelegramBot(app, { api, allowedChats: new Set([ME]), signal: ac.signal });
    await until(() => sent.includes(COLOUR), "the question");
    ahead = 185_000;
    await wait(150);
    assert.deepEqual(told(), [], "nobody answered");
    inbox.push({ update_id: 2, message: { message_id: 2, chat: { id: ME, type: "private" }, from: { id: ME }, text: "dark green" } } as TgUpdate);
    await until(() => sent.includes("The summary."), "the summary after the task");
    assert.match(told()[0]!, /^Michael answered: dark green/);
    ac.abort();
    await Promise.race([bot, wait(500)]);
  } finally {
    Date.now = realNow;
    globalThis.setInterval = realInterval;
    ac.abort();
  }
});
