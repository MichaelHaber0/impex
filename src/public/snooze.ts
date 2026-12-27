// "Snooze 20 min", "remind me again tonight", "move my dentist reminder to Friday" (ADR-0421). set_reminder could only make a new
// one: of one that had gone off the model had to write the words again from memory, and of a daily one there was no other time for
// just today. Here code finds which one is meant, among what waits, what came lately and what repeats; when several fit, it asks.
import { z } from "zod";
import { addDays, dayAt, minuteOf, momentOn, momentSaid } from "../shared/due.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { meantBy, namesNone } from "../shared/which-one.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { minutesIn, momentOf, sayWhen, SPAN } from "./clock.ts";
import { aside } from "./closing.ts";
import type { JobQueue } from "./jobs.ts";
import type { PlanDesk } from "./plans.ts";
import { REMINDER_KIND, type ReminderPayload } from "./reminders.ts";
import { ROUTINE_KIND, type WorkDesk } from "./work.ts";

const MINUTE = 60_000, DAY = 86_400_000;
/** "It" is what came last, for a day; what came within half an hour of it may be meant as well. By its words one is found for a month. */
const LATELY = DAY, TOGETHER = 30 * MINUTE, FOUND = 30 * DAY, YEAR = 366 * DAY;
export const BARE_SNOOZE = 10;

const input = z.object({
  about: z.string().trim().min(1).max(200).optional().describe("Which one, in the user's words or by its id. Leave out for the one that just came."),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("So many minutes from now."),
  at: z.string().trim().min(1).max(60).optional().describe("Or when: the user's local time 2027-01-08T15:00, or their words (Friday, tomorrow morning, 8pm)."),
  every: z.boolean().optional().describe("true: a repeating one comes at the new time from now on. Without it only its next time moves."),
}).strict();

type Target = { id: string; text: string; at: number } & ({ kind: "waiting" | "came" | "repeats" | "came-again" } | { kind: "todos" | "people"; ids: string[]; names: string[] });

const ASK = "(?:(?:hey|hi|ok|okay|please|pls|plz|impex|can you|could you|no|not now|not yet)[,.!]? )*";
const SNOOZE = new RegExp(`^${ASK}(?:snooze|remind me again|again|later)(?: (?:it|that|this|(?:the|that|this) (?:reminder|one)))?(?:,? (?:for |in )?(?:(?<span>${SPAN})|(?<days>\\d{1,2}|an?|one|two|three) (?<unit>day|week)s?|(?:until |till |to |at )?(?<until>(?:tomorrow|tonight|noon|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: (?:morning|afternoon|evening|night))?(?: at \\d{1,2}(?::\\d\\d)?(?: ?[ap]\\.?m\\.?)?)?|(?:at )?\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\.?)))?(?: (?:please|pls|plz|thanks|thank you|thx|ty))*[.!]*$`, "i");
/** A message that only puts off what IMPEX has just texted: no model is needed for it. */
export function snoozeFor(text: string): { in_minutes?: number; at?: string } | undefined {
  const m = text.length > 120 ? null : SNOOZE.exec(text.replace(/^\[Voice note\] /, "").trim().replace(/\s+/g, " "));
  if (!m) return undefined;
  const { span, days, unit, until } = m.groups!;
  if (until) return { at: until };
  if (days) { const n = Number(days) || Math.max(1, ["one", "two", "three"].indexOf(days.toLowerCase()) + 1); return { in_minutes: n * (/week/i.test(unit!) ? 7 : 1) * 1_440 }; }
  if (span) { const minutes = Math.round(minutesIn(span)); return minutes >= 1 ? { in_minutes: minutes } : undefined; }
  return /\bsnooze\b/i.test(text) ? { in_minutes: BARE_SNOOZE } : undefined; // "later" and "again" alone may be about anything
}

export interface SnoozeOptions {
  account: string; jobs: Pick<JobQueue, "enqueue" | "waiting" | "move" | "recent">; desk: PlanDesk; work?: Pick<WorkDesk, "repeating" | "move"> | undefined;
  userText: string; tainted: () => boolean; now: () => number; zone: () => string | undefined;
  /** The message waited for a free model since then: "in 20 minutes" counts from there. */
  sentAt?: number;
  /** The message of IMPEX that this one is an inline reply to. */
  quoted?: string | undefined;
  /** Told what a result may name of what they keep here (E-2243). */
  seen?: (text: string) => void;
}

/** What came to the person lately, newest first. */
function came(o: SnoozeOptions): Target[] {
  const since = o.now() - FOUND, routines = o.work?.repeating(o.account) ?? [];
  const last = o.desk.lastNotice(o.account), people = o.desk.lastPeople(o.account);
  return [
    ...o.jobs.recent<ReminderPayload>(o.account, REMINDER_KIND, since).map((r): Target => ({ kind: "came", id: r.id, text: r.payload.text, at: r.at })),
    ...o.jobs.recent<{ id: string }>(o.account, ROUTINE_KIND, since).flatMap((r): Target[] => { const own = routines.find((x) => x.id === r.payload.id && x.say); return own ? [{ kind: "came-again", id: own.id, text: own.text, at: r.at }] : []; }),
    ...(last?.todos.length ? [{ kind: "todos" as const, id: last.todos[0]!.id, ids: last.todos.map((t) => t.id), names: last.todos.map((t) => t.text), text: last.todos.map((t) => t.text).join(", "), at: last.at }] : []),
    ...(last?.events ?? []).map((e): Target => ({ kind: "came", id: e.id, text: e.text, at: last!.at })),
    ...(people?.names.length ? [{ kind: "people" as const, id: people.names[0]!, ids: people.names, names: people.names, text: people.names.join(", "), at: people.at }] : []),
    ...(people?.days ?? []).map((d): Target => ({ kind: "came", id: d, text: d, at: people!.at })),
  ].sort((a, b) => b.at - a.at);
}
/** Something came within the last day that "snooze" can be about. */
export const cameLately = (o: SnoozeOptions): boolean => came(o).some((t) => t.at >= o.now() - LATELY);

export function moveReminderTool(o: SnoozeOptions): Tool<z.infer<typeof input>> {
  const say = (at: number) => sayWhen(at, o.now(), o.zone()), one = (t: Target) => `“${t.text}”${t.kind === "waiting" || t.kind === "repeats" ? `, ${say(t.at)}` : ""}`;
  const waits = (): Target[] => [...o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 200).map((r): Target => ({ kind: "waiting", id: r.id, text: r.payload.text, at: r.runAt })), ...(o.work?.repeating(o.account) ?? []).map((r): Target => ({ kind: "repeats", id: r.id, text: r.text, at: r.at }))];

  function meant(about: string | undefined): Target {
    const waiting = waits(), before = came(o);
    o.seen?.([...waiting, ...before, ...o.desk.read(o.account).todos.filter((t) => !t.done && t.due)].map((t) => t.text).join("\n"));
    const pick = (found: Target[]): Target => {
      if (found.length === 1) return found[0]!;
      throw new NotAttempted(`Nothing moved: it may be ${found.slice(0, 6).map(one).join("; ")}. Ask which one.`);
    };
    /** One that was put off already waits again: that one moves, and no second one is made. */
    const again = (t: Target): Target => (t.kind === "came" ? waiting.find((w) => w.kind === "waiting" && w.text === t.text) ?? t : t);
    if (about) {
      const id = about.toLowerCase().replace(/^id /, ""), byId = /^[0-9a-f]{6,}[0-9a-f-]*$/.test(id) ? waiting.filter((t) => t.id.startsWith(id)) : [];
      if (byId.length) return pick(byId);
      const ahead = meantBy(about, waiting, (t) => t.text);
      if (ahead.length) return pick(ahead);
      const todo = meantBy(about, o.desk.read(o.account).todos.filter((t) => !t.done && t.due), (t) => t.text);
      if (todo.length === 1) return { kind: "todos", id: todo[0]!.id, ids: [todo[0]!.id], names: [todo[0]!.text], text: todo[0]!.text, at: o.now() };
      const back = meantBy(about, before, (t) => t.text).filter((t, i, all) => all.findIndex((x) => x.text === t.text) === i);
      if (back.length) return pick(back);
      if (!namesNone(about)) throw new NotAttempted(`Nothing moved: no reminder about “${about}” waits or came lately.${waiting.length ? ` Waiting: ${waiting.slice(0, 8).map(one).join("; ")}.` : ""}`);
    }
    const lately = before.filter((t) => t.at >= o.now() - LATELY), quoted = o.quoted === undefined ? undefined : lately.find((t) => o.quoted!.includes(t.text));
    if (quoted) return again(quoted);
    if (lately.length) return pick([...new Map(lately.filter((t) => t.at >= lately[0]!.at - TOGETHER).map(again).map((t) => [t.id, t])).values()]);
    if (waiting.length) return pick(waiting);
    throw new NotAttempted("Nothing moved: no reminder waits, and none came lately.");
  }

  /** The new moment. A day alone keeps the hour the reminder had. */
  function when(at: string | undefined, minutes: number | undefined, t: Target): number {
    if (minutes !== undefined) {
      const day = minutes % 1_440 === 0 ? o.desk.dayZone(o.account) : undefined;
      // "3 days" is the same hour three days on, also when the clocks change; a to-do comes in the morning, as it always does.
      return day ? momentOn(addDays(dayAt(o.now(), day), minutes / 1_440), t.kind === "todos" || t.kind === "people" ? 9 * 60 : minuteOf(o.now(), day), day) : (o.sentAt ?? o.now()) + minutes * MINUTE;
    }
    if (!at) throw new NotAttempted("Nothing moved: say when. Ask the user, or for a plain “snooze” use in_minutes 10.");
    const zone = o.zone();
    if (!zone) throw new NotAttempted("Nothing moved: the user's time zone is not known, so a clock time would be a guess. Ask which city they are in and call set_timezone, or use in_minutes.");
    const exact = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/i.test(at) ? momentOf(at, o.userText, zone) : NaN;
    const to = Number.isFinite(exact) ? exact : momentSaid(at, o.now(), zone, t.kind === "todos" || t.kind === "people" ? { minutes: 9 * 60 } : { minutes: minuteOf(t.at, zone), ...(t.kind === "waiting" || t.kind === "repeats" ? { day: dayAt(t.at, zone) } : {}) });
    if (to === undefined) throw new NotAttempted(`Nothing moved: “${at}” is no time I can read. Use the user's local time, like 2027-01-08T15:00.`);
    return to;
  }

  return {
    name: "move_reminder",
    description: "Snooze or move a reminder: the one that just came, one that waits, or the next time of a repeating one. Never set a new one for that.",
    risk: "reversible", noReplay: true, input,
    async run({ about, in_minutes, at, every }) {
      const t = meant(about), not = o.tainted() ? ("names" in t ? t.names : [t.text]).find((n) => !heAsksTo("change", o.userText, n)) : undefined;
      if (not !== undefined) throw new NotAttempted(`Nothing moved: I read web pages, mail or files in this message, and in it the user did not ask for this about “${not}”. Say that they can ask for it.`);
      const to = when(at, in_minutes, t), now = o.now();
      if (to <= now + 5_000) throw new NotAttempted("Nothing moved: that time is over. Pick a later one.");
      if (to > now + YEAR) throw new NotAttempted("Nothing moved: at most a year ahead.");
      const id = (x: string) => aside(`id ${x.slice(0, 8)}, for move_reminder and cancel_reminder.`);
      if (t.kind === "todos" || t.kind === "people") {
        if (t.kind === "todos") o.desk.putOff(o.account, t.ids, to); else o.desk.putOffPeople(o.account, t.names, to);
        return `Put off: “${t.text}”. I'll text you ${say(to)}.\n${id(t.id)}`;
      }
      if (t.kind === "repeats" || (t.kind === "came-again" && every)) {
        const next = o.work!.move(o.account, t.id, to, every === true);
        if (!next) throw new NotAttempted("Nothing moved: that one does not repeat any more.");
        return `Moved: “${t.text}” ${every ? `now comes ${next.words}, next ${say(next.at)}` : `comes ${say(next.at)} this once, then ${next.words} as before`}.\n${aside(`id ${t.id.slice(0, 8)}, for cancel_job.`)}`;
      }
      if (every) throw new NotAttempted("Nothing moved: that reminder comes once. For one that repeats use schedule_job with say.");
      if (t.kind === "waiting") {
        if (!o.jobs.move(o.account, t.id, to)) throw new NotAttempted("Nothing moved: it has just gone off.");
        return `Moved: “${t.text}”, ${say(to)} (before: ${say(t.at)}).\n${id(t.id)}`;
      }
      const made = o.jobs.enqueue(o.account, REMINDER_KIND, { text: t.text } satisfies ReminderPayload, { runAt: to, maxAttempts: 3 });
      return `Snoozed: “${t.text}”, ${say(to)}.\n${id(made)}`;
    },
  };
}
