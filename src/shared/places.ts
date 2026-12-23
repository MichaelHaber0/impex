// Which town somebody means, and where it is (E-1459, ADR-0367): GeoNames' towns (CC BY 4.0) in one packed file, so that
// nobody outside is told the name of the place a person asks about, there is no limit to run into, and it takes a
// millisecond. Every town of the US from 1,000 people, of the other countries from 10,000 (Canada, the UK, Ireland, Australia and
// New Zealand from 2,000) and every capital, the largest first. Built by scripts/build-places.ts.
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";

export interface Town { name: string; region: string; country: string; lat: number; lon: number; zone: string }

const PLAIN: Record<string, string> = { ß: "ss", ø: "o", ł: "l", æ: "ae", đ: "d", ı: "i" };
/** One spelling for all the ways a name is written: "Saint Louis" and "St. Louis", "L.A." and "la". The list is built with it too. */
export const townKey = (name: string): string => name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[ßøłæđı]/g, (c) => PLAIN[c]!)
  .replace(/\b([a-z])\.(?=[a-z]\b)/g, "$1").replace(/[^a-z0-9]+/g, " ").trim()
  .replace(/\bsaint\b/g, "st").replace(/\bfort\b/g, "ft").replace(/\bmount\b/g, "mt");

const unpack = promisify(brotliDecompress);
let packed: Promise<Buffer> | undefined;

const country = new Intl.DisplayNames(["en"], { type: "region" });
const ALSO: Record<string, string[]> = { US: ["usa", "america", "united states of america"], GB: ["uk", "britain", "great britain"], AE: ["uae"], KR: ["korea"], CZ: ["czech republic"], TR: ["turkey"] };

/** The towns of this name, the largest first, each with the words that may follow its name. */
function* called(list: Buffer, key: string): Generator<{ line: string[]; places: string[] }> {
  for (let i = list.indexOf(`|${key}|`); i >= 0; i = list.indexOf(`|${key}|`, i)) {
    const end = list.indexOf("\n", i), line = list.toString("utf8", list.lastIndexOf("\n", i) + 1, end < 0 ? list.length : end).split("\t");
    const [, , region, code, cc] = line as [string, string, string, string, string];
    yield { line, places: [region, code, cc, country.of(cc) ?? cc, ...(ALSO[cc] ?? [])].map(townKey).filter(Boolean) };
    if (end < 0) return;
    i = end;
  }
}
/** "ontario canada" for London, Ontario: nothing but its own state and country. */
const names = (words: string, places: readonly string[]): boolean =>
  !words || places.some((p) => words === p || (words.startsWith(`${p} `) && names(words.slice(p.length + 1), places)));

/** The town meant by "denver", "Denver, CO" or "denver colorado": the largest one, unless a state or country says which. */
export async function findTown(said: string): Promise<Town | undefined> {
  const list = await (packed ??= readFile(new URL("./places.br", import.meta.url)).then((b) => unpack(b)));
  const [first = "", ...rest] = said.split(",").map(townKey);
  const words = first.split(" ");
  // The whole name first; then, without a comma, its last words may be the state or country.
  for (let n = words.length; n > 0; n--) {
    const which = [words.slice(n).join(" "), ...rest].filter(Boolean);
    let best: string[] | undefined, most = which.length ? 0 : -1;
    if (words[0]) for (const { line, places } of called(list, words.slice(0, n).join(" "))) {
      const fit = which.filter((w) => names(w, places)).length;
      if (fit > most) { best = line; most = fit; }
    }
    if (best) {
      const [name, , region, , cc, lat, lon, zone] = best as [string, string, string, string, string, string, string, string];
      return { name, region, country: cc, lat: Number(lat), lon: Number(lon), zone: list.toString("utf8", 0, list.indexOf("\n")).split("|")[Number(zone)]! };
    }
  }
  return undefined;
}
