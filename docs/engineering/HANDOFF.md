# Agent hand-off log

Shared notes between the coding agents that work on IMPEX (Claude Code, Codex, OpenCode, IMPEX itself). Newest first.
(Moved here from `docs/agents/HANDOFF.md` on 2026-12-03.) This file keeps the newest 15 entries; when you add one, move the
oldest to the top of [`docs/archive/HANDOFF-older.md`](../archive/HANDOFF-older.md).
Read the top entries before starting; add one entry when you finish a task. Keep each entry under 12 lines.
Facts only: what changed, how it was checked, what is open. Never put keys, emails, customer data or server
addresses here. Long-lived decisions go in an ADR (`docs/decisions/`), not here; what is open goes in `ISSUES.md` / `TASKS.md`.

Format:

```
## YYYY-MM-DD: <task in a few words> (<Claude Code | Codex | OpenCode>, branch <name>, PR #<n or none>)
- Changed: <files or areas>
- Verified: <commands run and their result, e.g. npm run check: 1480 pass, 0 fail>
- Not verified / assumed: <anything not checked>
- Open: <what the next agent or the owner should do>
```

## 2026-12-30: Live Dive without hunting for a key: one's own free key, in the bar (Claude Code, branch claude/project-thread-rh66sx; ADR-0494, E-2720)
- Owner asked to make his Gemini key public for all Dive users. Not done: read in Google's documentation, one free key carries about one Dive (65,000 tokens a minute per project) and its terms rule out other people's screens, EEA/UK users and under-18s on an unpaid key (ADR-0494).
- Built: `dive/key.cjs` + the bar: "Open Google's key page", paste, "Use it"; IMPEX tries and stores the key over `/v1/models/key`; the settings point there when Live has no key.
- Checked: `dive-window.test.ts` (new test), `dive-http.test.ts`, typecheck; the bar's page in Chromium with a pretend window (picture in the PR).
- Not checked: the real Electron window with a real new key. Open: the owner's choice (card in the thread): a paid key for everybody, or stay with this.
## 2026-12-30: Dive goes on working while it is hidden (Claude Code, branch claude/project-thread-93wz15; E-2688)
- Changed: `src/dive/session.ts` (`review`: while the bar is hidden a question that goes by itself after its seconds still does; one that needs a press still waits without an end),
  ADR-0472 and `docs/dive.md` say the new rule.
- Verified: `dive-session.test.ts` (mocked; the new first test failed before), all Dive unit tests, `tsc`. That sound, pictures and looks go on while hidden was already checked on GitHub's Windows (`scripts/dive-steps.ts`).
- Not verified / assumed: the owner wrote only "fix skydive not working when hidden", from his second PC, which could not be reached. That this stop is what he saw is a reading of the code, not something seen there.
- Open: if it still stands still hidden on his PC, read `data/log.jsonl` there for the minute it happened.

## 2026-12-30: Dive's leftovers, found and closed with Google's real model (Claude Code, branch claude/project-thread-93wz15; E-2680..E-2687)
- Changed: `src/dive/aim.ts` (`sameOfMany`), `src/dive/session.ts` (an answer is never pressed as a step that sends; careful thinking by question; a tick is confirmed and not taken away by accident;
  the buttons of a box that asks before handing in are named; 20 s instead of a minute when the model is silent after its own call; 7 s for the first reading of words),
  `scripts/probe-dive-test.ts` + `probe-dive-page.cjs` (`careful` thinks with a real free model; `--page=school`: a quiz laid out like a school's site; `--page=essay`: "Only humanized text"),
  two tests that failed by timing (`guardrails-adr0478.test.ts`, `scripts/dive-steps.ts`).
- Verified: Dive's unit tests (mocked). Google's real model on the owner's PC, in the probe's hidden window (its hands are the page's own, not the real mouse): math test fast 12 of 12 (44 s) and careful 12 of 12 (55 s);
  school-like quiz before the repairs 11 of 12 answered in 159 s, after them 12 of 12 right three times (53 s fast, 63 s careful with 6 times thought, 117 s before E-2687); essay page: written, rewritten by a real free model, posted (23 s).
- Not verified: a real school's site (none may be used for this), the real mouse with Google's real model on such a page, two real monitors, Windows' own 200 % scaling, the Mac.
- Open: nothing of this list. The live model can still answer a question wrong.

## 2026-12-30: "Humanize this", and Dive's setting "Only humanized text" (Claude Code, branch claude/project-thread-gfcewf; ADR-0486, ADR-0487, E-2660, E-2661)
- Changed: `src/humanize/` and `src/dive/human.ts` new; `src/app.ts`, `src/public/conversation.ts` (one place for side calls to a model), `src/dive/session.ts`, the settings of the bar.
- Verified: unit tests with made-up models; the finished rewriting live with two free models, measured with two open detectors (`docs/evals/humanizer-2026-12-30.md`).
- Not reached: 0% on AI detectors. 27 of 29 rewrites are still called AI by one of them. No text or setting may claim it.
- Not verified: Dive's setting with Google's real model or on the owner's PC; GPTZero, ZeroGPT, Turnitin.
- Open: review. Builds on PR #431 and goes after it.

## 2026-12-30: Dive finds what it clicks, shows what it sees, can think slowly (Claude Code, PR #431; ADR-0483, ADR-0484, E-2670..2673)
- Changed: `src/dive/` (`aim.ts`, `think.ts` new; session, steps, both helpers), `src/app.ts`, `sight.js` in the bar, `scripts/dive-aim-check.ts`. "Careful" sends no thinking level any more; a tool `think` asks a free chat model.
- Verified: all Dive tests with a pretend model and pretend page ; the probe's dry run in a real browser page.
- Not verified: a real thinking model, a real school page, two monitors on real Windows.
- Real runs before this (fast pace): 6452c852 12 of 12 answered, 11 right, 145 s; 1080b842 12 of 12, 6 right, 57 s; a6fb9f68 12 of 12 right three times, 40 to 49 s; with thinking 0 of 12 twice.
- Open: review, release.

## 2026-12-30: Dive checks each step and keeps a list of all questions (Claude Code, branch claude/dive-checks-its-work; ADR-0482, E-2643..2647)
- Changed: `src/dive/` (`checks.ts` new; answers, session, steps, words, both helpers), the bar in `src/desktop/electron/dive/`, the probe.
- Verified: the owner's 12 scenarios with a pretend page and model; the probe's dry run takes a 12-question test in a real browser page and hands it in; the window check on Linux.
- Not verified: Google's real model, the owner's PC, a test that names no fields.
- Open: review, then his PC and the downloads. Builds on PR #429.

## 2026-12-30: Dive answers what is in view before it scrolls on (Claude Code, branch claude/dive-answers-after-scroll, PR #429; E-2642)
- Changed: `src/dive/` (`answers.ts` new; session, steps, live, goal, both helpers), `scripts/probe-dive-test.ts`; ADR-0475 "Changed 2026-12-30".
- Verified: session, goal, answers and live tests with a pretend model; the probe's dry run on Linux and on the owner's PC.
- Not verified: Google's real model on the made-up test, a real test on the owner's PC.
- Open: the probe, then his PC and the downloads; the list of all questions and the check of each step follow on `claude/dive-checks-its-work`.

## 2026-12-30: a build request is no standing rule (Claude Code, branch claude/project-thread-2zkye5; E-2650, E-2651)
- Changed: `src/directives/` (owner, store, tools): in an order to make something a bare "never" about the thing or its looks is no rule, and of the
  rest only the forbidding sentence is kept; Dive and the system prompt get rules as forbidden things, never as a job; a curly apostrophe forbids too.
- Verified: `directives.test.ts`, both faults repeated on main first; the evals. All with made-up models.
- Not verified: Google's real model in Dive with the new wording. His own rule is lifted on his PC, so Dive gets none there now.
- Known limit: a bare "never delete a task without asking" in a build request is still saved as a rule: in doubt it is one.

## 2026-12-29: Dive hides completely, clicks the right place, and does not stop early (Claude Code, branch claude/dive-hide-completely; E-2580, E-2600)
- Changed: `src/dive/` (goal, session, steps, live, both helpers), `src/desktop/electron/dive/`; ADR-0472 and ADR-0475 each have a part "Changed 2026-12-29".
- Verified: session, goal and window tests; `npm run check:window -- --only=Dive:` on Linux (15 of 15) with a pretend Google.
- Not verified: Google's real model, a real test on a web page, the owner's PC. His log said nothing about his run; it does now (`dive_act`, `dive_goal`).
- Open: review, then his PC and the downloads.

## 2026-12-29: IMPEX emails its owner only what is urgent (Claude Code, branch claude/project-thread-ljjq4o; E-2640, ADR-0481)
- Changed: `src/notify/by-email.ts` (new), `notifier.ts`, `tools.ts`, `cli/agent-runner.ts`, `scheduler/runner.ts`, `email/tools.ts`, `feedback-mail.ts`.
- Verified: `by-email-adr0481.test.ts` (a mailbox in memory), red without the gate. Not verified: his real mailbox, which phone channels he has on.
- Live on the server since 06:27Z (8e93032e). Open: the PC's own folder (a4424aaa) gets it with its next update.

## 2026-12-29: IMPEX is open source, ready to ask for a free signature (Claude Code, branch claude/project-thread-nluo0n; E-2501, ADR-0461)
- Changed: `LICENSE` (AGPL-3.0-or-later), `THIRD-PARTY-NOTICES.md`, `docs/code-signing.md`, privacy page for the download too, README, text of the releases; both files come with every download. No program code; `IMPEX-Setup.exe` keeps its bytes.
- Verified: `pc-app.test.ts` (a runtime package that is not named or not free fails); licences read from the lock file and the files themselves.
- Not verified: that a signature ends the block (nothing is signed yet), what blocked the file on 2026-12-29 (no record on the owner's first PC, the second was off).
- Open: SignPath declined on 2026-12-29. The owner reports the file to Microsoft; else the Store or a paid signature (end of the ADR).

## 2026-12-28: Dive carries a game or an assignment to its real end (Claude Code, branch claude/dive-whole-goals; ADR-0475)
- Changed: `src/dive/goal.ts` (`endOf`, schoolwork as a goal, `changed`, `sent`), `session.ts`, `prompt.ts`, `words.ts` ("let me check it first" now holds the last press back).
- Verified: Dive's unit tests (pretend model). Not verified: Google's real model, a real game or a real school page.

## 2026-12-28: Dive sees the screen live, and hides with a key (Claude Code, branch claude/project-thread-ldmy06; ADR-0472)
- Changed: `bar.*`, new `motion.js`, `glass.*`, `dive.cjs` (`tuck`, `follow`), `src/dive/{session,hands,store,prompt}.ts`, new `noticed.ts`, `Hands.cs` (`Notice`). Settings `watch` and `hideKeys` in `data/dive.json`.
- A flaw repaired on the way: a picture that came too soon after the last one was dropped, so the model could stay with an old screen; now it waits for its second.
- Verified: Dive tests (mocked), real Electron on Linux (scrolling seen, the last seconds in one picture, eye off and on, hidden and brought back by the keys while sound and pictures went on), `check-phone`. Windows in CI (`dive-hands-check.ts`).
- Not verified: Google's real model, the owner's PC.

## 2026-12-28: One no-guardrails setting for all of IMPEX (Claude Code, branch claude/project-thread-rda6yq; E-2620, ADR-0478)
- Changed: new `src/override/guardrails.ts`; `access.ts`, `gate.ts`, `safeword.ts`, `agent.ts` (`levelFor`), `orchestrator.ts`, `app.ts`, `server.ts`, `cloud.ts`, `account/saved.ts`, `dashboard.ts`, the Settings page. `src/dive/*` untouched: its store is wrapped in `app.ts`.
- For whoever adds code: `fullAccessOpen()` / `openByWord()` mean his safeword; `fullAccess.open()` is true with the setting too.
- Verified: `guardrails-adr0478.test.ts` and the safeword, account and settings tests (mocked); the button in a real headless Chrome.
- Not verified: the change carried between the real PC and server.

## 2026-12-28: IMPEX Dive in IMPEX for Mac (Claude Code, branch claude/project-thread-m5cpmp, PR #409; E-2520..E-2524, ADR-0463)
- Changed: new `src/dive/mac/` (`Hands.swift` = mouse, keyboard, controls, screen; `keys.ts`, `apps.ts`), `scripts/{build-mac-hands,dive-hands-check-mac}.ts`, `scripts/mac/window.swift`, `mac.yml`; a Mac's keys, names and files in `policy.ts`, `steps.ts`, `lines.ts`, `hands.ts`, `session.ts`; `dive.cjs`, `check-mac-app.ts`, `window-check.ts`, `dive-steps.ts`; `shared/running.ts` (E-2523).
- Review (`/code-review`, twice): 12 and 8 points, all right, all repaired (E-2521). The check that failed on some Macs was the check itself (E-2524): never write macOS's TCC.db while tccd runs; `switchesDb` in `check-mac-app.ts` holds it still.
- Verified on GitHub's real Macs (`mac.yml`, `pc-app.yml`): 26 steps with the real mouse and keyboard (Finder, TextEdit, Terminal, Chrome, a pretend password manager, Mission Control, a drawing); the real bar with a pretend Google; the installed app asks for macOS's two switches, goes on by itself after them and still has them after an update.
- Not verified: a person's Mac, Google's real model on a Mac, two monitors, the iPhone call from a Mac, other languages of macOS.
- Known: macOS keeps the two switches for IMPEX.app only as long as its signature stays; the app is not signed by Apple, so a newly downloaded one has to be allowed again.

## 2026-12-28: the free Oracle server's line works on an account that lists A2 (Claude Code, branch claude/project-thread-fcrz06; E-2186, ADR-0416)
- Cause: the owner's real run stopped, because Oracle lists its paid A2 servers for his free account. No other paid kind is listed.
- Changed: `deploy/model-host/create.sh --unattended` locks A2 with the account's own quota and goes on only when Oracle confirms that none is left.
- Verified: `own-model-server-adr0416.test.ts` (Oracle is a stand-in); Oracle's real program sends the four new calls as Oracle's documentation has them (to a local stand-in).
- His run of 2026-12-29 went through: the quota, the right and the nightly copies are set. The server's order was then refused with 404 (E-2187): the right now
  also has the reads Oracle's table of verbs asks for. Not verified until he pastes the line again.

## 2026-12-28: IMPEX has a computer of its own (Claude Code, branch claude/project-thread-r80sze, PR #410; E-2560, ADR-0469)
- Changed: new `deploy/model-host/computer/` (Debian with screen, browser, office), `src/computer/`, `scripts/probe-own-computer.ts`; `gateway.mjs` hands on `/computer/`, `install.sh` sets it up last; `src/workspace/browser.ts` works in that browser where there is no Chrome.
- Verified: `own-computer-adr0469.test.ts` (offline); `model-host.yml` on Ubuntu 24.04 on Arm: the real setup, IMPEX's own tools straight and through a proxy, the wall (Oracle's 169.254.169.254, the machine itself, private addresses, mail ports), restart, fresh start.
- Not verified: Oracle itself (no free server yet), speed on two cores, a model using it on a job.
- Open: the owner's line (`docs/model-host.md`). A server set up before this was merged needs `install.sh` once more. The IMPEX on the first server needs the line too. Then run the probe.
- Independent review: six findings on 73f9242f, all right and repaired with tests that failed before: large files go to the disk piece by piece (190 MB held 715 MB, now 185), the gateway survives any answer
  and answers when the computer is down, a fresh start after outside text needs the owner's word, no IPv6 in the container, the door checks the name it is asked for.

## 2026-12-28: Dive works for hours without stopping (Claude Code, branch claude/project-thread-ldmy06; ADR-0444 part five)
- Cause, from the owner's log on his second PC: the line to Google broke (1006) while nothing ran and Dive closed itself; none of his jobs counted as a goal (that began at twelve steps).
- Changed: `src/dive/{goal,session,dive,prompt}.ts`, `dive.cjs`, `link.cjs`: goals from three steps on, no end after 7 idle minutes, "for two hours", a broken line, a dead helper and a restarted IMPEX go on with the job, the computer stays awake.
- Verified: Dive tests (mocked), window check on Linux with a real Electron: IMPEX killed in the middle of a job, the new one goes on with it.
- Not verified: Google's real model, a real job of hours, sleep and lock on a real Windows.

