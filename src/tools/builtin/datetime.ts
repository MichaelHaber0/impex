import { z } from "zod";
import type { Tool } from "../registry.ts";
import { localIso, localZone } from "../../scheduler/time.ts";

const input = z
  .object({ timezone: z.string().optional().describe('IANA time zone, e.g. "Asia/Jerusalem". Defaults to the machine\'s zone.') })
  .strict();

export const getDatetime: Tool<z.infer<typeof input>> = {
  name: "get_datetime",
  description: "Get the current date and time (ISO 8601 UTC, plus the local time in a time zone, also as ISO 8601 with its offset).",
  risk: "read_only",
  input,
  async run({ timezone }, ctx) {
    const now = new Date(ctx.now());
    const zone = timezone ?? localZone(); // Michael's zone, also on the UTC server
    let local: string;
    try {
      local = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, weekday: "long", year: "numeric", month: "long", day: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: false,
      }).format(now);
    } catch {
      throw new Error(`Unknown time zone: ${zone}`);
    }
    return `UTC: ${now.toISOString()}\nLocal (${zone}): ${local}\nLocal ISO: ${localIso(now.getTime(), zone)}`;
  },
};

// Date math (2026-11-18: "days until Christmas" failed in calculate). Calendar days, in local dates.
const mathInput = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; default today."),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD: how many days from 'from' to this date."),
  add_days: z.number().int().min(-36500).max(36500).optional().describe("Or: the date this many days after 'from' (negative: before)."),
}).strict();
export const dateMath: Tool<z.infer<typeof mathInput>> = {
  name: "date_math",
  description: "Days between two dates (\"how many days until Christmas\") or the date N days from a date, with weekdays. Use it instead of counting or calculate.",
  risk: "read_only",
  input: mathInput,
  async run(i, ctx) {
    const today = new Date(ctx.now()).toLocaleDateString("en-CA");
    const from = i.from ?? today;
    const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
    const name = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" });
    if (i.to) {
      const n = Math.round((day(i.to) - day(from)) / 86_400_000);
      return `From ${name(day(from))} to ${name(day(i.to))}: ${n} day${Math.abs(n) === 1 ? "" : "s"} (${(n / 7).toFixed(1)} weeks).`;
    }
    const t = day(from) + (i.add_days ?? 0) * 86_400_000;
    return `${i.add_days ?? 0} days from ${name(day(from))} is ${name(t)} (${new Date(t).toISOString().slice(0, 10)}).`;
  },
};
