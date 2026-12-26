// Live calls on the owner's iMessage line (ADR-0320). "Call me" gets a link that works once, for ten minutes; the page it opens
// talks to this desk. The desk holds at most one call, hands each spoken sentence to the chat hub (same conversation, same jobs as
// typed messages) and passes on what IMPEX answers. Whatever the caller did not hear is texted when the call ends, so hanging up
// never loses an answer. Everything here is in memory on purpose: a restart ends the call and the next "call me" starts another.
import crypto from "node:crypto";
import type { CallSink, SpokenOutcome } from "../chat/hub.ts";
import { spoken } from "../public/call.ts";
import type { Logger } from "../shared/logger.ts";
import { splitCallReply } from "./words.ts";

/** Something broke inside IMPEX (`plainReason` in models/errors.ts): what the program said about it is for reading, not for hearing. */
const FAILED = /^Something went wrong on my side: /;
/** What IMPEX adds under an answer: its check of the work, and notices. He must know it is there, and read it. */
const REMARK = /(?:^|\n+)(?:IMPEX's check of what was made|! |\(Answered by a small model )[\s\S]*$/;
/** A line with only a link: texted, so not worth the words "a link". */
const LONE_LINK = /^[ \t]*https?:\/\/\S+[ \t]*$/gm;

function spokenParts(reply: string): { say: string; text?: string; unsure: boolean } {
  const remark = REMARK.exec(reply)?.[0].trim();
  const { say, text } = splitCallReply(remark ? reply.replace(REMARK, "") : reply);
  const written = [text, remark].filter(Boolean).join("\n\n");
  return { say, unsure: Boolean(remark), ...(written ? { text: written } : {}) };
}

/** The chat a call belongs to. */
export interface CallLine {
  /** The chat that is paired right now; a call for another one is over. */
  chat(): string | undefined;
  attachCall(chat: string, call: CallSink | undefined): void;
  onSpoken(chat: string, text: string, o: { barge?: boolean }): SpokenOutcome;
  sendText(chat: string, text: string): Promise<void>;
}

/** What the page is told. `you`: his own words as they were heard, before anything that answers them. `say`: speak and show. `working`: speak, a filler that needs no text later. */
export interface CallEvent {
  id: number; type: "you" | "say" | "working" | "end"; text: string;
  /** Made with his private business data: the page speaks it with a voice that runs on the phone itself, not an online one (E-1481). */
  private?: true;
}

export interface CallDeskOptions {
  /** The HTTPS address the phone can reach, or undefined when this copy has none. */
  baseUrl?: string;
  /** Why no call can be made here, checked at each request (no speech-to-text, switched off). */
  problem?: () => string | undefined;
  logger: Logger;
  now?: () => number;
  linkMs?: number;
  /** A call whose page has not been heard from for this long is over. */
  goneMs?: number;
  maxMs?: number;
  sweepMs?: number;
  /** How long a request may think before the caller is told it is being worked on. */
  workingAfterMs?: number;
  /** Whether these words were made with private data. */
  isPrivate?: (text: string) => boolean;
}

interface Live {
  key: string; chat: string; line: CallLine; from: number; seen: number;
  events: CallEvent[]; seq: number; heard: number;
  push?: ((e: CallEvent) => void) | undefined;
  gone?: (() => void) | undefined;
  /** Says "I'm on it" when a request takes a while. */
  waiting: ReturnType<typeof setTimeout> | undefined;
  turns: number[]; speaks: number[];
  /** Sentences being received or written down right now. */
  hearing: number;
}

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const token = () => crypto.randomBytes(32).toString("hex"); // hex: nothing Markdown clean-up could change
const TURNS_A_MINUTE = 40;
const SPEAKS_A_MINUTE = 60;
/** He says one sentence at a time; a slow answer may overlap with the next. Each is up to 800 KB here until it is written down (E-1513). */
const HEARS_AT_ONCE = 3;

export type CallDesk = ReturnType<typeof createCallDesk>;

export function createCallDesk(o: CallDeskOptions) {
  const now = o.now ?? Date.now;
  const linkMs = o.linkMs ?? 10 * 60_000, goneMs = o.goneMs ?? 45_000, maxMs = o.maxMs ?? 60 * 60_000;
  let line: CallLine | undefined;
  let link: { hash: string; chat: string; until: number } | undefined;
  let live: Live | undefined;

  const text = (l: Live, words: string) => { if (l.line.chat() === l.chat) void l.line.sendText(l.chat, words).catch(() => o.logger.warn("call_text_failed")); };

  function emit(l: Live, type: CallEvent["type"], words: string): void {
    const e: CallEvent = { id: ++l.seq, type, text: words, ...(type === "say" && o.isPrivate?.(words) ? { private: true } : {}) };
    l.events.push(e);
    l.push?.(e);
  }
  const settle = (l: Live) => { clearTimeout(l.waiting); l.waiting = undefined; };

  function end(why: "hung_up" | "lost" | "too_long" | "replaced" | "closed", l = live): void {
    if (!l || live !== l) return;
    live = undefined;
    settle(l);
    l.line.attachCall(l.chat, undefined); // from here the hub texts
    const unheard = l.events.filter((e) => e.type === "say" && e.id > l.heard).map((e) => e.text);
    if (unheard.length) text(l, `From our call, in case you missed it:\n${unheard.join("\n")}`);
    if (why !== "hung_up") l.push?.({ id: ++l.seq, type: "end", text: why === "too_long" ? "We've been on for an hour, so I ended the call. Text me \"call me\" to go on." : "The call ended." });
    l.gone?.(); // whatever the reason, no connection outlives its call
    o.logger.info("call_ended", { why, seconds: Math.round((now() - l.from) / 1000), sentences: l.seq });
  }

  const sweep = setInterval(() => {
    const l = live;
    if (!l) return;
    if (now() - l.from > maxMs) end("too_long");
    else if (l.line.chat() !== l.chat) end("closed");
    else if (now() - l.seen > goneMs) end("lost"); // the page calls in every 15 s; a locked phone or a dead network stops that
  }, o.sweepMs ?? 5_000);
  sweep.unref();

  const sinkFor = (l: Live): CallSink => ({
    say(reply, kind) {
      if (live !== l) return false;
      settle(l);
      const { say, text: written, unsure } = kind === "reply" ? spokenParts(reply) : { say: reply, text: undefined, unsure: false };
      if (kind === "reply" && !say && unsure || FAILED.test(say)) { text(l, reply); emit(l, "say", "That didn't work. I texted you what went wrong."); return true; }
      const words = spoken([say.replace(LONE_LINK, "").trim() || (written || say ? "I texted it to you." : ""), unsure ? "IMPEX's own check has a remark on it. I texted you that." : ""].filter(Boolean).join(" "));
      // What cannot be spoken (a link, code) or was cut for length goes to the chat in full.
      const lossy = /https?:\/\/|```/.test(say) || spoken(say, 1e6).length > words.length;
      if (written || lossy) text(l, lossy ? [say, written].filter(Boolean).join("\n\n") : written!);
      if (words) emit(l, "say", words);
      return true;
    },
  });

  /** Whether this is the key of the link that is waiting to be opened. */
  function holds(given: string): boolean {
    return Boolean(link && line && now() <= link.until && /^[a-f0-9]{64}$/.test(given) && line.chat() === link.chat && crypto.timingSafeEqual(Buffer.from(hash(given)), Buffer.from(link.hash)));
  }

  return {
    /** The chat calls belong to (set by the iMessage channel once it runs); returns the way to take it back. */
    useLine(l: CallLine): () => void {
      line = l;
      return () => { if (line === l) { end("closed"); link = undefined; line = undefined; } };
    },

    /** The answer to "call me": a fresh link, which replaces any earlier one. */
    invite(): string {
      const why = o.problem?.();
      if (why) return why;
      const chat = line?.chat();
      if (!o.baseUrl || !chat) return "I can't take a live call on this setup: it needs IMPEX's own HTTPS address (IMPEX_PUBLIC_URL). Send me a voice note instead and I'll answer with one.";
      const t = token();
      link = { hash: hash(t), chat, until: now() + linkMs };
      // The key sits after "#": it never reaches a server log, and Messages fetching a preview does not use the link up.
      return `Tap to talk to me:\n${o.baseUrl.replace(/\/+$/, "")}/call#${t}\nIt works once, for ${Math.round(linkMs / 60_000)} minutes.`;
    },

    holds,

    /** Trades a link for a call. The link is used up; a call already open ends. */
    open(given: string): string | undefined {
      const l = link;
      if (!l || !line || !holds(given)) return undefined;
      link = undefined;
      end("replaced");
      const key = token();
      live = { key: hash(key), chat: l.chat, line, from: now(), seen: now(), events: [], seq: 0, heard: 0, waiting: undefined, turns: [], speaks: [], hearing: 0 };
      line.attachCall(l.chat, sinkFor(live));
      o.logger.info("call_started");
      return key;
    },

    /** The live call this browser holds the key of. */
    session(key: string | undefined) {
      const l = live;
      if (!l || !key || !/^[a-f0-9]{64}$/.test(key) || !crypto.timingSafeEqual(Buffer.from(hash(key)), Buffer.from(l.key))) return undefined;
      if (l.line.chat() !== l.chat) { end("closed"); return undefined; }
      l.seen = now();
      const allow = (list: number[], most: number) => {
        while (list.length && now() - list[0]! > 60_000) list.shift();
        return list.length < most && list.push(now()) > 0;
      };
      return {
        /** Room for one more sentence, or undefined; the caller gives it back once the sentence is written down. */
        hear(): (() => void) | undefined {
          if (l.hearing >= HEARS_AT_ONCE || !allow(l.turns, TURNS_A_MINUTE)) return undefined;
          l.hearing++;
          return () => { l.hearing--; };
        },
        maySpeak: () => allow(l.speaks, SPEAKS_A_MINUTE),
        /** One transcribed sentence. */
        said(words: string, barge: boolean): SpokenOutcome {
          emit(l, "you", words);
          const outcome = l.line.onSpoken(l.chat, words, { barge });
          if (outcome === "task" || outcome === "added") {
            settle(l);
            l.waiting = setTimeout(() => {
              if (live === l) emit(l, "working", "I'm on it. Keep talking, or hang up and I'll text you when it's done.");
            }, o.workingAfterMs ?? 9_000);
            l.waiting.unref?.();
          }
          return outcome;
        },
        /** Everything up to this event was played (or talked over). */
        heard(id: number) {
          l.heard = Math.max(l.heard, Math.min(id, l.seq));
          l.events = l.events.filter((e) => e.id > l.heard);
        },
        /** Connects the page (`gone` closes its connection); events after `after` that it has not confirmed are sent again. Returns the way to disconnect. */
        listen(after: number, push: (e: CallEvent) => void, gone?: () => void): () => void {
          l.gone?.(); // one page at a time: the connection this one replaces is closed, not left open
          l.push = push;
          l.gone = gone;
          for (const e of l.events) if (e.id > after) push(e);
          return () => { if (l.push === push) { l.push = undefined; l.gone = undefined; } };
        },
        hangUp: () => end("hung_up", l),
      };
    },
    active: () => live !== undefined,
    close() { clearInterval(sweep); end("closed"); link = undefined; },
  };
}
