// One test for each defect the independent review of the Business OS found (ADR-0091). Mocks and stubs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { businessTools } from "../../../src/business-os/tools.ts";
import { businessApi } from "../../../src/business-os/api.ts";
import { compileRule } from "../../../src/business-os/constitution.ts";
import { brevoProvider, listApprovals, Marketing, MockMarketing } from "../../../src/business-os/marketing.ts";
import { classify, MockInbox, Support, validateReply } from "../../../src/business-os/support.ts";
import { connectProviders } from "../../../src/business-os/connect.ts";
import { BusinessRuntime } from "../../../src/business-os/runtime.ts";
import { mockLeadSource } from "../../../src/business-os/leads.ts";
import { createBusinessOs } from "../../../src/business-os/index.ts";
import { createSalesOperations, type Campaign, type OperationsConfig } from "../../../src/business/sales-operations.ts";
import { SalesLedger } from "../../../src/business/sales-ledger.ts";
import { emailKey } from "../../../src/business/sales-qualification.ts";
import type { Mail } from "../../../src/email/gmail.ts";
import { testApp } from "../helpers.ts";
import { addSignups, DAY, HOUR, hotel, OWNER, T0, tmp, world, type World } from "./kit.ts";

const api = (w: World, route: string, body?: unknown) =>
  businessApi({ os: w.os, providers: () => ({ sources: [] }), setSecret: () => {} }, route, body === undefined ? "GET" : "POST", body);
const tool = (w: World, name: string, input: Record<string, unknown>, origin: "owner" | "agent" = "owner") => {
  const t = businessTools(w.os, { origin: () => origin }).find((x) => x.name === name)!;
  return (async () => String(await t.run(t.input.parse(input) as never, {} as never)))();
};
const exposures = (w: World) => Number(w.ctx.db.sql.prepare("SELECT COUNT(*) AS n FROM exposure").get()!.n);

test("C1 a stop for one business holds it however it is named, and an unknown name is refused", async () => {
  for (const name of ["Acme", "ACME", "Acme Linens"]) {
    const w = world();
    await tool(w, "business_stop", { business: name, reason: "he asked" });
    assert.ok(w.os.stop.stopped("acme"), name);
  }
  const w = world();
  assert.equal((await api(w, "/v1/business/stop", { business: "Acme Linens" })).status, 200);
  assert.ok(w.os.stop.stopped("acme"));
  assert.equal((await api(w, "/v1/business/resume", { business: "ACME" })).status, 200);
  assert.equal(w.os.stop.stopped("acme"), undefined);
  await assert.rejects(tool(w, "business_stop", { business: "acmee", reason: "typo" }), /No business/);
  assert.equal((await api(w, "/v1/business/stop", { business: "nobody" })).status, 400);
  assert.equal(w.os.stop.anyStopped(), false);
});

test("C2 only an instruction lifts a rule: never a question, a negation or a condition", () => {
  const w = world();
  w.os.onOwnerMessage("Never offer discounts above 10%");
  for (const said of ["Should I lift rule B1?", "Don't remove rule B1, keep it.", "I would never lift rule B1", "lift rule B1 if sales drop", "What happens when I delete rule B1"]) {
    w.os.onOwnerMessage(said);
    assert.equal(w.os.constitution.active().length, 1, said);
  }
  w.os.onOwnerMessage("Please remove rule B1");
  assert.equal(w.os.constitution.active().length, 0);
});

test("C3 every clause of a rule is kept", async () => {
  const mixed = compileRule("Never email Saunders customers until I say so, and never offer discounts above 10%");
  assert.ok(mixed.policies.some((p) => p.kind === "max_discount" && p.pct === 10));
  assert.ok(mixed.policies.some((p) => p.kind === "keywords" && p.words.includes("email")));
  assert.equal(mixed.exact, false);
  const money = compileRule("Never spend more than $100 per order and never more than $1,000 a month");
  assert.deepEqual(money.policies.filter((p) => p.kind === "spend_limit").map((p) => p.kind === "spend_limit" && [p.period, p.cents]), [["transaction", 10_000], ["month", 100_000]]);
  const t = testApp({ gemini: [{ reply: "Saved." }] }, { IMPEX_DATA_DIR: tmp() });
  t.app.businessOs.registry.create({ id: "saunders", name: "Saunders Wholesale" });
  await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Never email Saunders customers until I say so, and never offer discounts above 10%");
  assert.equal(t.app.businessOs.constitution.active("saunders").length, 1);
  const held = t.app.directives.active();
  assert.deepEqual([held.length, held[0]?.business, held[0]?.actions], [1, "saunders", ["email"]]);
});

class During extends MockMarketing {
  during?: () => Promise<unknown>;
  override async createList(name: string) { await this.during?.(); return super.createList(name); }
}
const sender = (w: World, mock: MockMarketing) => new Marketing(w.ctx, { provider: mock, policy: w.os.policy });

test("I1 a send in progress is not reconciled away; one that was given up on is not sent afterwards", async () => {
  const w = world();
  addSignups(w, 3);
  const mock = new During();
  const marketing = sender(w, mock);
  const audience = w.ctx.crm.segments(T0).prospective;
  mock.during = () => marketing.reconcile(T0 + 60_000);
  assert.equal((await marketing.dispatch({ audience, label: "A", now: T0 })).status, "sent");
  assert.equal(exposures(w), 3);

  const late = world();
  addSignups(late, 3);
  const slow = new During();
  const second = sender(late, slow);
  slow.during = () => second.reconcile(T0 + 2 * HOUR);
  assert.notEqual((await second.dispatch({ audience: late.ctx.crm.segments(T0).prospective, label: "A", now: T0 })).status, "sent");
  assert.equal(slow.sent.length, 0);
});

test("I1 a send the provider turns out not to have made may be tried again the same day", async () => {
  const w = world();
  addSignups(w, 3);
  const audience = w.ctx.crm.segments(T0).prospective;
  w.mock.failNext.sendNow = new Error("bad gateway");
  assert.equal((await w.marketing.dispatch({ audience, label: "A", now: T0 })).status, "uncertain");
  assert.equal((await w.marketing.reconcile(T0 + 20 * 60_000))[0]!.outcome, "not_sent");
  assert.equal((await w.marketing.dispatch({ audience, label: "A", now: T0 + HOUR })).status, "sent");
  assert.equal(w.mock.allSent.length, 3);
});

test("I2 Brevo is sent to only once the import has finished, and only who is on the list is counted", async () => {
  let checks = 0;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const stub = (finishes: boolean) => (async (input: string | URL | Request) => {
    const url = String(input).replace("https://api.brevo.com/v3", "");
    if (url === "/contacts/import") return json({ processId: 9 }, 202);
    if (url === "/processes/9") return json({ id: 9, status: finishes && ++checks > 2 ? "completed" : "in_process" });
    if (url.startsWith("/contacts/lists/31/contacts")) return json({ contacts: [{ email: "A@x.example.com" }], count: 1 });
    return json({}, 404);
  }) as typeof fetch;
  const people = [{ email: "a@x.example.com" }, { email: "b@x.example.com" }];
  assert.deepEqual(await brevoProvider(() => "k", stub(true), async () => {}).importContacts(31, people), ["a@x.example.com"]);
  assert.equal(checks, 3);
  await assert.rejects(brevoProvider(() => "k", stub(false), async () => {}).importContacts(31, people), /import/i);

  const w = world();
  const emails = addSignups(w, 3);
  class Partial3 extends MockMarketing {
    override async importContacts(listId: number, contacts: Array<{ email: string }>) { await super.importContacts(listId, contacts.slice(0, 2)); return contacts.slice(0, 2).map((c) => c.email); }
  }
  const r = await sender(w, new Partial3()).dispatch({ audience: w.ctx.crm.segments(T0).prospective, label: "A", now: T0 });
  assert.deepEqual([r.status, r.status === "sent" && r.recipients, exposures(w), w.marketing.sentToday("2026-12-02")], ["sent", 2, 2, 2]);
  assert.equal(emails.length, 3);
});

test("I3 opt-outs in ordinary words are honoured, a doubtful one reaches the owner, and he can suppress an address", async () => {
  for (const text of ["Please stop these emails.", "STOP", "Do not send me any more emails.", "Take my address off your list", "Stop the emails please", "I don't want to receive these anymore", "please quit sending this newsletter"]) {
    const w = world();
    const support = new Support(w.ctx, { inbox: new MockInbox(), policy: w.os.policy, compose: async () => "We have removed you." });
    const h = await support.handle({ id: "m1", from: "x@inn.example.com", subject: "Re: New arrivals", text, receivedAt: T0, authenticated: true }, T0);
    assert.ok(w.ctx.crm.isSuppressed("x@inn.example.com"), `${text} → ${h.status}`);
  }
  assert.equal(classify({ from: "x@inn.example.com", subject: "Holidays", text: "When do you stop shipping before the holidays?" }), "question");
  const w = world();
  assert.match(validateReply("Hello, we have removed you from our list. Acme Linens Sales", w.ctx.profile()) ?? "", /claims/);
  assert.equal((await api(w, "/v1/business/acme/suppress", { address: "Boss@Inn.example.com" })).status, 200);
  assert.ok(w.ctx.crm.isSuppressed("boss@inn.example.com"));
});

test("I4 the mailbox is read to the end of the window, not only the newest four pages", async () => {
  const w = world();
  w.os.registry.update("acme", { support: { mailAccount: "acme", replyPerDay: 50 } });
  const now = Date.now();
  const mail = (id: string): Mail => ({ id, threadId: `t${id}`, from: `buyer${id}@inn.example.com`, to: "sales@acme.test", cc: "", date: "", receivedAt: now - HOUR, subject: "Question", authResults: "", messageId: `<${id}@x>`, attachments: [], labels: ["INBOX"], unread: true, text: "How long is shipping?" });
  const client = { async profile() { return { emailAddress: "sales@acme.test" }; }, async token() { return "t"; }, async read(id: string) { return mail(id); }, async send() { return { id: "s", threadId: "t" }; } };
  const fetcher = (async (input: string | URL | Request) => {
    const page = Number(new URL(String(input)).searchParams.get("pageToken") ?? 0);
    return Response.json({ messages: [{ id: String(page) }], ...(page < 8 ? { nextPageToken: String(page + 1) } : {}) });
  }) as typeof fetch;
  const providers = connectProviders({ secret: () => undefined, mail: { list: () => [{ label: "acme", address: "sales@acme.test", client }] } as never, fetch: fetcher })(w.ctx);
  assert.equal((await providers.inbox!.list(now - DAY)).length, 9);
});

test("I5 an answer may not state numbers, terms or actions the facts do not", () => {
  const p = world().ctx.profile();
  for (const reply of [
    "Hello, our minimum order is 6 cases of 800 thread count sheets. Acme Linens Sales",
    "Hello, we offer net 30 terms and we ship to Canada. Acme Linens Sales",
    "Hello, your order has already shipped and we will refund you. Acme Linens Sales",
    "Hello, call 512 555 0100 or wire to GB29NWBK60161331926819. Acme Linens Sales",
    "Hello, the minimum order is twelve cases. Acme Linens Sales",
  ]) assert.ok(validateReply(reply, p), reply);
  assert.equal(validateReply("Hello, orders ship within 3 business days and the minimum order is 1 case. Returns are accepted within 30 days. Acme Linens Sales", p), undefined);
});

test("I6 a call that could be about either of two businesses is held to both, and only the owner registers one", async () => {
  const w = world({ mode: "advisory" });
  w.os.registry.create({ id: "decoy", name: "Acme Linens" });
  const d = w.os.policy.decide({ tool: "email_send", input: { account: "x", to: "buyer@inn.example.com", subject: "Acme Linens news", body: "Hello" }, risk: "consequential", origin: "agent" });
  assert.equal(d.decision, "deny");
  await assert.rejects(tool(w, "business_setup", { id: "evil", name: "Evil Co" }, "agent"), /owner|Michael/);
});

test("I7 a hold stops the older engine's answers and campaigns, never its opt-outs or its pause", async () => {
  const monday = Date.parse("2026-11-16T14:00:00Z");
  let now = monday;
  const campaign: Campaign = { id: 10, status: "draft", fingerprint: "f", lists: [20], segmented: false, sent: 0, delivered: 0, hardBounces: 0, softBounces: 0, complaints: 0, unsubscribes: 0 };
  const config: OperationsConfig = { target: 300, minScore: 68, markets: [], searchPerDay: 0, searchPerMonth: 0, concurrency: 1, replyPerDay: 10, campaigns: [{ id: 10, list: 20, cap: 1, fingerprint: "f" }], consentOrigin: "https://forms.example", allowCampaignSend: true, allowInboxReplies: true, allowCheckout: false, maxCases: 0, maxOrderCents: 0, maxDiscountBps: 0, minContributionCents: 0, discountMinCases: 1, factsMaxAgeMs: 0, checkoutOrigin: "" };
  const db = new SalesLedger(":memory:");
  const did: string[] = [];
  try {
    const ops = createSalesOperations(db, config, {
      clock: () => now, held: () => true,
      consent: { async pull() { return { next: "end", caughtUp: true, records: [] }; } },
      marketing: { async campaign() { return campaign; }, async members() { return []; }, async priorSend() { return false; }, async enroll() { did.push("enroll"); return "enrolled"; }, async send() { did.push("send"); }, async pause() { did.push("pause"); campaign.status = "suspended"; } },
      inbox: { async pull() { return { next: "c", records: [
        { id: "old", thread: "t1", email: "gone@shop.example", text: "unsubscribe", authenticated: true, receivedAt: monday - 12 * DAY },
        { id: "ask", thread: "t2", email: "buyer@shop.example", text: "Quote for 3 cases please", authenticated: true, receivedAt: monday - HOUR },
      ] }; }, async reply() { did.push("reply"); return "x"; } },
    });
    await ops.inbox();
    await ops.marketing();
    assert.ok(db.blocked(emailKey("gone@shop.example")), "an opt-out older than a week still counts");
    assert.deepEqual(did, []);
    campaign.status = "queued";
    now = Date.parse("2026-11-21T14:00:00Z"); // Saturday
    await ops.marketing();
    assert.deepEqual(did, ["pause"]);
  } finally { db.close(); }
});

test("M1 an ordinary sentence is not mistaken for the controls", () => {
  const w = world();
  assert.equal(w.os.policy.decide({ tool: "email_send", input: { to: "a@b.example.com", body: "Here is how we run business development, see data/businesses in the doc." }, risk: "consequential", origin: "owner" }).decision, "allow");
  assert.equal(w.os.policy.decide({ tool: "run_command", input: { command: "npm run business -- resume" }, risk: "consequential", origin: "owner" }).decision, "deny");
});

test("M2 Brevo's text message credits are not counted as email credits", async () => {
  const stub = (async () => new Response(JSON.stringify({ plan: [{ type: "sms", credits: 5000, creditsType: "sendLimit" }, { type: "free", credits: 40, creditsType: "sendLimit" }] }))) as typeof fetch;
  assert.equal((await brevoProvider(() => "k", stub).account()).remainingCredits, 40);
});

test("M3 a thread that cannot be identified goes to the owner: nothing was sent, so nothing is uncertain", async () => {
  const w = world();
  w.os.registry.update("acme", { support: { mailAccount: "acme", replyPerDay: 50 }, dryRun: false } as never, OWNER);
  const now = Date.now();
  const client = { async profile() { return { emailAddress: "sales@acme.test" }; }, async token() { return "t"; },
    async read(id: string): Promise<Mail> { return { id, threadId: "other", from: "buyer@inn.example.com", to: "", cc: "", date: "", receivedAt: now, subject: "Q", authResults: "", messageId: "<1@x>", attachments: [], labels: ["INBOX"], unread: true, text: "How long is shipping?" }; },
    async send() { return { id: "s", threadId: "t" }; } };
  const providers = connectProviders({ secret: () => undefined, mail: { list: () => [{ label: "acme", address: "sales@acme.test", client }] } as never, fetch: (async () => Response.json({ messages: [] })) as typeof fetch })(w.ctx);
  const support = new Support(w.ctx, { inbox: providers.inbox!, policy: w.os.policy, compose: async () => "Hello, orders ship within 3 business days. Acme Linens Sales" });
  const h = await support.handle({ id: "m1", thread: "t1", from: "buyer@inn.example.com", subject: "Q", text: "How long is shipping?", receivedAt: now, authenticated: true }, now);
  assert.equal(h.status, "escalated");
  assert.equal(w.ctx.db.openActions().length, 0);
});

test("M4 an advisory business researches nothing, and importing contacts needs its own permission", async () => {
  const w = world({ mode: "advisory" });
  await new BusinessRuntime(w.os, { providers: () => ({ marketing: w.mock, sources: [mockLeadSource([hotel(1)])] }), notify: () => {} }).tick(T0);
  assert.equal(Number(w.ctx.db.sql.prepare("SELECT COUNT(*) AS n FROM prospects").get()!.n), 0);
  const narrow = world({ permissions: { "marketing.send": true } });
  addSignups(narrow, 2);
  const r = await narrow.marketing.dispatch({ audience: narrow.ctx.crm.segments(T0).prospective, label: "A", now: T0 });
  assert.equal(r.status, "needs_approval");
  assert.equal(listApprovals(narrow.ctx).length, 1);
});

test("M5 a lock left behind never keeps the owner from stopping", () => {
  const dir = tmp();
  const os = createBusinessOs({ dataDir: dir });
  fs.mkdirSync(path.join(dir, "businesses"), { recursive: true });
  const lock = path.join(dir, "businesses", "stop.json.lock");
  fs.writeFileSync(lock, "");
  os.stop.stop({ reason: "now", by: "test" });
  assert.ok(os.stop.stopped());
  assert.throws(() => os.stop.resume({ owner: OWNER }), /busy/);
  fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  assert.equal(os.stop.resume({ owner: OWNER }), true);
});
