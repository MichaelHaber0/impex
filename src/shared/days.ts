// Days as people name them, on the person's own clock (ADR-0387). `pastSpan`: "yesterday", "last week", "in November" in a
// question about what was said or done. `daysNamed`: the days a message is about, "tomorrow at 9", "fridays", "Dec 24 to 26",
// read from the day it was written on, so that "what do I have on Friday" finds all that was said for that day.
import { wallToInstant, zoneOffsetMin } from "./local-time.ts";
import { stem } from "./words.ts";

export interface Span { from: number; to: number }

const DAY = 86_400_000, HOUR = 3_600_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** Feasts with a date of their own: the month from 0 and the day. */
const FEASTS: Readonly<Record<string, readonly [month: number, day: number, name: string]>> = { "(?:christmas|xmas) eve": [11, 24, "christmas"], "(?:christmas|xmas)(?: day)?": [11, 25, "christmas"], "new year'?s eve|nye": [11, 31, "eve"], "new year'?s(?: day)?": [0, 1, "year"],
  "halloween": [9, 31, "halloween"], "valentine'?s?(?: day)?": [1, 14, "valentine"], "(?:4th|fourth) of july|independence day": [6, 4, "july"], "st\\.? patrick'?s?(?: day)?": [2, 17, "patrick"] };
/** Where a text names one of them; not in a wish. */
export const HOLIDAYS = new RegExp(`(?<!\\b(?:happy|merry) )\\b(?:${Object.keys(FEASTS).join("|")})\\b`, "gi");
/** The names of days and months, by which a message about a day is looked up. */
export const CALENDAR: ReadonlySet<string> = new Set([...WEEKDAYS, ...MONTHS].map(stem));
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, couple: 2, two: 2, few: 3, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const MONTH = `(${MONTHS.map((m) => (m === "may" ? "may" : `${m.slice(0, 3)}(?:${m.slice(3)})?`)).join("|")}|sept)`;
const monthOf = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.slice(0, 3)));

/** The words for a time in the past, so that a search can leave them out. */
export const TIME_WORDS = new RegExp(`\\b(?:(?:the )?day before yesterday|yesterday|today|(?:this|last|yesterday|earlier this) (?:morning|afternoon|evening|night|week|weekend|month|year|${WEEKDAYS.join("|")}|${MONTH.slice(1, -1)})|tonight|(?:on|over|at) the weekend|(?:the )?other (?:day|night|week)|(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|\\d+|a few|a couple(?: of)?|couple(?: of)?) (?:minutes?|mins?|hours?|days?|nights?|weeks?|months?|years?) ago|(?:on |last )?(?:${WEEKDAYS.join("|")})|(?:in |on |back in )?${MONTH}(?: \\d{1,2}(?:st|nd|rd|th)?)?|on the \\d{1,2}(?:st|nd|rd|th)|recently|lately|earlier|ago)\\b`, "gi");

/**
 * The stretch of time a question about the past names, or undefined. Never reaches past `now`. `dates`: a bare "Monday" or
 * "in March" lies behind; false for "do I work Monday", which says nothing of the past.
 */
export function pastSpan(text: string, now: number, zone: string, dates = true): Span | undefined {
  const t = text.toLowerCase();
  const local = now + zoneOffsetMin(zone, now) * 60_000, midnight = Math.floor(local / DAY) * DAY;
  const weekday = new Date(midnight).getUTCDay(), year = new Date(midnight).getUTCFullYear(), month = new Date(midnight).getUTCMonth();
  const span = (from: number, to: number): Span => ({ from: wallToInstant(from, zone), to: Math.min(wallToInstant(to, zone), now) });
  const days = (first: number, last: number) => span(midnight - first * DAY, midnight - (last - 1) * DAY);
  const inMonth = (m: number, y = year - (m > month ? 1 : 0)) => span(Date.UTC(y, m, 1), Date.UTC(y, m + 1, 1));

  if (/\bday before yesterday\b/.test(t)) return days(2, 2);
  if (/\b(?:last night|yesterday (?:evening|night))\b/.test(t)) return span(midnight - 7 * HOUR, midnight + 4 * HOUR);
  if (/\byesterday\b/.test(t)) return days(1, 1);
  if (/\bthis morning\b/.test(t)) return span(midnight, midnight + 12 * HOUR);
  if (/\b(?:today|tonight|this (?:afternoon|evening)|earlier)\b/.test(t) && !/\bearlier this (?:week|month|year)\b/.test(t)) return span(midnight, midnight + DAY);
  const ago = /\b(an?|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,3}|(?:a )?few|(?:a )?couple(?: of)?) (minute|min|hour|day|night|week|month|year)s? ago\b/.exec(t);
  if (ago) {
    const word = ago[1]!.replace(/^a (?=few|couple)/, "").replace(/ of$/, ""), n = COUNT[word] ?? Number(word), unit = ago[2]!;
    if (unit === "min" || unit === "minute" || unit === "hour") { const ms = n * (unit === "hour" ? HOUR : 60_000); return { from: now - ms * 1.5 - 15 * 60_000, to: Math.min(now, now - ms * 0.5) }; }
    if (unit === "month") return days(n * 30 + 16, n * 30 - 15);
    if (unit === "year") return days(n * 365 + 60, n * 365 - 60);
    const d = n * (unit === "week" ? 7 : 1), loose = unit === "week" ? 3 : word === "few" ? 2 : 1;
    return days(d + loose, Math.max(0, d - loose));
  }
  if (/\b(?:last|(?:on|over|at) the|this) weekend\b/.test(t)) { const back = weekday === 0 ? 1 : (weekday + 1) % 7; return days(/\blast\b/.test(t) && back < 2 ? back + 7 : back, (/\blast\b/.test(t) && back < 2 ? back + 7 : back) - 1); }
  const sinceMonday = (weekday + 6) % 7;
  if (/\blast week\b/.test(t)) return days(sinceMonday + 7, sinceMonday + 1);
  if (/\bthis week\b/.test(t)) return days(sinceMonday, 0);
  if (/\blast month\b/.test(t)) return inMonth((month + 11) % 12);
  if (/\bthis month\b/.test(t)) return inMonth(month);
  if (/\blast year\b/.test(t)) return span(Date.UTC(year - 1, 0, 1), Date.UTC(year, 0, 1));
  if (/\bthis year\b/.test(t)) return span(Date.UTC(year, 0, 1), midnight + DAY);
  if (/\bother (?:day|night)\b|\b(?:recently|lately)\b/.test(t)) return days(14, 1);
  if (/\bother week\b/.test(t)) return days(28, 5);
  if (!dates) return undefined;
  const day = new RegExp(`\\b(${WEEKDAYS.join("|")})\\b`).exec(t);
  if (day) { const back = (weekday - WEEKDAYS.indexOf(day[1]!) + 7) % 7 || 7; return days(back, back); }
  const dated = new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`).exec(t);
  if (dated) {
    const m = monthOf((dated[1] ?? dated[4])!), d = Number(dated[2] ?? dated[3]);
    if (d >= 1 && d <= 31) { const at = Date.UTC(year, m, d) > midnight ? Date.UTC(year - 1, m, d) : Date.UTC(year, m, d); return span(at, at + DAY); }
  }
  const nth = /\bon the (\d{1,2})(?:st|nd|rd|th)\b/.exec(t);
  if (nth && Number(nth[1]) >= 1 && Number(nth[1]) <= 31) { const d = Number(nth[1]), at = Date.UTC(year, month - (d > new Date(midnight).getUTCDate() ? 1 : 0), d); return span(at, at + DAY); }
  const named = new RegExp(`\\b(?:in|last|back in|during) ${MONTH}\\b`).exec(t);
  return named ? inMonth(monthOf(named[1]!)) : undefined;
}

/** Days on the person's calendar, counted from 1970, both ends included; and weekdays (0 is Sunday) that come again every week. */
export interface Days { spans: readonly { from: number; to: number }[]; weekly: readonly number[] }

const LONG = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 } as const;
const DAY_NAME = "(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(day)?";
/** What is told of a day that is over: "the dentist on Wednesday was awful". */
const OVER = /\b(?:was|were|did|didn'?t|had|went|came|been|saw|last|ago|yesterday)\b/i, MOVED = /\b(?:moved|changed|rescheduled|postponed|pushed|switched)\b/i;

const RANGE = `\\b${DAY_NAME} ?(?:to|thru|through|until|till|-|–) ?${DAY_NAME}\\b`;
/** Every weekday from one to another: "wed thru sat". */
const between = (from: string, to: string): number[] => { const [a, b] = [from, to].map((d) => LONG[d.slice(0, 3) as keyof typeof LONG]) as [number, number]; return Array.from({ length: (b - a + 7) % 7 + 1 }, (_, i) => (a + i) % 7); };
/** The names of the weekdays a text means without writing them, as `stem` spells them. */
export const daysBetween = (text: string): string[] => [...text.slice(0, 2_000).toLowerCase().matchAll(new RegExp(RANGE, "g"))].flatMap((m) => between(m[1]!, m[3]!)).map((d) => stem(WEEKDAYS[d]!));
/** What somebody does on some weekdays, they do every week: "i bartend wed thru sat", "we park there friday and saturday". */
const HABIT = /\b(?:(?:work|bartend|coach|park|deliver|train|volunteer|swim|play|sell)s?|teach(?:es)?|practi[cs]es?|open|closed|serves?|rehearses?|shifts?|classes|hours)\b/;

/** The days a text is about, read on the day `at`: a bare "Friday" is the next one, "the 24th" and "Jan 5" the next there is. */
export function daysNamed(text: string, at: number, zone: string): Days {
  const today = Math.floor((at + zoneOffsetMin(zone, at) * 60_000) / DAY), now = new Date(today * DAY), weekday = now.getUTCDay(), year = now.getUTCFullYear(), month = now.getUTCMonth();
  const spans: { from: number; to: number }[] = [], weekly: number[] = [];
  const add = (from: number, to = from) => { spans.push({ from, to }); };
  const day = (m: number, d: number, y = year) => Date.UTC(y, m, d) / DAY;
  /** The next such date from about now on. */
  const next = (m: number, d: number) => (day(m, d) < today - 7 ? day(m, d, year + 1) : day(m, d));
  const sunday = today + (7 - weekday) % 7;
  for (let t of text.slice(0, 2_000).toLowerCase().replace(/[’`]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    const over = OVER.test(t) && !MOVED.test(t), every = weekly.length;
    // "The 24th and 25th", "Jan 3, 4 and 6": each of them is a day.
    for (let i = 0; i < 4; i++) t = t.replace(/\b(the \d{1,2}(?:st|nd|rd|th),? (?:(?:and|or|&) )?)(?=\d{1,2}(?:st|nd|rd|th)\b)/g, "$1the ").replace(new RegExp(`\\b(${MONTH} \\d{1,2}(?:st|nd|rd|th)?)(,? (?:(?:and|or|&) )?)(?=\\d{1,2}(?:st|nd|rd|th)?\\b(?! ?(?:[:/%$]|am\\b|pm\\b|\\d|people\\b|guests?\\b)))`, "g"), "$1$3$2 ");
    const each = (re: RegExp, what: (m: RegExpMatchArray) => void) => { t = t.replace(re, (...m) => { what(m as unknown as RegExpMatchArray); return " "; }); };
    const feast = (name: string) => { const [mm, d] = Object.entries(FEASTS).find(([how]) => new RegExp(`^(?:${how})$`, "i").test(name))![1]; return next(mm, d); };
    if (!over) each(new RegExp(`\\b(?:between|from) (${HOLIDAYS.source}) (?:and|to|through|thru|until|till) (${HOLIDAYS.source})`, "gi"), (m) => add(feast(m[1]!), Math.max(feast(m[1]!), feast(m[2]!))));
    if (!over) each(HOLIDAYS, (m) => add(feast(m[0])));
    each(/\bday after tomorrow\b/g, () => add(today + 2));
    each(/\b(?:tomorrow|tmrw|tmr|2morrow)\b/g, () => add(today + 1));
    if (!over) each(/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/g, () => add(today));
    each(/\b(this|the|next|coming) weekend\b/g, (m) => { add(Math.max(today, sunday - 1), sunday); if (m[1] === "next") add(sunday + 6, sunday + 7); });
    each(/\b(this|next) week\b/g, (m) => (m[1] === "next" ? add(sunday + 1, sunday + 7) : add(today, sunday)));
    each(/\b(this|next) month\b/g, (m) => { const n = month + Number(m[1] === "next"); add(Math.max(today, day(n, 1)), day(n + 1, 1) - 1); });
    each(/\b(?:(?:every|each) (sun|mon|tue|wed|thu|fri|sat)[a-z]*|(sun|mon|tues|wednes|thurs|fri|satur)days|(sun|mon|tue|wed|thu|fri|sat)[a-z]* (?:mornings|afternoons|evenings|nights))\b/g, (m) => { weekly.push(LONG[(m[1] ?? m[2] ?? m[3]!).slice(0, 3) as keyof typeof LONG]); });
    if (over) continue;
    // "Dec 24 to 26", "Jan 5", "the 3rd of March", "on 1/12", "the 24th", "in January"
    each(new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?: ?(?:to|-|–|through|thru|until|till) ?(?:${MONTH}\\.? )?(\\d{1,2})(?:st|nd|rd|th)?\\b)?(?!\\d)`, "g"), (m) => {
      const from = next(monthOf(m[1]!), Number(m[2])), to = m[4] ? next(m[3] ? monthOf(m[3]) : monthOf(m[1]!), Number(m[4])) : from;
      add(from, Math.max(from, to));
    });
    each(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`, "g"), (m) => add(next(monthOf(m[2]!), Number(m[1]))));
    each(/\b(?:on|by|until|till|from|for|due|is) (1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])\b/g, (m) => add(next(Number(m[1]) - 1, Number(m[2]))));
    each(/\bthe (\d{1,2})(?:st|nd|rd|th)(?: ?(?:to|-|–|through|until|till) ?(?:the )?(\d{1,2})(?:st|nd|rd|th)?)?\b/g, (m) => { const d = Number(m[1]), n = d < now.getUTCDate() ? month + 1 : month, to = Number(m[2] ?? d); add(day(n, d), day(to < d ? n + 1 : n, to)); });
    each(new RegExp(`\\b(?:(?:in|this|next|early|mid|late|by|until|during) ${MONTH}|(?!may\\b|march\\b)${MONTH})\\b`, "g"), (m) => { const n = monthOf(m[1] ?? m[2]!), y = n < month ? year + 1 : year; add(Math.max(today, day(n, 1, y)), day(n + 1, 1, y) - 1); weekly.length = every; }); // "fridays off in January" are no others
    const weeks = HABIT.test(t) && (t.match(new RegExp(`\\b${DAY_NAME}\\b`, "g"))?.length ?? 0) > 1 && !/\b(?:this|next|coming)\b/.test(t);
    each(new RegExp(RANGE, "g"), (m) => { const all = between(m[1]!, m[3]!), first = today + (all[0]! - weekday + 7) % 7; if (weeks) weekly.push(...all); else add(first, first + all.length - 1); });
    each(new RegExp(`\\b(next )?${DAY_NAME}\\b`, "g"), (m) => {
      if (weeks) { weekly.push(LONG[m[2]!.slice(0, 3) as keyof typeof LONG]); return; }
      if (!m[3] && /^(?:sat|sun)$/.test(m[2]!)) return; // words of their own
      const first = today + (LONG[m[2]!.slice(0, 3) as keyof typeof LONG] - weekday + 7) % 7;
      add(first);
      if (m[1] || first === today) add(first + 7);
    });
    if (!spans.length && !weekly.length && /\bmy (?:day|morning|afternoon|evening)\b/.test(t)) add(today);
  }
  return { spans, weekly };
}
/** The names those days go by in a text, as `stem` spells them. */
export const namesOf = (d: Days): string[] => [...new Set([...d.spans.flatMap(({ from, to }) => Array.from({ length: Math.min(7, to - from + 1) }, (_, i) => new Date((from + i) * DAY)).flatMap((x) => [WEEKDAYS[x.getUTCDay()]!, MONTHS[x.getUTCMonth()]!, ...Object.values(FEASTS).filter(([m, d]) => m === x.getUTCMonth() && d === x.getUTCDate()).map(([, , name]) => name)])), ...d.weekly.map((w) => WEEKDAYS[w]!)])].map(stem);
/** Whether two of them have a day in common. */
export const sameDay = (a: Days, b: Days): boolean => a.spans.some((x) => b.spans.some((y) => x.from <= y.to && y.from <= x.to) || x.to - x.from < 7 && b.weekly.some((w) => (w - (x.from + 4) % 7 + 7) % 7 <= x.to - x.from)) || a.weekly.some((w) => b.weekly.includes(w));
