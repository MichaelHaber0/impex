import { z } from "zod";
import type { Tool } from "../registry.ts";
import { localIso, localZone } from "../../scheduler/time.ts";
import { zoneToShow } from "../../shared/zones.ts";

const input = z
  .object({ timezone: z.string().optional().describe('IANA time zone, e.g. "Asia/Jerusalem". Defaults to the configured local zone.') })
  .strict();

export const getDatetime: Tool<z.infer<typeof input>> = {
  name: "get_datetime",
  description: "Get the current date and time (ISO 8601 UTC, plus the local time in a time zone, also as ISO 8601 with its offset).",
  risk: "read_only",
  input,
  async run({ timezone }, ctx) {
    const now = new Date(ctx.now());
    const zone = timezone === undefined ? localZone() : zoneToShow(timezone); // Michael's zone, also on the UTC server
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, weekday: "long", year: "numeric", month: "long", day: "numeric",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(now);
    return `UTC: ${now.toISOString()}\nLocal (${zone}): ${local}\nLocal ISO: ${localIso(now.getTime(), zone)}`;
  },
};

// Date math (2026-11-18: "days until Christmas" failed in calculate). Calendar days, in local dates.
const mathInput = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; default today."),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD: how many days from 'from' to this date."),
  add_days: z.number().int().min(-36500).max(36500).optional().describe("Or: the date this many days after 'from' (negative: before)."),
  timezone: z.string().optional().describe("IANA zone used when 'from' defaults to today."),
}).strict();
export const dateMath: Tool<z.infer<typeof mathInput>> = {
  name: "date_math",
  description: "Days between two dates (\"how many days until Christmas\") or the date N days from a date, with weekdays. Use it instead of counting or calculate.",
  risk: "read_only",
  input: mathInput,
  async run(i, ctx) {
    if (i.to !== undefined && i.add_days !== undefined) throw new Error("Specify either to or add_days.");
    const from = i.from ?? localIso(ctx.now(), i.timezone === undefined ? localZone() : zoneToShow(i.timezone)).slice(0, 10);
    const day = (s: string) => {
      const ms = Date.parse(s + "T00:00:00.000Z");
      if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== s) throw new Error(`Invalid calendar date: ${s}`);
      return ms;
    };
    const name = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" });
    if (i.to) {
      const n = Math.round((day(i.to) - day(from)) / 86_400_000);
      return `From ${name(day(from))} to ${name(day(i.to))}: ${n} day${Math.abs(n) === 1 ? "" : "s"} (${(n / 7).toFixed(1)} weeks).`;
    }
    const t = day(from) + (i.add_days ?? 0) * 86_400_000;
    return `${i.add_days ?? 0} days from ${name(day(from))} is ${name(t)} (${new Date(t).toISOString().slice(0, 10)}).`;
  },
};
