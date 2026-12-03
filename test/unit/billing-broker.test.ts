import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { billingBroker } from "../../src/billing/broker.ts";
import { BillingFirewall, type FreeQuotaPolicy } from "../../src/billing/firewall.ts";

const clock = 1_795_928_400_000;
const key = "test-brevo-credential";
const metaSecret = "test-meta-app-secret";
const token = "b".repeat(64);
const phone = "14445551212";
const wabaId = "123";
const numberId = "456";
const brevoPolicy = policy("brevo", "verify-email", "765", "https://developers.brevo.com/reference/get-account");
const metaPolicy = policy("whatsapp", "service-text.1444", numberId, "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing");

function policy(service: string, operation: string, account: string, source: string): FreeQuotaPolicy {
  return {
    service, operation, account, source, pool: "free", allowance: 3, safetyBuffer: 2, perUserLimit: 1,
    periodStart: clock - 5000, verifiedAt: clock - 1000, expiresAt: clock + 5000, resetAt: clock + 10000,
    zeroCost: true, noAutoCharge: true,
  };
}

const account = { user_id: 765, enterprise: false, relay: { enabled: true }, plan: [{ type: "free", creditsType: "sendLimit", credits: 11 }] };

async function setup(t: TestContext, fetcher: typeof fetch, evidence: FreeQuotaPolicy[]) {
  const billing = new BillingFirewall(":memory:", () => evidence, () => clock);
  const receipts = new Set<string>();
  const server = billingBroker({
    billing, subjectKey: "test-subject-key", adminToken: token, fetch: fetcher, now: () => clock,
    brevo: { key, account: brevoPolicy.account, keySha256: createHash("sha256").update(key).digest("hex"), sender: "verify@example.test" },
    meta: { token: "test-meta-token", appSecret: metaSecret, wabaId, numberId, version: "v27.0", recipientPrefix: "+1444", recipient: `+${phone}` },
    claimMetaMessage: (id) => {
      if (receipts.has(id)) return false;
      receipts.add(id);
      return true;
    },
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await once(server, "close");
    billing.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const email = (data: unknown) => fetch(base + "/v1/registration/email", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  });
  const webhook = (body: unknown, signed = true) => {
    const data = JSON.stringify(body);
    const mac = createHmac("sha256", signed ? metaSecret : "incorrect").update(data).digest("hex");
    return fetch(base + "/v1/whatsapp/webhook", {
      method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${mac}` }, body: data,
    });
  };
  return { billing, base, email, webhook };
}

function event(value: Record<string, unknown>, waba = wabaId) {
  return { object: "whatsapp_business_account", entry: [{ id: waba, changes: [{ field: "messages", value: {
    metadata: { phone_number_id: numberId }, messaging_product: "whatsapp", ...value,
  } }] }] };
}

function incoming({ id = "wa-one", from = phone, body = "HELP", age = 1000 } = {}) {
  return event({ messages: [{ id, from, type: "text", text: { body }, timestamp: String((clock - age) / 1000) }] });
}

test("broker exposes only a single fixed Brevo mail operation and validates credits before dispatch", async (t) => {
  const calls: string[] = [];
  const { email, base, billing } = await setup(t, async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    assert.equal(init?.redirect, "error");
    if (String(url).endsWith("/account")) return Response.json(account);
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.to, [{ email: "person@example.test" }]);
    assert.match(request.textContent, /123456/);
    return new Response(null, { status: 201 });
  }, [brevoPolicy]);
  assert.equal((await fetch(base + "/v1/smtp/email", { method: "POST" })).status, 404);
  assert.deepEqual(await (await fetch(base + "/v1/readiness")).json(), { enrollment: true, signup: true });
  assert.equal((await email({ email: "person@example.test", code: "123456", to: "another@example.test" })).status, 400);
  assert.equal((await email({ email: "Person@example.test", code: "123456" })).status, 200);
  assert.equal((await email({ email: "second@example.test", code: "123456" })).status, 503);
  assert.deepEqual(calls, ["GET https://api.brevo.com/v3/account", "POST https://api.brevo.com/v3/smtp/email"]);
  assert.deepEqual(await (await fetch(base + "/v1/readiness")).json(), { enrollment: false, signup: false });
  assert.equal(billing.snapshot().reservedRequests, 1);
});

test("broker blocks before transport on missing evidence and after read-only lookup for paid or exhausted Brevo", async (t) => {
  const evidence: FreeQuotaPolicy[] = [];
  let accountLookup = Response.json({ ...account, plan: [{ type: "starter", creditsType: "sendLimit", credits: 11 }] });
  let calls = 0;
  const { email, billing } = await setup(t, async (url, init) => {
    calls++;
    assert.equal(String(url), "https://api.brevo.com/v3/account");
    assert.equal(init?.method, "GET");
    return accountLookup;
  }, evidence);
  const request = { email: "person@example.test", code: "123456" };
  assert.equal((await email(request)).status, 503);
  assert.equal(calls, 0);
  evidence.push(brevoPolicy);
  assert.equal((await email(request)).status, 503);
  accountLookup = Response.json({ ...account, plan: [{ ...account.plan[0], credits: 2 }] });
  assert.equal((await email(request)).status, 503);
  assert.equal(calls, 2);
  assert.equal(billing.snapshot().reservedRequests, 0);
});

test("parallel email requests cannot spend the same last verified free slot", async (t) => {
  let startLookup!: () => void;
  let releaseLookup!: () => void;
  const preflightStarted = new Promise<void>((resolve) => { startLookup = resolve; });
  const preflightRelease = new Promise<void>((resolve) => { releaseLookup = resolve; });
  const calls: string[] = [];
  const { email, billing } = await setup(t, async (url, init) => {
    calls.push(String(url));
    if (init?.method === "GET") {
      startLookup();
      await preflightRelease;
      return Response.json(account);
    }
    return new Response(null, { status: 201 });
  }, [brevoPolicy]);
  const first = email({ email: "person@example.test", code: "123456" });
  await preflightStarted;
  // The second waits its turn (E-12) and then finds the last slot spent: no second lookup, no second send.
  const second = email({ email: "second@example.test", code: "123456" });
  await new Promise((r) => setTimeout(r, 30));
  releaseLookup();
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 503);
  assert.equal(calls.length, 2);
  assert.equal(billing.snapshot().reservedRequests, 1);
});

test("Meta broker requires authentic fresh HELP and empty funding data and emits one fixed plain text reply", async (t) => {
  const evidence: FreeQuotaPolicy[] = [metaPolicy];
  const calls: string[] = [];
  let funding: object = { data: [{ id: "funding-config" }] };
  const { webhook, billing } = await setup(t, async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    assert.equal(init?.redirect, "error");
    if (init?.method === "GET") return Response.json(funding);
    const request = JSON.parse(String(init?.body));
    assert.equal(request.type, "text");
    assert.equal(request.to, phone);
    assert.equal(request.text.preview_url, false);
    assert.match(request.text.body, /public\.theimpex/);
    return Response.json({ ok: true });
  }, evidence);
  assert.equal((await webhook(incoming(), false)).status, 403);
  assert.equal((await webhook(event({ messages: [] }, "wrong-waba"))).status, 403);
  await webhook(incoming({ age: 601_000 }));
  await webhook(incoming({ body: "send an arbitrary message" }));
  await webhook(incoming({ from: "15555555555" }));
  await webhook(incoming({ from: "14445550000" }));
  assert.deepEqual(calls, []);
  await webhook(incoming());
  assert.equal(calls.length, 1);
  assert.equal(billing.snapshot().reservedRequests, 0);
  funding = { data: [] };
  // A replay after the refused funding proof is also denied.
  await webhook(incoming());
  assert.equal(calls.length, 1);
  await webhook(incoming({ id: "wa-two" }));
  assert.deepEqual(calls, [
    "GET https://graph.facebook.com/v27.0/123/payment_configurations",
    "GET https://graph.facebook.com/v27.0/123/payment_configurations",
    "POST https://graph.facebook.com/v27.0/456/messages",
  ]);
  assert.equal(billing.snapshot().reservedRequests, 1);
});

test("signed billable status and authorized emergency controls stop broker dispatch", async (t) => {
  const { base, webhook, email, billing } = await setup(t, async () => {
    assert.fail("Stopped service reached the provider");
  }, [brevoPolicy, metaPolicy]);
  const status = event({ statuses: [{ pricing: { billable: true } }] });
  await webhook(status, false);
  assert.deepEqual(billing.snapshot().stopped, []);
  await webhook(status);
  await webhook(incoming());
  assert.equal(billing.snapshot().stopped[0]?.service, "whatsapp");
  assert.equal((await fetch(base + "/v1/stop/all", { method: "POST" })).status, 404);
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await fetch(base + "/v1/stop/all", { method: "POST", headers })).status, 200);
  assert.equal((await email({ email: "person@example.test", code: "123456" })).status, 503);
  assert.equal((await fetch(base + "/v1/usage", { headers })).status, 200);
});

// E-12 (security audit 2026-12-02, "Open" 4): a code asked for while another email was being sent was dropped, and
// sign-ups could use the whole day's allowance, so nobody could reset a password until the next day.
const roomy = { ...brevoPolicy, allowance: 8, perUserLimit: 1 }; // 6 usable after the safety buffer of 2

test("an email asked for while another is being sent waits its turn instead of being dropped (E-12)", async (t) => {
  let startLookup!: () => void;
  let releaseLookup!: () => void;
  const preflightStarted = new Promise<void>((resolve) => { startLookup = resolve; });
  const preflightRelease = new Promise<void>((resolve) => { releaseLookup = resolve; });
  const sent: string[] = [];
  let lookups = 0;
  const { email } = await setup(t, async (url, init) => {
    if (init?.method === "GET") {
      if (++lookups === 1) { startLookup(); await preflightRelease; }
      return Response.json(account);
    }
    sent.push(JSON.parse(String(init?.body)).to[0].email);
    return new Response(null, { status: 201 });
  }, [roomy]);
  const first = email({ email: "first@example.test", code: "123456" });
  await preflightStarted;
  const second = email({ email: "second@example.test", code: "654321" });
  await new Promise((r) => setTimeout(r, 30));
  releaseLookup();
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200, "the second code is sent after the first, not dropped");
  assert.deepEqual(sent, ["first@example.test", "second@example.test"]);
});

test("sign-up codes leave a third of the day's emails for password resets, and readiness says when sign-up is full (E-12)", async (t) => {
  const { email, base } = await setup(t, async (url) => String(url).endsWith("/account") ? Response.json(account) : new Response(null, { status: 201 }), [roomy]);
  assert.deepEqual(await (await fetch(base + "/v1/readiness")).json(), { enrollment: true, signup: true });
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) statuses.push((await email({ email: `new${i}@example.test`, code: "123456", purpose: "signup" })).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 503, 503], "4 of the 6 usable emails may go to sign-ups");
  assert.deepEqual(await (await fetch(base + "/v1/readiness")).json(), { enrollment: true, signup: false });
  assert.equal((await email({ email: "owner@example.test", code: "123456", purpose: "reset" })).status, 200);
  assert.equal((await email({ email: "other@example.test", code: "123456", purpose: "reset" })).status, 200);
  assert.deepEqual(await (await fetch(base + "/v1/readiness")).json(), { enrollment: false, signup: false });
  // A request that does not say what it is for counts as a sign-up (the safe side).
  assert.equal((await email({ email: "third@example.test", code: "123456" })).status, 503);
});
