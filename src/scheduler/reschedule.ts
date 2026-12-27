// Snooze, move and shift reminders (ADR-0421, Grok's #252). Moving one took cancel_schedule and then schedule_task with its words
// from memory, and one that had gone off was no longer there to move. Code finds which one is meant; when several fit, it says so.
import { createHash } from "node:crypto";
import { z } from "zod";
import { addDays, dayAt, minuteOf, momentOn, momentSaid, weekdayOf } from "../shared/due.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { meantBy, namesNone } from "../shared/which-one.ts";
import { showsKept } from "../models/private-data.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import type { InboxItem } from "../notify/inbox.ts";
import type { ListStore } from "../memory/lists.ts";
import { nextCron } from "./cron.ts";
import { currentOrigin } from "./origin.ts";
import { describeRepeat, nextRun, type Job, type Schedule } from "./store.ts";
import { localIso, localWhen, localZone, relative } from "./time.ts";
import { reminderWords, shownWords } from "./words.ts";

export const RESCHEDULE = "reschedule_reminder";
const MINUTE = 60_000, DAY = 86_400_000, YEAR = 366 * DAY, TOGETHER = 30 * MINUTE;

/** A reminder that has gone off. */
export interface Came { text: string; at: number; private?: true }
/** Those the inbox has. What is said about to-dos is put off with the to-do (lists.ts), not here. */
export const cameFrom = (items: readonly InboxItem[]): Came[] => items.filter((i) => i.reminder && !IS_DUE_NOTICE.test(i.text)).map((i) => ({ text: i.text, at: Date.parse(i.ts), ...(i.private ? { private: true as const } : {}) }));
export const IS_DUE_NOTICE = /“snooze 3 days”\.$/;

export const rescheduleInput = z.object({
  which: z.string().trim().min(1).max(200).optional().describe("Which one: its words or its id. Leave out for the reminder that just came (\"snooze\", \"remind me again\")."),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("So many minutes from now. A plain \"snooze\" is 10."),
  at: z.string().trim().min(1).max(60).optional().describe("Or when: Michael's local time 2027-01-08T15:00, or his words (Friday, tomorrow morning, 8pm). A day alone keeps its hour."),
  every: z.boolean().optional().describe("true: a repeating one comes at the new time from now on. Without it only its next turn moves."),
}).strict();
type Input = z.infer<typeof rescheduleInput>;

/** When the task has read what others wrote, he must have asked for it himself, by its name or as "it". */
function hisWish(ctx: { tainted?: boolean; said?: string }, names: readonly string[]): void {
  const not = ctx.tainted ? names.find((n) => !heAsksTo("change", ctx.said, n)) : undefined;
  if (not !== undefined) throw new NotAttempted(`Nothing moved: this task read what others wrote, and Michael did not ask for this himself about "${shownWords(not).slice(0, 100)}".`);
}

/** The new moment; `had`: the time it had, and whether it still waits for it. None: a to-do, which comes in the morning. */
export function whenTo(i: Pick<Input, "at" | "in_minutes">, now: number, zone: string, had: { at: number; waits: boolean } | undefined): number {
  // Whole days are the same hour that many days on, also when the clocks change.
  const to = i.in_minutes !== undefined ? (i.in_minutes % 1_440 ? now + i.in_minutes * MINUTE : momentOn(addDays(dayAt(now, zone), i.in_minutes / 1_440), had === undefined ? 9 * 60 : minuteOf(now, zone), zone))
    : i.at === undefined ? undefined : momentSaid(i.at, now, zone, had ? { minutes: minuteOf(had.at, zone), ...(had.waits ? { day: dayAt(had.at, zone) } : {}) } : { minutes: 9 * 60 });
  if (to === undefined) throw new NotAttempted(i.at ? `Nothing moved: "${i.at}" is no time I can read. Use local time, like 2027-01-08T15:00.` : "Nothing moved: say when (at or in_minutes).");
  if (to <= now) throw new NotAttempted(`Nothing moved: ${localWhen(to, zone)} is over. It is now ${localWhen(now, zone)}.`);
  if (to > now + YEAR) throw new NotAttempted("Nothing moved: at most a year ahead.");
  return to;
}

/** A cron schedule at another hour (and weekday, if it names one): only for one hour a day. */
function cronAt(cron: string, at: number, zone: string): string {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/) as [string, string, string, string, string];
  if (!/^\d+$/.test(m) || !/^\d+$/.test(h) || (dom !== "*" && dayAt(at, zone).slice(8) !== dom.padStart(2, "0"))) throw new NotAttempted("Nothing moved: this one does not come once a day or week, so another time for all its turns can't be worked out. Cancel it and set it anew.");
  const minutes = minuteOf(at, zone);
  return `${minutes % 60} ${Math.floor(minutes / 60)} ${dom} ${mon} ${/^(?:\d|[a-z]{3})$/i.test(dow) ? weekdayOf(dayAt(at, zone)) : dow}`;
}

export function rescheduleTool(schedule: Schedule, came: () => readonly Came[] = () => []): Tool<Input> {
  const zone = localZone(), words = (j: Job) => reminderWords(j) ?? j.objective;
  const one = (x: Job | Came) => ("id" in x ? `[${x.id}] ${shownWords(words(x)).slice(0, 100)}, ${localWhen(Date.parse(x.nextRunAt), zone)}` : `"${shownWords(x.text).slice(0, 100)}", which came ${localWhen(x.at, zone)}`);
  const pick = <T extends Job | Came>(found: readonly T[]): T => {
    if (found.length === 1) return found[0]!;
    for (const x of found) if ("id" in x) showsKept(x); else if (x.private) showsKept({ private: true });
    throw new NotAttempted(`Nothing moved: it may be ${found.slice(0, 6).map(one).join("; ")}. Ask which one.`);
  };
  function meant(which: string | undefined, now: number): Job | Came {
    const jobs = schedule.list().filter((j) => !j.trigger), back = came().toSorted((a, b) => b.at - a.at);
    /** One that was put off already waits again: that one moves, and no second one is made. */
    const again = (c: Came): Job | Came => jobs.find((j) => reminderWords(j) === c.text) ?? c;
    if (which && !namesNone(which)) {
      const id = which.replace(/^\[|\]$/g, ""), byId = jobs.find((j) => j.id === id);
      if (byId) return byId;
      const ahead = meantBy(which, jobs, words);
      if (ahead.length) return pick(ahead);
      const old = meantBy(which, back, (c) => c.text).filter((c, i, all) => all.findIndex((x) => x.text === c.text) === i);
      if (old.length) return pick(old);
      showsKept(...jobs);
      throw new NotAttempted(`Nothing moved: nothing about "${which}" is scheduled or came lately.${jobs.length ? ` Scheduled: ${jobs.slice(0, 10).map(one).join("; ")}.` : ""}`);
    }
    const lately = back.filter((c) => c.at > now - DAY);
    if (lately.length) return pick([...new Set(lately.filter((c) => c.at >= lately[0]!.at - TOGETHER).map(again))]);
    const waiting = jobs.filter((j) => reminderWords(j) !== undefined);
    if (waiting.length) return pick(waiting);
    throw new NotAttempted("Nothing moved: no reminder waits, and none came in the last day.");
  }
  return {
    name: RESCHEDULE,
    description: "Snooze or move a reminder or scheduled task in place: the one that just came, one that waits, or the next turn of a repeating one. Never cancel and set it anew for that.",
    risk: "reversible", noReplay: true, keepsText: true, input: rescheduleInput,
    async run(i, ctx) {
      const now = ctx.now(), t = meant(i.which, now);
      hisWish(ctx, ["id" in t ? words(t) : t.text]);
      const had = "id" in t ? Date.parse(t.nextRunAt) : t.at, to = whenTo(i, now, zone, { at: had, waits: "id" in t });
      const say = (at: number) => `${localWhen(at, zone)} (${localIso(at, zone)}, ${relative(at - now)})`;
      showsKept(t);
      if (!("id" in t)) {
        if (i.every) throw new NotAttempted("Nothing moved: that reminder comes once. For a repeating one use schedule_task.");
        const from = currentOrigin();
        const job = schedule.add({ objective: `Remind Michael: ${t.text}`, message: t.text, at: to, repeat: "none", ...(from?.channel === "telegram" ? { chatId: from.chatId } : {}), ...(t.private ? { private: true as const } : {}) });
        return `Snoozed [${job.id}]: I will send "${shownWords(t.text)}" again ${say(to)}.`;
      }
      const repeats = describeRepeat(t) !== "once";
      if (!repeats) {
        if (i.every) throw new NotAttempted("Nothing moved: that one comes once. For a repeating one use schedule_task.");
        if (!schedule.move(t.id, to)) throw new NotAttempted("Nothing moved: it has just run.");
        return `Moved [${t.id}] ${shownWords(words(t)).slice(0, 200)}: now ${say(to)}, before ${localWhen(had, zone)}.`;
      }
      if (!i.every) {
        if (!schedule.move(t.id, to)) throw new NotAttempted("Nothing moved: it has just been cancelled.");
        return `Moved [${t.id}] ${shownWords(words(t)).slice(0, 200)}: this once ${say(to)}, then ${describeRepeat(t)} as before.`;
      }
      const cron = t.cron && cronAt(t.cron, to, zone);
      // From now on: its first turn is the next one at that hour, not days later because he named a day.
      const first = cron ? nextCron(cron, now) : t.repeat === "daily" && !t.everyMs ? nextRun(to - 400 * DAY, "daily", now, undefined, zone)! : to;
      const job = schedule.move(t.id, first, { every: true, ...(cron ? { cron } : {}) });
      if (!job) throw new NotAttempted("Nothing moved: it has just been cancelled.");
      return `Moved [${t.id}] ${shownWords(words(t)).slice(0, 200)}: ${describeRepeat(job)} from ${say(first)}.`;
    },
  };
}

/**
 * The same tool where his lists are: what was said about a to-do is put off with the to-do, so its own later texts wait as well.
 * `lately`: reminders that came here; the newest thing of the two is what "snooze" means.
 */
export function withTodos(tool: Tool<any>, lists: ListStore, schedule: Schedule, lately: () => readonly Came[]): Tool<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (tool.name !== RESCHEDULE) return tool;
  return {
    ...tool,
    async run(i: Input, ctx) {
      const now = ctx.now(), which = i.which && !namesNone(i.which) ? i.which : undefined, told = lists.lastTold(now), newest = Math.max(0, ...lately().map((c) => c.at));
      const jobs = which ? meantBy(which, schedule.list(), (j) => reminderWords(j) ?? j.objective) : [], todos = which ? (jobs.length ? [] : lists.datedAs(which, now)) : told && told.at > newest ? told.items : [];
      if (!todos.length || (which && todos.length > 1)) return tool.run(i, ctx);
      hisWish(ctx, todos.map((t) => t.text));
      const zone = localZone(), at = whenTo(i, now, zone, undefined);
      lists.putOff(todos, at);
      showsKept(...todos);
      return `Put off: ${todos.map((t) => `"${t.text}"`).join(", ")}. I remind him ${localWhen(at, zone)}, not before.`;
    },
  };
}

/** Texts about to-dos that are due go out as reminders do: kept in the schedule until they are handed on, to every channel he has (ADR-0422). */
export function sayDueTodos(lists: Pick<ListStore, "dueNow">, schedule: Schedule, now: number): void {
  const due = lists.dueNow(now);
  if (!due) return;
  // The same id for the same text: if this process ends before it is written down as said, it does not come twice.
  const id = `j_due_${createHash("sha256").update(due.key).digest("hex").slice(0, 16)}`;
  schedule.add({ id, objective: `Remind Michael: ${due.text}`, message: due.text, at: now, repeat: "none", ...(due.private ? { private: true as const } : {}) });
  due.said();
}
