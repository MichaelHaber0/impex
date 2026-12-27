import type { Job } from "./store.ts";

/** Older reminders were saved as an objective only ("Remind Michael: Carl"). */
const OLD_REMINDER = /^(?:Remind|Notify) Michael:\s*(.+)$/;
/** The words of a plain reminder, sent as they are; undefined for a job that needs a model run. */
export function reminderWords(job: Pick<Job, "message" | "objective" | "trigger">): string | undefined {
  if (job.trigger) return undefined;
  return job.message?.trim() || OLD_REMINDER.exec(job.objective.trim())?.[1]?.trim() || undefined;
}

/** How what is told about his mails begins (src/email/followups.ts). The first line is IMPEX's own; below it stand names, subjects and sentences that somebody else wrote. */
const QUOTES_MAIL = /^(?:These people wait for an answer from you|You wait for an answer from|You wanted to come back to an email from|Still no answer from|Look again at (?:an email from|your email to))\b/;
/** What a tool may show a model of a reminder without a mark as outside text: of one that quotes a mail only that first line (E-2230). */
export const shownWords = (words: string): string => (QUOTES_MAIL.test(words) ? words.split("\n", 1)[0]!.slice(0, 160).replace(/[:.]$/, "") : words);
