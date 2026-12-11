// E-79: what the two retired Saunders outreach engines (ADR-0108) recorded as "no thanks" or "bounced" goes into the
// Business OS suppression list, so a Business OS campaign can never mail someone who refused the old cold outreach.
// Their files are only read, never changed. Imported: leads of data/business/sales.json whose status is unsubscribed or
// bounced (plain addresses), and the rows of data/sales-operations/ledger.sqlite `suppressed` whose reason is an opt-out
// or revoked consent (kept as hashes). NOT imported: the `suppressed` hash list of sales.json (it mixes opt-outs with
// existing contacts and has no reason, so it cannot be told apart) and ledger rows such as "prior campaign recipient".
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normEmail, type Crm } from "./crm.ts";

export interface LegacyOptOuts {
  /** Plain addresses from sales.json leads. */
  addresses: Array<{ email: string; reason: "unsubscribed" | "bounced" }>;
  /** Hashes (sha256 of "email:<address>") from the ledger, opt-outs and revoked consent only. */
  hashes: string[];
  /** The subset of `hashes` whose ledger reason was a complaint: imported as "complained", never softened to "unsubscribed". */
  hashComplaints: string[];
  /** Ledger rows left out because their reason is not an opt-out, and hash-only entries of sales.json. */
  skipped: { ledgerOther: number; salesHashList: number };
  found: { salesJson: boolean; ledger: boolean };
}

const OPT_OUT_REASON = /opt[- ]?out|unsubscrib|revoked|complain/i;

export function readLegacyOptOuts(dataDir: string): LegacyOptOuts {
  const out: LegacyOptOuts = { addresses: [], hashes: [], hashComplaints: [], skipped: { ledgerOther: 0, salesHashList: 0 }, found: { salesJson: false, ledger: false } };
  const salesFile = path.join(dataDir, "business", "sales.json");
  if (fs.existsSync(salesFile)) {
    out.found.salesJson = true;
    const state = JSON.parse(fs.readFileSync(salesFile, "utf8")) as { leads?: Array<{ email?: string; status?: string }>; suppressed?: unknown[] };
    const seen = new Set<string>();
    for (const l of state.leads ?? []) {
      const email = normEmail(l.email);
      if (!email || seen.has(email)) continue;
      if (l.status === "unsubscribed" || l.status === "bounced") { seen.add(email); out.addresses.push({ email, reason: l.status }); }
    }
    out.skipped.salesHashList = Array.isArray(state.suppressed) ? state.suppressed.length : 0;
  }
  const ledgerFile = path.join(dataDir, "sales-operations", "ledger.sqlite");
  if (fs.existsSync(ledgerFile)) {
    out.found.ledger = true;
    const db = new DatabaseSync(ledgerFile, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'suppressed'").get()) {
        for (const r of db.prepare("SELECT email, reason FROM suppressed").all() as Array<{ email: string; reason: string }>) {
          if (OPT_OUT_REASON.test(String(r.reason)) && /^[a-f0-9]{64}$/.test(String(r.email))) {
            out.hashes.push(String(r.email));
            if (/complain/i.test(String(r.reason))) out.hashComplaints.push(String(r.email)); // a complaint stays a complaint
          }
          else out.skipped.ledgerOther += 1;
        }
      }
    } finally { db.close(); }
  }
  return out;
}

export interface ImportReport { addresses: number; hashes: number; customersMarked: number; skipped: LegacyOptOuts["skipped"]; found: LegacyOptOuts["found"]; applied: boolean }

/** Without `apply` only counts: nothing is written. Running it twice changes nothing the second time. */
export function importLegacyOptOuts(crm: Crm, dataDir: string, now: number, apply: boolean): ImportReport {
  const found = readLegacyOptOuts(dataDir);
  let customersMarked = 0;
  if (apply) {
    for (const a of found.addresses) crm.suppress(a.email, a.reason, now);
    const complaints = new Set(found.hashComplaints);
    for (const h of found.hashes) customersMarked += crm.suppressLegacyHash(h, complaints.has(h) ? "complained" : "unsubscribed", now);
  }
  return { addresses: found.addresses.length, hashes: found.hashes.length, customersMarked, skipped: found.skipped, found: found.found, applied: apply };
}
