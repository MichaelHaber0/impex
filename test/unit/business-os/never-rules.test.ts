// "Never email @this domain" and "never mention that company" are exact rules: refused by code for everyone, the
// older Saunders outreach included, and nothing else is held by them (ADR-0091). Mocks and stubs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compileRule, Constitution, constitutionRuleIn } from "../../../src/business-os/constitution.ts";
import { createBusinessOs } from "../../../src/business-os/index.ts";
import { policyGate } from "../../../src/business-os/policy.ts";
import { createSalesEngine } from "../../../src/business/engine.ts";
import { emptyState, loadSales, saveSales, type Lead } from "../../../src/business/sales.ts";
import { setupSaunders } from "../../../src/business-os/saunders.ts";
import { addSignups, T0, tmp, world, type World } from "./kit.ts";

const SAID = "Never mention Country Club Wholesale or Mustang Group. Never send emails to an email with @countryclubwholesale or @mustanggrp. Dont spend money unless i say u can.";
const email = (w: World, to: string, body = "Hello, our sheets are back in stock.", origin: "owner" | "agent" | "worker" = "owner") =>
  w.os.policy.decide({ tool: "email_send", input: { to, subject: "Sheets", body }, risk: "consequential", origin }).decision;

test("the rule is read exactly: two names never mentioned, two domains never emailed, no spending", () => {
  const r = compileRule(SAID);
  assert.equal(r.exact, true);
  assert.deepEqual(r.policies, [
    { kind: "no_mention", phrases: ["Country Club Wholesale", "Mustang Group"] },
    { kind: "no_contact", domains: ["countryclubwholesale", "mustanggrp"] },
    { kind: "spend_limit", period: "month", cents: 0 },
  ]);
  for (const said of ["Never email boss@mustanggrp.com", "Don't contact anyone at mustanggrp.com", "Never mention \"mustang group\""]) assert.equal(compileRule(said).exact, true, said);
  assert.equal(constitutionRuleIn("Never email @mustanggrp"), true);
  assert.equal(constitutionRuleIn("Never mention Mustang Group"), true);
});

test("a condition or a general topic is not turned into a flat ban", () => {
  for (const said of ["Never email boss@mustanggrp.com unless I say so", "Never mention prices to new customers", "Never mention Mustang Group without asking me"]) {
    assert.equal(compileRule(said).policies.some((p) => p.kind === "no_contact" || p.kind === "no_mention"), false, said);
  }
});

test("it refuses what it names, for the owner's tasks too, and holds nothing else", () => {
  const w = world();
  w.os.constitution.add(SAID, { owner: { via: "dashboard" } });
  for (const origin of ["owner", "agent", "worker"] as const) {
    assert.equal(email(w, "sam@countryclubwholesale.com", undefined, origin), "deny", origin);
    assert.equal(email(w, "sam@shop.mustanggrp.net", undefined, origin), "deny", origin);
  }
  assert.equal(email(w, "buyer@linenshop.example.com", "We beat Mustang  Group on price."), "deny");
  assert.equal(email(w, "buyer@linenshop.example.com", "See countryclubwholesale.com"), "deny");
  assert.equal(email(w, "buyer@linenshop.example.com", "Saunders Wholesale sends wholesale emails to your club."), "allow");
  assert.equal(w.os.policy.decide({ tool: "write_note", input: { text: "Watch what Mustang Group charges" }, risk: "reversible", origin: "owner" }).decision, "allow", "his own notes may name them");
});

test("a campaign leaves the excluded address out and still goes to the rest", async () => {
  const w = world();
  addSignups(w, 2);
  w.ctx.crm.addSignup({ email: "sam@mustanggrp.com", name: "Sam", at: T0 - 1000, source: "form", optIn: true }, T0);
  w.os.constitution.add(SAID, { owner: { via: "dashboard" } });
  const r = await w.marketing.dispatch({ audience: w.ctx.crm.segments(T0).prospective, label: "A", now: T0 });
  assert.equal(r.status, "sent");
  assert.equal(w.mock.allSent.length, 2);
  assert.ok(!w.mock.allSent.includes("sam@mustanggrp.com"));
});

test("a rule saved by the earlier reader is read exactly from now on", () => {
  const dir = tmp();
  const file = path.join(dir, "businesses", "constitution.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = { id: "r_old", n: 1, said: SAID, policies: [{ kind: "keywords", words: ["send", "emails", "email"] }, { kind: "spend_limit", period: "month", cents: 0 }], exact: false, status: "active", createdAt: "2026-12-02T15:08:19.276Z", by: "dashboard" };
  fs.writeFileSync(file, JSON.stringify({ rules: [old] }));
  const [rule] = new Constitution(dir).active();
  assert.deepEqual(rule!.policies.map((p) => p.kind), ["no_mention", "no_contact", "spend_limit"]);
  assert.equal(rule!.exact, true);
});

test("the older Saunders outreach skips an excluded store and a banned name, and writes to the others", async () => {
  const dir = tmp();
  const file = path.join(dir, "business", "sales.json");
  const THU_10AM = Date.parse("2026-11-19T15:00:00Z");
  const st = emptyState(THU_10AM);
  const lead = (address: string, company: string): Lead => ({ email: address, company, domain: address.split("@")[1]!, kind: "linen store", place: "Columbus, OH", status: "new", foundAt: new Date(THU_10AM).toISOString() });
  st.leads.push(lead("buyer@mustanggrp.com", "Mustang"), lead("buyer@linenshop.com", "Linen Shop"));
  saveSales(file, st);
  const sent: string[] = [];
  const gmail = {
    profile: async () => ({ emailAddress: "saunderswholesalesales@gmail.com" }), listIds: async () => [], search: async () => [],
    read: async (id: string) => ({ id, threadId: "t1", from: "", to: "", cc: "", subject: "", date: "", text: "", attachments: [], labels: [], messageId: "<m@x>" }),
    send: async (m: { to: string }) => (sent.push(m.to), { id: "s1", threadId: "t1" }),
  };
  const os = createBusinessOs({ dataDir: dir, now: () => THU_10AM });
  os.constitution.add(SAID, { owner: { via: "dashboard" } });
  const engine = createSalesEngine({
    file, gmail: gmail as never, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => THU_10AM, rand: () => 0.9, log: () => {},
    complete: async () => "", notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch, sleep: async () => {},
    directives: policyGate(os.policy, { check: () => undefined }, () => "agent"),
  });
  assert.match(await engine.sendNext(), /^held by rule B1/);
  assert.equal(await engine.sendNext(), "sent first");
  assert.deepEqual(sent, ["buyer@linenshop.com"]);
  assert.equal(loadSales(file, THU_10AM).leads[0]!.status, "skipped");
});

test("a business's own excluded domains are never written to, even with no constitution rule", async () => {
  const w = world();
  w.os.registry.update("acme", { data: { excludeDomains: ["mustanggrp.com"] } } as never, { via: "dashboard" } as never);
  const call = (to: string) => w.os.policy.decide({ tool: "email_send", input: { to, subject: "Acme Linens sheets", body: "Hello" }, risk: "consequential", origin: "agent", business: "acme" }).decision;
  assert.equal(call("sam@mustanggrp.com"), "deny");
  assert.equal(call("sam@shop.mustanggrp.com"), "deny");
  assert.equal(call("buyer@linenshop.example.com"), "allow");
});

test("the older Saunders outreach skips a store on a domain the Saunders profile excludes", async () => {
  const dir = tmp();
  const file = path.join(dir, "business", "sales.json");
  const THU_10AM = Date.parse("2026-11-19T15:00:00Z");
  const st = emptyState(THU_10AM);
  const lead = (address: string, company: string): Lead => ({ email: address, company, domain: address.split("@")[1]!, kind: "linen store", place: "Columbus, OH", status: "new", foundAt: new Date(THU_10AM).toISOString() });
  st.leads.push(lead("buyer@countryclubwholesale.com", "Club"), lead("buyer@linenshop.com", "Linen Shop"));
  saveSales(file, st);
  const sent: string[] = [];
  const gmail = {
    profile: async () => ({ emailAddress: "saunderswholesalesales@gmail.com" }), listIds: async () => [], search: async () => [],
    read: async (id: string) => ({ id, threadId: "t1", from: "", to: "", cc: "", subject: "", date: "", text: "", attachments: [], labels: [], messageId: "<m@x>" }),
    send: async (m: { to: string }) => (sent.push(m.to), { id: "s1", threadId: "t1" }),
  };
  const os = createBusinessOs({ dataDir: dir, now: () => THU_10AM });
  setupSaunders(os);
  const engine = createSalesEngine({
    file, gmail: gmail as never, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => THU_10AM, rand: () => 0.9, log: () => {},
    complete: async () => "", notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch, sleep: async () => {},
    directives: policyGate(os.policy, { check: () => undefined }, () => "agent"),
  });
  assert.match(await engine.sendNext(), /^held by rule/);
  assert.equal(await engine.sendNext(), "sent first");
  assert.deepEqual(sent, ["buyer@linenshop.com"]);
});
