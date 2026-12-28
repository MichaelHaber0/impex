// The line between the Dive window and IMPEX (ADR-0393): IMPEX's answers come as one line of JSON each over one request that stays
// open, and what the window has goes in small requests, one after the other so nothing overtakes. No Electron in here, so the tests
// run it as it is.
"use strict";

const MAX_BATCH = 6_000_000; // characters in one request; the server takes twice that
const MAX_SOUND = 300; // pieces of a tenth of a second that may wait: half a minute

/** So long Dive goes on by itself when IMPEX does not answer. After failures in a row IMPEX's window waits up to a minute before it starts
 *  IMPEX again, and a start may take five before it is given up (keeper.cjs). Later nobody may be at the computer any more, and a
 *  microphone does not come on by itself then. */
const KEEP_TRYING_MS = 10 * 60_000;
/** What the bar says while there has been no answer for `ms`; nothing once it is the user's turn. */
const waiting = (ms) => (ms > KEEP_TRYING_MS ? "" : ms < 8000 ? "Connecting to IMPEX…" : "IMPEX is not up yet. I keep trying.");

/** `ask`: address.ask. `on`: each message of IMPEX. `ended(why, said)`: it is over; `said`: IMPEX said so itself. */
function createLink({ ask, on, ended }) {
  const stop = new AbortController();
  let id = "";
  let over = false;
  let queue = [];
  let sending = false;

  function end(why, said) {
    if (over) return;
    over = true;
    queue = [];
    stop.abort();
    ended(why, said);
  }

  async function open(request) {
    let answer;
    try { answer = await ask("/v1/dive/open", { method: "POST", body: JSON.stringify(request), signal: stop.signal }); } catch { return end("IMPEX does not answer.", false); }
    if (!answer.ok) return end((await answer.json().catch(() => ({}))).error || `IMPEX answered with error ${answer.status}.`, answer.status === 404);
    const text = new TextDecoder();
    let rest = "";
    try {
      for await (const part of answer.body) {
        rest += text.decode(part, { stream: true });
        for (let nl = rest.indexOf("\n"); nl >= 0; nl = rest.indexOf("\n")) {
          const line = rest.slice(0, nl);
          rest = rest.slice(nl + 1);
          if (!line) continue;
          const m = JSON.parse(line);
          if (m.t === "ping") continue;
          if (m.t === "end") return end(m.why, !m.again);
          if (m.t === "open") { id = m.id; void pump(); }
          on(m);
        }
      }
    } catch { /* cut off: said below */ }
    end("The connection to IMPEX was lost.", false);
  }

  async function pump() {
    if (sending || !id) return;
    sending = true;
    let missed = 0;
    while (queue.length && !over) {
      const events = [];
      for (let size = 0; queue.length && events.length < 200; events.push(queue.shift())) {
        size += queue[0].d?.length ?? 100;
        if (events.length && size > MAX_BATCH) break;
      }
      try {
        const answer = await ask("/v1/dive/in", { method: "POST", body: JSON.stringify({ id, events }), signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)]) });
        if (answer.status === 410) { end("The session is over.", true); break; }
        missed = 0;
      } catch {
        if (over || ++missed > 2) { end("IMPEX does not answer.", false); break; }
        // Sound and pictures that got lost are old by now; words and buttons are not.
        queue.unshift(...events.filter((e) => e.t !== "audio" && !(e.t === "frame" && e.look === undefined)));
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    sending = false;
  }

  return {
    open,
    send(event) {
      if (over) return;
      // Only the newest picture is worth sending; one that was asked for is always sent.
      if (event.t === "frame" && event.look === undefined) queue = queue.filter((e) => e.t !== "frame" || e.look !== undefined);
      if (event.t === "audio" && queue.filter((e) => e.t === "audio").length >= MAX_SOUND) queue.splice(queue.findIndex((e) => e.t === "audio"), 1);
      queue.push(event);
      void pump();
    },
    close() { end("closed", true); },
  };
}

module.exports = { createLink, waiting };
