// Michael's local time for scheduling: models get absolute UTC times wrong (a reminder "in 25 seconds" was set
// a day late, 2026-11-25), so times are shown and read in his zone, with the offset spelled out.
import { zoneToShow } from "./zones.ts";

const UTC_LIKE = /^(UTC|GMT|Etc\/(UTC|GMT|Universal|Zulu|GMT[+-]0)|Universal|Zulu)$/i;

/** IMPEX_TIMEZONE when set ("EST" is the zone with its summer time), else the machine's zone; a UTC machine (the server) means Michael's America/New_York. */
export function localZone(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.IMPEX_TIMEZONE?.trim();
  if (set) try { return zoneToShow(set); } catch { /* no zone: the machine's own */ }
  const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return !machine || UTC_LIKE.test(machine) ? "America/New_York" : machine;
}

/** What to say when IMPEX_TIMEZONE names no zone: reminders then ran on another clock, and nothing said so (GitHub 329). */
export function unknownZone(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const set = env.IMPEX_TIMEZONE?.trim();
  if (!set) return undefined;
  try { zoneToShow(set); return undefined; } catch { return `IMPEX_TIMEZONE is set to "${set.slice(0, 60)}", which is no time zone I know. Reminders use ${localZone(env)} instead`; }
}

/**
 * Puts the whole program on the owner's clock (E-1737): "today", "until tomorrow" and eight o'clock in the code mean his,
 * and on the UTC server they were UTC's. Programs it starts get the same clock.
 */
export function keepOwnersTime(): void {
  const zone = localZone();
  if (zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) process.env.TZ = zone;
}

/** Making one costs 0.3 ms, using it a few microseconds; a calendar feed asks thousands of times. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(zone: string): Intl.DateTimeFormat {
  let f = clocks.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (clocks.size >= 100) clocks.clear();
    clocks.set(zone, f);
  }
  return f;
}

/** The zone's offset from UTC at instant `t`, in minutes (New York in winter: -300). */
export function zoneOffsetMin(zone: string, t: number): number {
  const parts = clockOf(zone).formatToParts(new Date(t));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60_000);
}

/** "2026-11-24T20:24:14-05:00": the local time as ISO 8601 with its offset, ready to copy into `at`. */
export function localIso(t: number, zone: string): string {
  const off = zoneOffsetMin(zone, t);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  const hhmm = `${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${new Date(t + off * 60_000).toISOString().slice(0, 19)}${sign}${hhmm}`;
}

/** "Tue, Nov 24, 8:22 PM EST". */
export function localWhen(t: number, zone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(t));
}

/** "in 25 s", "in 1 min 0 s", "in 3 h 5 min", "in 2 d 4 h". */
export function relative(ms: number): string {
  if (ms <= 0) return "now";
  const s = Math.round(ms / 1000);
  if (s < 60) return `in ${s} s`;
  if (s < 3600) return `in ${Math.floor(s / 60)} min ${s % 60} s`;
  if (s < 86_400) return `in ${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `in ${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`;
}

/** An ISO time; without Z or an offset it is read as local time in `zone` (not the server's UTC). NaN if invalid. */
export function parseLocal(at: string, zone: string): number {
  const text = at.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return Date.parse(text);
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(text);
  if (!m) return Date.parse(text);
  return wallToInstant(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)), zone);
}

/** A wall-clock time in `zone` (given as if it were UTC) as a real moment. */
export function wallToInstant(wall: number, zone: string): number {
  // Two passes, so a time next to a daylight-saving change gets the offset that holds at that moment.
  // In the repeated autumn hour this is the first of the two moments.
  const first = wall - zoneOffsetMin(zone, wall) * 60_000;
  const at = wall - zoneOffsetMin(zone, first) * 60_000;
  if (at + zoneOffsetMin(zone, at) * 60_000 === wall) return at;
  // A time the spring change skips (2:30 when clocks jump from 2:00 to 3:00): read with the offset from before
  // the change, so it lands as far past the jump as it was past 2:00 (3:30), never an hour early.
  return wall - zoneOffsetMin(zone, wall - 86_400_000) * 60_000;
}
