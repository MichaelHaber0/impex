import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { createWhatsAppApi, startWhatsApp, type WhatsAppApi } from "../../src/whatsapp/whatsapp.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const SECRET = "app-secret-123";
const VERIFY = "verify-token-456";
const PHONE_ID = "1111";
const ME = "972501234567";

function fakeApi() {
  const sent: Array<{ to: string; text: string }> = [];
  const api: WhatsAppApi = { sendText: async (to, text) => void sent.push({ to, text }) };
  return { api, sent };
}

async function setup(anthropic: FakeStep[], extraTools: Parameters<typeof testApp>[2] = {}) {
  const t = testApp({ anthropic }, {}, extraTools);
  const f = fakeApi();
  const ac = new AbortController();
  const wa = await startWhatsApp(t.app, { api: f.api, appSecret: SECRET, verifyToken: VERIFY, phoneNumberId: PHONE_ID, allowed: new Set([ME]), port: 0, signal: ac.signal });
  const url = `http://127.0.0.1:${wa.port}/whatsapp/webhook`;
  const post = (payload: unknown, sign = true) => {
    const body = JSON.stringify(payload);
    const sig = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    return fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(sign ? { "x-hub-signature-256": sig } : {}) }, body });
  };
  const stop = async () => {
    ac.abort();
    await wa.close();
  };
  return { ...t, ...f, wa, url, post, stop };
}

let n = 0;
const message = (over: { from?: string; type?: string; text?: string; id?: string; phoneId?: string } = {}) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "15550000000", phone_number_id: over.phoneId ?? PHONE_ID },
    contacts: [{ wa_id: over.from ?? ME, profile: { name: "Michael" } }],
    messages: [{ from: over.from ?? ME, id: over.id ?? `wamid.${++n}`, timestamp: "1762700000", type: over.type ?? "text", ...((over.type ?? "text") === "text" ? { text: { body: over.text ?? "hi" } } : {}) }],
  } }] }],
});

async function settle(cond: () => boolean) {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
}

test("webhook verification echoes the challenge only for the right verify token", async () => {
  const s = await setup([]);
  try {
    const ok = await fetch(`${s.url}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "12345");
    assert.equal((await fetch(`${s.url}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${s.wa.port}/other`)).status, 404);
  } finally {
    await s.stop();
  }
});

test("unsigned or wrongly signed posts are rejected and never reach IMPEX", async () => {
  const s = await setup([]);
  try {
    assert.equal((await s.post(message(), false)).status, 401);
    const body = JSON.stringify(message());
    const bad = await fetch(s.url, { method: "POST", headers: { "x-hub-signature-256": `sha256=${"0".repeat(64)}` }, body });
    assert.equal(bad.status, 401);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(s.anthropic.calls.length, 0);
  } finally {
    await s.stop();
  }
});

test("Michael's text message is answered; a redelivered message id is handled once", async () => {
  const s = await setup([{ reply: "Hello Michael" }]);
  try {
    const m = message({ text: "hello", id: "wamid.same" });
    assert.equal((await s.post(m)).status, 200);
    assert.equal((await s.post(m)).status, 200); // Meta retries deliveries
    await settle(() => s.sent.length > 0);
    await s.wa.idle();
    assert.equal(s.anthropic.calls.length, 1);
    assert.equal(s.anthropic.calls[0]?.messages.at(-1)?.text, "hello");
    assert.deepEqual(s.sent, [{ to: ME, text: "Hello Michael" }]);
    assert.ok(fs.existsSync(path.join(s.dataDir, "whatsapp.json")));
  } finally {
    await s.stop();
  }
});

test("strangers, other phone numbers of the app, and status updates are ignored", async () => {
  const s = await setup([]);
  try {
    await s.post(message({ from: "15559999999" }));
    await s.post(message({ phoneId: "2222" }));
    await s.post({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: PHONE_ID }, statuses: [{ id: "x", status: "read" }] } }] }] });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(s.anthropic.calls.length, 0);
    assert.deepEqual(s.sent, []);
    const log = fs.readFileSync(path.join(s.dataDir, "log.jsonl"), "utf8");
    assert.match(log, /whatsapp_stranger/);
  } finally {
    await s.stop();
  }
});

test("non-text messages get a short explanation", async () => {
  const s = await setup([]);
  try {
    await s.post(message({ type: "image" }));
    await settle(() => s.sent.length > 0);
    assert.deepEqual(s.sent, [{ to: ME, text: "I can't open that kind of message. Send text, a voice note, a photo or a file." }]);
  } finally {
    await s.stop();
  }
});

test("consequential actions ask in the chat; 'yes' approves", async () => {
  const ran: string[] = [];
  const sendNote = { name: "send_note", description: "Send a note", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async ({ to }: { to: string }) => (ran.push(to), `sent to ${to}`) };
  const s = await setup([
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
    { reply: "Done." },
  ], { extraTools: [sendNote] });
  try {
    await s.post(message({ text: "note mom" }));
    await settle(() => s.sent.length > 0);
    assert.match(s.sent[0]?.text ?? "", /IMPEX wants to run send_note \(consequential\)[\s\S]*Reply yes or no/);
    await s.post(message({ text: "yes" }));
    await settle(() => s.sent.length > 1);
    await s.wa.idle();
    assert.deepEqual(ran, ["mom"]);
    assert.equal(s.sent[1]?.text, "Done.");
  } finally {
    await s.stop();
  }
});

test("api: sendText posts a text message with the bearer token; errors never echo the token", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const ok = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.out" }] }), { status: 200 });
  }) as typeof globalThis.fetch;
  const api = createWhatsAppApi({ token: "EAAG-SECRET", phoneNumberId: PHONE_ID, version: "v24.0", fetch: ok });
  await api.sendText(ME, "hello");
  assert.equal(calls[0]?.url, `https://graph.facebook.com/v24.0/${PHONE_ID}/messages`);
  assert.equal((calls[0]?.init.headers as Record<string, string>).authorization, "Bearer EAAG-SECRET");
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { messaging_product: "whatsapp", recipient_type: "individual", to: ME, type: "text", text: { preview_url: false, body: "hello" } });

  const bad = (async () => new Response(JSON.stringify({ error: { message: "Re-engagement message EAAG-SECRET", code: 131047 } }), { status: 400 })) as unknown as typeof globalThis.fetch;
  await assert.rejects(createWhatsAppApi({ token: "EAAG-SECRET", phoneNumberId: PHONE_ID, version: "v24.0", fetch: bad }).sendText(ME, "x"), (e: Error) => {
    assert.match(e.message, /WhatsApp send failed: HTTP 400 \(#131047\) Re-engagement message/);
    assert.doesNotMatch(e.message, /EAAG-SECRET/);
    return true;
  });
});
