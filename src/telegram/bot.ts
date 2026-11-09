// Telegram interface: IMPEX on your phone, on the same engine as the CLI (READ.md §8).
// - Only allowlisted chat ids are served; strangers are told their chat id (for setup) and nothing else.
// - One conversation per chat, persisted (data/telegram.json maps chat -> session); /new starts over.
// - Consequential actions ask in the chat: reply "yes" to approve, anything else declines.
// - Long polling over the Bot API with fetch: no dependency, no public webhook needed.
import fs from "node:fs";
import path from "node:path";
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import { runDueJobs } from "../scheduler/runner.ts";

export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type?: string }; from?: { id: number }; text?: string };
}

export interface TelegramApi {
  getUpdates(offset: number, timeoutSec: number, signal: AbortSignal): Promise<TgUpdate[]>;
  sendMessage(chatId: number, text: string): Promise<void>;
}

const LIMIT = 4096;
const APPROVAL_TIMEOUT_MS = 10 * 60_000;
const YES = /^\s*(y|yes|yep|ok|approve|כן)\s*[.!]*\s*$/i;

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

/** Split on line breaks where possible, never over Telegram's 4096-character limit. */
export function splitMessage(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > LIMIT) {
    const cut = rest.lastIndexOf("\n", LIMIT);
    const at = cut > LIMIT / 2 ? cut : LIMIT;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n/, "");
  }
  if (rest) parts.push(rest);
  return parts.length ? parts : ["(empty reply)"];
}

interface ChatState {
  inbox: string[];
  waiter: ((text: string) => void) | undefined;
  running: Promise<void> | undefined;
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

function loadMap(file: string, warn: (detail: string) => void): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  try {
    const chats = (JSON.parse(fs.readFileSync(file, "utf8")) as { chats?: unknown })?.chats;
    if (chats && typeof chats === "object" && Object.values(chats).every((v) => typeof v === "string")) {
      return { ...(chats as Record<string, string>) };
    }
  } catch {
    // fall through
  }
  warn(`${file} is unreadable; starting with fresh conversations.`);
  return {};
}

export async function runTelegramBot(app: App, opts: BotOptions): Promise<void> {
  const mapFile = path.join(app.config.dataDir, "telegram.json");
  const logErr = (event: string, e: unknown) => app.logger.error(event, { detail: e instanceof Error ? e.message : String(e) });
  const sessionOf = loadMap(mapFile, (detail) => app.logger.warn("telegram_map_reset", { detail }));
  const saveMap = () => {
    try {
      const tmp = `${mapFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ chats: sessionOf }, null, 2));
      fs.renameSync(tmp, mapFile);
    } catch (e) {
      logErr("telegram_map_save_failed", e);
    }
  };
  const chats = new Map<number, ChatState>();
  const strangersTold = new Set<number>();
  const send = async (chat: number, text: string) => {
    for (const part of splitMessage(text)) {
      try {
        await opts.api.sendMessage(chat, part);
      } catch (e) {
        logErr("telegram_send_failed", e);
      }
    }
  };

  /** The next message from this chat that arrives AFTER now. Queued messages are never answers. */
  function nextReply(state: ChatState, timeoutMs: number): Promise<string> {
    if (opts.signal.aborted) return Promise.resolve("");
    return new Promise((resolve) => {
      const done = (t: string) => {
        clearTimeout(timer);
        opts.signal.removeEventListener("abort", onAbort);
        state.waiter = undefined;
        resolve(t);
      };
      const onAbort = () => done("");
      const timer = setTimeout(() => done(""), timeoutMs);
      opts.signal.addEventListener("abort", onAbort, { once: true });
      state.waiter = done;
    });
  }

  async function askApproval(chat: number, state: ChatState, req: ApprovalRequest): Promise<boolean> {
    await send(chat, `IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):\n${JSON.stringify(req.input)}\nReply yes or no.`);
    return YES.test(await nextReply(state, APPROVAL_TIMEOUT_MS));
  }

  const stateOf = (chat: number): ChatState => {
    let s = chats.get(chat);
    if (!s) chats.set(chat, (s = { inbox: [], waiter: undefined, running: undefined }));
    return s;
  };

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
      approve: (job, req) => askApproval(job.chatId ?? defaultChat, stateOf(job.chatId ?? defaultChat), req),
    })
      .catch((e) => logErr("schedule_run_failed", e))
      .finally(() => (scheduleRun = undefined));
  }

  async function process(chat: number, state: ChatState, text: string): Promise<void> {
    if (text === "/start") return send(chat, "IMPEX here. Send me anything. /new starts a fresh conversation.");
    if (text === "/new") {
      delete sessionOf[chat];
      saveMap();
      return send(chat, "Started a new conversation.");
    }
    const id = sessionOf[chat];
    const existing = id ? app.sessions.load(id) : undefined;
    const session = existing ?? app.orchestrator.createSession();
    if (!existing) {
      sessionOf[chat] = session.id;
      saveMap();
    }
    const approve = (req: ApprovalRequest) => askApproval(chat, state, req);
    try {
      const reply = await app.orchestrator.handle(session, text, { signal: opts.signal, approve });
      const notices = reply.notices.map((n) => `! ${n}`).join("\n");
      await send(chat, [reply.text, notices].filter(Boolean).join("\n\n") || "(no reply)");
    } catch (e) {
      await send(chat, app.logger.redact(formatError(e)));
    }
  }

  function onMessage(chat: number, text: string): void {
    const state = stateOf(chat);
    if (state.waiter) return state.waiter(text); // answer to the approval question just asked
    state.inbox.push(text);
    if (state.running) return; // the running loop picks it up next
    const s = state;
    s.running = (async () => {
      for (let t = s.inbox.shift(); t !== undefined && !opts.signal.aborted; t = s.inbox.shift()) {
        try {
          await process(chat, s, t);
        } catch (e) {
          logErr("telegram_task_failed", e); // never let one message take the bot down
        }
      }
      s.inbox.length = 0;
      s.running = undefined;
    })();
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
      onMessage(chat, text);
    }
  }
  await Promise.all([...chats.values()].map((s) => s.running));
  await scheduleRun;
}
