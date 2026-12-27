// To-dos with a date (ADR-0421): what "by Friday" means on somebody's calendar, and when IMPEX speaks up about it. Pure code for
// both lines; the lists and the sending are theirs. A to-do is spoken of the morning before, on its day, and once when it is late.
import { localIso, parseLocal, wallToInstant, zoneOffsetMin } from "./local-time.ts";

/** "2027-03-01", and the clock time in minutes when one was said. */
export interface Due { day: string; time?: number }
/** What a dated to-do needs for its notices. `told`: moments up to then are dealt with. `again`: he put it off until then. `lead`: days ahead, instead of one. */
export interface Dated { due: Due; since: number; told?: number; again?: number; lead?: number }

const DAY_MS = 86_400_000, MINUTE = 60_000;
/** Nine in the morning; six in the evening for what is put down later on its own day. */
const MORNING = 9 * 60, EVENING = 18 * 60, LATEST = 23 * 60 + 59;

export const dayAt = (t: number, zone: string): string => localIso(t, zone).slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** That many minutes after midnight on somebody's own clock, as a moment. */
export const momentOn = (day: string, minutes: number, zone: string): number => wallToInstant(Date.parse(`${day}T00:00:00Z`) + minutes * MINUTE, zone);
/** Minutes since midnight on somebody's own clock. */
export const minuteOf = (t: number, zone: string): number => (((Math.floor(t / MINUTE) + zoneOffsetMin(zone, t)) % 1_440) + 1_440) % 1_440;
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const WEEKDAY = "(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
const real = (y: number, m: number, d: number): string | undefined => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1970 && y < 2200 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined;
};

/** The clock time at the end of a date in words, and the words without it. Undefined: a time that does not exist ("25:00"). */
function timeOf(said: string): { rest: string; time?: number } | undefined {
  const named = /[ ,]*\b(?:at |by |@ ?)?(noon|midday|midnight|end of (?:the )?day|eod|cob)$/.exec(said);
  if (named) return { rest: said.slice(0, named.index), ...(/^(?:noon|midday)$/.test(named[1]!) ? { time: 720 } : named[1] === "midnight" ? { time: LATEST } : {}) };
  const m = /(?:^|[ ,t]+)(?:at |by |@ ?)?(\d{1,2})(?::(\d\d)(?::\d\d)?)? ?([ap])\.?m\.?$/.exec(said) ?? /(?:^|[ ,t]+)(?:at |by |@ ?)?(\d{1,2}):(\d\d)(?::\d\d(?:\.\d+)?)?()$/.exec(said) ?? /[ ,]+(?:at|by|@) ?(\d{1,2})()()$/.exec(said);
  if (!m) return { rest: said };
  const hour = Number(m[1]), minute = Number(m[2] || 0), part = m[3] || hour < 1 || hour > 12 ? undefined : /\b(?:morning|afternoon|evening|(?:to)?night)\b/.exec(said)?.[0];
  // "Tomorrow evening at 8" is 8 PM and "tomorrow morning at 7" 7 AM. "Tonight at 2" is already another day, so which one is asked.
  const small = part?.endsWith("night") ? hour === 12 || hour < 5 : hour === 12 && part !== undefined && part !== "afternoon";
  if (small) return hour === 12 && minute === 0 && part !== "morning" ? { rest: said.slice(0, m.index), time: LATEST } : undefined;
  const half = m[3] || (part ? (part === "morning" ? "a" : "p") : "");
  if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return undefined;
  // "Friday at 5" is said of the afternoon.
  const at = half ? (hour % 12) + (half === "p" ? 12 : 0) : !m[2] && hour >= 1 && hour <= 7 ? hour + 12 : hour;
  return { rest: said.slice(0, m.index), time: at * 60 + minute };
}

/** "2027-03-01", "March 1", "tomorrow", "Friday 5pm", "in 3 days", "next week": the day meant, seen from now. Undefined when the words name none. */
export function parseDue(said: string, now: number, zone: string): Due | undefined {
  const today = dayAt(now, zone);
  let text = said.trim().toLowerCase().replace(/\s+/g, " ").replace(/ ?\bo['’]?clock\b/, "").replace(/^(?:(?:due|by|on|until|till|before|this coming|coming)\b:? ?)+/, "").replace(/[.!]+$/, "");
  // A moment with its offset is one moment, whoever reads it.
  if (/^\d{4}-\d\d-\d\d[t ]\d\d:\d\d.*(?:z|[+-]\d\d:?\d\d)$/.test(text)) {
    const at = Date.parse(text.toUpperCase());
    return Number.isNaN(at) ? undefined : { day: dayAt(at, zone), time: minuteOf(at, zone) };
  }
  // "Noon tomorrow", "5pm on Friday": the hour goes to the end.
  text = text.replace(/^(?:at )?(noon|midday|midnight|\d{1,2}(?::\d\d)? ?[ap]\.?m\.?),? (?:on )?(\S.*)$/, "$2 $1").replace(/^at (\d{1,2}(?::\d\d)?),? (?:on )?((?![ap]\.?m\b)[a-z].*)$/, "$2 at $1");
  // "Tomorrow at 8 in the evening", also where the line above turned it round.
  text = text.replace(/^(?:in the (morning|afternoon|evening)|at (night)) (at \d{1,2}(?::\d\d)?)$/, "this $1$2 $3").replace(/ (at \d{1,2}(?::\d\d)?) (?:in the (morning|afternoon|evening)|at (night))$/, " $2$3 $1").replace(/^this night\b/, "tonight");
  const clock = timeOf(text);
  if (!clock) return undefined;
  text = clock.rest.replace(/^(?:on|the) /, "").replace(/[ ,]+$/, "");
  const on = (day: string | undefined): Due | undefined => day === undefined ? undefined : { day, ...(clock.time === undefined ? {} : { time: clock.time }) };
  if (!text) return clock.time === undefined ? (/end|eod|cob/.test(said.toLowerCase()) ? { day: today } : undefined) : on(clock.time <= minuteOf(now, zone) ? addDays(today, 1) : today);
  let m: RegExpExecArray | null;
  if (/^(?:today|now|(?:today|this) (?:morning|afternoon))$/.test(text)) return on(today);
  if (/^(?:tonight|(?:today|this) evening)$/.test(text)) return { day: today, time: clock.time ?? 20 * 60 };
  if (/^(?:tomorrow|tmrw?|tmw)$/.test(text)) return on(addDays(today, 1));
  if ((m = /^tomorrow (morning|afternoon|evening|night)$/.exec(text))) return on(addDays(today, 1));
  if (text === "day after tomorrow") return on(addDays(today, 2));
  if ((m = /^in (an?|one|two|three|four|five|six|\d{1,3}) (day|week|month)s?$/.exec(text)) || (m = /^(an?|one|two|three|four|five|six|\d{1,3}) (day|week|month)s? from (?:now|today)$/.exec(text))) {
    const n = /^\d/.test(m[1]!) ? Number(m[1]) : Math.max(1, ["one", "two", "three", "four", "five", "six"].indexOf(m[1]!) + 1);
    return on(m[2] === "month" ? monthsOn(today, n) : addDays(today, n * (m[2] === "week" ? 7 : 1)));
  }
  if (text === "next week") return on(addDays(today, ((8 - weekdayOf(today)) % 7) || 7)); // its Monday
  if (/^(?:(?:the )?end of (?:the |this )?week|this week)$/.test(text)) return on(addDays(today, (12 - weekdayOf(today)) % 7)); // Friday
  if (/^(?:this |the )?weekend$/.test(text)) return on(addDays(today, (13 - weekdayOf(today)) % 7));
  if (/^(?:the )?end of (?:the |this )?month$|^this month$/.test(text)) return on(addDays(monthsOn(`${today.slice(0, 8)}01`, 1), -1));
  if (text === "next month") return on(monthsOn(`${today.slice(0, 8)}01`, 1));
  if ((m = new RegExp(`^(next |this )?${WEEKDAY}(?: (?:morning|afternoon|evening|night))?$`).exec(text))) {
    const ahead = (WEEK.indexOf(m[2]!.slice(0, 3)) - weekdayOf(today) + 7) % 7;
    // "Friday" said on a Friday is the next one; "next Friday" is the one of next week.
    if (m[1] === "next ") { const monday = ((8 - weekdayOf(today)) % 7) || 7; return on(addDays(today, monday + ((WEEK.indexOf(m[2]!.slice(0, 3)) + 6) % 7))); }
    return on(addDays(today, ahead || (m[1] ? 0 : 7)));
  }
  text = text.replace(new RegExp(`^${WEEKDAY},? (?=\\S)`), "").replace(/^the /, ""); // "Monday, March 1"
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text))) return on(real(Number(m[1]), Number(m[2]), Number(m[3])));
  const soon = (month: number, day: number, year?: string): string | undefined => {
    if (year) return real(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
    const y = Number(today.slice(0, 4));
    return [y, y + 1, y + 2, y + 3, y + 4].map((x) => real(x, month, day)).find((d) => d !== undefined && d >= today); // February 29 waits for its year
  };
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d\d))?$/.exec(text))) return on(soon(Number(m[1]), Number(m[2]), m[3]));
  if ((m = new RegExp(`^${MONTH} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`).exec(text))) return on(soon(MONTHS.indexOf(m[1]!.slice(0, 3)) + 1, Number(m[2]), m[3]));
  if ((m = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? (\\d{4}))?$`).exec(text))) return on(soon(MONTHS.indexOf(m[2]!.slice(0, 3)) + 1, Number(m[1]), m[3]));
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(text))) {
    const first = `${today.slice(0, 8)}01`, d = Number(m[1]);
    for (let k = 0; k < 4; k++) { const month = monthsOn(first, k), day = real(Number(month.slice(0, 4)), Number(month.slice(5, 7)), d); if (day && day >= today) return on(day); }
  }
  return undefined;
}

const PART: [RegExp, number][] = [[/\bmorning\b/i, 9 * 60], [/\bafternoon\b/i, 14 * 60], [/\b(?:evening|tonight|night)\b/i, 20 * 60]];
/** Only an hour, and no day: "3pm", "at 15:30", "noon". */
export const onlyHour = (said: string): boolean => /^(?:at )?(?:\d{1,2}(?::\d\d)? ?(?:[ap]\.?m\.?)?|noon|midday|midnight)$/i.test(said.trim());
/**
 * The moment a new time for something names: "2027-01-08T15:00", "Friday" (at the minutes it had), "tomorrow morning" (nine), "8pm".
 * `day`: its own day, where it still waits: the reminder of Tuesday three o'clock moved "to 4pm" stays on Tuesday.
 */
export function momentSaid(said: string, now: number, zone: string, had: { minutes: number; day?: string }): number | undefined {
  if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?!.* ?[ap]\.?m\b)/i.test(said)) { const at = parseLocal(said, zone); if (Number.isFinite(at)) return at; }
  const part = PART.find(([words]) => words.test(said)), bare = /^(?:the )?(?:morning|afternoon|evening)$/i.test(said);
  const due = parseDue(bare ? "today" : said.replace(/^this (?:morning|afternoon|evening)$/i, "today"), now, zone);
  return due && momentOn(had.day && (bare || onlyHour(said)) ? had.day : due.day, part && !/\d|\b(?:noon|mid(?:day|night))\b/i.test(said) ? part[1] : due.time ?? had.minutes, zone);
}

/** The same day so many months on; the 31st becomes the last day of a shorter month. */
export function monthsOn(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number], last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** All moments a dated to-do is spoken of, in order: before its day, on it, and once after. */
export function momentsOf(x: Dated, zone: string): number[] {
  const { day, time } = x.due, lead = x.lead ?? 1, out: number[] = [];
  if (lead > 0) out.push(momentOn(addDays(day, -lead), MORNING, zone));
  if (time !== undefined) out.push(momentOn(day, time, zone) - 60 * MINUTE);
  else { const nine = momentOn(day, MORNING, zone); out.push(x.since < nine ? nine : momentOn(day, EVENING, zone)); }
  out.push(momentOn(addDays(day, 1), MORNING, zone));
  const from = Math.max(x.since, x.told ?? 0);
  // Put off until a day: what would have come before it does not come.
  return [...out.filter((t) => t > from && (x.again === undefined || t > x.again)), ...(x.again !== undefined && x.again > from ? [x.again] : [])].sort((a, b) => a - b);
}

const words = (day: string, today: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }).format(new Date(`${day}T00:00:00Z`));
export const clockWords = (minutes: number): string => `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${minutes < 720 ? "AM" : "PM"}`;
/** "Mon, Mar 1 at 5:00 PM". */
export const sayDue = (due: Due, now: number, zone: string): string => `${words(due.day, dayAt(now, zone))}${due.time === undefined ? "" : ` at ${clockWords(due.time)}`}`;
/** Its day, or its hour, is over. */
export const isLate = (due: Due, now: number, zone: string): boolean => (due.time === undefined ? due.day < dayAt(now, zone) : momentOn(due.day, due.time, zone) < now);

/** What is said of them: one sentence for one, a line each for more. */
export function dueNotice(items: readonly { text: string; due: Due }[], now: number, zone: string): string {
  const today = dayAt(now, zone);
  const when = (due: Due): string => {
    const days = daysBetween(today, due.day), at = due.time === undefined ? "" : ` at ${clockWords(due.time)}`;
    return isLate(due, now, zone) ? `was due ${days === 0 ? "today" : days === -1 ? "yesterday" : words(due.day, today)}${at}` : `is due ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}${at}${days > 1 ? ` (${words(due.day, today)})` : ""}`;
  };
  if (items.length === 1) return `“${items[0]!.text}” ${when(items[0]!.due)}. Say “done” when it's done, or “snooze 3 days”.`;
  return `From your to-do list:\n${items.map((i) => `- “${i.text}” ${when(i.due)}`).join("\n")}\nTell me which are done, or “snooze 3 days”.`;
}
