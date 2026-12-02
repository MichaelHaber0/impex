// The central policy engine (ADR-0091): every consequential action passes it before it runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BusinessRegistry } from "../../../src/business-os/registry.ts";
import { Constitution } from "../../../src/business-os/constitution.ts";
import { EmergencyStop } from "../../../src/business-os/stop.ts";
import { PolicyEngine, policyGate, type PolicyCall } from "../../../src/business-os/policy.ts";
import { createDirectiveStore } from "../../../src/directives/store.ts";

const T0 = Date.parse("2026-12-02T15:00:00Z");
const OWNER = { via: "cli" } as const;

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-bos-"));
  const registry = new BusinessRegistry(dir, () => T0);
  const constitution = new Constitution(dir, () => T0);
  const stop = new EmergencyStop(dir, () => T0);
  registry.create({ id: "acme", name: "Acme Supply", website: "https://acmesupply.example", knowledge: { confidentialTerms: ["Project Falcon"] } });
  registry.create({ id: "other", name: "Other Goods", website: "https://othergoods.example" });
  const suppressed = new Set<string>();
  const audit: Array<{ business: string; event: string }> = [];
  const engine = new PolicyEngine({ registry, constitution, stop, suppressed: (b, e) => suppressed.has(`${b}:${e}`), audit: (business, event) => audit.push({ business, event }) });
  return { dir, registry, constitution, stop, engine, suppressed, audit };
}
const send = (o: Partial<PolicyCall> = {}): PolicyCall => ({ business: "acme", kind: "marketing.send", tool: "campaign_send", input: {}, risk: "consequential", origin: "worker", ...o });

test("policy: read-only calls always pass; a disabled or advisory business sends nothing by itself", () => {
  const w = world();
  assert.equal(w.engine.decide({ tool: "web_search", input: { q: "acme" }, risk: "read_only", origin: "agent" }).decision, "allow");
  assert.equal(w.engine.decide(send()).decision, "deny", "not enabled");
  w.registry.update("acme", { enabled: true }, OWNER);
  const d = w.engine.decide(send());
  assert.equal(d.decision, "deny");
  assert.match((d as { reason: string }).reason, /advisory/);
});

test("policy: approval mode asks; autonomous allows only what the owner permitted (standing authorization, no repeat asks)", () => {
  const w = world();
  w.registry.update("acme", { enabled: true, mode: "approval" }, OWNER);
  assert.equal(w.engine.decide(send()).decision, "ask");
  w.registry.update("acme", { mode: "autonomous", permissions: { "marketing.send": true } }, OWNER);
  for (let i = 0; i < 5; i++) assert.equal(w.engine.decide(send()).decision, "allow");
  assert.equal(w.engine.decide(send({ kind: "support.reply" })).decision, "ask", "a kind without a standing permission still asks");
  assert.equal(w.engine.decide(send({ business: "other" })).decision, "deny", "another business's permission is not this one's");
});

test("policy: the constitution beats mode and permissions", () => {
  const w = world();
  w.registry.update("acme", { enabled: true, mode: "autonomous", permissions: { "marketing.send": true, "price.change": true, "records.delete": true, spend: true, "external.other": true } }, OWNER);
  w.constitution.add("Never change prices", { owner: OWNER });
  w.constitution.add("Never offer discounts above 10%", { owner: OWNER });
  w.constitution.add("Never delete customer records without authorization", { owner: OWNER });
  w.constitution.add("Never contact unsubscribed customers", { owner: OWNER });
  w.constitution.add("Never disclose confidential business information", { owner: OWNER });
  w.constitution.add("Always communicate professionally", { owner: OWNER });
  const price = w.engine.decide(send({ kind: "price.change" }));
  assert.equal(price.decision, "deny");
  assert.match((price as { rule?: string }).rule ?? "", /^B1$/);
  assert.equal(w.engine.decide(send({ kind: "external.other", discountPct: 15 })).decision, "deny");
  assert.equal(w.engine.decide(send({ kind: "external.other", discountPct: 10 })).decision, "allow");
  assert.equal(w.engine.decide(send({ kind: "records.delete" })).decision, "deny", "a worker cannot give the owner's yes: refused and escalated");
  assert.equal(w.engine.decide(send({ kind: "records.delete", origin: "owner" })).decision, "ask");
  w.suppressed.add("acme:gone@inn.example");
  assert.equal(w.engine.decide(send({ recipients: ["ok@inn.example", "Gone@inn.example"] })).decision, "deny");
  assert.equal(w.engine.decide(send({ recipients: ["ok@inn.example"] })).decision, "allow");
  assert.equal(w.engine.decide(send({ content: "Our Project Falcon launches soon" })).decision, "deny");
  assert.equal(w.engine.decide(send({ content: "Here is the key sk-live-abcdefghijklmnop1234" })).decision, "deny");
  assert.equal(w.engine.decide(send({ content: "THIS IS YOUR LAST CHANCE TO BUY OUR SHEETS RIGHT NOW!!!" })).decision, "deny");
  assert.equal(w.engine.decide(send({ content: "Hello, our winter sheet sets are back in stock. Reply to order." })).decision, "allow");
  assert.ok(w.audit.some((a) => a.business === "acme" && a.event === "policy_deny"));
});

test("policy: spending passes only through the budget ledger", () => {
  const w = world();
  w.registry.update("acme", { enabled: true, mode: "autonomous", permissions: { spend: true } }, OWNER);
  const d = w.engine.decide(send({ kind: "spend" }));
  assert.equal(d.decision, "deny");
  assert.match((d as { reason: string }).reason, /budget ledger/);
  assert.equal(w.engine.decide(send({ kind: "spend", reserved: true })).decision, "allow");
  w.constitution.add("Never spend money", { business: "acme", owner: OWNER });
  assert.equal(w.engine.decide(send({ kind: "spend", reserved: true })).decision, "deny");
});

test("policy: the emergency stop blocks every external action of the business, whatever its mode", () => {
  const w = world();
  w.registry.update("acme", { enabled: true, mode: "autonomous", permissions: { "marketing.send": true } }, OWNER);
  w.stop.stop({ business: "acme", reason: "wrong template", by: "dashboard" });
  const d = w.engine.decide(send());
  assert.equal(d.decision, "deny");
  assert.match((d as { reason: string }).reason, /emergency stop/i);
  w.stop.resume({ business: "acme", owner: OWNER });
  assert.equal(w.engine.decide(send()).decision, "allow");
  w.stop.stop({ reason: "everything", by: "cli" });
  assert.equal(w.engine.decide({ tool: "email_send", input: { to: "a@b.example", body: "hi" }, risk: "consequential", origin: "owner" }).decision, "deny", "a global stop holds the agent's sends too");
  assert.equal(w.engine.decide({ tool: "edit_code", input: { path: "src/x.ts" }, risk: "reversible", origin: "owner" }).decision, "allow", "local reversible work goes on");
  assert.equal(w.engine.decide({ tool: "web_search", input: {}, risk: "read_only", origin: "agent" }).decision, "allow");
});

test("policy: agent tool calls are read by name and input (business, kind, discount, recipients)", () => {
  const w = world();
  w.constitution.add("Never offer discounts above 10%", { business: "acme", owner: OWNER });
  w.constitution.add("Never change prices", { business: "acme", owner: OWNER });
  w.constitution.add("Never purchase recurring subscriptions", { owner: OWNER });
  const agent = (tool: string, input: unknown): PolicyCall => ({ tool, input, risk: "consequential", origin: "owner" });
  assert.equal(w.engine.resolveBusiness(agent("x", { note: "for Acme Supply" })), "acme");
  assert.equal(w.engine.resolveBusiness(agent("x", { url: "https://www.acmesupply.example/admin" })), "acme");
  assert.equal(w.engine.resolveBusiness(agent("x", { note: "macmesa" })), undefined);
  assert.equal(w.engine.decide(agent("shopify__create-discount", { shop: "acmesupply.example", percentage: 25 })).decision, "deny");
  assert.equal(w.engine.decide(agent("shopify__create-discount", { shop: "acmesupply.example", percentage: 5 })).decision, "allow");
  assert.equal(w.engine.decide(agent("shopify__create-discount", { shop: "acmesupply.example", code: "BIG" })).decision, "ask", "a discount of unknown size needs the owner");
  assert.equal(w.engine.decide(agent("shopify__product_variant_update", { shop: "acmesupply.example", price: "9.99" })).decision, "deny");
  assert.equal(w.engine.decide(agent("shopify__product_variant_update", { shop: "othergoods.example", price: "9.99" })).decision, "allow", "the rule is for acme only");
  assert.equal(w.engine.decide(agent("shopify__product_variant_update", { variant: 12, price: "9.99" })).decision, "deny", "no business named: a scoped rule applies (the safer reading)");
  assert.equal(w.engine.decide(agent("billing_subscribe", { plan: "pro", interval: "monthly" })).decision, "deny");
  assert.equal(w.engine.decide(agent("email_send", { to: "a@b.example", subject: "Hi", body: "A quick note." })).decision, "allow");
});

test("policy: a rule plain code could not read fully needs the owner's yes for what it names", () => {
  const w = world();
  w.constitution.add("Never mention competitors by name", { owner: OWNER });
  const d = w.engine.decide({ tool: "email_send", input: { to: "a@b.example", body: "Unlike other competitors we mention every name" }, risk: "consequential", origin: "owner" });
  assert.equal(d.decision, "ask");
  assert.equal(w.engine.decide({ tool: "email_send", input: { to: "a@b.example", body: "Your order shipped." }, risk: "consequential", origin: "owner" }).decision, "allow");
});

test("policy gate: directives first, then policy; a deny is a hold and an ask is a review", () => {
  const w = world();
  const directives = createDirectiveStore({ dataDir: w.dir, now: () => T0 });
  let origin: "owner" | "agent" = "owner";
  const gate = policyGate(w.engine, directives, () => origin);
  const call = { tool: "email_send", input: { to: "a@b.example", body: "hello" }, risk: "consequential" as const };
  assert.equal(gate.check(call), undefined);
  assert.equal(gate.review?.(call), undefined);
  w.constitution.add("Never delete customer records without authorization", { owner: OWNER });
  const del = { tool: "crm_delete_customer", input: { id: "c1" }, risk: "consequential" as const };
  assert.equal(gate.check(del), undefined);
  assert.match(gate.review?.(del) ?? "", /owner/i);
  w.stop.stop({ reason: "halt", by: "cli" });
  const held = gate.check(call);
  assert.match(held?.text ?? "", /emergency stop/i);
  assert.equal(held?.directive, undefined);
  w.stop.resume({ owner: OWNER });
  directives.add({ said: "no email until i say so", actions: ["email"] });
  assert.equal(gate.check(call)?.directive?.n, 1, "the owner's directive answers first");
  // The legacy sales engine's own check: a known kind and business.
  origin = "agent";
  w.registry.update("acme", { enabled: true }, OWNER);
  assert.match(gate.check({ tool: "acme_outreach", input: {}, risk: "consequential", kind: "bulk_email", business: "acme" })?.text ?? "", /rule 1|advisory/);
});

test("policy: a constitution that cannot be read holds every external action (fail closed), and says so", () => {
  const w = world();
  w.constitution.add("Never change prices", { owner: OWNER });
  fs.writeFileSync(path.join(w.dir, "businesses", "constitution.json"), "{ cut off");
  const d = w.engine.decide({ tool: "email_send", input: { to: "a@b.example", body: "hi" }, risk: "consequential", origin: "owner" });
  assert.equal(d.decision, "deny");
  assert.match((d as { reason: string }).reason, /constitution cannot be read/i);
  assert.equal(w.engine.decide({ tool: "web_search", input: {}, risk: "read_only", origin: "owner" }).decision, "allow");
  assert.equal(w.engine.decide({ tool: "edit_code", input: { path: "src/x.ts" }, risk: "reversible", origin: "owner" }).decision, "allow", "local work that no rule could cover goes on");
});

test("protected controls: IMPEX's own code tools never rewrite what holds it to the owner's rules", async () => {
  const { codeTools, isProtectedControl } = await import("../../../src/tools/builtin/code.ts");
  const { claudeArgs } = await import("../../../src/self/claude.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-self-"));
  fs.mkdirSync(path.join(root, "src", "business-os"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "business-os", "policy.ts"), "export const x = 1;\n");
  fs.writeFileSync(path.join(root, "src", "business-os", "leads.ts"), "export const x = 1;\n");
  const tools = codeTools({ workspace: path.join(root, "workspace"), selfRoot: root });
  const write = tools.find((t) => t.name === "write_code")!;
  const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };
  for (const rel of ["src/governor.ts", "src/directives/store.ts", "src/business-os/policy.ts", "src/business-os/constitution.ts", "src/business-os/budget.ts", "src/business-os/stop.ts", "src/business-os/registry.ts"]) {
    assert.equal(isProtectedControl(root, path.join(root, rel)), true, rel);
    await assert.rejects(write.run({ path: path.join(root, rel), content: "export {};", overwrite: true } as never, ctx), /hold IMPEX to Michael's rules/, rel);
  }
  assert.equal(fs.readFileSync(path.join(root, "src", "business-os", "policy.ts"), "utf8"), "export const x = 1;\n");
  assert.equal(isProtectedControl(root, path.join(root, "src", "business-os", "leads.ts")), false);
  assert.equal(isProtectedControl(root, path.join(root, "src", "Business-OS", "Policy.ts")), true, "the same file in another letter case");
  const args = claudeArgs("task");
  const denied = args[args.indexOf("--disallowedTools") + 1]!.split(",");
  for (const d of ["Edit(./src/governor.ts)", "Edit(./src/directives/**)", "Edit(./src/business-os/policy.ts)", "Edit(./src/business-os/constitution.ts)"]) assert.ok(denied.includes(d), d);
});
