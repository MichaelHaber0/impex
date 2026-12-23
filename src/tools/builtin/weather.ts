// get_weather: current conditions and a short forecast from Open-Meteo (free, no API key), and when it refuses, for
// places in the United States, from the National Weather Service (free, no key, public domain; E-1467).
// The output is built only from numbers, dates, codes and our own wording: no third-party text reaches
// the model, so this tool does not taint the task (READ.md §7).
import { z } from "zod";
import type { Tool, ToolContext } from "../registry.ts";
import { inUS, units } from "../../shared/units.ts";
import { get } from "./world.ts";

const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST = "https://api.open-meteo.com/v1/forecast";

// WMO weather interpretation codes.
const CONDITIONS: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "heavy freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "light showers", 81: "showers", 82: "violent showers", 85: "snow showers", 86: "heavy snow showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
};
const condition = (code: unknown) => (typeof code === "number" && CONDITIONS[code]) || "unknown conditions";
const num = (v: unknown, digits = 0) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(digits) : "?");
/** A measure in words, or "?" when a number of it is missing. */
const said = (write: (...n: number[]) => string, ...n: unknown[]) => (n.every((v) => typeof v === "number" && Number.isFinite(v)) ? write(...(n as number[])) : "?");
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "????-??-??");
/**
 * A forecast day as it is asked for: its weekday, and "today" or "tomorrow" by the calendar of the place. With dates alone a
 * free model took the day after tomorrow for tomorrow, and answered rain for a dry day (E-1593).
 */
function dayName(date: string, n: number, partly = false): string {
  const at = new Date(`${date}T12:00:00Z`);
  const when = [n === 0 ? "today there" : n === 1 ? "tomorrow there" : "", partly ? "the rest of the day" : ""].filter(Boolean).join(", ");
  return `${Number.isNaN(at.getTime()) ? "" : `${at.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} `}${date}${when ? ` (${when})` : ""}`;
}

const getJson = async (url: string, ctx: ToolContext) => (await (await get(ctx, url, "application/json")).json()) as Record<string, unknown>;

const NWS = "https://api.weather.gov";
const NWS_NAME = "the US National Weather Service";
// The words in the service's icon addresses (api.weather.gov/icons).
const NWS_CONDITIONS: Record<string, string> = {
  skc: "clear sky", few: "mainly clear", sct: "partly cloudy", bkn: "mostly cloudy", ovc: "overcast", fog: "fog", haze: "haze", smoke: "smoke", dust: "dust",
  rain: "rain", rain_showers: "showers", rain_showers_hi: "showers", tsra: "thunderstorm", tsra_sct: "thunderstorm", tsra_hi: "thunderstorm",
  snow: "snow", rain_snow: "rain and snow", rain_sleet: "rain and sleet", snow_sleet: "snow and sleet", sleet: "sleet", blizzard: "blizzard",
  fzra: "freezing rain", rain_fzra: "freezing rain", snow_fzra: "snow and freezing rain", tropical_storm: "tropical storm", hurricane: "hurricane", tornado: "tornado", hot: "hot", cold: "cold",
};

/** Now and the next days from the service's hourly forecast, which is all it takes: no second request for the days. */
async function usForecast(latitude: number, longitude: number, days: number, ctx: ToolContext): Promise<string[]> {
  const at = (n: number) => String(Number(n.toFixed(4))); // it refuses more decimals
  const grid = ((await getJson(`${NWS}/points/${at(latitude)},${at(longitude)}`, ctx)).properties ?? {}) as Record<string, unknown>;
  if (!/^[A-Z]{3}$/.test(String(grid.gridId)) || !Number.isInteger(grid.gridX) || !Number.isInteger(grid.gridY)) throw new Error(`${NWS_NAME} has no forecast for this place`);
  const answer = (await getJson(`${NWS}/gridpoints/${grid.gridId}/${grid.gridX},${grid.gridY}/forecast/hourly?units=si`, ctx)).properties as { periods?: unknown } | undefined;
  const hours = (Array.isArray(answer?.periods) ? answer.periods : []).map((h: Record<string, unknown>) => ({
    day: day(String(h.startTime).slice(0, 10)),
    temperature: typeof h.temperature === "number" ? h.temperature : NaN,
    rain: Number((h.probabilityOfPrecipitation as { value?: unknown } | undefined)?.value ?? 0),
    humidity: (h.relativeHumidity as { value?: unknown } | undefined)?.value,
    wind: Number(/(\d+) km\/h/.exec(String(h.windSpeed))?.[1] ?? NaN),
    sky: NWS_CONDITIONS[/\/icons\/land\/(?:day|night)\/(?:wind_)?([a-z_]+)/.exec(String(h.icon))?.[1] ?? ""] ?? "unknown conditions",
  }));
  const now = hours[0];
  if (!now) throw new Error(`${NWS_NAME} gave no forecast`);
  const { degrees, speed } = units(true);
  const lines = [`Now: ${said(degrees, now.temperature)}, ${now.sky}, humidity ${num(now.humidity)}%, wind ${said(speed, now.wind)}`];
  for (const [n, date] of [...new Set(hours.map((h) => h.day))].slice(0, days).entries()) {
    const those = hours.filter((h) => h.day === date);
    const wettest = those.reduce((a, b) => (b.rain > a.rain ? b : a));
    const { sky } = wettest.rain >= 30 ? wettest : those[Math.floor(those.length / 2)]!;
    const measured = those.map((h) => h.temperature).filter(Number.isFinite);
    lines.push(`${dayName(date, n, date === now.day)}: ${said(degrees, Math.min(...measured), Math.max(...measured))}, ${sky}, rain chance ${num(wettest.rain)}%`);
  }
  return lines;
}

const input = z
  .object({
    place: z.string().min(1).max(100).describe('City or town, e.g. "Tel Aviv" or "Paris".'),
    days: z.number().int().min(1).max(7).optional().describe("Forecast days, default 3."),
  })
  .strict();

export const getWeather: Tool<z.infer<typeof input>> = {
  name: "get_weather",
  description: "Current weather and a daily forecast (up to 7 days) for a city.",
  risk: "read_only",
  input,
  async run({ place, days = 3 }, ctx) {
    const geo = await getJson(`${GEOCODE}?${new URLSearchParams({ name: place, count: "1", language: "en", format: "json" })}`, ctx);
    const hit = (Array.isArray(geo.results) ? geo.results[0] : undefined) as { latitude?: unknown; longitude?: unknown; country_code?: unknown } | undefined;
    if (typeof hit?.latitude !== "number" || typeof hit.longitude !== "number") throw new Error(`No place found for "${place}". Try a nearby city.`);
    const country = typeof hit.country_code === "string" && /^[A-Z]{2}$/.test(hit.country_code) ? `, ${hit.country_code}` : "";

    const params = new URLSearchParams({
      latitude: String(hit.latitude), longitude: String(hit.longitude), timezone: "auto", forecast_days: String(days),
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    });
    const where = `Weather for ${place}${country} (${num(hit.latitude, 2)}, ${num(hit.longitude, 2)})`;
    let w: Record<string, unknown>;
    try {
      w = await getJson(`${FORECAST}?${params}`, ctx);
    } catch (e) {
      if (ctx.signal.aborted || !inUS(String(hit.country_code))) throw e;
      const why = e instanceof Error && e.message.startsWith("HTTP ") ? e.message : "no usable answer from api.open-meteo.com"; // our words only: the parser's error quotes the page
      const lines = await usForecast(hit.latitude, hit.longitude, days, ctx).catch((second: unknown) => {
        throw new Error(`${why}; ${second instanceof Error ? second.message : String(second)}`);
      });
      return [`${where}, from ${NWS_NAME} (${why}):`, ...lines].join("\n");
    }
    const cur = (w.current ?? {}) as Record<string, unknown>;
    const daily = (w.daily ?? {}) as Record<string, unknown[] | undefined>;
    const { degrees, speed, water } = units(inUS(String(hit.country_code)));

    const lines = [
      `${where}:`,
      `Now: ${said(degrees, cur.temperature_2m)}, feels like ${said(degrees, cur.apparent_temperature)}, ${condition(cur.weather_code)}, ` +
        `humidity ${num(cur.relative_humidity_2m)}%, wind ${said(speed, cur.wind_speed_10m)}, precipitation ${said(water, cur.precipitation)}`,
    ];
    for (let i = 0; i < (daily.time?.length ?? 0) && i < days; i++) {
      lines.push(
        `${dayName(day(daily.time?.[i]), i)}: ${said(degrees, daily.temperature_2m_min?.[i], daily.temperature_2m_max?.[i])}, ` +
          `${condition(daily.weather_code?.[i])}, rain chance ${num(daily.precipitation_probability_max?.[i])}%`,
      );
    }
    return lines.join("\n");
  },
};
