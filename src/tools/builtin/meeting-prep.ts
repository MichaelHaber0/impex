// "Prep me for my 2pm" (E-2323, ADR-0435, Grok's #241): who comes, what was last said with each, what is still open. Everything is
// looked up by plain code in his calendar, contacts, mail, lists and past talks, and every line keeps its day, so a model has nothing
// to guess and only words to find. It reads and changes nothing. The same text can come by itself before a meeting: off until he asks.
import { z } from "zod";
import { addDays, clockWords, dayAt, minuteOf, parseDue, sayDue } from "../../shared/due.ts";
import { localWhen, localZone } from "../../shared/local-time.ts";
import { meantBy, plainWords } from "../../shared/which-one.ts";
import type { PersonTalk } from "../../email/followups.ts";
import type { Contact } from "../../memory/contacts.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";
import { joinLink, plainText, takenBy, type GoogleEvent, type Taken } from "./google-calendar.ts";

const DAY = 86_400_000, MINUTE = 60_000;
/** People looked up one by one, and conversations of each: a day with a big meeting stays cheap for Gmail and for the model. */
const PEOPLE = 6, TALKS = 4;

export interface Guest { name?: string; email?: string; answer?: string }
export interface Meeting {
  id?: string; title: string; start: number; end: number; allDay: boolean; where?: string; link?: string; about?: string;
  /** Undefined: this calendar does not say who comes. */
  guests?: Guest[]; organizer?: string; more?: boolean;
  /** One of a repeating series: the next one is meant. */
  series?: string;
  /** He said no, or it is only a note of where he works. */
  aside?: boolean;
}
export type MeetingSource = (from: number, to: number, signal: AbortSignal) => Promise<Meeting[]>;

export const fromGoogle = (e: GoogleEvent, zone: string): Meeting => {
  const t = takenBy(e, zone), guests = (e.attendees ?? []).filter((a) => !a.self && !/@resource\.calendar\.google\.com$/i.test(a.email ?? "")), link = joinLink(e), about = plainText(e.description, 700), title = plainText(e.summary, 200);
  return {
    id: e.id, title: title || "(no title)", start: t.start, end: t.end, allDay: t.allDay, guests: guests.map((a) => ({ ...(a.displayName ? { name: plainText(a.displayName, 80) } : {}), ...(a.email ? { email: a.email } : {}), ...(a.responseStatus ? { answer: a.responseStatus } : {}) })),
    ...(e.location && e.location !== link ? { where: plainText(e.location, 200) } : {}), ...(link ? { link: link.slice(0, 500) } : {}), ...(about ? { about } : {}),
    ...(e.organizer && !e.organizer.self && (e.organizer.displayName ?? e.organizer.email) ? { organizer: plainText(e.organizer.displayName ?? e.organizer.email, 80) } : {}),
    ...(e.attendeesOmitted ? { more: true } : {}), ...(e.recurringEventId ? { series: e.recurringEventId } : {}),
    ...(["workingLocation", "outOfOffice", "focusTime"].includes(e.eventType ?? "") || e.attendees?.some((a) => a.self && a.responseStatus === "declined") ? { aside: true } : {}),
  };
};
/** From the address of a calendar feed: a title, a time and a place, and nobody's name. */
export const fromFeed = (e: Taken): Meeting => {
  const link = joinLink({ location: e.where ?? "" });
  return { title: plainText(e.title, 200) || "(no title)", start: e.start, end: e.end, allDay: e.allDay, ...(link ? { link } : {}), ...(e.where && e.where !== link ? { where: plainText(e.where, 200) } : {}) };
};

export interface PrepOptions {
  /** Undefined where no calendar is connected. */
  meetings(): MeetingSource | undefined;
  contacts: { list(): Contact[]; resolve(who: string): Contact | undefined; named(who: string): Contact[] };
  /** His conversations with one address; undefined where no mail is connected. */
  talks?: ((email: string, max: number, signal: AbortSignal, budget: { reads: number }) => Promise<{ talks: PersonTalk[]; failed: string[] }>) | undefined;
  todos(): readonly { text: string; list: string; due?: string }[];
  /** Lines of past conversations that hold these words. */
  past?: ((words: string, signal: AbortSignal) => Promise<string[]>) | undefined;
  /** What else is kept about somebody: a birthday that is near, when they last talked. */
  about?: ((c: Contact) => string[]) | undefined;
  now(): number;
}

// --- Which meeting ---

const DAY_SAID = /\b(?:today|tonight|tomorrow|(?:this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) \d{1,2}(?:st|nd|rd|th)?|\d{4}-\d\d-\d\d)\b(?:['’]s)?/i;
const HOUR_SAID = /\b(?:at )?(?:\d{1,2}(?::\d\d)? ?[ap]\.?m\b\.?|\d{1,2}:\d\d|noon|midday)(?:['’]s)?/i;
/** Words around the name of a meeting that name none. */
const AROUND = /\b(?:prep(?:are)?|brief|me|us|for|before|about|next|upcoming|coming|first|meetings?|calls?|events?|appointments?|chat|session|zoom|with|and|the|my|our|an?|this|that|on|in|at|of|it|one|morning|afternoon|evening)\b/gi;

/** The meetings that words name, soonest first: none, one, or several nobody can tell apart. */
export function whichMeeting(said: string, all: readonly Meeting[], now: number, zone: string, names: (m: Meeting) => string): Meeting[] {
  const id = all.filter((m) => m.id !== undefined && m.id === said.trim());
  if (id.length) return id;
  const text = said.trim().slice(0, 200), whole = /^\d{4}-\d\d-\d\d[t ]\d\d:\d\d/i.test(text) ? parseDue(text, now, zone) : undefined;
  const dayWords = DAY_SAID.exec(text)?.[0], hourWords = HOUR_SAID.exec(text)?.[0] ?? /^(?:my |the |at )*(\d{1,2})(?: (?:o['’]?clock|meeting|call|appointment))?$/i.exec(text)?.[1]?.replace(/^/, "at ");
  const day = whole?.day ?? (dayWords ? parseDue(dayWords.replace(/['’]s$/, ""), now, zone)?.day : undefined);
  const time = whole ? whole.time : hourWords ? parseDue(`today ${hourWords.replace(/['’]s$/, "")}`, now, zone)?.time : undefined;
  let left = all.filter((m) => m.end > now || m.start >= now).filter((m) => day === undefined || dayAt(m.start, zone) === day || (m.start < now && day === dayAt(now, zone)));
  if (time !== undefined) {
    const at = left.filter((m) => !m.allDay && minuteOf(m.start, zone) === time), over = left.filter((m) => !m.allDay && minuteOf(m.start, zone) < time && minuteOf(m.start, zone) + (m.end - m.start) / MINUTE > time);
    left = at.length ? at : over;
    if (day === undefined && left[0]) { const first = dayAt(left[0].start, zone); left = left.filter((m) => dayAt(m.start, zone) === first); }
  }
  const rest = whole ? "" : text.replace(dayWords ?? "", " ").replace(HOUR_SAID, " ").trim().replace(/^(?:my |the |at )*\d{1,2}(?: o['’]?clock)?$/i, "");
  const words = plainWords(rest.replace(AROUND, " "));
  if (words) left = meantBy(words, left, (m) => `${m.title} ${names(m)}`);
  // Only its place in the day, or nothing at all: the next one he meets somebody in.
  else if (day === undefined && time === undefined) {
    const timed = left.filter((m) => !m.allDay && !m.aside && m.start >= now - 10 * MINUTE);
    left = [timed.find((m) => m.guests?.length || names(m)) ?? timed[0]].filter((m) => m !== undefined);
  } else if (left.length > 1) { const timed = left.filter((m) => !m.allDay && !m.aside); if (timed.length) left = timed; }
  // A weekly meeting stands there several times: its next one is meant.
  const seen = new Set<string>();
  return left.filter((m) => { if (!m.series) return true; if (seen.has(m.series)) return false; seen.add(m.series); return true; });
}

// --- Who comes ---

interface Known { shown: string; email?: string; contact?: Contact; answer?: string; /** Somebody of that name is there, with another address. */ other?: string }

const ANSWERS: Record<string, string> = { accepted: "said yes", declined: "said no", tentative: "maybe" };
const words = (t: string): Set<string> => new Set(plainWords(t).split(" "));
const FREE_MAIL = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|web|mail|comcast|verizon|att)\./i;

export function createMeetingPrep(o: PrepOptions) {
  /** His contacts a text names: by the whole name, or by a first name only one person has. */
  const namedIn = (text: string): Contact[] => {
    const has = words(text), people = o.contacts.list().filter((c) => c.kind === "person");
    const full = people.filter((c) => { const own = plainWords(c.name).split(" ").filter(Boolean); return own.length > 1 && own.every((w) => has.has(w)); });
    const first = new Map<string, Contact[]>();
    for (const c of people) { const f = plainWords(c.name).split(" ")[0]!; if (f.length > 2 && has.has(f)) first.set(f, [...(first.get(f) ?? []), c]); }
    return [...new Set([...full, ...[...first.values()].filter((l) => l.length === 1).flat()])].slice(0, PEOPLE);
  };
  const know = (g: Guest): Known => {
    // Only the address says who somebody is: whoever sends an invitation picks the name on it.
    const contact = g.email ? o.contacts.resolve(g.email) : undefined, twin = !contact && g.name ? o.contacts.named(g.name)[0] : undefined;
    return { shown: contact?.name ?? g.name ?? g.email ?? "somebody", ...(g.email ? { email: g.email } : {}), ...(contact ? { contact } : {}), ...(g.answer ? { answer: g.answer } : {}), ...(twin ? { other: twin.name } : {}) };
  };
  const ofContact = (c: Contact): Known => ({ shown: c.name, contact: c, ...(c.emails[0] ? { email: c.emails[0] } : {}) });
  /** Everything a meeting can be asked for by, apart from its title. */
  const names = (m: Meeting): string => (m.guests ?? []).map(know).flatMap((k) => [k.shown, k.email?.split("@")[0] ?? "", k.contact?.company ?? "", k.contact?.role ?? "", ...(k.contact?.tags ?? [])])
    .concat(m.guests?.length ? [] : namedIn(m.title).flatMap((c) => [c.name, c.company ?? "", c.role ?? "", ...c.tags])).filter(Boolean).join(" ");

  const date = (t: number, zone: string) => sayDue({ day: dayAt(t, zone) }, o.now(), zone);
  const talkLine = (t: PersonTalk, who: string, zone: string, ids: boolean): string => {
    const first = who.split(" ")[0]!;
    const last = t.last === "him" ? `${ids ? "Michael" : "you"} wrote last${t.bounced ? ", and it came back undelivered" : t.waits ? ", no answer yet" : ""}`
      : `${t.last === "them" ? first : t.last} wrote last${t.ask ? ` and asks: "${t.ask}" ${ids ? "Michael has" : "You have"} not replied` : ""}`;
    return `- Email, ${date(t.at, zone)}, "${t.subject}": ${last}.${ids ? ` [id ${t.id}]` : ""}`;
  };

  async function person(k: Known, zone: string, signal: AbortSignal, budget: { reads: number }, ids: boolean): Promise<string[]> {
    const c = k.contact, lines: string[] = [];
    if (!c) lines.push(k.other ? `- This address is not in the contacts. ${k.other} there has another one.` : "- Not in the contacts.");
    for (const n of (c?.notes ?? []).slice(-3).reverse()) lines.push(`- Note of ${date(Date.parse(n.at), zone)}: ${plainText(n.text, 240)}${n.outside ? " (from outside text)" : ""}`);
    if (c?.lastContact) lines.push(`- Last contact: ${date(Date.parse(c.lastContact.at), zone)} by ${c.lastContact.how}${c.lastContact.about ? `, about ${plainText(c.lastContact.about, 160)}` : ""}`);
    if (c) lines.push(...(o.about?.(c) ?? []).map((l) => `- ${l}`));
    if (o.talks && k.email) {
      const { talks, failed } = await o.talks(k.email, TALKS, signal, budget);
      lines.push(...talks.map((t) => talkLine(t, k.shown, zone, ids)));
      if (failed.length) lines.push(`- The mail of ${failed.join(", ")} could not be looked at.`);
      else if (!talks.length) lines.push("- No emails with this address in the last year.");
    }
    const whole = plainWords(k.shown).split(" ").filter(Boolean);
    if (o.past && whole.length && !k.shown.includes("@")) {
      const said = await o.past(k.shown, signal).catch(() => [] as string[]); // the index of past talks is a help, not the matter
      lines.push(...said.filter((l) => { const has = words(l.replace(/[[\]]/g, "")); return whole.every((w) => has.has(w)); }).slice(0, 2).map((l) => `- Earlier: ${plainText(l, 260)}`));
    }
    const at = c?.company && plainWords(c.company) !== plainWords(k.shown) ? c.company : "", role = [c?.role, at].filter(Boolean).join(", "), answer = ANSWERS[k.answer ?? ""];
    return [`${k.shown}${k.email && ids && k.email !== k.shown ? ` <${k.email}>` : ""}${role || answer ? ` (${[role, answer].filter(Boolean).join("; ")})` : ""}`, ...lines];
  }

  /** Open to-dos that name somebody who comes, their company, or the matter itself. */
  function open(title: string, who: readonly Known[]): string[] {
    const heads = who.flatMap((k) => [plainWords(k.shown.includes("@") ? "" : k.shown).split(" ")[0]!, plainWords(k.contact?.company ?? "").split(" ")[0]!, !k.email || FREE_MAIL.test(k.email.split("@")[1] ?? "") ? "" : plainWords(k.email.split("@")[1]!).split(" ").at(-2) ?? ""]).filter((w) => w.length > 2);
    const matter = plainWords(title.replace(AROUND, " ")).split(" ").filter((w) => w.length > 3);
    return o.todos().filter((t) => { const has = words(t.text), same = matter.filter((w) => has.has(w)).length; return heads.some((h) => has.has(h)) || (same > 0 && same >= Math.min(2, matter.length)); }).slice(0, 8)
      .map((t) => `- ${plainText(t.text, 200)} (${t.list}${t.due ? `, due ${t.due}` : ""})`);
  }

  async function people(known: readonly Known[], title: string, signal: AbortSignal, ids: boolean): Promise<string[]> {
    const zone = localZone(), budget = { reads: 6 }, out: string[] = [];
    for (const k of known.slice(0, PEOPLE)) out.push("", ...await person(k, zone, signal, budget, ids));
    const todo = open(title, known);
    return [...out, ...(todo.length ? ["", "Open to-dos:", ...todo] : [])];
  }

  const when = (m: Meeting, zone: string): string => m.allDay ? `${date(m.start, zone)}, all day` : `${localWhen(m.start, zone)} to ${clockWords(minuteOf(m.end, zone))}`;

  /** One meeting as he can read it. `ids`: with addresses and mail ids, for a model that may go on with them. */
  async function brief(m: Meeting, signal: AbortSignal, ids = true): Promise<string> {
    const zone = localZone(), guests = m.guests ?? [], coming = [...guests].sort((a, b) => Number(a.answer === "declined") - Number(b.answer === "declined"));
    const known = guests.length ? coming.map(know) : namedIn(m.title).map(ofContact);
    const head = [`${m.title}: ${when(m, zone)}`, ...(m.where ? [`Where: ${m.where}`] : []), ...(m.link ? [`Join: ${m.link}`] : []), ...(m.about ? [`What it says: ${m.about}`] : [])];
    if (guests.length > PEOPLE) head.push(`${guests.length}${m.more ? " or more" : ""} people${m.organizer ? `, invited by ${m.organizer}` : ""}; the first ${PEOPLE} follow.`);
    else if (guests.length) head.push(`With: ${known.map((k) => k.shown).join(", ")}${m.more ? " and others" : ""}${m.organizer ? ` (invited by ${m.organizer})` : ""}`);
    else head.push(`${m.guests ? "Nobody is invited in the calendar" : "This calendar does not say who comes"}${known.length ? `; the title names ${known.map((k) => k.shown).join(", ")}` : ""}.`);
    return [...head, ...await people(known, m.title, signal, ids)].join("\n");
  }

  return {
    names, brief, connected: () => o.meetings() !== undefined,
    async forPerson(who: string, signal: AbortSignal): Promise<string> {
      const one = o.contacts.resolve(who), all = one ? [one] : o.contacts.named(who);
      if (all.length > 1) return `Several contacts have that name: ${all.slice(0, 8).map((c) => `${c.name}${c.company ? ` (${c.company})` : ""}`).join(", ")}. Ask Michael which one.`;
      if (!all[0] && !/^\S+@\S+$/.test(who.trim())) return `Nobody called "${who}" is in his contacts. With an email address the emails can be looked up.`;
      return (await people([all[0] ? ofContact(all[0]) : know({ email: who.trim() })], "", signal, true)).join("\n").trim();
    },
    async forEvent(said: string, days: number | undefined, signal: AbortSignal): Promise<string> {
      const source = o.meetings();
      if (!source) return "No calendar is connected (Settings, Connectors: Google Account, or a calendar address), so the meeting can't be looked up. Who is it with? With a name in `person` the notes, emails and to-dos about them can still be put together.";
      const now = o.now(), zone = localZone(), day = DAY_SAID.exec(said)?.[0], far = day ? parseDue(day.replace(/['’]s$/, ""), now, zone)?.day : /^\d{4}-\d\d-\d\d/.exec(said.trim())?.[0];
      const to = Math.max(now + (days ?? 14) * DAY, far && far > addDays(dayAt(now, zone), 13) && far < addDays(dayAt(now, zone), 366) ? Date.parse(`${far}T00:00:00Z`) + 2 * DAY : 0);
      const all = (await source(now, to, signal)).sort((a, b) => a.start - b.start), found = whichMeeting(said, all, now, zone, names);
      if (found.length === 1) return brief(found[0]!, signal);
      const line = (m: Meeting) => `- ${m.title}: ${when(m, zone)}${m.guests?.length ? `, with ${m.guests.slice(0, 4).map((g) => know(g).shown).join(", ")}${m.guests.length > 4 ? ` and ${m.guests.length - 4} more` : ""}` : ""}${m.id ? ` [id ${m.id}]` : ""}`;
      if (found.length) return `${found.length} events fit "${said}". Ask Michael which one he means, do not guess:\n${found.slice(0, 10).map(line).join("\n")}`;
      const near = all.filter((m) => !m.aside).slice(0, 8);
      return `Nothing in his calendar fits "${said}"${near.length ? `. What is there:\n${near.map(line).join("\n")}` : ` in the next ${Math.round((to - now) / DAY)} days.`}`;
    },
    /** Meetings with somebody else that begin within so many minutes. */
    async soon(minutes: number, signal: AbortSignal): Promise<Meeting[]> {
      const source = o.meetings(), now = o.now();
      if (!source) throw new Error("No calendar is connected.");
      return (await source(now, now + minutes * MINUTE, signal)).filter((m) => !m.allDay && !m.aside && m.start > now && m.start <= now + minutes * MINUTE && (m.guests?.length || names(m)));
    },
  };
}
export type MeetingPrep = ReturnType<typeof createMeetingPrep>;

export const MEETINGS_GROUP = "meetings", MEETINGS_DESCRIPTION = "brief before a meeting, notes after";
/** What a scheduled look at the calendar needs to know. */
export interface MeetingCheck { kind: "meetings"; minutes: number }
export const MEETING_BRIEFS = "A brief before each meeting";
/** How often the calendar is looked at for them. */
export const LOOK_MINUTES = 5;

export function meetingPrepTools(prep: MeetingPrep, jobs: { on(minutes: number): void; off(): boolean; note?: string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const input = z.object({
    event: z.string().min(1).max(200).optional().describe('Which one: "next" (default), its time or day ("2pm", "tomorrow 10am"), words of its title, who it is with, or an id'),
    person: z.string().min(1).max(200).optional().describe("Instead of an event: a contact's name or an email address"),
    days: z.number().int().min(1).max(60).optional().describe("How far ahead to look, default 14"),
  }).strict();
  const one: Tool<z.infer<typeof input>> = {
    name: "meeting_prep", group: MEETINGS_GROUP,
    description: "Everything known before one of Michael's meetings: time, place or link, who comes, notes and last emails with each, whose answer is open, open to-dos, earlier talks. Give him the facts with their days, then two or three points to talk about that follow from them; make nothing up, and send nothing.",
    risk: "read_only", untrustedOutput: true, privateOutput: true, input,
    run: ({ event, person, days }, ctx) => (person && !event ? prep.forPerson(person, ctx.signal) : prep.forEvent(event ?? "next", days, ctx.signal)),
  };
  const briefInput = z.object({ minutes: z.number().int().min(0).max(180).describe("How long before, 0 to switch it off") }).strict();
  const brief: Tool<z.infer<typeof briefInput>> = {
    name: "meeting_brief", group: MEETINGS_GROUP,
    description: "Only when Michael asks for it: tell him this brief by itself before every meeting with other people (off by default).",
    risk: "reversible", input: briefInput,
    async run({ minutes }) {
      if (minutes === 0) return jobs.off() ? "Briefs before meetings are off." : "Briefs before meetings were not on.";
      if (minutes < LOOK_MINUTES) throw new NotAttempted(`At least ${LOOK_MINUTES} minutes before, or 0 to switch it off.`);
      if (!prep.connected()) throw new NotAttempted("No calendar is connected (Settings, Connectors), so there is no meeting to tell him about.");
      jobs.on(minutes);
      return `On: he gets the brief about ${minutes} minutes before each meeting with other people.${jobs.note ? ` ${jobs.note}` : ""}`;
    },
  };
  return [one, brief];
}
