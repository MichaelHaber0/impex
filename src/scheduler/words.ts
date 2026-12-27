import type { Job } from "./store.ts";

/** Older reminders were saved as an objective only ("Remind Michael: Carl"). */
const OLD_REMINDER = /^(?:Remind|Notify) Michael:\s*(.+)$/;
/** The words of a plain reminder, sent as they are; undefined for a job that needs a model run. */
export function reminderWords(job: Pick<Job, "message" | "objective" | "trigger">): string | undefined {
  if (job.trigger) return undefined;
  return job.message?.trim() || OLD_REMINDER.exec(job.objective.trim())?.[1]?.trim() || undefined;
}
