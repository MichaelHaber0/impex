// Places and ways on the open map (E-1851, ADR-0400): "a pharmacy open late near Times Square", "the phone number of the nearest
// IKEA", "how long is the drive to Boston". Two services answer without a key or a price: OpenStreetMap's own search (Nominatim) and
// the route service of the German OpenStreetMap association.
//
// THEIR RULES BIND THIS FILE. Read 2026-12-24, before you change anything here:
//   https://operations.osmfoundation.org/policies/nominatim/   https://routing.openstreetmap.de/about.html
// At most one request a second for ALL of IMPEX together; only what a person asks for now (nothing in bulk, nothing on a schedule, no
// guesses while they type); answers kept, never asked for twice; the program says who it is; the credit is shown; nothing personal is
// sent; and it must be possible to switch the service off without a release: IMPEX_EGRESS_DENY=nominatim.openstreetmap.org.
import { holidayNote } from "../../shared/holidays.ts";
import { DIETS, kitchenWords, tagOf } from "../../shared/place-words.ts";
import { NotAttempted } from "../outcome.ts";
import { readCapped } from "./fetch-url.ts";

const SEARCH = "https://nominatim.openstreetmap.org/search", ROUTES = "https://routing.openstreetmap.de";
/** Between two requests. IMPEX runs twice on its server (Michael's own and the public number): each takes half of the one a second. */
export const MAP_GAP_MS = 2_000;
const PATIENCE_MS = 20_000, ANSWER_MS = 12_000, KEEP_MS = 24 * 3_600_000, KEPT = 300, REST_MS = 5 * 60_000, BLOCKED_MS = 3_600_000;
/** The licence asks for it wherever the map's data is shown. */
export const MAP_CREDIT = "Map data © OpenStreetMap contributors";
const BUSY = "The free map is busy with other questions. Tell the user to ask again in a minute, or answer without it.";

export interface MapDeskOptions {
  fetch: typeof fetch; now?: () => number; sleep?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  /** The public address of this IMPEX, so that the people who run the map can see who asks. */
  site?: () => string | undefined;
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(signal.reason); };
  signal.addEventListener("abort", stop, { once: true });
});

/** The one line everybody's questions to the map wait in. One for each running IMPEX. */
export class MapDesk {
  private readonly o: MapDeskOptions;
  private readonly now: () => number;
  /** When the next request may go, and until when none may (after a refusal). */
  private free = 0;
  private rest = 0;
  private readonly kept = new Map<string, { at: number; value: unknown }>();

  constructor(o: MapDeskOptions) { this.o = o; this.now = o.now ?? Date.now; }

  /** `via`: the way out of this task, where the caller has one of its own. */
  private async ask(url: string, signal: AbortSignal, via = this.o.fetch): Promise<unknown> {
    const key = url.toLowerCase(), had = this.kept.get(key), now = this.now();
    if (had && now - had.at < KEEP_MS) return had.value;
    if (now < this.rest) throw new NotAttempted("The free map takes no more questions for a while. Search the web instead, or say so.");
    const at = Math.max(now, this.free);
    if (at - now > PATIENCE_MS) throw new NotAttempted(BUSY);
    this.free = at + MAP_GAP_MS;
    if (at > now) await (this.o.sleep ?? pause)(at - now, signal);
    const site = this.o.site?.();
    const res = await via(url, { headers: { "user-agent": `IMPEX/1.0 (${site ? `+${site}` : "personal assistant"})`, accept: "application/json" }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) });
    if (!res.ok) {
      const wait = Number(res.headers.get("retry-after")) * 1000;
      if ([403, 429, 503, 509].includes(res.status)) this.rest = this.now() + (wait > 0 ? Math.min(wait, BLOCKED_MS) : res.status === 403 ? BLOCKED_MS : REST_MS);
      throw new Error(`The free map refused (HTTP ${res.status}).`);
    }
    const value: unknown = JSON.parse((await readCapped(res, 2_000_000)).text);
    if (this.kept.size >= KEPT) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(key, { at: this.now(), value });
    return value;
  }

  search(params: Record<string, string>, signal: AbortSignal, via?: typeof fetch): Promise<unknown> {
    return this.ask(`${SEARCH}?${new URLSearchParams({ format: "jsonv2", extratags: "1", addressdetails: "1", "accept-language": "en", ...params })}`, signal, via);
  }
  /** Metres and seconds by car, foot or bike; undefined when the service has no way. */
  async route(by: "car" | "foot" | "bike", from: Spot, to: Spot, signal: AbortSignal, via?: typeof fetch): Promise<{ metres: number; seconds: number } | undefined> {
    const a = await this.ask(`${ROUTES}/routed-${by}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false`, signal, via) as { routes?: { distance?: unknown; duration?: unknown }[] };
    const r = a.routes?.[0];
    return typeof r?.distance === "number" && typeof r.duration === "number" ? { metres: r.distance, seconds: r.duration } : undefined;
  }
}

export interface Spot {
  name: string; lat: number; lon: number;
  /** Its category and type on the map: "shop=furniture". */
  kind: string;
  /** What it is as an address: "city", "road", "amenity" ... */
  as: string;
  /** South, north, west, east. */
  box: [number, number, number, number];
  address: Record<string, string>; tags: Record<string, string>;
}

/** Strangers write the map: one short line, no control or direction marks. */
const line = (v: unknown, max: number): string => typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "";
const words = (o: unknown): Record<string, string> => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, line(v, 400)]));

export function spotsOf(answer: unknown): Spot[] {
  return (Array.isArray(answer) ? answer : []).flatMap((r: Record<string, unknown>) => {
    const lat = Number(r?.lat ?? NaN), lon = Number(r?.lon ?? NaN), box = (Array.isArray(r?.boundingbox) ? r.boundingbox : []).map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || r.lon === null) return [];
    return [{ name: line(r.name, 80), lat, lon, kind: `${line(r.category, 40)}=${line(r.type, 40)}`, as: line(r.addresstype, 40), box: box.length === 4 && box.every(Number.isFinite) ? box as Spot["box"] : [lat, lat, lon, lon], address: words(r.address), tags: words(r.extratags) }];
  });
}

const RAD = Math.PI / 180, KM = 111.2;
/** Kilometres as the crow flies. */
export function apart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}
const tidy = (n: number) => (n < 10 ? n.toFixed(1).replace(/\.0$/, "") : String(Math.round(n)));
/** Never "0 km": whatever is that close is about a hundred metres away. */
const far = (km: number) => `${tidy(Math.max(0.1, km))} km (${tidy(Math.max(0.1, km / 1.609))} miles)`;
const circle = (c: { lat: number; lon: number }, km: number) => { const y = km / KM, x = km / (KM * Math.max(0.05, Math.cos(c.lat * RAD))); return [c.lon - x, c.lat + y, c.lon + x, c.lat - y].map((n) => Number(n.toFixed(5))).join(","); };

const DAYS: Record<string, string> = { Mo: "Mon", Tu: "Tue", We: "Wed", Th: "Thu", Fr: "Fri", Sa: "Sat", Su: "Sun", PH: "public holidays", SH: "school holidays" };
const clock = (h: number, m: string, twelve: boolean) => !twelve ? `${String(h).padStart(2, "0")}:${m}` : h % 24 === 0 && m === "00" ? "midnight" : h === 12 && m === "00" ? "noon" : `${h % 12 || 12}${m === "00" ? "" : `:${m}`} ${h % 24 < 12 ? "AM" : "PM"}`;
const NTH = ["first", "second", "third", "fourth", "fifth"];
/** The map's opening hours ("Mo-Fr 08:00-21:00; Sa off") in the words people read. `twelve`: AM and PM. */
export function hoursSaid(raw: string, twelve: boolean): string {
  return line(raw, 400)
    .replace(/\b(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) )?(Mo|Tu|We|Th|Fr|Sa|Su)\[(-1|[1-5](?:,[1-5])*)\]/g, (_, month: string | undefined, d: string, n: string) => `${n === "-1" ? "last" : n.split(",").map((x) => NTH[Number(x) - 1]).join(" and ")} ${DAYS[d]} of ${month ?? "the month"}`)
    .replace(/\b24\/7\b|\b00:00 ?- ?24:00\b/g, "open 24 hours").replace(/\bMo ?- ?Su\b/g, "every day")
    .replace(/\b(\d{1,2}):(\d\d)\b/g, (_, h: string, m: string) => clock(Number(h), m, twelve))
    .replace(/ (AM|PM)\+/g, " $1 or later").replace(/(\d\d:\d\d)\+/g, "$1 or later")
    .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b/g, (d) => DAYS[d]!).replace(/\boff\b/g, "closed")
    .replace(/(?:\bopen )?"([^"]*)"/g, "($1)").replace(/\s*(?:\|\||;)\s*/g, "; ").replace(/,(?=\S)/g, ", ").replace(/^every day open 24 hours|^open 24 hours every day/, "open 24 hours").slice(0, 200).replace(/[;, ]+$/, "");
}

const TWELVE = new Set(["us", "ca", "au", "nz", "in", "ph"]);
const town = (a: Record<string, string>) => a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? a.state ?? "";
const link = (v: string | undefined) => { try { const u = new URL(v ?? ""); return /^https?:$/.test(u.protocol) && u.href.length <= 300 && !u.username ? u.href : undefined; } catch { return undefined; } };
/** A tap opens the phone's own map at the place. */
const onMap = (s: Spot) => `https://maps.apple.com/?q=${encodeURIComponent(s.name.slice(0, 40) || "Place")}&ll=${Number(s.lat.toFixed(5))},${Number(s.lon.toFixed(5))}`;
const DIET = [...DIETS];

function said(s: Spot, from: Spot | undefined): { text: string; urls: string[] } {
  const a = s.address, t = s.tags, page = link(t.website ?? t["contact:website"] ?? t.url), map = onMap(s);
  const street = [a.house_number, a.road].filter(Boolean).join(" ").slice(0, 90);
  const where = [street, [town(a).slice(0, 60), a.postcode?.slice(0, 12)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const food = [...(t.cuisine ?? "").split(";").slice(0, 4).map((c) => c.trim().replace(/_/g, " ")), ...DIET.filter((d) => /^(?:yes|only)$/.test(t[`diet:${d}`] ?? ""))].filter(Boolean).join(", ").slice(0, 80);
  const whole = AREAS.has(s.as) || TOO_LARGE.has(s.as) ? [called(s), ...(a.country && !called(s).endsWith(a.country) ? [a.country] : [])].join(", ") : "";
  const text = [whole || `${s.name || "(no name on the map)"}${where ? `, ${where}` : ""}`, from ? far(apart(from, s)) : "", t.opening_hours ? hoursSaid(t.opening_hours, TWELVE.has(a.country_code ?? "")) : "", food, (t.phone ?? t["contact:phone"] ?? "").slice(0, 60), page, map].filter(Boolean).join(" · ");
  return { text, urls: [...(page ? [page] : []), map] };
}

const SHOWN = 8, FULL = 40;
const AREAS = new Set(["city", "town", "village", "municipality", "borough", "suburb", "city_district", "district", "quarter", "county", "postcode", "island"]);
const TOO_LARGE = new Set(["state", "region", "country", "continent", "province"]);
/** Things that carry a shop's name and are not the shop. */
const NOT_A_PLACE = /^(?:highway|boundary|place|waterway|landuse|building)=|^amenity=(?:parking|parking_entrance|parking_space|ferry_terminal|bicycle_parking|vending_machine)$/;
const CALL_FIRST = "Hours and numbers are from volunteers: before a long way or on a holiday, tell the user to call first.";

async function locate(desk: MapDesk, said: string, signal: AbortSignal, via?: typeof fetch): Promise<Spot | undefined> {
  // Five digits are a ZIP code: without the country the map finds one in Algeria.
  return spotsOf(await desk.search({ q: said, limit: "1", ...(/^\d{5}(?:-\d{4})?$/.test(said) ? { countrycodes: "us" } : {}) }, signal, via))[0];
}
/** Where a place is and which one was meant, for a link that opens there (one-tap.ts). */
export async function spotOf(desk: MapDesk, said: string, signal: AbortSignal, via?: typeof fetch): Promise<{ name: string; lat: number; lon: number } | undefined> {
  const s = await locate(desk, said, signal, via);
  return s && { name: called(s), lat: s.lat, lon: s.lon };
}
const unknown = (place: string) => `The map does not know “${place}”. It knows addresses, stations, squares, neighbourhoods and towns, not street corners: try one of these with the town.`;
/** Which one was meant: "Times Square, New York", "Springfield, Illinois". */
function called(s: Spot): string {
  const a = s.address, t = town(a), more = t && t !== s.name ? t : a.state ?? a.country ?? "";
  return `${s.name || [a.house_number, a.road].filter(Boolean).join(" ") || "the place"}${more ? `, ${more}` : ""}`;
}

/** What there is of a kind or a name around a place, the closest first. */
export async function findPlaces(desk: MapDesk, i: { what: string; near?: string | undefined; /** The user's own day, YYYY-MM-DD. */ today?: string }, signal: AbortSignal, via?: typeof fetch): Promise<{ text: string; urls: string[] }> {
  const what = i.what.replace(/\s+/g, " ").trim(), around = i.near?.replace(/\s+/g, " ").trim();
  const kind = tagOf(what);
  if (!around || /^(?:me|here|nearby|(?:around|near) (?:me|here)|my (?:location|place|house|home|area|city|town)|(?:the )?(?:user|user's location)|current location)$/i.test(around)) {
    if (kind || around) throw new NotAttempted("Near what? Give `near`: an address, a station, a neighbourhood or a town. If the user did not say where they are, ask them; you cannot see it.");
    const found = spotsOf(await desk.search({ q: what, limit: "5" }, signal, via));
    return found.length ? listed(found, undefined, i.today, `${found.length === 1 ? "1 place" : `${found.length} places`} for “${what}”:`) : { text: unknown(what), urls: [] };
  }
  const at = await locate(desk, around, signal, via);
  if (!at) return { text: unknown(around), urls: [] };
  if (TOO_LARGE.has(at.as)) return { text: `${called(at)} is too large to look for places in. Give a town, a neighbourhood or an address.`, urls: [] };
  // One IKEA is the answer; one pharmacy may be closed.
  const area = AREAS.has(at.as), enough = !kind ? 1 : kind.kitchen ? 2 : 4;

  const fits = (s: Spot) => {
    if (kind?.religion) return s.tags.religion === kind.religion;
    if (kind) return true;
    return !NOT_A_PLACE.test(s.kind) || new RegExp(`\\b(?:${s.kind.split("=")[1]!.replace(/_/g, "|")})\\b`, "i").test(what);
  };
  const ask = async (box: string): Promise<{ spots: Spot[]; full: boolean }> => {
    const get = async (q: string) => spotsOf(await desk.search({ q, viewbox: box, bounded: "1", limit: String(FULL) }, signal, via));
    if (!kind?.kitchen) { const all = await get(kind ? `[${kind.tag}]` : what); return { spots: all.filter(fits), full: all.length >= FULL }; }
    // The map finds the word in a name; which kitchen a restaurant has stands in its marks.
    const k = kind.kitchen, cooks = kitchenWords(k);
    const named = (await get(k === "pizza" ? "pizzeria" : k)).filter((s) => /^(?:amenity=(?:restaurant|fast_food|cafe|bar|pub|food_court)|shop=(?:deli|bakery|supermarket))$/.test(s.kind));
    const others = (await get(`[${kind.tag}]`)).filter((s) => DIETS.has(k) ? /^(?:yes|only)$/.test(s.tags[`diet:${k}`] ?? "") || cooks.test(s.tags.cuisine ?? "") : cooks.test(s.tags.cuisine ?? ""));
    return { spots: [...named, ...others], full: false };
  };

  const [south, north, west, east] = at.box;
  let where = `in ${called(at)}`, r = area ? undefined : 1, found = await ask(area ? [west, north, east, south].join(",") : circle(at, 1)), more = found.full;
  if (!area) where = `within ${far(1)} of ${called(at)}`;
  if (found.full && !area) { const close = await ask(circle(at, 0.35)); if (close.spots.length >= enough) found = { spots: [...close.spots, ...found.spots], full: true }; }
  for (const wider of [6, 40]) {
    if (found.spots.length >= (r === 1 ? enough : 1)) break;
    const next = await ask(circle(at, wider));
    r = wider;
    if (next.spots.length) { found = next; more = next.full; where = `within ${far(wider)} of ${called(at)}`; } else if (!found.spots.length) where = `within ${far(wider)} of ${called(at)}`;
  }
  const seen = new Set<string>();
  const spots = found.spots.filter((s) => { const key = `${s.name.toLowerCase()}@${s.lat.toFixed(3)},${s.lon.toFixed(3)}`; return seen.has(key) ? false : Boolean(seen.add(key)); });
  if (!spots.length) return { text: `The map has no place for “${what}” ${where}. Try another word for it (the map says supermarket, cafe, clinic, fitness centre), a name, or search the web.`, urls: [] };
  // In a whole town the middle means nothing: no distances there.
  if (!area) spots.sort((a, b) => apart(at, a) - apart(at, b));
  const count = more ? `${Math.min(SHOWN, spots.length)} of more than ${FULL} places` : spots.length > SHOWN ? `${SHOWN} of ${spots.length} places` : spots.length === 1 ? "1 place" : `${spots.length} places`;
  return listed(spots, area ? undefined : at, i.today, `${count} for “${what}” ${where}${!area && spots.length > 1 ? ", the closest first" : ""}:`);
}

function listed(spots: Spot[], from: Spot | undefined, today: string | undefined, head: string): { text: string; urls: string[] } {
  const rows = spots.slice(0, SHOWN).map((s) => said(s, from)), feast = today ? holidayNote(today, spots[0]!.address.country_code) : undefined;
  return { text: [head, ...rows.map((r, n) => `${n + 1}. ${r.text}`), ...(feast ? [feast] : []), CALL_FIRST, MAP_CREDIT].join("\n"), urls: rows.flatMap((r) => r.urls) };
}

const BY = { car: ["by car", "driving"], foot: ["on foot", "walking"], bike: ["by bike", "bicycling"], transit: ["by train or bus", "transit"] } as const;
const lasts = (s: number) => { const step = s < 1_800 ? 1 : 5, m = Math.max(1, Math.round(s / 60 / step) * step); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };
/**
 * The service drives slowly on American highways (Los Angeles to Las Vegas, 435 km, in 4 h 59 min; people know it as four hours) and
 * about right elsewhere, so a drive is given as a span: its own time, and a fifth less.
 */
const drives = (s: number) => { const [quick, slow] = [lasts(s * 0.8), lasts(s)]; return quick === slow ? slow : `${quick} to ${slow}`; };

/** How long one way takes, for a reminder to leave (leave-by.ts); `unknown`: the place the map does not have. */
export async function travel(desk: MapDesk, i: { from: string; to: string; by: "car" | "foot" | "bike" }, signal: AbortSignal, via?: typeof fetch): Promise<{ from: string; to: string; seconds: number; far: string; url: string } | { unknown: string } | undefined> {
  const a = await locate(desk, i.from, signal, via);
  if (!a) return { unknown: i.from };
  const b = await locate(desk, i.to, signal, via);
  if (!b) return { unknown: i.to };
  const r = await desk.route(i.by, a, b, signal, via);
  return r && { from: called(a), to: called(b), seconds: r.seconds, far: far(r.metres / 1000), url: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(i.from)}&destination=${encodeURIComponent(i.to)}&travelmode=${BY[i.by][1]}` };
}

/** Distance and time from one place to another, and a link that leads there. */
export async function wayBetween(desk: MapDesk, i: { from: string; to: string; by?: keyof typeof BY | undefined }, signal: AbortSignal, via?: typeof fetch): Promise<{ text: string; urls: string[] }> {
  const by = i.by ?? "car", [how, mode] = BY[by];
  const url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(i.from)}&destination=${encodeURIComponent(i.to)}&travelmode=${mode}`;
  if (by === "transit") return { text: `I have no timetable for trains and buses. This link shows the next ones and how long they take: ${url}`, urls: [url] };
  const a = await locate(desk, i.from, signal, via);
  if (!a) return { text: unknown(i.from), urls: [] };
  const b = await locate(desk, i.to, signal, via);
  if (!b) return { text: unknown(i.to), urls: [] };
  const head = `From ${called(a)} to ${called(b)} ${how}: `;
  const r = await desk.route(by, a, b, signal, via).catch((e: unknown) => { if (signal.aborted) throw e; return undefined; });
  const text = r ? `${far(r.metres / 1000)}, about ${by === "car" ? `${drives(r.seconds)} without traffic` : lasts(r.seconds)}.` : `no way found by the free route service; ${far(apart(a, b))} as the crow flies.`;
  return { text: `${head}${text}\nTurn by turn, with traffic: ${url}\n${MAP_CREDIT}`, urls: [url] };
}
