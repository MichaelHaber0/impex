// Leads, campaigns and the alternating daily cycle (ADR-0091), all on mocks: nothing here can reach a real person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreLead, mockLeadSource } from "../../../src/business-os/leads.ts";
import { brevoProvider, decideApproval, fingerprint, listApprovals, MockMarketing, Marketing } from "../../../src/business-os/marketing.ts";
import { Cycle, type OrderFeed } from "../../../src/business-os/workflow.ts";
import { addSignups, DAY, hotel, OWNER, T0, world } from "./kit.ts";

test("leads: score = relevance + potential + product fit + evidence + what past buyers taught; negatives disqualify", () => {
  const w = world();
  const p = w.ctx.profile();
  const good = scoreLead(hotel(1), p);
  assert.equal(good.segment, "hotels");
  assert.deepEqual(good.parts, { relevance: 32, potential: 20, fit: 10, evidence: 20, learned: 0 });
  assert.equal(good.score, 82);
  assert.match(scoreLead(hotel(2, { description: "Hotel and casino" }), p).disqualified ?? "", /casino/);
  assert.match(scoreLead(hotel(3, { name: "Joe's Tacos", description: "Taco truck" }), p).disqualified ?? "", /no target segment/);
  const weak = scoreLead(hotel(4, { description: "A small inn.", verified: false, evidence: [], email: undefined, phone: undefined, website: undefined }), p);
  assert.ok(weak.score < 50);
  assert.equal(scoreLead(hotel(5), p, { states: { TX: 9, CA: 1 }, segments: {} }).parts.learned, 10);
});

test("leads: stored once, never padded, never above the day's target; duplicates of customers, prospects and suppressed are skipped", async () => {
  const w = world();
  w.ctx.crm.recordOrder({ ref: "o1", at: T0 - DAY, status: "delivered", totalCents: 5000, items: [], email: "gm@lonestar1.example.com" }, "store", T0);
  w.ctx.crm.suppress("domain:lonestar2.example.com", "owner", T0);
  const source = mockLeadSource([hotel(1), hotel(2), hotel(3), hotel(3, { email: "other@lonestar3.example.com" }), hotel(4, { description: "Hotel and casino" }), hotel(5, { description: "A small inn.", verified: false, evidence: [] }), hotel(6)]);
  const r = await w.leads.discover([source], T0);
  assert.equal(r.found, 7);
  assert.equal(r.stored, 2, "hotel 3 and hotel 6");
  assert.equal(r.duplicates, 3, "a customer, a suppressed domain, and the same business twice");
  assert.equal(r.disqualified, 1);
  assert.equal(r.belowScore, 1);
  assert.deepEqual(w.leads.list({ status: "new" }).map((p) => p.name).sort(), ["Lone Star Hotel 3", "Lone Star Hotel 6"]);
  assert.equal(w.leads.list({ status: "new" })[0]!.verification, "verified");
  const again = await w.leads.discover([mockLeadSource([hotel(3), hotel(6), hotel(4, { description: "Hotel and casino" })])], T0 + DAY);
  assert.equal(again.stored, 0);
  assert.equal(again.duplicates, 3, "a disqualified business is not judged again either");
  // The cap.
  const capped = world({ id: "bolt" });
  capped.os.registry.update("bolt", { leads: { targetPerDay: 5 } } as never);
  const many = await capped.leads.discover([mockLeadSource(Array.from({ length: 40 }, (_, i) => hotel(100 + i)))], T0);
  assert.equal(many.stored, 5);
  assert.equal(capped.leads.list({ status: "new" }).length, 5);
  // A failing source is reported, and the others still run.
  const flaky = { name: "flaky", find: async () => { throw new Error("503"); } };
  const mixed = await capped.leads.discover([flaky, mockLeadSource([hotel(900)])], T0 + DAY);
  assert.deepEqual(mixed.sourcesFailed, ["flaky"]);
  assert.equal(mixed.stored, 1);
});

test("leads: a researched prospect is never a campaign recipient; it becomes an acquisition opportunity", async () => {
  const w = world();
  await w.leads.discover([mockLeadSource([hotel(1), hotel(2)])], T0);
  assert.equal(w.ctx.crm.customers().length, 0, "prospects are not customers");
  const r = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "A", now: T0 });
  assert.equal(r.status, "nothing");
  assert.equal(w.mock.allSent.length, 0);
  assert.deepEqual({ count: w.leads.acquisition().count, withPhone: w.leads.acquisition().withPhone }, { count: 2, withPhone: 2 });
  // The prospect signs up through the form: now a contact, and the prospect row says converted.
  w.ctx.crm.addSignup({ email: "gm@lonestar1.example.com", at: T0, source: "form", optIn: true }, T0);
  assert.equal(w.leads.markConverted(T0), 1);
  assert.equal(w.leads.acquisition().count, 1);
});

test("campaign: prepared and sent on the mock provider from the approved template, to eligible people only, once", async () => {
  const w = world();
  const emails = addSignups(w, 6);
  w.ctx.crm.suppress(emails[0]!, "unsubscribed", T0);
  w.mock.blocklist.add(emails[1]!);
  w.ctx.crm.upsert({ email: "researched@hotel.example.com", source: "research" }, T0);
  const r = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "A", now: T0 });
  assert.equal(r.status, "sent");
  assert.ok(r.status === "sent");
  assert.equal(r.recipients, 4);
  assert.deepEqual([...w.mock.allSent].sort(), emails.slice(2).sort());
  assert.equal(w.mock.created.get(r.providerCampaignId)!.subject, w.mock.template.subject, "the copy carries the approved content");
  assert.equal(w.mock.template.status, "draft", "the template itself is untouched");
  assert.equal(r.skipped["blocked at the provider"], 1);
  assert.equal(w.ctx.crm.isSuppressed(emails[1]!), true, "a provider block is remembered");
  assert.equal(w.ctx.crm.history(w.ctx.crm.find({ email: emails[2]! })!.id).communications[0]!.kind, "campaign");
  assert.equal((await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "A", now: T0 + 60_000 })).status, "duplicate");
  assert.equal(w.mock.sent.length, 1);
  // The next day the same people are inside the gap and the template's cooldown.
  const next = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "B", now: T0 + DAY });
  assert.equal(next.status, "nothing");
  assert.equal(w.mock.sent.length, 1);
});

test("campaign: at most 300 a day including what was sent outside IMPEX, with a reserve for customer replies", async () => {
  const w = world();
  addSignups(w, 400);
  assert.deepEqual(await w.marketing.capacity("2026-12-02"), { capacity: 280, remainingCredits: 300, usedToday: 0 });
  w.mock.credits = 120; // 180 were sent from the provider's own site today
  const r = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "A", now: T0 });
  assert.ok(r.status === "sent");
  assert.equal(r.recipients, 100, "120 credits left, 20 kept for replies");
  assert.equal(w.marketing.sentToday("2026-12-02"), 100);
  w.mock.credits = 300;
  const second = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "extra", now: T0 + 3_600_000 });
  assert.ok(second.status === "sent");
  assert.equal(second.recipients, 180, "the day's own limit: 300 - 20 reserve - 100 already sent");
  const third = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "extra2", now: T0 + 7_200_000 });
  assert.equal(third.status, "nothing");
  assert.equal(w.mock.allSent.length, 280);
  assert.equal(new Set(w.mock.allSent).size, 280, "nobody twice");
});

test("campaign: a changed template, a pause, advisory mode and a dry run with a live provider all send nothing", async () => {
  const w = world();
  addSignups(w, 3);
  const audience = w.ctx.crm.customers();
  w.mock.template = { ...w.mock.template, subject: "BUY NOW!!! LAST CHANCE" };
  const changed = await w.marketing.dispatch({ audience, label: "A", now: T0 });
  assert.equal(changed.status, "refused");
  assert.match((changed as { reason: string }).reason, /not the one the owner approved/);
  assert.equal(w.notes.length, 1);
  w.os.registry.update("acme", { marketing: { approvedFingerprint: fingerprint(w.mock.template) } } as never, OWNER);
  w.os.constitution.add("Always communicate professionally", { owner: OWNER });
  assert.match(((await w.marketing.dispatch({ audience, label: "A", now: T0 })) as { reason: string }).reason, /professional/i, "the content is checked against the constitution");
  w.mock.template = { ...w.mock.template, subject: "New arrivals" };
  w.os.registry.update("acme", { marketing: { approvedFingerprint: fingerprint(w.mock.template) } } as never, OWNER);
  w.ctx.db.set("marketing_paused", { reason: "2 complaints", at: T0 });
  assert.match(((await w.marketing.dispatch({ audience, label: "A", now: T0 })) as { reason: string }).reason, /paused/);
  w.marketing.resume(T0);
  w.os.registry.update("acme", { mode: "advisory" }, OWNER);
  assert.match(((await w.marketing.dispatch({ audience, label: "A", now: T0 })) as { reason: string }).reason, /advisory/);
  w.os.registry.update("acme", { mode: "autonomous", dryRun: true }, OWNER);
  const live = new Marketing(w.ctx, { provider: Object.assign(new MockMarketing(), { live: true }), policy: w.os.policy });
  assert.match(((await live.dispatch({ audience, label: "A", now: T0 })) as { reason: string }).reason, /dry run/);
  assert.equal(w.mock.allSent.length, 0);
});

test("campaign: approval mode waits for the owner's yes, then sends once", async () => {
  const w = world({ mode: "approval" });
  addSignups(w, 3);
  const audience = w.ctx.crm.customers();
  const r = await w.marketing.dispatch({ audience, label: "A", now: T0 });
  assert.equal(r.status, "needs_approval");
  assert.equal(w.mock.allSent.length, 0);
  assert.equal((await w.marketing.dispatch({ audience, label: "A", now: T0 + 1 })).status, "needs_approval");
  const waiting = listApprovals(w.ctx);
  assert.equal(waiting.length, 1, "asked once, not once per attempt");
  assert.equal(decideApproval(w.ctx, waiting[0]!.id, true, "dashboard", T0 + 2), true);
  assert.equal((await w.marketing.dispatch({ audience, label: "A", now: T0 + 3 })).status, "sent");
  assert.equal(w.mock.allSent.length, 3);
});

test("campaign: a provider failure before the send is retried cleanly; a lost answer is never replayed, it is reconciled", async () => {
  const w = world();
  addSignups(w, 5);
  const audience = w.ctx.crm.customers();
  w.mock.failNext.createCampaign = new Error("Brevo 503");
  await assert.rejects(w.marketing.dispatch({ audience, label: "A", now: T0 }), /503/);
  assert.equal(w.marketing.sentToday("2026-12-02"), 0, "the reservation was given back");
  assert.equal(w.ctx.db.openActions().length, 0);
  // The retry sends; this time the provider accepts it but the answer is lost.
  w.mock.loseSendAnswer = true;
  const lost = await w.marketing.dispatch({ audience, label: "A", now: T0 + 60_000 });
  assert.equal(lost.status, "uncertain");
  assert.equal(w.mock.sent.length, 1, "the provider did send it");
  assert.equal(w.notes.filter((n) => n.critical).length, 1);
  // A restart: a new Marketing over the same database does not send it again.
  const restarted = new Marketing(w.ctx, { provider: w.mock, policy: w.os.policy });
  assert.equal((await restarted.dispatch({ audience, label: "A", now: T0 + 120_000 })).status, "uncertain");
  assert.equal(w.mock.sent.length, 1);
  assert.deepEqual(await restarted.reconcile(T0 + 180_000), [{ campaign: "2026-12-02:A", outcome: "sent" }]);
  assert.equal(w.ctx.db.openActions().length, 0);
  assert.equal((await restarted.dispatch({ audience, label: "A", now: T0 + 240_000 })).status, "duplicate");
  assert.equal(w.ctx.crm.history(w.ctx.crm.find({ email: "buyer0@inn0.example.com" })!.id).communications.length, 1);
});

test("campaign: complaints or too many hard bounces pause marketing and tell the owner", async () => {
  const w = world();
  addSignups(w, 30);
  const r = await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "A", now: T0 });
  assert.ok(r.status === "sent");
  w.mock.results.set(r.providerCampaignId, { hardBounces: 3 });
  const p = await w.marketing.poll(T0 + 3_600_000);
  assert.match(p.paused ?? "", /10\.0% hard bounces/);
  assert.equal(w.notes.at(-1)!.critical, true);
  assert.equal((await w.marketing.dispatch({ audience: w.ctx.crm.customers(), label: "B", now: T0 + DAY * 40 })).status, "refused");
});

test("cycle: Day A and Day B alternate durably, one a day, and a missed day is not made up", async () => {
  const w = world();
  addSignups(w, 4);
  for (let i = 0; i < 3; i++) w.ctx.crm.recordOrder({ ref: `o${i}`, at: T0 - 50 * DAY, status: "delivered", totalCents: 20_000 + i, items: [], email: `owner${i}@motel${i}.example.com` }, "store", T0);
  const feed: OrderFeed = { pull: async (cursor) => ({ source: "store", cursor: "c1", orders: cursor ? [] : [{ ref: "new1", at: T0, status: "shipped", totalCents: 9_900, items: [], email: "fresh@motel9.example.com" }], signups: [] }) };
  const cycle = () => new Cycle(w.ctx, { leads: w.leads, marketing: w.marketing, sources: [mockLeadSource([hotel(1), hotel(2)])], orders: feed });
  const a = (await cycle().run(T0))!;
  assert.equal(a.kind, "A");
  assert.equal(a.leads!.stored, 2);
  assert.ok(a.campaign.status === "sent" && a.campaign.recipients === 4);
  assert.equal(await cycle().run(T0 + 3_600_000), undefined, "one cycle a day");
  // A new process the next day (state is in the database): Day B.
  const b = (await cycle().run(T0 + DAY))!;
  assert.equal(b.kind, "B");
  assert.deepEqual(b.synced, { orders: 1, signups: 0 });
  assert.ok(b.campaign.status === "sent");
  assert.equal(b.campaign.recipients, 4, "the three buyers and the new one; the Day A people are inside the gap");
  // Three days pass with IMPEX off: the next run is one Day A, not three cycles.
  const later = (await cycle().run(T0 + 5 * DAY))!;
  assert.equal(later.kind, "A");
  assert.equal(await cycle().run(T0 + 5 * DAY + 60_000), undefined);
  assert.equal((await cycle().run(T0 + 6 * DAY))!.kind, "B");
});

test("cycle: a crash after the send does not send again; the same day's kind is kept", async () => {
  const w = world();
  addSignups(w, 3);
  const cycle = new Cycle(w.ctx, { leads: w.leads, marketing: w.marketing, sources: [] });
  w.mock.loseSendAnswer = true;
  const first = (await cycle.run(T0))!;
  assert.equal(first.campaign.status, "uncertain");
  assert.equal(cycle.next(T0 + 60_000), "A", "today's cycle is still Day A");
  // The retry reconciles with the provider (it was sent), finishes the day, and sends nothing more.
  assert.equal(await cycle.run(T0 + 120_000), undefined);
  assert.equal(w.mock.sent.length, 1);
  assert.deepEqual(cycle.last(), { kind: "A", day: "2026-12-02" });
  assert.equal(cycle.next(T0 + DAY), "B");
});

test("cycle: Day B writes first to customers whose reorder is due", async () => {
  const w = world({ marketing: { maxPerRun: 2 } });
  const order = (ref: string, email: string, daysAgo: number, cents = 10_000) => w.ctx.crm.recordOrder({ ref, at: T0 - daysAgo * DAY, status: "delivered", totalCents: cents, items: [], email }, "store", T0 - daysAgo * DAY);
  order("a1", "due@motel.example.com", 120); order("a2", "due@motel.example.com", 60);       // every 60 days: due now
  order("b1", "recent@motel.example.com", 2, 90_000);                                          // big and recent, not due
  order("c1", "old@motel.example.com", 300);
  w.ctx.db.set("cycle_last", { kind: "A", day: "2026-12-01" });
  const cycle = new Cycle(w.ctx, { leads: w.leads, marketing: w.marketing, sources: [] });
  assert.deepEqual(cycle.audienceB(T0).map((c) => c.email), ["due@motel.example.com", "old@motel.example.com", "recent@motel.example.com"], "both overdue customers come before the big recent one");
  const r = (await cycle.run(T0))!;
  assert.equal(r.kind, "B");
  assert.ok(r.campaign.status === "sent");
  assert.deepEqual(w.mock.allSent, ["due@motel.example.com", "old@motel.example.com"]);
  assert.equal(r.followUps, 2, "both due reorder follow-ups are done");
  assert.equal(w.ctx.crm.dueFollowUps(T0).filter((f) => f.customerId === w.ctx.crm.find({ email: "due@motel.example.com" })!.id).length, 0);
});

test("brevo adapter (stub fetch only): requests, credits and the blocklist are read as the API documents them", async () => {
  const calls: Array<{ url: string; method: string; body?: unknown; key: string | null }> = [];
  const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const stub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input).replace("https://api.brevo.com/v3", "");
    calls.push({ url, method: init?.method ?? "GET", ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}), key: new Headers(init?.headers).get("api-key") });
    if (url === "/account") return json({ plan: [{ type: "free", creditsType: "sendLimit", credits: 212 }] });
    if (url === "/emailCampaigns/4") return json({ id: 4, name: "Template", subject: "Hello", status: "draft", htmlContent: "<p>Hi</p>", sender: { name: "Acme", email: "sales@acme-linens.example.com" } });
    if (url.startsWith("/contacts/folders")) return json({ folders: [{ id: 7 }] });
    if (url === "/contacts/lists") return json({ id: 31 }, 201);
    if (url === "/contacts/import") return json({ processId: 9 }, 202);
    if (url === "/processes/9") return json({ id: 9, status: "completed" });
    if (url === "/contacts/lists/31/contacts?limit=500&offset=0") return json({ contacts: [{ email: "b@x.example.com" }], count: 1 });
    if (url === "/contacts/a%40x.example.com") return json({ emailBlacklisted: true });
    if (url === "/contacts/b%40x.example.com") return json({ code: "document_not_found" }, 404);
    if (url === "/emailCampaigns" && init?.method === "POST") return json({ id: 55 }, 201);
    if (url === "/emailCampaigns/55/sendNow") return json(null, 204);
    if (url === "/emailCampaigns/55?statistics=globalStats") return json({ id: 55, name: "x", subject: "Hello", status: "sent", htmlContent: "", sender: { name: "Acme", email: "s@x.example.com" }, statistics: { globalStats: { sent: 2, delivered: 2, hardBounces: 0, softBounces: 0, complaints: 1, unsubscriptions: 0, uniqueViews: 1, uniqueClicks: 0 } } });
    return json({ message: "rate limited" }, 429);
  }) as typeof fetch;
  const brevo = brevoProvider(() => "test-key-not-real", stub);
  assert.equal(brevo.live, true);
  assert.deepEqual(await brevo.account(), { remainingCredits: 212, plan: "free" });
  const t = await brevo.campaign(4);
  assert.equal(t.subject, "Hello");
  const list = await brevo.createList("IMPEX acme 2026-12-02:A");
  assert.equal(list, 31);
  await brevo.importContacts(list, [{ email: "b@x.example.com", name: "Bea Lee" }]);
  assert.deepEqual(await brevo.blocked(["a@x.example.com", "b@x.example.com"]), ["a@x.example.com"]);
  const id = await brevo.createCampaign({ name: "IMPEX acme", template: t, listId: list });
  await brevo.sendNow(id);
  assert.deepEqual(await brevo.stats(id), { status: "sent", sent: 2, delivered: 2, hardBounces: 0, softBounces: 0, complaints: 1, unsubscribes: 0, opens: 1, clicks: 0 });
  assert.ok(calls.every((c) => c.key === "test-key-not-real"));
  const created = calls.find((c) => c.url === "/emailCampaigns" && c.method === "POST")!.body as Record<string, unknown>;
  assert.deepEqual(created.recipients, { listIds: [31] });
  assert.equal(created.htmlContent, "<p>Hi</p>");
  assert.deepEqual((calls.find((c) => c.url === "/contacts/import")!.body as { jsonBody: unknown[] }).jsonBody, [{ email: "b@x.example.com", attributes: { FIRSTNAME: "Bea" } }]);
  assert.ok(!calls.some((c) => c.method === "PUT" || c.method === "DELETE"), "the template is never changed");
  await assert.rejects(brevo.campaign(999), /Brevo/);
});
