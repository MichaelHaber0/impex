// Free time and clashes, worked out by code (ADR-0422): a model that did this sum from a list of events guessed how long they last.
import { addDays, clockWords, dayAt, momentOn, weekdayOf } from "./due.ts";

export interface Busy { start: number; end: number }
export interface Window { day: string; start: number; end: number }
export interface Search { from: number; days: number; zone: string; /** Minutes of the day between which he can be free. */ between: readonly [number, number]; minutes: number; gap?: number; weekdaysOnly?: boolean }

const MINUTE = 60_000;
/** The parts of each day that no event touches, long enough for what is wanted. */
export function freeWindows(busy: readonly Busy[], s: Search): Window[] {
  const gap = (s.gap ?? 0) * MINUTE, taken = busy.filter((b) => b.end > b.start).map((b) => ({ start: b.start - gap, end: b.end + gap })).sort((a, b) => a.start - b.start), out: Window[] = [];
  const first = dayAt(s.from, s.zone);
  for (let d = 0; d < s.days; d++) {
    const day = addDays(first, d);
    if (s.weekdaysOnly && [0, 6].includes(weekdayOf(day))) continue;
    // From now on, at the next quarter of an hour: nobody meets at 2:07.
    let at = Math.max(momentOn(day, s.between[0], s.zone), Math.ceil(s.from / (15 * MINUTE)) * 15 * MINUTE);
    const end = momentOn(day, s.between[1], s.zone);
    const add = (to: number) => { if (to - at >= s.minutes * MINUTE) out.push({ day, start: at, end: to }); };
    for (const b of taken) {
      if (b.end <= at) continue;
      if (b.start >= end) break;
      add(b.start);
      at = b.end;
    }
    add(end);
  }
  return out;
}

export const overlaps = (a: Busy, b: Busy): boolean => a.start < b.end && b.start < a.end;
/** Pairs that stand at the same time. */
export function clashes<T extends Busy>(events: readonly T[]): [T, T][] {
  const sorted = [...events].sort((a, b) => a.start - b.start), out: [T, T][] = [];
  sorted.forEach((a, i) => { for (const b of sorted.slice(i + 1)) { if (b.start >= a.end || out.length >= 20) break; if (overlaps(a, b)) out.push([a, b]); } });
  return out;
}
/** The free starts nearest to a wanted one. */
export function nearestStarts(windows: readonly Window[], wanted: number, minutes: number, max = 3): number[] {
  return windows.map((w) => Math.min(Math.max(wanted, w.start), w.end - minutes * MINUTE)).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted)).slice(0, max).sort((a, b) => a - b);
}

/** "09:00-17:00" or "9am-5pm" in minutes; undefined when it is neither. */
export function parseBetween(said: string): [number, number] | undefined {
  const m = /^\s*(\d{1,2})(?::(\d\d))? ?([ap]m)?\s*(?:-|–|to|and)\s*(\d{1,2})(?::(\d\d))? ?([ap]m)?\s*$/i.exec(said);
  if (!m) return undefined;
  const at = (h: string, min = "0", half?: string) => ((half ? Number(h) % 12 + (/p/i.test(half) ? 12 : 0) : Number(h)) * 60) + Number(min);
  const a = at(m[1]!, m[2], m[3]), b = at(m[4]!, m[5], m[6]);
  return a < b && b <= 1_440 ? [a, b] : undefined;
}

const inWords = (t: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(t));
/** "Thu, Dec 24: 10:30 AM to 12:00 PM, 3:00 PM to 5:00 PM", a line a day. */
export function sayWindows(windows: readonly Window[], zone: string, between: readonly [number, number], maxDays = 14): string {
  const byDay = Map.groupBy(windows, (w) => w.day);
  return [...byDay].slice(0, maxDays).map(([day, all]) => {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${day}T00:00:00Z`));
    const whole = all.length === 1 && all[0]!.start === momentOn(day, between[0], zone) && all[0]!.end === momentOn(day, between[1], zone);
    return `${name}: ${whole ? `free all day (${clockWords(between[0])} to ${clockWords(between[1])})` : all.map((w) => `${inWords(w.start, zone)} to ${inWords(w.end, zone)}`).join(", ")}`;
  }).join("\n");
}
