# ADR-0320: a live call that starts in iMessage, over a one-time web link

2026-12-21. Status accepted. Builds on ADR-0145 (iMessage), ADR-0176 (web calls for signed-in accounts), ADR-0200 (emergency stop).
Facts, measurements, security and deployment: [`docs/omni/voice.md`](../omni/voice.md).

## Context
The owner wants to call IMPEX from iMessage, change running work by talking, hang up and get the result as a text, at $0. Photon's shared
lines cannot take calls and every phone route is billed. The call page of ADR-0176 needs a web account and is its own conversation.

## Decision
- "Call me" (and like words, `src/call/words.ts`, no model) is answered with a link that works once, for 10 minutes. The key is in the URL
  fragment and is used only on the tap, so message previews and server logs never touch it. A cookie then holds the call.
- **The call is the same conversation.** `ChatHub.onSpoken` gives a transcribed sentence to the same queue as a typed one; `attachCall` sends the
  answers to the ear instead of the chat. A sentence that changes the running job is steered into it; anything else waits its turn.
- **Nothing gets lost.** An answer not yet played when the call ends, and every answer after it, is texted. Links, code, long answers, error
  reports and IMPEX's own remarks are texted, not read out. After 9 seconds of work IMPEX says that it is on it.
- **Speech is not consent.** A transcript can be wrong and anyone in the room can speak: it never approves, lifts the emergency stop, runs a
  slash command or switches on PC control.
- One HTTPS request per sentence and server-sent events back. No WebRTC, no TURN, no new dependency.
- `IMPEX_CALLS=off` switches it off.

- Added 2026-12-22 (E-1223): on iPhone and iPad the phone's own voice and the microphone take turns, because iOS allows only one; the server's voice
  is used only when a try before the call shows that it is quick.

## Rejected
- A SIP adapter behind a switch: it could not be tested at $0, and Omni asks for no placeholders.
- LiveKit or raw WebRTC: a media server and UDP relay beside a 1 GB service, for little.
- Saving calls across a restart: a call is short; "call me" again is the way back, and the jobs themselves survive.

## Consequences
Whoever opens the link first is the caller, as whoever holds the phone can text. One call at a time for the owner. The public line does not
have this yet: it needs a link per account, in `src/public`. Checked with mocked tests and one real-browser run with real speech and a
scripted model; not on an iPhone and not deployed.
