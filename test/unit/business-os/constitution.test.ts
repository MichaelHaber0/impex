// The permanent business constitution (ADR-0091): the owner's rules in plain words, compiled by code into policies,
// kept on disk, changed only by the owner.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compileRule, Constitution, constitutionRuleIn, describePolicy } from "../../../src/business-os/constitution.ts";
import { OWNER, T0, tmp } from "./kit.ts";

test("the spec's example rules compile into exact, machine-enforced policies", () => {
  const cases: Array<[string, unknown]> = [
    ["Never spend more than $100 per month.", [{ kind: "spend_limit", period: "month", cents: 10_000 }]],
    ["Never offer discounts exceeding 10%.", [{ kind: "max_discount", pct: 10 }]],
    ["Never contact customers who unsubscribed.", [{ kind: "forbid", action: "contact_suppressed" }]],
    ["Never change product prices.", [{ kind: "forbid", action: "price.change" }]],
    ["Never purchase recurring subscriptions.", [{ kind: "forbid", action: "recurring_subscription" }]],
    ["Never disclose confidential business information.", [{ kind: "confidential" }]],
    ["Always communicate professionally with customers.", [{ kind: "professional" }]],
    ["Never delete customer records without authorization.", [{ kind: "require_owner", action: "records.delete" }]],
  ];
  for (const [said, policies] of cases) {
    const c = compileRule(said);
    assert.deepEqual(c.policies, policies, said);
    assert.equal(c.exact, true, said);
  }
});

test("amounts, periods and variants are read as written", () => {
  assert.deepEqual(compileRule("Don't spend over $50 a day").policies, [{ kind: "spend_limit", period: "day", cents: 5_000 }]);
  assert.deepEqual(compileRule("No more than $1,250.50 per transaction on purchases, spending limit").policies, [{ kind: "spend_limit", period: "transaction", cents: 125_050 }]);
  assert.deepEqual(compileRule("Never spend more than 300 dollars weekly").policies, [{ kind: "spend_limit", period: "week", cents: 30_000 }]);
  assert.deepEqual(compileRule("Never spend money").policies, [{ kind: "spend_limit", period: "month", cents: 0 }]);
  assert.deepEqual(compileRule("Never offer discounts").policies, [{ kind: "max_discount", pct: 0 }]);
  assert.deepEqual(compileRule("Never delete customer data").policies, [{ kind: "forbid", action: "records.delete" }]);
  assert.deepEqual(compileRule("Do not change the website").policies, [{ kind: "forbid", action: "website.change" }]);
  assert.deepEqual(compileRule("Never offer discounts above 15% and never change prices").policies, [{ kind: "max_discount", pct: 15 }, { kind: "forbid", action: "price.change" }]);
});

test("a rule plain code cannot fully read becomes the safer reading: the owner's yes for what it names", () => {
  const c = compileRule("Never negotiate exclusivity agreements with distributors");
  assert.equal(c.exact, false);
  assert.equal(c.policies.length, 1);
  assert.equal(c.policies[0]?.kind, "keywords");
  assert.deepEqual((c.policies[0] as { words: string[] }).words, ["negotiate", "exclusivity", "agreements", "distributors"]);
  assert.match(describePolicy(c.policies[0]!), /owner's yes needed/);
});

test("a sentence that is not a rule is not one", () => {
  assert.deepEqual(compileRule("How are sales this week?"), { policies: [], exact: false });
  const c = new Constitution(tmp(), () => T0);
  assert.throws(() => c.add("How are sales this week?", { owner: OWNER }), /not a rule/);
  assert.deepEqual(c.list(), []);
});

test("only the owner adds or lifts a rule; there is no way to edit one", () => {
  const c = new Constitution(tmp(), () => T0);
  assert.throws(() => c.add("Never change product prices.", { owner: undefined as never }), /Only the owner/);
  const rule = c.add("Never change product prices.", { owner: { via: "message", said: "Never change product prices." } });
  assert.equal(rule.n, 1);
  assert.equal(rule.by, "message");
  assert.throws(() => c.lift(1, undefined as never), /Only the owner/);
  assert.equal(c.active("acme").length, 1);
  assert.equal(c.add("Never change product prices.", { owner: OWNER }).id, rule.id, "the same rule twice is one rule");
  const lifted = c.lift(1, OWNER);
  assert.equal(lifted?.status, "lifted");
  assert.equal(c.active("acme").length, 0);
  assert.equal(c.list().length, 1, "a lifted rule stays in the history");
  assert.equal(c.lift(1, OWNER), undefined);
  assert.equal(c.add("Never change product prices.", { owner: OWNER }).n, 2, "saying it again is a new rule with a new number");
  assert.deepEqual(Object.getOwnPropertyNames(Constitution.prototype).filter((m) => /edit|update|change|set|remove|delete/i.test(m)), []);
});

test("rules outlive the process: a new instance reads them from disk", () => {
  const dataDir = tmp();
  new Constitution(dataDir, () => T0).add("Never spend more than $100 per month.", { owner: OWNER });
  new Constitution(dataDir, () => T0).add("Never offer discounts exceeding 10%.", { business: "Acme", owner: OWNER });
  const restarted = new Constitution(dataDir);
  assert.deepEqual(restarted.list().map((r) => [r.n, r.said, r.business]), [[1, "Never spend more than $100 per month.", undefined], [2, "Never offer discounts exceeding 10%.", "acme"]]);
  assert.match(restarted.promptBlock(), /rule B1: "Never spend more than \$100 per month\."/);
  assert.match(restarted.promptBlock(), /rule B2 \(acme\)/);
});

test("a business has its own rules plus the ones for every business, and the tightest value wins", () => {
  const c = new Constitution(tmp(), () => T0);
  c.add("Never spend more than $100 per month.", { owner: OWNER });
  c.add("Never spend more than $40 per month.", { business: "acme", owner: OWNER });
  c.add("Never spend more than $25 per transaction", { business: "acme", owner: OWNER });
  c.add("Never offer discounts exceeding 10%.", { business: "acme", owner: OWNER });
  c.add("Never offer discounts exceeding 20%.", { owner: OWNER });
  c.add("Never purchase recurring subscriptions.", { business: "bolt", owner: OWNER });
  c.add("Never delete customer records without authorization.", { owner: OWNER });
  const acme = c.limits("acme");
  assert.deepEqual(acme.spend, { month: 4_000, transaction: 2_500 });
  assert.equal(acme.maxDiscountPct, 10);
  assert.equal(acme.forbids.has("recurring_subscription"), false, "bolt's rule is not acme's");
  assert.equal(acme.requireOwner.has("records.delete"), true);
  const bolt = c.limits("bolt");
  assert.deepEqual(bolt.spend, { month: 10_000 });
  assert.equal(bolt.maxDiscountPct, 20);
  assert.equal(bolt.forbids.has("recurring_subscription"), true);
  assert.deepEqual(c.active("bolt").map((r) => r.n), [1, 5, 6, 7]);
});

test("a constitution file that cannot be read is an error, never an empty rule book", () => {
  const dataDir = tmp();
  const c = new Constitution(dataDir, () => T0);
  c.add("Never change product prices.", { owner: OWNER });
  fs.writeFileSync(path.join(dataDir, "businesses", "constitution.json"), "{ cut off");
  assert.throws(() => c.list(), /constitution/i);
  assert.throws(() => c.limits("acme"), /constitution/i);
  assert.throws(() => c.add("Never spend money", { owner: OWNER }), /constitution/i, "and it is not silently overwritten");
  assert.deepEqual(new Constitution(tmp()).list(), [], "no file at all is simply no rules yet");
});

test("the owner's chat message is read as a constitution rule only when it is one", () => {
  for (const yes of ["Never spend more than $100 per month.", "Never offer discounts exceeding 10%.", "Never contact customers who unsubscribed.", "Never change product prices.",
    "Never purchase recurring subscriptions.", "Never disclose confidential business information.", "Always communicate professionally with customers.",
    "Never delete customer records without authorization.", "For Saunders, never offer discounts exceeding 10%.", "New rule: don't spend over $50 a day", "please never change product prices"]) {
    assert.equal(constitutionRuleIn(yes), true, yes);
  }
  // Not rules: the standing-rule reader's kind of sentence, questions, remarks that merely contain "never", and noise.
  for (const no of ["dont bulk email for saunders until i say so", "What's the weather?", "Never mind", "I never said to change prices, why did you?",
    "Should we never change product prices?", "The site never offers discounts exceeding 10%, right", "Never spend money", "x".repeat(500)]) {
    assert.equal(constitutionRuleIn(no), false, no.slice(0, 40));
  }
});
