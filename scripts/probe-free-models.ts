// npm run models:probe — which free models really answer right now (ADR-0175). Lists every switched-on free provider's
// models (the keyless ones always, a keyed one when its key is in the environment) and calls each once with a tiny
// request, then once with a tool. Costs nothing: only free providers and free models, a few dozen tokens a call, paced
// by each provider's rate. Prints a table and a count; --json writes the full result for `npm run models:policy`.
//   npm run models:probe -- [--only gemini,kilo] [--max-per-provider 20] [--max-calls 120] [--no-tools] [--vision] [--json out.json]
// Keys come from the environment (or .env through loadConfig); none is printed.
import { writeFileSync } from "node:fs";
import { loadConfig } from "../src/config/index.ts";
import { runProbe, summarizeProbe } from "../src/models/probe.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const config = loadConfig(process.env);
const only = value("only")?.split(",").map((s) => s.trim()).filter(Boolean);
const out = await runProbe({
  providers: config.freeProviders,
  ...(config.secrets.groqApiKey ? { groqKey: config.secrets.groqApiKey } : {}),
  ...(config.cloudflareAccountId ? { cloudflareAccountId: config.cloudflareAccountId } : {}),
  ...(only?.length ? { only } : {}),
  perProvider: Number(value("max-per-provider") ?? 40),
  maxCalls: Number(value("max-calls") ?? 200),
  noTools: flag("no-tools"),
  vision: flag("vision"),
  onResult: (r) => console.log(`${r.status.padEnd(12)} ${`${r.provider}/${r.model}`.padEnd(70)} ${r.tools === null ? "tools ?" : r.tools ? "tools yes" : "tools no "} ${String(r.ms).padStart(6)} ms${r.detail ? `  ${r.detail}` : ""}`),
});

const s = summarizeProbe(out.results);
console.log("\nListed per provider:", JSON.stringify(out.listed));
console.log("Per provider (tried / answered / with tools / rate-limited / refused / failed):");
for (const [id, p] of Object.entries(s.byProvider)) console.log(`  ${id.padEnd(13)} ${p.tried} / ${p.answered} / ${p.tools} / ${p.rateLimited} / ${p.refused} / ${p.failed}`);
if (out.speech.length) console.log(`Speech models listed (not called): ${out.speech.map((m) => `${m.provider}/${m.model}`).join(", ")}`);
console.log(`\nVERIFIED free models that answered: ${s.verified} (tool calls ${s.withTools}, text only ${s.textOnly}, pictures ${s.withVision}; keyless ${s.keyless}, private-data-safe by their terms ${s.privateOk})`);
const json = value("json");
if (json) {
  writeFileSync(json, `${JSON.stringify({ checkedAt: new Date().toISOString(), listed: out.listed, speech: out.speech, summary: s, results: out.results }, null, 2)}\n`);
  console.log(`Wrote ${json}`);
}
