// The business registry and the emergency stop (ADR-0091): safe defaults, owner-only authority, isolation by folder
// and by credential name, and a stop every process sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { BusinessRegistry, ownsSecret, secretName } from "../../../src/business-os/registry.ts";
import { EmergencyStop } from "../../../src/business-os/stop.ts";
import { OWNER, T0, tmp } from "./kit.ts";

test("a new business starts off, advisory, dry-run, without permissions and with a $0 budget, whatever the input asks for", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  const p = reg.create({ id: "acme", name: "Acme Linens", enabled: true, mode: "autonomous", dryRun: false, permissions: { "marketing.send": true, spend: true }, budget: { monthlyCents: 50_000, categories: ["ads"] } });
  assert.equal(p.enabled, false);
  assert.equal(p.mode, "advisory");
  assert.equal(p.dryRun, true);
  assert.deepEqual(p.permissions, {});
  assert.equal(p.budget.monthlyCents, 0);
  assert.deepEqual(p.budget.categories, []);
  assert.equal(p.activation, undefined);
  assert.throws(() => reg.create({ id: "acme", name: "Another" }), /already exists/);
});

test("only the owner changes what grants authority", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  reg.create({ id: "acme", name: "Acme Linens" });
  for (const patch of [{ mode: "autonomous" as const }, { permissions: { "marketing.send": true } }, { budget: { monthlyCents: 10_000 } }, { dryRun: false }, { enabled: true },
    { data: { historicalAuthorized: true } }, { marketing: { dailyLimit: 100_000 } }, { activation: { at: "2026-12-02", via: "x" } }]) {
    assert.throws(() => reg.update("acme", patch), /Only the owner/, JSON.stringify(patch));
  }
  assert.equal(reg.get("acme")?.mode, "advisory", "and nothing changed");
  assert.equal(reg.update("acme", { description: "Wholesale bedding" }).description, "Wholesale bedding", "ordinary details need no proof");
  const p = reg.update("acme", { mode: "autonomous", permissions: { "marketing.send": true }, enabled: true }, OWNER);
  assert.equal(p.mode, "autonomous");
  assert.equal(p.permissions["marketing.send"], true);
  assert.throws(() => reg.update("nope", { description: "x" }), /No business/);
});

test("a partial change keeps the rest of its section", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  reg.create({ id: "acme", name: "Acme Linens" });
  reg.update("acme", { budget: { monthlyCents: 10_000, categories: ["software"] }, permissions: { "support.reply": true }, marketing: { provider: "mock", templateCampaignId: 4 } }, OWNER);
  const p = reg.update("acme", { budget: { dailyCents: 2_000 }, permissions: { "marketing.send": true }, marketing: { dailyLimit: 250 } }, OWNER);
  assert.equal(p.budget.monthlyCents, 10_000);
  assert.deepEqual(p.budget.categories, ["software"]);
  assert.equal(p.budget.dailyCents, 2_000);
  assert.deepEqual(p.permissions, { "support.reply": true, "marketing.send": true });
  assert.equal(p.marketing.templateCampaignId, 4);
  assert.equal(p.marketing.provider, "mock");
  assert.equal(p.marketing.dailyLimit, 250);
  assert.equal(reg.update("acme", { permissions: { "marketing.send": false } }, OWNER).permissions["marketing.send"], false, "a permission is taken back by setting it false");
});

test("profiles are read back from disk by a new registry, and a broken value never loads", () => {
  const dataDir = tmp();
  const reg = new BusinessRegistry(dataDir, () => T0);
  reg.create({ id: "acme", name: "Acme Linens", objectives: ["Generate profitable orders"] });
  reg.update("acme", { mode: "approval" }, OWNER);
  const restarted = new BusinessRegistry(dataDir);
  assert.equal(restarted.get("acme")?.mode, "approval");
  assert.deepEqual(restarted.get("acme")?.objectives, ["Generate profitable orders"]);
  assert.throws(() => restarted.update("acme", { leads: { targetPerDay: 5_000 } }), /300|too big|expected/i, "the daily lead target can never be above 300");
  fs.writeFileSync(path.join(dataDir, "businesses", "acme", "profile.json"), "{ not json");
  assert.equal(restarted.get("acme"), undefined);
  assert.deepEqual(restarted.list(), []);
});

test("a business's time zone must be one the clock knows: a typo is refused when written, never a RangeError at the first reply (OpenCode review of PR #64)", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  for (const timezone of ["", "Eastern", "America/New_Yrok"]) {
    assert.throws(() => reg.create({ id: "bad", name: "Acme Linens", timezone }), /time zone/, JSON.stringify(timezone));
  }
  assert.equal(reg.create({ id: "acme", name: "Acme Linens" }).timezone, "America/New_York");
  assert.equal(reg.update("acme", { timezone: "Europe/London" }, OWNER).timezone, "Europe/London");
  assert.throws(() => reg.update("acme", { timezone: "Eastern" }, OWNER), /time zone/);
  assert.equal(reg.get("acme")?.timezone, "Europe/London");
});

test("two businesses keep separate folders, and an id that could leave the folder is refused", () => {
  const dataDir = tmp();
  const reg = new BusinessRegistry(dataDir, () => T0);
  reg.create({ id: "acme", name: "Acme Linens" });
  reg.create({ id: "bolt", name: "Bolt Tools" });
  assert.deepEqual(reg.list().map((p) => p.id), ["acme", "bolt"]);
  assert.notEqual(reg.dir("acme"), reg.dir("bolt"));
  assert.ok(fs.existsSync(path.join(dataDir, "businesses", "acme", "profile.json")));
  assert.ok(fs.existsSync(path.join(dataDir, "businesses", "bolt", "profile.json")));
  for (const bad of ["../acme", "acme/../bolt", "Acme", "a", "", "acme bolt", "..", "acme\\x"]) assert.throws(() => reg.dir(bad), /Not a business id/, bad);
  assert.throws(() => reg.create({ id: "../evil", name: "Evil" }));
});

test("a business's credentials must be its own", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  assert.equal(secretName("acme", "brevo-api-key"), "biz.acme.brevo-api-key");
  assert.equal(ownsSecret("acme", "biz.acme.brevo-api-key"), true);
  assert.equal(ownsSecret("acme", "biz.acme2.brevo-api-key"), false);
  assert.equal(ownsSecret("acme", "biz.bolt.brevo-api-key"), false);
  assert.equal(ownsSecret("acme", "sales-brevo-api-key"), false);
  assert.equal(ownsSecret("acme", "biz.acme."), false, "a name, not just the prefix");
  assert.throws(() => reg.create({ id: "acme", name: "Acme Linens", integrations: { brevo: { kind: "brevo", secretRef: "biz.bolt.brevo-api-key" } } }), /biz\.acme\./);
  reg.create({ id: "acme", name: "Acme Linens", integrations: { brevo: { kind: "brevo", secretRef: "biz.acme.brevo-api-key" } } });
  assert.throws(() => reg.update("acme", { integrations: { brevo: { kind: "brevo", secretRef: "provider.groq" } } }), /biz\.acme\./);
});

test("a global stop covers every business; a business stop covers only that one", () => {
  const stop = new EmergencyStop(tmp(), () => T0);
  assert.equal(stop.stopped("acme"), undefined);
  stop.stop({ business: "acme", reason: "bounce spike", by: "dashboard" });
  assert.equal(stop.stopped("acme")?.reason, "bounce spike");
  assert.equal(stop.stopped("bolt"), undefined);
  assert.equal(stop.stopped(), undefined, "work for no business in particular goes on");
  stop.stop({ reason: "owner said stop", by: "chat" });
  assert.equal(stop.stopped("bolt")?.reason, "owner said stop");
  assert.equal(stop.stopped()?.by, "chat");
});

test("anyone can stop; only the owner resumes", () => {
  const stop = new EmergencyStop(tmp(), () => T0);
  stop.stop({ reason: "test", by: "a tool" });
  stop.stop({ business: "acme", reason: "test", by: "a tool" });
  assert.throws(() => stop.resume({ owner: undefined as never }), /Only the owner/);
  assert.ok(stop.stopped("acme"));
  assert.equal(stop.resume({ owner: OWNER }), true);
  assert.ok(stop.stopped("acme"), "lifting the global stop leaves the business's own stop");
  assert.equal(stop.stopped("bolt"), undefined);
  assert.equal(stop.resume({ business: "acme", owner: OWNER }), true);
  assert.equal(stop.stopped("acme"), undefined);
  assert.equal(stop.resume({ business: "acme", owner: OWNER }), false, "nothing left to lift");
});

test("a stop set by one process is seen by another at its next check, and listeners hear it", () => {
  const dataDir = tmp();
  const dashboard = new EmergencyStop(dataDir, () => T0);
  const worker = new EmergencyStop(dataDir, () => T0);
  const heard: string[] = [];
  dashboard.onStop((scope) => heard.push(scope));
  dashboard.onStop(() => { throw new Error("a broken listener"); });
  assert.equal(worker.stopped("acme"), undefined);
  dashboard.stop({ business: "acme", reason: "now", by: "dashboard" });
  dashboard.stop({ reason: "everything", by: "dashboard" });
  assert.equal(worker.stopped("acme")?.reason, "everything");
  assert.deepEqual(heard, ["acme", "*"]);
});

test("a stop file that cannot be read stops everything, never the other way round", () => {
  const dataDir = tmp();
  const stop = new EmergencyStop(dataDir, () => T0);
  stop.stop({ business: "acme", reason: "now", by: "dashboard" });
  fs.writeFileSync(path.join(dataDir, "businesses", "stop.json"), "{ half a file");
  assert.match(stop.stopped("acme")?.reason ?? "", /unreadable/);
  assert.match(stop.stopped("bolt")?.reason ?? "", /unreadable/);
  assert.equal(stop.resume({ owner: OWNER }), true, "the owner clears it");
  assert.equal(stop.stopped("bolt"), undefined);
});

test("E-390: a business needs only a name: its id is made from it and never collides", () => {
  const reg = new BusinessRegistry(tmp(), () => T0);
  assert.equal(reg.idFor("Blue Door Bakery"), "blue-door-bakery");
  reg.create({ id: reg.idFor("Blue Door Bakery"), name: "Blue Door Bakery" });
  assert.equal(reg.idFor("Blue Door Bakery"), "blue-door-bakery-2");
  assert.equal(reg.idFor("  Café Münch & Söhne!! "), "cafe-munch-sohne");
  assert.match(reg.idFor("123"), /^[a-z][a-z0-9-]{1,39}$/);
  assert.match(reg.idFor("日本語"), /^[a-z][a-z0-9-]{1,39}$/);
  assert.match(reg.idFor("x".repeat(200)), /^[a-z][a-z0-9-]{1,39}$/);
  for (const name of ["Blue Door Bakery", "Café Münch", "A", "9 lives"]) reg.create({ id: reg.idFor(name), name: name.length < 2 ? "AA" : name });
});
