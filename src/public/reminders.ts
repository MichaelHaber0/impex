// Reminders for public accounts (ADR-0170): a durable job (kind "reminder") in the account's own queue. When it is due
// the platform's worker writes it into the account's conversation and hands it to the channel's deliver hook, which
// sends only to that account's own chat; no tool here takes a recipient. After web text was read, a reminder must be in
// the user's own words, so a page cannot schedule messages.
import { z } from "zod";
import { localWhen } from "../shared/local-time.ts";
import { wordsHeAllows } from "../shared/forbids.ts";
import type { Tool } from "../tools/registry.ts";
import { inUsersWords } from "./conversation.ts";
import type { JobQueue } from "./jobs.ts";

const ENDS = /\b(?:cancel|delete|remove|stop|clear|drop|end|(?<!\b(?:don't|dont|not|never) )forget|call off|turn off)\b/;
const NO_MORE = /\b(?:(?:don'?t|do not) (?:\w+ ){0,2}?(?:remind|send|text|message|notify|need|want)\b(?! (?:you )?to\b)|no longer|no more|never ?mind)\b/i;
/** Does the message end something? After outside text was read, only such a message cancels a reminder or a job (E-1510). "Don't cancel anything" ends nothing, "don't remind me" does (E-1747). */
export const asksToCancel = (text: string): boolean => NO_MORE.test(text.replace(/[‘’ʼ]/g, "'")) || ENDS.test(wordsHeAllows(text));

export const REMINDER_KIND = "reminder";
export interface ReminderPayload { text: string }
const YEAR = 366 * 86_400_000;

const setInput = z.object({
  text: z.string().trim().min(1).max(300).describe("What to remind the user of, in their words."),
  at: z.iso.datetime({ offset: true }).optional().describe("When, as an ISO time with the user's UTC offset."),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("Or: how many minutes from now."),
}).strict();
const cancelInput = z.object({ id: z.string().min(4).max(40) }).strict();

export function reminderTools(o: { account: string; jobs: Pick<JobQueue, "enqueue" | "waiting" | "cancel">; userText: string; tainted: () => boolean; now: () => number; zone?: () => string | undefined }) {
  const say = (at: number) => { const z = o.zone?.(); return `${new Date(at).toISOString()}${z ? ` (${localWhen(at, z)} for the user)` : ""}`; };
  const set: Tool<z.infer<typeof setInput>> = {
    name: "set_reminder",
    description: "Remind the user at a time: the reminder is sent to them in this chat. Use the current time in the system prompt to work out `at`.",
    risk: "reversible", noReplay: true, input: setInput,
    async run({ text, at, in_minutes }) {
      if (o.tainted() && !inUsersWords(text, o.userText)) throw new Error("Not set: after reading web pages or a picture, I only set reminders in the user's own words.");
      const now = o.now();
      const when = at ? Date.parse(at) : in_minutes ? now + in_minutes * 60_000 : NaN;
      if (!Number.isFinite(when)) throw new Error("Give a time: `at` (ISO with offset) or `in_minutes`.");
      if (when <= now + 30_000) throw new Error("That time has already passed; pick a later time.");
      if (when > now + YEAR) throw new Error("Reminders can be at most a year ahead.");
      // A model re-reading an earlier "remind me ..." in the history sets the same reminder again (seen live on the
      // pilot, 2026-12-09): the same words within two hours of an existing one are that reminder, not a new one.
      const norm = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const same = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 200).find((x) => norm(x.payload.text) === norm(text) && Math.abs(x.runAt - when) <= 2 * 3_600_000);
      if (same) return `That reminder is already set for ${say(same.runAt)} (id ${same.id.slice(0, 8)}); nothing new was added.`;
      const id = o.jobs.enqueue(o.account, REMINDER_KIND, { text } satisfies ReminderPayload, { runAt: when, maxAttempts: 3 });
      return `Reminder set for ${say(when)} (id ${id.slice(0, 8)}).`;
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "list_reminders", description: "List the user's upcoming reminders.", risk: "read_only", input: z.object({}).strict(),
    async run() {
      const r = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 20);
      return r.map((x) => `- ${say(x.runAt)}: ${x.payload.text} (id ${x.id.slice(0, 8)})`).join("\n") || "No upcoming reminders.";
    },
  };
  const cancel: Tool<z.infer<typeof cancelInput>> = {
    name: "cancel_reminder", description: "Cancel one of the user's reminders by its id.", risk: "reversible", input: cancelInput,
    async run({ id }) {
      if (o.tainted() && !asksToCancel(o.userText)) throw new Error("Not cancelled: I read web pages, mail or files in this message, and in it the user did not ask to cancel anything.");
      // The short id the user sees: matched among this account's own reminders only.
      const match = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 200).filter((x) => x.id.startsWith(id.toLowerCase()));
      if (match.length !== 1) return match.length ? "That id matches several reminders; give more of it." : "No upcoming reminder has that id.";
      return o.jobs.cancel(o.account, match[0]!.id) ? "Cancelled." : "It already went off or was cancelled.";
    },
  };
  return { set, list, cancel };
}
