// Telegram interface: IMPEX on your phone, on the same engine as the CLI (READ.md §8).
// - Only allowlisted chat ids are served; strangers are told their chat id (for setup) and nothing else.
// - One conversation per chat, persisted (data/telegram.json maps chat -> session); /new starts over.
// - Consequential actions ask in the chat: reply "yes" to approve, anything else declines.
// - Long polling over the Bot API with fetch: no dependency, no public webhook needed.
// Conversation handling is shared with WhatsApp (src/chat/hub.ts).
import path from "node:path";
import type { App } from "../app.ts";
import { createChatHub, splitMessage } from "../chat/hub.ts";
import { runDueJobs } from "../scheduler/runner.ts";

export { splitMessage };

export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type?: string }; from?: { id: number }; text?: string };
}

export interface TelegramApi {
  getUpdates(offset: number, timeoutSec: number, signal: AbortSignal): Promise<TgUpdate[]>;
  sendMessage(chatId: number, text: string): Promise<void>;
}

export function createTelegramApi(token: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): TelegramApi {
  const scrub = (s: string) => s.split(token).join("[REDACTED]");
  async function call<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      throw new Error(scrub(`Telegram ${method} request failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!data.ok) throw new Error(scrub(`Telegram ${method} failed: ${data.description ?? `HTTP ${res.status}`}`));
    return data.result as T;
  }
  return {
    getUpdates: (offset, timeoutSec, signal) => call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message"] }, signal),
    sendMessage: async (chatId, text) => {
      await call("sendMessage", { chat_id: chatId, text });
    },
  };
}

export interface BotOptions {
  api: TelegramApi;
  allowedChats: ReadonlySet<number>;
  signal: AbortSignal;
  pollTimeoutSec?: number;
  /** How often to check for due scheduled tasks (default 30 s). */
  scheduleEveryMs?: number;
}

const FATAL = /unauthorized|not found|\b401\b|\b404\b/i; // bad token: retrying won't help

export async function runTelegramBot(app: App, opts: BotOptions): Promise<void> {
  const logErr = (event: string, e: unknown) => app.logger.error(event, { detail: e instanceof Error ? e.message : String(e) });
  const hub = createChatHub<number>(app, {
    name: "telegram", signal: opts.signal, mapFile: path.join(app.config.dataDir, "telegram.json"),
    sendOne: (chat, text) => opts.api.sendMessage(chat, text),
  });
  const send = hub.send;
  const strangersTold = new Set<number>();

  // Scheduled tasks: checked between polls; results go to the job's chat or the first allowed chat.
  const defaultChat = [...opts.allowedChats].find((c) => c > 0) ?? [...opts.allowedChats][0];
  let lastScheduleCheck = 0;
  let scheduleRun: Promise<unknown> | undefined;
  function checkSchedule(): void {
    if (scheduleRun || defaultChat === undefined || Date.now() - lastScheduleCheck < (opts.scheduleEveryMs ?? 30_000)) return;
    lastScheduleCheck = Date.now();
    scheduleRun = runDueJobs(app, app.schedule, {
      signal: opts.signal,
      deliver: (job, text) => send(job.chatId ?? defaultChat, text),
      approve: (job, req) => hub.askApproval(job.chatId ?? defaultChat, req),
    })
      .catch((e) => logErr("schedule_run_failed", e))
      .finally(() => (scheduleRun = undefined));
  }

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        opts.signal.removeEventListener("abort", done);
        resolve();
      }
      opts.signal.addEventListener("abort", done, { once: true });
    });

  let offset = 0;
  while (!opts.signal.aborted) {
    checkSchedule();
    let updates: TgUpdate[];
    try {
      updates = await opts.api.getUpdates(offset, opts.pollTimeoutSec ?? 30, opts.signal);
    } catch (e) {
      if (opts.signal.aborted) break;
      const msg = e instanceof Error ? e.message : String(e);
      if (FATAL.test(msg)) throw new Error(`${msg} (check TELEGRAM_BOT_TOKEN)`);
      app.logger.warn("telegram_poll_failed", { detail: msg });
      await pause(5_000);
      continue;
    }
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const m = u.message;
      if (!m) continue;
      const chat = m.chat.id;
      // Both the chat and the sender must be allowed (a group id alone would trust every member).
      const allowed = opts.allowedChats.has(chat) && m.from !== undefined && opts.allowedChats.has(m.from.id);
      if (!allowed) {
        if (!strangersTold.has(chat)) {
          strangersTold.add(chat);
          app.logger.warn("telegram_stranger", { chat });
          void send(chat, `This IMPEX bot is private. Your chat id is ${chat}; the owner can add it to IMPEX_TELEGRAM_CHAT_IDS.`);
        }
        continue;
      }
      const text = m.text?.trim();
      if (!text) {
        void send(chat, "I can only read text messages for now.");
        continue;
      }
      hub.onMessage(chat, text);
    }
  }
  await hub.idle();
  await scheduleRun;
}
