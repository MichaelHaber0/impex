// Runs every configured interface in one process on one engine (npm run agent, ADR-0012):
// Telegram (which also runs scheduled tasks), email, and the local HTTP API. One process also means one
// writer for memory, sessions and the schedule. Without Telegram, scheduled results and approvals go by email.
import type { App } from "../app.ts";
import { ConfigError } from "../config/index.ts";
import type { EmailChannel } from "../email/channel.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import { startHttpServer, type HttpServer } from "../http/server.ts";
import type { Who } from "../http/who.ts";
import { runGoals } from "../goals/worker.ts";
import { goalsAtOnce } from "../goals/side-by-side.ts";
import { runScheduler } from "../scheduler/runner.ts";
import { runTelegramBot, telegramRole, type TelegramApi } from "../telegram/bot.ts";

export interface AgentParts {
  telegram?: { api: TelegramApi; allowedChats: ReadonlySet<number> };
  email?: { channel: EmailChannel };
  /** `introduce` gives the key of this IMPEX to the desktop window that is open (ADR-0408). */
  http?: { token: string; port: number; introduce?: () => boolean };
  signal: AbortSignal;
  /** An interface stopped with an error; the others keep running. */
  onError?: (name: string, e: unknown) => void;
  scheduleEveryMs?: number;
  /** How often the goal worker looks for a goal that is due (default 15 s). */
  goalsEveryMs?: number;
}

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);

export async function startAgent(app: App, parts: AgentParts): Promise<{ running: string[]; done: Promise<void>; who?: Who }> {
  if (!parts.telegram && !parts.email && !parts.http) {
    throw new ConfigError(
      "Nothing to run. Set up at least one interface in .env: TELEGRAM_BOT_TOKEN (Telegram), " +
        "GMAIL_* via npm run gmail:auth (email), or IMPEX_API_TOKEN (local HTTP API).",
    );
  }
  const tasks: Promise<void>[] = [];
  const watch = (name: string, p: Promise<unknown>) =>
    tasks.push(p.then(() => {}, (e: unknown) => {
      app.logger.error("interface_stopped", { name, detail: app.logger.redact(e instanceof Error ? e.message : String(e)) });
      parts.onError?.(name, e);
    }));
  const untilAbort = (close: () => Promise<void>) =>
    new Promise<void>((resolve) => {
      const stop = () => void close().then(resolve, resolve);
      if (parts.signal.aborted) stop();
      else parts.signal.addEventListener("abort", stop, { once: true });
    });

  // Start the HTTP listener before any polling loops so a bind failure stops startup.
  const http = parts.http ? await startHttpServer(app, parts.http) : undefined;

  const running: string[] = [];
  // On the PC the server holds the schedule: jobs kept here while it was unreachable move there before each run.
  const sched = { ...(parts.scheduleEveryMs ? { everyMs: parts.scheduleEveryMs } : {}), ...(app.schedules.remote ? { before: () => app.schedules.migrate() } : {}) };
  if (parts.telegram) {
    watch("Telegram", runTelegramBot(app, { role: telegramRole(), ...parts.telegram, signal: parts.signal }));
    running.push("Telegram (and scheduled tasks)");
  }
  if (parts.email) {
    watch("email", parts.email.channel.run());
    running.push("email");
  }
  if (http) {
    const server = http;
    watch("HTTP API", untilAbort(() => server.close()));
    running.push(`HTTP API on http://127.0.0.1:${server.port}`);
  }
  // His mailbox gets urgent things only (ADR-0481), unless mail is the one way IMPEX has to reach him.
  app.byEmail.begin();
  const urgentOnly = () => Boolean(parts.http || parts.telegram) && app.byEmail.mode() === "urgent";
  // Telegram registers its own notifier channel.
  if (parts.email) {
    const channel = parts.email.channel;
    app.notifier.addChannel({
      name: "email", priority: 40, kind: "push", urgentOnly, send: (text, { title }) => channel.notify(title ?? "IMPEX has a message for you", text),
      // A question that is not mailed waits in the window, and a phone notification says so (askMichael).
      get ask() { return urgentOnly() ? undefined : (req: ApprovalRequest, context: string) => channel.ask("IMPEX: approve a step of " + context, req); },
    });
  }
  if (parts.telegram) {
    // the Telegram bot runs the schedule
  } else if (parts.email) {
    const channel = parts.email.channel;
    watch("scheduler", runScheduler(app, app.schedule, {
      signal: parts.signal, ...sched,
      get covers() { return urgentOnly() ? [] : ["email"]; },
      deliver: async (job, text, sessionId) => { if (!urgentOnly()) await channel.notify(`IMPEX: ${short(job.objective)}`, text, sessionId); }, // the runner sends to the other channels
      approve: (job, req, sessionId) => urgentOnly() ? app.askMichael(req, "the scheduled task \"" + short(job.objective) + "\"") : channel.ask(`IMPEX: approve a step of "${short(job.objective)}"`, req, sessionId),
    }));
    running.push(urgentOnly() ? "scheduled tasks (results in the IMPEX window and on the phone, not by email)" : "scheduled tasks (results by email)");
  } else if (http) {
    // The chat window alone: results wait in its inbox (and reach any channel the notifier has, such as SMS).
    watch("scheduler", runScheduler(app, app.schedule, {
      signal: parts.signal, ...sched,
      deliver: async () => {}, // the runner itself sends to every notification channel
      approve: (job, req) => app.askMichael(req, "the scheduled task \"" + short(job.objective) + "\""),
    }));
    running.push("scheduled tasks (results in the IMPEX window)");
  } else {
    app.logger.warn("schedule_not_running", { detail: "no Telegram, email or IMPEX window to deliver results to" });
    running.push("scheduled tasks are NOT running (they need Telegram, email or the IMPEX window to deliver results)");
  }
  // Background goals (ADR-0020), whichever interfaces are running: as many side by side as this computer carries (ADR-0543).
  watch("goals", runGoals(app, {
    signal: parts.signal,
    atOnce: goalsAtOnce(),
    ...(parts.goalsEveryMs ? { everyMs: parts.goalsEveryMs } : {}),
    approve: (goal, req) => app.askMichael(req, "the background goal \"" + short(goal.title) + "\""),
  }));
  running.push("background goals");
  return { running, done: Promise.all(tasks).then(() => {}), ...(http ? { who: http.who } : {}) };
}
