import { test } from "node:test";
import assert from "node:assert/strict";
import { startAgent } from "../../src/cli/agent-runner.ts";
import { createEmailChannel } from "../../src/email/channel.ts";
import type { TelegramApi } from "../../src/telegram/bot.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const ME = "michael@gmail.com";

function idleTelegram(): { api: TelegramApi; sent: Array<{ chat: number; text: string }> } {
  const sent: Array<{ chat: number; text: string }> = [];
  return {
    sent,
    api: {
      getUpdates: (_o, _t, signal) => new Promise((resolve) => {
        const t = setTimeout(() => resolve([]), 5);
        signal.addEventListener("abort", () => (clearTimeout(t), resolve([])), { once: true });
      }),
      sendMessage: async (chat, text) => void sent.push({ chat, text }),
    },
  };
}

function emailParts(app: ReturnType<typeof testApp>["app"], g: ReturnType<typeof fakeGmail>, signal: AbortSignal) {
  return createEmailChannel(app, { gmail: g.gmail, account: ME, address: "michael+impex@gmail.com", allow: new Set([ME]), signal, sleep: () => new Promise((r) => setTimeout(r, 2)) });
}

test("nothing configured -> a clear error naming the setups", async () => {
  const { app } = testApp({});
  await assert.rejects(startAgent(app, { signal: new AbortController().signal }), /Nothing to run.*TELEGRAM_BOT_TOKEN.*npm run gmail:auth.*IMPEX_API_TOKEN/s);
});

test("email only: runs the email channel and the scheduler, which delivers results by email", async () => {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({ anthropic: [{ reply: "Sunny." }] }, {}, { gmail: g.gmail });
  app.schedule.add({ objective: "Weather in Tel Aviv?", at: Date.now() - 1000, repeat: "none" });
  const ac = new AbortController();
  const { running, done } = await startAgent(app, { email: { channel: emailParts(app, g, ac.signal) }, signal: ac.signal, scheduleEveryMs: 5 });
  assert.deepEqual(running, ["email", "scheduled tasks (results by email)", "background goals"]);
  for (let i = 0; i < 200 && g.calls.sent.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  ac.abort();
  await done;
  assert.equal(g.calls.sent[0]?.to, ME);
  assert.equal(g.calls.sent[0]?.subject, "IMPEX: Weather in Tel Aviv?");
  assert.match(g.calls.sent[0]?.body ?? "", /Sunny\./);
});

test("Telegram and email: the Telegram bot runs the schedule; the HTTP API starts when a token is set", async () => {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({}, {}, { gmail: g.gmail });
  const tg = idleTelegram();
  const ac = new AbortController();
  const { running, done } = await startAgent(app, {
    telegram: { api: tg.api, allowedChats: new Set([111]) },
    email: { channel: emailParts(app, g, ac.signal) },
    http: { token: "t".repeat(32), port: 0 },
    signal: ac.signal,
  });
  assert.deepEqual(running.slice(0, 2), ["Telegram (and scheduled tasks)", "email"]);
  assert.match(running[2] ?? "", /^HTTP API on http:\/\/127\.0\.0\.1:\d+$/);
  const port = Number(running[2]!.split(":").at(-1));
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  ac.abort();
  await done;
});

test("one interface failing is reported and does not stop the others", async () => {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({}, {}, { gmail: g.gmail });
  const failing: TelegramApi = { getUpdates: async () => { throw new Error("Telegram getUpdates failed: Unauthorized"); }, sendMessage: async () => {} };
  const ac = new AbortController();
  const errors: string[] = [];
  const { done } = await startAgent(app, {
    telegram: { api: failing, allowedChats: new Set([111]) },
    email: { channel: emailParts(app, g, ac.signal) },
    signal: ac.signal,
    onError: (name, e) => void errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`),
  });
  for (let i = 0; i < 100 && errors.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.match(errors[0] ?? "", /^Telegram: .*Unauthorized/);
  assert.ok(g.calls.search.length > 0, "email keeps polling");
  ac.abort();
  await done;
});

test("WhatsApp: the webhook server starts with the agent and stops when it stops", async () => {
  const { app } = testApp({});
  const ac = new AbortController();
  const { running, done } = await startAgent(app, {
    whatsapp: { api: { sendText: async () => {} }, appSecret: "s", verifyToken: "v", phoneNumberId: "1", allowed: new Set(["972501234567"]), port: 0 },
    signal: ac.signal,
  });
  assert.match(running[0] ?? "", /^WhatsApp \(webhook http:\/\/127\.0\.0\.1:\d+\/whatsapp\/webhook\)$/);
  const url = running[0]!.match(/(http:\S+)\)/)![1]!;
  assert.equal((await fetch(`${url}?hub.mode=subscribe&hub.verify_token=v&hub.challenge=ok`)).status, 200);
  ac.abort();
  await done;
  await assert.rejects(fetch(url));
});

test("if one interface cannot start, nothing is left running", async () => {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({}, {}, { gmail: g.gmail });
  const tg = idleTelegram();
  let polled = 0;
  const api: TelegramApi = { ...tg.api, getUpdates: (o, t, s) => (polled++, tg.api.getUpdates(o, t, s)) };
  const ac = new AbortController();
  await assert.rejects(startAgent(app, {
    telegram: { api, allowedChats: new Set([111]) },
    email: { channel: emailParts(app, g, ac.signal) },
    whatsapp: { api: { sendText: async () => {} }, appSecret: "s", verifyToken: "v", phoneNumberId: "1", allowed: new Set(["972501234567"]), port: 47911 },
    http: { token: "too-short", port: 0 },
    signal: ac.signal,
  }), /at least 24 characters/);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(polled, 0, "Telegram never started polling");
  assert.equal(g.calls.search.length, 0, "email never started polling");
  await assert.rejects(fetch("http://127.0.0.1:47911/whatsapp/webhook"), "the WhatsApp server was closed again");
  ac.abort();
});

test("WhatsApp only: scheduled tasks run and the result goes to the first allowed number", async () => {
  const { app } = testApp({ anthropic: [{ reply: "Sunny." }] });
  app.schedule.add({ objective: "Weather?", at: Date.now() - 1000, repeat: "none" });
  const sent: Array<{ to: string; text: string }> = [];
  const ac = new AbortController();
  const { running, done } = await startAgent(app, {
    whatsapp: { api: { sendText: async (to, text) => void sent.push({ to, text }) }, appSecret: "s", verifyToken: "v", phoneNumberId: "1", allowed: new Set(["972501234567", "15550001111"]), port: 0 },
    signal: ac.signal, scheduleEveryMs: 5,
  });
  assert.equal(running[1], "scheduled tasks (results on WhatsApp)");
  for (let i = 0; i < 200 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  ac.abort();
  await done;
  assert.equal(sent[0]?.to, "972501234567");
  assert.match(sent[0]?.text ?? "", /Scheduled: Weather\?[\s\S]*Sunny\./);
});

test("the chat window alone: scheduled tasks run and their results wait in the inbox (ADR-0020)", async () => {
  const { app } = testApp({ anthropic: [{ reply: "Sunny." }] });
  app.schedule.add({ objective: "Weather in Tel Aviv?", at: Date.now() - 1000, repeat: "none" });
  const ac = new AbortController();
  try {
    const { running, done } = await startAgent(app, { http: { token: "t".repeat(32), port: 0 }, signal: ac.signal, scheduleEveryMs: 5 });
    assert.equal(running.length, 3);
    assert.match(running[1] ?? "", /^scheduled tasks \(results in the IMPEX window\)$/);
    assert.equal(running[2], "background goals");
    for (let i = 0; i < 200 && app.inbox.latestId() === 0; i++) await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await done;
  } finally {
    ac.abort();
  }
  const [item] = app.inbox.after(0);
  assert.equal(item?.kind, "result");
  assert.equal(item?.title, "Scheduled: Weather in Tel Aviv?");
  assert.match(item?.text ?? "", /Sunny\./);
  assert.match(item?.session ?? "", /^[\w-]{8,}$/);
});

test("collectParts: a Gmail problem at start-up only drops email; the other interfaces still start", async () => {
  const { collectParts } = await import("../../src/cli/boot.ts");
  const g = fakeGmail({ inbox: [], address: ME });
  g.gmail.profile = async () => { throw new Error("Gmail sign-in failed: invalid_grant"); };
  const env = { TELEGRAM_BOT_TOKEN: "123:abc", IMPEX_TELEGRAM_CHAT_IDS: "111", IMPEX_API_TOKEN: "t".repeat(32) };
  const { app } = testApp({}, env, { gmail: g.gmail });
  const warnings: string[] = [];
  const { parts } = await collectParts(app, new AbortController().signal, (w) => void warnings.push(w));
  assert.ok(parts.telegram && parts.http);
  assert.equal(parts.email, undefined);
  assert.match(warnings.join("\n"), /Email not started: Gmail sign-in failed: invalid_grant/);
});

test("collectParts: builds every configured interface and explains how to reach them", async () => {
  const { collectParts } = await import("../../src/cli/boot.ts");
  const g = fakeGmail({ inbox: [], address: "Michael@Gmail.com" });
  const env = {
    WHATSAPP_TOKEN: "EAAG", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "v", IMPEX_WHATSAPP_NUMBERS: "972501234567",
  };
  const { app } = testApp({}, env, { gmail: g.gmail });
  const warnings: string[] = [];
  const { parts, notes } = await collectParts(app, new AbortController().signal, (w) => void warnings.push(w));
  assert.ok(parts.email && parts.whatsapp);
  assert.equal(parts.telegram, undefined);
  assert.deepEqual([...parts.whatsapp.allowed], ["972501234567"]);
  assert.match(notes.join("\n"), /write to michael\+impex@gmail\.com/);
  assert.match(notes.join("\n"), /\/whatsapp\/webhook/);
  assert.deepEqual(warnings, []);
});
