import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { analyzeSalesHistory, readSalesCsv } from "../business/sales-history.ts";
import { SalesLedger } from "../business/sales-ledger.ts";
import { loadSalesSettings, nyTime } from "../business/sales.ts";
import { emailKey } from "../business/sales-qualification.ts";
import { brevoMarketing } from "../business/sales-adapters.ts";
import { salesOpsDb, salesOpsStatus } from "../business/sales-runtime.ts";

const [command, first, second, ...extra] = process.argv.slice(2);
const output = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const read = (file: string) => fs.readFileSync(file, "utf8");
const dataDir = (value?: string) => path.resolve(value || process.env.IMPEX_DATA_DIR || "data");
const open = (dir?: string) => new SalesLedger(salesOpsDb(dataDir(dir)));

try {
  switch (command) {
    case "analyze":
    case "import-history": {
      if (!first || !second || extra.length > 1) throw new Error("Usage: sales:ops " + command + " <orders.csv> <signups.csv> [dataDir]");
      const analysis = analyzeSalesHistory(read(first), read(second));
      if (command === "import-history") {
        const db = open(extra[0]);
        try { db.loadHistory(analysis.report, analysis.historicalIdentities, Date.now()); }
        finally { db.close(); }
      }
      output(analysis.report);
      break;
    }
    case "import-prior-audience": {
      if (!first || !second || extra.length > 1 || (extra[0] && extra[0] !== "--confirm-complete")) throw new Error("Usage: sales:ops import-prior-audience <email-history.csv> <dataDir> [--confirm-complete]");
      const rows = readSalesCsv(read(first), ["Email"]);
      const emails = new Set(rows.map((row) => z.email().parse(row.Email).toLowerCase()));
      if (!emails.size) throw new Error("The prior audience export is empty");
      const db = open(second);
      try {
        db.transaction(() => {
          for (const email of emails) db.suppress(emailKey(email), "prior campaign recipient", Date.now());
          if (extra[0] === "--confirm-complete") db.set("prior_audience_loaded", true);
          db.audit(Date.now(), "prior_audience_imported", "Brevo", { unique: emails.size, complete: extra[0] === "--confirm-complete" });
        });
      } finally { db.close(); }
      output({ uniqueRecipientsImported: emails.size, complete: extra[0] === "--confirm-complete" });
      break;
    }
    case "campaign": {
      const id = z.coerce.number().int().positive().parse(first);
      const key = process.env.BREVO_API_KEY?.trim() || loadSalesSettings(dataDir(second)).brevoKey;
      if (!key) throw new Error("Connect Brevo on the IMPEX Sales setup page or set BREVO_API_KEY in the server secret environment.");
      output(await brevoMarketing(() => key, () => false).campaign(id));
      break;
    }
    case "status":
      output(salesOpsStatus(dataDir(first)));
      break;
    case "prospects": {
      const db = open(first);
      try { output(db.prospects(second ? z.iso.date().parse(second) : nyTime(Date.now()).date)); }
      finally { db.close(); }
      break;
    }
    case "pause":
    case "resume": {
      const lane = z.enum(["inbox", "marketing"]).parse(first);
      if (command === "resume" && extra[0] !== "--reviewed") throw new Error("Check provider and audit status before resuming. Pass --reviewed after verifying.");
      const db = open(second);
      try {
        db.transaction(() => {
          db.set(lane + "_pause", command === "pause" ? { reason: "operator", at: Date.now() } : false);
          db.audit(Date.now(), "operator_" + command, lane);
        });
      } finally { db.close(); }
      output({ lane, paused: command === "pause" });
      break;
    }
    case "audit": {
      const db = open(first);
      try { output(db.auditSince(second ? Date.parse(z.iso.datetime({ offset: true }).parse(second)) : Date.now() - 86_400_000)); }
      finally { db.close(); }
      break;
    }
    default:
      throw new Error("Usage: npm run sales:ops -- <analyze|import-history|import-prior-audience|campaign|status|prospects|pause|resume|audit> ...");
  }
} catch (error) {
  console.error(error instanceof z.ZodError ? "Input schema validation failed" : error instanceof Error ? error.message : "Sales operations command failed");
  process.exitCode = 1;
}

