// Runs every configured interface in one process on one engine (npm run agent, ADR-0012):
// Telegram (which also runs scheduled tasks), email, and the local HTTP API. One process also means one
// writer for memory, sessions and the schedule. Without Telegram, scheduled results and approvals go by email.
import type { App } from "../app.ts";
import { ConfigError } from "../config/index.ts";
import type { EmailChannel } from "../email/channel.ts";
import { startHttpServer } from "../http/server.ts";
import { runScheduler } from "../scheduler/runner.ts";
import { runTelegramBot, type TelegramApi } from "../telegram/bot.ts";
import { startWhatsApp, type WhatsAppOptions } from "../whatsapp/whatsapp.ts";

export interface AgentParts {
  telegram?: { api: TelegramApi; allowedChats: ReadonlySet<number> };
  email?: { channel: EmailChannel };
  http?: { token: string; port: number };
  whatsapp?: Omit<WhatsAppOptions, "signal">;
  signal: AbortSignal;
  /** An interface stopped with an error; the others keep running. */
  onError?: (name: string, e: unknown) => void;
  scheduleEveryMs?: number;
}

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);

export async function startAgent(app: App, parts: AgentParts): Promise<{ running: string[]; done: Promise<void> }> {
  const running: string[] = [];
  const tasks: Promise<void>[] = [];
  const watch = (name: string, p: Promise<unknown>) =>
    tasks.push(p.then(() => {}, (e: unknown) => {
      app.logger.error("interface_stopped", { name, detail: app.logger.redact(e instanceof Error ? e.message : String(e)) });
      parts.onError?.(name, e);
    }));

  if (parts.whatsapp) {
    const wa = await startWhatsApp(app, { ...parts.whatsapp, signal: parts.signal });
    watch("WhatsApp", new Promise<void>((resolve) => {
      const stop = () => void wa.close().then(resolve, resolve);
      if (parts.signal.aborted) stop();
      else parts.signal.addEventListener("abort", stop, { once: true });
    }));
    running.push(`WhatsApp (webhook http://127.0.0.1:${wa.port}/whatsapp/webhook)`);
  }
  if (parts.telegram) {
    watch("Telegram", runTelegramBot(app, { ...parts.telegram, signal: parts.signal }));
    running.push("Telegram (and scheduled tasks)");
  }
  if (parts.email) {
    const channel = parts.email.channel;
    watch("email", channel.run());
    running.push("email");
    if (!parts.telegram) {
      watch("scheduler", runScheduler(app, app.schedule, {
        signal: parts.signal,
        ...(parts.scheduleEveryMs ? { everyMs: parts.scheduleEveryMs } : {}),
        deliver: (job, text, sessionId) => channel.notify(`IMPEX: ${short(job.objective)}`, text, sessionId),
        approve: (job, req) => channel.ask(`IMPEX: approve a step of "${short(job.objective)}"`, req),
      }));
      running.push("scheduled tasks (results by email)");
    }
  }
  if (parts.http) {
    const server = await startHttpServer(app, parts.http);
    const stop = () => void server.close();
    if (parts.signal.aborted) stop();
    else parts.signal.addEventListener("abort", stop, { once: true });
    running.push(`HTTP API on http://127.0.0.1:${server.port}`);
  }
  if (!running.length) {
    throw new ConfigError(
      "Nothing to run. Set up at least one interface in .env: TELEGRAM_BOT_TOKEN (Telegram), " +
        "GMAIL_* via npm run gmail:auth (email), WHATSAPP_* (WhatsApp), or IMPEX_API_TOKEN (local HTTP API).",
    );
  }
  return { running, done: Promise.all(tasks).then(() => {}) };
}
