// Changing an event in place, free time and clashes in the owner's Google Calendar (ADR-0423, Grok's #331 and #251). Without an
// update, moving a meeting meant deleting it and adding a new one: its guests, their answers, the video link and, of a repeating
// one, every other week went with it. Google allows the change with the sign-in he has (calendar.events).
import { z } from "zod";
import { addDays, clockWords, dayAt, minuteOf, momentOn, onlyHour, parseDue, sayDue } from "../../shared/due.ts";
import { clashes, freeWindows, nearestStarts, overlaps, parseBetween, sayWindows } from "../../shared/free-time.ts";
import { localWhen, localZone, parseLocal } from "../../shared/local-time.ts";
import { readFeed } from "../../shared/ics.ts";
import { alike } from "../../shared/typos.ts";
import { heAsksTo } from "../../shared/asks-change.ts";
import { meantBy } from "../../shared/which-one.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";

const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events", MINUTE = 60_000, DAY = 86_400_000;
export type CalendarApi = (path: string, signal: AbortSignal, init?: RequestInit) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export class CalendarAnswer extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export function calendarApi(token: (signal?: AbortSignal) => Promise<string>, fetchFn = globalThis.fetch): CalendarApi {
  return async (path, signal, init = {}) => {
    const res = await fetchFn(`${EVENTS}${path}`, { ...init, headers: { authorization: `Bearer ${await token(signal)}`, "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    if (res.status === 403) throw new CalendarAnswer(403, "Google Calendar refused: reconnect Google in Settings, Connectors (Google Account, Connect) so the sign-in includes Calendar.");
    if (!res.ok) throw new CalendarAnswer(res.status, `Google Calendar answered HTTP ${res.status}.`);
    return res.json();
  };
}

interface When { dateTime?: string; date?: string; timeZone?: string }
interface Person { email?: string; displayName?: string; self?: boolean; responseStatus?: string }
export interface GoogleEvent {
  id: string; status?: string; summary?: string; location?: string; description?: string; htmlLink?: string; etag?: string; recurringEventId?: string; recurrence?: string[]; start?: When; end?: When;
  attendees?: Person[]; attendeesOmitted?: boolean; organizer?: Person; guestsCanModify?: boolean; transparency?: string; eventType?: string;
  hangoutLink?: string; conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
}

const CALL_LINK = /https:\/\/(?:[\w-]+\.)*(?:zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com|whereby\.com)\/[^\s<>"')\]]+/i;
/** The address to join an event by: the calendar's own, else one of a known service in its place or text. */
export const joinLink = (e: Pick<GoogleEvent, "hangoutLink" | "conferenceData" | "location" | "description">): string | undefined =>
  e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? CALL_LINK.exec(`${e.location ?? ""} ${e.description ?? ""}`.slice(0, 20_000))?.[0];
/** What stands in an event's text, without the marks of a web page. */
export const plainText = (html: string | undefined, max: number): string => { const t = (html ?? "").slice(0, 20_000).replace(/<[^<>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim(); return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t; };
/** An event as the sums here need it. `free`: it does not take his time (shown as free, or he said no). */
export interface Taken { id?: string; title: string; start: number; end: number; allDay: boolean; where?: string; free?: boolean }
export type CalendarSource = (from: number, to: number, signal: AbortSignal) => Promise<{ events: Taken[]; unsure: number }>;

const momentOf = (w: When | undefined, zone: string): number => (w?.dateTime ? Date.parse(w.dateTime) : momentOn(w?.date ?? "", 0, zone));
export const others = (e: GoogleEvent): Person[] => (e.attendees ?? []).filter((a) => !a.self && a.email !== undefined);
export const takenBy = (e: GoogleEvent, zone: string): Taken => ({
  id: e.id, title: e.summary ?? "(no title)", start: momentOf(e.start, zone), end: momentOf(e.end ?? e.start, zone), allDay: e.start?.date !== undefined,
  ...(e.transparency === "transparent" || e.eventType === "workingLocation" || e.attendees?.some((a) => a.self && a.responseStatus === "declined") ? { free: true } : {}),
});

/** Every event between two moments, page by page: a busy month has more than one. */
export async function googleEvents(api: CalendarApi, from: number, to: number, signal: AbortSignal): Promise<GoogleEvent[]> {
  const out: GoogleEvent[] = [];
  let page = "";
  for (let i = 0; i < 10; i++) {
    const data = await api(`?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${new Date(from).toISOString()}&timeMax=${new Date(to).toISOString()}${page && `&pageToken=${encodeURIComponent(page)}`}`, signal);
    out.push(...((data.items ?? []) as GoogleEvent[]).filter((e) => e.status !== "cancelled" && e.start));
    if (!(page = data.nextPageToken ?? "")) break;
  }
  return out;
}
export const googleSource = (api: CalendarApi): CalendarSource => async (from, to, signal) => ({ events: (await googleEvents(api, from, to, signal)).map((e) => takenBy(e, localZone())), unsure: 0 });

/** The same from the address of a calendar feed (IMPEX_CALENDAR_ICS), where Google is not connected. */
export const icsSource = (url: string, fetchFn = globalThis.fetch): CalendarSource => async (from, to, signal) => {
  const res = await fetchFn(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  if (!res.ok) throw new Error(`The calendar address answered HTTP ${res.status}.`);
  return readFeed(await res.text(), from, to, localZone());
};

/** What else stands at that time, and when he is free near it; "" when nothing does. */
export async function clashAt(source: CalendarSource, at: { start: number; end: number; not?: string }, now: number, signal: AbortSignal): Promise<string> {
  const zone = localZone(), from = momentOn(dayAt(at.start, zone), 0, zone);
  const busy = (await source(from, Math.max(at.end, from + 3 * DAY), signal)).events.filter((e) => !e.allDay && !e.free && e.id !== at.not), hit = busy.filter((e) => overlaps(e, at));
  if (!hit.length) return "";
  const minutes = Math.round((at.end - at.start) / MINUTE), free = nearestStarts(freeWindows(busy, { from: Math.max(now, from), days: 3, zone, between: [8 * 60, 20 * 60], minutes }), at.start, minutes);
  return `It is at the same time as ${hit.slice(0, 4).map((e) => `"${e.title}" (${localWhen(e.start, zone)} to ${clockWords(minuteOf(e.end, zone))})`).join(" and ")}.${free.length ? ` Free instead: ${free.map((t) => localWhen(t, zone)).join("; ")}.` : ""}`;
}

const updateInput = z.object({
  id: z.string().min(5).max(300).regex(/^[\w-]+$/).optional().describe("The event's id from google_calendar_events."),
  about: z.string().trim().min(1).max(200).optional().describe('Or words of its title, e.g. "dentist".'),
  on: z.string().trim().max(60).optional().describe("The day or time it has now, to tell which one (Friday, 3pm, 2027-01-08)."),
  start: z.string().trim().max(60).optional().describe("The new start: local time 2027-01-08T16:00, 4pm (the same day), or a day alone (the same hour)."),
  minutes: z.number().int().min(5).max(20_160).optional().describe("The new length. Without it the length stays."),
  shift_minutes: z.number().int().min(-20_160).max(20_160).optional().describe("Move by so much instead of start: an hour later is 60."),
  title: z.string().min(1).max(200).optional(), location: z.string().max(300).optional(), description: z.string().max(4000).optional(),
  attendees: z.array(z.string().email()).max(30).optional().describe("Guests to add; Google emails them."),
  remove_attendees: z.array(z.string().email()).max(30).optional(),
  scope: z.enum(["this", "series"]).optional().describe("Of a repeating event: only this one (default), or every one at the new hour."),
  notify_guests: z.boolean().optional().describe("Needed when it has guests: true emails them the change, false changes it without a word."),
  allow_overlap: z.boolean().optional().describe("true only after he was told of the clash and wants it anyway."),
}).strict();
type Update = z.infer<typeof updateInput>;

export function calendarUpdateTool(api: CalendarApi): Tool<Update> {
  const zone = localZone();
  const line = (e: GoogleEvent) => `"${e.summary ?? "(no title)"}", ${e.start?.date ? `${sayDue({ day: e.start.date }, Date.now(), zone)} (all day)` : localWhen(momentOf(e.start, zone), zone)}`;
  async function find(i: Update, now: number, signal: AbortSignal): Promise<GoogleEvent> {
    if (i.id) return await api(`/${i.id}`, signal).catch((e: unknown) => { throw e instanceof CalendarAnswer && (e.status === 404 || e.status === 410) ? new NotAttempted("Nothing changed: there is no event with that id. Use about with words of its title.") : e; });
    const on = i.on ? parseDue(i.on, now, zone) : undefined;
    if (i.on && !on) throw new NotAttempted(`Nothing changed: "${i.on}" is no day I can read. Use 2027-01-08.`);
    if (!i.about && !on) throw new NotAttempted("Nothing changed: say which event (id, about or on).");
    const from = momentOn(dayAt(now, zone), 0, zone), all = (await googleEvents(api, from, from + 60 * DAY, signal)).filter((e) => momentOf(e.end ?? e.start, zone) > now || (on && dayAt(momentOf(e.start, zone), zone) === on.day));
    const byTitle = i.about ? meantBy(i.about, all, (e) => e.summary ?? "") : all;
    let fits = byTitle.filter((e) => { const t = takenBy(e, zone); return !on || ((onlyHour(i.on!) || dayAt(t.start, zone) === on.day) && (on.time === undefined || (!t.allDay && minuteOf(t.start, zone) === on.time))); });
    // The turns of one repeating event are one event: the next one is meant, unless he named a day.
    if (!i.on && fits.length > 1 && fits[0]!.recurringEventId && fits.every((e) => e.recurringEventId === fits[0]!.recurringEventId)) fits = [fits[0]!];
    if (fits.length === 1) return await api(`/${fits[0]!.id}`, signal);
    if (fits.length) throw new NotAttempted(`Nothing changed: it may be ${fits.slice(0, 8).map((e) => `${line(e)} [id ${e.id}]`).join("; ")}. Ask which one.`);
    const near = alike(i.about ?? "", all.map((e) => e.summary ?? ""), 3);
    throw new NotAttempted(`Nothing changed: no such event in the next 60 days.${byTitle.length ? ` That title is there: ${byTitle.slice(0, 4).map(line).join("; ")}.` : near.length ? ` Closest: ${near.join(", ")}.` : ""}`);
  }
  return {
    name: "google_calendar_update",
    description: "Move or change an event of Michael's Google Calendar in place: time, length, title, place, notes, guests. It keeps its guests, link and the rest. Never delete and add again for that.",
    risk: "reversible",
    riskFor: (i) => (i.notify_guests || i.attendees?.length || i.remove_attendees?.length ? "consequential" : "reversible"),
    noReplay: true, // shift_minutes twice is twice as far
    group: "schedule", untrustedOutput: true, privateOutput: true, input: updateInput,
    async run(i, ctx) {
      const now = ctx.now(), found = await find(i, now, ctx.signal), had = takenBy(found, zone);
      if (ctx.tainted && !heAsksTo("change", ctx.said, had.title)) throw new NotAttempted(`Nothing changed: this task read what others wrote, and Michael did not ask for this himself about "${had.title}".`);
      const moves = i.start !== undefined || i.shift_minutes !== undefined || i.minutes !== undefined;
      if (!moves && !i.title && i.location === undefined && i.description === undefined && !i.attendees?.length && !i.remove_attendees?.length) throw new NotAttempted("Nothing changed: say what it should be instead.");
      const series = i.scope === "series" && found.recurringEventId !== undefined;
      const target: GoogleEvent = series ? await api(`/${found.recurringEventId}`, ctx.signal) : found;
      if (target.organizer && !target.organizer.self && !target.guestsCanModify) {
        const who = target.organizer.displayName ?? target.organizer.email ?? "Somebody else";
        throw new NotAttempted(`Nothing changed: ${who} organizes "${had.title}", so only they can change it. Offer to draft a note that asks them.`);
      }
      const guests = others(target), gone = new Set((i.remove_attendees ?? []).map((a) => a.toLowerCase())), fresh = (i.attendees ?? []).filter((a) => !guests.some((g) => g.email!.toLowerCase() === a.toLowerCase()));
      const unknown = [...gone].filter((a) => !guests.some((g) => g.email!.toLowerCase() === a));
      if (unknown.length) throw new NotAttempted(`Nothing changed: ${unknown.join(", ")} ${unknown.length > 1 ? "are" : "is"} not on the guest list of "${had.title}".${guests.length ? ` On it: ${guests.map((g) => g.email).join(", ")}.` : " It has no guests."}`);
      if (!target.etag) throw new NotAttempted("Nothing changed: Google did not say which version of the event this is, so a change could overwrite somebody else's. Try again.");
      if ((fresh.length || gone.size) && target.attendeesOmitted) throw new NotAttempted("Nothing changed: Google does not show the whole guest list of this event, so a change would drop guests. He can do it in Google Calendar.");

      // The new time, counted in moments; a day alone keeps the hour, an hour alone the day.
      let start = had.start, allDay = had.allDay;
      if (i.start !== undefined) {
        const said = i.start, day = dayAt(had.start, zone);
        if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(said) && Number.isFinite(parseLocal(said, zone))) { start = parseLocal(said, zone); allDay = false; }
        else {
          const due = parseDue(said, now, zone);
          if (!due) throw new NotAttempted(`Nothing changed: "${said}" is no time I can read. Use local time, like 2027-01-08T16:00.`);
          allDay = had.allDay && due.time === undefined;
          start = momentOn(onlyHour(said) ? day : due.day, due.time ?? (allDay ? 0 : minuteOf(had.start, zone)), zone);
        }
      } else if (i.shift_minutes !== undefined) {
        if (had.allDay && i.shift_minutes % 1_440) throw new NotAttempted("Nothing changed: it is all day. Give start with a time.");
        start = had.allDay ? momentOn(addDays(dayAt(had.start, zone), i.shift_minutes / 1_440), 0, zone) : had.start + i.shift_minutes * MINUTE;
      }
      const end = i.minutes !== undefined ? start + i.minutes * MINUTE : allDay && had.allDay ? momentOn(addDays(dayAt(start, zone), Math.max(1, Math.round((had.end - had.start) / DAY))), 0, zone) : had.allDay ? start + 60 * MINUTE : start + (had.end - had.start);
      const moved = start !== had.start || end !== had.end || allDay !== had.allDay;
      if (moved && end <= now) throw new NotAttempted(`Nothing changed: ${localWhen(start, zone)} is over.`);

      const when = (w: When | undefined, at: number, own: string): When | Record<string, unknown> => (allDay ? { date: dayAt(at, zone), dateTime: null, timeZone: null } : { dateTime: new Date(at).toISOString(), timeZone: w?.timeZone ?? own, date: null });
      const body: Record<string, unknown> = {
        ...(i.title ? { summary: i.title } : {}), ...(i.location === undefined ? {} : { location: i.location }), ...(i.description === undefined ? {} : { description: i.description }),
        ...(fresh.length || gone.size ? { attendees: [...(target.attendees ?? []).filter((a) => !a.email || !gone.has(a.email.toLowerCase())), ...fresh.map((email) => ({ email }))] } : {}),
      };
      if (moved && series) {
        if (dayAt(start, zone) !== dayAt(had.start, zone) || allDay || had.allDay) throw new NotAttempted("Nothing changed: for every turn only the hour and the length can change here. Another weekday is set in Google Calendar, or move one turn with scope this.");
        const first = momentOf(target.start, zone), own = target.start?.timeZone ?? zone, at = momentOn(dayAt(first, zone), minuteOf(start, zone), zone);
        Object.assign(body, { start: when(target.start, at, own), end: when(target.end, at + (end - start), own) });
      } else if (moved) Object.assign(body, { start: when(target.start, start, zone), end: when(target.end, end, zone) });
      if (!Object.keys(body).length) return `Nothing to change: ${line(found)} is so already.`;

      const clash = moved && !allDay && !i.allow_overlap ? await clashAt(googleSource(api), { start, end, not: found.id }, now, ctx.signal) : "";
      const told = guests.length + fresh.length;
      if (told && (clash || i.notify_guests === undefined && !fresh.length && !gone.size)) {
        throw new NotAttempted(`Nothing changed yet: "${had.title}" has ${told} guest${told > 1 ? "s" : ""}.${clash ? ` ${clash} Tell Michael before anybody is written to; allow_overlap true if he wants it anyway.` : ""}${i.notify_guests === undefined ? " Call again with notify_guests: true emails them the change, false does not." : ""}`);
      }
      const notify = told > 0 && i.notify_guests !== false;
      const done: GoogleEvent = await api(`/${target.id}?sendUpdates=${notify ? "all" : "none"}`, ctx.signal, { method: "PATCH", body: JSON.stringify(body), headers: { "if-match": target.etag } })
        .catch((e: unknown) => { throw e instanceof CalendarAnswer && e.status === 412 ? new NotAttempted("Nothing changed: the event was changed somewhere else at this moment. Look at it again and repeat the change if it still fits.") : e; });
      const name = i.title ?? had.title, span = Math.round((end - start) / MINUTE);
      const what = moved ? `Moved "${name}"${series ? " (every one)" : found.recurringEventId ? " (only this one)" : ""} from ${had.allDay ? `${dayAt(had.start, zone)} (all day)` : localWhen(had.start, zone)} to ${allDay ? `${dayAt(start, zone)} (all day)` : `${localWhen(start, zone)}, ${span} min`}` : `Changed "${name}"${series ? " (every one)" : ""}: ${Object.keys(body).map((k) => (k === "summary" ? "title" : k === "attendees" ? "guests" : k)).join(", ")}`;
      return `${what} [id ${done.id ?? target.id}].${told ? notify ? ` Google emails ${told === 1 ? "the guest" : `the ${told} guests`}.` : " The guests were not told." : ""}${clash ? ` ${clash}` : ""} ${done.htmlLink ?? ""}`.trim();
    },
  };
}

const freeInput = z.object({
  minutes: z.number().int().min(5).max(720).optional().describe("How long the time must be. Default 60."),
  from: z.string().trim().max(60).optional().describe("First day (Monday, 2027-01-08). Default today."),
  days: z.number().int().min(1).max(60).optional().describe("How many days to look at. Default 7."),
  between: z.string().trim().max(30).optional().describe("Hours of the day, 13:00-17:00 for an afternoon. Default 08:00-20:00."),
  weekdays_only: z.boolean().optional(),
  gap_minutes: z.number().int().min(0).max(240).optional().describe("Room to leave around events."),
}).strict();
/** `source`: his calendar as it is connected now; undefined when none is. */
export function freeSlotsTool(source: () => CalendarSource | undefined): Tool<z.infer<typeof freeInput>> {
  return {
    name: "calendar_free_slots",
    description: "When Michael is free, and which events clash, worked out from his calendar. Never work it out from a list of events.",
    risk: "read_only", group: "schedule", untrustedOutput: true, privateOutput: true, input: freeInput,
    async run(i, ctx) {
      const read = source();
      if (!read) return "No calendar is connected, so I can't tell when he is free. Settings, Connectors: Google Account, Connect.";
      const now = ctx.now(), zone = localZone(), first = i.from ? parseDue(i.from, now, zone) : { day: dayAt(now, zone) }, between = i.between ? parseBetween(i.between) : [8 * 60, 20 * 60] as [number, number];
      if (!first) throw new NotAttempted(`Not looked up: "${i.from}" is no day I can read. Use 2027-01-08.`);
      if (!between) throw new NotAttempted("Not looked up: write between like 13:00-17:00.");
      const from = Math.max(now, momentOn(first.day, 0, zone)), days = i.days ?? 7, minutes = i.minutes ?? 60, to = momentOn(addDays(dayAt(from, zone), days), 0, zone);
      const got = await read(from, to, ctx.signal), all = got.events.filter((e) => e.end > from && e.start < to && !e.free), timed = all.filter((e) => !e.allDay), whole = all.filter((e) => e.allDay);
      const windows = freeWindows(timed, { from, days, zone, between, minutes, ...(i.gap_minutes ? { gap: i.gap_minutes } : {}), ...(i.weekdays_only ? { weekdaysOnly: true } : {}) }), both = clashes(timed);
      return [
        windows.length ? `Free for at least ${minutes} minutes:\n${sayWindows(windows, zone, between, 31)}` : `No free ${minutes} minutes in that time.`,
        both.length ? `At the same time: ${both.slice(0, 8).map(([a, b]) => `"${a.title}" and "${b.title}", ${localWhen(b.start, zone)}`).join("; ")}.` : "",
        whole.length ? `All day, not counted as busy: ${whole.slice(0, 8).map((e) => `"${e.title}" ${dayAt(e.start, zone)}`).join("; ")}.` : "",
        got.unsure ? "Some events could not be worked out (a rule I can't read, or too many), so they may be missing here." : "",
      ].filter(Boolean).join("\n");
    },
  };
}
