// The Saunders workflow end to end, in dry run, on mocks only (ADR-0214 / directive section 19): find retailers from a
// permitted source, validate and de-duplicate them, keep the owner's excluded domains out, respect consent and
// unsubscribes, hold at the daily limit, refuse an unapproved template, and prove nothing real is ever sent.
// MOCKED: the lead source and the marketing provider are in-process fakes. Nothing here touches a network, Brevo or a
// real address (every address is on example.com / .test). Live behaviour of Saunders is NOT verified by this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBusinessOs, type BusinessOs } from "../../../src/business-os/index.ts";
import { setupSaunders } from "../../../src/business-os/saunders.ts";
import { Marketing, MockMarketing, fingerprint } from "../../../src/business-os/marketing.ts";
import { Leads, mockLeadSource, type LeadCandidate } from "../../../src/business-os/leads.ts";
import { OWNER, T0, clock, tmp } from "./kit.ts";

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

function saunders(opts: { mode?: "advisory" | "approval" | "autonomous"; approve?: boolean; limit?: number; historical?: boolean } = {}) {
  const clk = clock(T0);
  const os: BusinessOs = createBusinessOs({ dataDir: tmp(), now: clk.now });
  setupSaunders(os);
  const mock = new MockMarketing();
  mock.template = { ...mock.template, id: 4, sender: { name: "Saunders Wholesale", email: "sales@saunders.example.com" } };
  os.registry.update("saunders", {
    enabled: true, mode: opts.mode ?? "autonomous",
    permissions: { "leads.discover": true, "crm.write": true, "marketing.import": true, "marketing.send": true },
    data: { historicalAuthorized: opts.historical ?? false },
    marketing: { provider: "mock", templateCampaignId: 4, ...(opts.approve === false ? {} : { approvedFingerprint: fingerprint(mock.template) }), ...(opts.limit ? { dailyLimit: opts.limit, reserveForCustomers: 0 } : { reserveForCustomers: 0 }) },
  } as never, OWNER);
  const ctx = os.open("saunders");
  const notes: string[] = [];
  const marketing = new Marketing(ctx, { provider: mock, policy: os.policy, notify: (t) => notes.push(t) });
  return { os, ctx, mock, marketing, leads: new Leads(ctx), clk, notes };
}

const retailer = (i: number, over: Partial<LeadCandidate> = {}): LeadCandidate => ({
  name: `Harbor Linen Shop ${i}`, website: `https://harborlinen${i}.example.com`, email: `buyer@harborlinen${i}.example.com`, phone: `212555${String(2000 + i).slice(-4)}`,
  city: "New York", state: "NY", description: "Independent linen and bedding store; buys sheet sets wholesale for two locations.",
  evidence: [`https://harborlinen${i}.example.com/about`, "retail directory listing"], verified: true, ...over,
});

test("Saunders starts safe: off, advisory, dry run, no permissions, $0, with the owner's two excluded domains", () => {
  const os = createBusinessOs({ dataDir: tmp(), now: () => T0 });
  const p = setupSaunders(os);
  assert.equal(p.enabled, false);
  assert.equal(p.mode, "advisory");
  assert.equal(p.dryRun, true);
  assert.deepEqual(p.permissions, {});
  assert.deepEqual([...p.data.excludeDomains].sort(), ["countryclubwholesale.com", "mustanggrp.com"]);
});

test("lead discovery: valid retailers kept, duplicates and excluded domains dropped, junk disqualified, none emailed", async () => {
  const s = saunders();
  const source = mockLeadSource([
    retailer(1), retailer(2),
    retailer(1, { phone: "2125559999" }),                                                  // same website and email as #1: a duplicate
    retailer(3, { website: "https://countryclubwholesale.com", email: "buyer@countryclubwholesale.com", name: "Country Club Wholesale" }), // excluded domain
    retailer(4, { website: "https://mustanggrp.com/shop", email: "x@mustanggrp.com", name: "Mustang Group Linens" }),                       // excluded domain
    retailer(5, { name: "Lucky Casino Bedding", description: "casino hotel bedding supplier", evidence: ["https://harborlinen5.example.com/x"] }), // negative keyword
    { name: "Mystery Inc", description: "", verified: false, evidence: [] },                                              // nothing to verify
  ]);
  const r = await s.leads.discover([source], T0);
  assert.equal(r.found, 7);
  assert.equal(r.stored, 2, `kept: ${JSON.stringify(r)}`);
  assert.ok(r.duplicates >= 3, "the repeat and the two excluded domains are known, not new");
  const kept = s.leads.list({ status: "new" });
  assert.deepEqual(kept.map((p) => p.name).sort(), ["Harbor Linen Shop 1", "Harbor Linen Shop 2"]);
  assert.ok(kept.every((p) => p.evidence.length > 0), "every kept lead carries its evidence");
  // A researched prospect is not a customer: never a marketing recipient.
  assert.equal(s.ctx.crm.find({ email: "buyer@harborlinen1.example.com" }), undefined);
  // Running the same search again finds nothing new: no re-adding.
  const again = await s.leads.discover([mockLeadSource([retailer(1), retailer(2)])], T0 + 1000);
  assert.equal(again.stored, 0);
  assert.equal(s.mock.sent.length, 0);
});

test("a source that fails is reported, not hidden, and does not stop the others", async () => {
  const s = saunders();
  const broken = { name: "broken-directory", calls: [] as unknown[], async find(): Promise<LeadCandidate[]> { throw new Error("503"); } };
  const r = await s.leads.discover([broken, mockLeadSource([retailer(7)], "good")], T0);
  assert.deepEqual(r.sourcesFailed, ["broken-directory"]);
  assert.equal(r.stored, 1);
});

test("dry run: a live provider is refused outright and nothing is created, listed or sent", async () => {
  const s = saunders();
  const calls: string[] = [];
  const spy = new Proxy(new MockMarketing(), { get(t, k, rcv) { const v = Reflect.get(t, k, rcv); if (typeof v === "function" && k !== "account") return (...a: unknown[]) => { calls.push(String(k)); return v.apply(t, a); }; return k === "live" ? true : v; } });
  const live = new Marketing(s.ctx, { provider: spy, policy: s.os.policy });
  s.ctx.crm.addSignup({ email: "ann@retail.example.com", name: "Ann", at: T0 - 5 * 86_400_000, source: "form", optIn: true }, T0);
  const out = await live.dispatch({ audience: all(s), label: "A", now: T0 });
  assert.equal(out.status, "refused");
  assert.match(String((out as { reason?: string }).reason), /dry run/);
  assert.deepEqual(calls, [], "no provider call of any kind was made");
});

test("campaign gates: no approved template, then consent, unsubscribes, excluded domains and the daily limit", async () => {
  // 1. the owner has not approved a template: nothing goes
  const noTemplate = saunders({ approve: false });
  noTemplate.ctx.crm.addSignup({ email: "ann@retail.example.com", name: "Ann", at: T0 - 86_400_000 * 3, source: "form", optIn: true }, T0);
  const first = await noTemplate.marketing.dispatch({ audience: all(noTemplate), label: "A", now: T0 });
  assert.equal(first.status, "refused");
  assert.match(String((first as { reason?: string }).reason), /No template campaign has been approved/);
  assert.equal(noTemplate.mock.sent.length, 0);

  // 2. approved template, mixed audience, a limit of 3
  const s = saunders({ limit: 3 });
  const ago = (d: number) => T0 - d * 86_400_000;
  s.ctx.crm.addSignup({ email: "opt1@retail.example.com", name: "Opt One", at: ago(9), source: "form", optIn: true }, T0);
  s.ctx.crm.addSignup({ email: "opt2@retail.example.com", name: "Opt Two", at: ago(8), source: "form", optIn: true }, T0);
  s.ctx.crm.addSignup({ email: "opt3@retail.example.com", name: "Opt Three", at: ago(7), source: "form", optIn: true }, T0);
  s.ctx.crm.addSignup({ email: "opt4@retail.example.com", name: "Opt Four", at: ago(6), source: "form", optIn: true }, T0);
  s.ctx.crm.addSignup({ email: "old@retail.example.com", name: "Historical", at: ago(400), source: "import" }, T0);       // historical, not authorized
  s.ctx.crm.addSignup({ email: "gone@retail.example.com", name: "Unsubscribed", at: ago(5), source: "form", optIn: true }, T0);
  s.ctx.crm.suppress("gone@retail.example.com", "unsubscribed", T0);
  s.ctx.crm.addSignup({ email: "dee@countryclubwholesale.com", name: "Dee", at: ago(4), source: "form", optIn: true }, T0);   // excluded domain
  s.mock.blocklist.add("opt3@retail.example.com");                                                                                 // unsubscribed at the provider
  const out = await s.marketing.dispatch({ audience: all(s), label: "A", now: T0 });
  assert.equal(out.status, "sent", JSON.stringify(out));
  const sentTo = s.mock.allSent;
  assert.ok(!sentTo.includes("old@retail.example.com"), "historical contact, not authorized by the owner");
  assert.ok(!sentTo.includes("gone@retail.example.com"), "unsubscribed");
  assert.ok(!sentTo.includes("dee@countryclubwholesale.com"), "excluded domain");
  assert.ok(!sentTo.includes("opt3@retail.example.com"), "blocked at the provider");
  assert.ok(sentTo.length <= 3, `daily limit of 3 held: sent ${sentTo.length}`);
  // The provider's block list is applied after the first three eligible people are picked, so the blocked one used a slot:
  // fewer sent than the limit, never more (conservative; the unused slot is not carried over).
  assert.deepEqual([...sentTo].sort(), ["opt1@retail.example.com", "opt2@retail.example.com"]);
  // a second run the same day sends nothing more (once-only per day and label, and the day has its campaign)
  const again = await s.marketing.dispatch({ audience: all(s), label: "A", now: T0 + 1000 });
  assert.notEqual(again.status, "sent");
  assert.equal(s.mock.allSent.length, 2);
  assert.equal(s.marketing.sentToday(day(T0)), 2);
});

test("a template changed after approval is not sent", async () => {
  const s = saunders();
  s.ctx.crm.addSignup({ email: "ann@retail.example.com", name: "Ann", at: T0 - 86_400_000 * 3, source: "form", optIn: true }, T0);
  s.mock.template = { ...s.mock.template, subject: "FINAL SALE, act now" };
  const out = await s.marketing.dispatch({ audience: all(s), label: "A", now: T0 });
  assert.equal(out.status, "refused");
  assert.match(String((out as { reason?: string }).reason), /not the one the owner approved/);
  assert.equal(s.mock.sent.length, 0);
});

test("approval mode: the send waits for the owner and nothing goes before it", async () => {
  const s = saunders({ mode: "approval" });
  s.ctx.crm.addSignup({ email: "ann@retail.example.com", name: "Ann", at: T0 - 86_400_000 * 3, source: "form", optIn: true }, T0);
  const out = await s.marketing.dispatch({ audience: all(s), label: "A", now: T0 });
  assert.equal(out.status, "needs_approval", JSON.stringify(out));
  assert.equal(s.mock.sent.length, 0);
});

test("switched off (as Saunders ships): the policy refuses and nothing goes", async () => {
  const os = createBusinessOs({ dataDir: tmp(), now: () => T0 });
  setupSaunders(os);
  const ctx = os.open("saunders");
  const mock = new MockMarketing();
  ctx.crm.addSignup({ email: "ann@retail.example.com", name: "Ann", at: T0 - 86_400_000 * 3, source: "form", optIn: true }, T0);
  const marketing = new Marketing(ctx, { provider: mock, policy: os.policy });
  const out = await marketing.dispatch({ audience: all({ ctx } as never), label: "A", now: T0 });
  assert.equal(out.status, "refused");
  assert.equal(mock.sent.length, 0);
});

function all(s: { ctx: { crm: { customers: () => unknown[] } } }) {
  return s.ctx.crm.customers() as never;
}
