// "Yesterday", "last week", "on Friday", "in November" as a stretch of past time on the person's own clock (ADR-0387). Only for
// a question about what was said or done: a day in a request ("remind me on Friday") lies ahead and is none of this.
import { wallToInstant, zoneOffsetMin } from "./local-time.ts";

export interface Span { from: number; to: number }

const DAY = 86_400_000, HOUR = 3_600_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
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
