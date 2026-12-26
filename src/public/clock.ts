// What time it is for the user (ADR-0345). A phone number does not say where someone is, so IMPEX asks once and keeps the
// answer; until then a clock time in a reminder, an alarm or a schedule is a guess, and the prompt says so.
import { z } from "zod";
import { localIso, localWhen, parseLocal, zoneOffsetMin } from "../shared/local-time.ts";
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
  const time = likely ? `Current time for the user, by their phone number: probably ${at(likely)}. "Today", "tonight" and "tomorrow" count from that.` : `Current time: ${new Date(now).toISOString()} (UTC, a ${new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(now)}).`;
  return job ? time : `${time} ${likely ? "Their time zone is not known for sure. It is a guess" : "The user's time zone is not known"}: before anything at a clock time, ask which city they are in and call set_timezone, but not for a calendar file: it keeps the time as they said it. "In 20 minutes" needs no city: do it at once.`;
}

const ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const NUMBER = `\\d{1,3}(?:[.,]\\d)?|(?:${Object.keys(TENS).join("|")})(?:[ -](?:${ONES.slice(0, 9).join("|")}))?|${ONES.join("|")}|an?`;
const MINUTES = "(?:minutes?|mins?|m)";
/** A length of time in words, "half an hour" or "1 h 20 min"; `minutesIn` reads it. */
export const SPAN = `(?:half an? hour|(?:${NUMBER})(?: and a half)?[ -]?(?:hours?|hrs?|h|${MINUTES})(?: and a half)?(?:,? (?:and )?(?:${NUMBER})[ -]?${MINUTES})?)`;
const PARTS = new RegExp(`(${NUMBER})( and a half)?[ -]?(h|${MINUTES})[a-z]*( and a half)?`, "gi");
const amount = (w: string): number => {
  const [a = "", b] = w.toLowerCase().split(/[ -]/);
  return /^\d/.test(a) ? Number(a.replace(",", ".")) : /^an?$/.test(a) ? 1 : (TENS[a] ?? ONES.indexOf(a) + 1) + (b ? ONES.indexOf(b) + 1 : 0);
};
export const minutesIn = (span: string): number => /^half/i.test(span) ? 30 : [...span.matchAll(PARTS)].reduce((sum, p) => sum + (amount(p[1]!) + (p[2] || p[4] ? 0.5 : 0)) * (/^h/i.test(p[3]!) ? 60 : 1), 0);

const CLOCK = /(?:\b(at|by|around|for)|@)? ?\b(\d{1,2})(?:[:.](\d\d))?(?: ?([ap])\.?m\b)?(?![\d:%]|[.,]\d)(?! ?(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times?|of)\b)|\b(noon|midnight)\b/gi;
/** The clock times a sentence names, each as the minutes of the day it can mean: "at 5" is five in the morning or in the afternoon. */
export const clocksIn = (said: string): number[][] => [...said.matchAll(CLOCK)].filter((m) => m[5] || m[4] || m[3] || m[1] || m[0].startsWith("@")).map((m) => {
  if (m[5]) return [m[5].toLowerCase() === "noon" ? 720 : 0];
  const hour = Number(m[2]), minutes = Number(m[3] ?? 0), half = m[4]?.toLowerCase(), early = (hour % 12) * 60 + minutes;
  return (half ? [early + (half === "p" ? 720 : 0)] : hour > 12 ? [hour * 60 + minutes] : [early, early + 720]).filter((x) => x < 1_440);
}).filter((c) => c.length);
const ANOTHER_PLACE = /\b(?:utc|gmt|[ecmp][sd]t|bst|cet|cest|ist|jst|aest)\b|\b(?!(?:my|own|the|this|that|same|every|each|next|first|any|one) )\p{L}+ time\b|\btime in\b/iu; // "10 PM London time"
/** "Remind me 3 hours before": counted from a time that is named. "A few hours" cannot be counted. */
const APART = new RegExp(`(${SPAN})(?![\\p{L}\\p{N}])`, "giu"), BEFORE_IT = new RegExp(`(?:${SPAN})(?![\\p{L}\\p{N}])[^.!?\\n]{0,20}\\b(?:before|after|earlier|prior|ahead|later|early)\\b`, "iu"), SOME_TIME = /\b(?:few|couple(?: of)?|some|several) (?:minutes?|mins?|hours?|hrs?)\b/i;
const TELLS_WHEN = /\b(?:(?:remind|wake|text|message|msg|ping|nudge|buzz|notify|alert|call|tell|bug) (?:me|us)|reminders?|alarms?|timers?|(?:make|move|change|push|switch|shift|set) (?:it|that|this|them))\b/gi;
/** Between the order and a clock time: that time is another thing's, "remind me that the bus leaves at 9", "about the dentist at 3", "for my 9 am flight". */
const ANOTHERS = /[.!?]\s|\n|['’]s\b|\b(?:is|are|was|were|be|starts?|begins?|leaves?|departs?|boards?|lands?|arrives?|opens?|closes?|ends?|finish(?:es)?|due|have|has|got|about|for (?:my|the|an?|our|his|her|their)|that|because|cause|since|when|if|from|until|till?|between|before|after|early|earlier|later|beforehand|ahead)\b|\b(?:my|the|an?|our|his|her|their|this|that)\W*$/i;
const PART_OF_DAY = /,|\b(?:morning|afternoon|evening|night|tonight)\b/i;
const WHEN = "today tonight tomorrow on this next in the at by around morning afternoon evening night", SMALL_TALK = "hey hi ok okay oh yes yeah no wait actually sorry please pls and also then so maybe instead lets say can could would you u i need want to a an just is fine works good thanks thx sharp";
const onlyWords = (text: string, words: ReadonlySet<string>): boolean => (text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => words.has(w) || w.endsWith("day"));
const WHENS = new Set(WHEN.split(" ")), FILLERS = new Set(`${WHEN} ${SMALL_TALK}`.split(" "));
/** The clock times an order gives for itself: "remind me at 9", "tomorrow at 8 wake me", "actually 6 pm". */
const itsOwn = (said: string): number[] => [...said.matchAll(CLOCK)].flatMap((m) => {
  const before = said.slice(0, m.index), after = said.slice(m.index + m[0].length), order = [...before.matchAll(TELLS_WHEN)].at(-1);
  if (!order) return onlyWords(before, FILLERS) && onlyWords(after.slice(0, [...after.matchAll(TELLS_WHEN)][0]?.index), FILLERS) ? clocksIn(m[0]).flat() : [];
  const between = before.slice(order.index + order[0].length), stop = between.search(PART_OF_DAY); // "in the morning about the dentist at 3"
  return !ANOTHERS.test(between) && (stop < 0 || onlyWords(between.slice(stop), WHENS)) ? clocksIn(m[0]).flat() : [];
});
/**
 * The moment a model wrote. Small models write the person's own clock with another zone's sign, "21:00Z" for nine in the evening
 * in New York, and the reminder came at four in the afternoon (E-2035). It is read as theirs only where the clock as written is
 * the very time they ordered, or is counted from one ("my flight is at 9, remind me 3 hours before"). A time that is another
 * thing's says nothing: "dentist at 3, remind me in the morning" at nine in Chicago is written 15:00Z, and right.
 */
export function momentOf(iso: string, said: string, zone: string | undefined): number {
  const at = Date.parse(iso), wall = /T(\d\d):(\d\d)/.exec(iso);
  if (!zone || !wall || ANOTHER_PLACE.test(said) || SOME_TIME.test(said)) return at;
  const day = (x: number) => ((x % 1_440) + 1_440) % 1_440, named = clocksIn(said).flat(), spans = [...said.matchAll(APART)].map((m) => minutesIn(m[1]!)), around = named.flatMap((x) => spans.flatMap((s) => [day(x - s), day(x + s)]));
  const local = day(Math.floor(at / 60_000) + zoneOffsetMin(zone, at)), written = Number(wall[1]) * 60 + Number(wall[2]);
  if (named.includes(local) || around.includes(local) || !(BEFORE_IT.test(said) ? around : itsOwn(said)).includes(written)) return at;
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
