// notify_michael: the one tool that lets IMPEX speak first (ADR-0020). It reaches only Michael's own
// channels, which are fixed in .env, so there is no address for injected text to redirect a message to.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Notifier } from "./notifier.ts";
import { CATEGORIES, hhmmCron, weeklyCron, type Category } from "./courier.ts";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { showsKept } from "../models/private-data.ts";
import type { ByEmail } from "./by-email.ts";
import { describeQuiet, parseQuietHours, type Quiet } from "./quiet.ts";
import { OWN_LINE } from "../governor-recipients.ts";

export const NOTIFY_TOOL = "notify_michael";

export function notifyTools(notifier: Notifier, quiet?: Quiet, byEmail?: ByEmail): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const input = z
    .object({
      text: z.string().min(1).max(3000).describe("The message, complete on its own: he may read it hours later on his phone."),
      urgent: z.boolean().optional().describe("true = every channel he has, email too. Only for what can't wait."),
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
      const r = await notifier.notify(text, { kind: urgent ? "alert" : "message", category: "message", ...(urgent ? { urgent: true } : { deferrable: true }), skipChannels: ["telegram"] });
      // The courier may have decided not to send it now (ADR-0240): say so exactly, so the model never claims it was seen.
      if (r.skipped === "duplicate") return { text: "Not sent again: the same message already went to Michael a little while ago. Do not repeat it; say something new or nothing." };
      if (r.skipped === "muted") return { text: "Not sent: Michael turned these messages off. It is in the history if he asks." };
      if (r.skipped === "digest") return { text: "Held for his next summary (he asked for a quiet stretch or too many messages went out this hour). He will see it there; do not send it again." };
      if (r.skipped === "retry") return { text: "No phone channel took it yet. IMPEX keeps it and tries again by itself; it is in the IMPEX window now. Do not send it again." };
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
  const courier = notifier.courier;
  const tools: Tool<any>[] = [notify]; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (quiet) tools.push(quietTool);
  if (!courier) return tools;

  const histInput = z.object({ limit: z.number().int().min(1).max(50).optional(), mission: z.string().max(40).optional().describe("Only notifications about this mission (goal id).") }).strict();
  const history: Tool<z.infer<typeof histInput>> = {
    name: "notification_history",
    description: "What IMPEX told Michael on its own, when, on which channel and what that channel reported (accepted is not delivered), and what was held back (a duplicate, a muted kind, a summary, quiet hours, a retry). Use it to answer \"did you tell me\" or \"what did I miss\".",
    risk: "read_only", group: "dashboard", input: histInput,
    async run({ limit, mission }) {
      const list = courier.history(limit ?? 15).filter((e) => !mission || e.missionId === mission);
      showsKept(...list);
      const c = courier.counts();
      const head = `Last 24 h: ${c.last24h} notifications; ${c.pending} waiting to be retried, ${c.failed} never reached his phone, ${c.digest} in the next summary, ${c.held} held for the morning.`;
      if (!list.length) return `${head}\nNothing to show.`;
      return [head, ...list.map((e) => `${OWN_LINE}${e.at.slice(0, 16).replace("T", " ")} [${e.category}/${e.priority}] ${e.title ?? e.text.slice(0, 70)}: ${e.outcome}${e.why ? ` (${e.why})` : ""}${e.channels.length ? `; ${e.channels.map((ch) => `${ch.name} ${ch.state}`).join(", ")}` : ""}${e.missionId ? `; mission ${e.missionId}` : ""}`)].join("\n");
    },
  };
  const prefInput = z.object({
    category: z.enum(CATEGORIES).optional().describe("Which kind of message: mission (finished work), problem, resolved, opportunity, deadline, monitor (a watched thing changed), progress, delivery (a text of IMPEX's that was never confirmed as delivered), message."),
    mode: z.enum(["on", "digest", "off"]).optional().describe("on = send as it happens; digest = only in the summary; off = never (approvals, reminders and urgent alerts cannot be turned off)."),
    daily_summary: z.string().max(12).optional().describe('A daily summary at this local time, "08:00"; "off" stops it.'),
    weekly_summary: z.string().max(20).optional().describe('A weekly summary, "mon 08:00"; "off" stops it.'),
    email: z.enum(["urgent", "all"]).optional().describe("What IMPEX emails him on its own: urgent = only urgent things (as it is unless he changed it), all = everything it tells him."),
    max_per_hour: z.number().int().min(1).max(200).optional().describe("Pushes an hour before the rest wait for a summary."),
  }).strict();
  const prefs: Tool<z.infer<typeof prefInput>> = {
    name: "notification_preferences",
    description: "Show or change how IMPEX reaches Michael: per kind of message on, digest only or off; a daily or weekly summary; how many pushes an hour; what is emailed to him. Change it only when his own message asks (\"stop telling me about opportunities\", \"send me a summary every morning at 8\"). Quiet hours are set with quiet_hours.",
    risk: "reversible", group: "dashboard", input: prefInput,
    async run(i) {
      const changed: string[] = [];
      // Changing how he is reached is his decision: a scheduled or background run, or one that read outside text, changes nothing.
      const changing = i.category !== undefined || i.daily_summary !== undefined || i.weekly_summary !== undefined || i.max_per_hour !== undefined || i.email !== undefined;
      if (changing && currentTaskOrigin()?.unattended) return { text: `Not changed: this run was started by ${currentTaskOrigin()!.unattended}, not by a message from Michael. Only his own message can change how IMPEX reaches him.`, failed: true };
      try {
        if (i.category && i.mode) { courier.setPrefs({ category: i.category as Category, mode: i.mode }); changed.push(`${i.category}: ${i.mode}`); }
        if (i.daily_summary !== undefined) {
          const off = /^(off|none|no)$/i.test(i.daily_summary);
          if (!off && !/^\d{1,2}:\d{2}$/.test(i.daily_summary)) throw new Error('Say the daily summary time like "08:00".');
          courier.setPrefs({ daily: off ? null : hhmmCron(i.daily_summary) }); changed.push(`daily summary ${off ? "off" : `at ${i.daily_summary}`}`);
        }
        if (i.weekly_summary !== undefined) {
          const off = /^(off|none|no)$/i.test(i.weekly_summary);
          if (!off && !/^[a-z]{3}[a-z]*\s+\d{1,2}:\d{2}$/i.test(i.weekly_summary)) throw new Error('Say the weekly summary like "mon 08:00".');
          courier.setPrefs({ weekly: off ? null : weeklyCron(i.weekly_summary) }); changed.push(`weekly summary ${off ? "off" : `on ${i.weekly_summary}`}`);
        }
        if (i.email !== undefined && byEmail) { byEmail.set(i.email); changed.push(i.email === "urgent" ? "email only for urgent things" : "email for everything"); }
        if (i.max_per_hour !== undefined) { courier.setPrefs({ maxPerHour: i.max_per_hour }); changed.push(`${i.max_per_hour} pushes an hour`); }
      } catch (e) {
        return { text: e instanceof Error ? e.message : String(e), failed: true };
      }
      const p = courier.prefs();
      const state = `Categories: ${CATEGORIES.map((c) => `${c} ${p.categories[c] ?? "on"}`).join(", ")}. Daily summary: ${p.daily ?? "off"}. Weekly summary: ${p.weekly ?? "off"}. Limit: ${p.maxPerHour ?? "default"} pushes an hour.${byEmail ? ` Email: ${byEmail.mode() === "urgent" ? "only urgent things" : "everything"}.` : ""}`;
      return changed.length ? `Saved (${changed.join("; ")}). ${state}` : state;
    },
  };
  tools.push(history, prefs);
  return tools;
}
