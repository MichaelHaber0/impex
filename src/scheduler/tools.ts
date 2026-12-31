import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { REPEATS, describeRepeat, type Schedule } from "./store.ts";
import { nextCron, parseCron } from "./cron.ts";
import { checkTriggerUrl, describeTrigger, type Trigger } from "./triggers.ts";
import { checkFolder, FOLDER_MINUTES, folderFrom, lookAtFolder, namedByHim, type FolderPlaces } from "./folder-watch.ts";
import { localIso, localWhen, localZone, parseLocal, relative, wallToInstant, zoneOffsetMin } from "./time.ts";
import { currentOrigin } from "./origin.ts";
import { currentTaskOrigin, nearlySame } from "../brain/initiative.ts";
import { clockMissed } from "../shared/clock-words.ts";
import { showsKept } from "../models/private-data.ts";
import { marksFrom } from "../execution/handover.ts";
import { RESCHEDULE, rescheduleTool, type Came } from "./reschedule.ts";
import { shownWords } from "./words.ts";

export const SCHEDULE_GRANTED = ["list_schedules", "cancel_schedule", RESCHEDULE] as const; // safe without asking
export const SCHEDULE_GROUP = "schedule";
export const SCHEDULE_DESCRIPTION = "reminders, recurring tasks, watches; to-do and grocery lists";

const SMALL_WORDS = new Set("a i to at in on of is it me my he do go be by an or up so we us am pm as if no".split(" "));
/** What tells two short reminders apart although most of their words are the same: "pill 1" and "pill 2", "gate B", "room 12", "Al". Not the time it is for. */
const marks = (text: string): string => [...new Set((text.toLowerCase().replace(/\b\d{1,2}(?::\d\d)? ?[ap]\.?m\b|\bat \d{1,2}(?::\d\d)?\b/g, " ").match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\d/.test(w) || (w.length <= 2 && !SMALL_WORDS.has(w))))].sort().join(" ");
/** The same reminder or task said again; one that differs in a number, a letter or a two-letter name is another (E-2222, GitHub 327). */
const sameAgain = (a: string, b: string): boolean => nearlySame(a, b) && marks(a) === marks(b);
/** An address a model puts where it has none (E-2219): nothing worth watching is there. */
const PLACEHOLDER = /^https?:\/\/(?:[\w-]+\.)*(?:example\.(?:com|org|net)|(?:your|my)-?(?:site|url|page|website)\.\w+)(?:[:/?#]|$)/i;

/** `came`: reminders that have gone off lately, to be put off (reschedule.ts). */
export function scheduleTools(schedule: Schedule, came?: () => readonly Came[], places?: FolderPlaces): Tool<any>[] {
  const input = z
    .object({
      objective: z.string().min(3).max(1000).optional().describe("What to do, written as a complete request (it runs later without this conversation). Not needed for a plain reminder with message."),
      message: z.string().min(1).max(1000).optional().describe('For a plain reminder: the exact words to send, e.g. "Dribble a basketball." They are sent as they are when the time comes, with no model run. Always use it for reminders; use objective only for work that needs tools (a briefing, a report, a check).'),
      in_seconds: z.number().int().min(10).max(31_536_000).optional().describe('For "in N seconds/minutes/hours": the delay in seconds (e.g. 60 for "in 1 minute", 7200 for "in 2 hours"). ALWAYS use this for a relative time, never at.'),
      at: z.string().optional().describe("When to run first, for a clock time: ISO 8601 with the offset, e.g. 2026-11-24T20:30:00-05:00 (copy the 'Local ISO' format from get_datetime). Without an offset it is read as Michael's local time. Not needed with in_seconds. With cron: the day it starts, only when he names one."),
      cron: z.string().max(100).optional().describe("A cron schedule in Michael's local time: minute hour day month weekday, e.g. '0 7 * * *' every day at 7:00, '30 8 * * 1-5' weekdays 8:30, '0 18 * * 0' Sundays 6pm, '0 9 1 * *' the 1st of each month. Use it for anything that repeats on a calendar pattern, without in_seconds: it says when the first run is too."),
      repeat: z.enum(REPEATS).optional().describe("none (default), hourly, daily or weekly."),
      every_minutes: z.number().int().min(5).max(43_200).optional().describe("Repeat every this many minutes instead of `repeat`, e.g. 15 for a frequent check."),
      quiet: z.boolean().optional().describe("true only for a repeating watch: Michael is then messaged only when a run finds something new. Never for a reminder."),
      trigger: z.object({
        kind: z.enum(["web", "feed", "email", "uptime", "folder"]).describe("web: a page changes. feed: an RSS/Atom feed has a new item. email: a new Gmail message matches a search. uptime: a site goes down or comes back. folder: a file arrives in a folder he named."),
        url: z.string().max(500).optional().describe("The page, feed or site (web, feed, uptime)."),
        query: z.string().max(300).optional().describe('A Gmail search for kind email, e.g. "from:acme.com" or "subject:(quote OR pricing) bamboo".'),
        account: z.string().max(200).optional().describe("kind email: which Gmail account to watch (its label or address); default: the default account."),
        contains: z.string().max(100).optional().describe("web: watch only the lines with this text (e.g. a price or product name). feed: only items about this."),
        path: z.string().max(500).optional().describe('kind folder: "Downloads", "Documents/Invoices" or a full path.'),
        pattern: z.string().max(100).optional().describe('kind folder: only such names, e.g. "*.pdf" or "*.jpg, *.png".'),
        event: z.enum(["added", "changed"]).optional().describe("kind folder: added (default), or changed: also when a file there is saved again."),
        settle_s: z.number().int().min(5).max(600).optional(),
        notify_only: z.boolean().optional().describe("true: just tell Michael what happened, without a model run. false (default): run the objective with what happened."),
      }).strict().optional().describe("Run only when something happens (\"when X happens, do Y\"): checked for free by code every every_minutes (default 15; uptime 5, folder 2), and the objective runs only when it fires, with what happened. No time needed."),
    })
    .strict();

  const scheduleTask: Tool<z.infer<typeof input>> = {
    name: "schedule_task",
    description:
      "Schedule a task for IMPEX to run on its own later (once or repeating); the result is sent to Michael in the IMPEX window and via phone notifications. " +
      "Use it for reminders and recurring reports. A reminder reaches him by itself in the IMPEX window and on his phone (as an iMessage when his phone is linked): \"text me\", \"send me an iMessage at 9\" and \"remind me\" are all this tool. A reminder ALWAYS uses message (the words to send) and, for \"in N minutes\", in_seconds. For \"tell me when / if / whenever / as soon as X\" about a web page or price changing, a feed or site posting something new, an email arriving, a file landing in a folder, or a site going down: ALWAYS use trigger (checked free by code, no time needed); quiet=true watches are only for things no trigger can see. Michael is asked to approve each new schedule.",
    risk: "reversible", // not granted: creating future autonomous work always asks
    keepsText: true,
    input,
    async run({ objective: given, message, in_seconds, at, repeat = "none", every_minutes, quiet, cron, trigger }, ctx) {
      if (!given && !message) throw new Error("Give message (the words of a reminder) or objective (what to do).");
      const objective = given ?? `Remind Michael: ${message}`;
      if (trigger) {
        // "When X happens, do Y" (ADR-0066): checked by code, first check now (the baseline).
        // A reminder for ten o'clock became a watch of example.com, and he was told that it was set for ten (E-2219, GitHub 226).
        if (at || in_seconds !== undefined || cron) throw new Error("Not set up: a trigger runs when something happens, and has no time. For a reminder or anything at a time, call again without trigger; to watch something, call again without at, in_seconds and cron.");
        const said = currentTaskOrigin()?.said ?? [];
        if (trigger.url && PLACEHOLDER.test(trigger.url) && !(said.length ? said : [objective]).some((s) => /example|\b(?:your|my)-?(?:site|url|page|website)\./i.test(s))) throw new Error(`Not set up: ${trigger.url} is a placeholder, not a page he named. For a reminder at a time, call again without trigger; to watch a page, use its real address, or ask him for it.`);
        if (trigger.kind === "email") { if (!trigger.query) throw new Error("An email trigger needs a Gmail search (query)."); }
        else if (trigger.kind === "folder") {
          if (!trigger.path) throw new Error("A folder trigger needs path: the folder he named.");
          trigger.path = folderFrom(trigger.path, places);
          if (said.length && !namedByHim(trigger.path, said)) throw new Error(`Not set up: he did not name the folder ${trigger.path}. Ask him which folder to watch.`);
          checkFolder(trigger.path, places);
        }
        else { if (!trigger.url) throw new Error(`A ${trigger.kind} trigger needs a url.`); checkTriggerUrl(trigger.url); }
        const t: Trigger = trigger.kind === "email"
          ? { kind: "email", query: trigger.query!, ...(trigger.account ? { account: trigger.account.trim().toLowerCase() } : {}), ...(trigger.notify_only ? { notifyOnly: true } : {}) }
          : trigger.kind === "folder" ? { kind: "folder", path: trigger.path!, ...(trigger.pattern?.trim() ? { pattern: trigger.pattern.trim() } : {}), ...(trigger.event === "changed" ? { event: "changed" as const } : {}), ...(trigger.settle_s ? { settleS: trigger.settle_s } : {}), ...(trigger.notify_only ? { notifyOnly: true } : {}) }
          : { kind: trigger.kind, url: trigger.url!, ...(trigger.contains && trigger.kind !== "uptime" ? { contains: trigger.contains } : {}), ...(trigger.notify_only ? { notifyOnly: true } : {}) } as Trigger;
        const minutes = every_minutes ?? (t.kind === "uptime" ? 5 : t.kind === "folder" ? FOLDER_MINUTES : 15);
        const same = schedule.list().find((j) => j.trigger && JSON.stringify(j.trigger) === JSON.stringify(t) && sameAgain(j.objective, objective));
        if (same) {
          showsKept(same);
          return `Already set up as [${same.id}]: ${describeTrigger(t)}. Nothing was added.`;
        }
        const from = currentOrigin();
        const job = schedule.add({ objective, at: ctx.now(), repeat: "none", everyMs: minutes * 60_000, trigger: t, ...(from?.channel === "telegram" ? { chatId: from.chatId } : {}), ...marksFrom(ctx) });
        // What is there now is noted now: the first look can be minutes away, and a file that comes until then is news.
        if (t.kind === "folder") schedule.setTriggerState(job.id, (await lookAtFolder(t, {}, ctx.now(), places)).state);
        return `Set up [${job.id}]: ${describeTrigger(t)}, checked every ${minutes} minutes, ${t.notifyOnly ? "I tell Michael" : `I then: ${objective}`}. ${t.kind === "folder" ? "What is there now does not count." : "The first check only takes a baseline."}`;
      }
      if (cron) parseCron(cron); // a bad schedule is refused now, with the reason
      const zone = localZone();
      const now = ctx.now();
      // Both given (a model that worked out the clock time and the delay): fine when they say the same moment, and the
      // clock time wins; two different moments are a mistake it must settle (E-389: this refusal cost a live reminder a retry).
      if (at && in_seconds !== undefined) {
        const clock = parseLocal(at, zone);
        const delay = now + in_seconds * 1000;
        if (Number.isNaN(clock) || Math.abs(clock - delay) > 2 * 60_000) {
          throw new Error(`Give either at (a clock time) or in_seconds (a delay), not both: they name different moments (at is ${Number.isNaN(clock) ? `not a valid time: ${at}` : localIso(clock, zone)}, in_seconds ${in_seconds} from now is ${localIso(delay, zone)}). Keep the one that is right.`);
        }
        in_seconds = undefined;
      }
      const repeating = repeat !== "none" || every_minutes !== undefined || Boolean(cron);
      let when: number;
      // The pattern says when it runs (E-2221, GitHub 288): a delay beside it made "every Monday at 8" run two hours later, on a Friday
      // night. `at` beside it is the day from which on it runs.
      if (cron) {
        const from = at ? parseLocal(at, zone) : now;
        if (Number.isNaN(from)) throw new Error(`Not a valid ISO 8601 time: ${at}`);
        when = nextCron(cron, Math.max(now, from - 60_000));
      }
      else if (in_seconds !== undefined) when = now + in_seconds * 1000;
      else if (at) {
        when = parseLocal(at, zone);
        if (Number.isNaN(when) || !/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(at)) throw new Error(`Not a valid ISO 8601 time: ${at}`);
      }
      else if (repeating) when = now; // "every 15 minutes": starting now
      else throw new Error("Give a time: in_seconds for \"in N minutes\", at for a clock time, or a cron schedule; or a trigger for \"when X happens\" (a page change, a new feed item, an email, a site going down).");
      if (when < now - 60_000 && !repeating) {
        throw new Error(`That time (${localIso(when, zone)}) is in the past; it is now ${localWhen(now, zone)} (${localIso(now, zone)}, Michael's time, ${zone}). Use a time after now, or in_seconds for a delay.`);
      }
      // "Tomorrow at 8am" as 86400 seconds is this time tomorrow (E-2220, GitHub 340).
      if (!at && !cron && every_minutes === undefined && repeat !== "hourly") {
        const his = currentTaskOrigin()?.said[0];
        const missed = clockMissed(his ?? objective.replace(/\b(remind|wake|text|tell|call) (?:michael|him)\b/gi, "$1 me"), when, zone);
        if (missed) {
          const offset = zoneOffsetMin(zone, when) * 60_000, midnight = Math.floor((when + offset) / 86_400_000) * 86_400_000;
          const there = missed.map((m) => wallToInstant(midnight + m * 60_000, zone)).filter((t) => t > now).map((t) => localIso(t, zone));
          throw new Error(`Not scheduled: he named a clock time, and ${in_seconds !== undefined ? `in_seconds ${in_seconds}` : "this call"} would run at ${localWhen(when, zone)}. Call again with at and without in_seconds: ${there.length ? `${there.join(" or ")} if that clock time is the one for this` : "the clock time he named, if it is the one for this"}; ${localIso(when, zone)} if it is something else's (an address, another event) or he meant this moment.`);
        }
      }
      // The same reminder or task again (a model that repeats itself, a retry): the one that exists is enough (ADR-0086).
      const text = message ?? objective;
      const twin = schedule.list().find((j) => !j.trigger && sameAgain(j.message ?? j.objective, text)
        && (repeating ? (j.cron ?? "") === (cron ?? "") && (j.everyMs ?? 0) === (every_minutes ?? 0) * 60_000 && j.repeat === repeat && (Boolean(j.cron) || Boolean(j.everyMs) || j.repeat !== "none")
          : !j.cron && !j.everyMs && j.repeat === "none" && Math.abs(Date.parse(j.nextRunAt) - when) <= 5 * 60_000));
      if (twin) {
        showsKept(twin);
        return `Already scheduled as [${twin.id}] for ${localWhen(Date.parse(twin.nextRunAt), zone)}: ${twin.message ? `"${twin.message}"` : twin.objective.slice(0, 120)}. Nothing was added.`;
      }
      // Asked for in Telegram: it is sent back to that chat when due (Michael, 2026-11-25). From the app: the app.
      const origin = currentOrigin();
      const chatId = origin?.channel === "telegram" ? origin.chatId : undefined;
      // A one-off job always reports: only something that repeats can be a watch. A message is sent as it is, so it is never a watch.
      const job = schedule.add({
        objective, at: when, repeat,
        ...(chatId !== undefined ? { chatId } : {}),
        ...(message ? { message } : {}),
        ...(every_minutes ? { everyMs: every_minutes * 60_000 } : {}),
        ...(quiet && repeating && !message ? { quiet: true } : {}),
        ...(cron ? { cron } : {}),
        ...marksFrom(ctx),
      });
      const how = describeRepeat(job);
      const first = Date.parse(job.nextRunAt);
      return `Scheduled [${job.id}] ${how === "once" ? "once at" : `${how} from`} ${localWhen(first, zone)} (${localIso(first, zone)}, ${relative(first - now)})${job.quiet ? " (watch: reports only what is new)" : ""}: ${message ? `I will send "${message}"` : objective}${chatId !== undefined ? " (I will text it to Michael here in Telegram)" : ""}`;
    },
  };

  const listSchedules: Tool<Record<string, never>> = {
    name: "list_schedules",
    description: "List the scheduled tasks and watches: id, when each next runs, what it does.",
    risk: "read_only",
    input: z.object({}).strict(),
    async run() {
      const jobs = schedule.list();
      showsKept(...jobs);
      const zone = localZone();
      return jobs.length ? jobs.map((j) => `[${j.id}] ${j.trigger ? `${describeTrigger(j.trigger)}, checked ${describeRepeat(j)}` : `next ${localWhen(Date.parse(j.nextRunAt), zone)} (${localIso(Date.parse(j.nextRunAt), zone)}; ${describeRepeat(j)}${j.quiet ? ", watch" : ""})`}: ${j.message ? `send "${shownWords(j.message)}"` : j.objective}`).join("\n") : "No scheduled tasks.";
    },
  };

  const cancelInput = z.object({ id: z.string() }).strict();
  const cancelSchedule: Tool<z.infer<typeof cancelInput>> = {
    name: "cancel_schedule",
    description: "Cancel a scheduled task by id.",
    risk: "reversible",
    input: cancelInput,
    async run({ id }) {
      if (!schedule.cancel(id)) throw new Error(`No scheduled task with id ${id}.`);
      return `Cancelled [${id}].`;
    },
  };

  return [scheduleTask, listSchedules, cancelSchedule, rescheduleTool(schedule, came)].map((t) => ({ ...t, group: SCHEDULE_GROUP }));
}
