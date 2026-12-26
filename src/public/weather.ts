// The weather for public accounts (E-1459, ADR-0367). Weather sites cannot be read (they send a page that only a browser
// fills in, or refuse), so "is it gonna snow tomorrow" ended in an apology after half a minute of searching. The forecast is the
// Norwegian weather service's: the whole world, no key, and free for any use, a public service too, when it is credited and told who
// asks. The town is looked up in IMPEX's own list (shared/places.ts): only its coordinates leave. The answer is numbers and
// IMPEX's own words, never the service's, so it does not taint the turn.
import { z } from "zod";
import { localWhen, zoneOffsetMin } from "../shared/local-time.ts";
import { findTown } from "../shared/places.ts";
import { readCapped } from "../tools/builtin/fetch-url.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { aside } from "./closing.ts";

const SERVICE = "https://api.met.no/weatherapi/locationforecast/2.0/complete";
const HOUR = 3_600_000, DAY = 24 * HOUR;

/** One entry of the forecast: the weather at `at`, and what falls in the `hours` after it. */
interface Point { at: number; hours: number; c: number; feels?: number; wind?: number; humidity?: number; low: number; high: number; sky: string; wet: "rain" | "sleet" | "snow" | ""; mm: number }
/** Forecasts already fetched, by coordinates: the service asks not to be asked again before `until`. */
export type Forecasts = Map<string, { until: number; points: Point[] }>;
const KEPT = 100;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const SKIES: Record<string, string> = { clearsky: "clear", fair: "mostly clear", partlycloudy: "partly cloudy", cloudy: "cloudy", fog: "fog" };
/** The service's symbol ("lightsnowshowersandthunder_day") in IMPEX's words; nothing for one that is not known. */
function skyOf(symbol: unknown): Pick<Point, "sky" | "wet"> {
  const code = typeof symbol === "string" ? symbol.split("_")[0]! : "";
  const falls = /^(light|heavy)?s?(rain|sleet|snow)(showers)?(andthunder)?$/.exec(code);
  if (!falls) return { sky: Object.hasOwn(SKIES, code) ? SKIES[code]! : "", wet: "" };
  const [, much, wet, showers, thunder] = falls;
  return { sky: `${much ? `${much} ` : ""}${wet}${showers ? " showers" : ""}${thunder ? " and thunder" : ""}`, wet: wet as Point["wet"] };
}

function read(body: unknown): Point[] {
  const series = (body as { properties?: { timeseries?: unknown } } | null)?.properties?.timeseries;
  return (Array.isArray(series) ? series : []).flatMap((e: { time?: unknown; data?: Record<string, { summary?: Record<string, unknown>; details?: Record<string, unknown> } | undefined> }) => {
    const at = Date.parse(String(e.time)), now = e.data?.instant?.details ?? {}, c = num(now.air_temperature);
    const next = e.data?.next_1_hours ?? e.data?.next_6_hours, hours = e.data?.next_1_hours ? 1 : e.data?.next_6_hours ? 6 : 0;
    if (!Number.isFinite(at) || c === undefined) return [];
    const wind = num(now.wind_speed), more = hours === 6 ? next?.details ?? {} : {};
    return [{ at, hours, c, feels: num(now.apparent_air_temperature), wind: wind === undefined ? undefined : wind * 3.6, humidity: num(now.relative_humidity),
      low: Math.min(c, num(more.air_temperature_min) ?? c), high: Math.max(c, num(more.air_temperature_max) ?? c), ...skyOf(next?.summary?.symbol_code), mm: num(next?.details?.precipitation_amount) ?? 0 } as Point];
  });
}

const whole = (n: number) => String(Math.round(n) || 0); // never "-0"
const F = (c: number) => c * 9 / 5 + 32;
const span = (n: readonly number[]) => [...new Set(n.map(whole))].join(" to ");
/** Fahrenheit and miles first where people read them, the other in brackets: small models convert wrongly. */
const units = (us: boolean) => ({
  degrees: (...c: number[]) => { const f = `${span(c.map(F))}°F`, m = `${span(c)}°C`; return us ? `${f} (${m})` : `${m} (${f})`; },
  speed: (kmh: number) => { const mph = `${whole(kmh / 1.609)} mph`, km = `${whole(kmh)} km/h`; return us ? `${mph} (${km})` : `${km} (${mph})`; },
  water: (mm: number) => { const m = `${mm < 1 ? mm.toFixed(1) : whole(mm)} mm`, inches = `${(mm / 25.4).toFixed(2)} in`; return us ? `${inches} (${m})` : `${m} (${inches})`; },
});

const PARTS = ["night", "morning", "afternoon", "evening"];
/** The strongest thing that falls in these hours, else the sky most of them have. */
function mainSky(points: readonly Point[]): string {
  const weight = (p: Point) => (p.wet ? 1 + (p.wet === "rain" ? 0 : 1) + (/heavy/.test(p.sky) ? 3 : /light/.test(p.sky) ? 0 : 1.5) + (/thunder/.test(p.sky) ? 5 : 0) : 0);
  const wettest = points.reduce((a, b) => (weight(b) > weight(a) ? b : a));
  if (wettest.wet) return wettest.sky;
  const skies = points.map((p) => p.sky).filter(Boolean);
  return skies.sort((a, b) => skies.filter((x) => x === b).length - skies.filter((x) => x === a).length)[0] ?? "";
}
/** "night and morning cloudy, afternoon light snow, evening clear"; one word when it is the same all day. */
function throughTheDay(points: readonly Point[], hourOf: (p: Point) => number): string {
  const runs: { parts: string[]; sky: string }[] = [];
  for (const [i, part] of PARTS.entries()) {
    const those = points.filter((p) => Math.floor(hourOf(p) / 6) === i), sky = those.length ? mainSky(those) : "";
    if (!sky) continue;
    if (runs.at(-1)?.sky === sky) runs.at(-1)!.parts.push(part); else runs.push({ parts: [part], sky });
  }
  if (runs.length === 1) return runs[0]!.sky;
  return runs.map((r) => `${r.parts.length > 2 ? `${r.parts.slice(0, -1).join(", ")} and ${r.parts.at(-1)}` : r.parts.join(" and ")} ${r.sky}`).join(", ");
}

const input = z.object({
  place: z.string().trim().min(2).max(80).describe("The town, in English, with its state or country, such as \"Denver, Colorado\"."),
  days: z.number().int().min(1).max(9).optional().describe("How many days, today included. Default 3."),
}).strict();

export function weatherTool(o: { kept: Forecasts; now: () => number; site: string | undefined }): Tool<z.infer<typeof input>> {
  return {
    name: "get_weather",
    description: "The weather in a town now and for up to 9 days. Use it for any question about the weather, never a web search. If you know neither the town they mean nor where they live, ask.",
    risk: "read_only", input,
    async run({ place, days = 3 }, ctx) {
      const town = await findTown(place);
      if (!town) throw new NotAttempted(`I don't know a town called “${place}”. Call again with the nearest larger town, in English, with its state or country.`);
      const at = `lat=${town.lat}&lon=${town.lon}`, now = o.now();
      let got = o.kept.get(at);
      if (!got || got.until <= now) {
        const res = await ctx.fetch(`${SERVICE}?${at}`, { signal: ctx.signal, headers: { accept: "application/json", "user-agent": o.site ? `IMPEX/1.0 (+${o.site})` : "personal-assistant/1.0" } });
        if (!res.ok) throw new Error(`The weather service answered HTTP ${res.status}.`);
        const points = read(JSON.parse((await readCapped(res, 1_000_000)).text));
        if (!points.length) throw new Error("The weather service sent no forecast.");
        const until = Date.parse(res.headers.get("expires") ?? "");
        got = { until: Math.min(now + 2 * HOUR, Math.max(now + 10 * 60_000, Number.isFinite(until) ? until : 0)), points };
        o.kept.delete(at);
        if (o.kept.size >= KEPT) o.kept.delete(o.kept.keys().next().value!);
        o.kept.set(at, got);
      }
      const us = /^(?:US|PR|GU|VI|AS|MP)$/.test(town.country), { degrees, speed, water } = units(us);
      const local = (t: number) => t + zoneOffsetMin(town.zone, t) * 60_000, dayOf = (t: number) => Math.floor(local(t) / DAY), today = dayOf(now);
      const middle = (p: Point) => p.at + p.hours * HOUR / 2;
      const coming = got.points.filter((p) => p.at + Math.max(1, p.hours) * HOUR > now), cur = coming[0];
      if (!cur) throw new Error("The weather service sent an old forecast.");
      const lines = [
        `${town.name}${town.region && town.region !== town.name ? `, ${town.region}` : ""} (${town.country}), local time ${localWhen(now, town.zone).replace(/ \S+$/, "")}`,
        `Now: ${[degrees(cur.c), cur.feels === undefined || Math.abs(cur.feels - cur.c) < 2 ? "" : `feels like ${degrees(cur.feels)}`, cur.sky, cur.wind === undefined ? "" : `wind ${speed(cur.wind)}`, cur.humidity === undefined ? "" : `humidity ${whole(cur.humidity)}%`].filter(Boolean).join(", ")}`,
      ];
      for (let d = today; d < today + days; d++) {
        const those = coming.filter((p) => p.hours && dayOf(middle(p)) === d);
        if (!those.length) continue;
        const date = new Date(d * DAY).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
        const mm = those.reduce((n, p) => n + p.mm, 0), falls = those.filter((p) => p.wet), low = Math.min(...those.map((p) => p.low)), winds = those.flatMap((p) => p.wind ?? []);
        lines.push(`${d === today ? "Rest of today, " : d === today + 1 ? "Tomorrow, " : ""}${date}: ${[
          degrees(low, Math.max(...those.map((p) => p.high))),
          throughTheDay(those, (p) => (local(middle(p)) % DAY) / HOUR),
          winds.length ? `wind up to ${speed(Math.max(...winds))}` : "",
          mm < 0.25 ? `${falls.length ? "hardly any" : "no"} rain or snow` : `${(falls.length ? falls.some((p) => p.wet !== "rain") : low < 1) ? "rain or melted snow" : "rain"} ${water(mm)}`,
        ].filter(Boolean).join(", ")}`);
      }
      return `${lines.join("\n")}\nForecast: MET Norway\n${aside("this forecast has no percentage for rain or snow, so give none. Answer in a sentence or two what they asked, with the units that come first.")}`;
    },
  };
}
