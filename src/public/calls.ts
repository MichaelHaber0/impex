// Live calls for every account of the public iMessage line (ADR-0345). The desk and the page are the owner's line's own
// (src/call, ADR-0320); here each account gets a desk of its own, so one person's link, cookie, words and answers never meet
// another's, and speech counts against that account's daily allowance. A desk exists only from "call me" until the call is over.
import { createCallDesk, type CallDesk, type CallLine } from "../call/desk.ts";
import type { CallHost, CallVoice } from "../call/routes.ts";
import type { Logger } from "../shared/logger.ts";
import { VoiceError } from "../voice/voice.ts";
import type { PlatformChat } from "./conversation.ts";

/** Calls at once: hearing is shared by the whole line (about 20 sentences a minute on the free plan). */
export const CALLS_AT_ONCE = 4;
const LINK_MS = 10 * 60_000;

export interface PublicCallsOptions {
  /** This service's own HTTPS origin: the page is served there. */
  origin: string;
  chat: Pick<PlatformChat, "callAbilities" | "listen" | "speak">;
  /** The account's chat on the line, or undefined when it has none. */
  line: (account: string) => CallLine | undefined;
  log?: (event: string) => void;
  now?: () => number;
}

export type PublicCalls = ReturnType<typeof createPublicCalls>;

export function createPublicCalls(o: PublicCallsOptions) {
  const now = o.now ?? Date.now;
  const desks = new Map<string, { desk: CallDesk; voice: CallVoice; until: number }>();
  const say = (event: string) => { o.log?.(`public_${event}`); }; // the event only: no words, no account
  const logger: Logger = { debug: () => {}, info: say, warn: say, error: say, redact: (t) => t };
  const live = () => [...desks.values()].filter((d) => d.desk.active()).length;
  const drop = (account: string) => { desks.get(account)?.desk.close(); desks.delete(account); };

  const voiceOf = (account: string): CallVoice => ({
    async transcribe(audio, mime, signal) {
      const h = await o.chat.listen(account, { kind: "audio", mime, bytes: audio }, signal ? { signal } : {});
      if ("text" in h) return h.text;
      if (h.limited === "silence") return "";
      throw new VoiceError(h.error, h.limited === "speech" ? 429 : 403); // 403: worth saying in its own words (the day's allowance)
    },
    speechEngine: () => o.chat.callAbilities(account).speak ? "cloudflare" : undefined,
    async speak(text, signal) {
      const r = await o.chat.speak(account, text, signal ? { signal } : {});
      if ("limited" in r) throw new VoiceError("No server voice right now.", 503);
      return r;
    },
  });

  return {
    /** The answer to "call me": a link that works once, or why there is none. */
    invite(account: string): string {
      for (const [a, d] of desks) if (!d.desk.active() && d.until < now()) drop(a);
      const mine = desks.get(account);
      if (!o.chat.callAbilities(account).listen) return "I can't take calls right now: nothing here can write down speech. Text me or send a voice note.";
      if (live() - (mine?.desk.active() ? 1 : 0) >= CALLS_AT_ONCE) return "All my call lines are busy. Try \"call me\" again in a few minutes, or text me.";
      const line = o.line(account);
      if (!line) return "I can't take a call in this chat.";
      let d = mine;
      if (!d) {
        d = { desk: createCallDesk({ baseUrl: o.origin, logger, now, linkMs: LINK_MS }), voice: voiceOf(account), until: 0 };
        d.desk.useLine(line);
        desks.set(account, d);
      }
      d.until = now() + LINK_MS;
      return d.desk.invite();
    },
    open(key: string): string | undefined {
      for (const { desk } of desks.values()) { const cookie = desk.open(key); if (cookie) return cookie; }
      return undefined;
    },
    session(key: string | undefined): ReturnType<CallHost["session"]> {
      for (const { desk, voice } of desks.values()) { const s = desk.session(key); if (s) return { ...s, voice }; }
      return undefined;
    },
    /** The account left the line: its call ends and its link is dead. */
    forget: drop,
    active: live,
    close() { for (const account of [...desks.keys()]) drop(account); },
  };
}
