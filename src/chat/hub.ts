// The conversation logic shared by chat interfaces (Telegram, WhatsApp): one session per chat (persisted),
// messages handled in order, /start and /new, and approvals asked in the chat ("Reply yes or no").
// Interfaces only receive messages, check who is allowed, and send text.
import fs from "node:fs";
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import { approvalQuestion, isYes } from "../shared/approval.ts";

export interface ChatHubOptions<K extends string | number> {
  /** Sends one message; the hub splits long text first (`maxLength`). */
  sendOne: (chat: K, text: string) => Promise<void>;
  mapFile: string; // chat -> session id
  signal: AbortSignal;
  /** Prefix for log events, e.g. "telegram". */
  name: string;
  maxLength?: number;
  approvalTimeoutMs?: number;
}

export interface ChatHub<K extends string | number> {
  /** A message from an allowed chat. */
  onMessage(chat: K, text: string): void;
  send(chat: K, text: string): Promise<void>;
  askApproval(chat: K, req: ApprovalRequest): Promise<boolean>;
  /** Resolves when every chat's queue is done. */
  idle(): Promise<void>;
}

const APPROVAL_TIMEOUT_MS = 10 * 60_000;

/** Split on line breaks where possible, never over `limit` characters. */
export function splitMessage(text: string, limit = 4096): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const cut = rest.lastIndexOf("\n", limit);
    const at = cut > limit / 2 ? cut : limit;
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
  approvals: Promise<unknown>; // tail of this chat's approval questions
}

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

export function createChatHub<K extends string | number>(app: App, opts: ChatHubOptions<K>): ChatHub<K> {
  const logErr = (event: string, e: unknown) => app.logger.error(`${opts.name}_${event}`, { detail: e instanceof Error ? e.message : String(e) });
  const sessionOf = loadMap(opts.mapFile, (detail) => app.logger.warn(`${opts.name}_map_reset`, { detail }));
  const saveMap = () => {
    try {
      const tmp = `${opts.mapFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ chats: sessionOf }, null, 2));
      fs.renameSync(tmp, opts.mapFile);
    } catch (e) {
      logErr("map_save_failed", e);
    }
  };
  const chats = new Map<K, ChatState>();
  const stateOf = (chat: K): ChatState => {
    let s = chats.get(chat);
    if (!s) chats.set(chat, (s = { inbox: [], waiter: undefined, running: undefined, approvals: Promise.resolve() }));
    return s;
  };

  const send = async (chat: K, text: string) => {
    for (const part of splitMessage(text, opts.maxLength)) {
      try {
        await opts.sendOne(chat, part);
      } catch (e) {
        logErr("send_failed", e);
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

  /** One question at a time per chat (a chat task and a scheduled job may both ask): the next waits its turn. */
  function askApproval(chat: K, req: ApprovalRequest): Promise<boolean> {
    const state = stateOf(chat);
    const answer = state.approvals.then(async () => {
      await send(chat, approvalQuestion(req));
      return isYes(await nextReply(state, opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS));
    });
    state.approvals = answer.catch(() => {});
    return answer;
  }

  async function process(chat: K, text: string): Promise<void> {
    if (text === "/start") return send(chat, "IMPEX here. Send me anything. /new starts a fresh conversation.");
    const key = String(chat);
    if (text === "/new") {
      delete sessionOf[key];
      saveMap();
      return send(chat, "Started a new conversation.");
    }
    const id = sessionOf[key];
    const existing = id ? app.sessions.load(id) : undefined;
    const session = existing ?? app.orchestrator.createSession();
    if (!existing) {
      sessionOf[key] = session.id;
      saveMap();
    }
    try {
      const reply = await app.orchestrator.handle(session, text, { signal: opts.signal, approve: (req) => askApproval(chat, req) });
      const notices = reply.notices.map((n) => `! ${n}`).join("\n");
      await send(chat, [reply.text, notices].filter(Boolean).join("\n\n") || "(no reply)");
    } catch (e) {
      await send(chat, app.logger.redact(formatError(e)));
    }
  }

  return {
    send,
    askApproval,
    onMessage(chat, text) {
      const state = stateOf(chat);
      if (state.waiter) return state.waiter(text); // answer to the approval question just asked
      state.inbox.push(text);
      if (state.running) return; // the running loop picks it up next
      const s = state;
      s.running = (async () => {
        for (let t = s.inbox.shift(); t !== undefined && !opts.signal.aborted; t = s.inbox.shift()) {
          try {
            await process(chat, t);
          } catch (e) {
            logErr("task_failed", e); // never let one message take the interface down
          }
        }
        s.inbox.length = 0;
        s.running = undefined;
      })();
    },
    async idle() {
      await Promise.all([...chats.values()].map((s) => s.running));
    },
  };
}
