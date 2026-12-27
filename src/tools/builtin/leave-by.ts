// "Remind me when to leave" (ADR-0441, GitHub 336) for both lines: place, way and arithmetic in one call, and a normal reminder whose words are written
// here. Asked of a model it took five tools, the map's text then stood between him and his reminder, and a small model got the time wrong. The way
// comes from the free map (open-map.ts), without live traffic; what is not known is asked for and never guessed.
import { z } from "zod";
import { dayAt, parseDue, momentOn } from "../../shared/due.ts";
import { meantBy, plainWords } from "../../shared/which-one.ts";
import { wantsNone } from "../../shared/leave-words.ts";
import { tagOf } from "../../shared/place-words.ts";
import { minutesSaid, sayDay } from "../../records/book.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool, ToolContext } from "../registry.ts";
import { MAP_CREDIT, travel, type MapDesk } from "./open-map.ts";

const MINUTE = 60_000, LONGEST_S = 12 * 3_600;
export type SavedPlace = "home" | "work";
export interface LeaveEvent { title: string; start: number; allDay?: boolean; where?: string; /** Written by others, in a calendar that is only linked: its title is not shown as IMPEX's own words. */ linked?: boolean }
/** A reminder of this tool that waits. */
export interface LeaveReminder { id: string; text: string; at: number }
export interface LeaveDesk {
  now(ctx: ToolContext): number;
  /** His time zone; undefined where it is not known. */
  zone(): string | undefined;
  /** A time a model wrote with its own offset, or a local one; NaN for anything else. */
  moment(at: string, zone: string): number;
  map: MapDesk; via?(ctx: ToolContext): typeof fetch;
  /** Throws when these words may not go to the map. */
  mayAsk?(...words: string[]): void;
  /** Whether their words ask for a reminder, where the call leaves that open. */
  wants(ctx: ToolContext): boolean;
  /** The task read text of others and these are not the person's own words. */
  strange(words: string, ctx: ToolContext): boolean;
  said(ctx: ToolContext): string;
  places(): Partial<Record<SavedPlace, string>>;
  keep(place: SavedPlace, address: string | undefined): void;
  /** His calendar from now on, for some days; undefined without one. */
  events?(ctx: ToolContext): Promise<readonly LeaveEvent[] | undefined>;
  waiting(): Promise<readonly LeaveReminder[]> | readonly LeaveReminder[];
  cancel(id: string, ctx: ToolContext): Promise<unknown> | void;
  /** Sets the reminder and says so, with its time, in the first line. `linked`: its words hold a title of others. */
  remind(text: string, at: number, ctx: ToolContext, linked: boolean): Promise<string>;
  /** Told what a result shows of what he keeps. */
  seen?(text: string): void;
  /** The whole answer: IMPEX's own words, and what the map says, which others may write. */
  give(own: string, map: string, urls: readonly string[]): string;
}

const place = (what: string) => z.string().trim().min(1).max(200).optional().describe(what);
const input = z.object({
  to: place("Where: an address or a place with its town, or home or work. Leave out with event."),
  about: z.string().trim().min(1).max(80).optional().describe("What for, in their words: the dentist."),
  arrive_at: z.string().trim().max(60).optional().describe("When they have to be there, their local time: 2027-01-08T15:00. Leave out with event."),
  event: z.string().trim().min(1).max(120).optional().describe("Words of an event in their calendar, or its hour (3pm): it gives the time and the place."),
  from: place("Where they start, or home or work. Without it their saved home."),
  mode: z.enum(["driving", "walking", "cycling"]).optional().describe("Default driving."),
  travel_minutes: z.number().int().min(1).max(1_440).optional().describe("Only if they said how long the way takes themselves (also for a train or bus)."),
  buffer_minutes: z.number().int().min(0).max(240).optional().describe("Time to spare. Default 10."),
  remind_minutes_before: z.number().int().min(0).max(720).optional().describe("Remind so long before they have to leave. Default 0."),
  remind: z.boolean().optional().describe("true: they want to be reminded. false: they only ask for the time."),
  home: z.string().trim().max(200).optional().describe("Their home address, when they say it: kept for next time. Empty: forget it."),
  work: z.string().trim().max(200).optional().describe("The same for work."),
}).strict();
export type LeaveInput = z.infer<typeof input>;

const SAVED: ReadonlyArray<[SavedPlace, RegExp]> = [["home", /^(?:from |at )?(?:my |the )?(?:home|house|place|apartment|flat)$/i], ["work", /^(?:from |at )?(?:my |the )?(?:work|office|job|workplace)$/i]];
const HOW = { driving: ["car", "driving"], walking: ["foot", "walking"], cycling: ["bike", "cycling"] } as const;
const ONLINE = /^\s*(?:https?:|www\.)|\b(?:zoom|google meet|teams|webex|online|phone|call)\b/i;
/** "Teams Meeting; 350 5th Ave" and "Call Center Plaza, 5 Main St" have an address all the same. */
const isOnline = (where: string) => ONLINE.test(where) && (/^\s*(?:https?:|www\.)/i.test(where) || !/(?<![\p{L}\p{N}])\d{1,5}\p{L}{0,2} \p{L}{2,}/u.test(where));
/** How long he says the way takes; an hour of the day ("at 3pm") says nothing of it. */
const saidItTakes = (said: string, minutes: number) => { const s = (said.length > 4_000 ? `${said.slice(0, 2_000)}\n${said.slice(-2_000)}` : said).replace(/\b\d{1,2}(?::\d\d)?\s*[ap]\.?m\b\.?|\b\d{1,2}:\d\d\b/gi, " "); return minutesSaid(s, minutes) || (minutes % 15 === 0 && minutes < 60 && /\bquarters?\b/i.test(s)); };
const lasts = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);
const clock = (t: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(t).replace(/\u202f/g, " ");
const oneLine = (t: string, max: number) => t.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
const no = (why: string) => new NotAttempted(why);

export function leaveByTool(desk: LeaveDesk): Tool<LeaveInput> {
  /** An address as it goes to the map. */
  const placeOf = (said: string, ctx: ToolContext): string => {
    const saved = SAVED.find(([, re]) => re.test(said));
    if (saved) {
      const at = desk.places()[saved[0]];
      if (at) desk.seen?.(at);
      if (!at) throw no(`Nothing set: the address of their ${saved[0]} is not known. Ask for it once, then call again and give it as ${saved[0]}, so that it is known next time.`);
      return at;
    }
    if (desk.strange(said, ctx)) throw no(`Nothing set: “${said}” is not in the person's own words, and this task read text of others. Ask where it is.`);
    if (tagOf(said) !== undefined) throw no(`Nothing set: “${said}” is a kind of place, and there are many. Ask for the address or the name with the town.`);
    desk.mayAsk?.(said);
    return said;
  };
  return {
    name: "leave_by",
    description: "When to leave to be somewhere on time, and a reminder for it: looks up the way itself (no find_place or directions before it), takes off the time to spare and sets the reminder. For \"remind me when to leave for the dentist at 3\", \"when should I leave for my 3pm?\". Never work such a time out yourself.",
    risk: "reversible", riskFor: (i) => (i.remind === false && i.home === undefined && i.work === undefined ? "read_only" : "reversible"),
    keepsText: true, timeoutMs: 90_000, untrustedOutput: true, vouchesForUrls: true, input,
    async run(i, ctx) {
      const now = desk.now(ctx), notes: string[] = [];
      for (const k of ["home", "work"] as const) {
        const a = i[k];
        if (a === undefined) continue;
        if (a && desk.strange(a, ctx)) throw no(`Not kept: this task read text of others, and “${a}” is not in the person's own words.`);
        if (a && SAVED.some(([, re]) => re.test(a))) throw no(`Not kept: “${a}” is no address.`);
        desk.keep(k, a || undefined);
        notes.push(a ? `Kept as their ${k}: ${oneLine(a, 200)}.` : `Forgotten: the address of their ${k}.`);
      }
      if (i.to === undefined && i.event === undefined && i.arrive_at === undefined) {
        if (notes.length) return notes.join("\n");
        const p = desk.places();
        throw no(`Nothing set: say where to and when they have to be there.${p.home ? "" : " Their home address is not known either."}`);
      }
      try { return await work(i, ctx, now, notes); } catch (e) {
        if (!notes.length || !(e instanceof NotAttempted)) throw e;
        throw no(`${notes.join(" ")} But no reminder: ${e.message}`);
      }
    },
  };
  async function work(i: LeaveInput, ctx: ToolContext, now: number, notes: readonly string[]): Promise<string> {
    const zone = desk.zone();
    if (!zone) throw no("Nothing set: the user's time zone is not known, so a clock time would be a guess. Ask which city they are in and call set_timezone.");
    const today = dayAt(now, zone);
    let to = i.to, arrive = NaN, title: string | undefined, linked = false, placeOfOthers = false;
    if (i.event !== undefined) {
      const all = (await desk.events?.(ctx))?.filter((e) => !e.allDay && e.start > now);
      if (!all) throw no("Nothing set: there is no calendar to look in. Give to and arrive_at.");
      const named = meantBy(i.event, all, (e) => e.title), at = named.length ? undefined : parseDue(i.event, now, zone);
      const hits = named.length ? named : at?.time === undefined ? [] : all.filter((e) => e.start === momentOn(at.day, at.time!, zone));
      const [e] = [...hits].sort((a, b) => a.start - b.start);
      if (!e || new Set(hits.map((h) => plainWords(h.title))).size > 1) throw no(`Nothing set: ${e ? "more than one event fits" : "no event fits"} “${i.event}”. Coming up: ${all.slice(0, 6).map((x) => `${x.linked ? "something in their linked calendar" : `“${oneLine(x.title, 60)}”`} ${sayDay(dayAt(x.start, zone), today)} at ${clock(x.start, zone)}`).join("; ") || "nothing"}.`);
      title = oneLine(e.title, 80); linked = e.linked === true;
      desk.seen?.(`${e.title}\n${e.where ?? ""}`);
      arrive = e.start;
      if (to === undefined) {
        if (!e.where?.trim() || isOnline(e.where)) throw no(`Nothing set: the calendar gives no place for ${e.linked ? "that event" : `“${title}”`}${e.where ? " (it is online)" : ""}. Ask where it is, then call again with to.`);
        to = oneLine(e.where, 200); placeOfOthers = linked;
      }
    }
    if (i.arrive_at !== undefined) {
      arrive = desk.moment(i.arrive_at, zone);
      if (!Number.isFinite(arrive)) { const d = parseDue(i.arrive_at, now, zone); arrive = d?.time === undefined ? NaN : momentOn(d.day, d.time, zone); }
    }
    if (!Number.isFinite(arrive)) throw no("Nothing set: say when they have to be there (arrive_at, like 2027-01-08T15:00). If they gave no time, ask.");
    if (arrive <= now) throw no(`Nothing set: ${clock(arrive, zone)} ${sayDay(dayAt(arrive, zone), today)} is over.`);
    const mode = i.mode ?? "driving", [by, how] = HOW[mode], spare = i.buffer_minutes ?? 10;
    let minutes: number, way = "", took = "", urls: string[] = [];
    // A title and a place that others wrote do not become IMPEX's own words: the reminder stands in the chat afterwards.
    const label = oneLine(i.about ?? (linked ? (i.event && !desk.strange(i.event, ctx) && parseDue(i.event, now, zone)?.time === undefined ? i.event : `your ${clock(arrive, zone)} event`) : title) ?? "", 80), where = to === undefined ? "" : oneLine(to, 120), savedTo = SAVED.find(([, re]) => re.test(where))?.[0];
    if (i.about && desk.strange(i.about, ctx)) throw no(`Nothing set: “${i.about}” is not in the person's own words, and this task read text of others.`);
    if (i.travel_minutes !== undefined) {
      if (!saidItTakes(desk.said(ctx), i.travel_minutes)) throw no("Nothing set: travel_minutes is only for a time the person said themselves. Leave it out, and the map is asked.");
      if (!label && !where) throw no("Nothing set: say where to.");
      minutes = i.travel_minutes;
      way = `The way takes ${lasts(minutes)}, as they said`;
    } else {
      if (to === undefined) throw no("Nothing set: say where to. If they gave no address, ask.");
      if (i.from === undefined && !desk.places().home) throw no("Nothing set: it is not known where they start. Ask once; if it is their home, give the address as home, so that it is known next time.");
      // An event's place is the calendar's and not the model's: it need not stand in his message.
      const b = i.to === undefined ? to : placeOf(to, ctx), a = placeOf(i.from ?? "home", ctx);
      let r: Awaited<ReturnType<typeof travel>>;
      try { r = await travel(desk.map, { from: a, to: b, by }, ctx.signal, desk.via?.(ctx)); } catch (e) {
        if (ctx.signal.aborted) throw e;
        throw no("Nothing set: the free map does not answer now, so how long the way takes is unknown. Say so and ask for an estimate (then travel_minutes); invent no time.");
      }
      if (!r) throw no("Nothing set: the free map finds no such way, so how long it takes is unknown. Say so and ask for an estimate (then travel_minutes); invent no time.");
      if ("unknown" in r) throw no(`Nothing set: the map does not know “${r.unknown}”, so how long the way takes is unknown. Ask for the address with the town, or for an estimate (then travel_minutes); invent no time.`);
      if (r.seconds > LONGEST_S) throw no(`Nothing set: the map takes these for places ${r.far} apart, so one is probably another place of that name. Ask for the town.`);
      minutes = Math.max(1, Math.ceil(r.seconds / 60 - 0.01));
      way = `${how === "driving" ? "Driving" : how === "walking" ? "Walking" : "Cycling"} takes about ${lasts(minutes)} (${r.far})`;
      took = `The map took the start for ${r.from} and the goal for ${r.to}.`;
      urls = [r.url]; took += `\nTurn by turn, with traffic: ${r.url}\n${MAP_CREDIT}`;
    }
    const leave = arrive - (minutes + spare) * MINUTE, on = sayDay(dayAt(leave, zone), today);
    const told = `${way}${spare ? `, plus ${spare} min to spare` : ""}, to arrive by ${clock(arrive, zone)}${dayAt(arrive, zone) === dayAt(leave, zone) ? "" : ` ${sayDay(dayAt(arrive, zone), today)}`}.${took ? " That is without live traffic." : ""}`;
    const end = (first: string, more = "") => desk.give([first, told, more, ...notes].filter(Boolean).join("\n"), took, urls);
    if (leave <= now + 30_000) throw no(`Nothing set: to arrive by ${clock(arrive, zone)} they would have to leave at ${clock(leave, zone)}${dayAt(leave, zone) === today ? "" : ` ${on}`} (${lasts(minutes)} ${i.travel_minutes === undefined ? how : "on the way"}${spare ? `, ${spare} min to spare` : ""}), and that is ${now - leave < 2 * MINUTE ? "now" : "over"}. Say so, and that they should leave right away.`);
    if (wantsNone(desk.said(ctx)) || !(i.remind ?? desk.wants(ctx))) return end(`Leave at ${clock(leave, zone)} ${on}.`, "No reminder is set, as they only asked for the time.");
    const ahead = i.remind_minutes_before ?? 0, early = leave - ahead * MINUTE > now + 30_000, at = early ? leave - ahead * MINUTE : leave;
    const goal = label && where && !savedTo && !placeOfOthers && plainWords(label) !== plainWords(where) ? `${label} (${where})` : label || (savedTo === "home" ? "home" : savedTo === "work" ? "work" : where);
    const text = `Leave ${ahead && early ? `in ${ahead} min (${clock(leave, zone)})` : "now"} for ${goal}. About ${lasts(minutes)} ${i.travel_minutes === undefined ? how : "on the way"}${spare ? `, plus ${spare} min spare` : ""}, to arrive by ${clock(arrive, zone)}.`;
    // The same goal and the same arrival with other numbers: the new one takes its place.
    const same = (t: string) => plainWords(/ for (.+?)\. About /.exec(t)?.[1] ?? "") === plainWords(goal) && t.endsWith(`to arrive by ${clock(arrive, zone)}.`);
    const before = (await desk.waiting()).filter((w) => same(w.text) && w.at <= arrive && w.at > arrive - 86_400_000 && (w.text !== text || w.at !== at));
    const set = await desk.remind(text, at, ctx, linked);
    for (const w of before) await desk.cancel(w.id, ctx); // only now: where the new one cannot be set, the old one still comes
    return end(set, [before.length ? "It takes the place of the one set before for this." : "", ahead && !early ? `${ahead} minutes before is over already, so it comes when they have to leave.` : ""].filter(Boolean).join(" "));
  }
}

/** After an event has moved: the reminders to leave for it that still stand at the old time. They are not moved by themselves. */
export function leaveStillAt(text: string, waiting: readonly { text: string; at: number }[], say: (at: number) => string, gone = false): string {
  const said = ` ${plainWords(text)} `;
  const old = waiting.filter((w) => { const goal = /^Leave .{1,40}? for (.+?)(?: \([^)]*\))?\. About /.exec(w.text)?.[1]; const name = plainWords(goal ?? "").replace(/^(?:the|my|a|an|our) /, ""); return name.length > 2 && !/^(?:home|work)$/.test(name) && said.includes(` ${name} `); });
  return old.map((w) => `\nThe reminder to leave for it still comes ${say(w.at)}${gone ? ": tell them, and cancel it if they want that." : ", for the old time: tell them, and ask leave_by for a new one if they want it."}`).join("");
}
/** After an event was deleted by its id alone, so that nobody can tell here which reminder was for it (E-2365). No words of the event: others may have written them. */
export const leaveAfterDelete = (waiting: readonly { id: string; at: number }[], say: (at: number) => string): string =>
  (waiting.length ? `\nReminders to leave that still wait: ${waiting.slice(0, 5).map((w) => `${say(w.at)} [id ${w.id}]`).join("; ")}. If one was for this event, tell him, and cancel it if he wants that.` : "");
