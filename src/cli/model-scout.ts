// npm run models:scout [-- --sweep] [-- --trial keep]
// Runs the model scout once now (ADR-0089): reads every free provider's list, tests what is new, saves the result in
// data/model-scout.json and prints how many models pass, per provider. --sweep spends the larger test budgets (the
// one-time big sweep). It never prints a key, and it costs nothing: only free providers are asked.
import { parseArgs } from "node:util";
import { createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { loadConfig } from "../config/index.ts";

const args = parseArgs({ args: process.argv.slice(2), options: { sweep: { type: "boolean" }, trial: { type: "string" }, json: { type: "boolean" } } });
const trial = args.values.trial === "keep" ? "keep" : args.values.trial === "skip" ? "skip" : undefined;
loadEnvFile(".env");
loadStoredKeys();
// Never a paid model from here, whatever .env says.
process.env.IMPEX_DAILY_BUDGET_USD = "0";
const app = createApp(loadConfig(process.env));
try {
  await app.discoverModels();
  const started = Date.now();
  const r = await app.runModelScout({ ...(args.values.sweep ? { sweep: true } : {}), ...(trial ? { trial } : {}) });
  if (args.values.json) process.stdout.write(JSON.stringify(r, null, 1) + "\n");
  else {
    console.log(r.summary);
    for (const [id, p] of Object.entries(r.providers).sort((a, b) => b[1].models.length - a[1].models.length)) {
      console.log(`\n${id}: ${p.listError ? `list failed (${p.listError})` : `${p.listed} listed, ${p.candidates} suitable, ${p.models.length} pass, ${p.probes} test calls`}`);
      console.log(`  terms: ${p.terms.verdict} - ${p.terms.note}`);
      if (p.models.length) console.log(`  ${p.models.join(", ")}`);
    }
    console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)} s.`);
  }
} finally {
  app.close();
}
