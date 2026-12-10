// The outbound mail route of the billing broker, Brevo implementation (ADR-0177). Mocked: a stub `fetch` that answers like Brevo's
// documented v3 API, an in-memory billing firewall. Nothing here proves a real email was delivered.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { BillingFirewall, type FreeQuotaPolicy } from "../../src/billing/firewall.ts";
import { MAX_BREVO_USABLE_PER_DAY, mailBroker, MemoryMailStore } from "../../src/billing/mail-broker.ts";

const DOMAIN = "impex.dpdns.org";
const KEY = "xkeysib-" + "k".repeat(40);
const KEY_SHA = createHash("sha256").update(KEY).digest("hex");
const ACCOUNT = "765";
const SUBJECT_KEY = "s".repeat(64);
const ACK = "brevo-support-ticket-0001";

const NOW = Date.now();
function policy(operation: string, o: Partial<FreeQuotaPolicy> = {}): FreeQuotaPolicy {
  const now = NOW;
  return {
    service: "brevo", operation, account: ACCOUNT, pool: "brevo-daily", periodStart: now - 3_600_000, resetAt: now + 20 * 3_600_000,
    verifiedAt: now - 60_000, expiresAt: now + 3_600_000, allowance: 300, safetyBuffer: 20, perUserLimit: 10, zeroCost: true, noAutoCharge: true,
    source: "https://developers.brevo.com/reference/get-account", ...o,
  };
}
const both = (o: Partial<FreeQuotaPolicy> = {}) => [policy("send-email", o), policy("verify-email", o)];

interface Call { method: string; url: string; headers: Headers; body: Record<string, unknown> | undefined }
interface Script { smtp?: () => Response; senders?: () => Response; account?: () => Response; domain?: () => Response; throwSmtp?: boolean }
function brevo(script: Script = {}) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ method: init.method ?? "GET", url, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const json = (status: number, v: unknown) => new Response(JSON.stringify(v), { status });
    if (url.endsWith("/v3/account")) return script.account?.() ?? json(200, { user_id: 765, enterprise: false, relay: { enabled: true }, plan: [{ type: "free", creditsType: "sendLimit", credits: 250 }] });
    if (url.includes("/v3/senders/domains/")) return script.domain?.() ?? json(200, { domain: DOMAIN, verified: true, authenticated: true });
    if (url.endsWith("/v3/senders")) return script.senders?.() ?? json(201, { id: 7 });
    if (url.endsWith("/v3/smtp/email")) {
      if (script.throwSmtp) throw new Error("socket");
      return script.smtp?.() ?? json(201, { messageId: "<202612091200.12345@smtp-relay.mailin.fr>" });
    }
    return json(404, {});
  }) as unknown as typeof fetch;
  return { f, calls, smtp: () => calls.filter((c) => c.url.endsWith("/v3/smtp/email")), registrations: () => calls.filter((c) => c.url.endsWith("/v3/senders")) };
}
function make(o: { evidence?: FreeQuotaPolicy[]; script?: Script; headroom?: number; termsAck?: string | undefined; keySha256?: string; now?: () => number } = {}) {
  const b = brevo(o.script);
  const billing = new BillingFirewall(":memory:", () => o.evidence ?? both());
  const store = new MemoryMailStore();
  const broker = mailBroker({
    billing, subjectKey: SUBJECT_KEY, store, fetch: b.f, ...(o.now ? { now: o.now } : {}),
    brevo: { key: KEY, account: ACCOUNT, domain: DOMAIN, keySha256: o.keySha256 ?? KEY_SHA, headroom: o.headroom ?? 0, ...(o.termsAck === undefined && "termsAck" in o ? {} : { termsAck: o.termsAck ?? ACK }) },
  });
  return { ...b, billing, broker, store };
}
const body = (o: Record<string, unknown> = {}) => ({ from: `mary@${DOMAIN}`, to: ["bob@example.com"], subject: "Hi", text: "Hello", idempotencyKey: "impex-" + "b".repeat(32), user: "user-1", files: [], ...o });
let n = 0;
const fresh = (o: Record<string, unknown> = {}) => body({ idempotencyKey: "impex-" + (++n).toString(16).padStart(32, "0"), ...o });

test("nothing is sent unless the key matches its pin, the provider terms are confirmed, and evidence shows the free allowance within the 280 cap", async () => {
  assert.equal(MAX_BREVO_USABLE_PER_DAY, 280);
  const cases: [string, ReturnType<typeof make>][] = [
    ["wrong key pin", make({ keySha256: "0".repeat(64) })],
    ["no terms confirmation", make({ termsAck: undefined })],
    ["no evidence", make({ evidence: [] })],
    ["only the sign-up operation has evidence", make({ evidence: [policy("verify-email")] })],
    ["usable allowance above 280 (300 - 10)", make({ evidence: both({ safetyBuffer: 10 }) })],
    ["allowance above Brevo's 300", make({ evidence: both({ allowance: 400, safetyBuffer: 120 }) })],
  ];
  for (const [name, w] of cases) {
    assert.equal(w.broker.ready(), false, name);
    const r = await w.broker.send(fresh());
    assert.ok(r.status === 503 || r.status === 429, `${name}: ${r.status}`);
    assert.equal(w.calls.length, 0, `${name}: no provider call`);
  }
  assert.equal(make().broker.ready(), true);
});

test("one Brevo call: official v3/smtp/email shape, the account's own From and Reply-To, threading headers, attachments, key only in the header", async () => {
  const w = make();
  const files = [{ name: "a.pdf", type: "application/pdf", data: Buffer.from("PDF").toString("base64") }];
  const r = await w.broker.send(fresh({ inReplyTo: "orig@example.com", references: ["root@example.com"], files }));
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.body, { status: "sent", provider: "brevo", id: "202612091200.12345@smtp-relay.mailin.fr" });
  const call = w.smtp()[0]!;
  assert.equal(call.method, "POST");
  assert.equal(call.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(call.headers.get("api-key"), KEY);
  assert.equal(call.headers.get("authorization"), null);
  const b = call.body as Record<string, unknown>;
  assert.deepEqual(b.sender, { email: `mary@${DOMAIN}`, name: "mary" });
  assert.deepEqual(b.replyTo, { email: `mary@${DOMAIN}` });
  assert.deepEqual(b.to, [{ email: "bob@example.com" }]);
  assert.equal(b.subject, "Hi");
  assert.equal(b.textContent, "Hello");
  assert.equal(b.htmlContent, undefined);
  assert.deepEqual(b.headers, { "In-Reply-To": "<orig@example.com>", References: "<root@example.com> <orig@example.com>" });
  assert.deepEqual(b.attachment, [{ name: "a.pdf", content: files[0]!.data }]);
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test("the From address belongs to one account: no foreign domain, no role address, no taking another account's address, no second address", async () => {
  const w = make();
  for (const bad of [fresh({ from: "ceo@bank.test" }), fresh({ from: `postmaster@${DOMAIN}` }), fresh({ from: `noreply@${DOMAIN}` }), fresh({ from: `x@${DOMAIN}` }), fresh({ from: `Mary <mary@${DOMAIN}>` })]) {
    assert.equal((await w.broker.send(bad)).status, 400, JSON.stringify(bad.from));
  }
  assert.equal(w.calls.length, 0);
  assert.equal((await w.broker.send(fresh())).body.status, "sent");
  // user-2 may not send as user-1's address, and user-1 may not start sending as someone else's.
  const stolen = await w.broker.send(fresh({ user: "user-2" }));
  assert.equal(stolen.status, 400);
  assert.equal(stolen.body.status, "rejected");
  const second = await w.broker.send(fresh({ from: `mary2@${DOMAIN}` }));
  assert.equal(second.status, 400);
  assert.equal(w.smtp().length, 1);
  assert.equal((await w.broker.send(fresh({ user: "user-2", from: `jim.b@${DOMAIN}` }))).body.status, "sent");
});

test("injection, recipient and attachment limits are enforced again at the broker", async () => {
  const w = make();
  const f = (name: string, extra: Record<string, unknown> = {}) => ({ name, type: "text/plain", data: "QQ==", ...extra });
  const big = Buffer.alloc(4 * 1024 * 1024 + 1).toString("base64");
  const cases: Record<string, unknown>[] = [
    fresh({ subject: "a\r\nBcc: evil@x.test" }), fresh({ subject: "" }), fresh({ to: [] }), fresh({ to: Array(6).fill("a@b.test") }), fresh({ to: ["a@b.test\nbcc:c@d.test"] }),
    fresh({ to: ["Bob <a@b.test>"] }), fresh({ inReplyTo: "x@y.test>\r\nBcc: z@y.test" }), fresh({ inReplyTo: "has space@y.test" }), fresh({ idempotencyKey: "weak" }), fresh({ extra: 1 }),
    fresh({ bcc: ["a@b.test"] }), fresh({ files: [f("a.txt"), f("b.txt"), f("c.txt"), f("d.txt")] }), fresh({ files: [f("a.exe")] }), fresh({ files: [f("run.js")] }),
    fresh({ files: [f("a\r\nb.txt")] }), fresh({ files: [f("../x.txt")] }), fresh({ files: [f("a.html")] }), fresh({ files: [{ name: "big.pdf", type: "application/pdf", data: big }] }),
  ];
  for (const c of cases) assert.equal((await w.broker.send(c)).status, 400, JSON.stringify(c).slice(0, 90));
  assert.equal(w.calls.length, 0);
  assert.equal((await w.broker.send(fresh({ files: [f("notes.txt"), { name: "p.PNG", type: "image/png", data: "QQ==" }] }))).body.status, "sent");
});

test("provider failures: 401, 402 and 403 stop sending; 429 only pauses; 5xx and a lost answer are unknown and never sent again; 400 is rejected", async () => {
  const run = async (script: Script) => { const w = make({ script }); const r = await w.broker.send(fresh()); return { w, r }; };
  for (const status of [401, 402, 403]) {
    const { w, r } = await run({ smtp: () => new Response(JSON.stringify({ code: "unauthorized", message: "Key not found" }), { status }) });
    assert.equal(r.status, 503, `status ${status}`);
    assert.equal(r.body.status, "unavailable");
    assert.ok(!JSON.stringify(r.body).includes(KEY));
    assert.equal(w.broker.ready(), false, "halted");
    const again = await w.broker.send(fresh());
    assert.equal(again.status, 429);
    assert.equal(w.smtp().length, 1);
  }
  const limited = await run({ smtp: () => new Response("{}", { status: 429 }) });
  assert.equal(limited.r.status, 503);
  assert.equal(limited.w.broker.ready(), true, "a rate limit does not stop the service");
  const gateway = await run({ smtp: () => new Response("bad gateway", { status: 502 }) });
  assert.equal(gateway.r.body.status, "unknown");
  const lost = await run({ throwSmtp: true });
  assert.equal(lost.r.body.status, "unknown");
  const bad = await run({ smtp: () => new Response(JSON.stringify({ code: "invalid_parameter", message: "to is invalid" }), { status: 400 }) });
  assert.equal(bad.r.body.status, "rejected");
  assert.match(String(bad.r.body.reason), /to is invalid/);
});

test("a repeated idempotency key never sends twice: a finished send is answered from the record, a lost one stays unknown", async () => {
  const w = make();
  const first = await w.broker.send(body());
  const again = await w.broker.send(body());
  assert.deepEqual(again.body, first.body);
  assert.equal(w.smtp().length, 1);
  const lost = make({ script: { throwSmtp: true } });
  assert.equal((await lost.broker.send(body())).body.status, "unknown");
  const repeat = await lost.broker.send(body());
  assert.equal(repeat.body.status, "unknown");
  assert.equal(lost.smtp().length, 1, "no second attempt");
});

test("the global allowance is ONE pool with sign-up codes: 280 a day for both, a headroom stays for codes, a per-user cap applies", async () => {
  // Small numbers: allowance 30, buffer 2 (usable 28), per user 5, headroom 10 kept for sign-up codes.
  const w = make({ evidence: both({ allowance: 30, safetyBuffer: 2, perUserLimit: 5 }), headroom: 10 });
  for (let i = 0; i < 8; i++) assert.ok(w.billing.reserve({ service: "brevo", operation: "verify-email", account: ACCOUNT, user: `signup-${i}` }).allowed);
  let sent = 0;
  for (const user of ["u1", "u2", "u3", "u4"]) {
    for (let i = 0; i < 6; i++) {
      const r = await w.broker.send(fresh({ user, from: `${user}.name@${DOMAIN}` }));
      if (r.body.status === "sent") sent++;
    }
  }
  // 28 usable - 8 sign-up codes = 20; two first-time address registrations take 2; the 10 kept for codes stay untouched.
  assert.equal(sent, 8);
  const usage = w.billing.snapshot().allowances.find((a) => a.operation === "send-email")!;
  assert.equal(usage.remaining, 10);
  // Per user: u1 sent at most 5 even though the pool had room.
  const perUser = w.billing.snapshot().usage as { user: string; units: number; operation: string }[];
  assert.ok(perUser.filter((u) => u.operation === "send-email").every((u) => u.units <= 5));
  // The codes still have their headroom, and the combined total never passes 28.
  for (let i = 0; i < 10; i++) assert.ok(w.billing.reserve({ service: "brevo", operation: "verify-email", account: ACCOUNT, user: `later-${i}` }).allowed);
  assert.equal(w.billing.reserve({ service: "brevo", operation: "verify-email", account: ACCOUNT, user: "over" }).allowed, false);
  assert.equal(w.billing.snapshot().allowances[0]!.reserved, 28);
});

test("a fresh sender address is registered once through the API before its first mail; a sender Brevo still refuses leaves the draft unsent", async () => {
  const w = make();
  assert.equal((await w.broker.send(fresh())).body.status, "sent");
  assert.equal((await w.broker.send(fresh())).body.status, "sent");
  assert.equal(w.registrations().length, 1);
  assert.deepEqual(w.registrations()[0]!.body, { email: `mary@${DOMAIN}`, name: "mary" });
  assert.ok(w.calls.findIndex((c) => c.url.endsWith("/v3/senders")) < w.calls.findIndex((c) => c.url.endsWith("/v3/smtp/email")));

  const refused = make({ script: { smtp: () => new Response(JSON.stringify({ code: "invalid_parameter", message: "Sender is not valid or not activated" }), { status: 400 }) } });
  const r = await refused.broker.send(fresh());
  assert.equal(r.body.status, "unavailable");
  assert.match(String(r.body.reason), /being activated|activat/i);
  const retry = await refused.broker.send(fresh());
  assert.equal(retry.body.status, "unavailable");
  assert.equal(refused.smtp().length, 1, "no hammering Brevo while the address is pending");
});

test("it refuses to send when Brevo's account is not the free plan, the key's account is another one, credits are nearly used, or the domain is not authenticated", async () => {
  const account = (o: Record<string, unknown>) => () => new Response(JSON.stringify({ user_id: 765, enterprise: false, relay: { enabled: true }, plan: [{ type: "free", creditsType: "sendLimit", credits: 250 }], ...o }), { status: 200 });
  const cases: [string, Script][] = [
    ["paid plan", { account: account({ plan: [{ type: "payAsYouGo", creditsType: "sendLimit", credits: 250 }] }) }],
    ["other account", { account: account({ user_id: 999 }) }],
    ["enterprise", { account: account({ enterprise: true }) }],
    ["credits at the safety buffer", { account: account({ plan: [{ type: "free", creditsType: "sendLimit", credits: 20 }] }) }],
    ["account call fails", { account: () => new Response("{}", { status: 500 }) }],
    ["domain not authenticated", { domain: () => new Response(JSON.stringify({ domain: DOMAIN, verified: true, authenticated: false }), { status: 200 }) }],
    ["domain unknown", { domain: () => new Response("{}", { status: 404 }) }],
  ];
  for (const [name, script] of cases) {
    const w = make({ script });
    const r = await w.broker.send(fresh());
    assert.equal(r.status, 503, name);
    assert.equal(w.smtp().length, 0, name);
  }
});

test("the broker serves one send at a time and a bounded queue", async () => {
  let open = 0, peak = 0;
  const b = brevo();
  const f = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/v3/smtp/email")) { open++; peak = Math.max(peak, open); await new Promise((r) => setTimeout(r, 5)); open--; }
    return b.f(url as never, init);
  }) as unknown as typeof fetch;
  const billing = new BillingFirewall(":memory:", () => both({ perUserLimit: 100 }));
  const broker = mailBroker({ billing, subjectKey: SUBJECT_KEY, store: new MemoryMailStore(), fetch: f, brevo: { key: KEY, account: ACCOUNT, domain: DOMAIN, keySha256: KEY_SHA, headroom: 0, termsAck: ACK } });
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) => broker.send(fresh({ user: `p${i}`, from: `person${i}@${DOMAIN}` }))));
  assert.ok(results.every((r) => r.body.status === "sent"));
  assert.equal(peak, 1);
});
