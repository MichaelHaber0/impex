// This computer's line to the meeting point on IMPEX's public address (ADR-0457, src/phone/relay.ts): it only ever connects out, and waits
// for a word from the owner's phone. Nothing that comes from there is trusted here: proof.cjs decides. No Electron in here, for the tests.
"use strict";

const WAIT_MS = 45_000, SEND_MS = 15_000;

/** `kept`: where this computer's name there is kept. `on(item)`: from a page or the chat. `state`: { up, tied }. */
function createRelay({ origin, kept, on, state = () => {}, ask = fetch, rest = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let running, live = false, said = "";
  let first; // resolves when this computer has a name there

  async function call(method, route, body, signal = AbortSignal.timeout(SEND_MS)) {
    const pc = kept.get().pc;
    const answer = await ask(`${origin}/call/pc/${route}`, {
      method, signal, redirect: "error",
      headers: { ...(pc ? { authorization: `Bearer ${pc.id}.${pc.secret}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const given = await answer.json().catch(() => ({}));
    if (!answer.ok) throw Object.assign(new Error(given.error || `The server answered with ${answer.status}.`), { status: answer.status });
    return given;
  }
  function tell(up, tied) { const now = `${up} ${tied}`; if (now !== said) { said = now; state({ up, tied }); } }

  async function run(signal) {
    for (let missed = 0, fresh = true; !signal.aborted;) {
      try {
        if (!kept.get().pc) { const { id, secret } = await call("POST", "register"); if (signal.aborted) return; kept.set({ pc: { id, secret } }); }
        first.resolve();
        const { items, tied } = await call("GET", `wait${live ? "?live=1" : fresh ? "?live=0" : ""}`, undefined, AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]));
        if (signal.aborted) return;
        missed = 0; fresh = false;
        tell(true, tied === true);
        for (const item of Array.isArray(items) ? items : []) on(item);
      } catch (e) {
        if (signal.aborted) return;
        if (e.status === 401) kept.set({ pc: undefined }); // forgotten there: a new name, and the chat has to be tied again
        tell(false, false);
        await rest(Math.min(60_000, 2000 * 2 ** missed++));
      }
    }
  }
  return {
    start() { if (running) return; running = new AbortController(); first = Promise.withResolvers(); said = ""; void run(running.signal); },
    stop() { running?.abort(); running = undefined; },
    running: () => running !== undefined,
    /** This computer has a name there; false after `ms` without the server. */
    ready: (ms) => { let t; return Promise.race([first.promise.then(() => true), new Promise((r) => { t = setTimeout(() => r(false), ms); })]).finally(() => clearTimeout(t)); },
    /** To a page of the phone; true while the page listens. */
    send: (page, data) => call("POST", "send", { page, data }).then((a) => a.there === true, () => false),
    code: () => call("POST", "code", {}).then((a) => String(a.code)),
    /** Texts of the chat come here while a call goes on. */
    /** Resolves to whether they do: only when the chat asked for this call a moment ago. */
    async live(on) { live = on; for (let i = 0; i < 3 && live === on; i++) { try { return (await call("POST", "live", { on })).on === true; } catch { await rest(2000); } } return false; },
    async leave() { try { await call("POST", "leave", {}); } catch { /* it forgets by itself */ } kept.set({ pc: undefined }); },
  };
}

module.exports = { createRelay };
