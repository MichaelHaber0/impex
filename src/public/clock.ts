// What time it is for the user (ADR-0345). A phone number does not say where someone is, so IMPEX asks once and keeps the
// answer; until then a clock time in a reminder, an alarm or a schedule is a guess, and the prompt says so.
import { z } from "zod";
import { localIso, localWhen, parseLocal, zoneOffsetMin } from "../shared/local-time.ts";
import { zoneSaid } from "../shared/zones.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { validZone, type AccountState } from "./account-state.ts";
import { aside } from "./closing.ts";

/** One line for the system prompt. `likely`: the zone their phone number suggests, for the day it is until they said where they are (E-1883). */
export function clockLine(now: number, zone: string | undefined, likely?: string): string {
  const utc = `Current time: ${new Date(now).toISOString()} (UTC).`;
  return zone ? `${utc} For the user it is ${localWhen(now, zone)} (${zone}, ${localIso(now, zone)}): every time they say or hear is in that zone.`
    : `${utc} The user's time zone is not known${likely ? `. By their phone number it is probably ${localWhen(now, likely)} for them: take "today", "tonight" and "tomorrow" from that, not from UTC. It is a guess` : ""}: `
      + `before anything at a clock time, ask which city they are in and call set_timezone, but not for a calendar file: it keeps the time as they said it. "In 20 minutes" needs no city: do it at once.`;
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
/** "30 minutes", "2 hours 15 minutes", "3 days". */
export function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return count(minutes, "minute");
  if (minutes < 48 * 60) return `${count(Math.floor(minutes / 60), "hour")}${minutes % 60 ? ` ${count(minutes % 60, "minute")}` : ""}`;
  return count(Math.round(minutes / 1440), "day");
}

/**
 * A coming moment the way a person says it: on their own clock ("tomorrow at 9:00 AM"), or, while their zone is not known,
 * how long from now. Never UTC, which is nobody's clock here and went into the replies word for word (E-1446).
 */
export function sayWhen(at: number, now: number, zone: string | undefined): string {
  if (!zone) return `in ${span(at - now)}`;
  const words = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: zone, ...o }).format(new Date(at));
  const day = (t: number) => Math.floor((t + zoneOffsetMin(zone, t) * 60_000) / 86_400_000), days = day(at) - day(now);
  const date = days === 0 ? "today" : days === 1 ? "tomorrow" : days > 1 && days < 7 ? words({ weekday: "long" }) : words({ weekday: "short", month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : {}) });
  return `${date} at ${words({ hour: "numeric", minute: "2-digit" })}${at - now < 3_600_000 ? ` (in ${span(at - now)})` : ""}`;
}

const input = z.object({ zone: z.string().max(60).describe("IANA name, e.g. America/New_York, from the city or time zone the user said.") }).strict();

export function timezoneTool(o: { account: string; state: AccountState; tainted: () => boolean; now: () => number; changed?: (zone: string) => void }): Tool<z.infer<typeof input>> {
  return {
    name: "set_timezone", description: "Save the user's time zone once they said where they are or that they moved.", risk: "reversible", input,
    async run({ zone }) {
      if (o.tainted()) throw new NotAttempted("Not saved: only the user's own words say where they are.");
      // Everything at a clock time hangs on this, so nothing is picked for them: letters several countries use, a name without
      // summer time and a misspelled city are asked about.
      const { zone: meant, could } = zoneSaid(zone);
      if (could.length === 1) throw new NotAttempted(`"${zone}" is not a time zone name. If they mean ${could[0]}, call set_timezone with exactly that.`);
      if (could.length || (meant && /^\s*(?:gmt|greenwich|etc\/)/i.test(zone))) throw new NotAttempted(`"${zone}" does not say where they are${could.length ? ` (${could.join(", ")})` : ""}: ask which city they are in and use the time zone of that city.`);
      const known = meant && validZone(meant);
      if (!known) throw new NotAttempted(`"${zone}" is not a time zone name. Use the IANA name, like America/New_York or Europe/London.`);
      o.state.set(o.account, "zone", known);
      o.changed?.(known);
      return `Time zone saved: it is now ${localWhen(o.now(), known)} in ${known.split("/").at(-1)!.replaceAll("_", " ")}.\n${aside(`${known}, ${localIso(o.now(), known)}. Now do what they asked with that time.`)}`;
    },
  };
}

const cityOf = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");
const clockInput = z.object({
  zones: z.array(z.string().max(60)).min(1).max(5).describe("IANA names of the places: Australia/Sydney, America/New_York. The place a given time is in comes first."),
  at: z.string().max(20).optional().describe("A clock time in the first place, YYYY-MM-DDTHH:MM. Leave out for now."),
}).strict();

/** The time in other places (E-1850): a small model gets the hours between two places wrong. */
export function worldClock(o: { now: () => number; zone: () => string | undefined }): Tool<z.infer<typeof clockInput>> {
  return {
    name: "world_clock", description: "The exact time in other places, now or for a given clock time, and the hours between them. Use it for every question about the time somewhere else.", risk: "read_only", input: clockInput,
    async run({ zones, at }) {
      const places = zones.map((name) => { const zone = validZone(name) ?? validZone(zoneSaid(name).zone ?? ""); if (!zone) throw new NotAttempted(`"${name}" is not a time zone name. Use the IANA name, like America/New_York or Europe/London.`); return { name: cityOf(name), zone }; });
      const moment = at === undefined ? o.now() : /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?$/.test(at) ? parseLocal(at, places[0]!.zone) : NaN, own = o.zone();
      if (!Number.isFinite(moment)) throw new NotAttempted(`"${at}" is not a date and time. Write it as 2026-12-31T21:00.`);
      const from = own ? { name: "the user", zone: own } : places.length > 1 ? places[0]! : undefined;
      const minutes = (zone: string) => zoneOffsetMin(zone, moment);
      const apart = (p: typeof places[number]) => {
        if (!from || p === from) return "";
        const m = minutes(p.zone) - minutes(from.zone), away = Math.abs(m);
        if (!m) return own ? ", the user's own time" : `, the same as ${from.name}`;
        return `, ${[[Math.floor(away / 60), "hour"], [away % 60, "minute"]].flatMap(([n, unit]) => (n ? [`${n} ${unit}${n === 1 ? "" : "s"}`] : [])).join(" ")} ${m > 0 ? "ahead of" : "behind"} ${from.name}`;
      };
      return [...places.map((p) => `${p.name}: ${localWhen(moment, p.zone)}${apart(p)}`),
        ...(own && !places.some((p) => p.zone === own) ? [`The user (${cityOf(own)}): ${localWhen(moment, own)}`] : [])].join("\n");
    },
  };
}
