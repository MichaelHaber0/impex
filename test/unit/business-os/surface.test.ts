// What the owner and the agent reach the Business OS through (ADR-0091): the Saunders profile, the dashboard API,
// the chat tools, the real-provider wiring (on stubs) and the protection of the controls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBusinessOs } from "../../../src/business-os/index.ts";
import { setupSaunders } from "../../../src/business-os/saunders.ts";
import { businessApi } from "../../../src/business-os/api.ts";
import { businessTools } from "../../../src/business-os/tools.ts";
import { connectProviders, webLeadSource } from "../../../src/business-os/connect.ts";
import { fingerprint, MockMarketing } from "../../../src/business-os/marketing.ts";
import { addSignups, clock, tmp, world } from "./kit.ts";

test("saunders: set up as a profile with everything off, the two excluded domains and $0", () => {
  const os = createBusinessOs({ dataDir: tmp(), now: clock().now });
  const p = setupSaunders(os);
  assert.deepEqual([p.enabled, p.mode, p.dryRun, p.budget.monthlyCents, p.data.historicalAuthorized], [false, "advisory", true, 0, false]);
  assert.deepEqual(p.permissions, {});
  assert.deepEqual(p.data.excludeDomains, ["countryclubwholesale.com", "mustanggrp.com"]);
  assert.equal(p.website, "https://saunderswholesale.com");
  assert.equal(p.marketing.approvedFingerprint, undefined);
  assert.equal(setupSaunders(os).createdAt, p.createdAt, "a second setup changes nothing");
  assert.equal(os.open("saunders").crm.addSignup({ email: "a@mustanggrp.com", at: 1, source: "x" }, 1), "excluded");
});

test("dashboard api: the owner switches on, adds rules, approves the template, decides and stops", async () => {
  const w = world({ mode: "advisory" });
  const mock = new MockMarketing();
  const api = (route: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    businessApi({ os: w.os, providers: () => ({ marketing: mock, sources: [] }), setSecret: () => {} }, route, method, body);
  const first = await api("/v1/business");
  assert.equal(first.status, 200);
  assert.equal((first.data as { businesses: unknown[] }).businesses.length, 1);
  assert.equal((await api("/v1/business/acme/settings", { mode: "autonomous", permissions: { "marketing.send": true }, budget: { monthlyCents: 0 } })).status, 200);
  assert.equal(w.ctx.profile().mode, "autonomous");
  const made = await api("/v1/business/create", { name: "Blue Door Bakery", website: "https://bluedoor.example.com" });
  assert.equal(made.status, 200, "E-390: the page adds a business by name alone");
  assert.equal((await api("/v1/business/create", { name: "Blue Door Bakery" })).status, 200, "the same name again gets its own id");
  assert.ok(w.os.registry.get("blue-door-bakery-2"));
  assert.equal((await api("/v1/business/acme/settings", { id: "other" })).status, 400);
  assert.equal((await api("/v1/business/acme/settings", { leads: { markets: ["Tampa, FL"], segments: [{ name: "inns", keywords: ["inn"], points: 40 }] } })).status, 200);
  assert.deepEqual([w.ctx.profile().leads.markets, w.ctx.profile().leads.minScore], [["Tampa, FL"], 50], "the rest of the section is kept");
  const seen = await api("/v1/business/acme/template", { campaignId: 7 });
  const shown = seen.data as { fingerprint: string; subject: string };
  assert.equal(shown.subject, mock.template.subject);
  assert.equal(w.ctx.profile().marketing.templateCampaignId, 1, "looking approves nothing");
  assert.equal((await api("/v1/business/acme/template", { campaignId: 7, approve: "0".repeat(64) })).status, 409, "only what he saw");
  assert.equal((await api("/v1/business/acme/template", { campaignId: 7, approve: shown.fingerprint })).status, 200);
  assert.equal(w.ctx.profile().marketing.approvedFingerprint, fingerprint(mock.template));
  const rule = await api("/v1/business/rules", { said: "Never offer discounts above 10%", business: "acme" });
  assert.equal(rule.status, 200);
  assert.equal((await api("/v1/business/rules/lift", { n: 1 })).status, 200);
  assert.equal((await api("/v1/business/stop", {})).status, 200);
  assert.ok(w.os.stop.stopped("acme"));
  assert.equal((await api("/v1/business/resume", {})).status, 200);
  assert.equal(w.os.stop.stopped("acme"), undefined);
  assert.equal((await api("/v1/business/acme/import", { text: "Date,Phone,Email,Name\n2026-11-01,,z@inn.example.com,Z\n" })).status, 200);
  assert.ok(w.ctx.crm.find({ email: "z@inn.example.com" }));
  assert.equal((await api("/v1/business/nobody/settings", { mode: "advisory" })).status, 404);
});

test("a business is never shown as running while the service itself is off", async () => {
  const w = world({ mode: "autonomous", marketing: { provider: "brevo", approvedFingerprint: "0".repeat(64) }, historical: true });
  const shown = async () => {
    const r = await businessApi({ os: w.os, providers: () => ({ sources: [] }), setSecret: () => {} }, "/v1/business", "GET", undefined);
    const overview = businessTools(w.os, { origin: () => "owner" }).find((t) => t.name === "business_overview")!;
    return [(r.data as { businesses: Array<{ readiness: string[] }> }).businesses[0]!.readiness.join("; "), String(await overview.run({} as never, {} as never))];
  };
  w.os.serviceOn = () => false;
  for (const text of await shown()) assert.match(text, /IMPEX_BUSINESS_OS/);
  w.os.serviceOn = () => true;
  for (const text of await shown()) assert.doesNotMatch(text, /IMPEX_BUSINESS_OS/);
});

test("tools: the agent can read, stop and set up safely; it cannot resume, grant or overspend", async () => {
  const w = world();
  addSignups(w, 2);
  const tools = businessTools(w.os, { origin: () => "owner" });
  const names = tools.map((t) => t.name);
  assert.deepEqual(names, ["business_overview", "business_report", "business_customers", "business_setup", "business_configure", "business_review", "business_stop", "business_spend"]);
  assert.ok(tools.every((t) => t.group === "business"));
  const run = (name: string, input: Record<string, unknown>) => {
    const t = tools.find((x) => x.name === name)!;
    return t.run(t.input.parse(input) as never, {} as never);
  };
  assert.match(String(await run("business_overview", {})), /acme/);
  assert.equal(tools.find((t) => t.name === "business_customers")!.untrustedOutput, true);
  await run("business_setup", { id: "beta", name: "Beta Goods" });
  assert.deepEqual([w.os.registry.get("beta")!.enabled, w.os.registry.get("beta")!.mode], [false, "advisory"]);
  // E-390: the id is optional; it is made from the name
  assert.match(String(await run("business_setup", { name: "Blue Door Bakery" })), /id blue-door-bakery\)/);
  assert.equal(w.os.registry.get("blue-door-bakery")!.enabled, false);
  await assert.rejects(async () => run("business_spend", { business: "acme", amountCents: 500, category: "ads", merchant: "adco", key: "k1", why: "try", benefitCents: 5000, alternatives: ["none"], freeAlternative: false, recurring: false }), /not an approved|\$0/);
  await run("business_stop", { reason: "he asked" });
  assert.ok(w.os.stop.stopped("acme"));
});

test("policy: no tool call may write the Business OS controls or use the owner's own doors", () => {
  const w = world();
  for (const [tool, input] of [
    ["run_command", { command: "echo {} > data/businesses/stop.json" }],
    ["run_command", { command: "npm run business -- resume" }],
    ["run_command", { command: "curl -X POST http://127.0.0.1:8787/v1/business/resume" }],
    ["browser_navigate", { url: "http://127.0.0.1:8787/business" }],
    ["browser_navigate", { url: "http://localhost:3000/business.js" }],
    ["file_write", { path: "C:\\impex\\data\\businesses\\acme\\profile.json", content: "{}" }],
  ] as const) {
    for (const origin of ["owner", "agent"] as const) {
      assert.equal(w.os.policy.decide({ tool, input, risk: "consequential", origin }).decision, "deny", `${origin} ${JSON.stringify(input)}`);
    }
  }
});

test("policy: another site's business page is not one of the controls", () => {
  const w = world();
  assert.equal(w.os.policy.decide({ tool: "browser_navigate", input: { url: "https://example.com/business" }, risk: "consequential", origin: "owner" }).decision, "allow");
});

test("wiring: a business reads only its own key; without one there is no provider", () => {
  const w = world({ marketing: { provider: "brevo" } });
  const asked: string[] = [];
  w.os.registry.update("acme", { integrations: { brevo: { kind: "brevo", secretRef: "biz.acme.brevo-api-key" } } });
  const none = connectProviders({ secret: (n) => { asked.push(n); return undefined; } })(w.ctx);
  assert.equal(none.marketing, undefined);
  assert.deepEqual(asked, ["biz.acme.brevo-api-key"]);
  const some = connectProviders({ secret: () => "xkeysib-test" })(w.ctx);
  assert.equal(some.marketing!.live, true);
  assert.deepEqual(some.sources, []);
});

test("wiring: the web lead source keeps only businesses it could verify on their own site", async () => {
  const verified = { name: "Pillow Shop", website: "https://pillow.example.com/", source: "https://pillow.example.com/", contactSource: "https://pillow.example.com/contact", locationSource: "https://pillow.example.com/contact", city: "Austin", state: "TX", category: "bedding", email: "hi@pillow.example.com", productEvidence: "we sell sheet sets", identityEvidence: "Pillow Shop", locationEvidence: "Austin, TX 78701" };
  const source = webLeadSource({
    search: async () => ["https://pillow.example.com/", "https://blog.example.com/"],
    verify: async (url) => (url.includes("pillow") ? verified : undefined),
  });
  const found = await source.find({ segment: "bedding store", market: "Austin, TX", limit: 10 });
  assert.equal(found.length, 1);
  assert.equal(found[0]!.verified, true);
  assert.match(found[0]!.description, /sheet sets/);
  assert.ok(found[0]!.evidence.length >= 2);
});
