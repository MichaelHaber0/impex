// To-dos with dates and a calendar for every public account (ADR-0421, ADR-0422). The public line had neither, so "add renew
// passport, due March 1" became a note nobody came back to, and "when am I free on Thursday" a guess. Both are kept sealed in the
// account's own rows and go with it. One timer per account (a job "plan" in its durable queue) stands at the next moment there is
// something to say; what is said is decided when it goes off, so a to-do that was ticked off says nothing and two of one day come as
// one text. The calendar somebody has already is read through the private address its app gives out; IMPEX cannot write there.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { addDays, dayAt, dueNotice, isLate, minuteOf, momentOn, momentsOf, onlyHour, parseDue, sayDue, type Dated, type Due } from "../shared/due.ts";
import { LEAVE_REMINDER } from "../shared/leave-words.ts";
import { clashes, freeWindows, nearestStarts, overlaps, parseBetween, sayWindows } from "../shared/free-time.ts";
import { emptyBook, nextNudge, nudgesDue, nudgeText, readBook, type Book } from "../records/book.ts";
import { readFeed, type FeedEvent } from "../shared/ics.ts";
import { parseLocal } from "../shared/local-time.ts";
import { asking, noCards, readCards, type Cards } from "../study/cards.ts";
import { dateName } from "../shared/people-dates.ts";
import { readNotes, type MeetingNote } from "../shared/meeting-notes.ts";
import { nobody, peopleDue, peopleMoments, peopleShape, peopleTools, type People } from "../shared/people-tools.ts";
import { heAsksTo, heAsksToUnlink } from "../shared/asks-change.ts";
import { meantBy, plainWords as plain } from "../shared/which-one.ts";
import { readCapped } from "../tools/builtin/fetch-url.ts";
import { leaveStillAt, type LeaveReminder } from "../tools/builtin/leave-by.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import type { AccountState } from "./account-state.ts";
import { momentOf, sayWhen, span } from "./clock.ts";
import { aside } from "./closing.ts";
import type { JobQueue } from "./jobs.ts";
import { inUsersWords } from "./own-words.ts";
import { REMINDER_KIND } from "./reminders.ts";
import type { WebTurn } from "./web.ts";

export const PLAN_KIND = "plan";
export const PLAN_TOOLS = ["todo", "calendar", "find_free_time", "important_dates", "keep_in_touch"] as const;
const LIMITS = { todos: 200, events: 200, feedMs: 5 * 60_000, feeds: 20, keepDone: 30, keepPast: 30 };
const MINUTE = 60_000, DAY = 86_400_000, MORNING = 9 * 60;

const dueShape = z.object({ day: z.string().regex(/^\d{4}-\d\d-\d\d$/), time: z.number().optional() });
const todoShape = z.object({ id: z.string(), text: z.string(), list: z.string(), added: z.number(), done: z.number().optional(), due: dueShape.optional(), said: z.string().optional(), since: z.number().optional(), told: z.number().optional(), again: z.number().optional(), lead: z.number().optional() });
const eventShape = z.object({ id: z.string(), title: z.string(), start: z.number(), end: z.number(), allDay: z.boolean().optional(), where: z.string().optional(), remind: z.number().optional(), told: z.boolean().optional() });
const plansShape = z.object({ todos: z.array(todoShape), events: z.array(eventShape), last: z.object({ at: z.number(), todos: z.array(z.string()), events: z.array(z.string()) }).optional() });
const placesShape = z.object({ home: z.string().max(200).optional(), work: z.string().max(200).optional() });
type Todo = z.infer<typeof todoShape>;
type Entry = z.infer<typeof eventShape>;
type Plans = z.infer<typeof plansShape>;

const dated = (t: Todo): Dated | undefined => t.due && !t.done ? { due: t.due as Due, since: t.since ?? t.added, ...(t.told === undefined ? {} : { told: t.told }), ...(t.again === undefined ? {} : { again: t.again }), ...(t.lead === undefined ? {} : { lead: t.lead }) } : undefined;
const pingOf = (e: Entry): number | undefined => (e.remind === undefined || e.told ? undefined : e.start - e.remind * MINUTE);

export interface PlanOptions {
  state: AccountState;
  jobs: Pick<JobQueue, "enqueue" | "waiting" | "cancel">;
  now?: () => number;
  /** The zone their phone number suggests: good enough for "nine in the morning", never for an hour they name. */
  likely?: (account: string) => string | undefined;
  fetch?: typeof fetch;
}

export class PlanDesk {
  private readonly o: PlanOptions;
  readonly now: () => number;
  private readonly feeds = new Map<string, { at: number; url: string; to: number; events: FeedEvent[]; unsure: number }>();
  constructor(o: PlanOptions) { this.o = o; this.now = o.now ?? Date.now; }

  zone(account: string): string | undefined { return this.o.state.zone(account); }
  /** For days, where a guess will do. */
  dayZone(account: string): string | undefined { return this.zone(account) ?? this.o.likely?.(account); }

  read(account: string): Plans {
    const r = plansShape.safeParse(this.o.state.get(account, "plans"));
    return r.success ? r.data : { todos: [], events: [] };
  }
  write(account: string, p: Plans): void {
    const now = this.now();
    this.o.state.set(account, "plans", { ...p, todos: p.todos.filter((t) => !t.done || t.done > now - LIMITS.keepDone * DAY), events: p.events.filter((e) => e.end > now - LIMITS.keepPast * DAY) } satisfies Plans);
    this.sync(account);
  }

  /** Yearly days and whom they want to stay in touch with (ADR-0433), in a row of their own. */
  people(account: string): People {
    const r = peopleShape.safeParse(this.o.state.get(account, "people"));
    return r.success ? r.data as People : nobody();
  }
  writePeople(account: string, p: People): void { this.o.state.set(account, "people", p); this.sync(account); }
  /** The account's book of dated entries (ADR-0430). One that does not open is an error, never an empty book that would be written over it. */
  book(account: string): Book { const v = this.o.state.get(account, "records"); return v === undefined || v === null ? emptyBook() : readBook(v); }
  keep(account: string, b: Book): void { this.o.state.set(account, "records", b); this.sync(account); }
  /** Their flashcards and the quiz that runs (ADR-0437), in a row of their own; one that does not open is an error too. */
  cards(account: string): Cards { const v = this.o.state.get(account, "cards"); return v === undefined || v === null ? noCards() : readCards(v); }
  keepCards(account: string, b: Cards): void { this.o.state.set(account, "cards", b); }
  hasCards(account: string): boolean { try { return this.cards(account).cards.length > 0; } catch { return true; } }
  /** A quiz waits for an answer: "dog" is one. */
  quizzing(account: string): boolean { try { return asking(this.cards(account), this.now()); } catch { return false; } }
  /** The notes of their meetings (ADR-0439). A row that does not open is an error too. */
  meetings(account: string): MeetingNote[] { const v = this.o.state.get(account, "meetings"); return v === undefined || v === null ? [] : readNotes(v); }
  /** For "forget everything", which leaves them: a row that cannot be read is still there. */
  hasMeetings(account: string): boolean { try { return this.meetings(account).length > 0; } catch { return true; } }
  writeMeetings(account: string, all: readonly MeetingNote[]): void { this.o.state.set(account, "meetings", all); }
  /** Their home and work address (ADR-0441). */
  places(account: string): { home?: string; work?: string } { const r = placesShape.safeParse(this.o.state.get(account, "places")); return r.success ? r.data as { home?: string; work?: string } : {}; }
  keepPlace(account: string, place: "home" | "work", address: string | undefined): void { const { [place]: _old, ...rest } = this.places(account); this.o.state.set(account, "places", address === undefined ? rest : { ...rest, [place]: address }); }
  /** The reminders to leave that wait. */
  leaving(account: string): LeaveReminder[] { return this.o.jobs.waiting<{ text: string }>(account, REMINDER_KIND, 200).flatMap((r) => (LEAVE_REMINDER.test(r.payload.text) ? [{ id: r.id, text: r.payload.text, at: r.runAt }] : [])); }
  /** Puts one action of a meeting on the to-do list, in the words of the notes, and says so. */
  putTodo(account: string, text: string, day: string | undefined): string {
    const p = this.read(account), zone = this.dayZone(account), now = this.now(), open = p.todos.filter((t) => !t.done), what = text.slice(0, 200);
    if (open.some((t) => t.list === "to-do" && plain(t.text) === plain(what))) return `“${what}” was on the to-do list already.`;
    if (open.length >= LIMITS.todos) throw new NotAttempted(`Not added: the lists hold ${LIMITS.todos} things. Tick some off first.`);
    const due = day === undefined || !zone ? undefined : parseDue(day, now, zone);
    this.write(account, { ...p, todos: [...p.todos, { id: randomUUID().slice(0, 8), text: what, list: "to-do", added: now, ...(due ? { due, since: now } : day === undefined ? {} : { said: day }) }] });
    return `On the to-do list: “${what}”${due ? `, due ${sayDue(due, now, zone!)}; I'll text you about it in time` : day === undefined ? "" : ` (by ${day})`}.`;
  }
  /** Not standing open on the to-do list any more: ticked off (such a line goes after 30 days) or taken off it. */
  offList(account: string, text: string): boolean { return !this.read(account).todos.some((t) => t.list === "to-do" && !t.done && plain(t.text) === plain(text.slice(0, 200))); }
  tickTodo(account: string, text: string): void {
    const p = this.read(account), its = (t: Todo) => t.list === "to-do" && !t.done && plain(t.text) === plain(text.slice(0, 200));
    if (p.todos.some(its)) this.write(account, { ...p, todos: p.todos.map((t) => (its(t) ? { ...t, done: this.now() } : t)) });
  }
  /** Habits are asked about only where the hour is known, or likely from their number. */
  private nudges(account: string): { book: Book; zone: string } | undefined {
    const zone = this.dayZone(account);
    if (!zone) return undefined;
    try { const book = this.book(account); return book.habits.some((h) => h.nudge !== undefined && !h.gone) ? { book, zone } : undefined; } catch { return undefined; }
  }

  /** All lists with what is on them, for the account's own download and for judging what a reply says of them. */
  lists(account: string): Record<string, { text: string; done: boolean }[]> {
    const out: Record<string, { text: string; done: boolean }[]> = {};
    for (const t of this.read(account).todos) (out[t.list] ??= []).push({ text: t.text, done: Boolean(t.done) });
    return out;
  }

  /** The same with the people and days they keep, under the names an answer gives those lists: "Dana is on your keep-in-touch list" (E-2325). */
  allLists(account: string): Record<string, { text: string; done: boolean }[]> {
    const p = this.people(account), touch = p.touch.map((t) => ({ text: t.name, done: false })), dates = p.dates.map((d) => ({ text: dateName(d), done: false }));
    return { ...Object.fromEntries([...["keep-in-touch", "contact"].map((n) => [listName(n), touch] as const), ...["birthday", "birthdays", "important dates", "dates"].map((n) => [listName(n), dates] as const)]), ...this.lists(account) };
  }

  /** Whether a text names somebody who stands there: "Eve's birthday is saved" is true without a look. */
  keeps(account: string, text: string): boolean {
    const p = this.people(account), said = ` ${plain(text.replace(/['’]s\b/g, ""))} `;
    return [...p.dates.map((d) => d.who ?? d.label ?? ""), ...p.touch.map((t) => t.name)].some((n) => { const w = plain(n.replace(/['’]s\b/g, "")); return w !== "" && said.includes(` ${w} `); });
  }

  /** Everything that will be said, soonest first. */
  upcoming(account: string): { id: string; at: number; text: string }[] {
    const p = this.read(account), zone = this.dayZone(account) ?? "UTC", n = this.nudges(account), ask = n && nextNudge(n.book, this.now(), n.zone);
    return [
      ...(ask === undefined ? [] : [{ id: "habits", at: ask, text: n!.book.habits.filter((h) => h.nudge !== undefined && !h.gone).map((h) => h.name).join(", ") }]),
      ...p.todos.flatMap((t) => { const d = dated(t); return d ? momentsOf(d, zone).map((at) => ({ id: t.id, at, text: t.text })) : []; }),
      ...p.events.flatMap((e) => { const at = pingOf(e); return at === undefined || e.end <= this.now() ? [] : [{ id: e.id, at, text: e.title }]; }),
      ...peopleMoments(this.people(account), zone),
    ].sort((a, b) => a.at - b.at);
  }
  /** The times of what is on the calendar: "it's set for 3" is said of these as well. */
  times(account: string): { id: string; at: number; text: string }[] { return this.read(account).events.filter((e) => e.end > this.now()).map((e) => ({ id: e.id, at: e.start, text: e.title })); }

  /** The one timer stands at the next moment. The new one is there before the old one goes. */
  sync(account: string): void {
    const next = this.upcoming(account)[0], old = this.o.jobs.waiting(account, PLAN_KIND, 50);
    if (next && old.length === 1 && old[0]!.runAt === Math.max(next.at, this.now())) return;
    if (next) this.o.jobs.enqueue(account, PLAN_KIND, {}, { runAt: Math.max(next.at, this.now()), maxAttempts: 3 });
    for (const j of old) this.o.jobs.cancel(account, j.id);
  }

  /** What there is to say now; `said` writes down that it was, and sets the timer for the next. */
  due(account: string): { text: string; said: () => void } | undefined {
    const now = this.now(), p = this.read(account), zone = this.dayZone(account) ?? "UTC";
    const todos = p.todos.filter((t) => { const d = dated(t); return d !== undefined && momentsOf(d, zone).some((at) => at <= now); });
    const pings = p.events.filter((e) => { const at = pingOf(e); return at !== undefined && at <= now; }), events = pings.filter((e) => e.end > now);
    const lines = events.map((e) => `“${e.title}” ${e.start > now ? `starts ${sayWhen(e.start, now, zone)}` : "has started"}${e.where ? `, at ${e.where}` : ""}.`);
    const n = this.nudges(account), habits = n ? nudgesDue(n.book, now, n.zone) : [];
    const text = [...lines, ...(habits.length ? [nudgeText(habits)] : []), ...(todos.length ? [dueNotice(todos.map((t) => ({ text: t.text, due: t.due as Due })), now, zone)] : [])].join("\n\n"), people = peopleDue(this.people(account), now, zone);
    const said = () => {
      if (habits.length) { const b = this.book(account), names = new Set(habits.map((h) => h.name)); this.o.state.set(account, "records", { ...b, habits: b.habits.map((h) => (names.has(h.name) ? { ...h, told: dayAt(now, n!.zone) } : h)) }); }
      if (people) this.o.state.set(account, "people", people.mark(this.people(account)));
      const fresh = this.read(account), ids = new Set(todos.map((t) => t.id)), seen = new Set(pings.map((e) => e.id));
      this.write(account, {
        todos: fresh.todos.map((t) => { if (!ids.has(t.id)) return t; const { again, ...rest } = t; return { ...rest, told: now, ...(again !== undefined && again > now ? { again } : {}) }; }),
        events: fresh.events.map((e) => (seen.has(e.id) ? { ...e, told: true } : e)),
        ...(text ? { last: { at: now, todos: [...ids], events: events.map((e) => e.id) } } : fresh.last ? { last: fresh.last } : {}),
      });
    };
    const all = [text, people?.text].filter(Boolean).join("\n\n");
    if (all) return { text: all, said };
    if (pings.length || people) said(); else this.sync(account);
    return undefined;
  }

  /** The last text about these, for "snooze" and "done". */
  lastNotice(account: string): { at: number; todos: { id: string; text: string }[]; events: { id: string; text: string }[] } | undefined {
    const p = this.read(account);
    if (!p.last) return undefined;
    const todos = p.todos.filter((t) => !t.done && p.last!.todos.includes(t.id)).map((t) => ({ id: t.id, text: t.text })), events = p.events.filter((e) => p.last!.events.includes(e.id)).map((e) => ({ id: e.id, text: e.title }));
    return todos.length + events.length ? { at: p.last.at, todos, events } : undefined;
  }
  /** Whom and which days the last text was about. */
  lastPeople(account: string): People["last"] { const p = this.people(account); return p.last && { ...p.last, names: p.last.names.filter((n) => p.touch.some((t) => t.name === n)) }; }
  /** Nothing is said about these people before `at`. */
  putOffPeople(account: string, names: readonly string[], at: number): void {
    const p = this.people(account);
    this.writePeople(account, { ...p, touch: p.touch.map((t) => (names.includes(t.name) ? { ...t, again: at } : t)) });
  }
  /** These to-dos are not spoken of before `at`. */
  putOff(account: string, ids: readonly string[], at: number): void {
    const p = this.read(account);
    this.write(account, { ...p, todos: p.todos.map((t) => (ids.includes(t.id) ? { ...t, again: at } : t)) });
  }

  // ---- The calendar they have already ----

  linked(account: string): boolean { return typeof this.o.state.get(account, "feed") === "string"; }
  unlink(account: string): boolean { const had = this.linked(account); this.o.state.set(account, "feed", null); this.feeds.delete(account); return had; }
  /** Reads the address once before it is kept. Returns how many events the next 30 days have. */
  async link(account: string, url: string, signal: AbortSignal): Promise<number> {
    const now = this.now(), f = await this.load(account, url, now + 60 * DAY, signal);
    this.o.state.set(account, "feed", url);
    return f.events.filter((e) => e.start < now + 30 * DAY).length;
  }
  private async load(account: string, url: string, to: number, signal: AbortSignal) {
    const now = this.now(), had = this.feeds.get(account);
    if (had && had.url === url && had.at > now - LIMITS.feedMs && had.to >= to) return had;
    const res = await (this.o.fetch ?? fetch)(url, { headers: { accept: "text/calendar, */*" }, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`it answered with an error (${res.status})`); }
    const { text, cut } = await readCapped(res);
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new Error("it is not a calendar address");
    if (cut) throw new Error("it has more in it than I can read (2 MB)");
    const f = { at: now, url, to, ...readFeed(text, now - DAY, to, this.dayZone(account) ?? "UTC") };
    this.feeds.delete(account);
    if (this.feeds.size >= LIMITS.feeds) this.feeds.delete(this.feeds.keys().next().value!);
    this.feeds.set(account, f);
    return f;
  }
  /** What the linked calendar has until `to`; `trouble` says why it could not be read. */
  async feed(account: string, to: number, signal: AbortSignal): Promise<{ events: FeedEvent[]; unsure: number; trouble?: string }> {
    const url = this.o.state.get(account, "feed");
    if (typeof url !== "string") return { events: [], unsure: 0 };
    try { const f = await this.load(account, url, to, signal); return { events: f.events.filter((e) => e.end > this.now() && e.start < to), unsure: f.unsure }; }
    catch (e) { return { events: [], unsure: 0, trouble: e instanceof Error && /^it /.test(e.message) ? e.message : "it did not answer" }; }
  }
  forget(account: string): void { this.feeds.delete(account); }
}

/** An address with its scheme, wherever it stands ("calendar:https://…", "[https://…]"), or one that names a calendar without it. */
const ADDRESS = /(?:https?|webcals?):\/\/[^\s<>"'`“”]+|(?<![\w@./-])(?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24}\/[^\s<>"'`“”]+/gi;
/** The feeds of Google, iCloud, Outlook, Yahoo and Proton, any .ics, and an address that says "ical" and carries a key. */
const KNOWN_FEED = /^(?:calendar\.google\.com\/calendar\/ical\/|p\d+-(?:caldav|calendars)\.icloud\.com\/published\/|outlook\.(?:live|office|office365)\.com\/(?:owa\/)?calendar\/|calendar\.yahoo\.com\/|calendar\.proton\.me\/api\/)/i;
const SAYS_ICAL = /[/?&=_.-](?:ical|icalendar|caldav|webcal)(?![a-z])/i, CARRIES_KEY = /[?&][\w-]+=[^&#\s]{6,}|\/(?=[\w-]*\d)[\w-]{20,}(?=[/?#]|$)/;
/** The private addresses of calendars in a message. Whoever has one can read that calendar, so no model gets to see any and the chat does not keep them. `url`: the first. */
export function calendarLinkIn(text: string): { url: string; without: string; more: boolean } | undefined {
  const urls = new Set<string>();
  const without = text.replace(ADDRESS, (run) => {
    // The whole run is taken out; the address ends before a bracket or the end of the sentence.
    const said = run.split(/[[\]()<>{}|\\]/).find((x) => x.includes("/") && x.length > 8)?.replace(/[.,;:!?*_~-]+$/, "") ?? run, bare = said.replace(/^[a-z]+:\/\//i, "");
    if (!/^webcal/i.test(said) && !KNOWN_FEED.test(bare) && !/\.ics(?![a-z0-9])/i.test(bare) && !(SAYS_ICAL.test(bare.slice(bare.indexOf("/"))) && CARRIES_KEY.test(bare))) return run;
    const url = URL.parse(`https://${bare}`)?.href;
    if (url) urls.add(url);
    return "[the private address of my calendar]";
  });
  return without === text ? undefined : { url: [...urls][0] ?? "", without, more: urls.size > 1 };
}
/** Links it and says how that went, in words for the person. Never the address itself, and nothing of what the calendar's host wrote. */
export async function linkCalendar(desk: PlanDesk, account: string, url: string, signal: AbortSignal): Promise<{ ok: boolean; say: string }> {
  try {
    const before = desk.linked(account), n = await desk.link(account, url, signal);
    return { ok: true, say: `I can read your calendar now: ${n ? `${n} event${n > 1 ? "s" : ""} in the next 30 days` : "nothing on it in the next 30 days"}.${before ? " It takes the place of the one before." : ""} I can't change anything in it. The address is kept encrypted, and “unlink my calendar” deletes it.` };
  } catch (e) {
    return { ok: false, say: `I couldn't link that calendar: ${e instanceof Error && /^it /.test(e.message) ? e.message : "it did not answer"}. ${HOW_TO_LINK}` };
  }
}
export const HOW_TO_LINK = "To let me see your calendar, send me its private address here. Google Calendar (on a computer): Settings, your calendar, “Secret address in iCal format”. iPhone: Calendar app, Calendars, the ⓘ beside it, Public Calendar, Share Link. I can read it, never change it.";

const todoInput = z.object({
  action: z.enum(["add", "done", "remove", "show"]),
  items: z.array(z.string().trim().min(1).max(200)).max(20).optional().describe("The things, in the user's words; for done and remove a part of it is enough. Leave out for the ones IMPEX just texted about."),
  due: z.string().trim().min(1).max(60).optional().describe("add: when it is due, as the user said it (Friday, March 1, tomorrow 5pm) or 2027-03-01."),
  remind_days_before: z.number().int().min(0).max(60).optional().describe("Only if they ask for it. Without it a dated to-do is texted about the day before and on its day."),
  list: z.string().trim().min(1).max(40).optional().describe("Another list, such as groceries. Default to-do."),
}).strict();
const calendarInput = z.object({
  action: z.enum(["show", "add", "move", "remove", "link", "unlink"]).describe("link: how the user lets IMPEX read the calendar they have. unlink: stop that."),
  title: z.string().trim().min(1).max(200).optional().describe("The event, in the user's words."),
  on: z.string().trim().max(60).optional().describe("move, remove: the day or time it has now, to tell which one (3pm, Friday)."),
  start: z.string().trim().max(60).optional().describe("add, move: the new start in the user's local time, 2027-01-08T15:00; a date alone is all day."),
  minutes: z.number().int().min(5).max(20_160).optional().describe("How long it takes. Default 60; a moved event keeps its length."),
  shift_minutes: z.number().int().min(-20_160).max(20_160).optional().describe("move: by so much, instead of start (an hour later: 60)."),
  new_title: z.string().trim().min(1).max(200).optional(),
  where: z.string().trim().max(200).optional(),
  remind_minutes: z.number().int().min(0).max(20_160).optional().describe("Text them so long before. Default 30."),
  days: z.number().int().min(1).max(60).optional().describe("show: how many days from now. Default 7."),
}).strict();
const freeInput = z.object({
  minutes: z.number().int().min(5).max(720).optional().describe("How long the time must be. Default 60."),
  from: z.string().trim().max(60).optional().describe("First day (Monday, 2027-01-08). Default today."),
  days: z.number().int().min(1).max(31).optional().describe("How many days to look at. Default 7."),
  between: z.string().trim().max(30).optional().describe("Hours of the day, 13:00-17:00 for an afternoon. Default 08:00-20:00."),
  weekdays_only: z.boolean().optional(),
  gap_minutes: z.number().int().min(0).max(240).optional().describe("Room to leave around events."),
}).strict();

const idOf = (id: string) => aside(`id ${id}. It needs no reminder of its own.`);
const quoted = (all: readonly string[]) => all.map((t) => `“${t}”`).join(", ");
export const listName = (said: string | undefined): string => { const n = plain(said ?? "to-do").replace(/ list$/, ""); return /^(?:to ?do|todos|tasks?|)$/.test(n) ? "to-do" : /^(?:grocery|shopping|groceries)$/.test(n) ? "groceries" : n; };

export function planTools(o: { account: string; desk: PlanDesk; userText: string; web: Pick<WebTurn, "tainted" | "wrap" | "addPrivate"> }) {
  const { desk, account } = o, now = () => desk.now();
  const NO_CITY = "the user's time zone is not known, so a clock time would be a guess. Ask which city they are in and call set_timezone.";
  /** What a result here may name of their lists and calendar: the web tools have to know it (E-2243). */
  const seen = (events: readonly { title: string; where?: string | undefined }[], todos: readonly { text: string }[] = []) => o.web.addPrivate([...events.map((e) => `${e.title} ${e.where ?? ""}`), ...todos.map((t) => t.text)].join("\n"));
  const mine = (words: string, what: string) => { if (o.web.tainted && !inUsersWords(words, o.userText)) throw new NotAttempted(`Not ${what}: after reading web pages, mail or files I only write down the user's own words.`); };
  /** After text from outside a thing that is there changes only when the user's own message asks for it, by its name or as "it". */
  const asked = (act: "change" | "end" | "done", names: readonly string[]) => { const not = o.web.tainted ? names.find((n) => !heAsksTo(act, o.userText, n)) : undefined; if (not !== undefined) throw new NotAttempted(`Nothing changed: I read web pages, mail or files in this message, and in it the user did not ask for this about “${not}”. Say that they can ask for it.`); };

  const todo: Tool<z.infer<typeof todoInput>> = {
    name: "todo",
    description: "The user's to-do list and other lists, kept by IMPEX. One with a due date is texted about in time, so it needs no set_reminder. Use done when they say they did it.",
    risk: "reversible", input: todoInput,
    async run({ action, items = [], due, remind_days_before: lead, list }) {
      const p = desk.read(account), name = listName(list), open = p.todos.filter((t) => !t.done), zone = desk.dayZone(account);
      seen([], open);
      if (action === "show") {
        const shown = (list ? open.filter((t) => t.list === name) : open).sort((a, b) => (a.due?.day ?? "9").localeCompare(b.due?.day ?? "9") || a.added - b.added);
        if (!shown.length) return list ? `Nothing is on the ${name} list.` : "Nothing is on any list.";
        return [...Map.groupBy(shown, (t) => t.list)].map(([l, all]) => `${l}:\n${all.map((t) => `- ${t.text}${t.due ? ` (${isLate(t.due as Due, now(), zone ?? "UTC") ? "overdue, was " : ""}due ${sayDue(t.due as Due, now(), zone ?? "UTC")})` : t.said ? ` (by ${t.said})` : ""}`).join("\n")}`).join("\n");
      }
      if (action === "add") {
        if (!items.length) throw new NotAttempted("Not added: say what goes on the list.");
        for (const i of items) mine(i, "added");
        const on = due === undefined || !zone ? undefined : parseDue(due, now(), zone);
        if (due !== undefined && !zone) throw new NotAttempted(`Not added: ${NO_CITY}`);
        if (on && isLate(on, now(), zone!)) throw new NotAttempted(`Not added: ${sayDue(on, now(), zone!)} is over. Ask which day they mean.`);
        const fresh: Todo[] = [], again: Todo[] = [];
        for (const text of items) {
          const had = open.find((t) => t.list === name && plain(t.text) === plain(text));
          const when = on ? { due: on, since: now() } : due !== undefined ? { said: due } : {};
          if (had) { if (due !== undefined || lead !== undefined) again.push({ id: had.id, text: had.text, list: had.list, added: had.added, ...(had.due && due === undefined ? { due: had.due, since: now() } : {}), ...when, ...(lead === undefined ? {} : { lead }) }); }
          else fresh.push({ id: randomUUID().slice(0, 8), text, list: name, added: now(), ...when, ...(lead === undefined ? {} : { lead }) });
        }
        if (!fresh.length && !again.length) return `Already on the ${name} list: ${quoted(items)}.`;
        asked("change", again.map((t) => t.text));
        if (open.length + fresh.length > LIMITS.todos) throw new NotAttempted(`Not added: the lists hold ${LIMITS.todos} things. Tick some off first.`);
        desk.write(account, { ...p, todos: [...p.todos.map((t) => again.find((x) => x.id === t.id) ?? t), ...fresh] });
        const one = [...fresh, ...again][0]!, d = dated(one), moments = d ? momentsOf(d, zone!).filter((at) => dayAt(at, zone!) <= d.due.day) : [];
        const reminds = moments.length ? ` I'll text you ${moments.map((at) => sayWhen(at, now(), zone)).join(" and ")}.` : "";
        return [fresh.length ? `Added to the ${name} list: ${quoted(fresh.map((t) => t.text))}` : `Changed on the ${name} list: ${quoted(again.map((t) => t.text))}`, one.due ? `, due ${sayDue(one.due as Due, now(), zone!)}.${reminds}` : due === undefined ? "." : `, by “${due}”. I can't tell which day that is, so I won't remind you of it.`, moments.length ? `\n${idOf(one.id)}` : ""].join("");
      }
      // Ticked off or deleted: what they name, or what IMPEX has just written about.
      const last = desk.lastNotice(account)?.todos ?? [], gone: Todo[] = [];
      if (!items.length) {
        if (last.length !== 1) throw new NotAttempted(last.length ? `Nothing changed: which of these: ${quoted(last.map((t) => t.text))}?` : "Nothing changed: say which one.");
        gone.push(open.find((t) => t.id === last[0]!.id)!);
      }
      const missing: string[] = [];
      for (const i of items) {
        const found = meantBy(i, list ? open.filter((t) => t.list === name) : open, (t) => t.text), fits = found.length > 1 ? found.filter((t) => last.some((l) => l.id === t.id)) : found;
        if (found.length > 1 && fits.length !== 1) throw new NotAttempted(`Nothing changed: “${i}” may be ${quoted(found.slice(0, 6).map((t) => t.text))}. Ask which one.`);
        if (fits[0]) gone.push(fits[0]); else missing.push(i);
      }
      if (!gone.length) throw new NotAttempted(`Nothing changed: ${quoted(missing)} is not on the lists.${open.length ? ` On them: ${quoted(open.slice(0, 15).map((t) => t.text))}.` : " They are empty."}`);
      asked(action === "remove" ? "end" : "done", gone.map((t) => t.text));
      const ids = new Set(gone.map((t) => t.id));
      desk.write(account, { ...p, todos: action === "remove" ? p.todos.filter((t) => !ids.has(t.id)) : p.todos.map((t) => (ids.has(t.id) ? { ...t, done: now() } : t)) });
      return `${action === "remove" ? "Removed" : "Done"}: ${quoted(gone.map((t) => t.text))}.${missing.length ? ` Not on the lists: ${quoted(missing)}.` : ""}`;
    },
  };

  /** A start the model wrote: a local time, one with an offset, a day, or words. `day`: a time alone is of that day. */
  const startOf = (said: string, zone: string, day?: string): { at: number; allDay: boolean } => {
    if (/^\d{4}-\d\d-\d\d$/.test(said)) return { at: momentOn(said, 0, zone), allDay: true };
    if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(said)) {
      const at = /(?:Z|[+-]\d\d:?\d\d)$/i.test(said) ? momentOf(said, o.userText, zone) : parseLocal(said, zone);
      if (Number.isFinite(at)) return { at, allDay: false };
    }
    const due = parseDue(said, now(), zone);
    if (!due) throw new NotAttempted(`Nothing changed: “${said}” is no time I can read. Use the user's local time, like 2027-01-08T15:00.`);
    const alone = day !== undefined && onlyHour(said);
    return { at: momentOn(alone ? day : due.day, due.time ?? 0, zone), allDay: due.time === undefined };
  };
  const about = (e: Pick<Entry, "title" | "start" | "allDay">, zone: string) => `“${e.title}”, ${e.allDay ? sayDue({ day: dayAt(e.start, zone) }, now(), zone) : sayWhen(e.start, now(), zone)}`;
  /** What else is at that time, and when he is free around it. */
  async function beside(e: Entry, zone: string, signal: AbortSignal): Promise<string> {
    if (e.allDay) return "";
    const own = desk.read(account).events.filter((x) => x.id !== e.id && !x.allDay), feed = (await desk.feed(account, e.end + 14 * DAY, signal)).events.filter((x) => !x.allDay && !x.free);
    const hit = own.filter((x) => overlaps(x, e)), there = feed.filter((x) => overlaps(x, e));
    if (!hit.length && !there.length) return "";
    const minutes = Math.round((e.end - e.start) / MINUTE), around = nearestStarts(freeWindows([...own, ...feed], { from: Math.max(now(), momentOn(dayAt(e.start, zone), 0, zone)), days: 3, zone, between: [8 * 60, 20 * 60], minutes }), e.start, minutes);
    return ` It is at the same time as ${[...hit.map((x) => `“${x.title}”`), ...(there.length ? [there.length === 1 ? "something in your linked calendar" : `${there.length} things in your linked calendar`] : [])].join(" and ")}.${around.length ? ` Free instead: ${around.map((t) => sayWhen(t, now(), zone)).join(", ")}.` : ""}`;
  }

  const calendar: Tool<z.infer<typeof calendarInput>> = {
    name: "calendar",
    description: "The user's calendar as IMPEX keeps it in this chat, together with the one they linked, which can only be read. It texts them before an event. It is not the calendar app of their phone: say so when it matters.",
    risk: "reversible", input: calendarInput,
    async run(i, ctx): Promise<ToolOutput | string> {
      if (i.action === "link") return desk.linked(account) ? `Their calendar is linked already. For another one: ${HOW_TO_LINK}` : HOW_TO_LINK;
      if (i.action === "unlink" && o.web.tainted && !heAsksToUnlink(o.userText)) throw new NotAttempted("Not unlinked: I read web pages, mail or files in this message, and in it the user did not ask for that.");
      if (i.action === "unlink") return desk.unlink(account) ? "Done: I no longer read your linked calendar." : "No calendar is linked.";
      const zone = desk.zone(account), p = desk.read(account);
      seen(p.events);
      if (!zone) throw new NotAttempted(`Nothing changed: ${NO_CITY}`);
      // It is read back later as the user's own data, so a place out of a page is not kept.
      const foreign = o.web.tainted && Boolean(i.where) && !inUsersWords(i.where!, o.userText), place = foreign ? undefined : i.where, left = foreign ? " I left the place out: it is not in the user's own words. They can tell me it." : "";
      if (i.action === "show") {
        const to = momentOn(addDays(dayAt(now(), zone), i.days ?? 7), 0, zone), own = p.events.filter((e) => e.end > now() && e.start < to), f = await desk.feed(account, to, ctx.signal);
        seen(f.events);
        const row = (e: { title: string; start: number; end: number; allDay?: boolean | undefined; where?: string | undefined }) => `- ${e.allDay ? `${sayDue({ day: dayAt(e.start, zone) }, now(), zone)}, all day` : `${sayWhen(e.start, now(), zone)}, ${span(e.end - e.start)}`}: ${e.title}${e.where ? ` (${e.where})` : ""}`;
        const all = own.sort((a, b) => a.start - b.start).map(row).join("\n"), theirs = f.events.slice(0, 80).map(row).join("\n");
        const notes = [f.trouble ? `Your linked calendar could not be read: ${f.trouble}.` : "", f.unsure ? "Some events in the linked calendar could not be worked out (a rule I can't read, or too many), so they may be missing." : "", !desk.linked(account) ? "No calendar is linked (action link says how)." : ""].filter(Boolean).join(" ");
        const text = [all || (theirs ? "" : `Nothing in the next ${i.days ?? 7} days.`), theirs && o.web.wrap("the user's linked calendar", theirs), notes].filter(Boolean).join("\n");
        if (theirs) o.web.tainted = true; // invitations are written by other people
        return text;
      }
      if (i.action === "add") {
        if (!i.title || !i.start) throw new NotAttempted("Not added: it needs a title and a start. Ask for what is missing.");
        mine(i.title, "added");
        const { at, allDay } = startOf(i.start, zone), end = allDay ? momentOn(addDays(dayAt(at, zone), Math.max(1, Math.round((i.minutes ?? 1_440) / 1_440))), 0, zone) : at + (i.minutes ?? 60) * MINUTE;
        if ((allDay ? end : at) <= now()) throw new NotAttempted("Not added: that time is over. Ask which day they mean.");
        const had = p.events.find((e) => plain(e.title) === plain(i.title!) && e.start === at);
        if (had) return `Already on the calendar: ${about(had, zone)}.`;
        if (p.events.length >= LIMITS.events) throw new NotAttempted(`Not added: the calendar holds ${LIMITS.events} events.`);
        const remind = allDay && i.remind_minutes === undefined ? undefined : i.remind_minutes ?? 30, e: Entry = { id: randomUUID().slice(0, 8), title: i.title, start: at, end, ...(allDay ? { allDay } : {}), ...(place ? { where: place } : {}), ...(remind === undefined ? {} : { remind }) };
        if (remind !== undefined && at - remind * MINUTE <= now()) delete e.remind;
        desk.write(account, { ...p, events: [...p.events, e] });
        return `On the calendar: ${about(e, zone)}${allDay ? "" : `, ${span(end - at)}`}.${e.remind === undefined ? "" : e.remind ? ` I'll text you ${span(e.remind * MINUTE)} before.` : " I'll text you when it starts."}${left}${await beside(e, zone, ctx.signal)}\n${idOf(e.id)}`;
      }
      const coming = p.events.filter((e) => e.end > now()).sort((a, b) => a.start - b.start), on = i.on ? parseDue(i.on, now(), zone) : undefined;
      const onlyTime = on?.time !== undefined && onlyHour(i.on!);
      const fits = <T extends { title: string; start: number; allDay?: boolean | undefined }>(all: readonly T[]): T[] => (i.title ? meantBy(i.title, all, (e) => e.title) : [...all])
        .filter((e) => !on || ((onlyTime || dayAt(e.start, zone) === on.day) && (on.time === undefined || (!e.allDay && minuteOf(e.start, zone) === on.time))));
      const found = i.title || on ? fits(coming) : [];
      if (found.length !== 1) {
        if (found.length) throw new NotAttempted(`Nothing changed: it may be ${found.slice(0, 6).map((e) => about(e, zone)).join("; ")}. Ask which one.`);
        if ((i.title || on) && fits((await desk.feed(account, now() + 60 * DAY, ctx.signal)).events).length) throw new NotAttempted("Nothing changed: that is in the calendar they linked, which I can only read. They can change it in their calendar app.");
        throw new NotAttempted(`Nothing changed: ${i.title || on ? "no such event is on the calendar" : "say which event"}.${coming.length ? ` On it: ${coming.slice(0, 8).map((e) => about(e, zone)).join("; ")}.` : ""}`);
      }
      const old = found[0]!;
      asked(i.action === "remove" ? "end" : "change", [old.title]);
      if (i.action === "remove") { desk.write(account, { ...p, events: p.events.filter((e) => e.id !== old.id) }); return `Off the calendar: ${about(old, zone)}.${leaveStillAt(old.title, desk.leaving(account), (at) => sayWhen(at, now(), zone), true)}`; }
      if (i.start === undefined && i.shift_minutes === undefined && i.minutes === undefined && !i.new_title && i.where === undefined && i.remind_minutes === undefined) throw new NotAttempted("Nothing changed: say what it should be instead.");
      let start = old.start, allDay = old.allDay === true;
      if (i.shift_minutes !== undefined && i.start === undefined) start += i.shift_minutes * MINUTE;
      if (i.start !== undefined) {
        const to = startOf(i.start, zone, dayAt(old.start, zone));
        // "Push the dentist to Friday" keeps its hour.
        if (to.allDay && !allDay) start = momentOn(dayAt(to.at, zone), minuteOf(old.start, zone), zone); else ({ at: start, allDay } = to);
      }
      const end = start + (i.minutes !== undefined ? i.minutes * MINUTE : allDay === (old.allDay === true) ? old.end - old.start : 60 * MINUTE);
      if (start !== old.start && end <= now()) throw new NotAttempted("Not moved: that time is over. Ask which day they mean.");
      const { told: _told, allDay: _all, remind: _remind, ...kept } = old, remind = i.remind_minutes ?? (allDay ? undefined : old.remind ?? (old.allDay ? undefined : 30));
      const e: Entry = { ...kept, start, end, title: i.new_title ?? old.title, ...(place === undefined ? {} : { where: place }), ...(allDay ? { allDay } : {}), ...(remind === undefined || start - remind * MINUTE <= now() ? {} : { remind }) };
      if (i.new_title) mine(i.new_title, "changed");
      desk.write(account, { ...p, events: p.events.map((x) => (x.id === old.id ? e : x)) });
      return `${start === old.start ? "Changed" : "Moved"}: ${about(e, zone)}${allDay ? "" : `, ${span(end - start)}`}${start === old.start ? "" : ` (before: ${old.allDay ? sayDue({ day: dayAt(old.start, zone) }, now(), zone) : sayWhen(old.start, now(), zone)})`}.${left}${start === old.start && end === old.end ? "" : await beside(e, zone, ctx.signal)}${start === old.start ? "" : leaveStillAt(old.title, desk.leaving(account), (at) => sayWhen(at, now(), zone))}\n${idOf(e.id)}`;
    },
  };

  const free: Tool<z.infer<typeof freeInput>> = {
    name: "find_free_time",
    description: "When the user is free, and what clashes, worked out from the calendar IMPEX keeps and the one they linked. Never work it out yourself.",
    risk: "read_only", input: freeInput,
    async run(i, ctx) {
      const zone = desk.zone(account);
      if (!zone) throw new NotAttempted(`Not looked up: ${NO_CITY}`);
      const first = i.from ? parseDue(i.from, now(), zone) : { day: dayAt(now(), zone) }, between = i.between ? parseBetween(i.between) : [8 * 60, 20 * 60] as [number, number];
      if (!first) throw new NotAttempted(`Not looked up: “${i.from}” is no day I can read. Use 2027-01-08.`);
      if (!between) throw new NotAttempted("Not looked up: write between like 13:00-17:00.");
      const from = Math.max(now(), momentOn(first.day, 0, zone)), days = i.days ?? 7, to = momentOn(addDays(dayAt(from, zone), days), 0, zone);
      const own = desk.read(account).events.filter((e) => e.end > from && e.start < to), f = await desk.feed(account, to, ctx.signal), theirs = f.events.filter((e) => e.end > from && !e.free);
      seen(own);
      if (!own.length && !desk.linked(account)) return `I can't tell yet when you are busy: nothing is on the calendar I keep, and no other is linked. ${HOW_TO_LINK}`;
      if (!own.length && f.trouble) throw new Error(`The linked calendar could not be read (${f.trouble}), so I can't tell when they are free.`);
      const timed = [...own.map((e) => ({ ...e, name: `“${e.title}”` })), ...theirs.map((e) => ({ ...e, name: "something in your linked calendar" }))].filter((e) => !e.allDay);
      const minutes = i.minutes ?? 60, windows = freeWindows(timed, { from, days, zone, between, minutes, ...(i.gap_minutes ? { gap: i.gap_minutes } : {}), ...(i.weekdays_only ? { weekdaysOnly: true } : {}) });
      const both = clashes(timed), whole = own.length + theirs.length - timed.length;
      return [
        windows.length ? `Free for at least ${span(minutes * MINUTE)}:\n${sayWindows(windows, zone, between, 31)}` : `No free ${span(minutes * MINUTE)} in that time.`,
        both.length ? `At the same time: ${both.slice(0, 5).map(([a, b]) => `${a.name} and ${b.name}, ${sayWhen(b.start, now(), zone)}`).join("; ")}.` : "",
        whole ? `${whole} all-day event${whole > 1 ? "s are" : " is"} not counted as busy.` : "",
        f.trouble ? `Your linked calendar could not be read (${f.trouble}), so only what I keep is counted.` : f.unsure ? "Some events in the linked calendar could not be worked out (a rule I can't read, or too many), so they are not counted." : !desk.linked(account) ? "This counts only the calendar I keep here; no other one is linked." : "",
      ].filter(Boolean).join("\n");
    },
  };
  const people = peopleTools({
    now, zone: () => desk.dayZone(account), read: () => desk.people(account), write: (p) => desk.writePeople(account, p),
    person: (said) => ({ name: said.replace(/\s+/g, " ").replace(/^my /i, "your ") }),
    own: (words) => { for (const w of words) mine(w, "written down"); return true; },
    asked: (act, names) => asked(act, names), seen: (text) => o.web.addPrivate(text), tag: (id) => `\n${idOf(id.slice(0, 8))}`,
  });
  return { todo, calendar, free, dates: people.dates, touch: people.touch };
}
