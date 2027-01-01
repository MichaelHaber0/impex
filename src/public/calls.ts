// Live calls for every account of the public iMessage line (ADR-0345). The desk and the page are the owner's line's own
// (src/call, ADR-0320); here each account gets a desk of its own, so one person's link, cookie, words and answers never meet
// another's, and speech counts against that account's daily allowance. A desk exists only from "call me" until the call is over.
import { createCallDesk, type CallDesk, type CallLine } from "../call/desk.ts";
import type { CallHost, CallVoice } from "../call/routes.ts";
import { createServerVoice, GREETING } from "../call/server-voice.ts";
import type { Logger } from "../shared/logger.ts";
import { VoiceError } from "../voice/voice.ts";
import type { PlatformChat } from "./conversation.ts";

/** Calls at once: hearing is shared by the whole line (ten sentences a minute on the free plan, and the day's in `ModelGate.hear`). */
export const CALLS_AT_ONCE = 4;
const LINK_MS = 10 * 60_000;
const BUSY = "All my call lines are busy. Try again in a few minutes, or text me.";

export interface PublicCallsOptions {
  /** This service's own HTTPS origin: the page is served there. */
  origin: string;
  chat: Pick<PlatformChat, "callAbilities" | "unheard" | "listen" | "lineVoice" | "mayCallVoice" | "takeCallVoice">;
  /** The account's chat on the line, or undefined when it has none. */
  line: (account: string) => CallLine | undefined;
  log?: (event: string, data?: Record<string, unknown>) => void;
  now?: () => number;
}

export type PublicCalls = ReturnType<typeof createPublicCalls>;

export function createPublicCalls(o: PublicCallsOptions) {
  const now = o.now ?? Date.now;
  const desks = new Map<string, { desk: CallDesk; voice: CallVoice; until: number }>();
  // The event and a few fixed words about the sound (so a silent call can be explained): never what was said, never whose call.
  const say = (event: string, data: Record<string, unknown> = {}) => {
    const kept = Object.fromEntries(["via", "sound", "mic", "outcome", "why", "ms", "listenMs"].filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
    o.log?.(`public_${event}`, kept);
  };
  const logger: Logger = { debug: () => {}, info: say, warn: say, error: say, redact: (t) => t };
  // One for the whole line: whether the voice is quick or broken is learned once, not on everybody's call. It costs this server
  // no memory (it is another company's), so it is tried again after half an hour. The hello is made once and kept, so it may
  // take four seconds: Google's free voice needed 2.2 to 2.9 s for it live, and 2.5 s rested it every other time (ADR-0531).
  const server = createServerVoice({ voice: o.chat.lineVoice, logger, now, quickMs: 4_000, restMs: 30 * 60_000, shared: true });
  const live = () => [...desks.values()].filter((d) => d.desk.active()).length;
  const drop = (account: string) => { desks.get(account)?.desk.close(); desks.delete(account); };

  const voiceOf = (account: string): CallVoice => ({
    async transcribe(audio, mime, signal) {
      const h = await o.chat.listen(account, { kind: "audio", mime, bytes: audio }, signal ? { signal } : {});
      if ("text" in h) return h.text;
      if (h.limited === "silence") return "";
      throw new VoiceError(h.error, h.limited === "speech" ? 429 : 403); // 403: worth saying in its own words (the day's allowance)
    },
    ready: async () => o.chat.mayCallVoice(account) && server.ready(),
    async speak(text, signal) {
      // The account's own limit is asked first: it must not count as the line's voice failing.
      if (text !== GREETING && !o.chat.takeCallVoice(account)) throw new VoiceError("No server voice for this account now.", 503);
      return server.speak(text, signal);
    },
  });

  return {
    logger,
    /** For the page's question before the tap, and for a call without limits of its own (there is none). */
    voice: { transcribe: async () => { throw new VoiceError("Not on this line.", 403); }, ready: server.ready, speak: async () => { throw new VoiceError("Not on this line.", 503); } } satisfies CallVoice,
    /** The answer to "call me": a link that works once, or why there is none. */
    invite(account: string): string {
      for (const [a, d] of desks) if (!d.desk.active() && d.until < now()) drop(a);
      const mine = desks.get(account);
      if (!o.chat.callAbilities(account).listen) return "I can't take calls right now: nothing here can write down speech. Text me or send a voice note.";
      const why = o.chat.unheard(account);
      if (why) return `I can't take a call now. ${why}`;
      if (live() - (mine?.desk.active() ? 1 : 0) >= CALLS_AT_ONCE) return BUSY;
      const line = o.line(account);
      if (!line) return "I can't take a call in this chat.";
      let d = mine;
      if (!d) {
        d = { desk: createCallDesk({ baseUrl: o.origin, logger, now, linkMs: LINK_MS }), voice: voiceOf(account), until: 0 };
        d.desk.useLine(line);
        desks.set(account, d);
      }
      d.until = now() + LINK_MS;
      // The hello is made while the link is on its way, so the page does not wait for it at the tap (ADR-0531).
      if (o.chat.mayCallVoice(account)) void server.ready();
      return d.desk.invite();
    },
    open(key: string): string | undefined {
      const desk = [...desks.values()].find((d) => d.desk.holds(key))?.desk;
      if (desk && !desk.active() && live() >= CALLS_AT_ONCE) throw new VoiceError(BUSY, 429); // the link still works when somebody has hung up (E-1514)
      return desk?.open(key);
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
