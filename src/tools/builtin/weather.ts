// get_weather: current conditions and a short forecast from Open-Meteo (free, no API key).
// The output is built only from numbers, dates and our own wording: no third-party text reaches
// the model, so this tool does not taint the task (READ.md §7).
import { z } from "zod";
import type { Tool, ToolContext } from "../registry.ts";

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
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "????-??-??");

async function getJson(url: string, ctx: ToolContext): Promise<Record<string, unknown>> {
  const res = await ctx.fetch(url, { signal: ctx.signal });
  if (!res.ok) throw new Error(`Open-Meteo answered HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

const input = z
  .object({
    place: z.string().min(1).max(100).describe('City or town, e.g. "Tel Aviv" or "Paris".'),
    days: z.number().int().min(1).max(7).optional().describe("Forecast days, default 3."),
  })
  .strict();

export const getWeather: Tool<z.infer<typeof input>> = {
  name: "get_weather",
  description: "Current weather and a daily forecast (up to 7 days) for a city. Temperatures in Celsius, wind in km/h.",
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
    const w = await getJson(`${FORECAST}?${params}`, ctx);
    const cur = (w.current ?? {}) as Record<string, unknown>;
    const daily = (w.daily ?? {}) as Record<string, unknown[] | undefined>;

    const lines = [
      `Weather for ${place}${country} (${num(hit.latitude, 2)}, ${num(hit.longitude, 2)}):`,
      `Now: ${num(cur.temperature_2m, 1)} C (feels like ${num(cur.apparent_temperature, 1)} C), ${condition(cur.weather_code)}, ` +
        `humidity ${num(cur.relative_humidity_2m)}%, wind ${num(cur.wind_speed_10m)} km/h, precipitation ${num(cur.precipitation, 1)} mm`,
    ];
    for (let i = 0; i < (daily.time?.length ?? 0) && i < days; i++) {
      lines.push(
        `${day(daily.time?.[i])}: ${num(daily.temperature_2m_min?.[i])} to ${num(daily.temperature_2m_max?.[i])} C, ` +
          `${condition(daily.weather_code?.[i])}, rain chance ${num(daily.precipitation_probability_max?.[i])}%`,
      );
    }
    return lines.join("\n");
  },
};
