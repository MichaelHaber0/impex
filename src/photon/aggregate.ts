// Several short texts are often one request ("Find stores." "In New York." "That sell bedding."). The aggregator holds
// a conversation's messages for a short, bounded quiet window and hands them over as one (ADR-0145). It never holds a
// stop, a command, an approval answer or anything sent while a task is running: those go through at once.
import type { Attachments } from "../chat/hub.ts";
import type { Quoted } from "../shared/quoted.ts";

/** Plain stop instructions that mean "/stop" when they are the whole message. Longer sentences are ordinary requests. */
const STOP = /^(?:stop|stop it|stop that|stop now|cancel|cancel that|cancel it|abort|halt|never ?mind|nvm|forget it|don'?t do (?:it|that))[.!]*$/i;

/** Stop words that cannot be an answer to a question IMPEX asked ("cancel it" can be: "Should I cancel the meeting?"). */
const PLAIN_STOP = /^(?:stop|stop it|stop that|stop now|abort|halt)[.!]*$/i;

export function isStopInstruction(text: string, asking = false): boolean {
  return (asking ? PLAIN_STOP : STOP).test(text.trim().replace(/\s+/g, " "));
}

/** What the chat is doing when a message arrives: nothing, running a task, or waiting for an answer to a question. */
export type ChatMode = "idle" | "busy" | "asking";

/**
 * Where the handed-over text came from: the provider ids of its messages, whether any was a voice note, and the earlier
 * IMPEX messages they were inline replies to (context for the model, never part of the text: E-930).
 */
export interface BatchMeta { messageIds: string[]; voice: boolean; quoted?: Quoted[] }

export interface AggregatorOptions {
  deliver: (chat: string, text: string, attachments?: Attachments, meta?: BatchMeta) => void;
  /** Wait after a message that looks finished (ends in . ! ? or is long). */
  shortQuietMs?: number;
  /** Wait after a fragment. */
  quietMs?: number;
  /** Never hold the first message longer than this. */
  maxHoldMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => number;
}

interface Pending { texts: string[]; files: string[]; images: NonNullable<Attachments["images"]>; first: number; timer: unknown; ids: string[]; voice: boolean; quoted: Quoted[] }

const finished = (text: string) => /[.!?)]\s*$/.test(text.trim()) || text.trim().length >= 160;

export function createAggregator(opts: AggregatorOptions) {
  const shortQuiet = opts.shortQuietMs ?? 1200;
  const quiet = opts.quietMs ?? 2800;
  const maxHold = opts.maxHoldMs ?? 8000;
  const setTimer = opts.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const now = opts.now ?? Date.now;
  const pending = new Map<string, Pending>();

  const quotes = (list: Quoted[]) => (list.length ? { quoted: list.filter((q, i) => list.findIndex((x) => x.said === q.said && x.at === q.at) === i) } : {});

  function flush(chat: string): void {
    const p = pending.get(chat);
    if (!p) return;
    pending.delete(chat);
    clearTimer(p.timer);
    const attachments: Attachments | undefined = p.files.length || p.images.length
      ? { ...(p.files.length ? { files: p.files } : {}), ...(p.images.length ? { images: p.images } : {}) } : undefined;
    opts.deliver(chat, p.texts.join("\n"), attachments, { messageIds: p.ids, voice: p.voice, ...quotes(p.quoted) });
  }

  return {
    /**
     * One incoming message. `immediate` is set by the channel when a task or an approval question is open in this
     * chat: then the message is a correction, an answer or a side request and goes through without waiting.
     */
    push(chat: string, text: string, attachments?: Attachments, mode: ChatMode | boolean = "idle", from: { messageId?: string; voice?: boolean; quoted?: Quoted } = {}): void {
      const meta: BatchMeta = { messageIds: from.messageId ? [from.messageId] : [], voice: Boolean(from.voice), ...quotes(from.quoted ? [from.quoted] : []) };
      const state: ChatMode = mode === true ? "busy" : mode === false ? "idle" : mode;
      const immediate = state !== "idle";
      const trimmed = text.trim();
      if (trimmed.toLowerCase() === "/stop" || isStopInstruction(trimmed, state === "asking")) {
        // A stop also drops what was still being collected: the owner does not want it run.
        const p = pending.get(chat);
        if (p) { clearTimer(p.timer); pending.delete(chat); }
        opts.deliver(chat, "/stop", undefined, meta);
        return;
      }
      if (trimmed.startsWith("/") || immediate) {
        flush(chat);
        opts.deliver(chat, text, attachments, meta);
        return;
      }
      const p = pending.get(chat) ?? { texts: [], files: [], images: [], first: now(), timer: undefined, ids: [], voice: false, quoted: [] };
      p.ids.push(...meta.messageIds);
      p.voice ||= meta.voice;
      p.quoted.push(...(meta.quoted ?? []));
      if (trimmed) p.texts.push(trimmed);
      p.files.push(...(attachments?.files ?? []));
      p.images.push(...(attachments?.images ?? []));
      clearTimer(p.timer);
      pending.set(chat, p);
      // An attachment alone waits the long window for its caption; a finished sentence waits only briefly.
      const wait = trimmed && finished(trimmed) ? shortQuiet : quiet;
      const left = Math.max(0, p.first + maxHold - now());
      p.timer = setTimer(() => flush(chat), Math.min(wait, left));
    },
    /** Hands over everything still held (shutdown, tests). */
    flushAll(): void { for (const chat of [...pending.keys()]) flush(chat); },
    holding(chat: string): boolean { return pending.has(chat); },
  };
}
