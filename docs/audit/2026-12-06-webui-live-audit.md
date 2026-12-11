# Live web-UI audit, 2026-12-06 (OpenCode)

Scope: hands-on use of the running IMPEX app at `http://127.0.0.1:7700` (the same UI the Electron window shows),
driven in Chrome over CDP. Free models only, no paid paths, autonomy left at the owner's setting.

Method: real conversations (self-check, a generated single-file Pomodoro timer, markdown/XSS probes, a long essay,
stopping mid-answer), every Settings tab, Scheduled, Automations, side chat, the browser pane, mobile width (390px)
and desktop width (1440px), reload/persistence, plus the `/v1/*` responses behind each panel.

Everything below was reproduced by hand in the running app; nothing here changes application code.

---

## UI-1 (P1) Automations panel and Scheduled page disagree, so presets duplicate and cannot be turned off

**What happens.** Turn a preset on in Settings → Automations (e.g. "Morning briefing"). It is created and runs, but
after a reload the tile says **Turn on** again. Turning it on a second time creates a *second* job, and **Turn off**
then fails ("No such scheduled task.") or does nothing, leaving the extra job running.

**Evidence (2026-12-06 ~20:05 EST).**
- `GET /v1/schedules` returned three jobs:
  `j_963f00d9` self-improvement (pc), `j_c3d5beb9` morning briefing (server), `j_9fb4d4d7` morning briefing (server,
  created by the second "Turn on").
- `GET /v1/overview` (the source of the Automations panel) returned **one** schedule, missing both morning briefings.
- After a page reload the Morning briefing tile read "… three headlines. Turn on" while the Scheduled page showed it
  as on.
- Two rapid clicks on the preset button produced two toasts ("Morning briefing is on" twice) and two POSTs.
- Clicking **Turn off** produced "No such scheduled task." once, then a silent no-op; the two server jobs remained.

**Cause.** `/v1/overview` builds `schedules` from `app.schedule.list()` (local store only) at
`src/http/server.ts:309-313`, while `/v1/schedules` uses `app.schedules.jobs()` (local + server) at
`src/http/server.ts:573-589`. A job moved to the server (`src/scheduler/remote.ts:183`, `schedule_moved_to_server`)
disappears from the overview, so the panel thinks it is off. The panel's button also has no in-flight/disabled state
(`src/http/web/app.js:1617-1619`), so a double click sends the action twice.

**Expected.** The Automations panel shows every job the Scheduled page shows (with `where`), a job that is on shows
"Turn off" after any reload, and one click sends one request.

**Fix.** Build overview `schedules` from `app.schedules.jobs()` as well (same shape the panel expects), or have the
panel fetch `/v1/schedules`; disable the tile button while the request is in flight and key the "on" check by id.

**Acceptance.** Create a preset, reload, panel still shows "Turn off" and lists it in "Everything scheduled"; a second
click cannot create a second job; Turn off removes it from `/v1/schedules`.

---

## UI-2 (P1) Reopened conversations restamp every assistant message with the current time

**What happens.** Open an old chat: the user bubbles keep their real times, but every assistant bubble shows the time
you opened the chat (and all of them show the same minute). Metadata (model, cost, steps) is gone too.

**Evidence.** In a chat whose assistant answer was sent at **7:49 PM**, after closing and reopening it the answer's
meta read `… · 7:56 PM` (the reopen time). Stored session `db021bca-…json` carries `at` on every message
(`2026-12-07T00:49:38.982Z`), so the data is there and the UI ignores it: `openChat` calls
`addAssistant({ working: false }).finish({ text: m.text }, { instant: true })` (`src/http/web/app.js:1183`) with no
`at`, and `finish` pushes `clockOf()` with no argument (`src/http/web/app.js:560`).

**Expected.** Reopened history shows the time each message was sent, as the live view did.

**Fix.** Pass the stored `at` through `finish`/`addUser` (`finish(reply, { instant: true, at: m.at })`, `clockOf(opts.at)`),
and store/render `model`/`steps`/`costUsd` with the message if history should keep them.

**Acceptance.** Reopen a chat: every bubble's time equals its stored `at`, and no bubble shows the reopen minute.

---

## UI-3 (P2) "New chat" and "open chat" are silently ignored while IMPEX is answering

**What happens.** During a reply, clicking **New chat** (and clicking a conversation in the sidebar) does nothing at
all — no new chat, no toast, no disabled state. The click looks broken.

**Evidence.** `newChat()` starts with `if (S.busy) return;` (`src/http/web/app.js:1194`); `openChat()` with
`if (S.busy) return;` (`src/http/web/app.js:1172`). Reproduced twice: clicked New chat 1.2s into a long reply, the
thread kept the old chat, the send button stayed Stop, no toast appeared; the same click worked immediately after the
reply ended.

**Expected.** Either start the new chat and keep the reply running in the background, or say why not ("Stop the answer
first", or disable the control and explain in its title).

**Fix.** Queue the switch after `setBusy(false)`, or toast "Stop the answer first" when `S.busy`.

**Acceptance.** Clicking New chat mid-answer gives a visible result (new chat, or an explicit message); the same for a
sidebar conversation.

---

## UI-4 (P3) Code-block Copy stays invisible on touch screens

The copy button on fenced code is `opacity: 0` and revealed only by `pre:hover` / `:focus-visible`
(`src/http/web/app.css:211-212`), with no `@media (hover: none)` rule. On a phone (IMPEX is used from one via web
push) there is no hover, so the control is invisible. Measured in the app: `opacity: 0`, `display: block`, 46×26 px.
Keyboard focus still reveals it, so it is not unreachable for keyboard users.

**Fix.** `@media (hover: none) { .copy { opacity: 1; } }` or reveal on tap of the block.

---

## UI-5 (P3) New conversations are titled with a 60-character mid-word cut

Titles are `firstUser.replace(/\s+/g," ").trim().slice(0, TITLE_LEN)` with `TITLE_LEN = 60` and no ellipsis
(`src/memory/sessions.ts:45,121`). Real result: "Hi IMPEX - quick self-check. In one short paragraph: what ar".
The sidebar/`title` attribute carries the full text, so this is cosmetic, but it reads as a rendering bug.

---

## UI-6 (P3) Scheduling form clears before the list shows the new job

In Scheduled, submitting the reminder form clears the textarea immediately, while the "Everything scheduled" list can
take several seconds to include the new job. In this session that gap made the submit look ignored and a duplicate was
created on the retry. (The POST itself succeeded; the delay is the refresh.) Consider keeping the text or
appending an optimistic row.

---

## Observations (not defects)

- **Model churn is visible.** In ~30 minutes of free-model use: 3 `model_attempt_failed` (including a 60s `TIMEOUT` on
  `nvidia/nemotron-3-ultra-550b-a55b`), 1 `provider_cooldown`, 1 `model_fallback` (to `baidu/ernie-5.5-flash-preview`),
  19 `model_switch` records. Models page: 37 of 52 ready. Nothing broken, but free routing is unstable enough to
  notice.
- **`.env` defines `IMPEX_API_TOKEN` twice** (lines 22 and 44; the last one wins). Rotating one leaves the other stale
  and confusing. Reported only; not edited.
- **Generated artifact (`pomodoro.html`, workspace `w-6qg4lr7ot5af`)** creates a new `AudioContext` per phase change
  inside the timer callback and never closes it (context leak; browsers cap ~6), and since it is not created from a
  user gesture the beep may be silent under autoplay policy. Its own bug, in the model's output rather than the app.
- **Markdown is safe in this build**: an `<img onerror>` prompt rendered as text, no script ran, tables and fenced code
  rendered, `Copy` overlay present.
- **Side chat, search, browser pane and the mobile drawer** worked as intended (the earlier "FAB clipped" and
  "side chat × dead" impressions were animation/first-paint artefacts and a wrong selector, not defects).

## Test data left behind

Three scheduled test reminders and the two duplicate morning-briefing jobs were cancelled by API. Chat history now
contains the audit conversations ("Enter key test", the markdown/XSS probe, "example.com", the audit prompts); they are
harmless but can be deleted on request.

---

## EXP-1: the fixes (branch `opencode-qa-live-ui-fixes`)

The owner asked for these to be fixed and pushed (recorded in `docs/engineering/DECISIONS.md`, 2026-12-06). Files:
`src/http/server.ts`, `src/http/web/app.js`, `src/http/web/app.css`, `src/memory/sessions.ts`, plus tests. Nothing else.

| Finding | Change |
|-|-|
| UI-1 | `/v1/overview` builds `schedules` from `app.schedules.jobs()` (local + server), the preset "already on?" check asks the same list, **and "Turn off" cancels through `app.schedules.tool("cancel_schedule", …)`** so a job that lives on the server is actually removed. The preset tile disables while its request is in flight. |
| UI-2 | The stored `at` is passed to `finish()` and `clockOf()`, so a reopened conversation shows when each answer was sent (also on the push-message view and the side chat). |
| UI-3 | `newChat()` and `openChat()` toast "IMPEX is still answering. Stop it first, or wait for it to finish." instead of returning in silence. |
| UI-4 | `@media (hover: none) { .copy { opacity: 1; } }`. |
| UI-5 | A title longer than `TITLE_LEN` is trimmed at a word boundary and ends in "…". |
| UI-6 | The Scheduled form disables its button in flight, and re-reads the list once 2.5 s later if the new job is not there yet. |

**Verified:** `npx tsc --noEmit` clean; `node --check src/http/web/app.js`; `test/unit/http-api.test.ts` + `test/unit/sessions.test.ts` 29/29,
with two new tests (a preset that moved to the server is listed once and not added twice; turning it off goes through
the schedule service) and one new assertion (a 60-character title ends in "…"). Full `npm run check` and the five
offline evaluations: recorded in the PR.

**Not verified:** the four UI behaviours by hand in a browser from this worktree. The running app serves the owner's
checkout, which has uncommitted work of its own, so it was not restarted or edited; `test/` has no DOM harness. They are
small, local changes; restart the desktop app to see them.
