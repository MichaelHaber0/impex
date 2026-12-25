import { test } from "node:test";
import assert from "node:assert/strict";
import { STEER_PREFIX } from "../../src/brain/steer.ts";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { createTelegramApi, runTelegramBot, splitMessage, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { testApp, testConfig } from "./helpers.ts";
import { createApp } from "../../src/app.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";

const ME = 111;
const STRANGER = 999;

/** Fake Telegram: feeds queued updates, records sent messages, stops when the queue is drained. */
function fakeApi(batches: Array<Array<{ chat: number; text: string; from?: number; type?: string }>>, opts: { failWith?: Error } = {}) {
  const sent: Array<{ chat: number; text: string }> = [];
  let id = 0;
  let idle = 0;
  const ac = new AbortController();
  const api: TelegramApi = {
    async getUpdates() {
      if (opts.failWith) throw opts.failWith;
      // Like a real long poll: give running tasks time before the next batch; stop when idle.
      await new Promise((r) => setTimeout(r, 10));
      const batch = batches.shift();
      if (!batch) {
        if (++idle > 20) ac.abort();
        return [];
      }
      return batch.map((m): TgUpdate => ({ update_id: ++id, message: { message_id: id, chat: { id: m.chat, type: m.type ?? "private" }, from: { id: m.from ?? m.chat }, text: m.text } }));
    },
    async sendMessage(chat, text) {
      sent.push({ chat, text });
    },
  };
  return { api, sent, signal: ac.signal };
}

test("only allowed chats reach IMPEX; strangers are told their chat id", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "Hello Michael" }] });
  const { api, sent, signal } = fakeApi([[{ chat: STRANGER, text: "hi" }, { chat: ME, text: "hi" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.equal(gemini.calls.length, 1);
  assert.match(sent.find((m) => m.chat === STRANGER)?.text ?? "", /private.*999/s);
  assert.equal(sent.find((m) => m.chat === ME)?.text, "Hello Michael");
});

test("a chat keeps one conversation across messages and restarts; /new starts over", async () => {
  const first = testApp({ gemini: [{ reply: "one" }, { reply: "two" }] });
  const a = fakeApi([[{ chat: ME, text: "a" }], [{ chat: ME, text: "b" }]]);
  await runTelegramBot(first.app, { api: a.api, allowedChats: new Set([ME]), signal: a.signal });
  assert.deepEqual(first.gemini.calls[1]?.messages.map((m) => m.text), ["a", "one", "b"]);

  const gemini = new FakeProvider("gemini", [{ reply: "three" }, { reply: "fresh" }]);
  const second = createApp(first.app.config, { adapters: [gemini], stderr: { write: () => true } });
  const b = fakeApi([[{ chat: ME, text: "c" }], [{ chat: ME, text: "/new" }], [{ chat: ME, text: "d" }]]);
  await runTelegramBot(second, { api: b.api, allowedChats: new Set([ME]), signal: b.signal });
  assert.deepEqual(gemini.calls[0]?.messages.map((m) => m.text), ["a", "one", "b", "two", "c"]);
  assert.deepEqual(gemini.calls[1]?.messages.map((m) => m.text), ["d"]);
});

function appWithSendTool(steps: FakeStep[]) {
  let sentNotes = 0;
  const tool = { name: "send_note", description: "Send", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async () => (sentNotes++, "sent") };
  const gemini = new FakeProvider("gemini", steps);
  const app = createApp(testConfig(), { adapters: [gemini], extraTools: [tool], stderr: { write: () => true } });
  return { app, gemini, sentNotes: () => sentNotes };
}

test("consequential actions ask in the chat; 'yes' approves", async () => {
  const { app, sentNotes } = appWithSendTool([
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
    { reply: "Sent." },
  ]);
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "send mom a note" }], [{ chat: ME, text: "Yes" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.equal(sentNotes(), 1);
  assert.match(sent[0]?.text ?? "", /^OK to use "send note"\?.*\nTo: mom\n\nReply yes or no\.$/s);
  assert.equal(sent.at(-1)?.text, "Sent.");
});

test("anything but yes declines", async () => {
  const { app, sentNotes } = appWithSendTool([
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
    { reply: "OK, I won't." },
  ]);
  const { api, signal } = fakeApi([[{ chat: ME, text: "send mom a note" }], [{ chat: ME, text: "no way" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.equal(sentNotes(), 0);
});

test("model failures are reported in the chat, not crashing the bot", async () => {
  const { app } = testApp({ gemini: [{ fail: { status: 401 } }], groq: [{ fail: { status: 401 } }] });
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "hi" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.match(sent[0]?.text ?? "", /^None of my models could answer that\. .*Say "try again"/); // plain words (E-1532)
});

test("long replies are split under Telegram's 4096-character limit", () => {
  const parts = splitMessage("a".repeat(5000) + "\n" + "b".repeat(100));
  assert.ok(parts.every((p) => p.length <= 4096));
  assert.equal(parts.join("").replace(/\n/g, ""), "a".repeat(5000) + "b".repeat(100));
});

test("the HTTP client never puts the bot token in errors", async () => {
  const token = "123456:SECRET-TOKEN-abcdef";
  const fetch = (async () => new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 })) as typeof globalThis.fetch;
  const api = createTelegramApi(token, fetch);
  await assert.rejects(api.sendMessage(ME, "x"), (e: Error) => /Unauthorized/.test(e.message) && !e.message.includes("SECRET"));
});

test("a message sent before the approval question is never taken as the answer", async () => {
  const { app, gemini, sentNotes } = appWithSendTool([
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "bob" } }] },
    { reply: "Not sent." },
  ]);
  // The model thinks until the "ok" is in, however slow the disk is: with a fixed 30 ms a slow file write between two
  // polls let the question out first, and the "ok" then rightly answered it (Windows CI, 2026-12-23).
  let okIsIn = () => {};
  const thinking = new Promise<void>((r) => { okIsIn = r; });
  const complete = gemini.complete.bind(gemini);
  gemini.complete = async (req) => { if (!gemini.calls.length) await thinking; return complete(req); };
  const sent: Array<{ chat: number; text: string }> = [];
  const ac = new AbortController();
  let id = 0;
  let step = 0;
  const msg = (text: string): TgUpdate => ({ update_id: ++id, message: { message_id: id, chat: { id: ME, type: "private" }, from: { id: ME }, text } });
  const api: TelegramApi = {
    async getUpdates() {
      await new Promise((r) => setTimeout(r, 10));
      step++;
      if (step === 1) return [msg("email the report to bob")];
      if (step === 2) return [msg("ok")]; // arrives while IMPEX is still thinking
      okIsIn();
      const asked = sent.some((m) => m.text.includes("Reply yes or no"));
      if (asked && !sent.some((m) => m.text === "__answered")) {
        sent.push({ chat: 0, text: "__answered" });
        return [msg("no")]; // the real answer, after the question
      }
      if (sent.some((m) => m.text.startsWith("Not sent.")) || step > 200) ac.abort();
      return [];
    },
    async sendMessage(chat, text) {
      sent.push({ chat, text });
    },
  };
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal: ac.signal });
  assert.equal(sentNotes(), 0, "the early 'ok' did not approve");
  // Said while the task was running and nothing by itself: the task reads it (E-1525), as a message and not as a yes.
  assert.equal(gemini.calls.length, 2);
  assert.ok(gemini.calls[1]!.messages.some((m) => m.text === `${STEER_PREFIX}ok`), "the early 'ok' was read");
});

test("allowlisted group chats only accept allowlisted senders", async () => {
  const GROUP = -100500;
  const { app, gemini } = testApp({ gemini: [{ reply: "hi Michael" }] });
  const { api, signal } = fakeApi([[{ chat: GROUP, from: 777, type: "group", text: "do things" }, { chat: GROUP, from: ME, type: "group", text: "hi" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([GROUP, ME]), signal });
  assert.equal(gemini.calls.length, 1);
  assert.equal(gemini.calls[0]?.messages.at(-1)?.text, "hi");
});

test("a bad bot token stops the bot instead of retrying forever", async () => {
  const { app } = testApp({});
  const { api, signal } = fakeApi([], { failWith: new Error("Telegram getUpdates failed: Unauthorized") });
  await assert.rejects(runTelegramBot(app, { api, allowedChats: new Set([ME]), signal }), /Unauthorized/);
});

test("a corrupt telegram.json does not stop the bot", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "fine" }] });
  const fs2 = await import("node:fs");
  const path2 = await import("node:path");
  fs2.writeFileSync(path2.join(app.config.dataDir, "telegram.json"), "{not json");
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "hi" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.equal(gemini.calls.length, 1);
  assert.equal(sent.at(-1)?.text, "fine");
});

test("Telegram update offset is saved and reused after a restart", async () => {
  const { app } = testApp({});
  const ac = new AbortController();
  let polledOffset: number | undefined;
  let first = true;
  const api: TelegramApi = {
    async getUpdates(offset) {
      polledOffset = offset;
      if (first) { first = false; return [{ update_id: 41 }]; }
      ac.abort();
      return [];
    },
    async sendMessage() {},
  };
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal: ac.signal });
  const fs2 = await import("node:fs");
  const path2 = await import("node:path");
  const checkpoint = path2.join(app.config.dataDir, "telegram-offset.json");
  assert.deepEqual(JSON.parse(fs2.readFileSync(checkpoint, "utf8")), { offset: 42 });

  const next = new AbortController();
  const resumedApi: TelegramApi = {
    async getUpdates(offset) { polledOffset = offset; next.abort(); return []; },
    async sendMessage() {},
  };
  await runTelegramBot(app, { api: resumedApi, allowedChats: new Set([ME]), signal: next.signal });
  assert.equal(polledOffset, 42);
});

test("due scheduled tasks run between polls; reminders go to the IMPEX app, not Telegram, unless switched on (2026-11-25)", async () => {
  for (const on of [false, true]) {
    if (on) process.env.IMPEX_SCHEDULE_TO_TELEGRAM = "on"; else delete process.env.IMPEX_SCHEDULE_TO_TELEGRAM;
    try {
      const { app } = testApp({ gemini: [{ reply: "Your digest." }] });
      app.schedule.add({ objective: "Morning digest", at: Date.now() - 1000, repeat: "daily" });
      const { api, sent, signal } = fakeApi([]);
      await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal, scheduleEveryMs: 5 });
      assert.equal(sent.some((m) => m.chat === ME && m.text.startsWith("Scheduled: Morning digest") && m.text.includes("Your digest.")), on);
      assert.ok(app.inbox.after(0).some((i) => i.text.includes("Your digest.")), "always in the IMPEX app");
      assert.equal(app.schedule.due().length, 0);
    } finally { delete process.env.IMPEX_SCHEDULE_TO_TELEGRAM; }
  }
});

test("several messages at once: a new request while one runs is answered alongside it, saying which message it answers", async () => {
  const { app } = testApp({ gemini: [{ delayMs: 120, then: { reply: "Long report done." } }, { reply: "It is 3 PM." }] });
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "write me a long report" }], [{ chat: ME, text: "what time is it?" }]]);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  const texts = sent.filter((m) => m.chat === ME).map((m) => m.text);
  const quick = texts.findIndex((t) => t.includes("It is 3 PM."));
  const long = texts.findIndex((t) => t.includes("Long report done."));
  assert.ok(quick >= 0 && long >= 0, JSON.stringify(texts));
  assert.ok(quick < long, "the quick question did not wait for the long task");
  assert.doesNotMatch(texts[quick]!, /↪/); // no quote of his message in front (Michael, 2026-11-26)
});

test("/screen and /browse show IMPEX's browser in Telegram", async () => {
  const acts: unknown[] = [];
  const browser = { endpoint: "http://127.0.0.1:9333", ensure: async () => {}, close: () => {}, act: async (a: unknown) => void acts.push(a), frame: async () => ({ jpeg: Buffer.from("jpg"), url: "https://www.google.com/search?q=weather", title: "weather - Google Search", width: 800, height: 600 }) };
  const { app } = testApp({}, {}, { browser });
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "/browse weather" }], [{ chat: ME, text: "/screen" }]]);
  const files: Array<{ file: string; caption?: string }> = [];
  api.sendFile = async (_c, file, caption) => void files.push({ file, ...(caption ? { caption } : {}) });
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.deepEqual(acts, [{ do: "go", to: "weather" }]);
  assert.equal(files.length, 2);
  assert.match(files[0]!.caption!, /weather - Google Search\nhttps:\/\/www.google.com/);
  assert.ok(!sent.some((m) => /could not show/.test(m.text)));
});

test("a pasted API key is deleted from the chat and never reaches the model or the task log", async () => {
  const { app, gemini, dataDir } = testApp({ gemini: [{ reply: "unused" }] });
  const { api, sent, signal } = fakeApi([[{ chat: ME, text: "sk_IFSRabcdefghijklmnopqrstuv" }]]);
  const deleted: number[] = [];
  api.deleteMessage = async (_c, id) => void deleted.push(id);
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal });
  assert.equal(gemini.calls.length, 0);
  assert.deepEqual(deleted, [1]);
  assert.match(sent[0]!.text, /looks like an API key.*deleted it.*\/key <name> <key>/s);
  const logs = fs.readdirSync(dataDir).filter((f) => f.endsWith(".jsonl")).map((f) => fs.readFileSync(path.join(dataDir, f), "utf8")).join("");
  assert.ok(!logs.includes("sk_IFSRabcdefghijklmnopqrstuv"));
});
