// npm run models:count — how many distinct free chat models each switched-on provider lists right now, after IMPEX's own
// rules (free, chat, tools, terms, not a router or trial endpoint), and how many of them the rotation takes (`count`).
// Reads model lists only: no model is called and nothing is spent. Keys come from the environment; none is printed.
import { loadConfig } from "../src/config/index.ts";
import { FREE_PROVIDERS, PROVIDER_TERMS, eligibleModel, isClaudeModel, listModelRecords, secondNames } from "../src/models/free-providers.ts";

const config = loadConfig(process.env);
let total = 0;
let taken = 0;
for (const on of config.freeProviders) {
  const p = FREE_PROVIDERS.find((f) => f.id === on.id)!;
  const terms = PROVIDER_TERMS[p.id];
  try {
    const records = await listModelRecords(on.baseUrl, on.apiKey);
    const usable = p.usable ?? ((m: Record<string, unknown>) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"));
    const ids = new Set<string>();
    const again = secondNames(records.filter(usable));
    for (const m of records) {
      const id = String(m.id ?? m.name ?? "").replace(/^models\//, "");
      if (id && usable(m) && !p.avoid.test(id) && eligibleModel(p.id, id) && !isClaudeModel(id) && !again.has(id)) ids.add(id);
    }
    const n = terms.verdict === "ok" ? ids.size : 0;
    total += n;
    taken += Math.min(n, p.count);
    console.log(`${p.id.padEnd(13)} listed ${String(records.length).padStart(4)}  usable ${String(ids.size).padStart(3)}  in rotation (count ${p.count}) ${Math.min(n, p.count)}  terms ${terms.verdict}/${terms.dataUse}`);
  } catch (e) {
    console.log(`${p.id.padEnd(13)} list failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
console.log(`usable free models: ${total}; taken by today's caps: ${taken} (plus Groq's own chain)`);
