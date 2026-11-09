import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { REPEATS, type Schedule } from "./store.ts";

export const SCHEDULE_GRANTED = ["list_schedules", "cancel_schedule"] as const; // safe without asking

export function scheduleTools(schedule: Schedule): Tool<any>[] {
  const input = z
    .object({
      objective: z.string().min(3).max(1000).describe("What to do, written as a complete request (it runs later without this conversation)."),
      at: z.string().describe("When to run first, ISO 8601 with time zone, e.g. 2026-11-10T08:00:00+02:00. Use get_datetime first."),
      repeat: z.enum(REPEATS).optional().describe("none (default), hourly, daily or weekly."),
    })
    .strict();

  const scheduleTask: Tool<z.infer<typeof input>> = {
    name: "schedule_task",
    description:
      "Schedule a task for IMPEX to run on its own later (once or repeating); the result is sent to Michael (Telegram, or email when only email is set up). " +
      "Michael is asked to approve each new schedule.",
    risk: "reversible", // not granted: creating future autonomous work always asks
    input,
    async run({ objective, at, repeat = "none" }, ctx) {
      const when = Date.parse(at);
      if (Number.isNaN(when) || !/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at)) throw new Error(`Not a valid ISO 8601 time: ${at}`);
      if (when < ctx.now() - 60_000 && repeat === "none") throw new Error("That time is in the past.");
      const job = schedule.add({ objective, at: when, repeat });
      return `Scheduled [${job.id}] ${repeat === "none" ? "once at" : `${repeat} from`} ${job.nextRunAt}: ${objective}`;
    },
  };

  const listSchedules: Tool<Record<string, never>> = {
    name: "list_schedules",
    description: "List scheduled tasks.",
    risk: "read_only",
    input: z.object({}).strict(),
    async run() {
      const jobs = schedule.list();
      return jobs.length ? jobs.map((j) => `[${j.id}] next ${j.nextRunAt} (${j.repeat}): ${j.objective}`).join("\n") : "No scheduled tasks.";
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

  return [scheduleTask, listSchedules, cancelSchedule];
}
