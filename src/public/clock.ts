// What time it is for the user (ADR-0345). A phone number does not say where someone is, so IMPEX asks once and keeps the
// answer; until then a clock time in a reminder, an alarm or a schedule is a guess, and the prompt says so.
import { z } from "zod";
import { localIso, localWhen, zoneOffsetMin } from "../shared/local-time.ts";
import { zoneSaid } from "../shared/zones.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { validZone, type AccountState } from "./account-state.ts";
import { aside } from "./closing.ts";

/**
 * One line for the system prompt. `likely`: the zone their phone number suggests, for the day it is until they said where they
 * are (E-1883). `job`: nobody is there to be asked. Where a clock of theirs is known it is the only one named: beside London's
 * time a small model took "today" from that, which is a day ahead every evening in America (E-1884).
 */
export function clockLine(now: number, zone: string | undefined, likely?: string, job = false): string {
  const at = (z: string) => `${localWhen(now, z)} (${localIso(now, z)})`;
  if (zone) return `Current time for the user: ${at(zone)}, in ${zone}.${job ? "" : " Every time they say or hear is in that zone."}`;
  const time = likely ? `Current time for the user, by their phone number: probably ${at(likely)}. "Today", "tonight" and "tomorrow" count from that.` : `Current time: ${new Date(now).toISOString()} (UTC).`;
  return job ? time : `${time} ${likely ? "Their time zone is not known for sure. It is a guess" : "The user's time zone is not known"}: before anything at a clock time, ask which city they are in and call set_timezone. "In 20 minutes" needs no city: do it at once.`;
}

const CLOCK = /(?:\b(at|by|around|for)|@)? ?\b(\d{1,2})(?:[:.](\d\d))?(?: ?([ap])\.?m\b)?(?![\d:%]|[.,]\d)(?! ?(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times?|of)\b)|\b(noon|midnight)\b/gi;
/** The clock times a sentence names, each as the minutes of the day it can mean: "at 5" is five in the morning or in the afternoon. */
export const clocksIn = (said: string): number[][] => [...said.matchAll(CLOCK)].filter((m) => m[5] || m[4] || m[3] || m[1] || m[0].startsWith("@")).map((m) => {
  if (m[5]) return [m[5].toLowerCase() === "noon" ? 720 : 0];
  const hour = Number(m[2]), minutes = Number(m[3] ?? 0), half = m[4]?.toLowerCase(), early = (hour % 12) * 60 + minutes;
  return (half ? [early + (half === "p" ? 720 : 0)] : hour > 12 ? [hour * 60 + minutes] : [early, early + 720]).filter((x) => x < 1_440);
}).filter((c) => c.length);
const ANOTHER_PLACE = /\b(?:utc|gmt|[ecmp][sd]t|bst|cet|cest|ist|jst|aest)\b|\b(?!(?:my|own|the|this|that|same|every|each|next|first|any|one) )\p{L}+ time\b|\btime in\b/iu; // "10 PM London time"
/**
 * The moment a model wrote. Small models write the person's own clock with another zone's sign, "21:00Z" for nine in the evening
 * in New York, and the reminder came at four in the afternoon (E-2035). Where only the clock as written is a time the person
 * named, it is read as theirs.
 */
export function momentOf(iso: string, said: string, zone: string | undefined): number {
  const at = Date.parse(iso), wall = /T(\d\d):(\d\d)/.exec(iso);
  if (!zone || !wall || ANOTHER_PLACE.test(said)) return at;
  const named = clocksIn(said).flat(), local = (((Math.floor(at / 60_000) + zoneOffsetMin(zone, at)) % 1_440) + 1_440) % 1_440, written = Number(wall[1]) * 60 + Number(wall[2]);
  if (named.includes(local) || !named.includes(written)) return at;
  const asIfUtc = Date.parse(`${iso.slice(0, 10)}T${wall[1]}:${wall[2]}:00Z`), first = asIfUtc - zoneOffsetMin(zone, asIfUtc) * 60_000;
  return asIfUtc - zoneOffsetMin(zone, first) * 60_000;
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
