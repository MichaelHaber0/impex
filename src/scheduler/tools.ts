import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { REPEATS, describeRepeat, type Schedule } from "./store.ts";
import { nextCron, parseCron } from "./cron.ts";

export const SCHEDULE_GRANTED = ["list_schedules", "cancel_schedule"] as const; // safe without asking
export const SCHEDULE_GROUP = "schedule";
export const SCHEDULE_DESCRIPTION = "reminders, recurring tasks and watches that run later on their own";

export function scheduleTools(schedule: Schedule): Tool<any>[] {
  const input = z
    .object({
      objective: z.string().min(3).max(1000).describe("What to do, written as a complete request (it runs later without this conversation)."),
      at: z.string().optional().describe("When to run first, ISO 8601 with time zone, e.g. 2026-11-10T08:00:00+02:00. Use get_datetime first. Not needed with cron."),
      cron: z.string().max(100).optional().describe("A cron schedule in Michael's local time: minute hour day month weekday, e.g. '0 7 * * *' every day at 7:00, '30 8 * * 1-5' weekdays 8:30, '0 18 * * 0' Sundays 6pm, '0 9 1 * *' the 1st of each month. Use it for anything that repeats on a calendar pattern."),
      repeat: z.enum(REPEATS).optional().describe("none (default), hourly, daily or weekly."),
      every_minutes: z.number().int().min(5).max(43_200).optional().describe("Repeat every this many minutes instead of `repeat`, e.g. 15 for a frequent check."),
      quiet: z.boolean().optional().describe("true only for a repeating watch: Michael is then messaged only when a run finds something new. Never for a reminder."),
    })
    .strict();

  const scheduleTask: Tool<z.infer<typeof input>> = {
    name: "schedule_task",
    description:
      "Schedule a task for IMPEX to run on its own later (once or repeating); the result is sent to Michael on his phone and in the IMPEX window. " +
      "Use it for reminders, recurring reports, and with quiet=true for watches (\"tell me when ...\"). Michael is asked to approve each new schedule.",
    risk: "reversible", // not granted: creating future autonomous work always asks
    input,
    async run({ objective, at, repeat = "none", every_minutes, quiet, cron }, ctx) {
      if (cron) parseCron(cron); // a bad schedule is refused now, with the reason
      if (!at && !cron) throw new Error("Give a time (at) or a cron schedule.");
      const when = at ? Date.parse(at) : nextCron(cron!, ctx.now());
      if (Number.isNaN(when) || (at && !/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at))) throw new Error(`Not a valid ISO 8601 time: ${at}`);
      const repeating = repeat !== "none" || every_minutes !== undefined || Boolean(cron);
      if (when < ctx.now() - 60_000 && !repeating) throw new Error("That time is in the past.");
      // A one-off job always reports: only something that repeats can be a watch.
      const job = schedule.add({ objective, at: when, repeat, ...(every_minutes ? { everyMs: every_minutes * 60_000 } : {}), ...(quiet && repeating ? { quiet: true } : {}), ...(cron ? { cron } : {}) });
      const how = describeRepeat(job);
      return `Scheduled [${job.id}] ${how === "once" ? "once at" : `${how} from`} ${job.nextRunAt}${job.quiet ? " (watch: reports only what is new)" : ""}: ${objective}`;
    },
  };

  const listSchedules: Tool<Record<string, never>> = {
    name: "list_schedules",
    description: "List scheduled tasks.",
    risk: "read_only",
    input: z.object({}).strict(),
    async run() {
      const jobs = schedule.list();
      return jobs.length ? jobs.map((j) => `[${j.id}] next ${j.nextRunAt} (${describeRepeat(j)}${j.quiet ? ", watch" : ""}): ${j.objective}`).join("\n") : "No scheduled tasks.";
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

  return [scheduleTask, listSchedules, cancelSchedule].map((t) => ({ ...t, group: SCHEDULE_GROUP }));
}
