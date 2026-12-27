// The two tools about people for both of IMPEX's lines (ADR-0433): days that come back every year, and whom somebody wants to stay
// in touch with. Each line says where it is kept (`PeopleBook`) and what may be written after text from outside.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import { addDays, dayAt, daysBetween, momentOn, parseDue } from "./due.ts";
import { comingUp, dateDue, dateLine, dateMoments, dateName, dueOn, inYears, LEAD, nextDay, parseEvery, parseYearDay, pastDay, peopleNotice, sayYearDay, shortDay, touched, touchLine, touchMoment, toldOf, type InTouch, type KeptDate } from "./people-dates.ts";
import { meantBy, plainWords } from "./which-one.ts";

const dateShape = z.object({ id: z.string(), who: z.string().optional(), ref: z.string().optional(), label: z.string(), month: z.number(), day: z.number(), year: z.number().optional(), lead: z.array(z.number()), since: z.number(), told: z.number().optional(), outside: z.literal(true).optional() });
const touchShape = z.object({ name: z.string(), ref: z.string().optional(), everyDays: z.number(), since: z.number(), last: z.object({ at: z.number(), how: z.string() }).optional(), told: z.number().optional(), twice: z.literal(true).optional(), again: z.number().optional(), paused: z.literal(true).optional() });
/** `last`: whom and which days the last text was about, for "I talked to them" and "snooze". */
export const peopleShape = z.object({ dates: z.array(dateShape), touch: z.array(touchShape), last: z.object({ at: z.number(), names: z.array(z.string()), days: z.array(z.string()) }).optional() });
export interface People { dates: KeptDate[]; touch: InTouch[]; last?: { at: number; names: string[]; days: string[] } }
export const nobody = (): People => ({ dates: [], touch: [] });
const MOST = 300, MORNING = 9 * 60;

/** What there is to say now, in one text; `said`: the same with that written down. `idle`: nothing is to be said, but it moved on. */
export function peopleDue(p: People, now: number, zone: string): { text: string; names: string[]; said: People; /** The same for what is kept by then: he may have changed it while the text went out. */ mark(fresh: People): People } | undefined {
  const due = p.dates.flatMap((date) => { const d = dateDue(date, now, zone); return d ? [{ date, on: d.on }] : []; });
  const people = p.touch.filter((t) => { const at = touchMoment(t, zone); return at !== undefined && at <= now; });
  if (!due.length && !people.length) return undefined;
  const say = due.flatMap((d) => (d.on === undefined ? [] : [{ date: d.date, on: d.on }])).sort((a, b) => a.on.localeCompare(b.on)), names = people.map((t) => t.name), ids = new Set(due.map((d) => d.date.id));
  const text = say.length || people.length ? peopleNotice(say, people, now, zone) : "";
  const last = text ? { at: now, names, days: say.map((d) => `${dateName(d.date)}, ${shortDay(d.on, dayAt(now, zone))}`) } : undefined;
  return { text, names, mark: (fresh) => ({
    dates: fresh.dates.map((d) => (ids.has(d.id) && p.dates.some((x) => x.id === d.id && x.since === d.since) ? { ...d, told: now } : d)),
    touch: fresh.touch.map((t) => (people.some((x) => x.name === t.name && x.last?.at === t.last?.at && x.again === t.again && x.everyDays === t.everyDays && x.paused === t.paused) ? toldOf(t, now, zone) : t)),
    ...(last ? { last } : fresh.last ? { last: fresh.last } : {}),
  }), said: {
    dates: p.dates.map((d) => (ids.has(d.id) ? { ...d, told: now } : d)), touch: p.touch.map((t) => (people.includes(t) ? toldOf(t, now, zone) : t)),
    ...(text ? { last: { at: now, names, days: say.map((d) => `${dateName(d.date)}, ${shortDay(d.on, dayAt(now, zone))}`) } } : p.last ? { last: p.last } : {}),
  } };
}
/** When there is something to say next. */
export const peopleMoments = (p: People, zone: string): { id: string; at: number; text: string }[] => [
  ...p.dates.flatMap((d) => dateMoments(d, Math.max(d.since, d.told ?? 0), zone).slice(0, 1).map((at) => ({ id: d.id, at, text: dateName(d) }))),
  ...p.touch.flatMap((t) => { const at = touchMoment(t, zone); return at === undefined ? [] : [{ id: t.name, at, text: `Get in touch with ${t.name}` }]; }),
];
/** For a day's summary: dates within a week, and who is over their time. */
export function peopleToday(p: People, now: number, zone: string): string[] {
  const today = dayAt(now, zone);
  return [...comingUp(p.dates.filter((d) => !d.outside), today, 7).map((x) => dateLine(x.date, x.on, today)), ...late(p.touch, now, zone).map((t) => `Get in touch with ${touchLine(t, now, zone)}`)];
}
const late = (all: readonly InTouch[], now: number, zone: string): InTouch[] => all.filter((t) => !t.paused && dueOn(t, zone) <= now).sort((a, b) => dueOn(a, zone) - dueOn(b, zone));

export interface PeopleBook {
  now(ctx: ToolContext): number;
  /** Where he is; undefined: not known, and a day's end is a guess. */
  zone(): string | undefined;
  read(): People;
  write(p: People): void;
  /** The name as the line knows it, with what finds that person again; throws when it fits several. */
  person(said: string): { name: string; ref?: string };
  /** After text from outside: is this his own? A line may refuse instead by throwing. */
  own(words: readonly string[], ctx: ToolContext): boolean;
  /** Throws when text from outside was read and he did not ask for this himself. */
  asked(act: "change" | "end", names: readonly string[], ctx: ToolContext): void;
  /** What the answer may name of his. */
  seen?(text: string): void;
  /** A handle for the model, at the end of an answer that set something. */
  tag?(id: string): string;
  /** He was in touch today: for the line's own record of that person. */
  met?(p: InTouch, how: string, ctx: ToolContext): void;
}

const who = z.string().trim().min(1).max(120);
export const datesInput = z.object({
  action: z.enum(["add", "show", "remove"]),
  who: who.optional().describe("Whose day it is, as the user names them. Leave out for one that is nobody's (car insurance)."),
  what: z.string().trim().min(1).max(80).optional().describe("birthday (the default for a person), anniversary, passport renewal"),
  date: z.string().trim().min(3).max(40).optional().describe("add: March 9, or 1990-03-09 when the year it began is known. Never guess a year."),
  remind_days_before: z.array(z.number().int().min(0).max(60)).max(5).optional().describe("Only if asked for. Without it: 7 days before and on the day. []: no reminder."),
  within_days: z.number().int().min(1).max(366).optional().describe("show: only those so soon. Without it all of them."),
}).strict();
export const touchInput = z.object({
  action: z.enum(["set", "show", "talked", "put_off", "pause", "resume", "remove"]).describe("talked: they were in touch, the clock starts again. put_off: remind again later."),
  who: who.optional().describe("The person, as the user names them. talked and put_off without it: those IMPEX just reminded them of."),
  every: z.string().trim().min(1).max(40).optional().describe("set: 3 weeks, monthly, twice a year"),
  by: z.string().trim().min(1).max(40).optional().describe("talked: call, text, lunch"),
  on: z.string().trim().min(1).max(40).optional().describe("talked: the day, if not today (yesterday, 2027-01-08)."),
  until: z.string().trim().min(1).max(40).optional().describe("put_off: a day (Friday) or how long (2 weeks). Default a week."),
}).strict();

/** Somebody whose time is over already is spoken of tomorrow morning, not at once in the middle of the night. */
const inTheMorning = (t: InTouch, now: number, zone: string): InTouch => { const at = touchMoment(t, zone); return at !== undefined && at <= now ? { ...t, again: momentOn(addDays(dayAt(now, zone), 1), MORNING, zone) } : t; };
const orList = (all: readonly string[]) => all.slice(0, 8).join("; ");

export function peopleTools(book: PeopleBook): { dates: Tool<z.infer<typeof datesInput>>; touch: Tool<z.infer<typeof touchInput>> } {
  const zoneOf = () => book.zone() ?? "UTC";
  const named = <T>(said: string, all: readonly T[], textOf: (x: T) => string, what: string): T => {
    const hits = meantBy(said, all, textOf);
    if (hits.length === 1) return hits[0]!;
    book.seen?.(all.map(textOf).join("\n"));
    throw new NotAttempted(hits.length ? `Nothing changed: “${said}” may be ${orList(hits.map(textOf))}. Ask which one.` : `Nothing changed: ${what} has no “${said}”.${all.length ? ` On it: ${orList(all.map(textOf))}.` : " It is empty."}`);
  };

  const dates: Tool<z.infer<typeof datesInput>> = {
    name: "important_dates",
    description: "Days that come back every year: birthdays, anniversaries, renewals. IMPEX keeps them and speaks up 7 days before and on the day, so set no reminder as well.",
    risk: "reversible", input: datesInput,
    async run(i, ctx) {
      const p = book.read(), now = book.now(ctx), zone = zoneOf(), today = dayAt(now, zone);
      if (i.action === "show") {
        const all = comingUp(p.dates, today, i.within_days ?? 366).filter(({ date }) => (!i.who || meantBy(i.who, [date], dateName).length > 0) && (!i.what || meantBy(i.what, [date], (d) => d.label).length > 0));
        book.seen?.(all.map((x) => dateName(x.date)).join("\n"));
        if (!all.length) return p.dates.length ? "No such day is kept." : "No yearly days are kept yet.";
        return all.map((x) => `- ${dateLine(x.date, x.on, today)}${x.date.outside ? " (from what others wrote, not confirmed: no reminder)" : x.date.lead.length ? "" : " (no reminder)"}`).join("\n");
      }
      if (i.action === "remove") {
        if (!i.who && !i.what) throw new NotAttempted("Nothing removed: say which day.");
        const d = named([i.who, i.what].filter(Boolean).join(" "), p.dates, dateName, "the list of yearly days");
        book.asked("end", [dateName(d)], ctx);
        book.write({ ...p, dates: p.dates.filter((x) => x.id !== d.id) });
        return `Removed: ${dateName(d)}, ${sayYearDay(d)}.`;
      }
      if (!i.date) throw new NotAttempted("Not kept: say which day of the year it is.");
      if (!i.who && !i.what) throw new NotAttempted("Not kept: say whose day it is, or what it is.");
      const on = parseYearDay(i.date);
      if (!on) throw new NotAttempted(`Not kept: “${i.date}” is no day of the year I can read. Use March 9 or 1990-03-09.`);
      const label = (i.what ?? "birthday").replace(/^bday$/i, "birthday"), person = i.who ? book.person(i.who) : undefined, name = dateName({ ...(person ? { who: person.name } : {}), label });
      const own = book.own([i.who ?? label, i.date], ctx), had = p.dates.find((d) => plainWords(dateName(d)) === plainWords(name));
      if (had && !had.outside) book.asked("change", [name], ctx);
      if (!had && p.dates.length >= MOST) throw new NotAttempted(`Not kept: there are ${MOST} already.`);
      const lead = i.remind_days_before ? [...new Set(i.remind_days_before)].sort((a, b) => b - a) : had?.lead ?? LEAD;
      const d: KeptDate = { id: had?.id ?? randomUUID(), ...(person ? { who: person.name, ...(person.ref ? { ref: person.ref } : {}) } : {}), label, ...on, ...(on.year === undefined && had?.year !== undefined && had.month === on.month && had.day === on.day ? { year: had.year } : {}), lead, since: now, ...(own ? {} : { outside: true as const }) };
      book.write({ ...p, dates: [...p.dates.filter((x) => x.id !== d.id), d] });
      const next = nextDay(d, today), first = next === today ? nextDay(d, addDays(today, 1)) : next, days = dateMoments(d, now, zone).map((t) => dayAt(t, zone)).filter((x) => x <= first).slice(0, 5);
      return `${had ? "Changed" : "Kept"}: ${name}, ${sayYearDay(d)}${next === today ? ", which is today" : ` (${inYears(daysBetween(today, next))})`}.`
        + (own ? days.length ? ` I say so on ${days.map((x) => shortDay(x, today)).join(" and ")} at 9 AM, and every year.` : " No reminder." : " No reminder until the user confirms the date himself: it came from what others wrote.")
        + (book.zone() === undefined ? " Their time zone is not known, so the hour is a guess." : "")
        + (own && lead.length ? book.tag?.(d.id) ?? "" : "");
    },
  };

  const touch: Tool<z.infer<typeof touchInput>> = {
    name: "keep_in_touch",
    description: "Whom the user wants to stay in touch with, and how often. IMPEX reminds them when it has been too long, so set no reminder as well. Use talked when they say they saw, called or wrote to somebody on it.",
    risk: "reversible", input: touchInput,
    async run(i, ctx) {
      const p = book.read(), now = book.now(ctx), zone = zoneOf(), today = dayAt(now, zone);
      if (i.action === "show") {
        book.seen?.(p.touch.map((t) => t.name).join("\n"));
        if (!p.touch.length) return "Nobody is on the keep-in-touch list.";
        const over = late(p.touch, now, zone), rest = p.touch.filter((t) => !over.includes(t)).sort((a, b) => dueOn(a, zone) - dueOn(b, zone));
        return [over.length ? `Time to get in touch:\n${over.map((t) => `- ${touchLine(t, now, zone)}`).join("\n")}` : "Nobody is over their time.", rest.length ? `The others:\n${rest.map((t) => `- ${touchLine(t, now, zone)}, ${t.paused ? "paused" : `next ${shortDay(dayAt(dueOn(t, zone), zone), today)}`}`).join("\n")}` : ""].filter(Boolean).join("\n");
      }
      if (i.action === "set") {
        if (!i.who) throw new NotAttempted("Nothing set: say who.");
        const every = i.every === undefined ? undefined : parseEvery(i.every);
        if (every === undefined) throw new NotAttempted(i.every ? `Nothing set: “${i.every}” is no span I can read. Use 3 weeks or monthly.` : "Nothing set: say how often, or ask them.");
        const person = book.person(i.who), had = p.touch.find((t) => (person.ref && t.ref === person.ref) || plainWords(t.name) === plainWords(person.name));
        if (had) book.asked("change", [had.name], ctx);
        else if (!book.own([i.who], ctx)) throw new NotAttempted("Nothing set: after text from outside only what the user asks for himself goes on this list.");
        if (!had && p.touch.length >= MOST) throw new NotAttempted(`Nothing set: ${MOST} people are on the list already.`);
        const { told: _told, twice: _twice, again: _again, paused: _paused, ...kept } = had ?? { since: now } as InTouch;
        const t = inTheMorning({ ...kept, ...person, everyDays: every }, now, zone);
        book.write({ ...p, touch: [...p.touch.filter((x) => x !== had), t] });
        const at = dueOn(t, zone);
        return `${had ? "Changed" : "On the list"}: ${touchLine(t, now, zone)}. ${at <= now ? "They are over that time already, so I say so tomorrow at 9 AM." : `If I hear of nothing until then, I remind on ${shortDay(dayAt(at, zone), today)} at 9 AM.`}${book.tag?.(t.name) ?? ""}`;
      }
      const recent = p.last && p.last.at > now - 3 * 86_400_000 ? p.touch.filter((t) => p.last!.names.includes(t.name)) : [];
      const several = !i.who && (i.action === "talked" || i.action === "put_off") ? recent : undefined;
      if (!i.who && (!several?.length || (i.action === "talked" && several.length > 1))) throw new NotAttempted(`Nothing changed: say who.${several?.length ? ` The last reminder was about ${orList(several.map((t) => t.name))}.` : ""}`);
      const them = several ?? [named(i.who!, p.touch, (t) => t.name, "the keep-in-touch list")], names = them.map((t) => t.name).join(", ");
      book.asked(i.action === "remove" ? "end" : "change", them.map((t) => t.name), ctx);
      const put = (f: (t: InTouch) => InTouch): InTouch[] => { const next = new Map(them.map((t) => [t, f(t)])); book.write({ ...p, touch: p.touch.map((t) => next.get(t) ?? t) }); return [...next.values()]; };
      if (i.action === "remove") { book.write({ ...p, touch: p.touch.filter((t) => !them.includes(t)) }); return `Off the keep-in-touch list: ${names}.`; }
      if (i.action === "pause") { put((t) => ({ ...t, paused: true })); return `Paused: ${names}. No reminder until it is resumed.`; }
      if (i.action === "resume") { const [t] = put(({ paused: _p, ...t }) => inTheMorning(t, now, zone)); return `Resumed: ${touchLine(t!, now, zone)}.`; }
      if (i.action === "talked") {
        const day = i.on === undefined ? today : pastDay(i.on, today);
        if (!day) throw new NotAttempted(`Nothing changed: “${i.on}” is no past day I can read. Use yesterday or 2027-01-08.`);
        const at = day === today ? now : momentOn(day, 12 * 60, zone), how = i.by ?? "contact";
        const next = put((t) => { const x = touched(t, at, how); return x === t ? t : inTheMorning(x, now, zone); })[0]!;
        if (next.last?.at !== at) return `${next.name}: a later day is written down already, so nothing changed.`;
        if (day === today) book.met?.(next, how, ctx);
        return `Written down: ${next.name}, ${how}${day === today ? "" : ` on ${shortDay(day, today)}`}. ${next.paused ? "The reminders are paused." : `The next reminder comes on ${shortDay(dayAt(touchMoment(next, zone) ?? dueOn(next, zone), zone), today)}.`}`;
      }
      const days = i.until === undefined ? 7 : parseEvery(i.until.replace(/^(?:for|in) /i, "")), day = days !== undefined ? addDays(today, days) : parseDue(i.until!, now, zone)?.day;
      if (!day || day <= today) throw new NotAttempted(`Not put off: “${i.until}” is no later day I can read. Use Friday or 2 weeks.`);
      const late1 = them.filter((t) => t.paused || dueOn(t, zone) > momentOn(day, MORNING, zone));
      if (late1.length === them.length) return `Nothing changed: ${names} ${them.length > 1 ? "are" : "is"} not due before ${shortDay(day, today)} anyway.`;
      put((t) => ({ ...t, again: momentOn(day, MORNING, zone) }));
      return `Put off: ${names}. I say so again on ${shortDay(day, today)} at 9 AM.${book.tag?.(them[0]!.name) ?? ""}`;
    },
  };
  return { dates, touch };
}
