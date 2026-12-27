// One book of dated entries for a person (ADR-0430): who owes whom, what was spent, habits, hours worked, saved links and a journal.
// Six stores with a date in each row would have been six times the same questions (which day is "last Friday", what is "this week",
// which one does he mean), so there is one row with a kind. All sums, streaks and hours are worked out here, never by a model.
// Pure: the owner's IMPEX keeps a book in data/records.json, the public line one in each account's own sealed row.
import { z } from "zod";
import { NotAttempted } from "../tools/outcome.ts";
import { pastSpan } from "../shared/days.ts";
import { addDays, clockWords, dayAt, daysBetween, minuteOf, momentOn, parseDue, weekdayOf } from "../shared/due.ts";
import { moneyCode } from "../shared/money-words.ts";
import { stem } from "../shared/words.ts";

export type Kind = "debt" | "money" | "habit" | "time" | "link" | "journal";
export interface Entry {
  id: string;
  kind: Kind;
  /** The day it is about, on the person's own calendar; and when it was written down. */
  on: string;
  at: number;
  /** When it was last changed: of two computers that both changed it, the newer one counts. */
  changed?: number;
  /** What for, the note, the habit's name, the project, the link's title, the journal's words. */
  text: string;
  /** Written by a task that held private business data (E-1498); and one whose words others wrote. */
  private?: true;
  foreign?: true;
  // debt
  who?: string;
  way?: "to_me" | "by_me";
  /** What has been paid back of it so far. */
  paid?: { on: string; cents: number; at?: number }[];
  // debt and money
  cents?: number;
  currency?: string;
  sort?: string;
  income?: true;
  // habit: how many, and what was added last
  count?: number;
  added?: number;
  // time: stretches worked, the last one without an end while it runs; or only minutes, when no clock time was said
  parts?: { from: number; to?: number }[];
  open?: true;
  mins?: number;
  // link
  url?: string;
  read?: true;
  // link and journal
  tags?: string[];
  note?: string;
}
export interface Budget { sort: string; cents: number; currency: string; changed?: number }
/** Neither `days` nor `times`: every day. `nudge`: minutes after midnight; `told`: the day it was last said. */
export interface Habit { name: string; from: string; days?: number[]; times?: number; nudge?: number; told?: string; gone?: string; changed?: number }
export interface Book { entries: Entry[]; budgets: Budget[]; habits: Habit[] }

const DAY = z.string().regex(/^\d{4}-\d\d-\d\d$/), WHOLE = z.number().int();
// Loose: what a newer version adds is kept by an older one that only passes by.
const bookShape = z.object({
  entries: z.array(z.looseObject({ id: z.string(), kind: z.string(), on: DAY, at: z.number(), text: z.string(), cents: WHOLE.optional(), currency: z.string().optional(), paid: z.array(z.looseObject({ on: DAY, cents: WHOLE })).optional(), parts: z.array(z.object({ from: z.number(), to: z.number().optional() })).optional(), mins: z.number().optional(), count: z.number().optional(), tags: z.array(z.string()).optional() })),
  budgets: z.array(z.looseObject({ sort: z.string(), cents: WHOLE, currency: z.string() })),
  habits: z.array(z.looseObject({ name: z.string(), from: DAY, days: z.array(WHOLE).optional(), times: WHOLE.optional(), nudge: z.number().optional() })),
});
export const emptyBook = (): Book => ({ entries: [], budgets: [], habits: [] });
/** Fails on anything that is not a whole book, so a damaged one is never taken for an empty one (GitHub 247). */
export const readBook = (data: unknown): Book => bookShape.parse(data) as unknown as Book;

export const no = (why: string): NotAttempted => new NotAttempted(why);

// ---- Days ----

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const monthNo = (m: string) => ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m.slice(0, 3)) + 1;
const tidy = (said: string) => said.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").replace(/[.!?]+$/, "");
const isDay = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** "Fri, Dec 25"; the year with it when it is not this one. */
export function sayDay(day: string, today: string): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }).format(new Date(`${day}T00:00:00Z`));
  return day === today ? `today (${name})` : day === addDays(today, -1) ? `yesterday (${name})` : name;
}
/** The day something is written down for. Nothing said: today. A day to come is refused. */
export function dayOf(said: string | undefined, now: number, zone: string): string {
  const today = dayAt(now, zone), t = tidy(said ?? "today").replace(/^on /, "");
  const past = (d: string): string => { if (d > today) throw no(`Not done: ${sayDay(d, today)} has not come yet. Ask which day they mean.`); return d; };
  if (/^\d{4}-\d\d-\d\d(?:[t ].*)?$/.test(t) && isDay(t.slice(0, 10))) return past(t.slice(0, 10));
  if (t === "today" || t === "now" || t === "tonight") return today;
  // "The 20th" and "12/20" of something that was done are behind, never the next ones.
  const nth = /^the (\d{1,2})(?:st|nd|rd|th)$/.exec(t), slash = /^(\d{1,2})\/(\d{1,2})$/.exec(t), two = (n: string) => n.padStart(2, "0");
  if (nth && isDay(`${today.slice(0, 8)}${two(nth[1]!)}`)) return past(`${today.slice(0, 8)}${two(nth[1]!)}`);
  if (slash) for (const y of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) - 1]) { const d = `${y}-${two(slash[1]!)}-${two(slash[2]!)}`; if (isDay(d) && d <= today) return d; }
  const ago = /^(an?|\w+) (day|week)s? ago$/.exec(t), n = ago ? (/^an?$/.test(ago[1]!) ? 1 : /^\d+$/.test(ago[1]!) ? Number(ago[1]) : WORDS.indexOf(ago[1]!)) : -1;
  if (ago && n >= 0) return addDays(today, -n * (ago[2] === "week" ? 7 : 1));
  const span = pastSpan(t, now, zone);
  // "Last night" began yesterday, whatever the clock said at its end.
  if (span && span.to - span.from <= 26 * 3_600_000) {
    const d = dayAt(span.from, zone), number = new RegExp(`^(?:${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?$`).exec(t);
    if (!number || Number(number[1]) === Number(d.slice(8))) return d; // there is no "Nov 31"
  }
  const next = span ? undefined : parseDue(t, now, zone);
  if (next) return past(next.day);
  throw no(`Not done: "${said}" is no single day I can read. Give the day as 2026-12-24.`);
}

/** Days from one to another, both included. */
export interface Period { from: string; to: string }
/** "this week", "last month", "November", "2026-11", "2026-12-01 to 2026-12-15", "last 30 days", "all". */
export function periodOf(said: string, now: number, zone: string): Period {
  const today = dayAt(now, zone), t = tidy(said).replace(/^(?:in|for|during|of) /, "").replace(/^(?=(?:week|month|year)$)/, "this ");
  if (/^(?:all|all of (?:it|them)|all time|ever|everything|any ?time|total|so far)$/.test(t)) return { from: "0001-01-01", to: today };
  const within = new RegExp(`^(?:from )?(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)? ?(?:-|–|—|to|through|until) ?(\\d{1,2})(?:st|nd|rd|th)?$`).exec(t);
  if (within) { const from = dayOf(`${within[1]} ${within[2]}`, now, zone), to = `${from.slice(0, 8)}${within[3]!.padStart(2, "0")}`; if (isDay(to) && to >= from) return { from, to }; }
  const of = /^(?:the )?week of (.+)$/.exec(t);
  if (of) { const from = monday(dayOf(of[1]!, now, zone)); return { from, to: addDays(from, 6) }; }
  const pair = /^(?:from )?(.+?) ?(?:\bto\b|\bthrough\b|\buntil\b|\.\.+|–|—|- ) ?(.+)$/.exec(t) ?? /^(.+?) ?\/ ?(.+)$/.exec(/^\d{1,2}\/\d{1,2}$/.test(t) ? "" : t);
  if (pair) {
    // An end may be a month of its own: "october to november".
    const edge = (x: string, end: boolean): string => { if (isDay(x)) return x; try { return dayOf(x, now, zone); } catch (e) { if (x === t) throw e; const p = periodOf(x, now, zone); return end ? p.to : p.from; } };
    const from = edge(tidy(pair[1]!), false), to = edge(tidy(pair[2]!), true);
    return from <= to ? { from, to } : { from: to, to: from };
  }
  if (/^\d{1,2}\/\d{1,2}$/.test(t)) { const d = dayOf(t, now, zone); return { from: d, to: d }; }
  if (t.startsWith("since ")) return { from: periodOf(t.slice(6), now, zone).from, to: today };
  if (isDay(t)) return { from: t, to: t };
  const month = /^(\d{4})-(\d\d)$/.exec(t), named = new RegExp(`^(${MONTH})\\.?,? (\\d{4})$`).exec(t);
  const whole = (y: number, m: number): Period => ({ from: `${y}-${String(m).padStart(2, "0")}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) });
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) return whole(Number(month[1]), Number(month[2]));
  if (named) return whole(Number(named[2]), monthNo(named[1]!));
  if (/^(?:19|20)\d\d$/.test(t)) return { from: `${t}-01-01`, to: `${t}-12-31` };
  const back = /^(?:the )?(?:last|past) (\w+) (day|week|month|year)s?$/.exec(t), n = back ? (/^\d+$/.test(back[1]!) ? Number(back[1]) : WORDS.indexOf(back[1]!)) : -1;
  if (back && n > 0) return { from: addDays(today, 1 - n * { day: 1, week: 7, month: 30, year: 365 }[back[2] as "day"]), to: today };
  const span = pastSpan(t, now, zone) ?? pastSpan(`in ${t}`, now, zone);
  if (!span) throw no(`"${said}" is no stretch of time I can read. Use this week, last month, 2026-11, or 2026-12-01 to 2026-12-15.`);
  return { from: dayAt(span.from, zone), to: dayAt(Math.max(span.from, span.to - 1), zone) };
}
export const sayPeriod = (p: Period, today: string): string => p.from === "0001-01-01" ? "all time" : p.from === p.to ? sayDay(p.from, today) : `${sayDay(p.from, today)} to ${sayDay(p.to, today)}`;
export const inPeriod = (p: Period) => (e: Pick<Entry, "on">): boolean => e.on >= p.from && e.on <= p.to;
const monday = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));

/**
 * A clock time that has been: "09:00" is as written; "9" or "5:30" without am or pm the last one there was (today), or the usual one
 * by day (another day). Minutes after midnight.
 */
export function clockOf(said: string, day: string, now: number, zone: string): number {
  const m = /^(?:\d{4}-\d\d-\d\d[t ])?(?:at )?(noon|midday|midnight|(\d{1,2})(?::(\d\d))?(?::\d\d)? ?(?:([ap])\.?m\.?)?)$/.exec(tidy(said).replace(/ ?o['’]?clock$/, "").replace(/\.$/, ""));
  const h = Number(m?.[2]), min = Number(m?.[3] ?? 0);
  if (!m || (m[2] && (h > 23 || min > 59 || (m[4] && (h < 1 || h > 12))))) throw no(`Not done: "${said}" is no clock time I can read. Use 14:30.`);
  if (!m[2]) return m[1] === "midnight" ? 0 : 720;
  if (m[4]) return (h % 12) * 60 + min + (m[4] === "p" ? 720 : 0);
  const plain = h * 60 + min;
  if (h < 1 || h > 12 || m[2]!.startsWith("0")) return plain;
  const am = (h % 12) * 60 + min, pm = am + 720;
  if (day === dayAt(now, zone)) { const t = minuteOf(now, zone); return pm <= t ? pm : am <= t ? am : plain; }
  return h < 7 || h === 12 ? pm : am;
}

// ---- Money ----

export function centsOf(amount: number): number {
  const c = Math.round(amount * 100);
  if (!(c > 0) || c > 1e13) throw no("Not done: the amount must be more than nothing.");
  if (Math.abs(amount * 100 - c) > 1e-6 * Math.max(1, c)) throw no(`Not done: ${amount} has more than two decimals. Amounts are kept to the cent.`);
  return c;
}
export function sayMoney(cents: number, currency: string): string {
  const v = cents / 100, digits = cents % 100 ? 2 : 0;
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(v); }
  catch { return `${new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(v)} ${currency}`; }
}
/** Never one total over two currencies: "$40 and €15". */
export function sums(entries: readonly { cents: number; currency: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) out.set(e.currency, (out.get(e.currency) ?? 0) + e.cents);
  return new Map([...out].filter(([, c]) => c !== 0));
}
export const saySums = (m: ReadonlyMap<string, number>): string => [...m].map(([cur, c]) => sayMoney(c, cur)).join(" and ") || "nothing";
const MARK = "[$€£¥₪₹₩]", CODE = "(?:usd|eur|gbp|ils|nis|cad|aud|chf|jpy|mxn|inr)", MONEY_WORD = "(?:u\\.?s\\.? |american |canadian |australian )?(?:dollars?|bucks?|euros?|pounds?|quid|yen|shekels?|nis|pesos?|rupees?|francs?|yuan|usd|eur|gbp|ils|cad|aud|chf|jpy|mxn|inr)";
/** The currency beside this amount in his own words: a model leaves it out, and then "€20" became $20. */
export function currencySaid(said: string, amount: number): string | undefined {
  const before = new RegExp(`(${MARK}|\\b${CODE}) ?$`), after = new RegExp(`^ ?(${MARK}|${MONEY_WORD}\\b)`);
  for (const t of [said.toLowerCase().replace(/[a-z]+/g, (w) => `${SPOKEN.get(w) ?? w}`), said.toLowerCase().replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, "$1")]) for (const { n, from, to } of numbersIn(t)) {
    const m = Math.abs(n - amount) < 1e-9 ? before.exec(t.slice(Math.max(0, from - 5), from)) ?? after.exec(t.slice(to, to + 30)) : null;
    if (m) return moneyCode(m[1]!);
  }
  return undefined;
}
/** The numbers of a text as they are written here and elsewhere: 1,200 and 12.50, 1.250,00 and 12,50. */
export function numbersIn(t: string): { n: number; from: number; to: number }[] {
  return [...t.matchAll(/(?<![\d.,])(?:\d{1,3}(?:[.,'’]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d]|[.,]\d)/g)].map((m) => {
    const cents = /[.,](\d{1,2})$/.exec(m[0]), whole = (cents ? m[0].slice(0, cents.index) : m[0]).replace(/\D/g, "");
    return { n: Number(cents ? `${whole}.${cents[1]}` : whole), from: m.index, to: m.index + m[0].length };
  });
}
const SPOKEN = new Map<string, number>([...["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"].map((w, i) => [w, i + 1] as const), ["once", 1], ["twice", 2]]);
/** Every number he said, in figures or as a word. */
export const numbersSaid = (said: string): Set<number> => new Set([...numbersIn(said).map((x) => x.n), ...(said.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((w) => SPOKEN.get(w) ?? [])]);
/** Did he say himself that it took so long: "90 min", "2 hours", "1 h 30", "an hour and a half"? */
export function minutesSaid(said: string, minutes: number): boolean {
  const all = [...numbersSaid(said), ...[...said.matchAll(/(?<![\d.,])(\d{1,2})[:h](\d\d)(?!\d)/gi)].map((m) => Number(m[1]) + Number(m[2]) / 60)], half = /\bhalf\b/i.test(said) ? 30 : 0, hour = /\ban? (?:half )?hour\b/i.test(said) ? 60 : 0;
  return [...all.flatMap((n) => [n, n * 60, n * 60 + half, ...all.map((m) => n * 60 + m)]), hour, hour && hour + half, half].some((n) => Math.round(n) === minutes);
}
/** What he said, else what he uses most, else dollars. */
export function currencyOf(book: Book, given: string | undefined, said: string, amount: number): string {
  const own = currencySaid(said, amount);
  if (own) return own;
  if (given?.trim()) { const code = moneyCode(given); if (!code) throw no(`Not done: "${given}" is no currency I know. Use its three letters.`); return code; }
  const used = new Map<string, number>();
  for (const e of book.entries) if (e.currency) used.set(e.currency, (used.get(e.currency) ?? 0) + 1);
  return [...used].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
}
const SORTS: Record<string, string> = {
  groceries: "grocery|supermarket|food shopping", "eating out": "restaurant|restaurants|dining|dining out|lunch|dinner|breakfast|coffee|takeout|take out|takeaway|fast food|eating|food and drink|cafe|bar|drinks", transport: "transportation|transit|taxi|cab|uber|lyft|bus|train|subway|parking|tolls",
  fuel: "gas|petrol|gasoline|diesel", bills: "bill|utilities|utility|rent|phone|internet|electricity|insurance|subscriptions|subscription", shopping: "clothes|clothing|shoes|electronics|household", health: "medical|doctor|pharmacy|medicine|dentist|gym|fitness", entertainment: "fun|movies|movie|games|streaming|concert", travel: "hotel|hotels|flight|flights|vacation|trip",
  other: "misc|miscellaneous|general|uncategorized",
};
export const isSort = (sort: string): boolean => Object.hasOwn(SORTS, sort);
const SORT_OF = new Map(Object.entries(SORTS).flatMap(([s, more]) => [s, ...more.split("|")].map((w) => [w, s] as const)));
/** One word for the same thing; a sort of his own stays his. */
export const sortOf = (said: string | undefined): string => { const w = tidy(said ?? "other").replace(/&/g, "and"); return SORT_OF.get(w) ?? SORT_OF.get(w.replace(/s$/, "")) ?? (w || "other"); };

/** Two computers may both have written down a payment, and more together than was owed: then it is settled. */
export const owes = (e: Entry): number => Math.max(0, (e.cents ?? 0) - (e.paid ?? []).reduce((n, p) => n + p.cents, 0));

// ---- Hours ----

/** Whole minutes of each day it covers. Whatever is added up is added from these, so parts and totals always agree. */
export function minutesByDay(e: Entry, now: number, zone: string): { day: string; minutes: number }[] {
  if (e.mins !== undefined) return [{ day: e.on, minutes: e.mins }];
  const ms = new Map<string, number>();
  for (const p of e.parts ?? []) {
    const end = Math.max(p.from, p.to ?? now);
    for (let at = p.from; at < end;) {
      const day = dayAt(at, zone), next = Math.max(at + 1, Math.min(end, momentOn(addDays(day, 1), 0, zone)));
      ms.set(day, (ms.get(day) ?? 0) + next - at);
      at = next;
    }
  }
  return ms.size ? [...ms].map(([day, n]) => ({ day, minutes: Math.round(n / 60_000) })) : [{ day: e.on, minutes: 0 }];
}
export const minutesIn = (e: Entry, now: number, zone: string, p?: Period): number => minutesByDay(e, now, zone).filter((x) => !p || (x.day >= p.from && x.day <= p.to)).reduce((n, x) => n + x.minutes, 0);
export const sayMinutes = (m: number): string => m < 1 ? "less than a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
export const running = (e: Entry): boolean => e.kind === "time" && e.open === true && e.parts?.at(-1)?.to === undefined;
export const sayClock = (at: number, zone: string): string => clockWords(minuteOf(at, zone));

// ---- Habits ----

export const daysDone = (b: Book, h: Habit): Set<string> => new Set(b.entries.filter((e) => e.kind === "habit" && e.text === h.name).map((e) => e.on));
const planned = (h: Habit, day: string) => !h.days || h.days.includes(weekdayOf(day));
/** For one with so many times a week the streak counts weeks, for all others the days it was meant for. Today, or this week, still open breaks nothing. */
export function streak(h: Habit, done: ReadonlySet<string>, today: string): { now: number; best: number; unit: "day" | "week"; week: number; goal: number } {
  const first = [...done].sort()[0], start = monday(today), week = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => done.has(d)).length, goal = h.times ?? h.days?.length ?? 7, unit = h.times ? "week" as const : "day" as const;
  let best = 0, run = 0;
  if (!first) return { now: 0, best: 0, unit, week, goal };
  if (h.times) {
    for (let w = monday(first); w <= start; w = addDays(w, 7)) {
      const n = Array.from({ length: 7 }, (_, i) => addDays(w, i)).filter((d) => done.has(d)).length;
      run = n >= h.times ? run + 1 : w === start ? run : 0;
      best = Math.max(best, run);
    }
  } else for (let d = first; d <= today; d = addDays(d, 1)) {
    if (!planned(h, d)) continue;
    run = done.has(d) ? run + 1 : d === today ? run : 0;
    best = Math.max(best, run);
  }
  return { now: run, best, unit, week, goal };
}
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const sayGoal = (h: Habit): string => h.times ? `${h.times} time${h.times > 1 ? "s" : ""} a week` : h.days ? h.days.map((d) => WEEK[d]).join(", ") : "every day";
export function weekdays(said: readonly string[]): number[] | undefined {
  const t = said.join(" ").toLowerCase();
  const all = /\bweekdays?\b/.test(t) ? [1, 2, 3, 4, 5] : /\bweekends?\b/.test(t) ? [0, 6] : WEEK.flatMap((w, i) => (new RegExp(`\\b${w}`, "i").test(t) ? [i] : []));
  return all.length && all.length < 7 ? all.sort((a, b) => (a + 6) % 7 - (b + 6) % 7) : undefined;
}
export function sayHabit(b: Book, h: Habit, today: string): string {
  const done = daysDone(b, h), s = streak(h, done, today), units = (n: number) => `${n} ${s.unit}${n === 1 ? "" : "s"}`, count = b.entries.find((e) => e.kind === "habit" && e.text === h.name && e.on === today)?.count;
  const last = Array.from({ length: 7 }, (_, i) => (done.has(addDays(today, i - 6)) ? "✓" : "·")).join("");
  return `${h.name} (${sayGoal(h)}): ${done.has(today) ? `done today${count && count > 1 ? ` (${count})` : ""}` : planned(h, today) ? "not done yet today" : "not due today"}. Streak ${units(s.now)}, best ${units(s.best)}. This week ${s.week} of ${s.goal}. Last 7 days, today last: ${last}`;
}
/** Later than this it is no use any more: the machine was off. */
const NUDGE_LATE = 3 * 3_600_000;
const nudgeAt = (h: Habit, day: string, zone: string) => momentOn(day, h.nudge!, zone);
const wants = (b: Book, h: Habit, day: string) => h.nudge !== undefined && !h.gone && h.told !== day && planned(h, day) && !daysDone(b, h).has(day);
/** Habits with a time that have not been done today: said once, and never of one that is done. */
export function nudgesDue(b: Book, now: number, zone: string): Habit[] {
  const today = dayAt(now, zone);
  return b.habits.filter((h) => wants(b, h, today) && nudgeAt(h, today, zone) <= now && now - nudgeAt(h, today, zone) < NUDGE_LATE);
}
/** When to look again, for a line that sleeps until something is due. */
export function nextNudge(b: Book, now: number, zone: string): number | undefined {
  if (nudgesDue(b, now, zone).length) return now;
  const today = dayAt(now, zone);
  const all = b.habits.filter((h) => h.nudge !== undefined && !h.gone).flatMap((h) => {
    for (let i = 0; i < 8; i++) { const day = addDays(today, i), at = nudgeAt(h, day, zone); if (at > now && wants(b, h, day)) return [at]; }
    return [];
  });
  return all.length ? Math.min(...all) : undefined;
}
export const nudgeText = (hs: readonly Habit[]): string => hs.length === 1 ? `Have you done “${hs[0]!.name}” today? Tell me when it's done.` : `Not done yet today:\n${hs.map((h) => `- ${h.name}`).join("\n")}\nTell me which are done.`;

// ---- Links ----

const TRACKERS = /^(?:utm_\w+|fbclid|gclid|dclid|msclkid|igshid|igsh|mc_cid|mc_eid|_hsenc|_hsmi|ref_src|ref_url|si|spm|yclid)$/i;
/** The address without what only tells the site who sent it, and what makes two of them the same page. */
export function linkOf(said: string): { url: string; key: string } {
  const t = said.trim().replace(/^[<("'“]+|[>)"'”.,;]+$/g, ""), u = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[\w.-]+\.[a-z]{2,}:\d/i.test(t) ? t : `https://${t}`);
  if (!u || !/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw no("Not saved: that is no web address (http or https).");
  if (u.username || u.password) throw no("Not saved: that address has a name or password in it.");
  for (const k of [...u.searchParams.keys()]) if (TRACKERS.test(k)) u.searchParams.delete(k);
  const query = [...u.searchParams].map(([k, v]) => `${k}=${v}`).sort().join("&");
  return { url: u.href, key: `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${query && `?${query}`}${/^#[!/]/.test(u.hash) ? u.hash : ""}` };
}
export const siteOf = (url: string): string => URL.parse(url)?.hostname.replace(/^www\./, "") ?? "";
export function titleOf(url: string): string {
  const u = URL.parse(url), last = u?.pathname.split("/").filter(Boolean).at(-1) ?? "";
  let name = last; try { name = decodeURIComponent(last); } catch { /* as it stands */ }
  name = name.replace(/\.(?:html?|php|aspx?|pdf)$/i, "").replace(/[-_+]+/g, " ").trim();
  return (/[a-z]{3}/i.test(name) && !/^[\w]{11}$/.test(last) ? name : siteOf(url)).slice(0, 120);
}

// ---- Finding one ----

const LITTLE = new Set("the a an my our your his her their it this that one of on in at for to and or with from about last latest entry entries note notes link links article page saved journal diary expense spending debt did do i me when was were is are what wrote write say said mention mentioned".split(" "));
const wordsIn = (t: string) => t.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const same = (a: string, b: string) => a === b || stem(a) === stem(b) || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)));
/** Those that have every word of it, in whatever they say of themselves. */
export function holding(entries: readonly Entry[], said: string): Entry[] {
  const all = wordsIn(said), want = all.filter((w) => !LITTLE.has(w)), look = want.length ? want : all;
  if (!look.length) return [...entries];
  return entries.filter((e) => { const own = wordsIn([e.text, e.who, e.sort, e.note, ...(e.tags ?? []), e.url ? decode(e.url) : "", e.cents === undefined ? "" : `${e.cents / 100} ${(e.cents / 100).toFixed(2)}`].filter(Boolean).join(" ")); return look.every((w) => own.some((o) => same(w, o))); });
}
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const newest = (entries: readonly Entry[]): Entry | undefined => entries.reduce<Entry | undefined>((a, b) => (!a || b.at >= a.at ? b : a), undefined);
/** Never one that was used before, also not after that one was deleted: "undo" finds an entry by it. */
export function nextId(b: Book, now: number): string { let n = now; const used = new Set(b.entries.map((e) => e.id)); while (used.has(n.toString(36))) n++; return n.toString(36); }
export { addDays, dayAt, daysBetween, momentOn };
