# ADR-0185: Record every chat conversation and review it for defects when it ends

Date: 2026-12-11. Status: built on `claude/project-thread-mj2lkz` (draft PR), mocked tests only, not deployed.
Ask (owner, "make a recording for IMPEX texting on messages ... when it's done it detects all bugs, defects or things it did
wrong or didn't or couldn't do, then sends it to you and you auto fix it"): a record of what IMPEX does in a conversation, a
review at the end, and a path from the review to a fix without the owner in the loop. Constraints: $0, private by default,
nothing new on the public line unless switched on, no new dependency, no new outbound host.

## Decisions

1. **A per-conversation event log** (`src/sessionlog/recorder.ts`). One JSON line per event in
   `<data>/session-reports/open/<id>.jsonl`: message in (length, and for the owner's own chat the redacted text), request handled
   (status, duration, each tool call with its outcome and error class, notices, model), nothing said back, reply not sent,
   reply accepted but never delivered, timeout, error, stop, restart while open, approval asked and its answer. The chat hub
   (`src/chat/hub.ts`) writes it, so Telegram, WhatsApp and the owner's iMessage line share one implementation; the iMessage
   channel adds "accepted by Photon, never delivered". The record reuses what the runtime already measures (`StepRecord`,
   the completion check's notices), not a second opinion.
2. **A conversation is over** after `IMPEX_SESSION_IDLE_MIN` quiet minutes (default 30), at `/new`, or when a file is found left
   by a stopped process (reason `restart`, only once it has been quiet for the idle time, so a second process cannot close a live
   one's conversation). It is then analyzed and its file moves to `closed/` (kept 30 days).
3. **Privacy.** A conversation is named by an HMAC of the chat id under a random key kept in the folder (`salt`, 0600): no chat id
   or phone number is in a file name or a line. Only `level: "owner"` (the hub's chats, which are the owner's own) keeps text, and
   that text goes through the logger's credential redaction, then masks emails and phone-like numbers (other people's contacts),
   is cut to 400 characters and flattened first (bounded work on pasted text). A `metadata` conversation drops text whatever the
   caller passes. The public iMessage line takes an optional `session` hook (`publicLineHook`): lengths, timings and outcomes
   under the account id, never a message, a reply, a file or a number. **Nothing passes that hook by default**: the off-git
   public pilot has to be given it, so the public line records nothing until someone wires it. Everything stays on the machine.
4. **The review is rules, not a model** (`src/sessionlog/analyze.ts`). $0 and the same answer twice. Rules: an unanswered
   request (P1), an action that may or may not have happened (P1), a false "checks passed" (P1), unconfirmed action (P1), a reply
   that could not be sent or never arrived (P1), a request that ended not done (the completion check's reasons), timeouts, errors,
   empty replies, failed tool calls by risk and error class, retry loops, tools refused for their input, slow replies, a question
   to the owner nobody answered, a restart with requests open, and, from the owner's words only, a correction after an answer
   ("no, I told you..."), a permission question for work he just asked (`hesitates`, ADR-0110) and "I can't". A finding's
   fingerprint names the defect (rule, tool, error class), not the conversation, so the same defect in ten chats is one finding
   with ten sightings. A model-assisted pass was left out: it would send the transcript to free providers that may train on it,
   and a model grading answers is the false-completion problem again (ADR-0094). E-382 records what rules cannot see.
5. **Delivery goes through the executive controller, not around it** (`src/sessionlog/findings.ts`, `src/executive/`). Each review
   writes `reports/<id>.md` (no transcript, redacted lines), a line in `index.jsonl`, and merges its findings into
   `findings.json` (open, queued, fixed, wontfix; a fixed finding seen again reopens as a regression). The controller, given
   `sessionReports` in its config pointing at that folder, (a) lists counts and titles, never a line a person said, in the
   report it sends to GPT, and (b) when GPT cannot direct, takes the worst open finding as a self-directed `SR:` task with the
   same branch, checks, Codex audit and GPT acceptance as any other work; it marks the finding queued, then fixed when GPT
   accepts. The engineer is told to file the ISSUES.md row. Routine fixes need no owner word; merging and deploying still do
   (`docs/exec/OWNER_RULES.md`). IMPEX never writes the git repository or messages a Claude project thread itself.
6. **Settings** (registry rows, read through `loadConfig`): `IMPEX_SESSION_LOG` (on), `IMPEX_SESSION_IDLE_MIN` (30),
   `IMPEX_SESSION_REPORTS_DIR` (`<data>/session-reports`). `npm run session:review` lists open findings, `-- close` reviews every
   open conversation now, `-- report <id>` prints one report.

7. **Reaching the controller from the server** (`src/sessionlog/ship.ts`, E-383). The controller runs on the PC; the server's
   IMPEX reviews its own conversations. When `IMPEX_PC_TOKEN` is set on a non-Windows machine (the server), each review with
   findings is written to `<dir>/outbox` and posted to the PC's IMPEX through the existing bridge tunnel
   (`POST http://127.0.0.1:17700/v1/session-findings`, the bridge's bearer token); it leaves the outbox only when the PC
   answers, and is retried every minute, so a PC that is off delays findings and loses none. The PC merges a review once (its id is
   in `index.jsonl`), as channel `remote:<channel>`, and masks every line again on arrival. No new port, host or secret.
8. **The controller finds the live folder by a pointer.** `src/cli/boot.ts` writes `~/.impex/session-reports-dir` when the live
   IMPEX starts; the controller uses it when its config has no `sessionReports`. The config key still wins.

## Not done on purpose, and what is open

- The public iMessage pilot is off git: it must create its own `createSessionLog` and pass `publicLineHook(log)` as `session`
  (steps in `/mnt/project-files/public-abilities/session-review-wiring.md`). Until it does, the public line records nothing.
- Whether an answer was *right* is not visible to rules (E-382); a wrong answer the owner does not complain about is not found.
- The pointer is written when the live IMPEX (re)starts on the PC, so the controller sees findings after that restart.

## Verification

`test/unit/sessionlog-recorder.test.ts`, `sessionlog-analyze.test.ts`, `sessionlog-pipeline.test.ts` (hub end to end with a stub
orchestrator, findings store, public hook, settings), the controller cases in `executive.test.ts`, the hook case in
`public-imessage-os.test.ts`; `npm run check`. Mocked: no live chat, no real Photon, no real controller cycle.
