// The Business OS readout (evals/business-readout.ts, S-01): what a business in dry run would send if the owner
// activated it, read from a copy so the live business folder is never written, with no customer data in the printout.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBusinessOs } from "../../src/business-os/index.ts";
import { setupSaunders } from "../../src/business-os/saunders.ts";
import { readout, readoutText } from "../../evals/business-readout.ts";

const NOW = Date.parse("2026-12-04T15:00:00Z");
const DAY = 86_400_000;

function saundersOnFile(): string {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-readout-"));
  const osys = createBusinessOs({ dataDir, now: () => NOW });
  setupSaunders(osys);
  const { crm, db } = osys.open("saunders");
  // Two people who opted in, one historical signup, one at a domain Saunders excludes, two paying customers.
  crm.addSignup({ email: "ann@retail.example", name: "Ann", at: NOW - 3 * DAY, source: "form", optIn: true }, NOW);
  crm.addSignup({ email: "bo@linens.example", name: "Bo", at: NOW - 2 * DAY, source: "form", optIn: true }, NOW);
  crm.addSignup({ email: "cy@decor.example", name: "Cy", at: NOW - 40 * DAY, source: "import" }, NOW);
  crm.addSignup({ email: "dee@countryclubwholesale.com", name: "Dee", at: NOW - DAY, source: "form", optIn: true }, NOW);
  crm.recordOrder({ ref: "o-1", at: NOW - 90 * DAY, status: "paid", totalCents: 50_000, items: [{ name: "Bamboo Sheet Set", qty: 10 }], email: "eve@beds.example", name: "Eve" }, "store", NOW);
  crm.recordOrder({ ref: "o-2", at: NOW - 20 * DAY, status: "paid", totalCents: 30_000, items: [{ name: "Bamboo Sheet Set", qty: 6 }], email: "fay@home.example", name: "Fay" }, "store", NOW);
  // What the dry run recorded: a day whose campaign was refused.
  db.audit(NOW - DAY, "cycle_run", "2026-12-03:A", { campaign: "refused" });
  osys.close();
  return dataDir;
}

const digest = (dir: string) => {
  const h = crypto.createHash("sha256");
  for (const f of (fs.readdirSync(dir, { recursive: true }) as string[]).sort()) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isFile()) h.update(f).update(fs.readFileSync(p));
  }
  return h.digest("hex");
};

test("the readout shows what holds Saunders today and what each day would send, from a copy", async () => {
  const dataDir = saundersOnFile();
  const before = digest(path.join(dataDir, "businesses"));
  const r = await readout(dataDir, "saunders", { now: NOW, serviceOn: false });
  assert.equal(digest(path.join(dataDir, "businesses")), before, "the live business folder was changed");

  assert.equal(r.enabled, false);
  assert.equal(r.dryRun, true);
  assert.equal(r.mode, "advisory");
  const gate = (name: string) => r.gates.find((g) => g.gate === name)!;
  assert.equal(gate("dry run").holds, true);
  assert.equal(gate("approved template").holds, true);
  assert.equal(gate("policy: send").holds, true);
  assert.match(gate("policy: send").why, /not switched on/);
  assert.ok(r.blockers.some((b) => /service is off/.test(b)));
  assert.equal(r.activity.cycles.refused, 1);

  const [a, b] = r.ifActivated;
  // Day A: the two who opted in; the historical signup waits for the owner's consent answer; the excluded domain never.
  assert.equal(a!.recipients, 2);
  assert.ok(Object.keys(a!.skipped).some((k) => /historical contact/.test(k)), JSON.stringify(a!.skipped));
  // Day B: paying customers are historical contacts too: nothing goes until the owner confirms marketing use.
  assert.equal(b!.recipients, 0);
  assert.equal(b!.considered, 2);
  assert.ok(Object.keys(b!.skipped).some((k) => /historical contact/.test(k)), JSON.stringify(b!.skipped));

  assert.equal(a!.addresses, undefined);
  assert.doesNotMatch(readoutText(r), /@/, "the printout must carry no addresses");
});

test("--show-recipients lists who would get it, and never the excluded domain", async () => {
  const dataDir = saundersOnFile();
  const r = await readout(dataDir, "saunders", { now: NOW, showRecipients: true });
  assert.deepEqual([...r.ifActivated[0]!.addresses!].sort(), ["ann@retail.example", "bo@linens.example"]);
  assert.ok(!r.ifActivated.some((w) => w.addresses!.some((e) => /countryclubwholesale/.test(e))));
});

test("no Business OS data is a plain error", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "impex-readout-empty-"));
  await assert.rejects(readout(empty), /No Business OS data/);
});
