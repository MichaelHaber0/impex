// Days that come back every year, and people somebody wants to stay in touch with (ADR-0433), for both of IMPEX's lines: what the
// words mean, when IMPEX speaks up and what it says. Pure code; where it is kept and how it is sent is each line's own.
import { addDays, dayAt, daysBetween, momentOn } from "./due.ts";

/** A day of the year; `year`: the first one, when it was said (a birthday's age, an anniversary's count). */
export interface YearDay { month: number; day: number; year?: number }
/** `lead`: days ahead at which it is spoken of (0: on the day); none: it is only shown when asked. `told`: everything up to then is dealt with. */
/** `ref`: finds the person again when the name changes. */
export interface KeptDate extends YearDay { id: string; who?: string; ref?: string; label: string; lead: number[]; since: number; told?: number; outside?: true }
/** `last`: when they were last in touch, as far as anybody told IMPEX. `again`: put off until then. `twice`: this spell was spoken of a second time. */
export interface InTouch { name: string; ref?: string; everyDays: number; since: number; last?: { at: number; how: string }; told?: number; twice?: true; again?: number; paused?: true }

export const LEAD = [7, 0];
const MORNING = 9 * 60, DAY = 86_400_000, REPEAT_DAYS = 14;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const monthOf = (w: string): number => { const n = MONTHS.findIndex((m) => m.startsWith(w.toLowerCase().replace(/\.$/, "").replace(/^sept$/, "sep"))); return w.replace(/\.$/, "").length >= 3 ? n + 1 : 0; };

/** "March 9", "9 Mar 1990", "03-09", "1990-03-09", "3/9" (month first): the day of the year meant. */
export function parseYearDay(said: string): YearDay | undefined {
  const t = said.trim().replace(/[,.]+(?=\s|$)/g, "").replace(/\s+/g, " ").replace(/^(?:on |the |born (?:on )?)+/i, "").replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, "$1").replace(/ of /i, " ");
  const is = (month: number, day: number, y?: string): YearDay | undefined => {
    const year = y === undefined ? undefined : Number(y);
    if (month < 1 || month > 12 || day < 1 || day > DAYS_IN[month - 1]! || (year !== undefined && (year < 1800 || year > 2199))) return undefined;
    if (year !== undefined && new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return undefined; // February 29 of a year that had none
    return { month, day, ...(year === undefined ? {} : { year }) };
  };
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:T.*)?$/.exec(t))) return is(Number(m[2]), Number(m[3]), m[1]);
  if ((m = /^(?:--)?(\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}))?$/.exec(t))) return is(Number(m[1]), Number(m[2]), m[3]);
  if ((m = /^([a-z]+\.?) (\d{1,2})(?: (\d{4}))?$/i.exec(t))) return is(monthOf(m[1]!), Number(m[2]), m[3]);
  if ((m = /^(\d{1,2}) ([a-z]+\.?)(?: (\d{4}))?$/i.exec(t))) return is(monthOf(m[2]!), Number(m[1]), m[3]);
  return undefined;
}

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const UNIT: Record<string, number> = { day: 1, week: 7, month: 30, quarter: 91, year: 365 };
/** "3 weeks", "every other week", "monthly", "twice a year": how many days are between; undefined under a day or over ten years. */
export function parseEvery(said: string): number | undefined {
  const t = said.trim().toLowerCase().replace(/[.!]+$/, "").replace(/\s+/g, " ").replace(/^(?:about |at least |once )+/, "").replace(/^every /, "");
  const count = (w: string | undefined): number => (w === undefined || /^an?$/.test(w) ? 1 : /^\d+$/.test(w) ? Number(w) : /^(?:a )?couple(?: of)?$/.test(w) ? 2 : NUMBERS.indexOf(w));
  const word: Record<string, number> = { daily: 1, weekly: 7, biweekly: 14, fortnightly: 14, fortnight: 14, monthly: 30, bimonthly: 60, quarterly: 91, yearly: 365, annually: 365 };
  let days = word[t] ?? 0, m: RegExpExecArray | null;
  if ((m = /^(once|twice|(?:\w+) times) (?:an?|per|every) (week|month|quarter|year)$/.exec(t))) { const n = m[1] === "once" ? 1 : m[1] === "twice" ? 2 : count(m[1]!.split(" ")[0]); days = n > 0 ? Math.round(UNIT[m[2]!]! / n) : 0; }
  else if ((m = /^(?:other|second) (day|week|month|year)$/.exec(t))) days = 2 * UNIT[m[1]!]!;
  else if ((m = /^(?:(\w+|a couple of) )?(day|week|month|quarter|year)s?$/.exec(t))) days = count(m[1]) * UNIT[m[2]!]!;
  return days >= 1 && days <= 3_650 ? days : undefined;
}
/** "3 weeks", "2 months", "10 days". */
export const sayEvery = (days: number): string => {
  const [n, unit] = days % 365 === 0 ? [days / 365, "year"] : days % 30 === 0 ? [days / 30, "month"] : days % 7 === 0 ? [days / 7, "week"] : [days, "day"];
  return n === 1 && unit !== "day" ? unit! : `${n} ${unit}${n === 1 ? "" : "s"}`;
};

const pad = (n: number) => String(n).padStart(2, "0");
/** The day it falls on in that year: February 29 is February 28 where there is none. */
export function dayIn(d: YearDay, year: number): string {
  const day = d.month === 2 && d.day === 29 && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? 28 : d.day;
  return `${year}-${pad(d.month)}-${pad(day)}`;
}
/** Its next day, today included. */
export function nextDay(d: YearDay, today: string): string {
  const y = Number(today.slice(0, 4)), now = dayIn(d, y);
  return now >= today ? now : dayIn(d, y + 1);
}
const short = (day: string, year = false): string => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) }).format(new Date(`${day}T00:00:00Z`));
export const sayYearDay = (d: YearDay): string => `${MONTHS[d.month - 1]![0]!.toUpperCase()}${MONTHS[d.month - 1]!.slice(1)} ${d.day}${d.year === undefined ? "" : `, ${d.year}`}`;
const owns = (name: string): string => `${name}${/s$/i.test(name) ? "’" : "’s"}`;
/** "Dana's birthday", "car insurance renewal". */
export const dateName = (d: Pick<KeptDate, "who" | "label">): string => (d.who ? `${owns(d.who)} ${d.label}` : d.label);
const count = (d: KeptDate, on: string): string => {
  const n = d.year === undefined ? 0 : Number(on.slice(0, 4)) - d.year;
  return n < 1 ? "" : /\bbirthday\b/i.test(d.label) ? `, turns ${n}` : /\banniversary\b/i.test(d.label) ? `, ${n} year${n === 1 ? "" : "s"}` : "";
};
const away = (days: number): string => (days === 0 ? "today" : days === 1 ? "tomorrow" : days === 7 ? "in a week" : days === -1 ? "yesterday" : days < 0 ? `${-days} days ago` : `in ${days} days`);
/** "Mar 9 (in 6 days): Dana's birthday, turns 37". */
export const dateLine = (d: KeptDate, on: string, today: string): string => `${shortDay(on, today)} (${away(daysBetween(today, on))}): ${dateName(d)}${count(d, on)}`;

export const inYears = away;
/** With its year only when it is another one and not near. */
export const shortDay = (day: string, today: string): string => short(day, day.slice(0, 4) !== today.slice(0, 4) && Math.abs(daysBetween(day, today)) > 120);

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** A day that is over, or today: "yesterday", "last Monday", "3 days ago", "Dec 20", "2026-12-20". */
export function pastDay(said: string, today: string): string | undefined {
  const t = said.trim().toLowerCase().replace(/^on /, ""), wd = WEEKDAYS.findIndex((w) => t.replace(/^last /, "") === w || t.replace(/^last /, "") === w.slice(0, 3));
  if (/^(?:today|just now|now|this (?:morning|afternoon|evening)|tonight)$/.test(t)) return today;
  if (/^(?:yesterday|last night)$/.test(t)) return addDays(today, -1);
  if (wd >= 0) { const back = (new Date(`${today}T00:00:00Z`).getUTCDay() - wd + 7) % 7 || 7; return addDays(today, -back); }
  const span = /^(.+) ago$/.exec(t) ?? /^(last week|last month)$/.exec(t), days = span ? parseEvery(span[1]!.replace(/^last /, "")) : undefined;
  if (days !== undefined) return addDays(today, -days);
  const d = parseYearDay(t);
  if (!d) return undefined;
  const y = Number(today.slice(0, 4)), day = d.year !== undefined ? dayIn(d, d.year) : dayIn(d, y) <= today ? dayIn(d, y) : dayIn(d, y - 1);
  return day <= today && daysBetween(day, today) <= 3_650 ? day : undefined;
}

/** Those within so many days from today, the nearest first. */
export function comingUp(dates: readonly KeptDate[], today: string, withinDays: number): { date: KeptDate; on: string }[] {
  return dates.map((date) => ({ date, on: nextDay(date, today) })).filter((x) => daysBetween(today, x.on) <= withinDays).sort((a, b) => a.on.localeCompare(b.on) || dateName(a.date).localeCompare(dateName(b.date)));
}

/** When a date is spoken of next, after `from`. */
export function dateMoments(d: KeptDate, from: number, zone: string): number[] {
  if (d.outside || !d.lead.length) return [];
  const y = Number(dayAt(from, zone).slice(0, 4));
  return [y - 1, y, y + 1, y + 2].flatMap((year) => d.lead.map((n) => momentOn(addDays(dayIn(d, year), -n), MORNING, zone))).filter((t) => t > from).sort((a, b) => a - b);
}
const dealtWith = (d: KeptDate): number => Math.max(d.since, d.told ?? 0);
/**
 * What there is to say of a date now: the day it is about. Of several moments that went by while IMPEX was off only the last counts, and
 * a day that is over for more than a week is not brought up any more: `on` is undefined then, and it is dealt with all the same.
 */
export function dateDue(d: KeptDate, now: number, zone: string): { on?: string } | undefined {
  if (!dateMoments(d, dealtWith(d), zone).some((t) => t <= now)) return undefined;
  const today = dayAt(now, zone), y = Number(today.slice(0, 4)), most = Math.max(...d.lead);
  const on = [y - 1, y, y + 1].map((year) => dayIn(d, year)).filter((day) => daysBetween(day, today) <= 7 && daysBetween(today, day) <= most)
    .find((day) => d.lead.some((n) => { const t = momentOn(addDays(day, -n), MORNING, zone); return t > dealtWith(d) && t <= now; }));
  return on === undefined ? {} : { on };
}

// ---- In touch

const base = (p: InTouch): number => Math.max(p.since, p.last?.at ?? 0);
/** The morning on which the time is over if nobody hears of them until then. */
export const dueOn = (p: InTouch, zone: string): number => momentOn(addDays(dayAt(base(p), zone), p.everyDays), MORNING, zone);
/** When IMPEX speaks of them next: when the time is over, once more two weeks later, or when it was put off to. */
export function touchMoment(p: InTouch, zone: string): number | undefined {
  if (p.paused) return undefined;
  const due = dueOn(p, zone);
  if (p.again !== undefined && p.again > base(p)) return Math.max(p.again, due);
  if (p.told === undefined || p.told < due) return due;
  return p.twice ? undefined : p.told + REPEAT_DAYS * DAY;
}
/** What is written down once it was spoken of. */
export function toldOf(p: InTouch, now: number, zone: string): InTouch {
  const { again, twice, ...rest } = p, second = again === undefined && p.told !== undefined && p.told >= dueOn(p, zone);
  return { ...rest, told: now, ...(second || twice ? { twice: true as const } : {}) };
}
/** He was in touch: the clock begins again. An older day than the one that is known changes nothing. */
export function touched(p: InTouch, at: number, how: string): InTouch {
  if (p.last && at < p.last.at) return p;
  const { told, twice, again, ...rest } = p;
  return { ...rest, last: { at, how } };
}
const ago = (p: InTouch, now: number, zone: string): string => {
  const today = dayAt(now, zone), day = dayAt(base(p), zone);
  return p.last && base(p) === p.last.at ? `last by ${p.last.how} on ${shortDay(day, today)}, ${away(daysBetween(today, day))}` : `nothing recorded since ${shortDay(day, today)}`;
};
/** "Dana (every 3 weeks; last by text on Nov 30, 25 days ago)". */
export const touchLine = (p: InTouch, now: number, zone: string): string => `${p.name} (every ${sayEvery(p.everyDays)}; ${ago(p, now, zone)})`;

/** One text for everything of one morning. */
export function peopleNotice(dates: readonly { date: KeptDate; on: string }[], people: readonly InTouch[], now: number, zone: string): string {
  const today = dayAt(now, zone);
  const said = dates.map(({ date, on }) => {
    const days = daysBetween(today, on), when = `${short(on)}`;
    return `${dateName(date)} ${days < 0 ? `was ${away(days)}, ${when} (I am late with this)` : `is ${away(days)}${days ? `, ${when}` : ""}`}${count(date, on)}.`;
  });
  const names = people.map((p) => touchLine(p, now, zone));
  const touch = !names.length ? "" : names.length === 1 ? `Time to get in touch with ${names[0]}. Say “I talked to ${people[0]!.name}” or “snooze ${people[0]!.name} a week”.` : `Time to get in touch:\n${names.map((n) => `- ${n}`).join("\n")}\nTell me whom you talked to, or “snooze ${people[0]!.name} a week”.`;
  return [said.length > 1 ? said.map((s) => `- ${s}`).join("\n") : said[0] ?? "", touch].filter(Boolean).join("\n\n");
}
