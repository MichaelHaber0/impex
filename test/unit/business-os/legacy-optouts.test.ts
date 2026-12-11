// E-79: opt-outs the retired outreach engines recorded are carried into the Business OS suppression list. Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { Crm } from "../../../src/business-os/crm.ts";
import { importLegacyOptOuts, readLegacyOptOuts } from "../../../src/business-os/legacy-optouts.ts";
import { profileSchema } from "../../../src/business-os/registry.ts";

const T0 = Date.parse("2026-12-11T10:00:00Z");
const key = (email: string) => createHash("sha256").update(("email:" + email).toLowerCase()).digest("hex");
const salesHash = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");

function oldFiles() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-legacy-"));
  fs.mkdirSync(path.join(dir, "business"), { recursive: true });
  fs.writeFileSync(path.join(dir, "business", "sales.json"), JSON.stringify({
    version: 1, leads: [
      { email: "Stop@shop-a.example", status: "unsubscribed" },
      { email: "gone@shop-b.example", status: "bounced" },
      { email: "keep@shop-c.example", status: "existing" },
      { email: "sent@shop-d.example", status: "sent" },
    ],
    suppressed: [salesHash("keep@shop-c.example"), salesHash("shop-a.example")],
  }));
  fs.mkdirSync(path.join(dir, "sales-operations"), { recursive: true });
  const db = new DatabaseSync(path.join(dir, "sales-operations", "ledger.sqlite"));
  db.exec("CREATE TABLE suppressed (email TEXT PRIMARY KEY, reason TEXT NOT NULL)");
  const ins = db.prepare("INSERT INTO suppressed VALUES (?, ?)");
  ins.run(key("no@thanks.example"), "customer opt-out");
  ins.run(key("revoked@thanks.example"), "consent revoked");
  ins.run(key("prior@thanks.example"), "prior campaign recipient");
  db.close();
  return dir;
}
const crmWith = () => new Crm(new BusinessDb(":memory:"), () => profileSchema.parse({ id: "acme", name: "Acme", createdAt: "x", updatedAt: "x", data: { historicalAuthorized: true } }));

test("reading: only opt-outs and bounces, never existing contacts, prior recipients or the mixed hash list", () => {
  const r = readLegacyOptOuts(oldFiles());
  assert.deepEqual(r.addresses.map((a) => [a.email, a.reason]).sort(), [["gone@shop-b.example", "bounced"], ["stop@shop-a.example", "unsubscribed"]]);
  assert.equal(r.hashes.length, 2);
  assert.deepEqual(r.skipped, { ledgerOther: 1, salesHashList: 2 });
});

test("a dry run counts and changes nothing", () => {
  const crm = crmWith();
  const r = importLegacyOptOuts(crm, oldFiles(), T0, false);
  assert.equal(r.applied, false);
  assert.equal(r.addresses, 2);
  assert.equal(crm.isSuppressed("stop@shop-a.example"), false);
});

test("applied: the old opt-outs are not mailed, now or when the same address is added later; others still are", () => {
  const crm = crmWith();
  const known = crm.upsert({ email: "no@thanks.example", source: "csv", consent: "customer" }, T0)!;
  const fine = crm.upsert({ email: "keep@shop-c.example", source: "csv", consent: "customer" }, T0)!;
  assert.equal(crm.eligibility(known).eligible, true, "before the import the old opt-out would be mailed");
  const dir = oldFiles();
  const r = importLegacyOptOuts(crm, dir, T0, true);
  assert.deepEqual([r.addresses, r.hashes, r.customersMarked], [2, 2, 1]);
  assert.equal(crm.eligibility(crm.get(known.id)!).eligible, false);
  assert.equal(crm.get(known.id)!.marketing, "unsubscribed");
  assert.equal(crm.eligibility(crm.get(fine.id)!).eligible, true, "an existing contact is not an opt-out");
  assert.equal(crm.isSuppressed("Stop@Shop-A.example"), true);
  assert.equal(crm.isSuppressed("gone@shop-b.example"), true);
  const later = crm.upsert({ email: "revoked@thanks.example", source: "signup", consent: "signup" }, T0 + 1000)!;
  assert.equal(crm.eligibility(later).eligible, false, "a hashed opt-out blocks an address first seen after the import");
  assert.equal(crm.isSuppressed("prior@thanks.example"), false);
  // Twice is the same as once.
  const again = importLegacyOptOuts(crm, dir, T0 + 5000, true);
  assert.equal(again.addresses, 2);
  assert.equal(crm.db.sql.prepare("SELECT COUNT(*) AS n FROM suppression").get()!.n, 4);
});

test("no old files: nothing found, nothing written", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "impex-legacy-"));
  const r = importLegacyOptOuts(crmWith(), empty, T0, true);
  assert.deepEqual([r.addresses, r.hashes, r.found.salesJson, r.found.ledger], [0, 0, false, false]);
});

test("a ledger complaint stays a complaint, and an old unsubscribe never softens a customer already marked as one", () => {
  const dir = oldFiles();
  const db = new DatabaseSync(path.join(dir, "sales-operations", "ledger.sqlite"));
  db.prepare("INSERT INTO suppressed VALUES (?, ?)").run(key("angry@thanks.example"), "spam complaint");
  db.close();
  const crm = crmWith();
  const angry = crm.upsert({ email: "angry@thanks.example", source: "csv", consent: "customer" }, T0)!;
  importLegacyOptOuts(crm, dir, T0, true);
  assert.equal(crm.get(angry.id)!.marketing, "complained");
  const crm2 = crmWith();
  const c2 = crm2.upsert({ email: "no@thanks.example", source: "csv", consent: "customer" }, T0)!;
  crm2.suppress("no@thanks.example", "complained", T0);
  importLegacyOptOuts(crm2, dir, T0, true);
  assert.equal(crm2.get(c2.id)!.marketing, "complained", "the older unsubscribe row must not overwrite the complaint");
});

test("the plain-address path never softens a complaint either: customer and suppression row stay complained", () => {
  const dir = oldFiles();
  const crm = crmWith();
  const c = crm.upsert({ email: "stop@shop-a.example", source: "csv", consent: "customer" }, T0)!;
  crm.suppress("stop@shop-a.example", "complained", T0);
  importLegacyOptOuts(crm, dir, T0 + 1, true); // sales.json lists stop@shop-a.example as unsubscribed
  assert.equal(crm.get(c.id)!.marketing, "complained");
  const row = (crm as unknown as { db: { sql: { prepare(s: string): { get(k: string): { reason: string } } } } }).db.sql.prepare("SELECT reason FROM suppression WHERE key = ?").get("stop@shop-a.example");
  assert.equal(row.reason, "complained");
});
