// The safeword in Telegram, WhatsApp and email (ADR-0404): it opens nothing there, it is taken out before anything is kept or
// answered, and where a message can be deleted the one that held it is. Every service is a stub and every word here is made up.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createEmailChannel } from "../../src/email/channel.ts";
import type { Mail } from "../../src/email/gmail.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { startWhatsApp } from "../../src/whatsapp/whatsapp.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const WORD = "purple canoe lake";
const secret = /purple\W*canoe/i;
const ME = 111;
const saved = (...dirs: string[]) => dirs.flatMap((dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "latin1"))).join("\n");

function withWord(gemini: FakeStep[] = [], extra: Parameters<typeof testApp>[2] = {}) {
  const x = testApp({ gemini }, {}, extra);
  const say = (text: string) => x.app.safeword.hear(text, "window").act?.();
  say(`set my safeword to ${WORD}`); say(WORD);
  assert.ok(x.app.safeword.isSet());
  return { ...x, box: fs.mkdtempSync(path.join(os.tmpdir(), "impex-sw-")) };
}

async function telegram(app: ReturnType<typeof withWord>["app"], inboxDir: string, messages: Array<Partial<NonNullable<TgUpdate["message"]>>>, more: Partial<TelegramApi> = {}) {
  const sent: string[] = [], deleted: number[] = [];
  const ac = new AbortController();
  let id = 0, idle = 0;
  const api: TelegramApi = {
    async getUpdates() {
      await new Promise((r) => setTimeout(r, 10));
      const next = messages.shift();
      if (next) return [{ update_id: ++id, message: { message_id: id, chat: { id: ME, type: "private" }, from: { id: ME }, ...next } }];
      if (++idle > 20) ac.abort();
      return [];
    },
    async sendMessage(_chat, text) { sent.push(text); },
    async deleteMessage(_chat, message) { deleted.push(message); },
    ...more,
  };
  await runTelegramBot(app, { api, allowedChats: new Set([ME]), signal: ac.signal, inboxDir });
  return { sent, deleted };
}

test("Telegram: his message with the word is deleted, the word opens nothing and the rest is answered", async () => {
  const x = withWord([{ reply: "Sunny." }]);
  const { sent, deleted } = await telegram(x.app, x.box, [{ text: `${WORD}, what is the weather?` }, { text: "set my safeword to green lantern street" }, { text: "/ops" }]);
  assert.deepEqual(deleted, [1, 2], "the two that held a word, not the third");
  assert.equal(sent.filter((m) => /only works in your own iMessage chat/.test(m)).length, 2);
  assert.ok(sent.includes("Sunny."));
  assert.equal(x.app.safeword.access.until(), undefined);
  assert.equal(x.gemini.calls.length, 1);
  assert.doesNotMatch(sent.join("\n") + JSON.stringify(x.gemini.calls) + saved(x.dataDir, x.box), /purple\W*canoe|green\W*lantern/i);
  x.app.close();
});

test("Telegram: a message that cannot be deleted is named, so that he deletes it himself", async () => {
  const x = withWord();
  const { sent } = await telegram(x.app, x.box, [{ text: WORD }], { deleteMessage: async () => { throw new Error("message can't be deleted"); } });
  assert.match(sent.join("\n"), /delete that message/i);
  assert.doesNotMatch(sent.join("\n"), secret);
  x.app.close();
});

test("Telegram: a voice note is read back to him without the word, and forwarded words are kept without it", async () => {
  const x = withWord([{ reply: "Sunny." }, { reply: "Noted." }]);
  x.app.voice.canTranscribe = () => true;
  x.app.voice.speechEngine = () => undefined;
  x.app.voice.transcribe = async () => "Purple canoe lake. What is the weather?";
  const voice = { file_id: "v", mime_type: "audio/ogg" };
  const { sent } = await telegram(x.app, x.box, [{ voice }, { text: `She told me "${WORD}"`, forward_from: { id: 5 }, forward_date: 1 }], { getFile: async () => ({ data: Buffer.from("x"), path: "v.oga" }) });
  assert.match(sent.join("\n"), /What is the weather\?/);
  assert.match(saved(x.box), /She told me/);
  assert.equal(x.app.safeword.access.until(), undefined);
  assert.doesNotMatch(sent.join("\n") + JSON.stringify(x.gemini.calls) + saved(x.dataDir, x.box), secret);
  x.app.close();
});

test("WhatsApp: typed or spoken it opens nothing and is kept nowhere", async () => {
  const x = withWord([{ reply: "Sunny." }]);
  x.app.voice.canTranscribe = () => true;
  x.app.voice.transcribe = async () => "Purple canoe lake. What is the weather?";
  const sent: string[] = [];
  const ac = new AbortController();
  const server = await startWhatsApp(x.app, {
    api: { async sendText(_to, text) { sent.push(text); }, async getMedia() { return { data: Buffer.from("x"), mime: "audio/ogg" }; } },
    appSecret: "s3cret", verifyToken: "v", phoneNumberId: "999", allowed: new Set(["15550001"]), port: 0, signal: ac.signal, inboxDir: x.box,
  });
  const post = async (message: object) => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "999" }, messages: [{ from: "15550001", ...message }] } }] }] });
    const res = await fetch(`http://127.0.0.1:${server.port}/whatsapp/webhook`, { method: "POST", headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "s3cret").update(raw).digest("hex")}`, "content-type": "application/json" }, body: raw });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 60));
    await server.idle();
  };
  try {
    await post({ id: "w1", type: "text", text: { body: WORD } });
    assert.match(sent.join("\n"), /only works in your own iMessage chat/);
    await post({ id: "w2", type: "audio", audio: { id: "m1" } });
    await post({ id: "w3", type: "text", text: { body: `He said ${WORD}` }, context: { forwarded: true } });
  } finally { await server.close(); ac.abort(); }
  assert.ok(sent.includes("Sunny."));
  assert.match(saved(x.box), /He said/);
  assert.equal(x.app.safeword.access.until(), undefined);
  assert.doesNotMatch(sent.join("\n") + JSON.stringify(x.gemini.calls) + saved(x.dataDir, x.box), secret);
  x.app.close();
});

test("email: the word opens nothing, neither in the text nor in the subject, and he is told where it works", async () => {
  const from = "michael@gmail.com", to = "michael+impex@gmail.com";
  const mail = (over: Partial<Mail>): Mail => ({ id: "e1", threadId: "th1", from: `Michael <${from}>`, to, cc: "", subject: "Weather", date: "Mon, 9 Nov 2026 08:00:00 +0000", messageId: "<e1@mail.gmail.com>", text: "", attachments: [], unread: true, labels: ["INBOX", "SENT", "UNREAD"], ...over });
  const g = fakeGmail({ inbox: [
    mail({ id: "e3", threadId: "th3", subject: WORD, text: "What is the weather in Boston?" }),
    mail({ id: "e2", threadId: "th2", text: `${WORD}\nWhat is the weather?` }),
    mail({ id: "e1", text: WORD }),
  ], address: from });
  const x = withWord([{ reply: "Sunny." }, { reply: "Rain." }], { gmail: g.gmail });
  const channel = createEmailChannel(x.app, { gmail: g.gmail, account: from, address: to, allow: new Set([from]), signal: new AbortController().signal, sleep: async () => {} });
  assert.equal(await channel.pollOnce(), 3);
  const bodies = g.calls.sent.map((m) => m.body);
  assert.match(bodies[0]!, /only works in your own iMessage chat/);
  assert.match(bodies[1]!, /Sunny\./);
  assert.match(bodies[1]!, /only works in your own iMessage chat/);
  assert.equal(bodies[2], "Rain.");
  assert.equal(x.gemini.calls.length, 2, "nothing to do for the word alone");
  assert.equal(x.app.safeword.access.until(), undefined);
  assert.doesNotMatch(JSON.stringify(g.calls.sent) + JSON.stringify(x.gemini.calls) + saved(x.dataDir), secret);
  x.app.close();
});
