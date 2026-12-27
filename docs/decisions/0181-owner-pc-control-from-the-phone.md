# ADR-0181: The owner's PC, driven from his own iMessage line

Date: 2026-12-10. Status: built on `claude/project-thread-pxbh7t` (draft PR), mocked tests only, not deployed.
Ask (owner, 2026-12-10, his words): "Allow IMPEX to use my computer from iMessages."

## What already existed (verified in the code on main, 2026-12-10)

- **The bridge (ADR-0057).** The PC's IMPEX opens an SSH reverse tunnel to the server (`startBridge`, on by default,
  `IMPEX_BRIDGE`), so `127.0.0.1:17700` on the server reaches the PC's HTTP API. The server's IMPEX has `pc_do` when
  `IMPEX_PC_TOKEN` is set: it posts the job to the PC's `/v1/messages` and reports the PC's answer. The PC's own tools
  (screenshots, apps, mouse, keys, files, commands, its signed-in browser) and its governor do the work.
- **The owner's iMessage line** (`src/photon/channel.ts`, ChatHub): owner chat only, `/stop`, plain stop words, status
  and pause words, a progress message every two minutes, read receipts, typing, files out (`sendFile`), approvals asked
  in the chat ("yes"/"no").
- **PR 104 (ADR-0180, not merged)** is a different thing: a downloadable app for *other people's* PCs with its own
  relay and per-person pairing. It is not used here; the owner's PC already has a link to the server, and the owner's
  line is already the authenticated owner chat.

## What was missing for the owner's own phone to drive his own PC

1. No switch: `pc_do` ran whenever the model called it. No consent record, no "disconnect", no status, no pause.
2. No audit of what ran on the PC from the phone.
3. A job could be ended only by his own `/stop` (the plain request's connection closing made the PC stop). Nothing
   could end it from a kill switch, and a streamed job (needed for questions, item 4) does not stop on a closed connection.
4. Anything the PC's governor wanted to ask (delete, send, install) was **denied silently**: the bridge sent no
   `interactive` flag, so the PC had no approval channel and the owner never saw the question.
5. Screenshots and files could not come back: the PC reply is text, the file lives on the PC.
6. What the PC reads (pages, mail, files, the screen) came back as trusted text, and at the `ask` autonomy level every
   job asked a yes/no *before* it ran, which is the "asks again for routine actions" the owner does not want.

## Decisions

1. **One switch, kept on disk, changed only by his own plain words in his own chat** (`src/pc-control.ts`,
   `data/pc-control.json`, state `on | off`). No slash commands and no settings: he just says what he wants, and a plain
   request such as "go on X on my PC" needs no setup. The words are matched on the whole message, in the ChatHub before
   any model, so a model, a web page or a mail can never switch it on or answer for him. Works in every owner channel that
   uses the hub (iMessage, Telegram, WhatsApp), also while a task runs.
   - off: `disconnect`, `disconnect my pc`, `stop computer control`, `stop controlling my computer`, `turn off pc control`.
     Tells every running PC job to stop (`POST /v1/stop` on the PC) and declines any open question.
   - on: `turn on computer control`, `allow computer control`, `reconnect my pc`.
   - status: `is my pc connected`, `pc status`: on/off, whether the PC answers through the bridge, running jobs, consent, last job.
     Log: `what did you do on my pc`.
   - A sentence that merely contains those words ("disconnect the database") is an ordinary request.
   - The one slash command is `/reset` (restarts IMPEX itself; `/restart` still works). The older chat commands
     (`/stop`, `/new`, `/approve`...) are untouched.
2. **Consent is recorded once.** The first state file records his written authorization of 2026-12-10 as the basis, with the
   time. The first time the owner's channel connects after the deploy, IMPEX tells him once that PC control is on, what it
   asks first, and how to cut it. Turning it on again records a new basis. The state starts **on** only because he authorized it in
   writing; "disconnect" is permanent until his own words turn it on.
3. **His consent covers PC jobs, not the PC's destructive steps.** `Tool.preAuthorized()` (new, `src/governor.ts`): a PC job
   from a task he started himself, with no outside text read yet, runs without the pre-job yes/no at every autonomy level.
   It never lowers `risk`; a schedule or goal (`unattended`) never rides it; after the task reads outside text, or when the
   switch is off, the usual rules apply (off: the tool refuses with the reason, it is not turned into a question).
4. **Destructive steps are asked in the chat, by the PC's own rules.** `pc_do` now sends `interactive: true` and a session
   it reads from the stream; while the job runs it asks the PC for questions waiting for his answer (`GET /v1/approvals`,
   this session only), puts each to his phone through the notifier ("IMPEX wants to run delete_file on your PC ... Reply yes
   or no"), and posts his answer back. A "no", silence or no way to ask means the PC does not do it. Whatever the PC's
   autonomy is (the owner's own setting on the PC) decides *which* steps ask: with `ask` anything consequential
   (deleting, sending, paying, installing, credentials, security settings), with `auto` or `full` what his standing rules
   leave. The server does not second-guess it.
5. **Stop is real.** His `/stop`, a timeout, the kill switch or a dropped job each call `POST /v1/stop` for the PC session.
6. **Files and screenshots come back.** The PC job's reply names files by full Windows path (`pcFilesIn`); the server asks
   the PC for exactly those (`POST /v1/pc/file`), saves them under `data/screenshots/`, and puts them first in the tool
   output, where the hub already sends files that a step's output names. The PC serves only paths named in a phone job's
   report in the last 30 minutes, at most 10 MB, never keys, credentials, browser stores, `.ssh`, `.env`, IMPEX's own `data`
   (except screenshots), and checks the real path after links.
7. **What the PC says is untrusted.** `pc_do` sets `untrustedOutput`: the task is tainted, grants are suspended and risky
   inputs ask (READ.md section 7). A page the PC read cannot make the server's model run the next PC job without his words.
8. **Audit** (`data/pc-audit.jsonl`): time, outcome, step and failure counts, tool names, duration, questions asked and
   approved, files returned, the job's length and a 10-character fingerprint. Never the words of a job or of a result.
   "what did you do on my pc" shows the last ten. The file keeps its newest 500 lines.
9. **Hard limits are unchanged**: $0, excluded domains, credentials never in chat, the PC's own governor and taint rules.
   A PC that has not been updated yet gets the plain request it always got (the server retries without the new fields), but only
   for his own message in a task that has read no outside text; anything else it would take for his words, so nothing is sent (ADR-0377).

## Not done, on purpose

- No new relay, pairing code or second agent: the bridge and the owner chat are the authentication. A pairing flow would
  add a way in, not a safeguard, because the PC only answers its own token over the tunnel the PC itself opens.
- Progress text per PC step: the hub's two-minute progress message and "status" word already tell him; per-step text would
  put the PC's untrusted words in chat.
- Public-line users never get this: the public service has no `IMPEX_PC_TOKEN` and no `pc_do`.

## Deploy order (see the PR)

PC first (it gains `via: "phone"` and `/v1/pc/file`), then the server's owner release. A server ahead of the PC still works
(plain request, no approvals relay, no files). Needs the PC on and the tunnel up; nothing is installed.

## Verified

Mocked: `test/unit/pc-control.test.ts` (switch, commands, consent, audit, approvals relay, stop, files, legacy PC, governor)
and `test/unit/pc-control-imessage.test.ts` (owner iMessage chat through the real channel and hub, Photon and PC as stub
fetches). Live: nothing yet (needs the PC and the owner's phone).
