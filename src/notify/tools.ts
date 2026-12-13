// notify_michael: the one tool that lets IMPEX speak first (ADR-0020). It reaches only Michael's own
// channels, which are fixed in .env, so there is no address for injected text to redirect a message to.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Notifier } from "./notifier.ts";
import { describeQuiet, parseQuietHours, type Quiet } from "./quiet.ts";

export const NOTIFY_TOOL = "notify_michael";

export function notifyTools(notifier: Notifier, quiet?: Quiet): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const input = z
    .object({
      text: z.string().min(1).max(3000).describe("The message, complete on its own: he may read it hours later on his phone."),
      urgent: z.boolean().optional().describe("true = send on every channel he has. Only for things that cannot wait."),
    })
    .strict();
  const notify: Tool<z.infer<typeof input>> = {
    name: NOTIFY_TOOL,
    description:
      "Send Michael a message right now on his phone and desktop, without him asking. Use it in background work (scheduled tasks, goals) to report a result, " +
      "a problem that needs him, or something he asked to be told about. Messages go to your inbox and phone notification channels, skipping Telegram. " +
      "Do not use it for your normal reply in a conversation.",
    risk: "reversible", // granted by default: it only ever reaches Michael himself
    input,
    async run({ text, urgent }) {
      const r = await notifier.notify(text, { kind: urgent ? "alert" : "message", ...(urgent ? { urgent: true } : { deferrable: true }), skipChannels: ["telegram"] });
      const where = r.delivered.map((c) => (c === "inbox" ? "the IMPEX window" : c)).join(", ");
      const failed = r.failed.length ? ` Failed on: ${r.failed.map((f) => f.channel).join(", ")}.` : "";
      // Only the channels listed were used (never Telegram here): say exactly those, and that "handed over" is not "seen" (audit P27).
      if (!where) return { text: `NOT sent: no notification channel took the message.${failed} Tell Michael it did not reach him.`, failed: true };
      return { text: `Handed to: ${where} (not Telegram). Those services accepted it; that does not prove Michael has seen it. Name only these channels when you tell him.${failed}` };
    },
  };
  const quietInput = z.object({
    hours: z.string().max(60).optional().describe('When to stay quiet, in his words: "10pm to 7am", "22:00-07:00". "off" turns quiet hours off. Leave out to just show the setting.'),
  }).strict();
  const quietTool: Tool<z.infer<typeof quietInput>> = {
    name: "quiet_hours",
    description: "Show or set Michael's quiet hours: during them IMPEX holds back background progress texts and results (goals, scheduled jobs) and sends one summary when they end. Reminders he set for a time, urgent alerts and answers to what he just wrote are never held.",
    risk: "reversible", group: "dashboard", input: quietInput,
    async run({ hours }) {
      if (!quiet) return { text: "Quiet hours are not available here.", failed: true };
      if (hours === undefined) return { text: `Quiet hours: ${quiet.describe()}.` };
      const parsed = parseQuietHours(hours);
      if (!parsed) return { text: `Could not read "${hours}" as a time range. Ask for it like "10pm to 7am".`, failed: true };
      quiet.set(parsed === "off" ? undefined : parsed);
      return { text: parsed === "off" ? "Quiet hours are off. Everything reaches him as it happens." : `Quiet hours are ${describeQuiet(parsed)} (his local time). Background progress and results wait for the morning; reminders, alerts and replies do not.` };
    },
  };
  return quiet ? [notify, quietTool] : [notify];
}
