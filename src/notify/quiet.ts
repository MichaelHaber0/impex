// Quiet hours (ADR-0223): the stretch of the night when IMPEX holds back what can wait (a goal's progress text, a
// scheduled job's result, a background message) and sends one short summary when it ends. A reminder Michael set for a
// time, an alert marked urgent, an approval question and every reply to something he just wrote are never held: he asked
// for those at that moment. Off until Michael sets it ("quiet hours 10pm to 7am"); it is his words, kept in a file.
import { z } from "zod";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { zoneOffsetMin } from "../scheduler/time.ts";

export interface QuietWindow { start: number; end: number } // minutes after local midnight; start > end wraps past midnight

const MIN_DAY = 1440;

function clock(h: string, m: string | undefined, ap: string | undefined): number | undefined {
  let hour = Number(h);
  const minute = m ? Number(m) : 0;
  if (minute > 59) return undefined;
  if (ap) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (ap.toLowerCase().startsWith("p") ? 12 : 0);
  } else if (hour > 24) return undefined;
  return (hour % 24) * 60 + minute;
}

/** "22:00-07:00", "10pm to 7am", "10 pm - 7:30 am" -> a window; "off", "none", "no quiet hours" -> "off"; else undefined. */
export function parseQuietHours(text: string): QuietWindow | "off" | undefined {
  const t = text.trim().toLowerCase();
  if (/^(?:off|none|no|never|clear|remove|cancel|no quiet hours|turn (?:it )?off)\b/.test(t)) return "off";
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|—|to|until|till|and)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/.exec(t);
  if (!m) return undefined;
  // "10 to 7am": the first time takes the second's am/pm only when it makes the window cross the night.
  const start = clock(m[1]!, m[2], m[3]);
  const end = clock(m[4]!, m[5], m[6]);
  if (start === undefined || end === undefined || start === end) return undefined;
  // "10 to 7am": no am/pm on the first time and a window of more than 14 hours means the evening one.
  const len = (end - start + MIN_DAY) % MIN_DAY;
  if (!m[3] && len > 14 * 60) return { start: (start + 720) % MIN_DAY, end };
  return { start, end };
}

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const describeQuiet = (w: QuietWindow | undefined) => (w ? `${hhmm(w.start)} to ${hhmm(w.end)}` : "off");

export interface Quiet {
  get(): QuietWindow | undefined;
  /** undefined turns it off (and stays off even when an environment default exists). */
  set(window: QuietWindow | undefined): void;
  isQuiet(t?: number): boolean;
  /** When the current quiet stretch ends (undefined outside it). */
  endsAt(t?: number): number | undefined;
  describe(): string;
}

const stateSchema = z.object({ set: z.boolean(), window: z.object({ start: z.number().int().min(0).max(MIN_DAY - 1), end: z.number().int().min(0).max(MIN_DAY - 1) }).nullable() });

export function createQuiet(opts: { file: string; zone: string; initial?: string; now?: () => number }): Quiet {
  const now = opts.now ?? Date.now;
  const store = jsonFile<{ set: boolean; window: QuietWindow | null }>(opts.file, {
    parse: (data) => stateSchema.parse(objectOf(data)),
    empty: () => ({ set: false, window: null }),
    holds: "quiet hours",
  });
  const initial = opts.initial ? parseQuietHours(opts.initial) : undefined;
  const get = (): QuietWindow | undefined => {
    const saved = store.read();
    if (saved.set) return saved.window ?? undefined;
    return initial && initial !== "off" ? initial : undefined;
  };
  const minuteOf = (t: number) => (((Math.floor(t / 60_000) + zoneOffsetMin(opts.zone, t)) % MIN_DAY) + MIN_DAY) % MIN_DAY;
  const inside = (w: QuietWindow, m: number) => (w.start < w.end ? m >= w.start && m < w.end : m >= w.start || m < w.end);
  return {
    get,
    set: (window) => store.write({ set: true, window: window ?? null }),
    isQuiet(t = now()) { const w = get(); return !!w && inside(w, minuteOf(t)); },
    endsAt(t = now()) {
      const w = get();
      if (!w || !inside(w, minuteOf(t))) return undefined;
      const left = ((w.end - minuteOf(t)) % MIN_DAY + MIN_DAY) % MIN_DAY;
      return Math.floor(t / 60_000) * 60_000 + (left || MIN_DAY) * 60_000;
    },
    describe: () => describeQuiet(get()),
  };
}
