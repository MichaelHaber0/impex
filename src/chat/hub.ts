// The conversation logic shared by chat interfaces (Telegram, WhatsApp): one session per chat (persisted),
// messages handled in order, /start and /new, and approvals asked in the chat ("Reply yes or no").
// Interfaces only receive messages, check who is allowed, and send text.
import fs from "node:fs";
import path from "node:path";
import type { ImagePart } from "../models/types.ts";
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
  /** Send a file IMPEX made or found (a picture, a document) into the chat. */
  sendFile?: (chat: K, file: string, caption?: string) => Promise<void>;
  /** Show "typing..." while IMPEX works (repeated every few seconds). */
  typing?: (chat: K) => Promise<void>;
}

/** What came with a message besides its text. */
export interface Attachments {
  images?: ImagePart[];
  /** Files Michael sent, already saved on this computer. */
  files?: string[];
}

const HELP = [
  "IMPEX here: everything the window does works in this chat.",
  "Send text, voice notes, photos (I can see them) or files (I save and use them).",
  "/new  start a fresh conversation",
  "/chats  your recent conversations; /switch 2 to continue one",
  "/automations  what I run on a schedule for you",
  "/list  your lists (to-do, groceries...); just say \"add eggs to groceries\"",
  "/today  Michael's day at a glance",
  "/stop  stop what I'm doing now",
  "/restart  restart IMPEX",
  "/help  this list",
].join("\n");

const SENDABLE = /\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|csv|txt|md|zip|mp3|wav|ogg|mp4|html?|json|ics)$/i;
/** Files a reply points at that exist on this computer: sent along so Michael gets them, not just their path. */
export function filesIn(text: string, exists: (p: string) => boolean = fs.existsSync): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'<>|*?`()\[\]]+[\\/])*[^\s"'<>|*?`()\[\]]+/g)) {
    const p = m[0].replace(/[.,;:!]+$/, "");
    // Never IMPEX's own state or anything that looks like a secret, even though the chat is Michael's own.
    if (/[\\/]data[\\/](?!screenshots[\\/])|[\\/](\.git|node_modules)[\\/]|key|secret|token|credential|password|\.env/i.test(p.replace(/^.*impex-core/i, "")) && /impex-core/i.test(p)) continue;
    if (/(secret|token|credential|password|\.env)/i.test(path.basename(p))) continue;
    if (SENDABLE.test(p) && exists(p)) found.add(path.normalize(p));
  }
  return [...found].slice(0, 5);
}

export interface ChatHub<K extends string | number> {
  /** A message from an allowed chat. */
  onMessage(chat: K, text: string, attachments?: Attachments): void;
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

export interface TodayData {
  events?: Array<{ summary?: string; start?: { dateTime?: string; date?: string } }>;
  todos?: Array<{ text: string; done: boolean }>;
  jobs?: Array<{ objective: string; nextRunAt: string }>;
}

export function buildTodaySummary(data: TodayData, now: number = Date.now()): string {
  const refDate = new Date(now);
  const isToday = (isoString?: string) => {
    if (!isoString) return false;
    const d = new Date(isoString);
    return d.getFullYear() === refDate.getFullYear() &&
           d.getMonth() === refDate.getMonth() &&
           d.getDate() === refDate.getDate();
  };

  const eventLines = (data.events ?? []).map((e) => {
    let timeStr = "All day";
    if (e.start?.dateTime) {
      timeStr = new Date(e.start.dateTime).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    } else if (e.start?.date) {
      timeStr = "All day";
    }
    return `• ${timeStr}: ${e.summary || "Event"}`;
  });

  const openTodos = (data.todos ?? []).filter((i) => !i.done);
  const todoLines = openTodos.map((i) => `• ${i.text}`);

  const todayJobs = (data.jobs ?? []).filter((j) => isToday(j.nextRunAt));
  const jobLines = todayJobs.map((j) => {
    const timeStr = new Date(j.nextRunAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    // A job's objective can be a whole paragraph of instructions: its first sentence is the title (Claude review).
    const title = j.objective.split(/\n|(?<=[.:!?])\s/)[0]!.replace(/[.:]$/, "").slice(0, 70);
    return `• ${timeStr}: ${title}`;
  });

  const sections: string[] = [];
  if (eventLines.length) {
    sections.push(`Calendar:\n${eventLines.join("\n")}`);
  }
  if (todoLines.length) {
    sections.push(`To-dos:\n${todoLines.join("\n")}`);
  }
  if (jobLines.length) {
    sections.push(`Scheduled jobs:\n${jobLines.join("\n")}`);
  }
  if (!sections.length) {
    return "Nothing on today. Enjoy it.";
  }
  const day = refDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return `Today, ${day}\n\n${sections.join("\n\n")}`;
}

interface Item { text: string; attachments?: Attachments }
interface ChatState {
  inbox: Item[];
  /** Stops the task now running (/stop). */
  abort: AbortController | undefined;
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
    if (!s) chats.set(chat, (s = { inbox: [], abort: undefined, waiter: undefined, running: undefined, approvals: Promise.resolve() }));
    return s;
  };

  const send = async (chat: K, text: string) => {
    text = text.replace(/^\s*\[react:[^\]]{1,8}\]\s*/, "");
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

  async function process(chat: K, item: Item): Promise<void> {
    const { text, attachments } = item;
    const cmd = text.trim().toLowerCase();
    if (cmd === "/start" || cmd === "/help") return send(chat, HELP);
    const key = String(chat);
    if (cmd === "/new") {
      delete sessionOf[key];
      saveMap();
      return send(chat, "Started a new conversation.");
    }
    if (cmd === "/list" || cmd === "/lists" || cmd === "/todo") return send(chat, app.lists.show(cmd === "/todo" ? "to-do" : undefined));
    if (cmd === "/today") {
      let events: any[] = [];
      if (app.googleToken) {
        try {
          const token = await app.googleToken(opts.signal);
          if (token) {
            const d = new Date();
            const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).toISOString();
            const endOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).toISOString();
            const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=50&timeMin=${startOfDay}&timeMax=${endOfDay}`;
            const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.any([opts.signal, AbortSignal.timeout(10_000)]) });
            if (res.ok) {
              const data = (await res.json()) as { items?: any[] };
              events = data.items ?? [];
            }
          }
        } catch {
          // ignore calendar fetch errors / offline
        }
      }
      const todos = app.lists.items("to-do");
      const jobs = app.schedule.list();
      const text = buildTodaySummary({ events, todos, jobs });
      return send(chat, text);
    }
    if (cmd === "/automations" || cmd === "/schedules") {
      const jobs = app.schedule.list();
      const { describeRepeat } = await import("../scheduler/store.ts");
      const lines = jobs.map((j) => `• ${j.objective.split(/\n|(?<=[.:])\s/)[0]!.slice(0, 60)}: ${describeRepeat(j)}, next ${new Date(j.nextRunAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}`);
      const auto = globalThis.process.env.IMPEX_PUBLIC_URL && app.googleToken && globalThis.process.env.IMPEX_MEETING_ALERTS !== "off" ? ["• Meeting heads-up: 15 min before each calendar event"] : [];
      return send(chat, [...lines, ...auto].length ? `What I keep up with:\n${[...lines, ...auto].join("\n")}\n\nAsk me to add, change or cancel any of these.` : "No automations yet. Tell me what to do and when, like \"every weekday at 8am, list my unread emails\".");
    }
    if (cmd === "/chats") {
      const list = app.sessions.list(10);
      return send(chat, list.length ? `Recent conversations (reply /switch N):\n${list.map((s, n) => `${n + 1}. ${s.title || "(untitled)"}  ·  ${s.updatedAt.slice(0, 10)}${s.id === sessionOf[key] ? "  (this one)" : ""}`).join("\n")}` : "No conversations yet.");
    }
    const sw = /^\/switch\s+(\d+)$/.exec(cmd);
    if (sw) {
      const s = app.sessions.list(10)[Number(sw[1]) - 1];
      if (!s) return send(chat, "No conversation with that number. Send /chats to see them.");
      sessionOf[key] = s.id;
      saveMap();
      return send(chat, `Continuing "${s.title || "(untitled)"}".`);
    }
    if (cmd === "/restart") {
      const started = app.restart("Restarted from chat.");
      return send(chat, started ? "Restarting IMPEX. I'll be back in about 20 seconds." : "IMPEX cannot restart itself in this mode.");
    }
    const id = sessionOf[key];
    const existing = id ? app.sessions.load(id) : undefined;
    const session = existing ?? app.orchestrator.createSession();
    if (!existing) {
      sessionOf[key] = session.id;
      saveMap();
    }
    const state = stateOf(chat);
    const stop = new AbortController();
    state.abort = stop;
    const typing = opts.typing ? setInterval(() => void opts.typing!(chat).catch(() => {}), 4500) : undefined;
    void opts.typing?.(chat).catch(() => {});
    const files = attachments?.files?.length ? `\n\n(Michael sent ${attachments.files.length === 1 ? "a file" : "files"}, saved at: ${attachments.files.join(", ")})` : "";
    try {
      const reply = await app.orchestrator.handle(session, (text || (attachments?.images?.length ? "(a picture)" : "(a file)")) + files, {
        signal: AbortSignal.any([opts.signal, stop.signal]),
        approve: (req) => askApproval(chat, req),
        ...(attachments?.images?.length ? { images: attachments.images } : {}),
      });
      const notices = reply.notices.map((n) => `! ${n}`).join("\n");
      const body = [reply.text, notices].filter(Boolean).join("\n\n") || "(no reply)";
      await send(chat, body);
      if (opts.sendFile) for (const f of filesIn(reply.text)) await opts.sendFile(chat, f).catch((e) => logErr("file_send_failed", e));
    } catch (e) {
      await send(chat, stop.signal.aborted ? "Stopped." : app.logger.redact(formatError(e)));
    } finally {
      if (typing) clearInterval(typing);
      state.abort = undefined;
    }
  }

  return {
    send,
    askApproval,
    onMessage(chat, text, attachments) {
      const state = stateOf(chat);
      if (text.trim().toLowerCase() === "/stop") {
        state.inbox.length = 0;
        if (state.waiter) state.waiter("no");
        if (state.abort) state.abort.abort();
        else void send(chat, "Nothing is running.");
        return;
      }
      if (state.waiter && !attachments) return state.waiter(text); // answer to the approval question just asked
      state.inbox.push({ text, ...(attachments ? { attachments } : {}) });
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
