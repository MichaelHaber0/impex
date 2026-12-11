// The Business OS from a terminal (ADR-0091). Run by the owner at the keyboard; the policy engine refuses IMPEX's own
// tool calls that try to run it.
//   npm run business -- saunders                      set Saunders up (off, dry run, $0)
//   npm run business -- import <id> <file.csv> ...    import order or signup exports
//   npm run business -- import-optouts <id> [--apply]  carry the retired outreach engines' opt-outs into suppression (E-79); counts only without --apply
//   npm run business -- status [id]                   counted report, no customer data
//   npm run business -- stop [id] | resume [id]       emergency stop
import fs from "node:fs";
import path from "node:path";
import { createBusinessOs, unsafeReason } from "../business-os/index.ts";
import { createSettings } from "../config/settings.ts";
import { setupSaunders } from "../business-os/saunders.ts";
import { buildReport, reportText } from "../business-os/report.ts";
import { importLegacyOptOuts } from "../business-os/legacy-optouts.ts";

const [command, first, ...rest] = process.argv.slice(2);
const dataDir = path.resolve(process.env.IMPEX_DATA_DIR || "data");
const os = createBusinessOs({ dataDir });
os.serviceOn = () => process.env.IMPEX_BUSINESS_OS === "on";
const control = (process.env.IMPEX_PC_CONTROL === "on" && ["win32", "linux"].includes(process.platform)) || (process.platform === "linux" && process.env.IMPEX_SERVER_CONTROL === "on");
os.unsafe = () => unsafeReason(control, createSettings(path.join(dataDir, "settings.json")).get().autonomy ?? process.env.IMPEX_AUTONOMY ?? "ask");
try {
  switch (command) {
    case "saunders": {
      const p = setupSaunders(os);
      console.log(`${p.name} is set up (id ${p.id}): ${p.enabled ? "on" : "off"}, ${p.mode}, ${p.dryRun ? "dry run" : "live"}.`);
      break;
    }
    case "import": {
      if (!first || !rest.length) throw new Error("Usage: business import <id> <file.csv> ...");
      const { crm } = os.open(first);
      for (const file of rest) {
        const text = fs.readFileSync(file, "utf8");
        const header = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0]!;
        const orders = /(^|,)"?Total"?(,|$)/.test(header);
        console.log(orders ? "orders" : "signups", JSON.stringify(orders ? crm.importOrdersCsv(text, "store", Date.now()) : crm.importSignupsCsv(text, "form", Date.now())));
      }
      break;
    }
    case "import-optouts": {
      if (!first) throw new Error("Usage: business import-optouts <id> [--apply]");
      const apply = rest.includes("--apply");
      const r = importLegacyOptOuts(os.open(first).crm, dataDir, Date.now(), apply);
      if (!r.found.salesJson && !r.found.ledger) console.log(`No old outreach files under ${dataDir} (data/business/sales.json, data/sales-operations/ledger.sqlite): nothing to carry over.`);
      console.log(`${apply ? "Carried over" : "Would carry over"}: ${r.addresses} addresses (opted out or bounced), ${r.hashes} hashed opt-outs${apply ? `, ${r.customersMarked} known customers marked` : ""}.`);
      console.log(`Left out on purpose: ${r.skipped.salesHashList} hash-only entries of sales.json (opt-outs and existing contacts are mixed, no reason kept) and ${r.skipped.ledgerOther} ledger rows that are not opt-outs.`);
      if (!apply) console.log("Nothing was changed. Add --apply to carry them over.");
      break;
    }
    case "status": {
      for (const id of first ? [first] : os.ids()) console.log(reportText(buildReport(os.open(id), os, Date.now(), Date.now() - 7 * 86_400_000)), "\n");
      if (!os.ids().length) console.log("No business is set up yet.");
      break;
    }
    case "stop":
      os.stop.stop({ ...(first ? { business: os.idOf(first) } : {}), reason: "stopped from the command line", by: "cli" });
      console.log(`Stopped ${first ?? "every business"}.`);
      break;
    case "resume":
      console.log(os.stop.resume({ ...(first ? { business: os.idOf(first) } : {}), owner: { via: "cli" } }) ? "Resumed." : "Nothing was stopped there.");
      break;
    default:
      throw new Error("Commands: saunders | import <id> <files> | import-optouts <id> [--apply] | status [id] | stop [id] | resume [id]");
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  os.close();
}
