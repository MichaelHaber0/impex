// The conversation logic shared by chat interfaces (Telegram, WhatsApp): one session per chat (persisted),
// messages handled in order, /start and /new, and approvals asked in the chat ("Reply yes or no").
// Interfaces only receive messages, check who is allowed, and send text.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import os from "node:os";
import path from "node:path";
import type { ImagePart } from "../models/types.ts";
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import { plainFailure } from "../models/errors.ts";
import { dayAt, isLate, type Due } from "../shared/due.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { plainNotes } from "../shared/plain-notes.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import type { FullAccessTask } from "../override/gate.ts";
import { almostAnswers, answersWithMore, approvalQuestion, asText, yesOrNo } from "../shared/approval.ts";
import { answerOf, duringQuestion, filesNote } from "./questions.ts";
import type { HisAnswer } from "../tools/registry.ts";
import { runFromChat } from "../scheduler/origin.ts";
import type { SessionLog } from "../sessionlog/index.ts";
import { describeOps, opsSnapshot } from "../ops/snapshot.ts";
import { asksRestart, plainOpsCommand } from "./plain-ops.ts";
import { createProgress, type Progress } from "./progress.ts";
import { stoppedByRestart } from "../shared/stopping.ts";
import type { Claim, Outcome } from "../cli/resume.ts";
import type { ChatMessage } from "../models/types.ts";
import { amendsJob, asksForCall, CALL_HINT } from "../call/words.ts";
import { asksStatus, changesPlan, letsGo, saysPause, saysResume, saysStop } from "./orders.ts";
import { asksMore, needsTalk } from "../shared/common-sense.ts";
import { withoutSteer } from "../brain/steer.ts";
import { saysPrivate } from "../models/private-data.ts";
import { answersQuestion, quotedOf, repliedTo, replyContextLine, type Quoted } from "../shared/quoted.ts";

export interface ChatHubOptions<K extends string | number> {
  /** Sends one message; the hub splits long text first (`maxLength`). */
  sendOne: (chat: K, text: string) => Promise<void>;
  /** Sends a whole reply itself (render, split, track; iMessage, ADR-0145). When set, `sendOne` is not used for replies. */
  sendText?: (chat: K, text: string, answers?: number) => Promise<void>;
  mapFile: string; // chat -> session id
  signal: AbortSignal;
  /** Prefix for log events, e.g. "telegram". */
  name: string;
  maxLength?: number;
  approvalTimeoutMs?: number;
  /** Send a file IMPEX made or found (a picture, a document) into the chat. */
  sendFile?: (chat: K, file: string, caption?: string) => Promise<void>;
  /** Deliver a verified chat artifact by its owner-scoped ID. */
  sendArtifact?: (chat: K, id: string) => Promise<void>;
  /** Show "typing..." while IMPEX works (repeated every few seconds). */
  typing?: (chat: K) => Promise<void>;
  /** Hard wall-clock limit for a chat request. */
  taskTimeoutMs?: number;
  /** First and repeat status update delays; typing stops when the first update is sent. */
  progressAfterMs?: number;
  progressEveryMs?: number;
  /** Operating instructions specific to this chat channel; a function is asked for each request (by the chat and its message id). */
  taskInstructions?: string | ((chat: K, messageId?: number) => string);
  /** What to answer to "call me" (ADR-0320): the link to a live call, or why there is none. Unset: the words go to the model. */
  callInvite?: () => string | undefined;
  /**
   * Commands only Michael can type, answered without a model and even while a task runs (the PC kill switch, ADR-0181).
   * Returns the answer, or undefined when the text is not one of them. A question waiting for his answer is declined.
   */
  control?: (text: string) => string | Promise<string> | undefined;
  /**
   * Only for his own iMessage line (ADR-0404): the full access his safeword opens counts for what he writes here, and the line
   * has heard the word before a message gets this far. Everywhere else the hub itself takes the word out, and it opens nothing.
   */
  fullAccess?: () => FullAccessTask;
  /** Delete one of Michael's own messages from the chat: it held his safeword (ADR-0404). */
  unsend?: (chat: K, messageId: number) => Promise<void>;
  /** Put an emoji reaction on one of Michael's messages (a reply's [react:EMOJI] marker). */
  react?: (chat: K, messageId: number, emoji: string) => Promise<void>;
  /**
   * Where messages that were received but not yet answered are kept (bug B-10: the queue lived in memory only, so a
   * restart dropped it without a word). At the next start a message that never began is handled, and one that was
   * being worked on goes on from where it stopped (ADR-0301) or is reported, never run again. Unset: nothing is kept.
   */
  queueFile?: string;
  /**
   * The record of each conversation, reviewed for defects when it is over (ADR-0185). Michael's own chats: redacted text is
   * kept. Unset: nothing is recorded.
   */
  sessionLog?: SessionLog;
}

const REACT_MARK = /[*_]{0,2}\[react:([^\]]{1,8})\][*_]{0,2}/g;

/** A reply's [react:EMOJI] marker (anywhere, also inside * or _ markup) and the text without any marker. */
export function takeReaction(text: string): { emoji?: string; text: string } {
  const emoji = [...text.matchAll(REACT_MARK)][0]?.[1]?.trim();
  const rest = text.replace(REACT_MARK, "").replace(/[ \t]{2,}/g, " ").trim();
  return emoji ? { emoji, text: rest } : { text: rest };
}

/** What came with a message besides its text. */
export interface Attachments {
  images?: ImagePart[];
  /** Files Michael sent, already saved on this computer. */
  files?: string[];
}

/** Longer than one model call waits for a model by itself (IMPEX_MAX_WAIT_MIN, 3 by default): only then is he told. */
const LONG_WAIT_MS = 4 * 60_000;
const HELP = [
  "IMPEX here: everything the window does works in this chat.",
  "Send text, voice notes, photos (I can see them) or files (I save and use them).",
  "/new  start a fresh conversation",
  "/chats  your recent conversations; /switch 2 to continue one",
  "/deleted  conversations you deleted; /restore 1 brings one back",
  "/history  what I did today; also /history yesterday, /history week sent",
  "/automations  what I run on a schedule for you",
  "/list  your lists (to-do, groceries...); just say \"add eggs to groceries\"",
  "/today  Michael's day at a glance",
  "\"stress test your models\"  every free one gets a real job; you hear which work, for $0",
  "ultracode <job>  a team of sub-agents investigates in parallel, findings are checked, then I build it",
  "deepcode <job>  one long run on the best coding models until it is built, tested and bug-checked",
  "/goal <what>  I keep at it until the whole of it is done well; /goal shows how far, /goal stop holds it",
  "/stop  stop what I'm doing now",
  "/halt [why]  emergency stop: nothing that changes anything runs until /unhalt",
  "/ops  missions, queue, what waits for you, cost and the stop",
  "/approvals  questions waiting for your yes or no; /approve 1, /deny 1",
  "/reset  restart IMPEX",
  "/help  this list",
].join("\n");

import { atCopyBlocks, filesIn, withoutDownloadLinks } from "../shared/reply-files.ts";
import { readArtifact } from "../tools/builtin/artifacts.ts";
export { filesIn };

/** A live call in a chat (ADR-0320): takes what IMPEX would have texted. False: the call is over, text it. */
export interface CallSink { say(text: string, kind: "reply" | "command"): boolean }
/** What became of a spoken sentence: a new request, added to the one running, a control word, or refused because a question waits in the chat. */
export type SpokenOutcome = "task" | "added" | "command" | "asking";

export interface ChatHub<K extends string | number> {
  /** A live call begins (or, with undefined, ends) in this chat. */
  attachCall(chat: K, call: CallSink | undefined): void;
  /**
   * A sentence Michael said on the live call. Same conversation, queue and jobs as his typed messages, with less power: a
   * misheard word may stop or pause work, but it never runs a slash command, lifts the emergency stop, touches the PC switch
   * or answers an approval question. `barge`: he talked over IMPEX, so a bare "stop" means "stop talking".
   */
  onSpoken(chat: K, text: string, o?: { barge?: boolean }): SpokenOutcome;
  /**
   * A message from an allowed chat; `messageId` lets IMPEX react to it. `quoted`: the IMPEX messages it is an inline reply
   * to. They are context for the model and never part of what he wrote (E-930).
   */
  onMessage(chat: K, text: string, attachments?: Attachments, messageId?: number, quoted?: readonly Quoted[]): void;
  /** Michael reacted to a message (`said`, when it is still known): told to IMPEX with his next message in this chat. */
  noteReaction(chat: K, emoji: string, said?: string): void;
  send(chat: K, text: string): Promise<void>;
  askApproval(chat: K, req: ApprovalRequest, signal?: AbortSignal): Promise<boolean>;
  /** Resolves when every chat's queue is done. */
  idle(): Promise<void>;
  /** A task or an approval question is open in this chat: a new message is a correction, answer or side request. */
  busy(chat: K): boolean;
  /** An approval question is waiting for this chat's answer. */
  asking(chat: K): boolean;
  /** He opened full access (ADR-0404): that answers the question waiting here, unless it is one that always needs his own yes. */
  opened(chat: K, typed: number): "answered" | "stays" | undefined;
}

const APPROVAL_TIMEOUT_MS = 10 * 60_000;
const QUESTION_TIMEOUT_MS = 15 * 60_000;
/** A yes this soon after his last answer was written before he could read a question shown in between. */
const READ_MS = 3_000;

/** The finished answer to a message whose work began at `at`, as the conversation holds it; undefined when it was not finished. */
function answered(messages: ChatMessage[], at: string): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || last.internal || last.toolCalls?.length || !last.at || Date.parse(last.at) < Date.parse(at)) return undefined;
  return last.text.trim() || undefined;
}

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
  todos?: Array<{ text: string; done: boolean; on?: Due | null }>;
  jobs?: Array<{ objective: string; nextRunAt: string }>;
  /** Yearly days within a week, and who has waited too long (ADR-0433). */
  people?: string[];
  /** What comes due, by his emails (E-2324). */
  due?: string[];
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
  const day0 = dayAt(now, localZone()), rank = (i: { on?: Due | null }) => (!i.on ? 2 : isLate(i.on, now, localZone()) ? 0 : i.on.day === day0 ? 1 : 2);
  const todoLines = openTodos.toSorted((a, b) => rank(a) - rank(b)).map((i) => `• ${i.text}${[" (overdue)", " (due today)", ""][rank(i)]}`);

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
  if (data.due?.length) sections.push(`Due, by your emails:\n${data.due.map((l) => `• ${l}`).join("\n")}`);
  if (data.people?.length) {
    sections.push(`People:\n${data.people.map((l) => `• ${l}`).join("\n")}`);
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

interface Item { /** When it was received. */ at?: number; text: string; attachments?: Attachments; /** The IMPEX messages it is an inline reply to. */ quoted?: readonly Quoted[]; /** Runs alongside the main task, in a session of its own. */ side?: boolean; messageId?: number; /** Its entry in the queue file. */ entry?: string; /** Work a restart cut off, carried on in the conversation it was in. */ resume?: Claim; session?: string; /** With `resume`: it goes on in this chat's own conversation, so it waits its turn there (ADR-0514). */ inTurn?: boolean; /** Said on a live call; `added` holds what he said next, for the running task to take in. */ call?: { added: string[] };
  /** What he wrote about this request while it ran ("no, make it 6 pm"): the task reads it at its next step (E-1525). */ about?: Item[]; /** In the conversation record already. */ noted?: boolean; /** What this message answers, when the conversation does not show it. */ hint?: string; /** Counts from when he sent it, however long it waits its turn. */ fullAccess?: FullAccessTask }
interface QueueEntry<K> { id: string; chat: K; text: string; files?: string[]; quoted?: readonly Quoted[]; messageId?: number; state: "queued" | "running"; at: string; /** The conversation it runs in and when it began, once it does. */ session?: string; began?: string }
/** A message that waited longer than this across a restart is reported, not run: it may no longer be wanted. */
const QUEUE_MAX_AGE_MS = 12 * 3_600_000;
interface ChatState {
  inbox: Item[];
  /** Michael's reactions not yet shown to IMPEX. */
  reactions: Quoted[];
  /** Stops the task now running (/stop). */
  abort: AbortController | undefined;
  /** The yes or no question that is open: how it is answered, which tool it is about, and the request that asked. */
  waiter: { done: (said: "yes" | "no" | "other") => void; tool: string; item?: Item | undefined; again?: boolean } | undefined;
  /** That question as it was sent and when, so an inline reply to another message is not taken for its answer. */
  question?: { text: string; at: number; pointed?: boolean } | undefined;
  /** What a task of this chat asked him (E-1410): his next message answers it, unless it is a command. */
  wants?: { text: string; answer(a: HisAnswer): void; end(): void; longer(): void } | undefined;
  /** When his last answer to an approval or a question came. */
  answeredAt?: number;
  /** What it is about (ADR-0404). */
  asked?: { stays: boolean; at: number } | undefined;
  running: Promise<void> | undefined;
  approvals: Promise<unknown>; // tail of this chat's approval questions
  /** Tasks running alongside the main one (several messages at once). */
  side: Set<AbortController>;
  /** What each running task is, for "what are you doing" and for pausing it. */
  jobs: Map<AbortController, { text: string; at: number; progress: Progress; item: Item }>;
  /** The last request he sent, until something is answered in this chat: a message that says nothing by itself is about it. */
  latest?: Item | undefined;
  /** Asked and answered beside the main request, and not yet part of the conversation (E-1525). */
  beside: ChatMessage[];
  /** Requests cut short by "pause", offered back when the person says continue. */
  paused: Array<{ text: string; quoted?: readonly Quoted[] }>;
  /** Conversations of this chat whose task a restart cut off: /stop also ends one that is waiting to go on. */
  resuming: Map<string, string | undefined>;
  /** The live call open in this chat, and the spoken request that is running. */
  call?: CallSink | undefined;
  spoken?: { item: Item; at: number } | undefined;
}
const MAX_SIDE = 3;
/** How much of the talk a request that starts beside another one is given: messages, and characters of each. */
const TALK = { messages: 8, chars: 1_500 };
/** Adds to or corrects the request before it ("no, make it 6 pm", "also in spanish", "continue"), rather than asking something new. */
const addsTo = (text: string): boolean => !asksMore(text) && (needsTalk(text) || (amendsJob(text) && !/^\s*(?:add|remove|use|don['’]?t|when)\b/i.test(text)));

/** IMPEX's own pause notice. "Continue" sent as an inline reply picks up the paused request only when it answers this one. */
const PAUSED_NOTICE = /^Paused: /;
const since = (at: number) => { const s = Math.max(1, Math.round((Date.now() - at) / 1000)); return s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`; };
const brief = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 100);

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
  opts.sessionLog?.start();
  const rec = (chat: K) => ({ channel: opts.name, chat, level: "owner" as const });
  const sessionOf = loadMap(opts.mapFile, (detail) => app.logger.warn(`${opts.name}_map_reset`, { detail }));
  const saveMap = () => {
    try {
      const tmp = `${opts.mapFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ chats: sessionOf }, null, 2));
      renameRetry(tmp, opts.mapFile);
    } catch (e) {
      logErr("map_save_failed", e);
    }
  };
  // Messages received and not yet answered, on disk (B-10). Commands (/new, /reset) are never kept: they are instant,
  // and a /reset read back after the restart would restart again.
  let queue: QueueEntry<K>[] = [];
  let entrySeq = 0;
  const saveQueue = () => {
    if (!opts.queueFile) return;
    try {
      const tmp = `${opts.queueFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ queue }, null, 1));
      renameRetry(tmp, opts.queueFile);
    } catch (e) {
      logErr("queue_save_failed", e);
    }
  };
  const keep = (chat: K, item: Item): void => {
    if (!opts.queueFile || item.text.trim().startsWith("/") || (!item.text.trim() && !item.attachments?.files?.length)) return;
    item.entry = `${Date.now().toString(36)}-${++entrySeq}`;
    queue.push({ id: item.entry, chat, text: app.logger.redact(item.text), ...(item.attachments?.files?.length ? { files: item.attachments.files } : {}), ...(item.quoted?.length ? { quoted: item.quoted.map((q) => ({ ...q, ...(q.said ? { said: app.logger.redact(q.said) } : {}) })) } : {}), ...(item.messageId !== undefined ? { messageId: item.messageId } : {}), state: "queued", at: new Date().toISOString() });
    saveQueue();
  };
  const forget = (ids: Array<string | undefined>): void => {
    const gone = new Set(ids.filter(Boolean));
    if (!gone.size || !queue.some((q) => gone.has(q.id))) return;
    queue = queue.filter((q) => !gone.has(q.id));
    saveQueue();
  };
  const chats = new Map<K, ChatState>();
  const stateOf = (chat: K): ChatState => {
    let s = chats.get(chat);
    if (!s) chats.set(chat, (s = { inbox: [], reactions: [], abort: undefined, waiter: undefined, running: undefined, approvals: Promise.resolve(), side: new Set(), jobs: new Map(), beside: [], paused: [], resuming: new Map() }));
    return s;
  };

  /** `answers`: the messageId of the message this reply answers (an interface may reply to it natively). False: some of it did not go out. */
  const post = async (chat: K, text: string, answers?: number): Promise<boolean> => {
    text = takeReaction(text).text;
    if (!text) return true;
    if (opts.sendText) {
      try { await opts.sendText(chat, text, answers); return true; } catch (e) { logErr("send_failed", e); opts.sessionLog?.note(rec(chat), { t: "send_failed", detail: sendError(e) }); }
      return false;
    }
    let whole = true;
    const shown = opts.sendFile || opts.sendArtifact ? withoutDownloadLinks(text) : text;
    for (const part of atCopyBlocks(shown).flatMap((p) => splitMessage(p.text, opts.maxLength))) {
      try {
        await opts.sendOne(chat, part);
      } catch (e) {
        whole = false;
        logErr("send_failed", e);
        opts.sessionLog?.note(rec(chat), { t: "send_failed", detail: sendError(e) });
      }
    }
    return whole;
  };
  /** A stored file for a chat that only takes files from disk: put there under its real name for as long as the sending takes. */
  async function sendStored(chat: K, id: string): Promise<void> {
    const made = readArtifact(app.config.dataDir, id);
    if (!made) throw new Error("The requested owner artifact is unavailable.");
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-send-"));
    try {
      const file = path.join(folder, made.name);
      fs.writeFileSync(file, made.bytes, { mode: 0o600 });
      await opts.sendFile!(chat, file);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
  const sendChat = async (chat: K, text: string, answers?: number): Promise<void> => { await post(chat, text, answers); };
  const sendError = (e: unknown) => app.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200);

  /** What the next message from this chat that arrives AFTER now says to the question. Queued messages are never answers. */
  function nextReply(state: ChatState, tool: string, item: Item | undefined, timeoutMs: number, signal: AbortSignal = opts.signal): Promise<"yes" | "no" | "other" | ""> {
    if (signal.aborted) return Promise.resolve("");
    return new Promise((resolve) => {
      const done = (said: "yes" | "no" | "other" | "") => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        state.waiter = undefined;
        resolve(said);
      };
      const onAbort = () => done("");
      const timer = setTimeout(() => done(""), timeoutMs);
      signal.addEventListener("abort", onAbort, { once: true });
      state.waiter = { done, tool, item };
    });
  }

  /** One question at a time per chat (a chat task and a scheduled job may both ask): the next waits its turn. `item`: the request that asks. */
  function askApproval(chat: K, req: ApprovalRequest, signal: AbortSignal = opts.signal, item?: Item): Promise<boolean> {
    const state = stateOf(chat);
    const answer = state.approvals.then(async () => {
      if (signal.aborted) return false;
      state.call?.say("I need a yes or no from you for that. I texted you the question.", "command");
      const before = state.answeredAt ?? -Infinity;
      const question: { text: string; at: number; pointed?: boolean } = { text: approvalQuestion(req), at: Date.now() };
      await sendChat(chat, question.text);
      state.question = question;
      state.asked = { stays: item === undefined || Boolean(req.stays), at: question.at };
      let said = await nextReply(state, req.tool, item, opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS, signal);
      for (let told = false; said === "yes" && !question.pointed && Date.now() - before < READ_MS; told = true) {
        if (!told) await sendChat(chat, "That yes came before you could read this question. If it is meant for it, reply yes once more, else no: yes or no?");
        said = await nextReply(state, req.tool, item, opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS, signal);
      }
      state.question = undefined;
      state.asked = undefined;
      if (said === "" || said === "other") req.unanswered = said || "silence";
      if (!signal.aborted) opts.sessionLog?.note(rec(chat), { t: "approval", tool: req.tool, outcome: said === "" ? "timeout" : said === "yes" ? "yes" : "no" });
      return said === "yes"; // only a clear yes approves
    });
    state.approvals = answer.catch(() => {});
    return answer;
  }

  /** A question of the task that runs in this chat (E-1410): asked here, and what he writes next answers it, unless it is a command. */
  function askHere(chat: K, q: { question: string; kind: "text" | "done" }, signal: AbortSignal): Promise<HisAnswer | undefined> {
    const state = stateOf(chat);
    const answer = state.approvals.then(async () => {
      if (signal.aborted) return undefined;
      state.call?.say("I need something from you for that. I texted you the question.", "command");
      if (!(await post(chat, q.kind === "done" ? `${q.question}\n\nReply "done" here when you did it.` : q.question))) throw new Error("The question could not be sent.");
      if (signal.aborted) return undefined;
      return new Promise<HisAnswer | undefined>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = (a?: HisAnswer) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", end);
          state.wants = undefined;
          resolve(a);
        };
        const end = () => done();
        const longer = () => { clearTimeout(timer); timer = setTimeout(end, QUESTION_TIMEOUT_MS); };
        longer();
        signal.addEventListener("abort", end, { once: true });
        state.wants = { text: q.question, answer: done, end, longer };
      });
    });
    state.approvals = answer.catch(() => {});
    return answer;
  }

  async function process(chat: K, item: Item): Promise<void> {
    const { text, attachments } = item;
    // A spoken request is answered on the call while it lasts, in the chat after it (ADR-0320).
    const send: typeof sendChat = async (to, body, answers) => {
      if (item.call && stateOf(to).call?.say(takeReaction(body).text, "reply")) return;
      return sendChat(to, body, answers);
    };
    const cmd = item.call ? "" : text.trim().toLowerCase();
    if (cmd === "/start" || cmd === "/help") return send(chat, HELP);
    const key = String(chat);
    if (cmd === "/new") {
      stateOf(chat).beside.length = 0;
      delete sessionOf[key];
      saveMap();
      void opts.sessionLog?.end(rec(chat), "new");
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
      const jobs = app.schedule.list(), people = app.people.today(Date.now()), due = app.bills.today();
      const text = buildTodaySummary({ events, todos, jobs, people, due });
      if (events.length || people.length || due.length) app.toldPrivate(text);
      return send(chat, text);
    }
    if (cmd === "/automations" || cmd === "/schedules") {
      const jobs = app.schedule.list();
      const { describeRepeat } = await import("../scheduler/store.ts");
      const { localWhen } = await import("../scheduler/time.ts");
      const zone = localZone(); // the server runs on UTC; Michael reads his own time
      const lines = jobs.map((j) => `• ${(j.message ?? j.objective).split(/\n|(?<=[.:])\s/)[0]!.slice(0, 60)}: ${describeRepeat(j)}, next ${localWhen(Date.parse(j.nextRunAt), zone)}`);
      const auto = globalThis.process.env.IMPEX_PUBLIC_URL && app.googleToken && globalThis.process.env.IMPEX_MEETING_ALERTS === "on" ? ["• Meeting heads-up: 15 min before each calendar event"] : [];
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
      stateOf(chat).beside.length = 0;
      sessionOf[key] = s.id;
      saveMap();
      return send(chat, `Continuing "${s.title || "(untitled)"}".`);
    }
    // Deleted in the window, and wanted back (GitHub 301).
    const back = /^\/(?:deleted|restore(?:\s+(\d+))?)$/.exec(cmd);
    if (back) {
      const list = app.sessions.deleted(10), s = back[1] ? list[Number(back[1]) - 1] : undefined;
      if (!s) return send(chat, list.length ? `${back[1] ? "No deleted conversation with that number. " : ""}Deleted conversations (reply /restore N):\n${list.map((x, n) => `${n + 1}. ${x.title}  ·  deleted ${localWhen(Date.parse(x.deletedAt), localZone())}`).join("\n")}` : "No deleted conversations.");
      const r = app.sessions.restore(s.key);
      return send(chat, typeof r === "object" ? `"${r.title}" is back. /chats shows it.` : r === "taken" ? `"${s.title}" is there already.` : `"${s.title}" cannot be read any more, so it cannot come back.`);
    }
    const history = /^\/history(?:\s+(.*))?$/s.exec(cmd);
    if (history) return send(chat, app.activity.command(history[1]));
    const id = item.side ? undefined : sessionOf[key];
    const existing = id ? app.sessions.load(id) : undefined;
    const session = existing ?? app.orchestrator.createSession(); // a side task gets a conversation of its own ...
    const before = item.side && !item.resume ? talkSoFar(chat) : undefined; // ... that begins with the talk it is part of (E-1525)
    if (before) session.messages.push(...before.messages);
    if (!existing && !item.side && !item.resume) {
      sessionOf[key] = session.id;
      saveMap();
    }
    const state = stateOf(chat);
    const stop = new AbortController();
    const deadline = new AbortController();
    // No cutoff unless one is set: Michael wants tasks to run until done or until he sends /stop (ADR-0076).
    const timeoutMs = opts.taskTimeoutMs ?? app.config.limits.maxTimeMs;
    let timedOut = false;
    const taskSignal = AbortSignal.any([opts.signal, stop.signal, deadline.signal]);
    let typing: ReturnType<typeof setInterval> | undefined;
    let progress: ReturnType<typeof setTimeout> | undefined;
    let progressRepeat: ReturnType<typeof setInterval> | undefined;
    const timeLimit = timeoutMs > 0 ? setTimeout(() => { timedOut = true; deadline.abort(); }, timeoutMs) : undefined;
    timeLimit?.unref?.();
    if (item.side) state.side.add(stop); else state.abort = stop;
    const progressOf = createProgress();
    state.jobs.set(stop, { text: text.trim().slice(0, 600), at: Date.now(), progress: progressOf, item });
    const entry = queue.find((q) => q.id === item.entry);
    if (entry) { entry.state = "running"; entry.session = item.session ?? session.id; entry.began = new Date().toISOString(); saveQueue(); }
    let later = false; // it waits to go on: its entry stays
    if (item.call) state.spoken = { item, at: Date.now() };
    const instructions = [typeof opts.taskInstructions === "function" ? opts.taskInstructions(chat, item.messageId) : opts.taskInstructions,
      item.call ? CALL_HINT + othersRunning(state, stop) : "", before?.note ?? "", item.hint ?? ""].filter(Boolean).join("\n\n");
    if (opts.typing) typing = setInterval(() => void opts.typing!(chat).catch(() => {}), 4500);
    void opts.typing?.(chat).catch(() => {});
    progress = setTimeout(() => {
      if (typing) clearInterval(typing);
      typing = undefined;
      let count = 0;
      const update = () => {
        if (taskSignal.aborted || (item.call && state.call)) return; // on a call the page itself says it is still working
        if (progressOf.waitsUntil()) return tellOfWait();
        count++;
        const where = progressOf.line();
        void send(chat, count === 1
          ? `Still working on that (${where}). I’ll send the result here when it’s ready; /stop cancels it.`
          : `Still working (${where}). Send /stop to cancel.`);
      };
      update();
      progressRepeat = setInterval(update, opts.progressEveryMs ?? 120_000);
      progressRepeat.unref?.();
    }, opts.progressAfterMs ?? 60_000);
    progress.unref?.();
    // A job that waits for a model says so once, with the time; again only after an hour, then two, four, eight (E-2467).
    let toldOfWait = 0, tellAgain = 0;
    const tellOfWait = () => {
      const until = progressOf.waitsUntil();
      if (!until || taskSignal.aborted || (item.call && state.call) || Date.now() < tellAgain) return;
      tellAgain = Date.now() + 3_600_000 * 2 ** toldOfWait++;
      void send(chat, `None of my models can answer right now: they are at their limits or busy. I try again at about ${localWhen(until, localZone())} and go on by myself. /stop cancels it.`);
    };
    const onWait = (_provider: unknown, ms: number) => { if (ms >= LONG_WAIT_MS) { progressOf.onWait(ms); tellOfWait(); } };
    let rejectAbort!: (reason: Error) => void;
    const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
    const onAbort = () => rejectAbort(new Error(timedOut ? "Chat task timed out." : "Chat task stopped."));
    taskSignal.addEventListener("abort", onAbort, { once: true });
    if (taskSignal.aborted) onAbort();
    const files = attachments?.files?.length ? `\n\n${filesNote(attachments.files)}` : "";
    // A short reply ("continue", "fix it", "show me") is tied to the mission of the IMPEX notification it most likely answers,
    // from the history every channel shares, so it works whichever channel the notification came on (ADR-0240).
    // Sent as an inline reply, it is about the notification he replied to and no other.
    const followNote = item.side || item.resume ? undefined : app.notifier.followUp(text, repliedTo(item.quoted));
    // What he pointed at goes beside his words, never into them (E-930): the model is told, the code that reads him is not.
    const quoted = [...(item.quoted ?? []), ...(item.side || item.resume ? [] : state.reactions.splice(0))];
    let handling: Promise<Outcome> | undefined;
    try {
      const run = (): Promise<Outcome> => item.resume ? item.resume.run({
        signal: taskSignal, onStep: progressOf.onStep, onPlan: progressOf.onPlan,
        ...(instructions ? { systemHint: instructions } : {}),
        ...(quoted.length ? { quoted } : {}),
        approve: (req) => askApproval(chat, req, taskSignal, item),
        ask: (q, signal) => askHere(chat, q, signal),
        say: (line) => void send(chat, line),
      }) : app.orchestrator.handle(session, (text || (attachments?.images?.length ? "(a picture)" : "(a file)")) + files, {
        signal: taskSignal,
        onStep: progressOf.onStep,
        onPlan: progressOf.onPlan,
        onWait,
        // The follow-up note is out of band: code that reads his words (rules, authorizations) never sees it as his text.
        ...(instructions || followNote ? { systemHint: [instructions, followNote].filter(Boolean).join("\n\n") } : {}),
        ...(quoted.length ? { quoted } : {}),
        ...(item.call ? { spoken: true, inbox: () => item.call!.added.splice(0) }
          // Read means kept: the task saves it with its conversation in the same step, so it leaves the queue file here.
          : { inbox: () => { const read = (item.about ?? []).splice(0); forget(read.map((m) => m.entry)); return read.map((m) => m.text); } }),
        ...(item.side && sessionOf[key] ? { talk: sessionOf[key] } : {}),
        ...(item.fullAccess ? { fullAccess: item.fullAccess } : {}),
        approve: (req) => askApproval(chat, req, taskSignal, item),
        ask: (q, signal) => askHere(chat, q, signal),
        ...(attachments?.images?.length ? { images: attachments.images } : {}),
      }).then((reply) => ({ reply }));
      // Tools see which chat asked (a reminder set here is sent back here).
      handling = typeof chat === "number" ? runFromChat({ channel: opts.name, chatId: chat }, run) : run();
      const outcome = await Promise.race([handling, aborted]);
      if (!outcome.reply) {
        later = outcome.again !== undefined;
        if (outcome.say) await send(chat, outcome.say);
        return;
      }
      const reply = outcome.reply;
      opts.sessionLog?.task(rec(chat), reply, Date.now() - (item.at ?? Date.now()));
      const notices = plainNotes(reply.notices);
      const { emoji, text: said } = takeReaction(reply.text);
      let reactedOk = false;
      if (emoji && opts.react && item.messageId !== undefined) {
        try { await opts.react(chat, item.messageId, emoji); reactedOk = true; }
        catch (e) { logErr("react_failed", e); }
      }
      // A reply that is only a reaction sends nothing more; if the reaction could not be set, the emoji is sent instead.
      const body = [said || (emoji && !reactedOk ? emoji : ""), notices].filter(Boolean).join("\n\n") || (emoji ? "" : "(no reply)");
      // No quote of his message in front of the answer: Michael asked several times for it to go (2026-11-26).
      if (body === "(no reply)") opts.sessionLog?.note(rec(chat), { t: "reply_empty" });
      state.latest = undefined; // from here on "no" and "the second one" are about this answer
      // The mark goes with the words (S-02): what his mail says, or what he called confidential, stays with providers that do not train on it.
      const mark = reply.private ? { privateData: true } : {};
      if (item.side && said) state.beside.push({ role: "user", text, at: new Date(item.at ?? Date.now()).toISOString(), ...mark }, { role: "assistant", text: said, at: new Date().toISOString(), ...mark });
      if (body) await send(chat, body, item.messageId);
      if (opts.sendFile || opts.sendArtifact) {
        const sources = [reply.text, ...reply.steps.filter((step) => step.ok).map((step) => step.output)].join("\n");
        if (opts.sendFile) for (const f of filesIn(sources)) {
          try { await opts.sendFile(chat, f); }
          catch (e) { logErr("file_send_failed", e); await send(chat, "I made the file but could not attach it: " + path.basename(f) + "."); }
        }
        // Every file the answer names, and one it does not name by its name: a file made again is sent once, as the last one
        // (E-1602), while two of one name that the answer names apart are both sent (E-1775).
        const links = (text: string) => [...text.matchAll(/(?:\[([^\]\n]+)\]\()?\/v1\/artifacts\/([a-f0-9-]{36})(?![\w-])/g)].map(([, name, id]) => [name ?? id!, id!] as const);
        const named = links(reply.text), names = new Set(named.map(([name]) => name));
        const made = new Map(links(sources).filter(([name]) => !names.has(name)));
        const sendArtifact = opts.sendArtifact ?? ((to: K, id: string) => sendStored(to, id));
        for (const id of [...new Set([...named.map(([, id]) => id), ...made.values()])].slice(0, 5)) {
          try { await sendArtifact(chat, id); }
          catch (e) { logErr("artifact_send_failed", e); await send(chat, "I could not attach the generated file. It is available in the owner dashboard."); }
        }
      }
    } catch (e) {
      const log = opts.sessionLog;
      if (log) {
        const ms = Date.now() - (item.at ?? Date.now());
        if (timedOut) log.note(rec(chat), { t: "timeout", ms });
        else if (opts.signal.aborted && !stop.signal.aborted) log.note(rec(chat), { t: "restart_cut", count: 1 }); // IMPEX itself stopped
        else if (stop.signal.aborted) log.note(rec(chat), { t: "stopped", ms });
        else log.note(rec(chat), { t: "error", ms, detail: app.logger.redact(formatError(e)).replace(/\s+/g, " ").slice(0, 200) });
      }
      await send(chat, timedOut
        ? "I stopped this request after " + Math.ceil(timeoutMs / 60_000) + " minutes. Send it again in a smaller part if you still need it."
        : stop.signal.aborted ? "Stopped."
        : opts.signal.aborted ? (stoppedByRestart(opts.signal) && !attachments?.images?.length ? "I'm restarting. I'll go on with this by myself when I'm back." : "Stopped.") : app.logger.redact(plainFailure(e)));
    } finally {
      if (timeLimit) clearTimeout(timeLimit);
      if (progress) clearTimeout(progress);
      if (progressRepeat) clearInterval(progressRepeat);
      if (typing) clearInterval(typing);
      taskSignal.removeEventListener("abort", onAbort);
      if (item.side) state.side.delete(stop); else state.abort = undefined;
      state.jobs.delete(stop);
      if (state.spoken?.item === item) state.spoken = undefined;
      // Said too late for the task to take in: it becomes a request of its own, never lost.
      const late = stop.signal.aborted || opts.signal.aborted ? [] : item.call?.added.splice(0) ?? [];
      if (late.length) setImmediate(() => { if (!opts.signal.aborted) enqueue(chat, { text: late.join(" "), call: { added: [] } }); });
      // The same for what he typed: the next message of the talk. After a stop it goes with the request it was about.
      const unread = item.about?.splice(0) ?? [];
      if (stop.signal.aborted) forget(unread.map((m) => m.entry));
      else if (!opts.signal.aborted) {
        if (item.side) setImmediate(() => { for (const m of unread) if (!opts.signal.aborted) enqueue(chat, m); });
        else state.inbox.unshift(...unread);
      }
      if (before && !item.resume) {
        session.messages.splice(0, before.messages.length); // its own part only: the talk is kept once, in the conversation it came from
        try { app.sessions.save(session); } catch (e) { logErr("talk_save_failed", e); }
      }
      // A stopped task may still be saving what it did: what was answered beside it is added after that.
      if (stop.signal.aborted && handling) void handling.catch(() => {}).then(() => joinTalk(chat));
      else joinTalk(chat);
      // IMPEX itself is stopping (a restart): the entry stays, so the next start says this request was cut off.
      if (!later && (!opts.signal.aborted || stop.signal.aborted)) forget([item.entry]);
    }
  }

  /** The talk a request that starts beside another one belongs to: the last messages of this chat and what is being answered now. */
  const talkSoFar = (chat: K): { messages: ChatMessage[]; note: string } => {
    const state = stateOf(chat);
    const id = sessionOf[String(chat)];
    const all = [...(id ? app.sessions.load(id)?.messages ?? [] : []), ...state.beside], now = [...state.jobs.values()].filter((j) => j.text);
    // An answer about his mail carries no mark of its own, the tool result before it does, and that one is not copied: one mark in the conversation
    // counts for all of it, as it does when the conversation itself goes on (S-02).
    const mark = all.some((m) => m.privateData === true) || now.some((j) => saysPrivate(j.text)) ? { privateData: true } : {};
    const saved = all.filter((m) => (m.role === "user" || m.role === "assistant") && !m.internal && m.text.trim())
      // What IMPEX wrote to start a run keeps its marks: only `request` of it is his (ADR-0377).
      .map((m) => ({ role: m.role, text: withoutSteer(m.text).slice(0, TALK.chars), ...(m.request !== undefined ? { request: m.request } : {}), ...(m.untrusted ? { untrusted: true } : {}), ...(m.at ? { at: m.at } : {}), ...mark }));
    const running = now.filter((j) => !saved.some((m) => m.role === "user" && m.text.startsWith(j.text))).map((j) => ({ role: "user" as const, text: j.text, at: new Date(j.at).toISOString(), ...mark }));
    const note = now.length ? `This message came while you were still answering his message before it (${now.map((j) => `"${brief(j.text)}"`).join(", ")}). That one is being answered separately: answer only the message below, and use the talk above for what it refers to.` : "";
    return { messages: [...saved, ...running].slice(-TALK.messages), note };
  };
  /** What was answered beside the main request becomes part of the conversation, once nothing else is writing it. */
  const joinTalk = (chat: K): void => {
    const state = stateOf(chat);
    const id = sessionOf[String(chat)];
    if (!state.beside.length || state.abort || !id) return;
    try {
      const s = app.sessions.load(id);
      if (!s) return;
      s.messages.push(...state.beside);
      app.sessions.save(s);
      state.beside.length = 0;
    } catch (e) { logErr("talk_save_failed", e); }
  };

  /** What else is being worked on, for a spoken request that starts beside it. */
  const othersRunning = (state: ChatState, mine: AbortController): string => {
    const others = [...state.jobs].filter(([key]) => key !== mine).map(([, j]) => `"${brief(j.text)}" (${j.progress.lineElsewhere()})`);
    return others.length ? ` Also running now, in the background: ${others.join("; ")}.` : "";
  };

  const hub: ChatHub<K> = {
    send: sendChat,
    attachCall(chat, call) { stateOf(chat).call = call; },
    onSpoken(chat, text, o = {}) {
      const state = stateOf(chat);
      const tell = (line: string) => { state.call?.say(line, "command"); };
      const words = app.safeword.clean(text).trim().replace(/^\/+/, "");
      if (!words && text.trim()) { tell("I don't take your safeword on a call. Type it in our chat."); return "command"; }
      const running = Boolean(state.abort) || state.side.size > 0;
      const bareStop = saysStop(words);
      if (o.barge && bareStop) { tell("Okay."); return "command"; }
      const ops = plainOpsCommand(words);
      if (ops === "/unhalt") { tell("For safety I only lift the emergency stop by text. Text me: all clear."); return "command"; }
      if ((state.waiter || state.wants) && !bareStop && !ops) { tell("I texted you a question first. Answer it there and I'll go on."); return "asking"; }
      if (ops || (running && (bareStop || asksStatus(words) || saysPause(words) || changesPlan(words) !== undefined)) || (!running && state.paused.length > 0 && (saysResume(words) || bareStop))) {
        // Work he typed answers in the chat when it stops: the caller hears it too.
        if (bareStop && running && !state.spoken) tell("Stopped.");
        receive(chat, words, undefined, undefined, true);
        return "command";
      }
      const job = state.spoken;
      // Said while his last spoken request is still being taken in, or clearly about the job that is running: one request.
      if (job && (Date.now() - job.at < 6_000 || amendsJob(words))) { job.item.call!.added.push(words); return "added"; }
      enqueue(chat, { text: words, call: { added: [] } });
      return "task";
    },
    askApproval: (chat, req, signal) => askApproval(chat, req, signal),
    noteReaction(chat, emoji, said) {
      const state = stateOf(chat);
      state.reactions = [...state.reactions, { reaction: emoji, ...(said ? { said } : {}) }].slice(-5);
    },
    onMessage: (chat, text, attachments, messageId, quoted) => receive(chat, text, attachments, messageId, false, quoted),
    busy(chat) {
      const state = chats.get(chat);
      return Boolean(state && (state.running || state.side.size > 0 || state.waiter || state.wants));
    },
    asking(chat) {
      const state = chats.get(chat);
      return Boolean(state?.waiter || state?.wants);
    },
    opened(chat, typed) {
      const state = chats.get(chat);
      if (!state?.waiter) return undefined;
      if (!state.asked || state.asked.stays || typed <= state.asked.at) return "stays";
      if (state.question) state.question.pointed = true; // meant for this question: he wrote it after it was asked
      state.waiter.done("yes");
      return "answered";
    },
    async idle() {
      for (;;) {
        await Promise.all([...chats.values()].map((s) => s.running));
        if ([...chats.values()].every((s) => s.side.size === 0)) break;
        await new Promise((r) => setTimeout(r, 20));
      }
    },
  };

  /** A message for this chat; `spoken`: one of the few control words allowed on a call, answered on the call. */
  function receive(chat: K, text: string, attachments?: Attachments, messageId?: number, spoken = false, quoted?: readonly Quoted[]): void {
      const state = stateOf(chat);
      const answers = repliedTo(quoted); // what he replied to inline, if anything
      const beside = quoted?.length ? { quoted } : {};
      const send = async (to: K, line: string) => { if (!spoken || !state.call?.say(line, "command")) await sendChat(to, line); };
      const call = spoken ? { call: { added: [] } } : {};
      if (!opts.fullAccess && !spoken) {
        // His safeword opens nothing here: it goes out before the message is kept, recorded or read by a model.
        const heard = app.safeword.hear(text, "elsewhere");
        const answer = heard.act?.();
        if (answer) void (async () => {
          const gone = !heard.secret || (messageId !== undefined && opts.unsend !== undefined && await opts.unsend(chat, messageId).then(() => true, () => false));
          await send(chat, gone ? answer : `${answer} Delete that message as well, so that nobody reads the word there.`);
        })();
        text = heard.text;
        if (heard.act && !text && !attachments) return;
      }
      const word = text.trim();
      const running = Boolean(state.abort) || state.side.size > 0;
      const controlled = opts.control && !attachments && !spoken ? opts.control(word) : undefined;
      // What this message is, for the conversation record: work to do goes through enqueue, which records it.
      const seen = (outcome: "command" | "answer" | "control", dropped = 0) => {
        opts.sessionLog?.inbound(rec(chat), { text: outcome === "control" ? "" : word, outcome });
        if (dropped) opts.sessionLog?.note(rec(chat), { t: "control", outcome: "dropped", count: dropped });
      };
      if (controlled !== undefined) {
        seen("control");
        state.waiter?.done("no"); // a switch is never an answer to a question: that question is declined
        state.wants?.end();
        void Promise.resolve(controlled).then((answer) => send(chat, answer)).catch((e) => logErr("control_failed", e));
        return;
      }
      const meant = state.wants && !attachments && !spoken ? duringQuestion(word) : undefined;
      if (meant === "later") {
        seen("answer");
        state.wants!.longer();
        void send(chat, "Take your time. I'm waiting for your answer.");
        return;
      }
      if (meant === "shows") {
        seen("command");
        void process(chat, { text: word }).catch((e) => logErr("task_failed", e));
        return;
      }
      if (meant === "leaves") state.wants!.end(); // the command itself runs when the task is over
      if ((running || word.startsWith("/")) && !attachments) {
        if (asksStatus(word) && (running || word.startsWith("/"))) {
          seen("command");
          const lines = [...state.jobs.values()].map((j) => `- "${brief(j.text)}" (${since(j.at)}; ${j.progress.line()})`);
          void send(chat, lines.length ? `Working on:\n${lines.join("\n")}${state.wants ? `\nI'm waiting for your answer: ${state.wants.text}` : ""}${state.inbox.length ? `\n${state.inbox.length} more waiting.` : ""}${spoken ? "" : "\nSend pause to hold it, or stop to cancel."}` : "Nothing is running.");
          return;
        }
        if (!state.waiter && saysPause(word) && (running || word.startsWith("/"))) {
          const held = [...state.jobs.values()].map((j) => ({ text: [j.text, ...(j.item.about ?? []).map((m) => m.text)].join("; "), ...(j.item.quoted ? { quoted: j.item.quoted } : {}) }));
          if (!running) { seen("command"); void send(chat, "Nothing is running."); return; }
          seen("command", state.inbox.length);
          state.paused = held;
          forget(state.inbox.map((i) => i.entry));
          state.inbox.length = 0;
          if (state.abort) state.abort.abort();
          for (const c of state.side) c.abort();
          void send(chat, `Paused: ${held.map((h) => `"${brief(h.text)}"`).join(", ")}. Say continue and I'll pick it up again.`);
          return;
        }
        const rest = !state.waiter && !state.wants && running ? changesPlan(word) : undefined;
        if (rest !== undefined) {
          seen("command", state.inbox.length);
          forget(state.inbox.map((i) => i.entry));
          state.inbox.length = 0;
          state.paused = [];
          if (state.abort) state.abort.abort();
          for (const c of state.side) c.abort();
          if (rest) enqueue(chat, { ...call, ...beside, text: rest, ...(messageId !== undefined ? { messageId } : {}) });
          else void send(chat, "Stopped. What should I do instead?");
          return;
        }
      }
      if (!running && !state.waiter && state.paused.length && saysResume(word) && (!answers.length || answers.some((q) => PAUSED_NOTICE.test(q)))) {
        seen("command");
        const again = state.paused;
        state.paused = [];
        const about = again.flatMap((a) => a.quoted ?? []); // what the paused request itself pointed at
        enqueue(chat, { ...call, ...(about.length ? { quoted: about } : {}), text: `Continue the request that was paused, from where it stopped: ${again.map((a) => `"${a.text}"`).join("; ")}`, ...(messageId !== undefined ? { messageId } : {}) });
        return;
      }
      // Questions background work put on the approval desk (scheduled tasks, goals) are answered here, by a command
      // only Michael can type: a model never answers an approval (an injected page could say "approve it").
      const desk = /^\/(approvals|approve|deny)(?:\s+(\S+))?\s*$/i.exec(word);
      if (desk && !attachments) {
        seen("command");
        const pending = app.approvals.list();
        const verb = desk[1]!.toLowerCase();
        if (verb === "approvals") {
          void send(chat, pending.length
            ? `Waiting for your answer:\n\n${pending.map((p, i) => `${i + 1}. ${asText(p.say)}`).join("\n\n")}\n\nReply /approve 1 or /deny 1 (or "all").`
            : "Nothing is waiting for you.");
          return;
        }
        const pick = desk[2]?.toLowerCase();
        const chosen = pick === "all" || (!pick && pending.length === 1) ? pending : pending.filter((_, i) => String(i + 1) === pick || _.id === pick);
        if (!chosen.length) { void send(chat, pending.length ? "Which one? Send /approvals for the list, then /approve 1." : "Nothing is waiting for you."); return; }
        const done = chosen.filter((p) => app.approvals.answer(p.id, verb === "approve", undefined, "phone")).length;
        void send(chat, `${verb === "approve" ? "Approved" : "Declined"} ${done} of ${chosen.length}.`);
        return;
      }
      // At once, not behind the task that is running: a restart is asked for when something hangs (E-1492).
      if (!attachments && !spoken && asksRestart(word)) {
        seen("command");
        const started = app.restart("Restarted from chat.");
        void send(chat, !started ? "IMPEX cannot restart itself in this mode."
          : running ? "Restarting IMPEX. What I'm working on gets up to a minute and a half to finish first."
          : "Restarting IMPEX. I'll be back in about 20 seconds.");
        return;
      }
      // The emergency stop and the ops view, from Michael's own chat (ADR-0200): /halt [why] stops everything that changes
      // anything and ends what is running here, /unhalt lifts it, /ops says what is going on.
      const opsText = plainOpsCommand(text) ?? text.trim();
      const opsWord = opsText.split(/\s+/)[0]!.toLowerCase();
      if (!attachments && (opsWord === "/halt" || opsWord === "/unhalt" || opsWord === "/ops")) {
        seen("command");
        if (opsWord === "/ops") { void send(chat, describeOps(opsSnapshot(app))); return; }
        if (opsWord === "/unhalt") {
          app.halt.resume("chat");
          app.logger.warn("halt_lifted", { by: "chat" });
          void send(chat, "Emergency stop lifted. Everything runs again; goals that were cut off carry on.");
          return;
        }
        app.halt.halt(opsText.slice(opsWord.length), "chat");
        app.logger.warn("halt_on", { by: "chat" });
        for (const c of chats.values()) { c.abort?.abort(); for (const a of c.side) a.abort(); c.waiter?.done("no"); c.wants?.end(); }
        app.processes?.stopAll("Michael's emergency stop");
        void send(chat, "Emergency stop ON. Nothing that changes anything runs now, and what was running is ended. Reading and answering still work. /unhalt lifts it, /ops shows where things stand.");
        return;
      }
      // A yes or no sent as an inline reply to another of IMPEX's messages is not the answer to this question: a "yes" to that
      // one must never allow this one.
      const fits = state.question !== undefined && answers.length > 0 ? answersQuestion(quoted ?? [], state.question.text, state.question.at) : "yes";
      const asked = attachments || fits !== "yes" ? undefined : state.waiter;
      // "Don't" and "never mind" decline what was asked, and everything else goes on. "Stop" and "cancel" still end it all.
      if (asked && letsGo(word)) { seen("answer"); return asked.done("no"); }
      if (saysStop(word) && (running || state.paused.length > 0 || word.startsWith("/")) && !attachments) {
        seen("command", state.inbox.length);
        const held = running ? [] : state.paused.map((p) => `"${brief(p.text)}"`); // "never mind" after a pause: that request is not picked up again
        state.paused = [];
        forget(state.inbox.map((i) => i.entry));
        state.inbox.length = 0;
        state.waiter?.done("no");
        state.wants?.end();
        const any = Boolean(state.abort) || state.side.size > 0;
        if (state.abort) state.abort.abort();
        for (const c of state.side) c.abort();
        const waiting = [...state.resuming].flatMap(([session, entry]) => {
          const what = app.resumes?.cancel(session);
          if (what === undefined) return [];
          forget([entry]);
          return [`"${what}"`];
        });
        const signIn = app.goOn?.cancel(sessionOf[String(chat)] ?? ""); // one that waits for a sign-in of his (ADR-0514)
        if (signIn !== undefined) waiting.push(`"${signIn}"`);
        if (waiting.length || held.length) void send(chat, `Stopped. I won't go on with ${[...held, ...waiting].join(", ")}.`);
        else if (!any) void send(chat, "Nothing is running.");
        return;
      }
      if (state.waiter && !attachments && fits === "unclear" && (yesOrNo(word, state.waiter.tool) || almostAnswers(word))) {
        seen("command");
        void send(chat, "Two of my questions start with the same words, so I can't tell which one you mean. To answer the newest one, send yes or no without replying to a message.");
        return;
      }
      if (!attachments && !state.waiter && !state.wants && opts.callInvite && asksForCall(word)) {
        const invite = opts.callInvite();
        if (invite) { seen("command"); void send(chat, invite); return; }
      }
      if (state.wants && !meant && (word || attachments)) { // the answer to what a task asked him; what he replied to inline goes with it
        seen("answer");
        state.answeredAt = Date.now();
        return state.wants.answer(answerOf([...answers.map(replyContextLine), text].join("\n"), attachments));
      }
      const item: Item = { ...beside, text, ...(attachments ? { attachments } : {}), ...(messageId !== undefined ? { messageId } : {}) };
      if (asked) { // the answer to the approval question just asked
        const said = yesOrNo(word, asked.tool);
        if (said) { seen("answer"); if (answers.length && state.question) state.question.pointed = true; state.answeredAt = Date.now(); return asked.done(said); }
        if (!asked.again && almostAnswers(word)) {
          seen("answer");
          asked.again = true;
          void send(chat, `Was “${word}” a yes or a no? Reply yes or no.`);
          return;
        }
        // Neither: nothing is approved, and what he wrote is read as the message it is (E-1526).
        asked.done("other");
        if (answersWithMore(word) || addsTo(word)) {
          const by = asked.item;
          if (by && !by.resume) return tell(chat, by, item);
          item.hint = `He wrote this when IMPEX asked him whether to run ${asked.tool}${by ? "" : " for a job in the background"}. It was not a plain yes, so that was not run.`;
        }
      }
      state.answeredAt = undefined; // he wrote something else since: a yes after this is not the last answer sent twice
      enqueue(chat, item);
  }

  /** A message has arrived: in the conversation record, and on disk until it is answered. */
  function take(chat: K, item: Item): void {
      const { text, attachments } = item;
      item.at ??= Date.now();
      if (opts.fullAccess && !item.call) item.fullAccess ??= opts.fullAccess();
      if (!item.resume && !item.noted) opts.sessionLog?.inbound(rec(chat), { text, ...(attachments?.files?.length ? { files: attachments.files.length } : {}), outcome: text.trim().startsWith("/") ? "command" : "task" });
      item.noted = true;
      if (!item.entry && !item.inTurn) keep(chat, item);
  }

  /** What he wrote about a request that is being answered: that task reads it at its next step (E-1525). */
  function tell(chat: K, about: Item, item: Item): void {
      take(chat, item);
      if (about.call) { about.call.added.push(item.text); forget([item.entry]); } else (about.about ??= []).push(item);
  }

  /** Put a message in its chat's queue (kept on disk first) and start the chat's loop if it is idle. */
  function enqueue(chat: K, item: Item): void {
      const state = stateOf(chat);
      const { text, attachments, messageId } = item;
      take(chat, item);
      // About the request that is being answered right now, and nothing was said since: that task reads it (E-1525). An inline
      // reply says itself what it is about.
      const latest = state.latest;
      if (latest && !latest.call && !latest.resume && !item.call && !item.resume && !attachments && !text.trim().startsWith("/") && !repliedTo(item.quoted).length && addsTo(text) && !opts.signal.aborted
        && ([...state.jobs.values()].some((j) => j.item === latest) || state.inbox.includes(latest))) return tell(chat, latest, item);
      const now = (it: Item) => { if (text.trim() && !text.trim().startsWith("/")) state.latest = it; };
      now(item);
      state.inbox.push(item);
      // Busy with another task: a new request starts right away alongside it (up to MAX_SIDE), instead of waiting.
      // Commands and attachments keep the queue; so does everything once MAX_SIDE side tasks are running.
      if (state.running && !item.inTurn && !text.trim().startsWith("/") && !attachments && state.side.size < MAX_SIDE && !opts.signal.aborted) {
        state.inbox.pop();
        const side: Item = { text, side: true, ...(item.quoted ? { quoted: item.quoted } : {}), ...(item.at ? { at: item.at } : {}), ...(messageId !== undefined ? { messageId } : {}), ...(item.entry ? { entry: item.entry } : {}), ...(item.resume ? { resume: item.resume, session: item.session! } : {}), ...(item.call ? { call: item.call } : {}), ...(item.hint ? { hint: item.hint } : {}), ...(item.fullAccess ? { fullAccess: item.fullAccess } : {}) };
        now(side);
        void process(chat, side).catch((e) => logErr("task_failed", e));
        return;
      }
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
        s.inbox.length = 0; // IMPEX is stopping: what is left stays in the queue file for the next start
        s.running = undefined;
      })();
  }

  // A job of this chat that stopped at an ended sign-in goes on here, behind what is running, and is answered here (ADR-0514, E-2872).
  app.goOn?.chats.add((sessionId, resume) => {
    const chat = [...chats.keys()].find((c) => sessionOf[String(c)] === sessionId);
    if (chat === undefined || opts.signal.aborted) return false;
    enqueue(chat, { text: resume.text, resume, session: sessionId, inTurn: true });
    return true;
  });

  // What the last run left behind (B-10).
  if (opts.queueFile && fs.existsSync(opts.queueFile)) {
    let left: QueueEntry<K>[] = [];
    try {
      const data = (JSON.parse(fs.readFileSync(opts.queueFile, "utf8")) as { queue?: unknown }).queue;
      if (Array.isArray(data)) left = data.filter((q): q is QueueEntry<K> => Boolean(q) && typeof q.id === "string" && typeof q.text === "string" && (typeof q.chat === "string" || typeof q.chat === "number"));
    } catch {
      app.logger.warn(`${opts.name}_queue_unreadable`, {});
    }
    const cut: QueueEntry<K>[] = [];
    // What was running goes first: a message that waited behind it still comes after it.
    for (const q of [...left.filter((x) => x.state === "running"), ...left.filter((x) => x.state !== "running")]) {
      const kept = quotedOf(q.quoted);
      const beside = kept.length ? { quoted: kept } : {};
      const old = Date.now() - Date.parse(q.at) > QUEUE_MAX_AGE_MS;
      if (q.state === "running") {
        const session = q.session ?? sessionOf[String(q.chat)];
        const again = () => enqueue(q.chat, item);
        const claim = session ? app.resumes?.claim(session, again) : undefined;
        const item: Item = { text: q.text, entry: q.id, ...beside, ...(claim ? { resume: claim, session: session! } : {}), ...(q.messageId !== undefined ? { messageId: q.messageId } : {}) };
        if (claim) {
          queue.push(q);
          stateOf(q.chat).resuming.set(session!, q.id);
          again();
          continue;
        }
        const answer = session ? answered(app.sessions.load(session)?.messages ?? [], q.began ?? q.at) : undefined;
        if (answer) { void sendChat(q.chat, `I restarted just as I was answering. In case you did not get it:\n\n${takeReaction(answer).text}`, q.messageId); continue; }
      }
      if (q.state === "running" || old) { cut.push(q); continue; }
      // It never started, so running it now repeats nothing.
      queue.push(q);
      enqueue(q.chat, { text: q.text, entry: q.id, ...beside, ...(q.files?.length ? { attachments: { files: q.files } } : {}), ...(q.messageId !== undefined ? { messageId: q.messageId } : {}) });
    }
    saveQueue();
    if (left.length) app.logger.warn(`${opts.name}_queue_recovered`, { resumed: left.length - cut.length, interrupted: cut.length });
    const byChat = new Map<K, QueueEntry<K>[]>();
    for (const q of cut) byChat.set(q.chat, [...(byChat.get(q.chat) ?? []), q]);
    for (const [chat, list] of byChat) {
      const what = list.map((q) => `"${q.text.replace(/\s+/g, " ").slice(0, 120)}"`).join(", ");
      void sendChat(chat, `I restarted while ${list.length === 1 ? "this request was" : "these requests were"} not finished: ${what}. I did not run ${list.length === 1 ? "it" : "them"} again, so nothing is done twice. Send ${list.length === 1 ? "it" : "them"} again (or say "continue") if you still want ${list.length === 1 ? "it" : "them"}.`);
    }
  }
  return hub;
}
