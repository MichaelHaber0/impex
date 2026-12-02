// The spending ledger (ADR-0091): nothing is spent without a reservation, a reservation passes every limit, and limits
// hold across tasks, processes, time zones and clock changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { Budget, effectiveLimits, zoned, zonedDayStart, type Limits, type SpendRequest } from "../../../src/business-os/budget.ts";
import { memDb, profile, T0, tmp } from "./kit.ts";

const limits = (over: Partial<Limits> = {}): Limits => ({ month: 10_000, categories: ["software"], merchants: [], recurringAllowed: false, ...over });
const spend = (key: string, amountCents: number, over: Partial<SpendRequest> = {}): SpendRequest => ({
  amountCents, category: "software", merchant: "Mailer Co", recurring: false, key,
  justification: { benefitCents: amountCents * 3, alternatives: ["the free tier (too small)"], freeAlternative: false, risk: "low", why: "more sends than the free plan allows" },
  ...over,
});
const refused = (d: ReturnType<Budget["reserve"]>): string => (d.ok ? "" : d.reason);

test("with a $0 budget nothing can be reserved", () => {
  const budget = new Budget(memDb());
  const zero = effectiveLimits(profile(), {}, false);
  assert.equal(zero.month, 0);
  assert.match(refused(budget.reserve(spend("a", 1), { ...zero, categories: ["software"] }, T0)), /budget is \$0/);
  assert.match(refused(budget.reserve(spend("a", 1), zero, T0)), /not an approved spending category/, "and no category is approved until the owner lists one");
  assert.equal(budget.summary(zero, T0).spentMonthCents, 0);
});

test("the constitution can only tighten the owner's budget, never grant one", () => {
  const p = profile();
  assert.equal(effectiveLimits(p, { month: 10_000 }, false).month, 0, "a $100 rule on a $0 budget is still $0");
  const funded = { ...p, budget: { ...p.budget, monthlyCents: 50_000, dailyCents: 0, perTransactionCents: 20_000, categories: ["Ads"], merchants: ["Meta"], recurringAllowed: true } };
  const l = effectiveLimits(funded, { month: 10_000, transaction: 5_000, week: 7_000, day: 3_000 }, true);
  assert.deepEqual(l, { month: 10_000, day: 3_000, week: 7_000, transaction: 5_000, categories: ["ads"], merchants: ["meta"], recurringAllowed: false });
  assert.equal(effectiveLimits(funded, {}, false).day, undefined, "a daily limit of 0 means no separate daily cap");
  assert.equal(effectiveLimits(funded, {}, false).recurringAllowed, true);
});

test("a spend must be in an approved category, at an approved merchant, within the per-transaction limit", () => {
  const budget = new Budget(memDb());
  assert.match(refused(budget.reserve(spend("a", 500, { category: "Advertising" }), limits(), T0)), /not an approved spending category/);
  assert.match(refused(budget.reserve(spend("b", 500), limits({ merchants: ["brevo"] }), T0)), /not an approved merchant/);
  assert.match(refused(budget.reserve(spend("c", 500, { recurring: true }), limits(), T0)), /Recurring subscriptions are not authorized/);
  assert.match(refused(budget.reserve(spend("d", 2_501), limits({ transaction: 2_500 }), T0)), /per-transaction limit/);
  assert.match(refused(budget.reserve(spend("e", 0), limits(), T0)), /positive/);
  assert.match(refused(budget.reserve(spend("", 500), limits(), T0)), /idempotency key/);
  assert.equal(budget.reserve(spend("ok", 2_000, { feesCents: 300, taxCents: 200, merchant: "BREVO" }), limits({ merchants: ["brevo"], transaction: 2_500 }), T0).ok, true, "fees and tax count, case does not");
});

test("a spend needs a business case: a free alternative, high risk or no benefit refuses it", () => {
  const budget = new Budget(memDb());
  const j = spend("x", 1_000).justification;
  assert.match(refused(budget.reserve(spend("a", 1_000, { justification: { ...j, freeAlternative: true } }), limits(), T0)), /free alternative/);
  assert.match(refused(budget.reserve(spend("b", 1_000, { justification: { ...j, risk: "high" } }), limits(), T0)), /High-risk/);
  assert.match(refused(budget.reserve(spend("c", 1_000, { justification: { ...j, benefitCents: 1_000 } }), limits(), T0)), /No business case/);
  assert.match(refused(budget.reserve(spend("d", 1_000, { justification: { ...j, alternatives: [] } }), limits(), T0)), /No business case/);
  assert.match(refused(budget.reserve(spend("e", 1_000, { justification: { ...j, why: " " } }), limits(), T0)), /No business case/);
});

test("reservations add up against the month, and the same key never reserves twice", () => {
  const budget = new Budget(memDb());
  const first = budget.reserve(spend("ad-1", 6_000), limits(), T0);
  assert.deepEqual(first.ok && first.remainingMonthCents, 4_000);
  const again = budget.reserve(spend("ad-1", 6_000), limits(), T0 + 1_000);
  assert.equal(again.ok && again.id, first.ok && first.id, "a retried task gets its own reservation back");
  assert.match(refused(budget.reserve(spend("ad-2", 4_001), limits(), T0)), /Over the monthly budget/);
  assert.equal(budget.reserve(spend("ad-3", 4_000), limits(), T0).ok, true);
  assert.equal(budget.remaining(limits(), T0), 0);
  assert.match(refused(budget.reserve(spend("ad-4", 1), limits(), T0)), /Over the monthly budget/);
});

test("a charge is never committed above its reservation; a release or a refund gives the money back", () => {
  const budget = new Budget(memDb());
  const a = budget.reserve(spend("a", 5_000), limits(), T0);
  const b = budget.reserve(spend("b", 5_000), limits(), T0);
  assert.ok(a.ok && b.ok);
  assert.throws(() => budget.commit(a.id, T0, { amountCents: 5_001 }), /above what was reserved/);
  budget.commit(a.id, T0, { amountCents: 4_200, feesCents: 100, note: "invoice 17" });
  assert.throws(() => budget.commit(a.id, T0), /not reserved/, "a committed charge is not committed again");
  assert.equal(budget.remaining(limits(), T0), 10_000 - 4_300 - 5_000);
  budget.release(b.id, T0);
  assert.equal(budget.remaining(limits(), T0), 10_000 - 4_300);
  assert.match(refused(budget.reserve(spend("b", 5_000), limits(), T0)), /already released/, "a released key is not quietly reused");
  budget.refund(a.id, T0);
  assert.equal(budget.remaining(limits(), T0), 10_000);
  const s = budget.summary(limits(), T0);
  assert.deepEqual([s.monthCents, s.spentMonthCents, s.pendingCents, s.remainingCents], [10_000, 0, 0, 10_000]);
  assert.deepEqual(s.recent.map((t) => t.status).sort(), ["refunded", "released"]);
});

test("pending reservations and committed charges are reported apart", () => {
  const budget = new Budget(memDb());
  const a = budget.reserve(spend("a", 3_000), limits(), T0);
  budget.reserve(spend("b", 1_500), limits(), T0);
  assert.ok(a.ok);
  budget.commit(a.id, T0);
  const s = budget.summary(limits(), T0);
  assert.deepEqual([s.spentMonthCents, s.pendingCents, s.remainingCents], [3_000, 1_500, 5_500]);
});

test("daily and weekly limits are enforced on top of the month", () => {
  const budget = new Budget(memDb());
  const l = limits({ month: 100_000, day: 2_000, week: 5_000 });
  assert.equal(budget.reserve(spend("d1", 2_000), l, T0).ok, true);
  assert.match(refused(budget.reserve(spend("d1b", 1), l, T0 + 3_600_000)), /today's spending limit/);
  assert.equal(budget.reserve(spend("d2", 2_000), l, T0 + 86_400_000).ok, true, "a new day");
  assert.equal(budget.reserve(spend("d3", 1_000), l, T0 + 2 * 86_400_000).ok, true);
  assert.match(refused(budget.reserve(spend("d4", 1), l, T0 + 3 * 86_400_000)), /this week's spending limit/, "5,000 in the last seven days");
  assert.equal(budget.reserve(spend("d5", 2_000), l, T0 + 7 * 86_400_000 + 1).ok, true, "the first day has left the seven-day window");
});

test("the day and the month start at local midnight exactly, also across a clock change", () => {
  const ny = "America/New_York";
  assert.equal(zoned(Date.parse("2026-03-01T04:59:59Z"), ny), "2026-02-28");
  assert.equal(zonedDayStart("2026-03-01", ny), Date.parse("2026-03-01T05:00:00Z"));
  assert.equal(zonedDayStart("2026-03-09", ny), Date.parse("2026-03-09T04:00:00Z"), "after the spring clock change");
  assert.equal(zonedDayStart("2026-11-01", ny), Date.parse("2026-11-01T04:00:00Z"));
  assert.equal(zonedDayStart("2026-11-02", ny), Date.parse("2026-11-02T05:00:00Z"), "after the autumn one");
  assert.equal(zonedDayStart("2026-12-02", "UTC"), Date.parse("2026-12-02T00:00:00Z"));

  // $100 spent on 1 March at noon must still count on 20 March (the clocks changed on the 8th).
  const month = new Budget(memDb(), ny);
  assert.equal(month.reserve(spend("march-1", 10_000), limits(), Date.parse("2026-03-01T17:00:00Z")).ok, true);
  assert.match(refused(month.reserve(spend("march-20", 100), limits(), Date.parse("2026-03-20T16:00:00Z"))), /Over the monthly budget/);
  assert.equal(month.reserve(spend("april-1", 100), limits(), Date.parse("2026-04-01T04:00:01Z")).ok, true, "April is a new month");

  // A charge ten seconds after midnight counts for that day whenever it is checked.
  const day = new Budget(memDb(), ny);
  const l = limits({ month: 100_000, day: 5_000 });
  assert.equal(day.reserve(spend("just-after-midnight", 5_000), l, Date.parse("2026-12-02T05:00:10Z")).ok, true);
  assert.match(refused(day.reserve(spend("lunch", 100), l, Date.parse("2026-12-02T17:07:45Z"))), /today's spending limit/);
  assert.equal(day.reserve(spend("yesterday-evening-is-another-day", 5_000), l, Date.parse("2026-12-03T05:00:00Z")).ok, true);
});

test("two connections reserving at once cannot pass the limit together", () => {
  const file = path.join(tmp(), "acme", "business.db");
  const a = new Budget(new BusinessDb(file));
  const b = new Budget(new BusinessDb(file));
  let granted = 0;
  for (let i = 0; i < 10; i++) if ((i % 2 ? a : b).reserve(spend(`job-${i}`, 3_000), limits(), T0).ok) granted++;
  assert.equal(granted, 3, "three reservations of $30 fit in $100");
  assert.equal(a.remaining(limits(), T0), 1_000);
});
