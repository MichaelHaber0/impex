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

export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number }; text?: string };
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
}

export async function runTelegramBot(app: App, opts: BotOptions): Promise<void> {
  const mapFile = path.join(app.config.dataDir, "telegram.json");
  const sessionOf: Record<string, string> = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, "utf8")).chats ?? {} : {};
  const saveMap = () => fs.writeFileSync(mapFile, JSON.stringify({ chats: sessionOf }, null, 2));
  const chats = new Map<number, ChatState>();
  const send = async (chat: number, text: string) => {
    for (const part of splitMessage(text)) {
      try {
        await opts.api.sendMessage(chat, part);
      } catch (e) {
        app.logger.error("telegram_send_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  function nextText(state: ChatState, timeoutMs: number): Promise<string> {
    const queued = state.inbox.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => {
      const done = (t: string) => {
        clearTimeout(timer);
        state.waiter = undefined;
        resolve(t);
      };
      const timer = setTimeout(() => done(""), timeoutMs);
      state.waiter = done;
      opts.signal.addEventListener("abort", () => done(""), { once: true });
    });
  }

  async function process(chat: number, state: ChatState, text: string): Promise<void> {
    if (text === "/start") return send(chat, "IMPEX here. Send me anything. /new starts a fresh conversation.");
    if (text === "/new") {
      delete sessionOf[chat];
      saveMap();
      return send(chat, "Started a new conversation.");
    }
    const existing = sessionOf[chat] ? app.sessions.load(sessionOf[chat]) : undefined;
    const session = existing ?? app.orchestrator.createSession();
    if (!existing) {
      sessionOf[chat] = session.id;
      saveMap();
    }
    const approve = async (req: ApprovalRequest) => {
      await send(chat, `IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):\n${JSON.stringify(req.input)}\nReply yes or no.`);
      return YES.test(await nextText(state, APPROVAL_TIMEOUT_MS));
    };
    try {
      const reply = await app.orchestrator.handle(session, text, { signal: opts.signal, approve });
      const notices = reply.notices.map((n) => `! ${n}`).join("\n");
      await send(chat, [reply.text, notices].filter(Boolean).join("\n\n") || "(no reply)");
    } catch (e) {
      await send(chat, app.logger.redact(formatError(e)));
    }
  }

  function onMessage(chat: number, text: string): void {
    let state = chats.get(chat);
    if (!state) chats.set(chat, (state = { inbox: [], waiter: undefined, running: undefined }));
    if (state.waiter) return state.waiter(text); // answer to an approval question
    state.inbox.push(text);
    if (state.running) return; // the running loop will pick it up
    const s = state;
    s.running = (async () => {
      for (let t = s.inbox.shift(); t !== undefined; t = s.inbox.shift()) await process(chat, s, t);
      s.running = undefined;
    })();
  }

  let offset = 0;
  while (!opts.signal.aborted) {
    let updates: TgUpdate[];
    try {
      updates = await opts.api.getUpdates(offset, opts.pollTimeoutSec ?? 30, opts.signal);
    } catch (e) {
      if (opts.signal.aborted) break;
      app.logger.warn("telegram_poll_failed", { detail: e instanceof Error ? e.message : String(e) });
      await new Promise((r) => setTimeout(r, 5_000));
      continue;
    }
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const chat = u.message?.chat.id;
      const text = u.message?.text?.trim();
      if (chat === undefined || !text) continue;
      if (!opts.allowedChats.has(chat)) {
        app.logger.warn("telegram_stranger", { chat });
        await send(chat, `This IMPEX bot is private. Your chat id is ${chat}; the owner can add it to IMPEX_TELEGRAM_CHAT_IDS.`);
        continue;
      }
      onMessage(chat, text);
    }
  }
  await Promise.all([...chats.values()].map((s) => s.running));
}
