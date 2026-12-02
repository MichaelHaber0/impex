// One of several processes racing for the same budget (acceptance check 15). Arguments: database file, key, start time.
import { BusinessDb } from "../../../src/business-os/db.ts";
import { Budget } from "../../../src/business-os/budget.ts";

const [file, key, startAt] = process.argv.slice(2);
const db = new BusinessDb(file!);
const budget = new Budget(db);
while (Date.now() < Number(startAt)) { /* every process starts together */ }
const r = budget.reserve(
  { amountCents: 3_000, category: "software", merchant: "Mailer Co", recurring: false, key: key!, justification: { benefitCents: 9_000, alternatives: ["the free tier"], freeAlternative: false, risk: "low", why: "test" } },
  { month: 10_000, categories: ["software"], merchants: [], recurringAllowed: false },
  Date.parse("2026-12-02T15:00:00Z"),
);
process.stdout.write(r.ok ? "ok" : "no");
db.close();
