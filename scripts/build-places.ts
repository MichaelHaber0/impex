// Builds src/shared/places.br, the list of towns behind the weather (E-1459, ADR-0367), from GeoNames' free files (CC BY 4.0):
//   https://download.geonames.org/export/dump/cities1000.zip (unzip it) and .../admin1CodesASCII.txt
// Run: node scripts/build-places.ts <folder with cities1000.txt and admin1CodesASCII.txt>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { townKey } from "../src/shared/places.ts";

const dir = process.argv[2];
if (!dir) throw new Error("Give the folder with cities1000.txt and admin1CodesASCII.txt.");
const rows = (file: string) => readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"));

const FROM = (cc: string) => (cc === "US" ? 1_000 : ["CA", "GB", "IE", "AU", "NZ"].includes(cc) ? 2_000 : 10_000);
/** GeoNames numbers these countries' states; people write letters. */
const CODES: Record<string, string> = {
  "CA.01": "AB", "CA.02": "BC", "CA.03": "MB", "CA.04": "NB", "CA.05": "NL", "CA.07": "NS", "CA.08": "ON", "CA.09": "PE", "CA.10": "QC", "CA.11": "SK", "CA.12": "YT", "CA.13": "NT", "CA.14": "NU",
  "AU.01": "ACT", "AU.02": "NSW", "AU.03": "NT", "AU.04": "QLD", "AU.05": "SA", "AU.06": "TAS", "AU.07": "VIC", "AU.08": "WA",
};
const NICK: Record<string, string[]> = { "US.CA Los Angeles": ["la"], "US.CA San Francisco": ["sf", "san fran"], "US.DC Washington": ["dc"], "US.NV Las Vegas": ["vegas"], "US.PA Philadelphia": ["philly"], "US.LA New Orleans": ["nola"] };
const LATIN = /^[\x20-\x7e\u00c0-\u024f]{3,30}$/;

const states = new Map(rows("admin1CodesASCII.txt").map(([code, name]) => [code!, name!]));
const zones = new Map<string, number>();
const towns: { people: number; line: string }[] = [];
for (const r of rows("cities1000.txt")) {
  const [, name, ascii, others] = r as [string, string, string, string], cc = r[8]!, state = `${cc}.${r[10]}`, people = Number(r[14]), kind = r[7]!;
  if (people < FROM(cc) && kind !== "PPLC" && kind !== "PPLA") continue;
  // Other names only for large towns: they say "Cologne" for Köln, and a small town's would triple the file.
  const keys = new Set([name, ascii, ...(people >= 300_000 || kind === "PPLC" ? others.split(",").filter((x) => LATIN.test(x)) : []), ...(NICK[`${state} ${name}`] ?? [])].map(townKey).filter(Boolean));
  if (!zones.has(r[17]!)) zones.set(r[17]!, zones.size);
  towns.push({ people, line: [name, `|${[...keys].join("|")}|`, states.get(state) ?? "", cc === "US" ? r[10] : CODES[state] ?? "", cc, Number(r[4]).toFixed(2), Number(r[5]).toFixed(2), zones.get(r[17]!)].join("\t") });
}
towns.sort((a, b) => b.people - a.people);
const list = Buffer.from([[...zones.keys()].join("|"), ...towns.map((t) => t.line)].join("\n"));
const out = brotliCompressSync(list, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: list.length } });
writeFileSync(new URL("../src/shared/places.br", import.meta.url), out);
console.log(`${towns.length} towns, ${zones.size} time zones, ${list.length} bytes, packed ${out.length}`);
