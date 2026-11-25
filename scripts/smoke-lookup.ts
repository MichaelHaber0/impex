// Live check of the free lookup tools against the real services: `node scripts/smoke-lookup.ts`.
import os from "node:os";
import { createToolRegistry } from "../src/tools/registry.ts";
import { lookupTools } from "../src/tools/builtin/lookup.ts";

const tools = createToolRegistry(lookupTools(os.tmpdir()));
const cases: Array<[string, unknown]> = [
  ["find_place", { query: "Newark Penn Station" }],
  ["directions", { from: "Newark, NJ", to: "Princeton, NJ" }],
  ["translate", { text: "Our sheets are made from bamboo.", to: "es" }],
  ["define_word", { word: "wholesale" }],
  ["public_holidays", { country: "US" }],
  ["research_papers", { query: "bamboo viscose textile", max_results: 2 }],
  ["find_books", { query: "the lean startup", max_results: 2 }],
  ["qr_code", { data: "https://example.com" }],
  ["domain_info", { domain: "example.com" }],
  ["market_price", { symbol: "AAPL" }],
  ["market_price", { symbol: "bitcoin" }],
  ["package_info", { name: "zod" }],
  ["package_info", { name: "requests", registry: "pypi" }],
  ["wayback", { url: "example.com", date: "2015" }],
  ["air_quality", { place: "Newark, NJ" }],
];
let failed = 0;
for (const [name, input] of cases) {
  const r = await tools.execute({ id: "1", name, input }, { signal: AbortSignal.timeout(60_000), now: Date.now, fetch });
  if (r.isError) failed++;
  console.log(`--- ${name} ${r.isError ? "ERROR" : "ok"}\n${r.text.slice(0, 400)}`);
}
console.log(failed ? `${failed} failed` : "all ok");
