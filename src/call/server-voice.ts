// The server's own voice on a call, used only while it is quick (E-1223). On the 1 GB server one sentence of Piper can take longer than
// a caller waits, and he hears nothing at all: so the voice is tried once before the call, and the phone's own voice speaks instead
// when it is slow. Slow is remembered for hours, because each try costs a small server memory it does not have.
import type { Logger } from "../shared/logger.ts";
import { speakWhole } from "../voice/speak-long.ts";
import type { Voice } from "../voice/voice.ts";

export const GREETING = "Hey, it's IMPEX. What do you need?";

/** `shared`: many people use this voice, so a text it cannot say rests it only when IMPEX's own greeting fails as well (E-1515). */
export function createServerVoice(o: { voice: Pick<Voice, "speak" | "speechEngine">; logger: Logger; now?: () => number; quickMs?: number; sentenceMs?: number; restMs?: number; shared?: boolean }) {
  const now = o.now ?? Date.now;
  const quickMs = o.quickMs ?? 2_500, sentenceMs = o.sentenceMs ?? 5_000, restMs = o.restMs ?? 6 * 3_600_000;
  let restsUntil = 0;
  let greeting: { audio: Buffer; mime: string } | undefined;
  let trying: Promise<boolean> | undefined;

  const slow = (why: string, ms: number) => { restsUntil = now() + restMs; greeting = undefined; o.logger.warn("call_voice_rests", { engine: o.voice.speechEngine() ?? "none", why, ms }); };

  async function make(text: string, limit: number, signal?: AbortSignal): Promise<{ audio: Buffer; mime: string }> {
    const from = now(), late = AbortSignal.timeout(limit);
    try {
      return await Promise.race([
        speakWhole(o.voice, text, signal ? AbortSignal.any([signal, late]) : late),
        new Promise<never>((_, no) => late.addEventListener("abort", () => no(new Error("too slow")), { once: true })),
      ]);
    } catch (e) {
      if (signal?.aborted) throw e;
      if (o.shared && text !== GREETING) { greeting = undefined; void ready(); } else slow(late.aborted ? "slow" : "failed", now() - from);
      throw e;
    }
  }

  function ready(): Promise<boolean> {
    if (!o.voice.speechEngine() || now() < restsUntil) return Promise.resolve(false);
    if (greeting) return Promise.resolve(true);
    trying ??= make(GREETING, quickMs).then((g) => { greeting = g; return true; }, () => false).finally(() => { trying = undefined; });
    return trying;
  }

  return {
    /** Whether the server should speak on the next call; the first question tries it out. Never takes longer than `quickMs`. */
    ready,
    /** One piece of an answer. Throws when it fails or takes too long; the page then uses the phone's voice. */
    async speak(text: string, signal: AbortSignal): Promise<{ audio: Buffer; mime: string }> {
      if (text === GREETING && greeting) return greeting;
      if (now() < restsUntil) throw new Error("The server's voice rests.");
      return make(text, sentenceMs, signal);
    },
  };
}
