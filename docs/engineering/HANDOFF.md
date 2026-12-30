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

## 2026-12-28: IMPEX as a package for the Microsoft Store (Claude Code, branch claude/project-thread-nluo0n, PR #408; E-2500, ADR-0460)
- Changed: new `src/desktop/store/`, `scripts/{build,check,certify}-store-app.ts`, `store-app.yml`, `docs/store/`; `homeOf` in `installed.cjs` (settings, data and work apart from the code), used by `cli/app.ts` and `main.cjs`. `IMPEX-Setup.exe` keeps its bytes.
- Review (`/code-review`; the OpenCode reviewer posted nothing, its free model failed): 6 findings, all right, all repaired: a folder shared with IMPEX for iMessage, `git add .` of a goal in the person's folder, port 7700, "Quit IMPEX" without the alias, the window's profile left behind, browser leftovers never tidied.
- Verified: `store-app.yml` on GitHub's Windows: install, first start, open, browser tools, Node and npx from IMPEX's commands, update, removal (8 steps); Microsoft's certification kit: no required test failed (one warning: the small first window is not sharp on scaled screens; the optional "blocked executables" test is for Windows in S mode).
- Not verified: the Store's review, a person's PC, a model's answer in it.
- Open: the owner opens the free developer account; then name and publisher go into `deploy/store.json` and the package is handed in (`docs/store/listing.md`).

## 2026-12-27: the PC on the owner's iPhone by FaceTime, steered by voice or text (Claude Code, branch claude/project-thread-wjcrjg; E-2480..E-2483, ADR-0457)
- Changed: new `src/phone/` (server), `src/desktop/electron/dive/phone/` (PC); hooks in `dive.cjs`, `bar.*`, `main.cjs`, `src/dive/session.ts` (`from: "phone"`, `cover`), `src/public/{imessage-line,line-abilities,server}.ts`, `protected.ts`.
- Verified: `phone-pc`, `phone-words`, `dive-session`, `public-line-abilities` tests; `scripts/check-phone.ts` (real Electron, stand-ins for Apple and the iPhone): 14 of 14 steps on Linux; seven findings of the independent review closed (E-2483); Apple's real page up to "Waiting to be let in…".
- Live since 2026-12-28: the public line 02:27 UTC (16ded802; strangers refused, a made-up PC and page talk through it), the owner's PC 12:15 UTC (main d250893d, 0 errors in its first minute).
- Not verified: a real iPhone, Safari, Apple's page after "let in".
- Open: one test call with him.

## 2026-12-27: a build goes on until it is done (Claude Code, branch claude/project-thread-715u7p; E-2460..E-2470, ADR-0454)
- Cause of the owner's game that stopped on the PC: IMPEX's reader of shell commands threw on a command inside a command, and one exception ended the job. The command was not logged: very likely, not proven.
- Changed: `src/models/command-files.ts` (the deploy thread); `src/brain/agent.ts` (`pastFault`, `waitForModel`, `pushOn`, cut-offs counted in a row), option `persist` from `src/app.ts`.
- Verified: 14 new tests, nine red before; all 640 unit test files and the seven offline evals (scripted models).
- After the review (E-2463..E-2470): bounds for the whole job, results and marks of a call that a fault hit, one message on the phone while it waits, an honest end when no model answers any more; 18 more tests, 17 red before.
- Open: a price watch on the server ends when Groq's day is used up (a scheduled task, not part of this).

## 2026-12-27: the account also saves the model keys from `.env` (Claude Code, branch claude/project-thread-395u7f; E-2277, ADR-0424)
- Changed: `src/account/saved.ts`, `setKeys` in `src/config/keys.ts`. Only the free providers' names (`KEY_NAMES`); no other line of `.env` goes along, the paid Claude key neither. A lost `.env` takes no key out of the account: `account.json` holds the names (never values) that stood only there. Sealed on the PC like everything in the account.
- Verified: account tests with the real service on 127.0.0.1 and made-up keys. Not verified: the owner's own account, not made yet.
- Open: sign-ins (Google and other OAuth) still belong to one computer, because two computers would invalidate each other's refresh token.

## 2026-12-27: /goal, a goal that does not stop before the whole of it is done well (Claude Code, branch claude/project-thread-gamt8u; E-2420, ADR-0448)
- Changed: `src/goals/{full,words,worker,store,tools,acceptance}.ts`, `src/public/{full-goal,work,line-abilities}.ts`, a word each in `app.ts`, `manage.ts`, `cli/{cloud,commands}.ts`, `chat/hub.ts`, the window.
- Verified: `goal-command-adr0448.test.ts`, `public-goal-adr0448.test.ts` and the unit suite (scripted models), types. Live runs on free models: `docs/evals/live-goals-2026-12-22.md`.
- Not verified: his PC, a real phone, Windows by hand, a goal over days.
- Limits: quality is judged by free models. On the public number a goal makes text only, one for each person, 24 turns a day.

## 2026-12-27: the last release of the day: scans on Windows, "email me", repairs of the notes' features (Claude Code, branch claude/project-thread-yj3luv; E-2316..E-2319, E-2345..E-2350)
- Changed: `src/shared/windows-pdf.ts` (Windows draws a scanned page itself), "me" is his own address in mail tools (`spelledOut`, `learnHim`), `command-files.ts` (one list for what was taken out of a command), `governor-asked.ts`.
- Joined: the repairs of the free models, PR 396, the nightly copy of the server's disk, PRs 395, 397, 398, 403 and 704440c8 (Mac); what else came is in the PR's text. Six lists of words are read in one way only (E-2350).
- Verified: a real try on the owner's PC with a copy of his data: a photo of a receipt, undo of a later mail, backup and restore, the drawing of a scan. The rest with scripted models.
- Not verified: "email me tomorrow" with a real model after the repair; the public number by phone.
- Trap: a name in the environment that `src/` reads, also inside a PowerShell text, belongs into the settings table; give a script its orders as lines in front of it.
- Trap: in a pattern like `(?:sign|word)*` nothing may be readable in two ways, or a text that repeats it is tried in 2^n ways (E-2350); try each new pattern on runs of its own words.

## 2026-12-27: work on PDFs, photos and videos, memory from ChatGPT or Claude (Claude Code, branch claude/project-thread-j3m8dy; E-2440..E-2442, ADR-0451..0453)
- Changed: new `src/pdf/`, `src/shared/{photo,jpeg,heic,video,edit-words,memory-import}.ts`, `src/tools/builtin/{edit-files,own-files}.ts`, `src/public/{recent-files,film}.ts`; `conversation.ts`, `claims.ts`,
  `tool-offer.ts`; the public number takes six photos in one message instead of two (the model looks at two).
- Checked: `edit-files.test.ts` (real PDF work, real ffmpeg, scripted models); by hand 12 real PDFs, a real W-9 filled in, five real HEIC photos, films of 1080 and 2160 lines.
- Not checked: a live model, a phone, a real answer of ChatGPT or Claude to the request, Windows by hand.
- Built on PR 393's head: merge after it.
- Reviewed: yes, with repairs that are in (limits for what one file may cost, copies at hand, brought memory, false notes).

## 2026-12-27: IMPEX for Mac (Claude Code, branch claude/project-thread-s25pvr; E-2400, ADR-0445)
- Changed: `src/desktop/mac/` (starter, updates, proof), `scripts/build-mac-app.ts`, `scripts/check-mac-app.ts`, `.github/workflows/pc-app.yml` (Mac jobs; a
  release needs Windows and Mac green), `src/desktop/electron/main.cjs` (Mac menu, quit, no Dive), host commands on a Mac, paths compared without case there.
- Verified: `mac-app.test.ts` (power cut at every step, forged proofs); the whole way on GitHub's Macs in the workflow.
- Not verified: a person's Mac, a model's answer, notifications.
- Then: the buttons on the site, more tries for the build's downloads, and the smaller points of the review (`at`, `shortcuts`, script files, `find -delete`).

## 2026-12-27: the first website on the PC with a working Chrome passes, and what it showed (Claude Code, branch claude/project-thread-715u7p; E-2207)
- Live on the PC, free models, main 947905ed: PASS in 482 s, 28 model calls, $0, one build and two checks (2026-12-26: failed after 849 s, 78 calls). One run, no rate. Three of four photo searches were refused, Wikimedia Commons was busy.
- Changed: the "Sample content" note can be read in the colour band, says its meaning once a page and is short after that (`src/sitebuilder/render.ts`, `design.ts`). It cost that run its first check and one repair round.
- Verified: two new tests, red before; the same site rebuilt here from the run's own description and looked at 1280 and 390 wide.
- Not verified: a new run on the PC with this change.

## 2026-12-27: cheaper calls to the paid Claude models (Claude Code, branch claude/project-thread-4ky1uc; E-1897, ADR-0402)
- Changed: `src/brain/paid-help.ts`, `src/models/paid/lane.ts` (`once`), `src/models/providers/anthropic.ts` (`cache`). A plain question by name goes with one small tool, no words about tools and skills, low effort, no cache write; a repair without mail, memory, clock and calculator tools. The sizes sent are in `usage.jsonl`. No limit, price or count was touched.
- Verified: the paid tests, six of them new; the request for a plain question went from 10,615 to 2,502 characters in the test setup. Stand-in Claude, no paid call.
- Not verified: what it saves on the real bill, and whether Claude asks for the tools whenever it needs them.

## 2026-12-27: IMPEX Dive without permission questions, with goals and password managers (Claude Code, branch claude/project-thread-ldmy06; ADR-0394, 0442, 0443)
- Changed: `judge` in `src/dive/policy.ts` (`unasked`, kind `pay`, `go`), `keepsForThemselves` in `words.ts`, `steps.ts`, setting `asks` in `store.ts` and the bar, the prompt. The hint about taken keys is said once.
- Verified: unit tests of Dive, the real window on Linux with a pretend Google; GitHub's Windows closes Notepad without a yes.
- Also: `src/dive/goal.ts`, steps `hold`, `turn`, a click where the mouse is, programs on the desktop by name; `mayBeNamed` and `copies` in `policy.ts`; Google's model is asked again after a refusal.
- Also (ADR-0444): `quiet.ts` keeps back what it says between steps, long jobs outlast a renewed connection and hours without a free model.
  `learn` + step `draw`: a tool that takes strokes slower than one every 10 ms loses some; `arrived` in `sketch.ts` measures it.
  All monitors: an overview picture beside the sharp one (two outputs on Linux: Xorg with the dummy driver, not Xvfb). `givesUp` in `quiet.ts` sends "I can't" back to work twice.
- Not verified: the owner's PC with Google's real model, a real password manager, any game played through.
- Trap: a new way to copy or show text in a password window needs a look at `copies` and `mayBeNamed` first.

## 2026-12-27: compare documents, flashcards, rehearsal, folder watch (Claude Code, branch claude/project-thread-yj3luv; GitHub 298, 287, 216, 218; E-2340..E-2343, ADR-0431, ADR-0436..0438)
- Changed: `src/shared/compare-text.ts`, `src/study/`, `src/brain/rehearsal.ts` (`orchestrator.ts`: a registry in front of the tools, and `playback` in place of a model), `src/scheduler/folder-watch.ts`;
  the first two on the public number too. New: `ToolContext.turn` (a quiz takes one answer per message of his), `data/rehearsals.json`, `App.folderPlaces`.
- Checked: `compare-documents`, `flashcards`, `rehearsal`, `folder-trigger`, and the tests around them: real files and app, scripted models, made-up mailbox.
- Reviewed independently: faults in each of the four, each repaired with tests that failed before (rehearsal, folder watch, flashcards, comparing); the whole unit suite passed on Linux with them.
- Not checked: a live model, a phone, Windows by hand. Open: scheduled runs do not rehearse; a watch does not look into subfolders; E-2344.

## 2026-12-27: The last small bugs from the GitHub notes (Claude Code, branch claude/project-thread-yj3luv)
- Changed: `calculate.ts` `sumAsked` (his message is one sum and nothing else), `src/brain/agent.ts` (such a sum worked out a third time is the
  answer), `src/brain/evidence.ts` (no "check the numbers" under its right result), `src/tools/builtin/pc.ts` `mustBeFile` (a pipe, socket or
  device is refused by name); E-2314, E-2315.
- Checked: new tests in `brain-guards`, `handy` and `endless-files`, all failed before; scripted models only. GitHub 338, 296, 264 pass on main 76993deb.
- Open: GitHub 231, 232, 237, 295.

## 2026-12-27: the status page says whether IMPEX Dive works here (Claude Code, branch claude/project-thread-ldmy06; E-1839)
- Changed: `src/desktop/electron/dive/dive.cjs` (`up`, `report`), `POST /v1/dive/keys` in `src/dive/dive.ts`, row "Dive" in `src/setup/status.ts`, the bar, a hint in `src/http/web/app.js`.
- Verified: unit tests; the real window on Linux with a pretend holder of the keys. GitHub's Windows uses a real second program: see the PR's `dive` job.
- Not verified: the owner's PC. The row never says "verified": whether Google's model answers shows only a real talk.

## 2026-12-27: meeting notes, his own mail style, when to leave (Claude Code, branch claude/project-thread-yx0ody; GitHub 318, 319, 336; E-2360..E-2362, ADR-0439..0441)
- Changed: `src/shared/meeting-notes.ts`, `src/memory/meetings.ts`, `src/public/meetings.ts`; `src/email/writing-style.ts`; `src/tools/builtin/leave-by.ts`, `src/memory/places.ts`, `src/public/leave.ts`; `orchestrator` option `prepare`; one map desk for all owner tools. Joined: the updater's check (PR 383) and E-2331.
- Verified: the new tests and 143 test files around them (2,089 pass, 0 fail), types. Scripted models, made-up mailbox, map and calendar.
- Reviewed independently: ten corrections are in, five new tests failed before.
- After PR 387: a deleted event names its reminder to leave (E-2365); two repairs of `writing-style.ts` from OpenCode's review (E-2363, E-2364). 227 test files around them: 3,729 pass, 0 fail.
- Not verified: a live model, his real mails, the real map with `leave_by`, a phone, Windows by hand.
- Trap: the governor reads words in a tool's NAME (save, note, learn, remember, schedule, ...) and refuses such a tool at `full` after outside text; a tool with a narrower check of its own needs another name.

## 2026-12-27: a Chrome that starts slowly no longer costs the browser for the session (Claude Code, branch claude/project-thread-715u7p; E-2205)
- Changed: `src/browser/internal.ts` (`ensure`): waits 30 s instead of 15, then ends the Chrome it started itself, waits until it is gone and starts a second one; after two failures none is left on `data/browser-profile`, so the browser server's own Chrome can start there. One that IMPEX did not start is never ended.
- Cause: read from the code and the log, not reproduced on Windows. "Already in use" can only come from the browser server's own Chrome, which runs only after `ensure` gave up.
- OpenCode's review, all three points real and repaired (test first): closing IMPEX during a start starts nothing more and ends the wait at once; a Chrome that cannot be ended gets no second one beside it; the test with a real process also runs on Windows.
- E-2206, found by the Windows check: a command of thousands of opening brackets was read in time with the square of their number (16,000: 6 s, now about 0.1 s); `placesOf` in `src/brain/code-modes.ts`.
- Verified: eight new tests, six red before their repair; a real Chrome on Linux, stopped with its profile locked, was replaced after 7.6 s (4 s limit). Limit: where Chrome never starts, the browser tools connect up to about a minute later.

## 2026-12-27: Payments written down on two computers both count (Claude Code, branch claude/project-thread-yj3luv)
- Changed: `src/account/saved.ts` (each payment is a part of its own in the join, none is cut down, the same one told to both within ten minutes
  is one, a debt with a new payment outlives its deletion), `src/records/owner.ts` (`changed` on every row that was changed), `src/records/book.ts`
  (`owes` never goes below zero); E-2313, ADR-0430.
- Checked: `account-two-computers`, `account`, `records*` tests (the new one failed before); the accounts' service on 127.0.0.1, no real second computer.
- Open: a habit's count raised on both computers between two saves keeps only the newer one.

## 2026-12-27: contacts, birthdays, meetings and bills from Grok's notes (Claude Code, branch claude/project-thread-yx0ody; GitHub 335, 286, 240, 241, 234; E-2320..E-2324, ADR-0433..0435)
- Changed: `src/shared/people-*.ts`, `src/memory/people.ts`, `contact-files.ts`, `contact-import.ts`, `src/tools/builtin/meeting-prep.ts`, `src/email/bill-words.ts`, `bills.ts`; public line: `plans.ts`, `snooze.ts`, `conversation.ts`; `app.lookFor` is the one door for scheduled looks by code; undo knows the new stores.
- Verified: ten test files of these areas, types, the unit suite once before the last two pieces. Everything mocked.
- Not verified: a real Google account, a real phone's contact file, real bills, a live model, Windows.
- Trap: the `load_tools` listing is at its limit again (2,600 characters); a tool with `DESCRIBE` in `app.ts` missing is not restrained, `restrain()` lets it pass silently.

## 2026-12-27: money owed, spending, habits, hours, links, journal; what IMPEX did today (Claude Code, branch claude/project-thread-yj3luv; E-2300..E-2308, ADR-0430)
- Changed: `src/records/` (book, six tools, the owner's file), `src/public/records.ts` (one sealed row per account), `src/public/plans.ts` (its one timer also asks about habits), `claims.ts`, `tool-offer.ts`, `src/shared/record-words.ts`, `own-words.ts` (moved out of `src/public/`); `src/memory/activity.ts`; deleted chats come back, older chats are paged.
- Verified: `records.test.ts`, `public-records.test.ts` (two accounts apart, a damaged row, the timer, export, claims), `activity.test.ts`, the public line's tests, the seven evals. Scripted models.
- Reviewed independently before the merge: its repairs are in (E-2311), with 16 tests that failed before; "not paid yet" and "did Ben pay me?" are no payment.
- Not verified: a real model, a real phone, Windows by hand.
- Trap: the `load_tools` listing is at its limit of 2,600 characters: a new group takes its words from others. The public help is at its 15 lines.

## 2026-12-27: the bugs in Grok's notes (Claude Code, branch claude/project-thread-yj3luv; E-2235, 36 GitHub issues)
- Changed: `server.ts` (all bodies through one check, every running answer of a conversation ends with Stop), `sessions.ts` (a damaged conversation says so and harms no other), `json-store.ts` `listIn` (a file without its list is damage), `memory/store.ts` (locked and read again before each change), `skills.ts` (`removed`), `browser/internal.ts` (own Chrome known by its profile folder, ports 9333 to 9336), `agent.ts` (a "no" stays a no; a source nobody opened), `cli/here.ts`, `logger.ts`.
- Verified: `notes-bugs.test.ts` (19) and the tests around each area. Two real Chromes side by side, the log page in a real Chrome, two real processes writing notes. Models scripted.
- Not verified: Windows (the sign-in entry of 262 and Chrome's command line are tested as text), a full disk on a real machine.
- Reviewed independently, 18 repairs in (with the pieces before it: later mails, undo, backup), each with a test that failed before.
- GitHub's Windows check found three red tests: two compared Unix paths and file modes, one was a real fault (E-2238, a kept connection hung after a 413).
- Open: GitHub 231, 232, 237, 295, 248 for the other data files, `create_artifact` takes a text with a password in it (a wifi flyer needs one). 221: the same call is already stopped after a few times.

## 2026-12-27: backup and restore of the data folder (Claude Code, branch claude/project-thread-yj3luv; GitHub 303; E-2234, ADR-0419)
- Changed: `src/recovery/backup.ts`, `src/shared/tar.ts`, `src/cli/backup.ts`, `src/tools/builtin/backup.ts`; `/v1/backups` in `server.ts`; `boot.ts` and `main.ts` put a prepared restore in place before the data is opened; the daily one in `src/automations/index.ts`.
- Verified: `backup.test.ts` (14) with real files: cut off at every rename, forged and damaged archives, the retention; the real server program in a throwaway folder: backup, restore while it runs, back after its next start. Scripted models.
- Not verified: Windows, the owner's server (its data folder must have room for about 15 archives).
- Trap: a new file in `data/` needs a row in `BACKED_UP` or `NOT_IN_IT`, else `backup.test.ts` fails.

## 2026-12-27: "undo that" for files and records (Claude Code, branch claude/project-thread-yj3luv; GitHub 213, 323; E-2232, ADR-0418)
- Changed: `src/undo/` (journal, stores, tools), `writeChecked` tells the journal, the registry's option `around`, the orchestrator's `command` gets the conversation and may be async, `manageAction` through the journal, `putBack` in five stores.
- Verified: `undo.test.ts` (14) with real files and stores, scripted models; the tests of the touched parts.
- Not verified: Windows, a live model with `undo_change`.
- Trap: a new tool that changes a store needs a row in `TOUCHES` (`src/undo/stores.ts`), or its change cannot be undone. The `load_tools` listing is 7 characters under its limit: a new group has to take its words from others.
- After its review (E-2236): the old copies take at most 100 MB instead of 500, because the server's updater copies them at every release. Taking back needs room for both versions, so nothing is dropped while an undo runs, and the same bytes are kept once; `undo.test.ts`, 20 pass.

## 2026-12-27: emails for later, and who waits for an answer (Claude Code, branch claude/project-thread-yj3luv; GitHub 332, 217; E-2229, E-2230)
- Changed: `email_send` takes `at` (`src/email/later.ts`; the mail is frozen in the schedule and sent by code); `followups`, `followup_set` and the weekday look (`src/email/followups.ts`, `Job.check`, preset `waiting-emails`); `GmailClient.threads`/`thread`; `tinyTools` leaves text lengths out of the small-window form.
- The word "email" alone no longer loads the Drive tools; "my drive" and words about waiting do.
- Verified: `later-mail` (12), `followups` (13), 1,684 tests of the related files, the seven evals. Scripted models and mailbox.
- Not verified: a real mailbox and its limits, a real model choosing `at`.
- Open: E-2231 (public mailboxes, off by default). An older version turns both kinds of job into plain reminders, so going back loses no order but sends no mail.
## 2026-12-27: the public line keeps inside its 180 MB (Claude Code, branch claude/project-thread-yx0ody; E-2244, ADR-0375 point 8)
- Changed: `src/shared/room.ts` (new), `src/shared/convert.ts`, `src/tools/builtin/program.ts`, `src/public/{index,platform,media,saved}.ts`, `deploy/impex-public-memory.conf` (one value).
- Why: with PR 254 joined it needed more memory; 25 voice notes at once could restart it. Main cause: V8 took 21 MB for a moment to translate two word patterns in `promises.ts`.
- Verified, simulated only: the load test under 180 MB (numbers in the PR), new tests fail without the change. Not verified: the real server, a phone.
- Found in review: switching V8's `--no-regexp-tier-up` in the running process ended it with a segmentation fault once a pattern had been used before (80 of 80). It is now part of the service's new beginning; a test keeps `src/` free of such a switch.
- Also from the review: a waiting file holds a place in which texts are answered, so the longer queue is cut to five once a file takes over ten seconds (`SLOW_FILE`).
- Open: `OOMPolicy=continue` is the one line the unit still has to have by hand; the memory values the service sets itself.

## 2026-12-27: standing rules: one job, one kind, business workers (Claude Code, branch claude/project-thread-5vph5f; E-2280..E-2283)
- Changed: `src/directives/` (`once`, `narrow`, `holds`), `src/business-os/` (`policy.ts`, `support.ts`, `index.ts`), `orderedIn` in `src/playbooks/gate.ts`, wiring in `src/app.ts`, ADR-0090; Dive reads the rules like every other prompt (E-2284).
- Verified, all mocked: sixteen new tests, the tests around the rules and the Business OS, an independent review with 593 new wordings (its changes are in), the evals playbooks, business and reliability. The whole suite is left to GitHub's check.
- Not verified: a live model, phone or campaign. Known: unusual wording stays shut; "lift rule 1" always works.

## 2026-12-27: Open models on a free Oracle server of the owner's own (Claude Code, branch claude/project-thread-fcrz06, PR #361; ADR-0416)
- Changed: `deploy/model-host/` (create.sh, install.sh, gateway.mjs, models.json with 129 models), provider `modelhost` outside the rotation (`router.ts` `complete`),
  tool `ask_own_model`, connect and disconnect on the Models page only, `scripts/probe-own-models.ts`, workflow `model-host`.
- Verified live: all 129 through IMPEX's adapter on GitHub's Arm machines (`docs/evals/own-models-2026-12-27.md`), install.sh on Ubuntu 24.04 Arm, IMPEX with only this
  server, connect and disconnect in a browser. Mocked: create.sh (a stand-in for `oci`). Review by a second Claude: 7 findings, all fixed with tests.
- Not verified: a real Oracle account, speed on 2 cores (E-2184). Next: the owner runs the one line in `docs/model-host.md`, once this is on main.
- Added after #361: Caddy starts again by itself (its unit gave up when port 443 was taken for a moment); the setup job holds the port and kills Caddy to prove it.
- First real run, 2026-12-27 18:04Z: Oracle's Cloud Shell runs in FIPS mode and refused the ed25519 key; `create.sh` makes an RSA key now. Every `oci` call of the script was parsed by the real program (3.99.1).
- Oracle has no free Arm server at the moment, so `create.sh --unattended` lets the owner's server ask by itself (`ask.mjs`, `impex-model-ask.service`, installed by hand). Signature compared with Oracle's own SDK (same), the rest against a stand-in; never run on Oracle yet.
- The public line's broker may use Vaaya and OrcaRouter once it has their keys (ADR-0415); Zro stays the owner's, its terms forbid serving others. No key was tried yet.
- Two steps are left for the owner, written down in `docs/last-steps.md`.

## 2026-12-27: attachments, scans and photos of paper are read (Claude Code, branch claude/project-thread-yj3luv; GitHub 214, 215; E-2225, E-2226)
- Changed: `email_read` opens an attachment (`src/email/files.ts`, `gmail.ts`); `read_document` reads scans and pictures (`src/tools/scan.ts`); public number: the first two pages of a scanned PDF (`src/public/media.ts`, `conversation.ts`); `ModelRequest.mustSee`: the router asks only a model that sees, or says there is none.
- Verified: `email-attachments`, `read-scan` (real pdftotext and pdftoppm, stand-in models); the whole suite in the PR's check.
- Not verified: a real mailbox, a real model on a real scan (how often it misreads a digit is not measured), Windows.
- Trap: with one free Groq key the mail tools' text decides how many mails fit in a request; 63 tokens more and `small-window.test.ts` went round in circles. The words were saved elsewhere in the same tools: keep them short.
- After the independent review: more kinds of scan are drawn (48 and 140 MB where that fits), a page that cannot be drawn is named, large files are looked at in part, and Groq's `qwen/qwen3.8-27b` is marked as seeing and gets the pictures (`groq.ts`): before, no private scan could be read under strict routing.
- Open: E-2227, E-2228, E-2233; one real try with a made-up page before GitHub 215 is closed. Deploy: poppler on the server has pdftoppm; the PC needs it for scanned PDFs only.

## 2026-12-27: IMPEX Dive no longer misses a password window while other windows come and go (Claude Code, branch claude/project-thread-ldmy06, PR #362)
- Changed: `src/dive/windows/Hands.cs` (two equal walks through the windows, what is seen after the question counts), `session.ts` ("remember"), `scripts/dive-hands-check.ts` (E-1837, E-1838).
- Verified on GitHub's Windows: without the repair 13 of 7,573 questions missed the window, with it none in the same 5 s trial, and none of 58,986 in the reviewer's minute with three such programs (156 of 61,748 without). Dive's unit tests pass.
- Not verified: the owner's PC, Google's real model, a real microphone (E-1800).

## 2026-12-27: iPhone shortcuts people ask for, made, described and explained (Claude Code, branch claude/project-thread-nxokao, PR 209; ADR-0384, E-1650..E-1659)
- Changed: new `src/shortcuts/` (plan, checks, Apple's file, signing, reader, tools) and `src/public/shortcuts.ts`; both lines offer `make_shortcut` and `read_shortcut`. A tool may give a `card` (its own words for the person, added by the code) and a `brief` (its short form for a small window). The public loop: `conversation.ts` (one nudge, two more rounds, another model), `model-gate.ts` (`hard`).
- Verified (joined tree, 637 test files: 7,168 pass, 19 skipped, 0 fail; type check); the seven offline evals. Models and signer are mocked in the tests. On 12-24 `test/live/shortcuts.live.test.ts` 9 of 10: Wikipedia answered 429 (its limit on the shared address of the container).
- Live, in a container without a key: the signer, the data addresses, 90 wishes on two small free models (`docs/evals/shortcuts-live-2026-12-24.md`), the owner's agent twice.
- Not verified: a real iPhone (E-1654), the deployed pool of models, the server.
- Deploy: egress hosts sign.shortcuty.app, www.icloud.com, cvws.icloud-content.com (`deploy/impex-egress.service`). Setting `IMPEX_SHORTCUT_SIGNER` (default on, `off` = words only). No migration. The public line and the owner's line both change; the broker does not.
- Independent review of 12-27: its points are in with `test/unit/shortcut-safety.test.ts` (E-1657; what stays is E-1658). Joined with the release commit 82e54c0c (PR 357). While a shortcut is planned the instructions no longer name tools that are not offered then. Next free: E-1660, ADR 0385.

## 2026-12-27: what the public line's own lists show is known to the web tools (Claude Code, branch claude/project-thread-yx0ody; E-2243)
- Changed: `src/public/plans.ts`, `reminders.ts`, `snooze.ts`, `work.ts`, wired in `conversation.ts`. PR 254 carries the `plans.ts` part too: the same lines, keep one.
- Verified, mocked: 668 tests in the 50 files on the public line, iMessage and documents pass; types clean; the whole suite runs at GitHub. Two new tests fail without the change.
- Open: it has to be in the release the public number moves to.

## 2026-12-24: IMPEX tests its own models from iMessage, and "I can't" needs a try (Claude Code, branch claude/project-thread-new2k3, draft PR 254; ADR-0398..0400, E-1840, E-1845..E-1863)
- Why: the owner asked over iMessage for a stress test of all models and read "can't do"; it should be able to do that and everything else.
- Changed: `src/models/stress*.ts`; `src/shared/{denial,second-look}.ts` in both loops; one set of tools for both lines in `src/tools/builtin/` (makers, program box, slides, animation, sounds, open-map, open-rates, open-news, one-tap) with thin public wrappers; kept lists in `src/public/lists.ts`; `src/public/{tool-offer,claims,conversation}.ts`.
- Needs at a deploy: `npm ci` (new dependency `quickjs-wasi`); ffmpeg with librsvg and libmp3lame on the server; PR 203's memory file; new hosts image.pollinations.ai, nominatim.openstreetmap.org, routing.openstreetmap.de, api.frankfurter.dev, hn.algolia.com, en.wikipedia.org (covered by `IMPEX_EGRESS_PUBLIC=1`); broker before line.
- Verified: see PR 254 for the last full run. Live on keyless models in a container: the stress test on both lines, three rounds of everyday texts.
- Not verified: the owner's PC, the server, his keys, a phone; whether 180 MB leave room for the program box.
- 2026-12-26: joined with 1e34f7e1 (PR 314). Main's rules lead where both changed a place: memory limits for ffmpeg (now `src/shared/convert.ts`), private list items, claims judged by the record, the closing round. An "OK" after the second look stands for the answer it confirms. E-1860 (a test that ended with the calendar), E-1861 (GIFs in 60 MB).
- 2026-12-27: joined with 822c36ae (PR 357). Main's `todo` (ADR-0422) replaces this branch's `lists` tool on the public line, so there is one tool for lists; `undo` and marking single items as copied from a page went with it. Without librsvg there are no GIFs, videos or charts and drawings go out as SVG, without libmp3lame tunes are WAV files; each answer says so.
- Follow-up E-1864: an "I can't" that ends in an offer now gets the second look with the missing tools too (`agent.ts`).
- Open: editing a photo the user sends. Next free: E-1865. Merge PR 254 as a squash: an early commit holds 13 MB of packages that nothing uses.

## 2026-12-27: "resume emails for Saunders" opens only Saunders (Claude Code, branch claude/project-thread-5vph5f; E-2029)
- Changed: `src/directives/` (`allows` on a rule, `opens` in `owner.ts`, the rule tools), wiring in `src/app.ts`, ADR-0090.
- Verified, all mocked: five new tests that failed before, the tests around the rules and the types; independent review with about 790 wordings, its cure is in. The whole suite is left to GitHub's check.
- Not verified: a live model or phone. Known: a scheduled job that writes for Saunders with the general mail tool stays held until the rule is lifted.

## 2026-12-27: "busy" from a web service that is not, and a rehearsal from a release with accounts (Claude Code, branch claude/project-thread-395u7f)
- Changed: `src/public/control.ts` (`heldMemory`, E-2275): the memory reading no longer counts Node's own file pages beyond 32 MB, because Linux takes them back near the limit. `scripts/rehearse-public-web.ts`: works from a release with or without the desktop app's accounts, checks that a login made on the older one survives there and back, and asks 400 times before new accounts are made.
- Verified: the rehearsal from 0cbd3cd and from e7e4045c, all checks pass (before: 4 failed from e7e4045c); 662 tests of the public service and the accounts pass. All on a cloud computer with made-up people.
- E-2276 (second change, from the independent review): a password check starts only with room for it (`room` in `passwords.ts`); two at a time, one at a time or "busy". Limit: a reset that loses its room while it waits in line uses up its code; the person asks for a new one. Checked with the real service in a kernel limit of 180 MB.
- Not verified / assumed: the reading on the real server, and how often a real person got the wrong "busy".
- Open: goes live with a later release of the public web service; the public number uses the same reading.

## 2026-12-27: release after PR 352 joined: PRs 346, 347, 348, 349, 351 and E-2204 (Claude Code, branch claude/project-thread-t0uwg2)
- PR 352 is live on the server since 03:36 UTC (d3b5be8f); the owner's PC was offline and still runs bef5c599.
- PR 353 is live by the updater: owner's agent 04:55 UTC, public web 05:04 UTC, both e7e4045c; the login passed a live check with a made-up account. The PC is still offline.
- `scripts/rehearse-owner.ts` from d3b5be8f to this join and back: every check passed. Scripted models only.
- PR 357 (254, 354, 359) is live for the owner's agent since 08:05 UTC (82e54c0c). The public web runs it too. The next release joins 209, 356, 358, 360 to 364, E-2175 and E-2174 (a request to test the models is cleaned like every message); rehearsed from 82e54c0c.
- PR 365 is live for the owner's agent and the public web since 09:54 UTC (94507abf). The next release joins 356 (second part), 361 (repair), 366, 367, 369 and moves the public number.
- After the owner's agent, the accounts' service: `"web"` in `deploy/live.json` (the updater of d3b5be8f knows it). Not verified live: the login, snoozing on a phone, Grok's findings with a real model.
- Open by hand on the server: `deploy/impex-egress.service` (hosts of ADR-0415); `deploy/impex-public-memory.conf` on the public number's unit before that line moves (180 MB runs: killed without it).

## 2026-12-27: put off and move reminders, to-dos that remind, calendar moves, free time (Claude Code, branch claude/project-thread-yx0ody; ADR-0421..0423)
- Changed: public number: `src/public/plans.ts`, `snooze.ts` (to-do, own calendar, calendar link, free time, snooze). Owner: `src/scheduler/reschedule.ts`, dates in
  `src/memory/lists.ts`, `src/tools/builtin/google-calendar.ts`. Shared: `src/shared/due.ts`, `free-time.ts`, `ics.ts`, `which-one.ts`, `file-lock.ts`. Fixed on the way: E-2241. Joined with the bug-fix branch (PR 348), whose `Job.meant` replaces this branch's own cure of #326.
- Verified, all mocked: 6,080 tests, 6 failed: two of them fixed and passing now, four fail on `main` f70db4e3 too (their dates ran out on 12-26, PR 314 repairs them). Seven evals pass.
- Not verified: a real phone, Google account, calendar link or live free model.
- Open: after the deploy, one try of each on the public number. Merge after PR 348. Rehearsed there and back from 273d91a4 with `scripts/rehearse-public-line.ts`, which now goes forward twice with an event, a to-do and a linked calendar: nothing lost or said twice.
  Under 180 MB: 100 people at once restart old and new alike without `deploy/impex-public-memory.conf`, neither with it (old 126 MB, new 137). Next free: E-2243, no ADR left.

## 2026-12-27: what Grok's testing found in mails, "done" and reminders (Claude Code, branch claude/project-thread-yj3luv, PR 348; E-2210..E-2224)
- Why: Grok files what it finds as GitHub issues; fourteen of them let a taken-back mail go, called something done that nothing did, or stored a reminder for another time.
- Mails: `playbooks/take-back.ts` (new) reads refusals, take-backs and ruled-out people for `playbooks/gate.ts`; it needs to know what IMPEX asked last (`TaskOrigin.answered`). "Never mind" is no rule.
- Done: `brain/orders.ts` knows two more orders, "fact" and "forget", and lists with their items; `memory/lists.ts` takes the list and "delete" from his words.
- Reminders: `scheduler/tools.ts` refuses what contradicts itself and says what to call instead; `scheduler/store.ts` keeps the chosen time over the spring change (`Job.meant`, for that run only); `shared/clock-words.ts` came out of `public/clock.ts`, and the public line's `set_reminder` uses it too.
- Review (independent, changes requested, then corrected): cleared mails were held, the wrong list could be deleted, true answers were called "not done", right times refused; also E-2224. A second look found six smaller ones: "no" now means what the kind of question makes of it (`askedFor`), and a doubt or a question back is no go-ahead.
- Verified: types clean, `npm test` and all seven offline evals (numbers in PR 348). All with scripted models.
- Not verified: with a live small model, and on the owner's phone.
- Open: the 32 feature requests and the other bugs of that list; close the GitHub issues when this is live.

## 2026-12-26: an IMPEX account in the desktop app (Claude Code, branch claude/project-thread-395u7f; ADR-0424)
- Changed: `src/account/` (new), `src/public/saved.ts` (new, routes `/api/saved/*` on the public web service), `/v1/account`, the card, the sidebar button and the first
  row of Settings in `src/http/web/`, `IMPEX_ACCOUNT_URL`. `lists.json` is now read again when it changed, as the other stores are.
- Verified: `account.test.ts`, `account-two-computers.test.ts` (the real service over HTTP), `account-window.test.ts` (route, and the card in a real browser), `npm run check`.
- 2026-12-27: the review's findings and two from the updater's review are fixed (E-2260 to E-2274); the web unit's move from 0cbd3cd there and back is rehearsed
  with the old broker beside it: `node scripts/rehearse-public-web.ts --old <0cbd3cd> --new .`, at most 113 MB. No new setting, no change of a unit.
- Not verified: the live service, the installed Windows app, sealing with real DPAPI in this flow.
- Open: the public web service (`impex-public.service`) must run this code before accounts work; until then the card does not come up. No data is moved.

## 2026-12-27: next release joined: PRs 344, 271, 212, 343, 350 and the updater's second change (Claude Code, branch claude/project-thread-t0uwg2)
- PRs 314 and 345 are live (table in `STATUS.md`). First website run on the owner's PC (4c88a41c): FAIL after 849 s, the free models were used up while `site_build` was repeated without effect; PR 344 repairs that.
- E-2170: `live:verify --own --only live-site` works on Windows (Chrome needs `AppData/Local` in the test home). E-2171: a test raced its pretend model.
- E-2172: the website check opens a page again when a request to its own preview got no answer; before, that counted as two major faults (GitHub's Windows, f0c1c09a).
- Server by hand after this release: `deploy/impex-egress.service` (three hosts of ADR-0415). The public number does not move with it; before it does, `deploy/impex-public-memory.conf` has to be on its unit (PR 271).
- Not verified: IMPEX Dive with Google's real model, a real microphone, several screens or the owner's PC; the three new providers with a key.

## 2026-12-27: "all tests pass" after only some ran again (Claude Code, branch claude/project-thread-bbk8rp, follow-up to PR 201; E-2163, E-1648)
- Changed: `brain/code-modes.ts` (`onlySomeAgain`), `brain/evidence.ts`: when the last run of all tests failed and since then only some of them passed, an answer that says the tests pass is not recorded as done.
- E-1648 needs no work of its own: with ADR-0408 0 of 1,307 harmful bash commands left a change of IMPEX's own files (reviewer's `random-guard.mjs`, measured on b50a963a).
- Verified: mocked only. Open: E-2164 (outside text that a command saved into the workspace; the marks need the exact path first).

## 2026-12-26: more free models behind the owner's own keys (Claude Code, branch claude/project-thread-fcrz06; ADR-0415, E-2180..E-2183)
- Changed: `src/models/free-providers.ts` and what reads it: Vaaya, OrcaRouter, Zro (7 free models on their lists), for the
  owner's agent only, never the broker, never private work. Zen's two unusable models left out; a wrong key is noticed on open model lists.
- Verified live, no key: 34 keyless models answered, 19 usable day by day (`docs/evals/free-models-probe-2026-12-26.md`); the three addresses answer 401 to a wrong key.
- Verified mocked: `more-free-models-adr0415.test.ts`; the PR text has the full run. Four tests red on `main` since the calendar passed 12-26 run on their own clock (same lines as PR 314).
- Not verified: no model of the three was called; that needs the owner's free accounts. Hundreds of free models that answer do not exist.
- Open: AIHubMix (23 more) needs its written consent, see the ADR. The owner makes the accounts, then `npm run models:probe`; hosts are in `deploy/impex-egress.service`; E-2182.

## 2026-12-26: a website is finished without a working browser, and a correction that changes nothing says so (Claude Code, branch claude/project-thread-715u7p; E-2200..E-2203)
- Changed: `src/sitebuilder/` (check, tools, render, spec-read). A check that wanted a browser and got none keeps the reason (`noBrowser`), does not fail the site for flows it could not run, says what comes next, and `site_package` takes the site as "not tested in a browser". A check with `staticOnly` or of some pages is still no ground to pack. The form uses the example address of the contact details.
- Verified: 52 test files of the website area green after the last change (real headless Chrome, scripted models); the corrections of the PC run replayed. One live run on keyless models with a browser that never starts (cloud container, $0): packed and delivered after 449 s, 30 model calls, and the reply says nothing was opened in a browser. `live:verify` said FAIL there by its own fault (E-2203); it now says UNJUDGED for such a site.
- Reviewed by a second Claude: 8 findings, all reproduced and fixed with tests. The two serious ones: what a browser found wrong with the same files still counts when no browser works later, and a page a running browser cannot load is no "missing browser".
- Open: the website test on the owner's PC again (deploy thread), with Chrome starting.

## 2026-12-26: the key box takes the newer Claude keys (Claude Code, branch claude/project-thread-4ky1uc; E-1896)
- Changed: `src/models/paid/key.ts`, `claude.ts`: every kind of key that may call Claude (not only sk-ant-api), and all of them are taken out of texts; a paste loses spaces, line breaks, hidden signs.
- Verified: new tests failed before, 323 tests of the paid models and "who asks" pass, types clean. All mocked, with made-up keys.
- Not verified: the owner's own key (nobody saw it; its kind is concluded from the message he got). Open: deploy on PC and server, both, then E-1892.

## 2026-12-24: what was said earlier comes up by itself, on both lines (Claude Code, branch claude/project-thread-vmxtw2, draft PR; ADR-0387, E-1670..E-1689)
- Why: the owner asked for "better active recall in chat". On his line old talk was in no prompt and `recall` read notes only; the public number went by exact words.
- Changed: one engine (`src/shared/{recall,words,days,lasting,meaning,notes}.ts`, table `meaning.br`, 1.6 MB, MIT); owner's line `src/memory/talk.ts`, `memory/tools.ts`, `orchestrator.ts`
  (`earlierTalk`), `agent.ts` (`earlierTalk`: right before his message, never saved), `app.ts`; public line `src/public/talk-index.ts`, `tenant-store.ts`, `conversation.ts`. `forget` now also covers his other
  chats and `recall_past` (E-1687). An address or number that only IMPEX had written in old talk is not a known one (E-1681).
- Joined on 2026-12-26 with PR 314 (1e34f7e1). Where both had changed a place main's rule stands: text handed over from elsewhere (`outside`) is not looked up as his words, `recall_past` uses main's `past-index.ts`, which now also carries the marks of what he asked to be forgotten.
- Verified: mocked: every row has a test that was red before; three made-up people in `eval:adaptive`; the full run is in the PR. Live with keyless free models and invented people, both lines, with and
  without the change: `docs/evals/recall-2026-12-23.md`.
- Not verified: the server, the PC, a phone, Groq and Gemini.
- Deploy: install `deploy/impex-public-memory.conf` (PR 203) on the public line FIRST: under 180 MB the kernel ends it otherwise. The line makes the tables `talk`, `talk_terms`, `talk_replies` at the first start and reads old messages in 200 at a time; about 10 MB more memory under
  load (142 to 149 MB). Way back rehearsed: the older version ignores the tables, and its deletes still clear them.
- Open: E-1688 (`recall_past` keeps a second index, after PR 207), E-1678, E-1679.

## 2026-12-24: IMPEX Dive, what ChatGPT's Skydive does, at $0 (Claude Code, branch claude/project-thread-ldmy06, PR 212; ADR-0393, E-1800..E-1836)
- New: `src/dive/` (session, rules, Google's free live model, the private way, one Windows helper that stays open), `src/desktop/electron/dive/` (bar, glass pane), `/v1/dive*` routes (the PC's own window only), guide `docs/dive.md`. No new dependency, no new setting.
- Changed: `src/app.ts`, `src/http/server.ts`, `src/models/router.ts` (`privateAlways`), `src/governor-asked.ts` (exports), `main.cjs` and `address.cjs` of the window, a button on the page, `capabilities` tool, `window-check.ts`, `windows.yml` (job `dive`).
- Reviewed by another Claude thread (`/mnt/project-files/qa/pr212-review/REVIEW.md`, 49 findings, all confirmed; its lists for real Windows are on the branch of PR 243) and by OpenCode (eight findings, all right). The rules were rewritten for it: one judge per click and per key right before it goes down, compared once more in the helper (E-1802..E-1809, E-1812..E-1830). What was left on purpose: ADR-0393, Known limits.
- Traps: in `steps.ts` helpers used inside `runSteps` are function declarations (a const after its `return` does not exist yet); Electron 33 forgets `setContentProtection` when a hidden window is shown; Node writes `~` as `%7E` in file addresses, Chromium does not; Windows' accessibility answers "Pane" until it has loaded (`Ready()` in `Hands.cs`), names the page where the browser draws a box over it (`Under()`), and a closed list in a page has no entries until it is opened (`Opened()`).
- By the way: the idle-CPU case of the benchmark failed now and then because V8 cleaned up its memory in those 4 s (E-1203).
- Verified: see PR 212 for the commands and numbers of the last commit. Mocked: Google (`scripts/fake-live.ts`), the models, the microphone. Real: the window, the mouse, the keyboard, Notepad, a folder on GitHub's Windows.
- Not verified: Google's real live model, a real microphone, several screens, the owner's PC.
- Open: merge and deploy on the owner's word, then the live try (E-1800). Whoever changes `main.cjs`: IMPEX must not restart its window while Dive is open (`dive.isOpen()`).

## 2026-12-24: a coding task no longer uses up the free models, and "done" and "own" are judged by facts (Claude Code, branch claude/project-thread-bbk8rp, draft PR 201; E-320, E-1540..E-1549, E-1580..E-1589, E-1640..E-1649, E-1990..E-1994)
- Why: one coding job used up the keyless allowance of an hour, asked for its own scratch files, and called finished work "incomplete". The independent review then found 15 faults in the first version, some of them older than this branch.
- Requests: `brain/intent.ts` (a coding job loads code tools only), `models/` (a request over a stated size is not sent; models that never answer are asked rarely; a model that is free again is asked before the task gives up, E-1543), `app.ts` (where the workspace is).
- What is outside text: `shared/command-text.ts` and `shared/powershell-text.ts` read a line as bash and PowerShell read it; `builtin/trust.ts`, `code-reach.ts` and `new-files.ts` judge each program by what it can reach, with the scripts it runs; `scratch.ts` keeps which temporary files are the task's own. What is unknown counts as outside; a program whose file was certainly never there ran nothing (E-1991); a script that the line changes or removes after it ran is judged by what the program got (E-1992).
- What is done: `shared/exit-codes.ts` asks the shell how every program of a pipe ended, `brain/{code-modes,command-kind,evidence,made-good}.ts` settle a failed step only by what does the same or by the file itself, `playbooks/gate.ts` takes files that the request names and a program worked out as the result (E-1990).
- Guards: `process_start` is held to the same rules as `shell` (E-1647). Every new file of these checks is on the list of safety code.
- Verified: numbers of the full run in PR 201. Random commands, random nesting and random jobs in a real bash (5.2, 5.3) and a real PowerShell 7 found every hole that hand-written examples had missed: `command-reading-random.test.ts`, `powershell-reading.test.ts`, the reviewer's scripts in `/mnt/project-files/qa/pr201-review/`.
- Live (keyless, cloud container, not a rate): `docs/evals/coding-live-2026-12-22.md`, six runs of the four coding jobs: 3 of 4 passed before, with the first version and with the last one, 2 of 4 in the three between. t4 cannot pass without a key; the other misses were a time limit, the router giving up (E-1543) and a model that changed a print format. 28% to 48% fewer characters than before.
- Live on the owner's PC with main 04699b35 (without this branch): website test PASS, business playbooks 3 of 8 (`docs/evals/playbooks-live-2026-12-23.md`).
- Not verified: this branch on the PC or the server, any keyed provider.
- 2026-12-25: joined with main 4c88a41c, plus E-2161 and E-2162. Background programs are now held by main's own guard (ADR-0408); the router's wait for a freed model is main's (E-1431), which covers E-1543.
- Lessons: let the shell say how a program ended, never a printed summary; a random test needs new seeds after every fix; a file split off from a safety check goes onto the list with it.
- Open: E-1648 (a program can change permission state without the command naming it; own PR), E-1649 (known limits), E-1585 (a task that asks its own localhost server still asks), E-1586. `eval:coding:live` must never run on the owner's PC: a free model gets a shell.

## 2026-12-25: IMPEX for Windows is live (Claude Code, PRs 277, 278; ADR-0412)
Release 1.0.9 (main 89ecaccf) is on GitHub and the button is on theimpex.duckdns.org. Checked from outside: page on computer and phone
size, the button gives the published file, a fresh Windows installs and starts it. Not checked: a person's own PC, a model's answer there.
Next release: name a green commit of main in `deploy/live-pc.json`; do it after every approved release, or the download falls behind.
1.0.23 (main 4c88a41c) followed on 2026-12-26. The job `try` now also puts the release before it on that Windows and lets it update itself, from the public address.
