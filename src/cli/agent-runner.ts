// Runs every configured interface in one process on one engine (npm run agent, ADR-0012):
// Telegram (which also runs scheduled tasks), email, and the local HTTP API. One process also means one
// writer for memory, sessions and the schedule. Without Telegram, scheduled results and approvals go by email.
import type { App } from "../app.ts";
import { ConfigError } from "../config/index.ts";
import type { EmailChannel } from "../email/channel.ts";
import { startHttpServer, type HttpServer } from "../http/server.ts";
import { runGoals } from "../goals/worker.ts";
import { runScheduler } from "../scheduler/runner.ts";
import { runTelegramBot, type TelegramApi } from "../telegram/bot.ts";
import { startWhatsApp, type WhatsAppOptions, type WhatsAppServer } from "../whatsapp/whatsapp.ts";

export interface AgentParts {
  telegram?: { api: TelegramApi; allowedChats: ReadonlySet<number> };
  email?: { channel: EmailChannel };
  http?: { token: string; port: number };
  whatsapp?: Omit<WhatsAppOptions, "signal">;
  signal: AbortSignal;
  /** An interface stopped with an error; the others keep running. */
  onError?: (name: string, e: unknown) => void;
  scheduleEveryMs?: number;
  /** How often the goal worker looks for a goal that is due (default 15 s). */
  goalsEveryMs?: number;
}

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);

export async function startAgent(app: App, parts: AgentParts): Promise<{ running: string[]; done: Promise<void> }> {
  if (!parts.telegram && !parts.email && !parts.http && !parts.whatsapp) {
    throw new ConfigError(
      "Nothing to run. Set up at least one interface in .env: TELEGRAM_BOT_TOKEN (Telegram), " +
        "GMAIL_* via npm run gmail:auth (email), WHATSAPP_* (WhatsApp), or IMPEX_API_TOKEN (local HTTP API).",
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

  // 1. Everything that can fail to start (listening sockets) starts first. If one fails, the ones
  //    already up are closed again and no polling loop has begun: nothing is left half-running.
  let wa: WhatsAppServer | undefined;
  let http: HttpServer | undefined;
  try {
    if (parts.whatsapp) wa = await startWhatsApp(app, { ...parts.whatsapp, signal: parts.signal });
    if (parts.http) http = await startHttpServer(app, parts.http);
  } catch (e) {
    await Promise.all([wa?.close(), http?.close()].map((p) => p?.catch(() => {})));
    throw e;
  }

  // 2. The loops. Scheduled tasks run in exactly one place: Telegram, else email, else WhatsApp.
  const running: string[] = [];
  // On the PC the server holds the schedule: jobs kept here while it was unreachable move there before each run.
  const sched = { ...(parts.scheduleEveryMs ? { everyMs: parts.scheduleEveryMs } : {}), ...(app.schedules.remote ? { before: () => app.schedules.migrate() } : {}) };
  if (wa) {
    const server = wa;
    watch("WhatsApp", untilAbort(() => server.close()));
    running.push(`WhatsApp (webhook http://127.0.0.1:${server.port}/whatsapp/webhook)`);
  }
  if (parts.telegram) {
    watch("Telegram", runTelegramBot(app, { ...parts.telegram, signal: parts.signal }));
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
  const to = wa && parts.whatsapp ? [...parts.whatsapp.allowed][0] : undefined;
  // How IMPEX reaches Michael unasked (ADR-0020). Telegram registers itself; these two are added here.
  if (wa && to) {
    const server = wa;
    app.notifier.addChannel({ name: "whatsapp", priority: 20, kind: "push", send: (text, { title }) => server.sendStrict(to, title ? `${title}\n\n${text}` : text), ask: (req) => server.askApproval(to, req) });
  }
  if (parts.email) {
    const channel = parts.email.channel;
    app.notifier.addChannel({ name: "email", priority: 40, kind: "push", send: (text, { title }) => channel.notify(title ?? "IMPEX has a message for you", text), ask: (req, context) => channel.ask("IMPEX: approve a step of " + context, req) });
  }
  if (parts.telegram) {
    // the Telegram bot runs the schedule
  } else if (parts.email) {
    const channel = parts.email.channel;
    watch("scheduler", runScheduler(app, app.schedule, {
      signal: parts.signal, ...sched,
      deliver: (job, text, sessionId) => channel.notify(`IMPEX: ${short(job.objective)}`, text, sessionId),
      approve: (job, req, sessionId) => channel.ask(`IMPEX: approve a step of "${short(job.objective)}"`, req, sessionId),
    }));
    running.push("scheduled tasks (results by email)");
  } else if (wa && to) {
    const server = wa;
    watch("scheduler", runScheduler(app, app.schedule, {
      signal: parts.signal, ...sched,
      deliver: (_job, text) => server.send(to, text),
      approve: (_job, req) => server.askApproval(to, req),
    }));
    running.push("scheduled tasks (results on WhatsApp)");
  } else if (http) {
    // The chat window alone: results wait in its inbox (and reach any channel the notifier has, such as SMS).
    watch("scheduler", runScheduler(app, app.schedule, {
      signal: parts.signal, ...sched,
      deliver: async (job, text) => void (await app.notifier.deliver(text, { title: "Scheduled: " + short(job.objective) })),
      approve: (job, req) => app.askMichael(req, "scheduled task \"" + short(job.objective) + "\""),
    }));
    running.push("scheduled tasks (results in the IMPEX window)");
  } else {
    app.logger.warn("schedule_not_running", { detail: "no Telegram, email, WhatsApp number or IMPEX window to deliver results to" });
    running.push("scheduled tasks are NOT running (they need Telegram, email, WhatsApp or the IMPEX window to deliver results)");
  }
  // Background goals (ADR-0020): one work session at a time, whichever interfaces are running.
  watch("goals", runGoals(app, {
    signal: parts.signal,
    ...(parts.goalsEveryMs ? { everyMs: parts.goalsEveryMs } : {}),
    approve: (goal, req) => app.askMichael(req, "goal \"" + short(goal.title) + "\""),
  }));
  running.push("background goals");
  return { running, done: Promise.all(tasks).then(() => {}) };
}
