# ADR-0222: iMessage as IMPEX's only home: gap analysis, live progress, deliverables and goal progress texts

2026-12-13. Status proposed. Owner: "iMessage is IMPEX's home and only home; research how it should work there, then apply it."
Builds on ADR-0145 (operating environment), ADR-0146 (Photon Beta owner line), ADR-0182 (goals of a day or more), ADR-0200
(halt, ops). Mocked tests only; nothing here is live-verified on a phone (E-626).

## Gap analysis (what a person can do from a text, and where it stopped)
Already complete: plain-text replies, read receipts, typing, native replies, voice in and out, photos and files in and out,
long replies as a file, plain "stop", several texts as one request, tracked sends with retry and an undelivered notice,
`/approvals`, status/pause/continue words, goals, schedules, every window page through tools (`parity.ts`), `/halt`, `/ops`.
Photon Beta limits kept honest: direct chats only on the shared line, a person must text first, no tapbacks, polls or effects.

Gaps found in the code, in value order:
1. A finished goal or scheduled job sent text only. The files it made stayed on the computer (E-621). Biggest gap for
   "finish a mission from a text".
2. A goal that runs for days was silent until done or blocked (E-622).
3. The progress text was one fixed sentence; "status" named the request, not the step (E-620).
4. Nothing held background texts at night (E-623, ADR-0223).
5. Operating controls needed slash commands (E-624) and the iMessage line's delivery state was not in `/ops` (E-470, ADR-0224).
6. Unsupported inbound content was dropped silently (E-625): the webhook now reports a content type it does not list as `unsupported` (every other check still applies; typing, reaction, receipt and edit signals stay ignored) and the owner line answers once that it can read text, voice notes, photos and files. Groups cannot reach the shared line and stay ignored.
Not changed on purpose: first contact (the shared line cannot text first), multi-user routing on the public line (its pilot is
off git), anything that costs money.

## Decisions
1. **Live progress** (`src/chat/progress.ts`): the hub passes `onStep`/`onPlan` to the task and builds one line from tool
   names ("searching the web") and the model's plan step titles (links removed, 80 characters), never tool output or page text.
   The 60 s and 2 min "still working" texts and the "status" answer use it.
2. **Deliverables**: `NotifyOptions.files` / `Channel.send(..., {files})`. Goal results and scheduled results pass the files
   their text names (`src/shared/reply-files.ts`, the same finder chat replies use: sendable extensions, no secrets). The Photon
   channel sends each (at most 5) through the one gate chat files use (`sendOwnerFile`: nothing from IMPEX's data folder, no
   credential names, 10 MB); a refused or failed file is said in a text, never dropped.
3. **Goal progress texts**: after a session that continues, at most one short text per `IMPEX_GOAL_PING_HOURS` (default 6) per
   goal: the model's own latest report, clipped to 280 characters, links removed, and how to cancel. Done, blocked and paused
   are always sent. State: `Goal.pingedAt`.

## Consequences
No new paid service, no new dependency. Files arrive only where the channel can carry files (iMessage, Telegram's own path
is unchanged); other channels send the text alone as before.
