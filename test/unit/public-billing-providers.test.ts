import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { test } from "node:test";
import { BillingFirewall, type FreeQuotaPolicy } from "../../src/billing/firewall.ts";
import { billingAdmin } from "../../src/public/billing-admin.ts";
import { metaWhatsApp } from "../../src/public/providers.ts";
import { brevoVerificationEmail } from "../../src/public/verification-email.ts";

const now = Date.UTC(2026, 10, 29);
const subject = "blind-user-1";
const phone = "+15555550101";
const secret = "meta-test-secret";
const brevoKey = "mock-brevo-key";
const waAccount = "12345";
const waBusiness = "24680";

function policy(service: string, operation: string, account: string): FreeQuotaPolicy {
  return {
    service, operation, account, pool: operation,
    periodStart: now - 1000, resetAt: now + 1000, verifiedAt: now, expiresAt: now + 1000,
    allowance: 5, safetyBuffer: 2, perUserLimit: 3,
    zeroCost: true, noAutoCharge: true,
    source: service === "whatsapp"
      ? "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
      : "https://developers.brevo.com/reference/get-account",
  };
}

const waPolicy = policy("whatsapp", "service-text", waAccount);
const emailKeySha256 = createHash("sha256").update(brevoKey).digest("hex");
const emailPolicy = policy("brevo", "verify-email", "7654321");
type WireCall = { url: string; init: RequestInit | undefined };

function meta(firewall: BillingFirewall, transport: typeof fetch) {
  return metaWhatsApp({
    token: "mock-meta-token", appSecret: secret, verifyToken: "verify", numberId: waAccount, wabaId: waBusiness, version: "v27.0",
    now: () => now, fetch: transport,
    allowSend: (user) => firewall.reserve({ service: waPolicy.service, operation: waPolicy.operation, account: waPolicy.account, user }).allowed,
    onBillable: () => firewall.halt("whatsapp", "provider-billable"),
    onBlocked: (user, reason) => firewall.block({ service: waPolicy.service, operation: waPolicy.operation, account: waPolicy.account, user }, reason),
  });
}

function event(value: Record<string, unknown>, number = waAccount, business = waBusiness) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: business, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: number }, ...value } }] }],
  };
}

test("Meta validates raw signed payloads, destination and message freshness", (t) => {
  const firewall = new BillingFirewall(":memory:", () => [], () => now);
  t.after(() => firewall.close());
  const whatsapp = meta(firewall, async () => assert.fail("Unexpected network"));
  const text = { id: "message-1", type: "text", from: phone.slice(1), timestamp: String(now / 1000), text: { body: " HELP " } };
  const payload = event({ messages: [text] });
  const raw = Buffer.from(JSON.stringify(payload));
  const signature = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  assert.equal(whatsapp.verify(raw, signature), true);
  assert.equal(whatsapp.verify(raw, "invalid"), false);
  assert.equal(whatsapp.verify(Buffer.concat([raw, Buffer.from(" ")]), signature), false);
  assert.deepEqual(whatsapp.messages(payload, now), [{ id: "message-1", sender: phone, text: "HELP", receivedAt: now }]);
  assert.deepEqual(whatsapp.messages(event({ messages: [text] }, "wrong-destination"), now), []);
  assert.deepEqual(whatsapp.messages(event({ messages: [text] }, waAccount, "wrong-business"), now), []);
  assert.deepEqual(whatsapp.messages(event({ messages: [{ ...text, timestamp: String(now / 1000 - 601) }] }), now), []);
  assert.deepEqual(whatsapp.messages(event({ messages: [{ ...text, timestamp: String(now / 1000 + 61) }] }), now), []);
});

test("Meta dispatches only one plain service reply inside a verified window, with no automatic retry", async (t) => {
  const firewall = new BillingFirewall(":memory:", () => [waPolicy], () => now);
  t.after(() => firewall.close());
  const calls: WireCall[] = [];
  const whatsapp = meta(firewall, async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 2) throw new Error("Mock transport timeout");
    return new Response(null, { status: 503 });
  });
  assert.equal(await whatsapp.send(phone, "HELP", undefined, subject), "failed");
  assert.equal(await whatsapp.send(phone, "HELP", now - 86_100_000, subject), "failed");
  assert.equal(await whatsapp.send(phone, "HELP", now + 1, subject), "failed");
  assert.equal(await whatsapp.send(phone, "HELP", now, undefined), "failed");
  assert.equal(calls.length, 0);
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "failed");
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "failed");
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, `https://graph.facebook.com/v27.0/${waAccount}/messages`);
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.redirect, "error");
  assert.equal(new Headers(calls[0]?.init?.headers).get("authorization"), "Bearer mock-meta-token");
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    messaging_product: "whatsapp", recipient_type: "individual", to: phone.slice(1),
    type: "text", text: { body: "HELP", preview_url: false },
  });
  assert.equal(firewall.snapshot().reservedRequests, 2);
  assert.equal(firewall.snapshot().blockedRequests, 4);
});

test("Meta blocks without account-specific evidence and halts on a verified billable status", async (t) => {
  let evidence: FreeQuotaPolicy[] = [];
  const firewall = new BillingFirewall(":memory:", () => evidence, () => now);
  t.after(() => firewall.close());
  let calls = 0;
  const whatsapp = meta(firewall, async () => { calls++; return new Response(null, { status: 200 }); });
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "failed");
  evidence = [{ ...waPolicy, account: "other-account" }];
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "failed");
  assert.equal(calls, 0);
  evidence = [waPolicy];
  whatsapp.observeStatus?.(event({ statuses: [{ pricing: { billable: true } }] }, waAccount, "wrong-business"));
  whatsapp.observeStatus?.(event({ statuses: [{ pricing: { billable: true } }] }, "wrong-destination"));
  const payload = event({ statuses: [null, { pricing: { billable: true } }, { pricing: { billable: "false" } }] });
  const raw = Buffer.from(JSON.stringify(payload));
  const observeIfVerified = (signature: string) => {
    if (whatsapp.verify(raw, signature)) whatsapp.observeStatus?.(JSON.parse(raw.toString()));
  };
  observeIfVerified("invalid");
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "sent");
  const signature = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  observeIfVerified(signature);
  assert.equal(await whatsapp.send(phone, "HELP", now, subject), "failed");
  assert.equal(calls, 1);
  assert.equal(firewall.snapshot().stopped[0]?.reason, "provider-billable");
});

test("Brevo quota is reserved before the exact single-recipient verification request", async (t) => {
  let evidence: FreeQuotaPolicy[] = [];
  const firewall = new BillingFirewall(":memory:", () => evidence, () => now);
  t.after(() => firewall.close());
  const calls: WireCall[] = [];
  const provider = brevoVerificationEmail({
    key: brevoKey, account: emailPolicy.account, keySha256: emailKeySha256,
    sender: "verify@impex.example", billing: firewall, subject: () => subject,
    fetch: async (url, init) => {
      assert.equal(firewall.snapshot().reservedRequests, 1);
      calls.push({ url: String(url), init });
      return new Response(null, { status: 201 });
    },
  });
  assert.equal(await provider.send("owner@example.test", "001234"), false);
  assert.equal(calls.length, 0);
  evidence = [{ ...emailPolicy, account: "other-account" }];
  assert.equal(await provider.send("owner@example.test", "001234"), false);
  assert.equal(calls.length, 0);
  evidence = [emailPolicy];
  const unknownKey = brevoVerificationEmail({
    key: "unverified-key", account: emailPolicy.account, keySha256: emailKeySha256,
    sender: "verify@impex.example", billing: firewall, subject: () => subject,
    fetch: async () => { assert.fail("An unverified key must never be used"); },
  });
  assert.equal(await unknownKey.send("owner@example.test", "001234"), false);
  assert.equal(await provider.send("owner@example.test", "001234"), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.redirect, "error");
  assert.equal(new Headers(calls[0]?.init?.headers).get("api-key"), brevoKey);
  const body = JSON.parse(String(calls[0]?.init?.body));
  assert.deepEqual(body, {
    sender: { email: "verify@impex.example", name: "IMPEX" },
    to: [{ email: "owner@example.test" }],
    subject: "Your IMPEX verification code",
    textContent: "Your IMPEX code is 001234. It expires in 10 minutes. Enter it only on the IMPEX site.",
  });
});

test("Brevo retains reservations on transport failure and halts when the provider rejects the allowance", async (t) => {
  const firewall = new BillingFirewall(":memory:", () => [emailPolicy], () => now);
  t.after(() => firewall.close());
  let calls = 0;
  const provider = brevoVerificationEmail({
    key: brevoKey, account: emailPolicy.account, keySha256: emailKeySha256,
    sender: "verify@impex.example", billing: firewall, subject: () => subject,
    fetch: async () => {
      if (++calls === 1) throw new Error("Mock transport timeout");
      return new Response(null, { status: 402 });
    },
  });
  assert.equal(await provider.send("owner@example.test", "101010"), false);
  assert.equal(calls, 1);
  assert.equal(await provider.send("owner@example.test", "101010"), false);
  assert.equal(calls, 2);
  assert.equal(await provider.send("owner@example.test", "101010"), false);
  assert.equal(calls, 2);
  const snapshot = firewall.snapshot();
  assert.equal(snapshot.reservedRequests, 2);
  assert.equal(snapshot.stopped[0]?.reason, "provider-rejected-quota-402");
});

test("billing dashboard data and emergency controls require the private admin token and same-origin writes", async (t) => {
  const firewall = new BillingFirewall(":memory:", () => [waPolicy], () => now);
  const token = "a".repeat(64);
  const authorization = `Bearer ${token}`;
  const origin = "https://public.example";
  const admin = billingAdmin(firewall, token);
  const server = createServer((req: IncomingMessage, res) => {
    if (!admin(req, res, req.url ?? "/", origin)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    firewall.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/admin/billing`;
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/usage`)).status, 403);
  assert.equal((await fetch(`${base}/usage`, { headers: { authorization: "Bearer malformed" } })).status, 403);
  assert.equal((await fetch(`${base}/stop-all`, { method: "POST", headers: { authorization, origin: "https://wrong.example" } })).status, 404);
  assert.equal(firewall.snapshot().stopped.length, 0);
  const report = await fetch(`${base}/usage`, { headers: { authorization } });
  assert.equal(report.status, 200);
  assert.equal((await report.json() as { platformBudgetUsd: number }).platformBudgetUsd, 0);
  assert.equal((await fetch(`${base}/stop-whatsapp`, { method: "POST", headers: { authorization, origin } })).status, 200);
  assert.equal(firewall.snapshot().stopped[0]?.service, "whatsapp");
  assert.equal(firewall.reserve({ service: waPolicy.service, operation: waPolicy.operation, account: waPolicy.account, user: subject }).allowed, false);
});
