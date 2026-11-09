import { z } from "zod";
import type { Tool } from "../registry.ts";

const input = z
  .object({ timezone: z.string().optional().describe('IANA time zone, e.g. "Asia/Jerusalem". Defaults to the machine\'s zone.') })
  .strict();

export const getDatetime: Tool<z.infer<typeof input>> = {
  name: "get_datetime",
  description: "Get the current date and time (ISO 8601 UTC, plus the local time in a time zone).",
  risk: "read_only",
  input,
  async run({ timezone }, ctx) {
    const now = new Date(ctx.now());
    const zone = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    let local: string;
    try {
      local = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, weekday: "long", year: "numeric", month: "long", day: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: false,
      }).format(now);
    } catch {
      throw new Error(`Unknown time zone: ${zone}`);
    }
    return `UTC: ${now.toISOString()}\nLocal (${zone}): ${local}`;
  },
};
