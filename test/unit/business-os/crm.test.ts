// The customer database of a business (ADR-0091). Every person and address here is synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { Crm, parseItems, normPhone, normEmail } from "../../../src/business-os/crm.ts";
import { profileSchema, type BusinessProfile } from "../../../src/business-os/registry.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-02T15:00:00Z");
const base = (over: Record<string, unknown> = {}): BusinessProfile => profileSchema.parse({ id: "acme", name: "Acme Supply", createdAt: "x", updatedAt: "x", ...over });
const setup = (over: Record<string, unknown> = {}) => {
  let profile = base(over);
  const crm = new Crm(new BusinessDb(":memory:"), () => profile);
  return { crm, set: (o: Record<string, unknown>) => { profile = base({ ...over, ...o }); } };
};
const order = (ref: string, email: string, daysAgo: number, cents = 10_000, status = "delivered") =>
  ({ ref, at: T0 - daysAgo * DAY, status, totalCents: cents, items: [{ qty: 1, name: "Sheet Set" }], email });

test("crm: normalizers and the item parser", () => {
  assert.equal(normEmail("  Buyer@Example.COM "), "buyer@example.com");
  assert.equal(normEmail("not an email"), undefined);
  assert.equal(normPhone("+1 (555) 010-2000"), "5550102000");
  assert.equal(normPhone("12345"), undefined);
  assert.deepEqual(parseItems("15x Bamboo Sheet Set - Case of 12 — Queen; 2x Pillowcase; Sample"), [
    { qty: 15, name: "Bamboo Sheet Set - Case of 12 — Queen" }, { qty: 2, name: "Pillowcase" }, { qty: 1, name: "Sample" }]);
});

test("crm: one person is one record (email, then phone); two emails are never merged", () => {
  const { crm } = setup();
  const a = crm.upsert({ email: "Pat@Motel.example", name: "Pat", source: "csv" }, T0)!;
  const b = crm.upsert({ email: "pat@motel.example", phone: "555-010-2000", source: "csv" }, T0)!;
  assert.equal(b.id, a.id);
  assert.equal(b.phone, "5550102000");
  const c = crm.upsert({ phone: "(555) 010-2000", source: "phone" }, T0)!;
  assert.equal(c.id, a.id, "found by phone");
  const d = crm.upsert({ email: "other@motel.example", phone: "555-010-2000", source: "csv" }, T0)!;
  assert.notEqual(d.id, a.id, "a different email is a different person even with the same phone");
  assert.equal(crm.customers().length, 2);
  assert.equal(crm.upsert({ source: "csv" }, T0), undefined);
});

test("crm: importing the same order twice creates nothing new; a status change updates; only verified orders are revenue", () => {
  const { crm } = setup();
  assert.equal(crm.recordOrder(order("o1", "pat@motel.example", 100), "store", T0).result, "created");
  assert.equal(crm.recordOrder(order("o1", "pat@motel.example", 100), "store", T0).result, "duplicate");
  assert.equal(crm.recordOrder(order("o2", "pat@motel.example", 10, 5_000, "pending_payment"), "store", T0).result, "created");
  let pat = crm.find({ email: "pat@motel.example" })!;
  assert.equal(pat.ordersCount, 1);
  assert.equal(pat.revenueCents, 10_000);
  assert.equal(pat.status, "customer");
  assert.deepEqual(crm.stats(), { customers: 1, buyers: 1, orders: 2, verifiedRevenueCents: 10_000, pendingCents: 5_000 });
  assert.equal(crm.recordOrder(order("o2", "pat@motel.example", 10, 5_000, "shipped"), "store", T0).result, "updated");
  pat = crm.find({ email: "pat@motel.example" })!;
  assert.equal(pat.ordersCount, 2);
  assert.equal(pat.revenueCents, 15_000);
  assert.equal(pat.status, "repeat");
  assert.equal(crm.recordOrder(order("o2", "pat@motel.example", 10, 5_000, "refunded"), "store", T0).result, "updated");
  assert.equal(crm.find({ email: "pat@motel.example" })!.revenueCents, 10_000, "a refund leaves revenue");
  assert.equal(crm.recordOrder({ ...order("", "x@y.example", 1) }, "store", T0).result, "invalid");
});

test("crm: profit is reported only when every counted order has its cost", () => {
  const { crm } = setup();
  crm.recordOrder({ ...order("o1", "a@a.example", 5), costCents: 6_000 }, "store", T0);
  assert.equal(crm.stats().profitCents, 4_000);
  crm.recordOrder(order("o2", "b@b.example", 5), "store", T0);
  assert.equal(crm.stats().profitCents, undefined);
});

test("crm: the reorder follow-up is scheduled a week before the customer's usual interval", () => {
  const { crm } = setup();
  crm.recordOrder(order("o1", "pat@motel.example", 100), "store", T0);
  crm.recordOrder(order("o2", "pat@motel.example", 60), "store", T0);
  crm.recordOrder(order("o3", "pat@motel.example", 20), "store", T0);
  const pat = crm.find({ email: "pat@motel.example" })!;
  assert.equal(crm.reorderDays(pat.id), 40);
  assert.equal(pat.nextFollowUp, T0 - 20 * DAY + 33 * DAY);
  assert.equal(crm.dueFollowUps(T0).length, 0);
  const due = crm.dueFollowUps(T0 + 14 * DAY);
  assert.equal(due.length, 1, "one open reorder follow-up per customer");
  assert.equal(due[0]!.kind, "reorder");
  crm.closeFollowUp(due[0]!.id, "done", T0 + 14 * DAY);
  assert.equal(crm.dueFollowUps(T0 + 14 * DAY).length, 0);
});

test("crm: marketing eligibility is consent, never order status", () => {
  const { crm, set } = setup({ data: { excludeDomains: ["rival.example"] } });
  crm.recordOrder(order("o1", "buyer@motel.example", 30), "store", T0);
  crm.addSignup({ email: "signup@inn.example", at: T0, source: "site" }, T0);
  crm.addSignup({ email: "optin@inn.example", at: T0, source: "form", optIn: true }, T0);
  const researched = crm.upsert({ email: "found@hotel.example", source: "research" }, T0)!;
  const buyer = crm.find({ email: "buyer@motel.example" })!;
  const signup = crm.find({ email: "signup@inn.example" })!;
  assert.equal(crm.eligibility(buyer).eligible, false, "a purchase alone is not marketing consent until the owner authorizes historical data");
  assert.match(crm.eligibility(buyer).reason, /owner has not confirmed/);
  assert.equal(crm.eligibility(crm.find({ email: "optin@inn.example" })!).eligible, true);
  assert.equal(crm.eligibility(researched).eligible, false);
  set({ data: { excludeDomains: ["rival.example"], historicalAuthorized: true } });
  assert.equal(crm.eligibility(buyer).eligible, true);
  assert.equal(crm.eligibility(signup).eligible, true);
  assert.equal(crm.eligibility(researched).eligible, false, "a researched contact is never eligible without opt-in");
  crm.suppress("buyer@motel.example", "unsubscribed", T0);
  assert.equal(crm.eligibility(crm.find({ email: "buyer@motel.example" })!).eligible, false);
  crm.suppress("domain:inn.example", "owner", T0);
  assert.equal(crm.eligibility(signup).eligible, false, "a suppressed domain covers its addresses");
  assert.equal(crm.recordOrder(order("o9", "ceo@rival.example", 1), "store", T0).result, "excluded");
  assert.equal(crm.addSignup({ email: "x@sub.rival.example", at: T0, source: "site" }, T0), "excluded");
  assert.equal(crm.addSignup({ email: "signup@inn.example", at: T0, source: "site" }, T0), "duplicate");
});

const ORDERS = [
  "Date,Name,Email,Phone,Status,Items,Total,Shipping Paid,Promo Codes,Tracking,Ship To,Notes",
  '11/1/2026,Pat Lee,pat@motel.example,555-010-2000,delivered,"15x Bamboo Sheet Set — Queen; 2x Pillowcase","$1,250.40",$0.00,,TRACK1,"1 Main St, Albany NY 12207",',
  '10/1/2026,Pat Lee,PAT@motel.example,555-010-2000,shipped,3x Towel Set,$300.00,$0.00,,,"1 Main St, Albany NY 12207","line one\nline two"',
  "10/15/2026,Sam Roe,sam@inn.example,,pending_payment,1x Duvet,$80.00,$0.00,,,,",
  "bad date,No One,none@inn.example,,delivered,1x Duvet,$80.00,$0.00,,,,",
  "10/20/2026,Rival Co,buyer@rival.example,,delivered,1x Duvet,$80.00,$0.00,,,,",
].join("\n");

test("crm: the store's order export imports once, with multi-line fields, and re-imports as duplicates", () => {
  const { crm } = setup({ data: { excludeDomains: ["rival.example"] } });
  assert.deepEqual(crm.importOrdersCsv(ORDERS, "store", T0), { created: 3, updated: 0, duplicate: 0, excluded: 1, invalid: 1 });
  assert.deepEqual(crm.importOrdersCsv(ORDERS, "store", T0), { created: 0, updated: 0, duplicate: 3, excluded: 1, invalid: 1 });
  const pat = crm.find({ email: "pat@motel.example" })!;
  assert.equal(pat.ordersCount, 2);
  assert.equal(pat.revenueCents, 155_040);
  assert.equal(pat.state, "NY");
  assert.equal(crm.stats().pendingCents, 8_000);
  const paid = ORDERS.replace("pending_payment", "delivered");
  assert.deepEqual(crm.importOrdersCsv(paid, "store", T0), { created: 0, updated: 1, duplicate: 2, excluded: 1, invalid: 1 });
  const seg = crm.segments(T0);
  assert.deepEqual(seg.repeat.map((c) => c.email), ["pat@motel.example"]);
  assert.equal(seg.buyers.length, 2);
});

test("crm: a malformed file is refused as a whole before any row is imported", () => {
  const { crm } = setup();
  const broken = ORDERS + "\n11/2/2026,Too,few@columns.example";
  assert.throws(() => crm.importOrdersCsv(broken, "store", T0), /column count/);
  assert.equal(crm.stats().orders, 0);
  assert.throws(() => crm.importOrdersCsv("Name,Email\nA,a@a.example", "store", T0), /headers/);
});

test("crm: signups import, segments and the communication log", () => {
  const { crm } = setup();
  const csv = "Date,Phone,Email,Name\n11/1/2026,555-010-3000,new@inn.example,New Person\n11/1/2026,555-010-3000,new@inn.example,New Person\n11/2/2026,,,Nobody";
  assert.deepEqual(crm.importSignupsCsv(csv, "site", T0), { created: 1, duplicate: 1, excluded: 0, invalid: 1 });
  crm.recordOrder(order("o1", "gone@motel.example", 400), "store", T0);
  crm.recordOrder(order("o2", "cart@motel.example", 3, 500, "pending_payment"), "store", T0);
  const seg = crm.segments(T0);
  assert.deepEqual(seg.prospective.map((c) => c.email), ["new@inn.example"]);
  assert.deepEqual(seg.inactive.map((c) => c.email), ["gone@motel.example"]);
  assert.deepEqual(seg.abandoned.map((c) => c.email), ["cart@motel.example"]);
  const c = crm.find({ email: "new@inn.example" })!;
  assert.equal(crm.recordCommunication({ customerId: c.id, email: c.email!, at: T0, channel: "email", direction: "out", kind: "campaign", subject: "Hello", externalId: "m1" }), true);
  assert.equal(crm.recordCommunication({ customerId: c.id, email: c.email!, at: T0, channel: "email", direction: "out", kind: "campaign", subject: "Hello", externalId: "m1" }), false);
  assert.equal(crm.history(c.id).communications.length, 1);
  assert.equal(crm.get(c.id)!.lastContactedAt, T0);
});

test("crm: the exported orders list is a maintained record and neutralizes spreadsheet formulas", () => {
  const { crm } = setup();
  crm.recordOrder({ ...order("o1", "pat@motel.example", 5), name: "=HYPERLINK(\"http://evil.example\",\"x\")" }, "store", T0);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-bos-")), "out", "orders.csv");
  assert.equal(crm.exportOrdersCsv(file), 1);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^Reference,Date,Name,Email,Status,Items,Total\n/);
  assert.ok(text.includes(`"'=HYPERLINK`), "a cell that starts with = is written as text");
  assert.ok(text.includes('"100.00"'));
});

test("crm: a refunded only-order leaves no reorder follow-up open", () => {
  const { crm } = setup();
  crm.recordOrder(order("o1", "pat@motel.example", 5), "store", T0);
  const pat = crm.find({ email: "pat@motel.example" })!;
  assert.ok(crm.get(pat.id)!.nextFollowUp);
  crm.recordOrder(order("o1", "pat@motel.example", 5, 10_000, "refunded"), "store", T0);
  assert.equal(crm.dueFollowUps(T0 + 400 * DAY).length, 0);
  assert.equal(crm.get(pat.id)!.nextFollowUp, undefined);
  assert.equal(crm.get(pat.id)!.ordersCount, 0);
});
