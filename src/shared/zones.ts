// Time zones the way people say them (E-1538). Intl reads "EST" as Panama and "MST" as Phoenix, which have no summer time,
// and "BST" as Dhaka, so a reminder for someone who said so was an hour, or five, off. "Tokyo" and "New York" it does not
// know at all. What several places share ("IST") is never picked for them, and a misspelled city is only a suggestion.
import { nearest, slips } from "./typos.ts";

const SAID = new Map(Object.entries({
  "America/New_York": "est|edt|et|eastern|us eastern|eastern us|east coast|nyc",
  "America/Chicago": "cst|cdt|ct|central|us central|central us",
  "America/Denver": "mst|mdt|mt|mountain|us mountain",
  "America/Los_Angeles": "pst|pdt|pt|pacific|us pacific|west coast|la",
  "America/Anchorage": "akst|akdt|akt|alaska",
  "Pacific/Honolulu": "hst|hawaii",
  "America/St_Johns": "nst|ndt|newfoundland",
  "Europe/London": "bst|uk|gb|england|britain|great britain|scotland|wales",
  "Europe/Berlin": "cet|cest|central european|germany",
  "Europe/Paris": "france",
  "Europe/Rome": "italy",
  "Europe/Athens": "eet|eest|eastern european|greece",
  "Europe/Lisbon": "wet|west",
  "Asia/Tokyo": "jst",
  "Asia/Seoul": "kst|korea|south korea",
  "Asia/Kolkata": "india",
  "Asia/Singapore": "sgt",
  "Asia/Hong_Kong": "hkt",
  "Asia/Shanghai": "china|beijing|prc",
  "Asia/Dubai": "gst|uae",
  "Asia/Tel_Aviv": "idt",
  "Australia/Sydney": "aest|aedt",
  "Australia/Perth": "awst",
  "Pacific/Auckland": "nzst|nzdt|nz|new zealand",
  "Africa/Johannesburg": "sast|south africa",
  UTC: "utc|gmt|z|greenwich mean",
}).flatMap(([zone, names]) => names.split("|").map((n) => [n, zone] as const)));

/** What stands for different times in different places: only the city tells which. */
const USA = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"];
const SEVERAL: Record<string, string[]> = {
  ist: ["Asia/Kolkata", "Asia/Jerusalem", "Europe/Dublin"],
  ast: ["America/Halifax", "America/Puerto_Rico", "Asia/Riyadh"],
  us: USA, usa: USA,
};

const REGIONS = ["America", "Europe", "Asia", "Africa", "Australia", "Pacific", "Atlantic", "Indian", "America/Argentina", "America/Indiana", "America/Kentucky"];

const read = (name: string): string | undefined => {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone; } catch { return undefined; }
};
/** The name in the letters the system writes it in, or undefined. Kolkata stays Kolkata, not its older name. */
const known = (name: string): string | undefined => { const zone = read(name); return zone?.toLowerCase() === name.toLowerCase() ? zone : zone && name; };

const title = (s: string) => s.replace(/(^|[ -])(\p{L})/gu, (_m, before: string, letter: string) => before + letter.toUpperCase()).replace(/ /g, "_");
function cityZone(city: string): string | undefined {
  if (!city) return undefined;
  for (const region of REGIONS) { const zone = known(`${region}/${title(city)}`); if (zone) return zone; }
  return undefined;
}

let cities: Map<string, string> | undefined;
/** The cities whose name is a slip away from this one: "Tokio", "Melborne", "los angles". */
function citiesNear(city: string): string[] {
  cities ??= new Map(Intl.supportedValuesOf("timeZone").map((z) => [z.slice(z.lastIndexOf("/") + 1).replace(/_/g, " "), z]));
  const one = nearest(city, [...cities.keys()]);
  const near = one ? [one] : city.length < 5 ? [] : [...cities.keys()].filter((c) => c[0]!.toLowerCase() === city[0] && slips(c.toLowerCase(), city, 1) === 1);
  return near.slice(0, 3).map((c) => cities!.get(c)!);
}

/** The zone meant, or in `could` the ones it may be: nothing there means no zone comes near. */
export function zoneSaid(said: string, near = true): { zone?: string; could: string[] } {
  const text = said.trim().slice(0, 60).normalize("NFD").replace(/\p{M}+/gu, "");
  if (!/^\p{L}/u.test(text)) return { could: [] }; // "+05:00" is a zone to Intl, but it follows no summer time
  const whole = text.includes("/") ? known(text.replace(/\s+/g, "_")) : undefined;
  if (whole) return { zone: whole, could: [] };
  const words = text.slice(text.lastIndexOf("/") + 1).replace(/_/g, " ").toLowerCase().replace(/\b(?:standard|daylight|summer|time ?zone|time|zone)\b/g, " ").replace(/[.\s]+/g, " ").trim();
  if (Object.hasOwn(SEVERAL, words)) return { could: SEVERAL[words]! };
  const city = words.replace(/ city$/, ""); // "New York City"; what follows a comma stays: Paris, Texas is not Paris
  // Three letters and fewer only from the table: "AST" is Alaska to Intl. Longer ones may be a country it knows ("Japan").
  const zone = SAID.get(words) ?? cityZone(words) ?? cityZone(city) ?? (words.length > 3 ? read(words) : undefined);
  return zone ? { zone, could: [] } : { could: near ? citiesNear(city) : [] };
}

/** The zone for looking a time up: a clear slip is read as what it was meant to be, and the answer names the zone it used. */
export function zoneToShow(said: string): string {
  const { zone, could } = zoneSaid(said), one = zone ?? (could.length === 1 ? could[0] : undefined);
  if (one) return one;
  const offset = /^(?:utc|gmt)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(said.trim());
  const fixed = offset && known(`${offset[1]}${offset[2]!.padStart(2, "0")}:${offset[3] ?? "00"}`);
  if (fixed) return fixed;
  throw new Error(could.length ? `“${said}” may be ${could.slice(0, -1).join(", ")} or ${could.at(-1)}: say which place.` : `Unknown time zone: ${said}. Use the IANA name, like America/New_York or Asia/Tokyo.`);
}
