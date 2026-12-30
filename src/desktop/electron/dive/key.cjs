// The one step Live asks of a new user (ADR-0494): a free Google key of their own, made on Google's page and pasted into the bar.
// Nobody's key is shared: Google's free allowance counts for a whole key (65,000 tokens a minute, about what one Dive takes), and its
// terms for an unpaid key rule out other people's screens. So each person has their own allowance, and the bar makes it one minute's work.
// The key goes to IMPEX on this computer only (POST /v1/models/key, which tries it at Google and stores it); it is never sent back,
// shown or logged, and no answer that names it reaches the bar.
"use strict";

const KEY_PAGE = "https://aistudio.google.com/apikey";
/** A key has no blanks and some length; what it looks like otherwise is Google's business, and Google is asked. */
const LOOKS = /^\S{20,300}$/;

/**
 * @param {{ ask(route: string, init: object): Promise<Response>, say(m: { ok: boolean | null, text: string }): void, open(url: string): unknown, known(): Promise<unknown> }} o
 */
function createKeyStep(o) {
  let busy = false;
  return {
    page: () => o.open(KEY_PAGE),
    async use(given) {
      const key = String(given ?? "").trim();
      if (busy) return;
      if (!LOOKS.test(key)) return o.say({ ok: false, text: "That is not a key. On Google's page press the copy sign beside your key, then paste it here." });
      busy = true;
      o.say({ ok: null, text: "Asking Google whether the key works" });
      try {
        const a = await o.ask("/v1/models/key", { method: "POST", body: JSON.stringify({ provider: "gemini", key }) });
        const answer = await a.json().catch(() => ({}));
        if (!a.ok) return o.say({ ok: false, text: String(answer.error ?? "Google did not take the key.").split(key).join("[key]").slice(0, 300) });
        o.say({ ok: true, text: "The key works. Close Google's page, so that the key is not in Live's first picture, then press Live." });
        await o.known();
      } catch { o.say({ ok: false, text: "IMPEX does not answer. Try again in a moment." }); } finally { busy = false; }
    },
  };
}

module.exports = { createKeyStep, KEY_PAGE };
