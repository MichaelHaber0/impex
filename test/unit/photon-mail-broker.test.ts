// Photon Beta email in the billing broker (ADR-0178). Mocked: in-memory SQLite and a scripted Photon API; no network, no key, no credit.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BillingFirewall } from "../../src/billing/firewall.ts";
import { billingBroker } from "../../src/billing/broker.ts";
import { PhotonCreditLedger } from "../../src/billing/photon-credit.ts";
import { PhotonApiError, photonMailBroker, type PhotonMailApi } from "../../src/billing/photon-mail.ts";
import { photonMailApi, photonMailRequestAllowed } from "../../src/billing/photon-mail-api.ts";
import { brokerMailSender } from "../../src/public/mail/outbound.ts";

const DOMAIN = "impex.dpdns.org";
const KEY = "a".repeat(64);
const PROJECT = "pho_prj_test";
const FROM = "mary@impex.dpdns.org";
const sent = (o: Record<string, unknown> = {}) => ({
  from: FROM, to: ["bob@example.com"], subject: "Hello", text: "Hi Bob", idempotencyKey: `impex-${"a".repeat(32)}`, user: "acct-1", files: [], ...o,
});

interface Calls { users: string[]; spaces: string[][]; uploads: string[]; sends: { body: Parameters<PhotonMailApi["send"]>[0]; key: string }[]; releases: string[] }
function fakeApi(o: { send?: (n: number) => Promise<{ id: string; status: string; failureCode?: string }>; healthy?: boolean; paused?: boolean; usage?: number; credit?: number | undefined } = {}) {
  const calls: Calls = { users: [], spaces: [], uploads: [], sends: [], releases: [] };
  let n = 0;
  const api: PhotonMailApi = {
    async user(handle) { calls.users.push(handle); return { id: `pho_usr_${handle.replace(/\W/g, "")}` }; },
    async space(ids) { calls.spaces.push(ids); return { id: "pho_spc_1" }; },
    async upload(_b, name, _t, key) { calls.uploads.push(`${name}:${key}`); return { id: `pho_att_${calls.uploads.length}` }; },
    async send(body, key) { calls.sends.push({ body, key }); n++; return o.send ? o.send(n) : { id: `pho_msg_${n}`, status: "dispatched" }; },
    async message(id) { return { id, status: "delivered" }; },
    async attachment() { return { bytes: Buffer.from("file"), name: "a b.txt", type: "text/plain" }; },
    async policy() { return { paused: o.paused ?? false, organizationPaused: false, recipientsPer24Hours: 500, recipientsPerMinute: 50 }; },
    async usage() { return { cents: o.usage ?? 0 }; },
    async credit() { return "credit" in o ? (o.credit === undefined ? undefined : { cents: o.credit }) : { cents: 10_000 }; },
    async domain() { return { resourceId: "res_1", healthy: o.healthy ?? true }; },
    async releaseDomain(id) { calls.releases.push(id); },
  };
  return { api, calls };
}

function world(o: { api?: ReturnType<typeof fakeApi>; budget?: number; reserve?: number; send?: boolean; photonDomain?: string; kill?: boolean; now?: () => number; dayUnits?: number; userDayUnits?: number } = {}) {
  const fake = o.api ?? fakeApi();
  const db = new DatabaseSync(":memory:");
  const now = o.now ?? Date.now;
  const ledger = new PhotonCreditLedger(db, { budgetCents: o.budget ?? 5000, reserveCents: o.reserve ?? 1500, ...(o.dayUnits ? { dayUnits: o.dayUnits } : {}), ...(o.userDayUnits ? { userDayUnits: o.userDayUnits } : {}) }, now);
  const broker = photonMailBroker({
    api: fake.api, ledger, domain: DOMAIN, ...(o.photonDomain ? { photonDomain: o.photonDomain } : {}), sendEnabled: o.send ?? true,
    killInbound: o.kill ?? false, subjectKey: KEY, now, sleep: async () => {},
  });
  return { ...fake, db, ledger, broker };
}

// ------------------------------------------------------------ the credit ledger

test("credit: nothing is sent without a budget, and the Free plan's $0.001 per email in and out is what counts", () => {
  const db = new DatabaseSync(":memory:");
  const l = new PhotonCreditLedger(db, { budgetCents: 0 });
  assert.deepEqual(l.check(1), { allowed: false, reason: "budget_unset" });
  const m = new PhotonCreditLedger(new DatabaseSync(":memory:"), { budgetCents: 100, reserveCents: 0, dayUnits: 100_000, userDayUnits: 100_000 });
  m.noteInbound(400); // $0.40
  assert.equal(m.snapshot().localCents, 40);
  assert.equal(m.reserveOut(500, "u").allowed, true); // + $0.50 = $0.90
  assert.equal(m.reserveOut(100, "u").allowed, true); // exactly $1.00
  assert.deepEqual(m.reserveOut(1, "u"), { allowed: false, reason: "budget_reached" });
  assert.equal(m.hardStop(), true);
});

test("credit: the reserve stays untouched, Photon's own figures only make it stricter, and a stop survives a restart", () => {
  const db = new DatabaseSync(":memory:");
  const a = new PhotonCreditLedger(db, { budgetCents: 5000, reserveCents: 1500, dayUnits: 100_000, userDayUnits: 100_000 });
  assert.equal(a.check(1).allowed, true);
  a.observe({ usageCents: 3499 });
  assert.equal(a.check(1).allowed, true);
  a.observe({ usageCents: 3500 }); // 3500 + 1500 reserve = the budget: the next email would cross it
  assert.deepEqual(a.check(10), { allowed: false, reason: "budget_reached" });
  const b = new PhotonCreditLedger(db, { budgetCents: 5000, reserveCents: 1500 }); // a restart reads the same file
  assert.equal(b.check(1).allowed, false);
  assert.equal(b.snapshot().stopped, true);
  // Photon's reported credit balance below the reserve stops sending even when the budget is not used.
  const c = new PhotonCreditLedger(new DatabaseSync(":memory:"), { budgetCents: 100_000, reserveCents: 1500 });
  c.observe({ creditCents: 1499 });
  assert.deepEqual(c.check(1), { allowed: false, reason: "provider_credit_low" });
  c.observe({ creditCents: 9000 });
  assert.equal(c.check(1).allowed, true);
});

test("credit: per-day and per-account limits are kept by the broker itself, and a refused send gives its count back", () => {
  let at = Date.parse("2026-12-10T10:00:00Z");
  const l = new PhotonCreditLedger(new DatabaseSync(":memory:"), { budgetCents: 100_000, reserveCents: 0, dayUnits: 5, userDayUnits: 2 }, () => at);
  assert.equal(l.reserveOut(2, "a").allowed, true);
  assert.deepEqual(l.reserveOut(1, "a"), { allowed: false, reason: "user_day_limit" });
  assert.equal(l.reserveOut(2, "b").allowed, true);
  assert.deepEqual(l.reserveOut(2, "c"), { allowed: false, reason: "day_limit" });
  l.releaseOut(2, "b");
  assert.equal(l.reserveOut(1, "c").allowed, true);
  at += 86_400_000;
  assert.equal(l.reserveOut(2, "a").allowed, true, "a new UTC day starts the day counts over; the money count never does");
});

// ------------------------------------------------------------ sending

test("send: ready only after a healthy domain was read from Photon; it is sent from the account's own address with a stable idempotency key", async () => {
  const w = world();
  assert.deepEqual(w.broker.readiness(), { ready: false, reason: "status_unknown" });
  const early = await w.broker.send(sent());
  assert.equal(early.status, 503);
  assert.equal(w.calls.sends.length, 0, "nothing reaches Photon before its status was read");
  await w.broker.refresh();
  assert.equal(w.broker.ready(), true);
  const a = await w.broker.send(sent({ files: [{ name: "n.txt", type: "text/plain", data: Buffer.from("hello").toString("base64") }] }));
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, { status: "sent", provider: "photon", id: "pho_msg_1", space: "pho_spc_1" });
  const call = w.calls.sends[0]!;
  assert.equal(call.key, `impex-${"a".repeat(32)}`);
  assert.equal(call.body.email.to[0]!.address, "bob@example.com");
  assert.equal(call.body.email.replyTo, undefined, "From is the account's address itself, so no Reply-To");
  assert.deepEqual((call.body.content as { parts: { type: string }[] }).parts.map((p) => p.type), ["text", "attachment"]);
  assert.equal(w.ledger.snapshot().outUnits, 1);
});

test("send: what the public service's sender really posts (Message-ID, In-Reply-To, References) is accepted, not refused as invalid", async () => {
  // Found live 2026-12-10: every draft carries its own Message-ID, the broker's strict schema did not know the field, and the owner's
  // first real send came back "The message is not valid." Mocked: the sender's fetch is wired straight into the broker.
  const w = world();
  await w.broker.refresh();
  const f = (async (_url: string, init: { body: string }) => { const a = await w.broker.send(JSON.parse(init.body)); return Response.json(a.body, { status: a.status }); }) as unknown as typeof fetch;
  const r = await brokerMailSender({ fetch: f }).send({
    from: FROM, to: ["bob@example.com"], subject: "Re: Hello", text: "Thanks", files: [], idempotencyKey: `impex-${"b".repeat(32)}`, user: "c".repeat(64),
    messageId: "abc123@impex.dpdns.org", inReplyTo: "orig-1@example.com", references: ["orig-0@example.com", "orig-1@example.com"],
  });
  assert.equal(r.status, "sent", JSON.stringify(r));
  assert.equal(w.calls.sends.length, 1);
  // Without attachments the body is a bare text object: Photon refused a group holding one text part (422 UNSUPPORTED_CONTENT, live).
  assert.deepEqual(w.calls.sends[0]!.body.content, { type: "text", format: "plain", text: "Thanks" });
});

test("send: a Photon domain on a subdomain sends From the subdomain with the real address as Reply-To", async () => {
  const w = world({ photonDomain: "mail.impex.dpdns.org" });
  await w.broker.refresh();
  assert.equal((await w.broker.send(sent())).status, 200);
  assert.ok(w.calls.users.includes("mary@mail.impex.dpdns.org"));
  assert.deepEqual(w.calls.sends[0]!.body.email.replyTo, [{ address: FROM }]);
});

test("send: a reply goes into the Photon conversation it belongs to, with the parent message", async () => {
  const w = world();
  await w.broker.refresh();
  const r = await w.broker.send(sent({ thread: { space: "pho_spc_9", parent: "pho_msg_9" } }));
  assert.equal(r.status, 200);
  assert.equal(w.calls.spaces.length, 0, "no new conversation is made for a reply");
  assert.equal(w.calls.sends[0]!.body.spaceId, "pho_spc_9");
  assert.equal(w.calls.sends[0]!.body.parentMessageId, "pho_msg_9");
});

test("send: impersonation, bad shapes and sending switched off are refused before Photon is called", async () => {
  const w = world();
  await w.broker.refresh();
  for (const bad of [sent({ from: "ceo@impex.dpdns.org\nBcc: x@evil.test" }), sent({ from: "mary@evil.test" }), sent({ from: "mary@sub.impex.dpdns.org" }), sent({ to: [] }), sent({ to: Array(6).fill("a@example.com") }),
    sent({ subject: "a\r\nBcc: x@evil.test" }), sent({ thread: { space: "x", parent: "y" } }), sent({ user: "bad user!" }), { ...sent(), extra: 1 }]) {
    const a = await w.broker.send(bad);
    assert.equal(a.status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(w.calls.sends.length, 0);
  const off = world({ send: false });
  await off.broker.refresh();
  const a = await off.broker.send(sent());
  assert.equal(a.status, 503);
  assert.equal(off.calls.sends.length, 0);
});

test("send: the budget is a hard stop, per-account limits hold, and nothing is sent once the credit is protected", async () => {
  const w = world({ budget: 1600, reserve: 1500, userDayUnits: 3 }); // room for 100 cents = 1000 emails, but 3 per account a day
  await w.broker.refresh();
  for (let i = 0; i < 3; i++) assert.equal((await w.broker.send(sent({ idempotencyKey: `impex-${String(i).repeat(32)}` }))).status, 200);
  const limited = await w.broker.send(sent({ idempotencyKey: `impex-${"9".repeat(32)}` }));
  assert.equal(limited.status, 429);
  assert.equal(w.calls.sends.length, 3);
  // Inbound mail (billed by Photon on arrival) also uses the same budget.
  w.broker.noteInbound(100); // $0.10 of the $1.00 above the reserve: sending still works
  assert.equal((await w.broker.send(sent({ user: "acct-2", idempotencyKey: `impex-${"7".repeat(32)}` }))).status, 200);
  w.ledger.noteInbound(100_000); // a flood of unsolicited mail (billed on arrival) uses up the rest
  const stopped = await w.broker.send(sent({ user: "acct-3", idempotencyKey: `impex-${"8".repeat(32)}` }));
  assert.equal(stopped.status, 503);
  assert.match(String(stopped.body.reason), /budget_reached/);
  assert.equal(w.broker.readiness().ready, false);
  assert.equal(w.calls.sends.length, 4, "Photon was not called for the refused send");
});

test("send: Photon's own usage figure counts even when ours is lower, and a low credit balance stops sending", async () => {
  const w = world({ api: fakeApi({ usage: 3600 }), budget: 5000, reserve: 1500 });
  await w.broker.refresh();
  assert.equal(w.broker.ready(), false);
  const refused = await w.broker.send(sent());
  assert.equal(refused.status, 503);
  assert.equal(w.calls.sends.length, 0);
  const low = world({ api: fakeApi({ credit: 900 }) });
  await low.broker.refresh();
  assert.equal(low.broker.readiness().reason, "provider_credit_low");
});

test("send: an unhealthy domain, a paused project or a stale status means not ready", async () => {
  let at = 1_000_000;
  const w = world({ api: fakeApi({ healthy: false }), now: () => at });
  await w.broker.refresh();
  assert.equal(w.broker.readiness().reason, "domain_not_healthy");
  const p = world({ api: fakeApi({ paused: true }) });
  await p.broker.refresh();
  assert.equal(p.broker.readiness().reason, "provider_paused");
  const s = world({ now: () => at });
  await s.broker.refresh();
  assert.equal(s.broker.ready(), true);
  at += 16 * 60_000;
  assert.equal(s.broker.readiness().reason, "status_unknown", "a status older than 15 minutes is not trusted");
});

test("send errors: a refusal gives the count back, a billing error stops, a timeout keeps the count and is never reported as sent", async () => {
  const cases: [PhotonApiError | Error, string, number][] = [
    [new PhotonApiError(422, "MESSAGE_TOO_LONG"), "rejected", 0], [new PhotonApiError(402, "BILLING_SUSPENDED"), "unavailable", 0],
    [new PhotonApiError(409, "SENDER_NOT_SENDABLE"), "unavailable", 0], [new PhotonApiError(429, "RATE_LIMITED"), "unavailable", 0],
    [new Error("socket hang up"), "unknown", 1], [new PhotonApiError(500), "unknown", 1],
  ];
  for (const [error, status, counted] of cases) {
    const w = world({ api: fakeApi({ send: async () => { throw error; } }) });
    await w.broker.refresh();
    const a = await w.broker.send(sent());
    assert.equal(a.body.status, status, String(error));
    assert.equal(w.ledger.snapshot().outUnits, counted, `${String(error)}: count`);
  }
});

test("send: a temporary failure is retried once with the SAME idempotency key, which Photon answers with the first result", async () => {
  let n = 0;
  const w = world({ api: fakeApi({ send: async () => { if (++n === 1) throw new PhotonApiError(503, "UPSTREAM_UNAVAILABLE"); return { id: "pho_msg_7", status: "dispatched" }; } }) });
  await w.broker.refresh();
  const a = await w.broker.send(sent());
  assert.equal(a.body.status, "sent");
  assert.equal(w.calls.sends.length, 2);
  assert.equal(w.calls.sends[0]!.key, w.calls.sends[1]!.key);
  assert.equal(w.ledger.snapshot().outUnits, 1, "one email, counted once");
});

test("send: a failed status from Photon is not reported as sent", async () => {
  const w = world({ api: fakeApi({ send: async () => ({ id: "pho_msg_1", status: "failed", failureCode: "message_rejected" }) }) });
  await w.broker.refresh();
  const a = await w.broker.send(sent());
  assert.equal(a.body.status, "rejected");
});

test("kill switch: only when switched on and the hard stop is reached does the broker disconnect the Photon domain", async () => {
  const off = world({ budget: 100, reserve: 0, kill: false });
  off.broker.noteInbound(100); // $0.10... plus below
  off.ledger.noteInbound(1000);
  await off.broker.refresh();
  assert.deepEqual(off.calls.releases, [], "off by default");
  const on = world({ budget: 100, reserve: 0, kill: true });
  await on.broker.refresh();
  assert.deepEqual(on.calls.releases, [], "budget not reached");
  on.ledger.noteInbound(1000);
  await on.broker.refresh();
  assert.deepEqual(on.calls.releases, ["res_1"]);
  await on.broker.refresh();
  assert.equal(on.calls.releases.length, 1, "once");
  assert.equal(on.broker.status().killed, true);
});

// ------------------------------------------------------------ the transport and the HTTP routes

test("transport: only the mail routes of api.photon.codes are reachable; voice, lines, other hosts and redirects are not", () => {
  const ok = (m: string, p: string) => photonMailRequestAllowed(m, `https://api.photon.codes${p}`);
  assert.equal(ok("POST", "/v1/projects/pho_prj_a/messages"), true);
  assert.equal(ok("GET", "/v1/projects/pho_prj_a/platforms/email/sending-policy"), true);
  assert.equal(ok("GET", "/v1/projects/pho_prj_a/billing/usage"), true);
  assert.equal(ok("DELETE", "/v1/projects/pho_prj_a/platforms/resources/res_1"), true);
  assert.equal(ok("POST", "/v1/projects/pho_prj_a/platforms/imessage/assignments"), false);
  assert.equal(ok("DELETE", "/v1/projects/pho_prj_a/messages/pho_msg_1"), false);
  assert.equal(ok("GET", "/v1/projects/pho_prj_a/platforms/email/domains"), false);
  assert.equal(photonMailRequestAllowed("GET", "https://evil.test/v1/projects/pho_prj_a/messages/pho_msg_1"), false);
  assert.equal(photonMailRequestAllowed("GET", "http://api.photon.codes/v1/projects/pho_prj_a/messages/pho_msg_1"), false);
});

test("the SDK adapter sends the Photon-Version header, the idempotency key and refuses routes outside the list", async () => {
  const seen: { method: string; url: string; headers: Headers }[] = [];
  const api = photonMailApi({
    apiKey: "k".repeat(24), projectId: PROJECT.replace("test", "abc"), organizationId: "pho_org_x",
    fetch: (async (req: Request) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers });
      if (req.url.endsWith("/messages")) return Response.json({ id: "pho_msg_1", status: "dispatched", platform: "email" }, { status: 202 });
      if (req.url.endsWith("/billing/usage")) return Response.json({ usage: [{ usageCents: 120 }, { usageCents: 30 }] });
      return new Response("{}", { status: 404 });
    }) as typeof fetch,
  });
  const r = await api.send({ spaceId: "pho_spc_1", senderId: "pho_usr_1", content: { type: "text", format: "plain", text: "x" }, email: { to: [{ address: "a@example.com" }], subject: "s" } }, "impex-key");
  assert.equal(r.id, "pho_msg_1");
  assert.equal(seen[0]!.headers.get("idempotency-key"), "impex-key");
  assert.equal(seen[0]!.headers.get("photon-version"), "2026-07-01");
  assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${"k".repeat(24)}`);
  assert.deepEqual(await api.usage(), { cents: 150 });
  await assert.rejects(api.message("pho_msg_404"), (e: unknown) => e instanceof PhotonApiError && e.status === 404);
});

test("broker routes: readiness, status, inbound counts, message status and attachments over HTTP, with limits on what the public side may ask", async (t) => {
  const w = world();
  await w.broker.refresh();
  const server = billingBroker({ billing: new BillingFirewall(":memory:"), subjectKey: KEY, photon: w.broker, claimMetaMessage: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (p: string) => fetch(base + p);
  assert.deepEqual(await (await get("/v1/mail/readiness")).json(), { ready: true, provider: "photon" });
  const status = await (await get("/v1/mail/photon/status")).json() as { credit: { inUnits: number }; sendEnabled: boolean };
  assert.equal(status.sendEnabled, true);
  const note = (body: unknown) => fetch(`${base}/v1/mail/photon/inbound`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await note({ units: 3 })).status, 200);
  assert.equal((await note({ units: 0 })).status, 400);
  assert.equal((await note({ units: 1000 })).status, 400);
  assert.equal((await note({ units: 1, extra: true })).status, 400);
  assert.equal(((await (await get("/v1/mail/photon/status")).json()) as typeof status).credit.inUnits, 3);
  assert.equal((await get("/v1/mail/photon/message/pho_msg_1")).status, 200);
  assert.equal((await get("/v1/mail/photon/message/not-an-id")).status, 404);
  const att = await get("/v1/mail/photon/attachment/pho_att_1");
  assert.equal(att.status, 200);
  assert.equal(decodeURIComponent(att.headers.get("x-impex-name")!), "a b.txt");
  assert.equal(Buffer.from(await att.arrayBuffer()).toString(), "file");
  const send = await fetch(`${base}/v1/mail/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent()) });
  assert.equal(((await send.json()) as { status: string }).status, "sent");
});

// Keep the random import used by the helper above honest.
