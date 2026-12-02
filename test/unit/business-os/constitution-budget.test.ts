// The business constitution and the spending ledger (ADR-0091).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compileRule, Constitution, constitutionRuleIn } from "../../../src/business-os/constitution.ts";
import { Budget, effectiveLimits, zoned, type SpendRequest } from "../../../src/business-os/budget.ts";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { BusinessRegistry } from "../../../src/business-os/registry.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-bos-"));
const T0 = Date.parse("2026-12-15T15:00:00Z");

test("constitution: the owner's sentences compile to policies", () => {
  assert.deepEqual(compileRule("Never spend more than $100 per month").policies, [{ kind: "spend_limit", period: "month", cents: 10_000 }]);
  assert.deepEqual(compileRule("Don't spend more than $25.50 a day").policies, [{ kind: "spend_limit", period: "day", cents: 2550 }]);
  assert.deepEqual(compileRule("Never spend money").policies, [{ kind: "spend_limit", period: "month", cents: 0 }]);
  assert.deepEqual(compileRule("Never offer discounts above 10%").policies, [{ kind: "max_discount", pct: 10 }]);
  assert.deepEqual(compileRule("Never offer discounts").policies, [{ kind: "max_discount", pct: 0 }]);
  assert.deepEqual(compileRule("Never change prices").policies, [{ kind: "forbid", action: "price.change" }]);
  assert.deepEqual(compileRule("Never purchase recurring subscriptions").policies, [{ kind: "forbid", action: "recurring_subscription" }]);
  assert.deepEqual(compileRule("Never contact unsubscribed customers").policies, [{ kind: "forbid", action: "contact_suppressed" }]);
  assert.deepEqual(compileRule("Never disclose confidential business information").policies, [{ kind: "confidential" }]);
  assert.deepEqual(compileRule("Always communicate professionally").policies, [{ kind: "professional" }]);
  assert.deepEqual(compileRule("Never delete customer records without authorization").policies, [{ kind: "require_owner", action: "records.delete" }]);
  assert.deepEqual(compileRule("Never delete customer records").policies, [{ kind: "forbid", action: "records.delete" }]);
  assert.deepEqual(compileRule("Never modify the website").policies, [{ kind: "forbid", action: "website.change" }]);
  const fuzzy = compileRule("Never mention competitors by name");
  assert.equal(fuzzy.exact, false);
  assert.deepEqual(fuzzy.policies, [{ kind: "keywords", words: ["mention", "competitors", "name"] }]);
  assert.deepEqual(compileRule("hello there").policies, []);
});

test("constitution: only parametric rules are taken from the directive reader", () => {
  assert.equal(constitutionRuleIn("Never spend more than $100 per month"), true);
  assert.equal(constitutionRuleIn("Never offer discounts above 10%"), true);
  assert.equal(constitutionRuleIn("Always communicate professionally"), true);
  assert.equal(constitutionRuleIn("don't bulk email for saunders until i say so"), false);
  assert.equal(constitutionRuleIn("what's the weather"), false);
});

test("constitution: owner-only, survives a reopen (restart), lifts keep history, tightest limit wins, scoping", () => {
  const dir = tmp();
  const c = new Constitution(dir, () => T0);
  assert.throws(() => c.add("Never spend more than $100 per month", { owner: undefined as never }));
  assert.throws(() => c.add("hello", { owner: { via: "cli" } }), /not a rule/);
  const r1 = c.add("Never spend more than $100 per month", { owner: { via: "message", said: "Never spend more than $100 per month" } });
  assert.equal(c.add("Never spend more than $100 per month", { owner: { via: "cli" } }).id, r1.id, "the same rule twice is one rule");
  c.add("Never spend more than $40 per month", { business: "acme", owner: { via: "cli" } });
  c.add("Never offer discounts above 10%", { business: "other", owner: { via: "cli" } });
  const reopened = new Constitution(dir, () => T0);
  assert.equal(reopened.active().length, 3);
  assert.equal(reopened.limits("acme").spend.month, 4000);
  assert.equal(reopened.limits("other").spend.month, 10_000);
  assert.equal(reopened.limits("other").maxDiscountPct, 10);
  assert.equal(reopened.limits("acme").maxDiscountPct, undefined, "another business's rule does not apply");
  assert.deepEqual(reopened.active("acme").map((r) => r.n), [1, 2]);
  assert.throws(() => reopened.lift(2, undefined as never));
  assert.equal(reopened.lift(2, { via: "dashboard" })?.status, "lifted");
  assert.equal(reopened.limits("acme").spend.month, 10_000);
  assert.equal(reopened.list().length, 3, "a lifted rule stays in the history");
  assert.match(reopened.promptBlock(), /rule B1: "Never spend more than \$100 per month" → spending at most \$100\.00 per month/);
});

const profile = (dir: string, budget: Record<string, unknown>) => {
  const reg = new BusinessRegistry(dir, () => T0);
  reg.create({ id: "acme", name: "Acme Supply" });
  return reg.update("acme", { budget } as never, { via: "cli" });
};
const ask = (o: Partial<SpendRequest> = {}): SpendRequest => ({
  amountCents: 2000, category: "software", merchant: "Canva", recurring: false, key: `k-${Math.random()}`,
  justification: { benefitCents: 10_000, alternatives: ["free tier"], freeAlternative: false, risk: "low", why: "design tool for ads" }, ...o,
});

test("budget: $0 by default refuses everything", () => {
  const dir = tmp();
  const reg = new BusinessRegistry(dir, () => T0);
  const p = reg.create({ id: "acme", name: "Acme Supply" });
  const b = new Budget(new BusinessDb(":memory:"));
  const limits = effectiveLimits(p, {}, false);
  assert.equal(limits.month, 0);
  const r = b.reserve(ask({ category: "software" }), { ...limits, categories: ["software"] }, T0);
  assert.equal(r.ok, false);
  assert.match((r as { reason: string }).reason, /\$0/);
});

test("budget: categories, merchants, recurring, per-transaction, justification and the constitution's tighter limit", () => {
  const p = profile(tmp(), { monthlyCents: 10_000, perTransactionCents: 5_000, categories: ["software"], merchants: ["canva"], recurringAllowed: true });
  const db = new BusinessDb(":memory:");
  const b = new Budget(db);
  const l = effectiveLimits(p, {}, false);
  assert.equal(b.reserve(ask({ category: "ads" }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ merchant: "Adobe" }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ amountCents: 6000 }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ justification: { benefitCents: 1000, alternatives: ["x"], freeAlternative: false, risk: "low", why: "x" } }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ justification: { benefitCents: 1e6, alternatives: ["x"], freeAlternative: true, risk: "low", why: "x" } }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ justification: { benefitCents: 1e6, alternatives: ["x"], freeAlternative: false, risk: "high", why: "x" } }), l, T0).ok, false);
  assert.equal(b.reserve(ask({ recurring: true }), effectiveLimits(p, {}, true), T0).ok, false, "the constitution forbids recurring");
  const tight = effectiveLimits(p, { month: 3000 }, false);
  assert.equal(tight.month, 3000);
  assert.equal(b.reserve(ask({ amountCents: 2000 }), tight, T0).ok, true);
  assert.equal(b.reserve(ask({ amountCents: 2000 }), tight, T0).ok, false, "the month is full under the constitution's limit");
});

test("budget: reservations are idempotent; commit never exceeds the reservation; release and refund free the money", () => {
  const p = profile(tmp(), { monthlyCents: 10_000, categories: ["software"] });
  const b = new Budget(new BusinessDb(":memory:"));
  const l = effectiveLimits(p, {}, false);
  const r1 = b.reserve(ask({ key: "canva-dec", amountCents: 6000 }), l, T0);
  const r2 = b.reserve(ask({ key: "canva-dec", amountCents: 6000 }), l, T0);
  assert.ok(r1.ok && r2.ok);
  assert.equal(r1.id, r2.id);
  assert.equal(b.remaining(l, T0), 4000);
  assert.throws(() => b.commit(r1.id, T0, { amountCents: 7000 }), /above what was reserved/);
  b.commit(r1.id, T0, { amountCents: 5500 });
  assert.equal(b.remaining(l, T0), 4500);
  assert.equal(b.summary(l, T0).spentMonthCents, 5500);
  b.refund(r1.id, T0);
  assert.equal(b.remaining(l, T0), 10_000);
  const r3 = b.reserve(ask({ amountCents: 9000 }), l, T0);
  assert.ok(r3.ok);
  b.release(r3.id, T0);
  assert.equal(b.remaining(l, T0), 10_000);
});

test("budget: windows follow the business's time zone; a new month starts fresh", () => {
  assert.equal(zoned(Date.parse("2026-12-01T03:00:00Z"), "America/New_York"), "2026-11-30");
  const p = profile(tmp(), { monthlyCents: 5_000, dailyCents: 3_000, categories: ["software"] });
  const b = new Budget(new BusinessDb(":memory:"));
  const l = effectiveLimits(p, {}, false);
  const late = Date.parse("2026-12-01T03:30:00Z"); // 22:30 on Nov 30 in New York
  assert.ok(b.reserve(ask({ amountCents: 2500 }), l, late).ok);
  assert.equal(b.reserve(ask({ amountCents: 1000 }), l, late + 60_000).ok, false, "day limit");
  const nextDay = Date.parse("2026-12-01T05:30:00Z"); // 00:30 Dec 1 in New York: new day and new month
  assert.ok(b.reserve(ask({ amountCents: 2500 }), l, nextDay).ok);
  assert.equal(b.remaining(l, nextDay), 2500);
  const b2 = new Budget(new BusinessDb(":memory:"));
  const startOfDay = Date.parse("2026-12-02T05:00:20Z"); // 00:00:20 New York
  assert.ok(b2.reserve(ask({ amountCents: 2500 }), l, startOfDay).ok);
  assert.equal(b2.reserve(ask({ amountCents: 600 }), l, startOfDay + 30_000).ok, false, "a spend in the first minute of the day counts for the day");
});
