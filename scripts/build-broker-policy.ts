// npm run models:policy — proposes the public model broker's reviewed provider file from a probe run (ADR-0175).
//   npm run models:probe -- --json probe.json
//   npm run models:policy -- --probe probe.json [--existing /etc/impex/providers.json] [--allow gemini,groq] [--last-resort kilo,horde] [--out proposed.json]
// Nothing is written over the existing file: the proposal goes to --out (or the screen) for the owner to review and install.
import { readFileSync, writeFileSync } from "node:fs";
import { buildBrokerFile } from "../src/billing/policy-builder.ts";
import type { ProbeResult } from "../src/models/probe.ts";

const args = process.argv.slice(2);
const value = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const probePath = value("probe");
if (!probePath) { console.error("Usage: npm run models:policy -- --probe probe.json [--existing file] [--allow provider,provider] [--out file]"); process.exit(2); }
const probe = JSON.parse(readFileSync(probePath, "utf8")) as { results: ProbeResult[] };
const existingPath = value("existing");
const built = buildBrokerFile(probe.results, {
  ...(existingPath ? { existing: JSON.parse(readFileSync(existingPath, "utf8")) as unknown } : {}),
  allow: value("allow")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [],
  lastResort: value("last-resort")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [],
  today: new Date().toISOString().slice(0, 10),
});
for (const n of built.notes) console.error(`note: ${n}`);
const text = `${JSON.stringify(built.file, null, 2)}\n`;
const out = value("out");
if (out) { writeFileSync(out, text); console.error(`Wrote ${out}: ${built.file.providers.length} providers, ${built.file.models.length} models`); } else process.stdout.write(text);
