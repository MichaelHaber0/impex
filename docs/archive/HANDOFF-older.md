# Agent hand-off log: older entries

Entries moved out of `docs/engineering/HANDOFF.md`, which keeps the newest 15. Newest first; history, not current state
(some name files at the paths they had then).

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

## 2026-12-25: public iMessage line on the big release and on df7c4370, and scripts for its moves (Claude Code, branch claude/project-thread-m89wzj, PR #281; E-1306)
- Changed: `deploy/public-line/` (prepare, try, switch, way back; `README.md`), and `src/public/index.ts`: the line ends when it is asked to stop (E-1306, not on the server yet).
  On the server, on the owner's word each time: 58890260 to 8815500c at 05:17Z, then df7c4370 at 18:45Z. Both units, the broker first.
- Verified on the server: stopped 8 s and 4 s, listening after at most 32 s and 28 s, every count equal, databases `quick_check` ok, 0 restarts, 0 errors, 0 out-of-memory
  lines. After an hour on 8815500c: 3 of 3 real texts answered, line peak 140 of 180 MB, broker 107 of 130 MB. After 10 minutes on df7c4370: no fault, no text came in yet.
- Verified before, simulated: `public-line-move.test.ts` (a made-up server that fails in five ways), rehearsals there and back, eleven load scenarios under 180 MB.
- Not verified: a real voice note, picture, PDF, call or weather question on these versions.
- Open: the owner's voice note from a phone. The restart needs the owner's own answer, in the thread that does it, to a question that names it. From now on the updater
  moves the line (ADR-0409, PR 292): it keeps changing the same two drop-ins, `99-release-r202612250746-df7c4370.conf`; add no newer one beside them.

## 2026-12-25: deploys 21 and 22, the way to his PC is open, four pull requests joined (Claude Code, deploy thread, PR 308; E-2045..E-2047)
- Live: 21 = df7c4370 (long goals 2) on the server 07:37Z, b17560e6 on the PC 07:39Z; 22 = b3704c66 (safeword, PRs 242 and 290) on the server 18:18Z by its own updater, 00857dfe on the PC 18:20Z. The bridge units went in by hand 18:39Z: a job from the server was answered by his PC.
- Joined here: PRs 299, 291, 293, 207; after them 309, 310, 280 (small). Added: the fence lets Node read the package.json beside `data/` (E-2047); the bridge test waits until the way is open, because `systemctl` waits for IMPEX alone.
- Verified: the fence test with a real kernel fence as an ordinary user, red without the cure.
- Learned: a program that runs "in the fence" in a test with a stand-in fence proves nothing about the fence; after each deploy run one workspace program on the server.
- Live as deploy 23: 7c54dacd on the server 20:12Z, 2ad3ae60 on the PC 20:13Z; a workspace program, a test run in the fence and a job for the PC worked there.
- Live as deploy 24: 273d91a4 (PRs 210, 309, 310, 280, 281; PR 311) on the server 21:40Z. The PC was offline: its update, the look inside the server and a live website are owed. Joined next in PR 314: PRs 201 and 313, E-2048 (a lost request is no dead link) and E-2049 (the Linux check's time limit). A goal test with a fixed date went red by the calendar on 12-26 (its round now gets the test clock).
- Not changed, looked at: `shut` in `src/app.ts` leaves out a Linux desktop with the Business OS on and no fence. There the Business OS already refuses to run, and his own shell must not stop.

## 2026-12-25: a long goal tried away from the owner's IMPEX, and four small faults (Claude Code, branch claude/project-thread-gamt8u, after PR 282; E-2145..E-2151)
- Changed: `scripts/own-impex.ts`, `scripts/live-verify.ts` (`--own`),
  `src/goals/{worker,acceptance}.ts`, `src/brain/evidence.ts` (a clean report, amounts counted in their part, no proof asked of IMPEX's own line), `src/brain/agent.ts` (the goal hint; a file claimed before a question), `src/brain/deliverables.ts` ("my daily expenses").
- Verified: whole test run 5,191 tests, 0 fail, 12 skipped; the seven evals pass; types clean (all scripted models). Live, $0: the course goal twice through `--own`, first FAIL by 12 words in one lesson, then PASS (goals 7 and 8 in `docs/evals/live-goals-2026-12-22.md`); E-2151 was cured after them
- Not verified: `--own` on Windows with a real model. `--own` starts nothing with his keys, accounts or data; a local Ollama on that computer may be asked.
- Open: two wordings in E-2147; the test `program-guard` wants a fixed order of names (corrected with PR 290).

## 2026-12-24: the owner's safeword (Claude Code, branch claude/project-thread-lepn7v, draft PR 242; ADR-0404, E-1920..E-1939)
- Why: the owner asked for a word that always gives him full access, IMPEX's own code included, and that IMPEX cannot give out.
- Changed: new `src/override/` (`word`, `words`, `safeword`, `keeper`, `access`, `gate`, `sweep`, `says`) and `src/self/approved.ts`; its hooks in `src/governor*.ts`, `src/orchestrator.ts`, `src/brain/agent.ts`, `src/directives/store.ts`, `src/business-os/policy.ts`, `src/app.ts`, `src/bridge.ts`, `src/chat/hub.ts`, the four chat channels, `src/http/server.ts` and its page, `src/tools/registry.ts`, `src/tools/builtin/{code,pc,protected}.ts`, `src/models/router.ts`, `src/shared/logger.ts`, `src/self/{journal,claude}.ts`, `src/cli/{main,commands,sync,boot}.ts`. Without a safeword set nothing behaves differently.
- For anyone who touches this: code hears the word before anything keeps the message. A new way in for texts calls `safeword.hear` (what he types himself) or `safeword.clean` (all else) first; a new place that saves or sends text goes through `safeword.hide`. Only a refusal with a `why` can become a question. Never write his word or its fingerprint anywhere; tests use a made-up one. `src/public/` must not import `src/override/`. A new file that holds a spending limit goes into `MONEY_CODE` (`protected.ts`), and a tool that changes a limit sets `guardsMoney`: then full access never answers its question.
- An independent review found ten points (E-1930..E-1939); all are answered in the code, each with a test, and held in its second look (b2940b72). More ways of asking for a first word were added after it.
- Joined with d19b5e51 on 2026-12-25 (main 55231de3 and PRs 282, 290). While full access is open, `watchProgram` looks after `MONEY_CODE` as well as `SAFETY_CODE`. A question with `hisOwn` (money, a stored secret, anything asked while full access is open) takes a yes only from his window or phone, also in an IMPEX that knows no window. The server's word about full access to the PC now carries the PC's key (`pcFetch`); without it "close full access" from the phone would not have arrived. Verified: typecheck clean; 5,632 tests in 521 files, 17 skipped; five failed in the full run and pass now: four stand-ins of the safeword tests that did not know the new `/health` question and the new check of orders, and one timing test of the public line that passes alone; all seven evals pass. All mocked, the window in a real headless Chrome.
- Not verified: anything live, no real phone, PC or server (E-1920).
- Open: merge and deploy on the owner's word; then he sets a new word himself, the first one stands in a chat. E-1921, E-1922 (the desktop pet never gets an answer, on main). Holds before the deploy: the reviewer's word on the joined commit. Next free: E-1924, ADR 0405.

## 2026-12-25: The server reaches the owner's PC, and deploys 18 to 20 (Claude Code, deploy thread, branch claude/project-thread-t0uwg2; E-2045)
- Changed: two units in `deploy/` that lead from IMPEX's own network to the tunnel's port, `src/bridge.ts` (real cause in the record), `src/shell/fence.ts` (a server without its fence starts no program, E-2046; workspace programs, product checks and ffmpeg run in it too, E-2077), two benchmark cases whose stand-in model said "done" without doing anything.
- Verified: both ends with a real systemd on GitHub's machine, also after a restart of IMPEX; unit tests. Not verified yet: on the server (needs the owner's yes; what to prove: `docs/zero-cost-egress.md`).
- Live: 18 = 1ef2dde8, 19 = 8815500c (big release, also the public line), 20 = 390de87e (who is asking) on the server 05:42Z and the PC 05:48Z. After 20: health, tokens, fence, `check:browser` 15 of 15 good; the sign-in code alone may give no orders on the PC.
- Learned: port 7700 belongs to `impex-ingress.socket`: start it before waiting for health.
- Open: cloud_do, a real call and a real text on this version; the paid models with a real key.

## 2026-12-25: The server reaches the owner's PC, and deploys 18 to 20 (Claude Code, deploy thread, branch claude/project-thread-t0uwg2; E-2045)
- Changed: two units in `deploy/` that lead from IMPEX's own network to the tunnel's port, `src/bridge.ts` (real cause in the record), `src/shell/fence.ts` (a server without its fence starts no program, E-2046; workspace programs, product checks and ffmpeg run in it too, E-2077), two benchmark cases whose stand-in model said "done" without doing anything.
- Verified: both ends with a real systemd on GitHub's machine, also after a restart of IMPEX; unit tests. Not verified yet: on the server (needs the owner's yes; what to prove: `docs/zero-cost-egress.md`).
- Live: 18 = 1ef2dde8, 19 = 8815500c (big release, also the public line), 20 = 390de87e (who is asking) on the server 05:42Z and the PC 05:48Z. After 20: health, tokens, fence, `check:browser` 15 of 15 good; the sign-in code alone may give no orders on the PC.
- Learned: port 7700 belongs to `impex-ingress.socket`: start it before waiting for health.
- Open: cloud_do, a real call and a real text on this version; the paid models with a real key.

## 2026-12-25: long goals on free models, second part (Claude Code, branch claude/project-thread-gamt8u, follow-up to PR 200; ADR-0392, E-1796..E-1799, E-1950..E-1959, E-1995, E-1996, E-1998, E-1999, E-2005, E-2008, E-2009)
- Changed: `src/goals/` (`asked.ts`: the check also judges the pieces of the request; `words.ts`: resume, pause, cancel without a model; `acceptance.ts`, `worker.ts`), `src/shared/office-text.ts` (Word, Excel,
  PowerPoint for project files), `src/workspace/browser.ts`, `deliver.ts`, `src/brain/{agent,intent}.ts` ("in the background" starts a goal). No new setting or dependency.
- Live (cloud container, keyless free models, $0): goals 5 and 6 finished, 26 and 29 of 30 checks; goal 6 from a chat message, on code without the last joins, through two stops. All else is scripted models.
- Not verified: the owner's PC and phone, Windows with a live model, a goal that sleeps through a limit of every model; E-2008 is open.
- After the joins: "resume goal" keeps the rule about who may cause costs; a file that a goal or a scheduled task makes later is not missing in the chat (`handedOn` in `src/brain/deliverables.ts`).
- This block of E numbers is used up; ADR 0407 is free.

## 2026-12-25: Clicks by place in his browser after outside text (Claude Code, branch claude/project-thread-4w5f33)
- Changed: `src/mcp/browser-target.ts`, `src/mcp/tools.ts`, `scripts/browser-check.ts`; ADR-0087, E-1949. Right before a click by position the page is asked what lies there.
- Checked: `browser-controls-e1754`; `check:browser` 15 of 15 and 274 places on made-up pages with the real browser server and headless Chromium, none pressed something harmful.
- Then (PR 280, after its first part went to main with PR 282): the files that ask who is asking are protected (E-2078, `protected-writes`), and ADR-0408 and the ISSUES rows E-1946, E-2070 to E-2076 say what was wrong and what stays open.
- Open: a real map site and his Chrome never tried; a frame of another site is not clicked by place.

## 2026-12-25: IMPEX knows who is asking (Claude Code, security thread; brought to main by branch claude/project-thread-4ky1uc; E-2075, E-2076, E-1905)
- Changed: `src/http/who.ts` (his window, his phone, or only somebody with the sign-in code), `src/shared/window-key.ts`, `src/bridge.ts`, `src/desktop/`, `src/pet/`; entering or switching on the paid key asks for his window or phone, everybody else gets free models.
- Verified (all mocked, Linux): 4,184 tests pass, 0 fail, 11 skipped; the seven evals; the reviewer's money scripts. Not verified: Windows by hand, the real link, his phone.
- For tests: paid calls over the local address need `who: createWho({ windowKey })` and the header `x-impex-proof: window KEY`.
- Deploy: PC and server together, no setting. A browser tab on the PC may only look and stop afterwards.
- Open: E-1892 (first real call), after the reviewer's word on the deployed version.

## 2026-12-25: what was asked is done or said not to be done (Claude Code, branch claude/project-thread-5vph5f, follow-up to PR 204; E-492, E-1495, E-1877..E-1879, E-2010..E-2018)
- Changed: `src/shared/his-answer.ts` (the fact given after IMPEX's question goes on with the order, both lines), `src/brain/orders.ts` ("done" against the record), `file-claims.ts`, `deliverables.ts` (ordered or perhaps), `src/public/{claims,conversation,files,reminders}.ts` (a missing file goes back once).
- Verified: whole suite on the joined code (main 390de87e) 5,334 pass, 0 fail, 14 skipped; the seven evals (reliability 54/54). Models mocked.
- Review of PR 284: "not yet" beside a fact, and "don't send it" with no hold behind it (E-2019..E-2021), fixed. Merged 2026-12-25; E-2022..E-2027 merged after it (PRs 291, 310). E-2018, E-2024 and E-2026 (layout question, swapped shop, dictated rule) are on the same branch; mocked only.
- Live: one talk of the public line on free models: PDF and weather after a question came, the spreadsheet did not (E-2018). One talk is no rate; the 20 everyday jobs were not run again on this code.
- Not verified: PC, server, mailbox jobs. Known misses: a request with two orders of which one was done passes.

## 2026-12-25: "forget that" after long answers, part two (Claude Code, branch claude/project-thread-308tf2, PR 283, E-2140..E-2142)
- Why: the independent review of PR 205 left two findings for after the release (205-27, 205-28).
- Changed: `src/public/forget.ts` (`spokenOf` looks words up in an index and knows "near"; IMPEX's own long sentence must be about the note for half of its words, else it asks; the same in a short answer, E-2142), `src/public/conversation.ts` (a bare "Okay." after a refused deletion gets the question).
- Verified: the tests failed before; the area's 103 files; the reviewer's lists (0 of 116 wrong deletions, was 16; long chats 0.3 s, was 16 s). All mocked.
- Not verified: a live model, a real phone.
- Open: text made only of words with one beginning still takes about 2 s; 205-25's wider suggestion.

## 2026-12-24: the website builder finishes a site on free models (Claude Code, branch claude/project-thread-715u7p, PR #210; ADR-0360..0362, E-1298, E-1392, E-1399..E-1419, E-1970..E-1989, E-2050..E-2069, E-2130..E-2139, E-2165..E-2169)
- Why: on 04699b35 a free model needed 879 s for one site, had 5 of 6 descriptions refused, wrote the form by hand and found no pictures. Nearly every stop was IMPEX's own.
- Changed: `src/sitebuilder/` (new: `spec-read`, `markup`, `fix`, `facts`, `owner-words`, `asked-forms`, `picture-words`, `unfinished`, `hand-edits`), what a passed check stands for in `src/brain/{evidence,deliverables,plan,step-work,carry-on}.ts`, questions nobody can answer in `src/notify/prompts.ts` + `src/chat/{hub,questions}.ts`, bracket repair in `src/models/providers/tool-args.ts`, message boxes in `src/workspace/browser.ts`.
- Verified: every website-builder test file with real headless Chrome, the seven offline evals, CI on the PR. Independent reviewers ran attack scripts four times; every finding is a test or a row in `ISSUES.md`.
- Live (keyless free models, cloud container, $0): eight website runs: PASS 879 s before this work, then 563 s, 840 s, 216 s and 330 s (the newest, on the joined version 192fe43b); 1 FAIL, 2 not finished, 1 finished but poor. Eight app runs: one full pass, the newest (27 min). `docs/evals/live-site-2026-12-24.md`.
- Merged with the big release (8815500c): both sides kept in 28 files. `chat/hub.ts` has two open questions: `state.question` is a yes-or-no approval, `state.wants` is what a task asked. A correction of a site built from outside text keeps that mark (`outside` in `sitebuilder/tools.ts`).
- Not verified: the owner's PC, a phone (E-1410), pictures at a busy time, anyone but a test looking at a finished site.
- Open: E-1412 (half in PR 201), E-733 (a rate, not single runs), E-734, E-740. No free id left in the block. Small apps on free models: still slow (18 to 27 min) and one pass in eight; the faults seen are fixed (E-2067 to E-2069, E-2130 to E-2134), the rate afterwards is unknown.

## 2026-12-24: IMPEX for Windows, a download that updates itself (Claude Code, branch claude/project-thread-1og5wy, PR 270; ADR-0412, E-2110, E-2111)
- Why: the owner wants a download on the site, always the latest version, that updates when it is started.
- Changed: `src/desktop/app/` (installer and updater, C#), `scripts/build-pc-app.ts`, `scripts/check-pc-app.ts`, `.github/workflows/pc-app.yml`, `deploy/live-pc.json`, installed mode in `main.cjs`, `IMPEX_OWNER_NAME` (`src/shared/owner-name.ts`), the button on the public page.
- Verified: update logic 261 checks, one with a real Sigstore proof; the rest on a Windows runner in PR 270 (its checks say what passed).
- Not verified: a person's own PC, the Windows warning, a model's answer in an installed copy.
- Owner said yes 2026-12-24 23:15Z. Open: the first release BEFORE the page goes on the site, or the button leads nowhere.
- 2026-12-27: 1.0.47 = d537da62 is out (PR 355). PR 358: `try` also uses the login in the installed app (`scripts/check-pc-login.ts`, all steps passed). Its Node must lie outside the installation: `--end` stops every program inside.

## 2026-12-24: the paid Claude help after its independent review (Claude Code, branch claude/project-thread-4ky1uc, PR 253; E-1900..E-1909)
- Why: the reviewer found rare cases in which the total could be passed, and unclear rules about whose words count and how the key is kept. No key was ever entered.
- Changed: `src/models/paid/{spend,claude,key,lock}.ts` (pairs stay pairs, compare after every start, locked key), `src/brain/paid-words.ts` (his words, his no), `src/bridge.ts`, `src/goals/`, `src/maintenance/`, `src/cli/` (the no goes along).
- Verified: tests for every finding, new lines broken on purpose, the reviewer's scripts again; all mocked. Not verified: anything live, Windows' lock by hand.
- Deploy: never delete `data/claude-spend.jsonl` or `data/claude-spend.json`; `IMPEX_PC_TOKEN` on the server must be the PC's `IMPEX_API_TOKEN`, it also opens the key.
- Open: E-1905 (needs ADR-0408 on main, before any key is entered), E-1892. Free here: E-1896..E-1899, ADR 0403.

## 2026-12-24: Claude Opus 5.6 and Sonnet 5.6, never $100 in total (Claude Code, branch claude/project-thread-4ky1uc, draft PR; ADR-0401, ADR-0402, E-1890..E-1895)
- Why: the owner's one exception to $0 (2026-12-23): these two models on his organization's key, as little as possible, mainly for coding and very hard tasks, never $100 for good, never his personal Claude credits.
- Changed: new `src/models/paid/{spend,gate,lane,key,claude}.ts` (count, the one door, one call, key and switch), `src/brain/paid-help.ts` (when one helps), `src/cli/sync-claude.ts` (one count for PC and server), `src/chat/claude-key.ts`; the limits in `src/config/paid.ts`; a box on the Models page; wired in `app.ts`, `agent.ts`, `orchestrator.ts`, `boot.ts`; reports name the cost apart; `router.ts` takes a Claude key out of every text to a free model.
- Found on the way, both on main: E-1890 (P1, a Claude key typed into a chat went to a free model), E-1891 (the memory sync died on a file over 1 MB).
- Verified: `npm run check` 3,958 tests, 3,950 pass, 0 fail, 8 skipped, all seven evals pass; 469 deliberate breaks of the new code, table in the PR. All mocked: a stand-in for Claude's API in the shape of its documentation.
- Not verified: anything live. No key was used, no paid call was ever made (E-1892).
- Deploy: `deploy/impex-egress.service` lets `api.anthropic.com` through, a step as root on the server; `IMPEX_PC_TOKEN` must be set there, or the server does not know that the PC's count belongs to the total. Nothing is spent until the owner enters his key in the window.
- For anyone who touches this: a new way to spend money goes through `gate.ts` or not at all. In Node 24 `fs.writeFileSync(path, text, { flush: true })` does not flush a string, so `spend.ts` opens, writes, syncs and closes by itself.
- Open: E-1892 (one call by name after the deploy, against the Console's usage page), E-1893 (prices, before 2027-06-21), E-1894. Next free here: E-1896, ADR 0403.

## 2026-12-24: limits around the programs IMPEX starts, tables, uploads, the server's workspace (Claude Code, branch claude/project-thread-t0uwg2, PR 269; ADR-0408, E-2044, E-1754, E-2070..E-2074)
- Changed: `src/shared/own-*.ts` (new), `src/tools/builtin/{protected,github,code,pc,data}.ts`, `src/shell/fence.ts`, `src/shared/office-text.ts`, browser upload rules, `scripts/window-check.ts`. Details of E-2070 to E-2072 follow after the deploy.
- Verified: at f44978d all of GitHub's checks are green on Linux and Windows; two independent reviews approved that commit; rehearsed from the running release and back. Documents and `deploy/live.json` came on top.
- Not verified here: a real model on a bad page. Open: E-2074 and patch "who is asking" (goes with PR 253).
- Deploy record of PR 211 (e4a530c): owner's PC 22:25Z, server 22:40Z. Health, a plain question, iMessage pairing, webhook 400, `check:browser` 15 of 15 on the PC; server at 213 MB, no restart. Not tested: a real call or text.

## 2026-12-24: the server fetches approved releases itself (Claude Code, branch claude/project-thread-9ssa11, draft PR; ADR-0409, E-2090)
- Why: the owner wants merging and deploying to work with his PC off.
- Changed: new `deploy/updater/` (program, launcher, timer, configuration), `deploy/live.json` (names the commit that shall run). No application code.
- Verified: `test/unit/server-updater.test.ts`: real git, folders and HTTP health checks; pretended are systemctl, npm and GitHub's answers.
- On the server since 23:02Z (from ff82fc41), timer on, four empty runs clean, IMPEX not restarted. How to deploy: ADR-0409.
- First release (PR 272) failed safely 23:27Z: IMPEX could not be stopped (E-2092). npm inside its 400 MB worked. The fix (PR 275) went out through the target `updater`.
- 2026-12-25 07:39Z: PR 282 (df7c4370) is the first release that went live through it: away about 50 s, healthy, no restart after. Open: E-2091; the public line as a further target. The PC updates itself in another thread (`deploy/live-pc.json`).

## 2026-12-24: files that never end, what a web page could take through the browser tool, a window that restarted itself (Claude Code, branch claude/project-thread-t0uwg2, PR 211; E-1767..E-1769, E-1754, E-1940..E-1946, E-1960..E-1969, E-2040..E-2043)
- Why: on 2026-12-23 at 06:02:16Z the server's memory limit ended IMPEX at 820 MB: a file under `/proc` reports 0 bytes and may never end, and `find_files` with words read "the whole file". On the PC, with full access, a web page could have `.env` and `data/` uploaded to itself through the browser tool, and `.env` overwritten (seen with the real `@playwright/mcp` 0.0.86 and made-up files). After its update the PC's window restarted itself once because its files had been read.
- Changed: `src/shared/read-start.ts` (new: reads by what is there, up to a limit, never waits for a pipe), used in `src/tools/builtin/{pc,code,trust,github,library,project-instructions}.ts`, `src/shell/opened.ts` and seven other readers; `find_files` checks every folder it opens; it, `code_search` and `code_outline` let the rest of IMPEX run, and a pattern that never ends is turned down after a second (`src/shared/turns.ts`, new). `src/governor*.ts`, `src/mcp/browser-target.ts`: uploads (what counts as asking for one: `src/governor-uploads.ts`, new), page scripts, drops, pop-ups, keys and odd addresses after outside text, and a click goes by the name the page gives the control, read again right before (ADR-0087, ADR-0099). `src/mcp/tools.ts`: where the browser saves; `src/automations/health.ts`: what the clean-up may take. `src/desktop/electron/changes.cjs` (new). `src/self/guard.ts`: a `data` folder that is a link. What strangers send: `src/tools/builtin/data.ts` (a new Excel reader; a table that was cut says so), `src/shared/{xml,stars}.ts` (new) for feeds, a shop's page, robots.txt and names with `*`; answers from elsewhere end at 2 MB (`readCapped`). New: `npm run check:browser` (a bad page and ordinary jobs against the real browser server and IMPEX's own Chrome; job `browser` in `windows.yml`) and `scripts/rehearse-owner.ts` (the owner's IMPEX moved from one release to another and back, made-up data, real processes).
- Verified: `npm run check` is green on GitHub's Linux and Windows at the commit that is merged, all seven evals with it. `npm run check:browser`: 15 of 15 here and on GitHub's Windows; main (1c32542) 5 of 15. `npm run check:window`: 12 of 12 on both. Rehearsed there and back from 04699b3 (server) and 1c32542 (PC): every check passed. Each fix has a test that failed before. Old and new readers give the same on 82 workbooks (but for formulas never computed, now empty instead of 0) and on 18 public feeds.
- Not verified: Windows by hand; a real model on a bad page; that the search was the last step on the server that night (it is not on record).
- Open: limits of the browser's rules (ADR-0087; more comes with PR 203); E-1944, E-2042; the memory of `impex.service` after its deploy.

## 2026-12-23: texts Photon never confirms as delivered (Claude Code, branch claude/project-thread-2zo8ew, PR 208, merged 1c32542; ADR-0383, E-1305, E-1630..E-1637)

## 2026-12-24: step 2 joined: PRs 207, 202, 204, 205, 203 and 200 in one branch (Claude Code, branch claude/project-thread-gamt8u, PR 200; E-1997, E-2000)
- Changed: merges, and what no branch had alone. A run has `request` (his own words: what is allowed) and `brief` (what it has to do), so a goal started after outside text is held to the
  goal, not to all he asked for beside it (ADR-0377 point 9). `src/public/claims.ts`: a quoted line is no claim, but still says which text is meant. One person's share of the public free
  allowance: the 70 % for ordinary questions and the last quarter for people who had little hold together (`public-model-gate.test.ts`).
- Fixed on the way, both also on main: the private browser judges a press by every name of the control and of the button Enter presses, asks the page again right before it, and the question names
  the button (E-1997); it does not load the answer to a sent form again (E-2000).
- Fixed after the review of the join: two leaks of private words, a false "done" and a lost origin mark where branches meet (E-2001 to E-2004).
- Last join: PR 269 (1a4a2cd7), PR 205 at 42d1cf79, the public number's E-1750 and E-1753. `data/private-files.json` is in the list of files a program IMPEX starts cannot change (`own-state.ts`):
  the test of PR 269 found it missing. The nightly self-test of `boot.ts` stays gone (E-1491), so PR 269's watch around it is not needed. Linux check: 25 minutes (it was cut off at 15 with no failure).
- Then main 1ef2dde8 (PR 253, paid Claude). Where they meet: a job that holds outside text names no paid model by its text, only by what he wrote himself (E-2006); a job for the PC carries
  both the marks of whose words it is and his wish; the conversation saved after a key in a chat goes through the same form as every other. Two checks on Windows judged the computer:
  E-1748's test counts work, not the clock (as slow before the join as after it), and the window check tells two starts apart by more than the process number.
- Then main 89ecaccf (PR 270) and PR 277. Both sides had read `IMPEX_OWNER_NAME`: `config.ownerName` is now set only in somebody else's copy, and `owner.ts` puts the name into every
  text IMPEX writes, notes too, so the line in the prompt about notes that say "Michael" is gone (it forbade the name of a brother called so). A name set twice stays one name.
- Next free here: E-2007, ADR 0407.

## 2026-12-24: the public number, judged by the conversations a new person has with it (Claude Code, branch claude/project-thread-308tf2, PR 205; ADR-0366..0368, E-1440..E-1459, E-1610..E-1629, E-1780..E-1789, E-1880..E-1889, E-2030..E-2039)
- Why: it had been tested with scripted models. Twenty invented people texted it on live free models; with the review 70 findings, each fix with a test that failed before.
- Changed, a turn: `src/public/closing.ts` (it ends with an answer), `limits.ts` (kept at a model limit, answered by itself), `promises.ts` + `claims.ts` (a promised reminder must wait in the queue), `clock.ts` + `shared/phone-zone.ts` (the person's own day).
- Changed, memory: `kept-files.ts` (documents stay with the chat), `own-words.ts`, `forget.ts` + `told.ts` (only an order to IMPEX deletes, one thing stays one thing), sealed inbox and notes of what was sent (`imessage-inbox.ts`, `photon/outbox.ts`).
- Changed, work and web: jobs end with their file (`work.ts`), PDFs (`tools/builtin/pdf.ts`), weather (`weather.ts`), long pages and links of a page (`web.ts`, `shared/acting-links.ts`), Mwmbl behind the big engines (`web-search.ts`, both lines), dates in `calculate`.
- **Independent review** (another Claude thread): 24 faults, among them a text to somebody else sent up to six times (E-1780), "forget my history exam" deleting the chat (E-1885), a new check that corrected right answers (E-2034) and one that deleted a note after "help me forget my ex" (E-2030); all fixed.
- After the review (security review thread, E-1751, E-1752): "forget that" stood still for 52 s on very long messages, and after a long answer took notes that only shared words with it.
- Lesson: a rule that acts by itself needs two witnesses, the person's words and the model's own answer. Words alone were wrong in every round.
- Moved: `wrongWeekday` and `calendarSays` to `src/shared/weekdays.ts`; `verifier.ts` still exports them.
- Verified: the area's 95 test files, 1,229 pass; the whole check runs at GitHub for this commit. Live: 570 of 578 checks in seven runs (a sample, no rate). Rehearsal from main 58890260 to this, and back. `npm run load:imessage` at 180 MB: nobody's text lost; without the memory settings of PR 203 the line was once ended in the burst of 100 (12 people asked to write again), with them 100 of 100 answered.
- Not verified: a real iPhone, real Photon, the server's Groq and Gemini, a model that sees pictures.
- Deploy: the broker before the line (new optional field `patient`), hosts `api.met.no` and `mwmbl.org`, `deploy/impex-public-memory.conf` (PR 203) for 25 voice notes or 100 texts at once. No new setting. The way back is in ADR-0366.
- Open: E-1203 (a burst of CPU while idle, seen once), the possible next steps in ADR-0366, and the reviewer's last suggestion (`suggestions/205-25-…diff` in the project folder: a claim counts only when nothing else stands in the answer). The block is used up.

## 2026-12-23: long goals finish on free models (Claude Code, branch claude/project-thread-gamt8u, PR 200; ADR-0363..0365, 0390..0392; E-1420..E-1439, E-1560..E-1579, E-1700..E-1709, E-1755..E-1764, E-1790..E-1799, E-1950..E-1959, E-1995..E-1996)
- Changed: `src/goals/` (record, final check in a copy with a second look, waits, hand-over), `src/models/router.ts`, `providers/fit.ts`, `src/brain/{agent,quotes,project-in-use}.ts`,
  `src/workspace/` (sandbox doors, kills, paths, browser), `src/approval/unattended.ts`, `scripts/live-goal.ts`. No new dependency or setting; `Goal.offMs` is optional.
- Live (cloud container, keyless free models, $0): three goals finished, two of them after hours, across SIGKILL, clean restarts, power cuts and model limits: `docs/evals/live-goals-2026-12-22.md`,
  which also says what was only scripted. Every row in `ISSUES.md` names its test, which failed before the fix.
- Not verified: the owner's PC, Windows with a live model, his keys; a goal that sleeps through a limit of every model; a rate.
- Open: after the deploy `npm run live:verify -- --only live-goal --limit-min 120` on the PC. E-1796 to E-1799, E-1950 to E-1959, E-1995 and E-1996 are in the follow-up to PR 200. Next free here: E-1997, ADR 0407.

## 2026-12-23: security review of the live changes nobody had checked: PRs 188, 192, 195, 196 (Claude Code, branch claude/project-thread-4w5f33, PR #203; ADR-0375..0377, E-1500..E-1519, E-1690..E-1699, E-1745..E-1749)
- Changed, public line: strangers' files open with small limits (`public/media.ts`, `shared/office-text.ts`), fair parts of the free day for chat and listening (`model-gate.ts`, `model-broker.ts`), iPhone jobs run once and only when asked, calls (`src/call/`), what counts as the person's own words.
- Changed, owner's IMPEX: a text a model wrote after outside text, or that quotes it, no longer counts as Michael's words when it comes back (watch, job, goal, workflow, helper, other machine, reaction): `execution/handover.ts`, `orchestrator.ts` (`outside`, `request`, `opens`), `scheduler/`, `goals/`. Files written after outside text keep their mark in projects, sites and searches. A repair of a watched product is marked too; its permission covers only edits in its folder.
- Changed, both: what the user tells IMPEX not to do is never read as asking for it (`src/shared/forbids.ts`, used by the guard, the playbook hold and the public line). No reader of an answer may take long for a strange one (`strange-texts.test.ts`: add a row for every new pattern that reads a model's or a person's text).
- Verified: 34 faults, each with a test that failed before; full check and its numbers in the PR. Load scenarios against the real line process under 180 MB with simulated models. All mocked: no live model, phone, mailbox or PC-server link.
- Needs at the deploy: server and PC together (a PC that is not updated refuses background jobs); the public line and its broker together, with `deploy/impex-public-memory.conf` as drop-in; then one real voice note, one watched page.
- Not verified: the server's own ffmpeg under the new limits; Groq's day limits are from its table.
- Open: E-1694 (iPhone HEIC pictures). Next free in the block: E-1750 (to E-1754); no ADR number left.

## 2026-12-23: everyday jobs on free models, measured, fixed, measured again (Claude Code, branch claude/project-thread-5vph5f, PR 204; ADR-0369..0371, E-1460..E-1479, E-1590..E-1609, E-1730..E-1739, E-1770..E-1779, E-1870..E-1876)
- Measured: `npm run eval:everyday:live` in a cloud container without any key, three times the same 20 jobs, of which 18 can be tested there: 14 passed on main 5889026, 11 on 31fa29b9, 13 on d5567291. Then 14 questions written before they were run: 11 on 43d7fdd2 (12 really done); six more, four of them about a part of a long page: 6 on 2013b458; four with every search engine refusing: 4 on 164afae5. Reports: `docs/evals/everyday-*2026-12-2*.md`. **No better rate is shown**: the free models' speed that hour moves a run by about three jobs. What is shown is why jobs failed, and that those causes are gone.
- Changed, search and pages: `web-search.ts`, `world.ts`, `public/web.ts`, `html.ts`, `fetch-url.ts` (`find`), `shared/passages.ts`, `research/`. Plans and "done": `plan.ts`, `completion.ts`, `evidence.ts`, `code-modes.ts`, `verifier.ts`, `agent.ts`. Models: `router.ts`, `openai-compat.ts` (answers in pieces, Kilo only), `free-providers.ts`, `scout.ts`, `probe.ts`, `tool-args.ts`. Private data: `private-routes.ts`, `registry.ts`, `contacts.ts`, `email/tools.ts`. Files and tables: `data.ts`, `docs.ts`, `artifacts.ts`, `chat/hub.ts`, `playbooks/gate.ts`, `deliverables.ts`. Dates, weather, sums: `datetime.ts`, `weather.ts`, `shared/units.ts`, `calculate.ts`. **The clock (E-1737)**: `config/env-file.ts` puts every IMPEX program on the owner's time.
- **Independent review** (another Claude thread, at 2013b458, 3bbd3125 and eca45cd2): a choppy page froze IMPEX (E-1773), unfinished work called done (E-1774, E-1778, E-1871, E-1875), finished work called unfinished (E-1779, E-1870, E-1876), three small ones; each fixed with a test that failed before.
  Its random jobs with known truth, plan rules only: 1,500 of writing, unfinished ones called done 41 of 745 on main, 4 now; finished ones called unfinished 182 of 755, 4 now. 3,000 with mails, reminders, pictures and look-ups: 427 of 1,478, 94 now; 189 of 1,522, 0 now. The 118 plan calls of the live runs: the same ones accepted, and three more whose only fault was a missing note.
- Holds PR 202 at 3b6fcbbf, so PRs 206, 207 and 208 too. Joined by hand: `web-search.ts` (Exa between DuckDuckGo and Parallel, never in a private task), `deliverables.ts` (both ways to read a file request), `plan.ts` (what goes to somebody is judged by the record, E-983, so it needs no note). Both prompts together passed the size limit only by day: the clock line lost six characters, and `prompt-size.test.ts` now measures the longest date.
- Eval: `npm run eval:everyday:more:live`, 18 further jobs. Two checks of `everyday-live.ts` are stricter (currency, weather figure), none is looser.
- Verified: `npm run check` of the joined branch, figures in the PR. Search, pages, weather and models live from a container; mail and private models only mocked.
- Limits: `draft-reply` and `inbox-triage` cannot be tested there (mailbox work needs a private model, and no key is set), `pdf-summary` needs `--host`.
- Not verified: the PC and the server, the Wikipedia step of the search (it refused this address), Parallel's limits (once it answered 429 for 47 minutes).
- Deploy: `deploy/impex-egress.service` names five more hosts; with `IMPEX_EGRESS_PUBLIC=1` they were reachable already. No new setting, no migration. On the server the 8:00 health check, the 3:30 nightly tests and "until tomorrow" go by New York time from then on, no longer by UTC.
- Open: E-1472 (public line); a look-up step backed by a search about something else, a picture by another picture. PR 201's `wasALook` covers more than the one here (E-1735): take theirs when it comes.

## 2026-12-23: wrong song lyrics, common sense for typos and mixed-up names, and the sweep for bugs like it (Claude Code, branch claude/project-thread-wnx9wf, PR 202; E-1520..E-1539, E-1910..E-1919, ADR-0378, ADR-0379)
- Why: the owner's chat of 12-22: a line of a song got a wrong song and made-up lines; small free models answered the short messages and nothing looked the words up.
- Changed: `find_song` on both lines (`tools/builtin/song.ts`, `shared/song-words.ts`, `shared/song-quotes.ts`): the runtime looks a song up before any model, and holds the lines a model quotes
  against the song. Common sense (`shared/common-sense.ts`, `typos.ts`, `names`): the likely meaning is answered and said; who gets a message, money or a deletion is never guessed. Yes or no questions
  in plain words (`shared/approval.ts`), short messages to strong models, texts that come in meanwhile stay in the talk, time zones by town (`shared/zones.ts`), near names of files, apps, notes and connections.
  What IMPEX says it did (`src/brain/{word-work,kept-elsewhere,past-claims,own-words}.ts`, E-1531): one decision, "is the thing in this talk or kept elsewhere", used wherever a claim is judged.
- Reviewed by another Claude thread: eleven findings (202-1 to 202-11), all confirmed and fixed with a test that was red before (named in the rows). A line somebody only typed stays here, a song is
  looked up by its name (`shared/song-named.ts`); a plain question gets its answer, and "yes, it was sent" about his own things needs a lookup (`shared/asks.ts`). Its random test tells 1 of 1,528 undone changes as done now (541 on main 04699b35) and refuses 0 of 1,472 real edits (736).
- Holds PR 207 at 77cef791, so PR 206 and 208 too. Where both touched one line, both behaviours stay; `answersQuestion` (PR 207) decides which question an inline reply answers.
- Verified: mocked: every row has a test that was red before; the full run is in the PR. Live from a container with keyless free models and the real music services, both lines: `docs/evals/song-lookup-2026-12-22.md`.
- Not verified: the server, the PC, a phone; whether the server reaches the three music services (public hosts are allowed there, no new line in `impex-egress.service`).
- After PR 202, own pull request: E-1910 (`not` phrases in `playbooks/library.ts`, asked through `means`) and E-1919 (`asksWhatHeMeant` in `brain/hesitation.ts`).
- Open: One song and one mistyped reminder on each line from a phone after the deploy. Tests whose old wording changed on purpose are listed in the PR. No setting, no data change; `src/public/` changes, so the public line needs its own release.

## 2026-12-23 and 24: the rest of the open issue list (Claude Code, branch claude/project-thread-wplegv, draft PR #207; ADR-0372..0374, E-1480..E-1499)
- Why: the owner wanted everything done. Each open row nobody held was reproduced on main 58890260 or later before it was touched; 37 rows are closed with their evidence, 31 of them fixed long ago or a decision already made.
- Changed, by row: quoted words (E-930, E-1480), private data on other ways out, in voices and in what a private task leaves behind (E-93, E-1481, E-1482, E-1222, E-1498), vault (E-444), owner's name (E-301), web search from a server (E-95, E-1483, E-1484), recipients, phone numbers and pasted pictures (E-907, E-1205, E-1487, E-1488, E-1496, E-1497), the search in old talks (E-1499), learned style (E-211), scheduler lanes (E-1489, E-412), model record (E-775, E-1486), files by mail (E-307), restart at once (E-1492), "Done." (E-1493), requests for a file in other words and a formula taken for one (E-492, E-1494), and the small rows of `ISSUES.md` marked "fixed on the branch".
- Reviewed three times by another Claude thread (`/mnt/project-files/qa/pr207-review/REVIEW.md`, scripts in `repro/`): 28 findings and some remarks, all confirmed. Fixed, each with a test that failed before, but for what the rows E-492 and E-1495 call open. The review approved `77cef791`; findings 22 to 28 and what lay beside them came after it (what a private task leaves behind, which files a command shows: ADR-0373, "Added 2026-12-24").
- The unknown ffmpeg on the server (2026-12-16 entry below) was IMPEX's own nightly test run at 03:30, whose picture test needed 1.9 GB (E-1491; the server's log fits every night but one). The run is gone and the test needs 149 MB.
- Old PRs 9, 29, 32, 40, 42, 83, 135 compared with main: none is needed any more, what was missing from 83 and 135 is here (E-16).
- Verified: mocked, except `docs/evals/web-search-2026-12-22.md` (live from a container), headless Chrome for E-125 and E-872, and `live-verify.ps1` on GitHub's Windows runner. The full run is in the PR. Not verified: PC, server, phone, any keyed provider.
- For the deploy: a vault opened with its passphrase on this version cannot be opened by an older one, so keep a copy of the file and update PC and server together. A Business OS that is switched on now really searches the web and opens shops' sites (E-1483); in dry run it still sends nothing.
- For a branch that joins this one: `/mnt/project-files/qa/pr207-joins/README.md`. A new store that a model fills and another chat reads needs `keptPrivate` and `showsKept` (E-1498) and `keepsText` (E-907); IMPEX's own words shown again need `OWN_LINE` (E-1496). A new field in a project folder's `meta.json` makes older versions refuse it: put it beside (`src/workspace/store.ts`).
- Open for the owner or the PC: the rows whose status says so. This block is used up.

## 2026-12-23: texts Photon never confirms as delivered (Claude Code, branch claude/project-thread-2zo8ew, draft PR; ADR-0383, E-1305, E-1630..E-1637)
- Why: the owner kept being told that replies "never reached the phone". The server's ledger (read only: states, times, codes): 21 of 139 parts since 2026-12-10 never confirmed, none failed, no pattern. By Photon's documentation that does not say whether they arrived.
- Changed: `src/photon/{outbox,delivery,channel,line-view,capabilities}.ts`, `src/public/imessage-os.ts` (look-ups until Photon's last word, its reason kept, capital failure codes, honest notices, nothing sent again), `src/notify/{courier,tools}.ts` (kind `delivery`), `src/sessionlog/analyze.ts`.
- Same as before: what `delivery.sendText` returns and when its `queued` callback runs.
- Verified: `npm run check`: typecheck clean, 3,623 tests, 3,617 pass, 0 fail, 6 skipped, all seven evals pass; two small changes after it (which channel a notice about a failed text takes, 60 look-ups a round) with the tests of both lines, notifications and documents run again. All mocked: a stand-in for Photon in the shape of its documentation; each cause has a test that failed before.
- Not verified: anything live. The 21 old texts were not looked up at Photon, and nobody has checked them on the phone.
- Open: E-1305 (after the deploy ask IMPEX "is iMessage working": `imessage_status` names Photon's reasons), E-1637 (public line: an answer given up in a long outage). Next free: E-1638, ADR 0391 (0384 to 0390 are reserved).

## 2026-12-23: IMPEX on the PC starts and stays up by itself (Claude Code, branch claude/project-thread-t0uwg2, PR 206, merged 1c32542; ADR-0381, E-1550..E-1559, E-1710..E-1729, E-1740..E-1744, E-1765, E-1766)
- Why: on 2026-12-22 the owner's PC was without IMPEX twice, without a word. One cause is proven: Windows gave the killed IMPEX's process number to another program, so every start answered "already running"; two such refusals then made self-heal put the old code back over the update.
- Changed: `src/shared/running.ts` (a number counts only with its start time), `src/self/guard.ts` + `src/cli/{app,boot,relaunch}.ts` (what counts against the code; the port is asked for first; exit code 69 = turned away for an outside reason), `src/self/last-words.ts` (a log line for every end), `src/desktop/electron/{keeper,address,main}.cjs` (starts IMPEX again, ends a hanging one, follows `.env`, says why), `src/setup/{autostart,chores}.ts` + `doctor --fix`.
- Reviewed by another Claude thread (`/mnt/project-files/qa/pr206-review/REVIEW.md`): twelve findings and six remarks, all confirmed. Fixed, each with a test that failed before; fixing them turned up E-1716, E-1717, E-1723, E-1727, E-1728, E-1741, E-1742 and E-1740 (P1, on main: a crafted link opened a foreign page in IMPEX's window with the microphone allowed). Not changed on purpose: the guard and helper files stay off `SAFETY_CODE` (a list of what holds IMPEX to the owner's rules). Its second look found E-1743, E-1744 and E-1766; E-1744 also came up here, with E-1765 (on main), by comparing what the real Electron and IMPEX read in random `.env` files.
- Verified: `npm run check` 3,675 tests: 3,668 pass, 0 fail, 7 skipped, all seven evals pass. `npm run check:window` (the real window and its tray with a real IMPEX) passes in a Linux container and on a Windows runner; table in the ADR.
- For anyone who touches this: `src/desktop/electron/` runs on Electron's Node 20.18, the unit tests on 24, so only `check:window` or `ELECTRON_RUN_AS_NODE=1 <electron> file.cjs` shows a fault of the older one (E-1744). A PowerShell child uses .NET calls only, no cmdlet (E-53). A page is not loaded again for what stands after "#". A check that searches for a bare number takes the clock for a leak (E-1556).
- Not verified: the owner's PC. What ended IMPEX at 18:50Z is likely the remote session's shell, not proven.
- Open: after the deploy, kill IMPEX once on the PC, see it come back, read `%APPDATA%\IMPEX\impex-output.log`. To stop IMPEX there, quit its window first. Limits are in the ADR. ADR 0382 is free.

## 2026-12-22: deploys #10 to #15, on the owner's word each time (Claude Code, deploy thread, branch claude/project-thread-t0uwg2)
- Server, owner's agent only; way back `rollback.sh` in the named backup folder: #10 (12-21 21:17Z) c066d57 `pre-main-c066d57-20261221T211711Z`; #11 (04:45Z) c52ee8c `pre-main-c52ee8c-20261222T044430Z`, which also puts back `.env` and the Caddyfile; #12 (05:50Z) ae90e1d `pre-main-ae90e1d-20261222T054922Z`; #13 (06:35Z) 42dfe75 `pre-main-42dfe751-20261222T063520Z`; #14 (13:01Z) 5889026 `pre-main-58890260-20261222T130112Z`; #15 (23:09Z) 04699b3 `pre-main-04699b35-20261222T230928Z`.
- PC: the same commits; way back `git reset --hard <the commit before>` and a start from the shortcut. Now 04699b3 since 23:23Z, before it 5889026.
- Verified live after #15: server restarts 0, health 200 inside and outside, a plain question in 4.3 s, unsigned iMessage webhooks refused with 400 on both hosts, `IMPEX_SALES` off, 352 MB free; PC typecheck clean, health 200, a plain question in 1.4 s, website test PASS (793 s).
- Went wrong: the PC's disk was full (two Windows boot-trace files, 147 GB, deleted on the owner's card), IMPEX gone at 18:50Z, window without IMPEX at 23:19Z (the entry above).
- Not verified: a real call, a signed iMessage end to end on the owner's line (its "Read" mark too), a long private question on the server, the phone's own notifications.
- The public iMessage line and its broker stay on 5889026, the public website units on 0cbd3cd. What runs where: `STATUS.md`.

## 2026-12-22: why the PC's website test still failed with PR 192 (Claude Code, branch claude/project-thread-bbk8rp, draft PR; E-1299, E-1390..E-1392)
- Why: main 58890260 on the PC: research PASS, website FAIL (18 checks, 52 minutes, the form never tested, the reply said "verified"). Pictures and credits worked.
- Changed: `sitebuilder/flows.ts` (a missed name lists the real ones; tag selectors), `check-static.ts` (a ready flow for an untested form), `check.ts` + `tools.ts` (page measurements kept for unchanged files, memory only, one hour, only when clean), `brain/evidence.ts` ("verified" about a site whose last check failed is taken out), `scripts/live-verify.ts` (a timeout says so).
- Verified: `sitebuilder-form-retry.test.ts` fails on the code before and passes now (real headless Chrome); results of the full run and a live container run in the PR.
- Not verified: the PC. The ready flow for a mailto form expects the page's heading, so it proves the form can be filled and sent without an error, not that mail arrives.
- Open: E-1392 (a plan step marked done on a failed check), E-1298 (pictures unattended). E-1399 (alert boxes, left-out flows). This block is used up; next free: E-1400, ADR 0336.
- Independent review of 8287425 (another Claude thread; `qa/pr198-review/REVIEW.md` in the project files): five findings, all reproduced and
  fixed: E-1394 (dead forms passed), E-1395 (false "verified"), E-1396 (too slow to measure passed), honest sentences deleted, and the browser's
  60 s start allowance that `Page.navigate` cut to 30 s. One probe of it edited `assets/main.js`, which a website does not load; with the file
  that is loaded the fault is the same. The live run below was before these fixes.
- Second review (of b10e565, `REVIEW-2.md`): matching words was the wrong base. Now the record decides: a form is sent when the browser says so
  or when a step's words are new; the last site test leads every reply. Live run of b10e565 in the container: website **FAIL** after 1,445 s
  (free models out of quota), after two misleading messages of IMPEX (E-1397, E-1398, both fixed since).
- Third review (of a0c0823, `REVIEW-3.md`): the same loss by the button's click, fixed. Known limits: a script that removes the form's address first,
  or makes an unrelated request in the same handler, can still pass; the ready flow types into hidden spam-trap fields; a form that posts by
  `fetch` to an outside service sees its request blocked in the test.
  On the safe side: a script that opens the mail program with `window.open`, and a form sent only after a second confirming click, are refused.
- Live run of a0c0823 in the container: **FAIL** after 1,499 s, free models at their limit. Before that the site passed its full check on the
  second try. 900 s went to a question to the owner that nobody could answer (`ask_michael` in an unattended run); not looked into yet.
- Live in the container with the first version (keyless free models, `auto`, 4dfe009a): website **PASS** in 976 s, 4 site checks. One pass, not a
  rate; the quick recheck (E-1390) did not come up in it. Not run on the PC yet.
- E-1393: the Windows check failed once because a just-started Chrome held its first request for 20 s. The page's time now counts from the
  request leaving the browser; `checkSite` opens `/robots.txt` once, unmeasured, first. A page that is really stuck still fails, by name.

## 2026-12-22: open P1s cleared, and what the live free-model runs broke (Claude Code, branch claude/project-thread-bbk8rp, draft PR; ADR-0335, E-1280..E-1297)
- Why: December 24 release gate "no open P1 without a fix or a named blocker". Every open P1 row was checked on main d00a93c; about 120 rows whose fix was merged said "fixing" and now say "fixed". Left: E-10, E-335, E-341 (owner), E-320, E-420 (need the PC's free keys).
- Changed: `src/shared/html.ts` (linear reader, main text first, links), `research/` (links, what to do next, one row per claim), `models/{limits,router}.ts` and `openai-compat.ts` (repeated "wait 1 second", refused effort, gateway stock words), `sitebuilder/` (fields shown, one workspace, extra brace), `governor.ts` + `trust.ts` (new documents on auto, marked), `agent.ts` + `verifier.ts` (one unopened address no longer costs the whole answer), `plan.ts`, `evidence.ts` (a resent plan keeps its steps; a site check is the test of a site's script).
- Verified: `npm run check` in parts on the merged branch: tsc clean, 3,282 tests, 3,278 pass, 0 fail, 4 skipped (62 of them with real headless Chrome, the rest mocked); all seven evals pass.
- Live (cloud container, keyless models): website PASS (1,347 s) and research PASS (349 s) after two and three failed runs; one pass each, not a rate; `docs/evals/live-verify-2026-12-22.md`.
- PC run of 2026-12-22 on main c52ee8c, without this branch: website FAIL, research FAIL then PASS. Causes and fixes: E-1295..E-1297 (pictures, credits, spec forms); the research answer was E-1291, already fixed here.
- Not verified: this branch on the PC, any keyed provider, the server. Merged 6912762 and deployed with 58890260 the same day.
- Live once more with every fix in (container, 2026-12-22): website PASS (1,335 s, 5 checks), without pictures because `auto` asked for them (E-1298, open).

## 2026-12-22: public iMessage line moved to main 7f00cdb2, then 42dfe751 (Claude Code, branch claude/project-thread-mxi1qx, docs PR after #195)
- Changed on the server: the line and its broker run 7f00cdb2 from new `/opt` folders (drop-ins `96-release-main-7f00cdb2.conf`); `/call` rule in the public Caddy site; `poppler-utils` installed. Owner agent and the public web units untouched.
- Verified (live): source hash equal to the tested tree; same counts of accounts, conversations and messages; pause 3.4 s; 0 restarts, no error lines after five minutes; from outside `/` and `/call` 200, unsigned webhook 400, false call key 401, foreign page 403. Memory 99 to 109 MB of 180 (line), 18 to 42 MB of 130 (broker).
- Went wrong: the copy of the line's data before the switch was empty (a `*` was expanded without root in a 700 folder) and was noticed after the start; a copy from just after the start exists. Next time `sudo sh -c 'cp ...'`, then compare sizes before the start.
- Not verified: a real phone (call, iPhone shortcuts, reminder, voice note), live free models on longer jobs. The server cannot make a voice itself, so the phone speaks on calls and IMPEX sends no voice notes there.
- Way back: `rollback.sh` in the backup folder `pre-public-line-7f00cdb2-20261222T060150Z` returns to 9e796e9d and never restores data.
- Second move the same night, to 42dfe751 (PR 196): data copied first and compared, pause 3.9 s, counts equal, 0 restarts, no error lines. Way back to 7f00cdb2: `pre-public-line-42dfe751-20261222T063906Z`. No text arrived yet.
- Provider limits: the line (`IMPEX_PUBLIC_PROVIDERS`, read at start) and the broker (read at each request) have a file each; keep them equal. Both now give each Groq model 45 requests and 90,000 tokens a day (half: the owner's agent uses the same key) and Groq 200 / 300,000; `gpt-oss-20b` is on again.

## 2026-12-22: free model limits on both lines, and ChatGPT through the owner's sign-in (Claude Code, branch claude/project-thread-c7rct8, draft PR; ADR-0355, ADR-0356, E-1360..E-1370)
- Changed: `src/models/{router,limits,free-providers,types}.ts`, `providers/{fit,groq,openai-compat}.ts`, `brain/agent.ts` (tool groups, background flag), `public/conversation.ts` (a refusing model is left), `billing/{model-broker,policy-builder}.ts`, new `tools/builtin/second-opinion.ts`, `executive/agents.ts` (text only), `bridge.ts` + `http/server.ts` (private mark), `scripts/live-verify-lib.ts`.
- Verified: new tests fail on the code before; results in the PR. Read-only look at the server's logs for the causes.
- Live on the PC with the branch code: a private request with six tool groups answered by two Groq models; `second_opinion` answered and could not see files.
- Not verified: the reply cap (E-1361) and the background share live; `second_opinion` picked by a model in a real chat; the public line on the server.
- Deploy: the owner's line and the PC need this commit (no new setting, host or key). The public line needs line + broker, and the Groq pools in `/etc/impex-broker/model-providers.json` set to 90 requests and 180,000 tokens for each model (E-1368).
- Next free: E-1371, ADR 0357.

## 2026-12-22: the owner's features on the public iMessage line (Claude Code, branch claude/project-thread-mxi1qx, draft PR containing PR 194; ADR-0345, E-1320..E-1323)
- Why: owner: everything goes to the public IMPEX too, not only to his own number.
- Changed: new `src/public/{line-abilities,calls,iphone,work,clock,claims,account-state}.ts`; `conversation.ts`, `imessage*.ts`, `media.ts`, `tool-offer.ts`; `src/call/{routes,desk}.ts` serve one desk or many; `src/shared/{local-time,office-text}.ts` moved out of owner folders.
- Verified (mocked): `test/unit/public-line-abilities.test.ts` (two or more people at once), `npm run check` in the PR.
- Not verified: a phone, a stranger setting up the iPhone shortcuts, live free models on longer jobs, `pdftotext` on the server.
- Checked besides: full unit suite 3,500 pass, 0 fail, 6 skipped; seven evals pass; the switch rehearsed there and back twice (once with `--memory 100`); 100 people at once under 180 MB lose nothing (134 MB, before 135); a call in headless Chromium.
- Deploy: `deploy/impex-public-call.caddy` in the public site, then the line's service and its broker. Next free: E-1324, ADR 0346.

## 2026-12-22: the silent first call (Claude Code, branch claude/project-thread-wdb1oq, PR after #188; E-1223, E-1224)
- Changed: `src/call/web/`, `src/call/routes.ts`, `src/call/server-voice.ts` (new), `src/voice/voice.ts` (`spare`, broken local voice), one line in `app.ts`.
- Verified: result of the checks in the PR (mocked); Chromium with real speech: server voice, phone voice, a server voice that takes 8 s, a dead microphone.
- Not verified: a real iPhone. The server log now shows `call_played`, `call_mic` and `call_no_sound` for the next call.
- Open: Groq's voice needs its terms accepted once in the Groq console by the owner; then voice notes and short calls sound natural. Next free: E-1225.

## 2026-12-22: public line, large voice notes and a rehearsed switch (Claude Code, PR #191 merged, public line switched; ADR-0340, E-1170, E-1300..E-1303)
- Changed: `src/billing/model-broker-client.ts` (recordings sent in pieces, busy is waited for), `model-broker.ts` + `broker.ts` (`readSpeech`, `hear`: decoded as they arrive, two at most), `src/public/media.ts` (iPhone notes become AAC, one at a time), `scripts/load-imessage.ts` (real connection to a speech stand-in, new scenario `voicenotes`), new `scripts/rehearse-public-line.ts`, `src/public/platform-api.ts` (a due reminder no longer waits for memory, E-1303).
- Verified (simulated): the new tests fail on the code before; load runs before and after under 180 MB, the broker under 130 MB (ADR-0340); the rehearsal from the server's 2026-12-16 code to this one and back; test results in the PR.
- Switched 2026-12-22 04:55-04:58Z on the owner's word: `impex-pilot-broker.service`, then `impex-imessage-pilot.service`, run main 9e796e9 from their own new `/opt/impex-imessage-{broker,line}-main-9e796e9d` (new drop-ins `95-release-main-9e796e9d.conf`; no off-git files). About 12 s of pause, all counts the same before and after, one hour later 0 restarts, six texts in and six answered, the only log errors refused read receipts (E-1304), peaks 111 of 180 MB and 97 of 130 MB. The way back (`rollback.sh`, never restores data) is in the server's backup folder.
- After the switch (PR #193): the "Read" mark is fixed in code and installed: the owner's line runs 58890260 since 2026-12-22 13:01Z, the public line and its broker since 13:34Z (from 42dfe751, pause 3.5 s, counts equal, three hours later 0 restarts and no error lines; way back: `pre-public-line-58890260-20261222T130735Z`). Proven live on the public line 2026-12-23 04:13-04:22Z: the owner sees "Read" on the phone, 8 of 8 marks got 202, no 422; a real reminder was queued 1.5 s after it was due and reached the phone. The owner's line has had no incoming text since, so its mark is unproven (it moved on to 04699b35 on 2026-12-22 23:09Z). Photon replaced the mark for one message with one for the conversation on 2026-12-12 (`src/photon/signals.ts`, `capabilities.ts`, E-1304; both iMessage lines). A 202 from Photon only means accepted, so look at a phone.
- Not verified: Groq with a real AAC voice note, a voice note from a real phone, a full day under load.
- Open: the public web service (`impex-public.service`) and its own broker still run 0cbd3cd, with E-1300 and E-1303 in them (public AI is off there); the line's small relay unit still needs two old broker folders (`...-14826fe-main-0cbd3cd` for its code, `...-fd438fc` as its working folder), so do not delete them. The owner's line has replies Photon took and never confirmed as delivered (E-1305). Next free: E-1306, ADR 0341. The server clock is US Eastern: `journalctl --since` with a UTC time finds nothing and looks clean; use `--since "@<epoch>"`.

## 2026-12-21: the owner's iPhone with no computer (Claude Code, branch claude/project-thread-si791c, draft PR; ADR-0316, E-1203..E-1205)
- Why: the owner refused the cable-and-PC route of PR 186 (closed, unmerged): "just an iPhone".
- Changed: `src/iphone/` (jobs as texts, three tools), `src/photon/channel.ts` (tools only while paired; the phone's answer is never a request), `verifier.ts` (what each phone job proves), idle-CPU benchmark case prints its samples on failure.
- Verified: `npm run check` parts, result in the PR; the real iMessage channel code with a stub Photon and a pretend iPhone.
- Not verified: any real iPhone, and whether Apple's "Describe a Shortcut" builds the pasted words correctly (E-1204). Not merged or deployed. Next free: E-1206, ADR 0317.

## 2026-12-21: Project Omni, first part: "call me" from iMessage (Claude Code, branch claude/project-thread-wdb1oq, draft PR; ADR-0320, ADR-0321, E-1220..E-1222)
- Changed: `src/call/` (new), `hub.ts` (`attachCall`, `onSpoken`, more status and pause words), `src/voice/speak-long.ts`, small parts of `photon/channel.ts`, `app.ts`, `http/server.ts`, setting `IMPEX_CALLS`, `deploy/impex-call.caddy`.
- Documents: `docs/OMNI_CAPABILITY_MATRIX.md`, `docs/omni/{photon-beta,competitors,voice}.md`.
- Verified: `npm run check` result in the PR (mocked); real headless Chromium with real speech in and out and a scripted model: interrupt, mute, network cut, hang-up, texted result.
- Not verified: an iPhone, a live model on the call, Groq's hearing, a real voice note. Nothing merged or deployed.
- Open: deploy needs `IMPEX_PUBLIC_URL` and the Caddy lines; the public line has no call link; tapbacks and edits are now listed for shared lines. Next free: E-1223, ADR 0322.

## 2026-12-21: public iMessage line under load (Claude Code, branch claude/project-thread-k6nxx9, draft PR on top of PR 163; ADR-0305, E-1160..E-1170)
- Changed: `scripts/load-imessage.ts` + `-server.ts` (simulated people against the real line in its own process); `src/public/imessage-os.ts` (each chat on its own, turn places, file budget), new `src/public/imessage-inbox.ts`, `src/photon/outbox.ts` + `delivery.ts` (open connection, sending in order; options only the public line sets), `conversation.ts` + `model-gate.ts` (wait for a busy model).
- Verified: 19 new tests, each red on PR 163's code; the same load runs before and after (`docs/capacity-report.md`); `npm run check` result in the PR. All simulated: fake model, stand-in for Photon.
- Not verified: a real phone, Photon's limits, real free models, the 1 GB server, hours of running.
- Open: E-1170 (large voice notes cost too much memory on the way to the speech engine). Merge PR 163 first. Deploy only on the owner's word; the database file of the line switches to a write-ahead log at the first start, and older code can still open it.

## 2026-12-21: interrupted tasks go on by themselves (Claude Code, branch claude/project-thread-q903fk, draft PR, contains PR 182; ADR-0301, E-1140..E-1146)
- Changed: `src/cli/resume.ts` (resume desk, `data/task-resume.json`), `src/brain/carry-on.ts` (what may run twice), `Tool.settle` (email), `src/shared/stopping.ts`, `open-tasks.ts`, `agent.ts`, `orchestrator.ts`, `hub.ts`, `email/channel.ts`, `boot.ts`, `server.ts`.
- Verified: E-1140 to E-1142 reproduced on the base first; `npm run check` result in the PR; real processes killed (SIGKILL) and stopped (SIGTERM), the real server too, with a scripted local model.
- Not verified: the Windows PC (offline), live chats, Gmail, real models. Nothing merged or deployed.
- Open: more tools could get `settle` (calendar, connectors); a cut-off script it cannot read is left to the owner. Next free: E-1147, ADR 0302.

## 2026-12-22: PRs 187, 188 and 190 combined for the deploy (Claude Code, branch claude/project-thread-0a6reh, PR 189; E-1189, E-1190)
- Owner's word: "Merge and deploy all" (2026-12-22). PR 189 carries #187 (public line under load), #188 (live calls, voice notes), #190 (iPhone through Shortcuts) and its own E-1188 fix.
- Joined by hand: `src/app.ts`, `src/photon/channel.ts` (closing leaves the call line and takes the iPhone tools away), `src/photon/delivery.ts` (`exact` and `queued` both kept). Added: the new guards are on the protected list (E-1189); an alarm or reminder IMPEX says it set needs its step (E-1190).
- Verified (mocked): typecheck, the full suite and the seven evals on the combination; numbers in the PR. Not verified: a real iPhone, a live model on a call, Photon's real limits.
- To deploy: `docs/omni/voice.md` for calls (`IMPEX_PUBLIC_URL`, `deploy/impex-call.caddy` inside the owner site); the public line's database now uses a write-ahead log, so a backup takes `-wal` and `-shm` too. Next free: E-1191, ADR 0311.

## 2026-12-21: PR 184 merged; live:verify false alarms (Claude Code, branch claude/project-thread-0a6reh, draft PR; E-1188)
- PR 184 merged to main as d00a93c on the owner's word (170, 173, 163, 164, 165, 169, 167, 182, 166, 176, 179, 185). NOT deployed: PC and server run c066d57.
- Changed: `scripts/live-verify.ts` skips the notification row for an address other than this computer; `live-verify-lib.ts` accepts the raw nodejs schedule as a source and reads "no step failed" as no failure. No IMPEX code.
- Verified: `live-verify.test.ts` 27 pass, 3 of them red before; typecheck. Stub IMPEX only.

## 2026-12-21: open pull requests reviewed and combined (Claude Code, branch claude/project-thread-0a6reh, PR 184; E-1180..E-1187)
- Changed: PRs 170, 173, 163, 164, 165, 177, 174, 169, 167, 182, 166, 176, 179 and 185 merged in that order on one branch; each of those branches also has main merged in. PRs 174 and 177 were approved and merged on their own the same evening, so PR 184 brings in the other twelve.
- Found in review and fixed on the PR's own branch: protected list gaps and nested commands (E-1180, E-1181, PR 165), clones inside the workspace (E-1182, PR 177), forwarded files (E-1183, PR 174); PR 179's decision is ADR-0310 because main took 0291.
- Only in the combination: `src/shared/child-env.ts`, `src/http/host-guard.ts` and `login-guard.ts` (PR 164) are on PR 165's protected list; in `agent.ts` PR 182's go-ahead branch also records which model wrote the draft, which PR 167 needs; the files PR 185 resumes from are protected state (E-1184).
- Verified (mocked): typecheck, the full test suite and the seven evals on the combination; result in the PR. Nothing live, nothing deployed.
- Before a deploy: Node 24.13 or newer on the PC (PR 174), `IMPEX_PUBLIC_TRUST_PROXY=1` only where a proxy forwards to the public line (PR 163), and stop IMPEX before its folder is updated (PR 165 puts changed safety files back).

## 2026-12-21: IMPEX stops to wait for "continue" and other annoyances (Claude Code, branch claude/project-thread-0c1gje, draft PR; ADR-0300, E-1100..E-1103)
- Changed: `src/brain/hesitation.ts` (coding verbs are work, `waitsForGoAhead`, `GO_AHEAD_NUDGE`), `src/brain/agent.ts` (go-ahead pauses sent back up to 3 times, limit stop says "say continue"), `src/http/web/app.js` + `app.css` (sign-in card takes the access key, no red bubble), Google tool error texts and the capability report (Settings, Connectors, not a terminal).
- Verified: new tests `go-ahead-pause.test.ts` (scripted model; the two behaviour tests fail on main) and `signin-key.test.ts`; headless Chrome against `npm run serve` for the card (wrong key, right key, no page error); `npm run check` result in the PR. Mocked models only; nothing live, nothing deployed.
- Not verified: that real free models now finish more jobs in one go (needs `eval:coding:live` on the PC). Open: interrupted tasks are not resumed by themselves after a restart (ADR-0300 says why). Next free: E-1104 in this block (E-1100..E-1139), ADR 0301 (block 0300..0309).

## 2026-12-21: review fixes for the merged QA pass (Claude Code, branch claude/qa-review-fixes-1221, draft PR; ADR-0291)
- Why: the automated reviews of PR 180 arrived while it was merging. Real: `\\?\` prefix let a moved data folder's files through `forbiddenPcFile` (fixed, test failed before); probe used `URL.pathname` (Windows) and fetch folded `/../` (now `fileURLToPath` and a raw `http.request`); the junction symlink type on Windows; DEL/NEL address assertions; `.bak` assertion. Rejected with evidence: "late rejection crashes `settleWithin`" (Promise.race already handles it; test added, passes before and after).
- Verified: tsc clean, qa-fuzz + boot-wait + pc-control tests, `qa:probe` 25/25. Not done: a boot-level test of `boot.ts` (the 72 s to 16 s real-boot measurement stands in; needs a refactor to test cheaply).

## 2026-12-21: review fix for PR 175 phone-file rule, E-1013 (Claude Code, branch claude/project-thread-96ydxr-review, draft PR)
- Changed: `ownDirSpellings` (data folder as configured and as the disk resolves it) in `src/pc-files.ts`, used in `src/http/server.ts`; the E-1011 test now uses `.json` and counts what `offer` returns (the first version passed vacuously).
- Verified: new test failed first (missing export); `pc-control`, typecheck, docs test here; `npm run check` in the PR. Not verified: a real junction on the PC.

## 2026-12-20: QA and audit pass, fuzz + real-server probe, E-1043..E-1045 (Claude Code, branch claude/project-thread-ce8hl3, draft PR; ADR-0291)
- Changed: `test/unit/qa-fuzz.test.ts` (6 seeded properties), `scripts/qa-http-probe.ts` (`npm run qa:probe`, `qa:fuzz`), `src/shared/address.ts` (control characters), `src/pc-files.ts` (Windows folding), `src/cli/boot.ts` + `boot-wait.ts` (15 s tool-server budget), `docs/qa.md`, `.claude/skills/impex-verify`, `IMPEX_QA_REPORT.md`.
- Verified (mocked/local): `npm run check` 3,230 tests, 3,224 pass, 0 fail, 6 skipped; probe 25/25; boot to /health 72 s to 16 s on a real server with a stalled `npx`.
- Not verified / assumed: no model, PC, iMessage, Telegram, email, voice or public line was reached; nothing live; E-1045 not re-measured on the PC.
- Open: owner runs `npm run live:verify` on the PC; deploy needs the owner's word. Next free: E-1046, ADR 0292.

## 2026-12-18: PC live-verification runbook, ADR-0288 (Claude Code, branch claude/project-thread-r43f5h, draft PR; E-1020..E-1025)
- Changed: `scripts/live-verify.ts` + `live-verify-lib.ts` (`npm run live:verify`, `--quick`, `--only`, `--report`), `scripts/live-verify.ps1`, `docs/live-verification.md`, ADR-0288, `tsconfig.json` includes the two scripts, `test/unit/live-verify.test.ts`, capabilities entry. No `src/` change, no new dependency or setting.
- Verified: new test file 20/20, each defect fixture red-checked by breaking its rule; `--quick` run in the container: node PASS, doctor PASS, owner-emails/health/api/groq FAIL (not set / no IMPEX), live rows SKIP, exit 1; stub-IMPEX end-to-end run in `npm test`. `npm run check` result in the PR.
- Not verified: everything live. The three live rows never ran against real IMPEX or free models; `live-verify.ps1` never ran (no PowerShell here); the owner-emails row reads `.env`, not the running process.
- Open: the deploy thread runs it on the PC after the owner's deploy word and records results by hand in `live-results.json` / `tests.json` (the script writes neither). E-1022 (Groq small-window form needs PR 169), E-1023 (phone not confirmed), E-1024 (goal file location), E-1025 (ps1).

## 2026-12-18: forwarded chat text, sandbox Node gate, action-step evidence (Claude Code, branch claude/project-thread-onj3cl, draft PR; ADR-0286, E-980..E-983)
- Changed: `src/chat/forwarded.ts` + Telegram and WhatsApp (forwarded text, caption, voice are held in `inbox/attachments/` and replaced by a note: never a command, approval answer or request, E-456); `src/workspace/sandbox.ts` `permissionModelPatched` (24.13.0, 25.3.0+, CVE-2025-55130) and a doctor warning (E-454); `src/brain/plan.ts` + `agent.ts` `okChanges`: a step "Send/Post/Publish/... the ..." needs a successful non-read-only tool step (E-194).
- Verified: each new test red on main 592145b and green here (`forwarded-e456`, `sandbox-node-gate-e454`, `plan-action-evidence-e194`, `agent.test.ts` "E-194"); `npm run check` result in the PR. Fix versions read on nodejs.org (security release 2026-01-13).
- Not verified: anything live (no real Telegram or WhatsApp, scripted models). Check `node -v` on the PC and the server before deploying: below 24.13 `workspace_run` now says unsupported.
- Open: E-983 (`--permission` is not a security boundary; forwarded files keep the sender's name; the action rule only sees titles that start with the verb).

## 2026-12-18: taint for the lookups of E-175, tool input help for E-327, vault proposal for E-444 (Claude Code, branch claude/project-thread-q9lirj, draft PR; E-1030, E-1031, ADR-0289)
- Changed: `data_table`, `list_dir`, `directions`, `air_quality`, `market_price` now mark their output untrusted (the two file tools by place, `thirdPartyIn` in `trust.ts`); four lookups stay trusted with the reason pinned in `taint-guard.test.ts`. `registry.ts`: a JSON text for an array or object is parsed on read-only tools; `Tool.inputExample` ends an invalid-input error (data_table has one). New `docs/decisions/0289-vault-hardening-proposal.md` (proposal only, no code).
- Verified (mocked only): `taint-lookups.test.ts` fails 3 of 4 and `tool-input-help.test.ts` 3 of 5 without the fix; `npm run check` result is in the PR.
- Not verified: whether free models now call `data_table` right; a live task that reads a downloaded table. PR 165 rewrites `thirdPartyPath` (temp folders) and edits the same files (`data.ts`, `pc.ts`, `trust.ts`) in other lines: expect a small merge, `thirdPartyIn` still holds after it.
- Review fixes (OpenCode on 24485d4, all three real, tests failed before): `thirdPartyIn` for the root itself and for `..name` folders; the JSON-text repair reaches lists inside lists of records; data_table's taint guard never throws on odd `steps`. An integration test through the real loop is in `taint-lookups.test.ts`.
- Open: E-444 needs the owner's word on step A (KDF recorded in the vault file). E-907, E-453 left (E-453 sits in the files PR 163 changes). Next free: E-1032, ADR 0290 (this thread's block E-1030..E-1039).

## 2026-12-18: serve.ts boot test and start-up measurements (Claude Code, branch claude/project-thread-wi3f7z, draft PR; E-414)
- Why: E-414 stayed open for one test: `src/cli/serve.ts` was never loaded by a test and a boot that provably makes no network call did not exist.
- Changed: tests only. `test/unit/serve-boot.test.ts` (4 tests) and `test/unit/network-trap.ts` (preloaded into the child; refuses and logs every non-loopback fetch, socket connect and DNS lookup). No application code changed; no new E-id used (E-1000..E-1009 unused).
- Finding while writing it: `IMPEX_KEYLESS=off` with no key refuses to start (by design, says so); the switch that stops start-up network calls is `IMPEX_DISCOVER=off`. By default start-up makes 5 model-list fetches, all to the keyless endpoints.
- Measured (mocked network, Linux, Node 24.22.3, three runs): ready in 1.06 to 1.23 s; default request 18,121 characters, about 4,530 tokens (estimate). Numbers are in the E-414 row. NOT verified: a real answer through the booted server, Windows, the PC or server.

## 2026-12-18: red Windows site-builder tests on main (Claude Code, branch claude/project-thread-eyo9zx, draft PR; ADR-0290, E-1040..E-1042)
- Changed: `src/sitebuilder/runner.ts` (`navMark`/`settle`/`reload`, `navigate` ends when the browser is gone), `flows.ts` (every step that can open a page waits for it), `.github/workflows/windows.yml` (site-builder paths), new `test/unit/sitebuilder-e1040.test.ts`.
- Root causes (measured on Linux with a local server, no timeout raised, no test skipped): a click's next step read the new page half parsed; a stop that fell inside the 20/30 s load wait waited it out although Chrome was dead after 14 ms.
- Verified: the four new tests fail on main (Windows message, 30 s) and pass; stop sweep at twelve moments under 200 ms; `npm run check` and the Windows workflow results are in the PR. Real headless Chrome, no model.
- Not verified: the owner's PC; `crawl.ts` clicks and reads after a fixed 220 ms (not seen failing).

## 2026-12-18: drafts on auto, real data folder for phone files, honest search failure (Claude Code, branch claude/project-thread-96ydxr, draft PR; ADR-0287, E-1010..E-1012)
- Changed: `Tool.draftOnly` + `governor.ts` + `email_draft` (E-97); `forbiddenPcFile`/`createPhoneFiles` `ownDirs` from `config.dataDir` in `src/pc-files.ts`, `src/http/server.ts` (E-448); `UNAVAILABLE` text in `web-search.ts` (E-95).
- Verified: each new test failed first (`email-tools`, `pc-control`, `web-search` unit tests); `npm run check` result in the PR. Mocked only.
- Not verified: live `auto` question counts, live search success rate, a real PC phone-file fetch.
- Open: E-97 file-in-workspace asks (after E-446, PR 165); E-95 rate; E-444 left (vault format, see the ADR).

## 2026-12-16: business analyses on real-shaped exports (Claude Code, branch claude/project-thread-9w33u6, draft PR)
- Changed: `src/bizops/` (reader `readTable`: header aliases per analysis, `columns` maps, header below title lines, Debit/Credit as one amount, per-file month/day dates and `dateFormat`, shop line-item rows folded or filled; `ledgerSign`; cancelled orders; competitor JSON-LD, split and raised-cent prices, `$1,200`, renames; linear element stripping E-970); `readCsvRecords` in `src/business-os/csv.ts` (physical lines, E-852; `readCsv` contract kept). ADR-0270 amended.
- Verified: `test/unit/bizops-exports.test.ts` on three synthetic shapes (bank debit/credit, a Shopify-layout orders export, an accounting "transaction detail" report) with exact numbers; old bizops tests kept (three expectations changed on purpose: `$1,200` now read, clearer error texts). `npm run check` result in the PR.
- Not verified: any real export of the owner's (E-856) or a real shop page; mocked only.
- Open: E-971 (shared `htmlToText` is quadratic on unclosed scripts, outside this area), E-972 (currency per line), E-973 (double listing). Next free in block: E-974.

## 2026-12-16: weak models never give the last word (Claude Code, branch claude/project-thread-9n2kkm, ADR-0285, E-99, E-325, E-374)
- Why: item 6 of the 2026-12-16 plan. Each issue reproduced first: `weak-last-word.test.ts` (routing, small-model reply, false "verified" leading) and `goal-program-check.test.ts` (a goal that only ran `Start-Process` ended `done`) failed on main, as did two new `eval:reliability` scenarios.
- Changed: `src/brain/agent.ts` (`ACTS` in `effortFor`; `effort: "high"` after the first tool step; `draftBy`; `recordFirst` on the normal end, the limit exits and the failed-verification exit), `src/brain/evidence.ts` (`withoutPassClaims`, `recordAccount`, `recordFirst`, `smallModelNote`, `writesSource`), `src/brain/code-modes.ts` (`exercisesProgram`), `src/goals/acceptance.ts` (`programState`, `PROGRAM_UNEXERCISED`), `src/goals/worker.ts` (gate before the checklist gate), `src/goals/store.ts` (`program`, `programRefusals`). The router is not edited.
- Verified (mocked: FakeProvider, scripted adapter, fake tools): `npm run check` exit 0, 3,161 pass, 0 fail, 6 skipped; `eval:reliability` 47/47, false completions 0 of 20; `eval:questions` habits 0, gaps 0. NOT verified: anything live; E-99's own acceptance (`eval:everyday:live` before and after) needs free keys on the PC.
- Open: E-950 (the strong-first flag also raises reasoning effort: for item 3, the router owner), E-951 (shell-written source not seen; any clean run with output counts). Next free in this block: E-952, ADR 0286 is outside it.

## 2026-12-16: private work fits free Groq: small-window requests (Claude Code, branch claude/project-thread-n9bpj6, draft PR; ADR-0282, E-255, E-419, E-420, E-920..E-924)
- Changed: `ModelRequest.compact` (prompt and tool list in a small-window form, built by the task loop: `COMPACT_SYSTEM_PROMPT`, `compactMemoryBlock`, `SMALL_WINDOW_CORE` tools, the rest behind `load_tools basics`); the router picks the form per model (`formFor`, `TINY_BELOW` 24,000 characters; `tinyTools` drops parameter notes); size failures name the limit in numbers for every request (E-920); `usage.jsonl` lines carry `sent: {form, system, tools, messages}` (E-419); Groq's plan note (E-921); `eval:playbooks` runs a second pass with `--small-window`.
- Measured (in-process, characters): plain question 19,203 whole, 7,441 small; mail step 26,942 whole, 12,107 small (about 4,700 tokens at Groq's 2.6 a token). Groq's free plan, read 2026-12-16: gpt-oss and qwen3.8 10 rpm, 100 rpd, 8,000 tpm, 200,000 tpd.
- Verified: `test/unit/small-window.test.ts` (real GroqProvider + app, stub `fetch` playing Groq's token bucket with 413/429) failed on main (6,534-token requests; refused and waited at 2.6 characters a token) and passes; `prompt-size.test.ts` budgets for both forms; `eval:playbooks` 10/10 whole and 10/10 small-window; `npm run check` result in the PR. All mocked.
- Not verified: anything live. Groq has no key in the cloud container. The PC command is in the PR.
- Open: E-922 (coding and site tasks do not fit Groq even small), E-923 (some 429s right after a wait), E-924 (re-rate Groq in the private-route report after the live check), E-419's server ratio (read `sent` in the server's `usage.jsonl`).

## 2026-12-16: safety code and paths the tools may not write (Claude Code, branch claude/project-thread-b7ne6d, PR #165, ADR-0281, E-441, E-445, E-446, E-326, E-910..E-914)
- Changed: new `src/tools/builtin/protected.ts` (one protected list + checks) used by `write_file`, `edit_code`, `write_code`, `shell`, `run_command`, `server_shell` and `git`; hidden changes to safety code are put back and the step fails; `write_document`, `data_table`, `transcribe_audio` save only in the workspace or the user's own folders; `trust.ts` judges `find -exec`, `xargs`, `timeout`, `awk`, `sed`, `tar`, `zip` by what they run; only system temp folders are third-party (`setOwnPlaces`).
- Verified: all four issues reproduced on main febbc70 first; `test/unit/protected-writes.test.ts` (14) and benchmark case `security.writing-tools-never-change-safety-code` (22 problems on main, 0 after); `npm run check` result in the PR.
- Not verified: mocked only (scripted shell and git); not run on the PC (PowerShell) or the server.
- Open: E-912 (Makefile recipes); IMPEX can no longer edit its own safety code, code/PC tools or settings table: that is now Michael's (ADR-0281 consequences).

## 2026-12-16: MCP, child env, sign-in and archives (Claude Code, branch claude/project-thread-6yfglu, ADR-0284, E-442, E-443, E-447, E-449, E-457)
- Why: plan item 5 of `next-work-2026-12-16` (planned on Fable 5.2): five audit findings of 2026-12-13 that were reported and never reproduced.
- Reproduced first: `test/unit/hardening-e442-e457.test.ts`, 11 tests, all red on `main` febbc70 for the reason in each row (a 70,831-character schema, `SMTP_PASS` and `NPM_CONFIG__AUTHTOKEN` passed to children, OAuth discovery fetching 169.254.169.254, sync scrypt, `Host: evil.example` answered 200, the compaction archive written raw always).
- Changed: `src/mcp/tools.ts` (`boundedSchema`), new `src/shared/child-env.ts` used by `src/tools/builtin/pc.ts` `childEnv` and `src/mcp/client.ts` `baseEnv`, `src/mcp/oauth.ts` (`fetchPublicFollowing`, `AuthServer.local`, `postTo`), `src/tools/builtin/fetch-url.ts` (`isRealFetch`), `src/http/server.ts` (async `checkLogin`, 421 Host check, `proxy_not_trusted` log), new `src/http/host-guard.ts`, `src/config/{index,registry}.ts` (`config.web`, new `IMPEX_HTTP_HOSTS`), `src/cli/doctor.ts` (`webFinding`), new `src/sessionlog/archive.ts`, `src/app.ts` (archive and session store always redacted).
- Verified: mocked only (stub fetch, a local HTTP server on 127.0.0.1). `npm run check` result in the PR. Not verified: a real hosted MCP sign-in, the server behind Caddy.
- Before deploying to the server: run `npm run doctor` there; it lists the names the window answers to. If the site is reached by a name that is not the `IMPEX_PUBLIC_URL` host, add it to `IMPEX_HTTP_HOSTS` or the window and API answer 421 (webhooks, `/health` and `/sites/` are not affected). Set `IMPEX_TRUST_PROXY=xff` there if Caddy is in front.
- Next free in this block: E-940 (no new id was needed), ADR 0285 is item 6's.

## 2026-12-16: public iMessage line into git and hardened (Claude Code, branch claude/project-thread-qn2ums, ADR-0283)
- Why: plan item 4 of 2026-12-16 (`/mnt/project-files/plans/next-work-2026-12-16.md`). Each issue reproduced on main first: 9 of the 10 new tests in `public-line-hardening.test.ts` failed before the fixes.
- Fixed: E-214 (`model-gate.ts` outcome `rested`, `conversation.ts`), E-450 (`imessage-os.ts` `TurnInput.quoted`, `PlatformChat.turn` `quoted`), E-451 (`server.ts` refuses proxied requests without the setting + `proxyWarnings`, `platform-api.ts` known-browser reset key, `imessage-os.ts` inbound caps), E-452 (`platform-api.ts` `onAccountDeleted`, `platform.ts` `hooks.accountDeleted`).
- E-213: the pilot's seat and pairing code came from a PC copy of the pilot tree (14826fe, `/mnt/project-files/pilot-snapshot.tgz`), not the server; `src/public/imessage.ts`, `sqlite-tx.ts`, `imessage-line.ts`, landing script, routes in `server.ts`, wiring in `index.ts`, eight registry rows. Compared with a read-only server snapshot of the running folder `/opt/impex-imessage-pilot-14826fe-main-0cbd3cd` (`/mnt/project-files/pilot-server-snapshot.tgz`): its 14 pilot-only files equal the PC copy and every line they add is here (two deliberate differences in ADR-0283).
- Not verified: anything live (no phone, Photon project or deploy). The pilot's Photon read/typing status logger is kept (`loggingPhotonFetch`).
- Open: E-930 (owner line quote), E-931, E-932. Deploy steps for the deploy thread: `/mnt/project-files/public-imessage/deploy-steps.md`. Next free in this block: E-933, ADR 0284 is item 5's.

## 2026-12-16: memory cap on the server's IMPEX service after a freeze (Claude Code, branch claude/project-thread-5qey0s)
- Changed: `deploy/impex-memory.conf` (600M RAM, 256M swap, OOMPolicy=continue), installed on the server as `impex.service.d/99-memory.conf`; owner said yes. Server owner agent and PC were deployed to a6de0c2 the same day.
- Why: ffmpeg inside impex.service held about 450M RAM and 1G swap on the 956M server and froze it (~2026-12-16 01:30Z); OOM kills roughly nightly since 2026-12-13.
- Verified on the server: cgroup limits applied, health 200, plain ask answered; a throwaway unit with the same policy and a 100M cap lost only its memory hog, its shell and sibling kept running.
- Not verified: the real ffmpeg job has not run under the cap yet; which task starts that ffmpeg is unknown.
- Open: find the ffmpeg caller and bound it in code (`src/public/media.ts` already uses prlimit; `src/telegram/bot.ts` and `src/photon/channel.ts` do not).

## 2026-12-16: invented and unbound recipients, E-256 and E-131 (Claude Code, branch claude/project-thread-b2dem4, draft PR; ADR-0280, E-900..E-907)
- Changed: new `src/governor-recipients.ts` (traceable recipients, `PeopleBook`); `checkTool` refuses a recipient the task cannot trace at every autonomy level; `src/brain/agent.ts` + `orchestrator.ts` read the known addresses from the whole saved conversation (`traceFrom`, `traceWords` for unattended runs); compaction carries them (`ChatMessage.addresses`); `governor-asked.ts`/`governor-refusals.ts` bind "me" to `IMPEX_OWNER_EMAILS` (new setting) and the Gmail accounts and a name to his saved contact; `contacts.ts` marks what outside text added (`ToolContext.tainted`); `Tool.modelWrittenOutput` on delegate, team, ultracode, ask_chatgpt.
- Verified: new tests red on main febbc70 (reliability `invented-recipient-*` 0/2; E-131 cases allow on main, script in the PR), green here; `npm run check` result in the PR. Fixtures in seven older test files named addresses nobody gave: their requests now name them (assertions unchanged).
- Independent review (fresh agent) of the first version: 2 P1 (partial ASCII match, echoed model input), 4 P2, 1 P3; all reproduced and fixed with tests (E-900..E-906).
- Not verified: anything live (scripted models, fake mail tools). Open: E-907 (old model-written memory notes, "bob @ x.com", internationalized addresses, phone numbers, non-contact names). Deploy: set `IMPEX_OWNER_EMAILS` on the PC for "send me" after outside text.

## 2026-12-10: outbound mail through Brevo instead of Resend, ADR-0177 (Claude Code, branch claude/project-thread-55eogb, draft PR)
- Changed: `src/billing/mail-broker.ts` (Brevo `v3/smtp/email`, one pool with the sign-up codes capped at 280 a day, headroom for codes, free-plan and domain checks against Brevo itself, sender registration, per-account address binding, idempotency records), `mail-store.ts` (SQLite), `broker-index.ts`, `src/public/mail/send-limits.ts` (attachment types, safe names), `tools.ts` (`forward_id`), `store.ts` (a sent message takes Brevo's Message-ID so replies thread), caps 180/day 5,400/month, settings rows (Resend rows removed), `docs/native-email.md`, ADR-0177, issues E-335..E-340.
- Verified: `mail-broker-brevo.test.ts` (10, request shape, 401/402/403/429/5xx/lost, quota pool, impersonation, injection, idempotency, registration) and `mail-service.test.ts` (forward, threading, guard) pass; typecheck clean; `npm test` 2,284 pass, all pass after merging main (E-340 was already fixed there); the offline evals ran green. All mocked.
- Not verified / assumed: every Brevo behaviour (E-338), that `impex.dpdns.org` is authenticated in the account the broker holds (E-336: the connector's account lists only another domain), the "Sent with Brevo" sticker (E-337). **No email was sent to anyone.**
- Open: public sending needs Brevo's written confirmation (E-335) in `IMPEX_BROKER_BREVO_TERMS_REF`; owner gives the key by file path (docs/native-email.md); deploy thread adds the shared-pool evidence (E-339) and deploys only on the owner's word.

## 2026-12-13: deploy of main a00bf0a to PC and the owner server line (Claude Code, branch claude/project-thread-fm06j6)
- Changed: PC fast-forwarded from 0cbd3cd and restarted; server owner agent on a new release folder; backups and rollback taken first. Public and pilot lines left on 0cbd3cd.
- Verified (live): PC and server health 200, ask, emergency stop on and off, /v1/ops shows quiet hours (off) and the iMessage line; server NRestarts 0, loopback-only listeners, unsigned webhooks refused. New tests on the PC: 41 pass.
- Not verified: a new iMessage round trip, progress words, files after a goal, quiet hours while on, the welcome text, the unsupported-message note.
- Open: the pilot and public releases do not have PR 148 or PR 150.

## 2026-12-13 (later): follow-ups on PR 159 (Claude Code, branch claude/project-thread-o4zcft, draft PR 159)
- Changed: check sandbox network fence (E-890: `unshare -rn` on Linux + `src/maintenance/no-net.cjs` preload everywhere); sealed `site_image` credits (E-894); screen-reader style readout and link-purpose finding in `site_check` (E-739); acceptance test 15 harness `npm run acceptance:t15` (`evals/acceptance-t15.ts`, 3 broad objectives, 9 automatic checks, human checklist; verdict is never PASS).
- Verified: targeted tests (maintenance, images, crawl with real Chrome, t15, acceptance manifest) pass; full `npm run check` result in the PR. Second review's six findings fixed earlier (symlink/glob grants, dark-mode tokens, intent words, margin floor). A third review of this delta found 8 more, fixed with tests: two network doors (UDP constructor, `_listen2`), a dropped credit and an alt change not flagged, a space in the folder name, link-purpose false positives, the runner printing PASS for test 15 (now UNJUDGED), gameable t15 checks (exact read tools, cited sites must have been touched, a real limits section).
- Not verified: test 15 has not run live (needs a free model and a person to read the files); the network fence on Windows/macOS is the preload only; a real screen reader.
- Open: second live run on the PC needs the fixed main deployed (owner's word); test 15 stays pending until a person judges a live run.

## 2026-12-13: close the next-gen gaps with live checks (Claude Code, branch claude/project-thread-o4zcft, draft PR; ADR-0270..0273, E-850..E-895)
- Live (owner's PC, free model, `docs/evals/live-pc-2026-12-13.md`): research PASS (one bug), one-shot site FAIL (18 min, 68 calls, form dropped while claimed, dark-mode text invisible, six spec-as-string rejections), notification PARTIAL (a true finish reported "paused"). Fixed with tests: E-880 date values, E-881/E-883 lost or untested forms, E-882 verified goal not "paused", E-884 undefined colour names, E-885 spec string.
- Built (three parallel agents, mocked): `src/bizops/` six read-only analyses (ADR-0270); site follow-ups: crawl, accessibility tree, E-741 leftovers, `site_image` from Wikimedia Commons (ADR-0271/0272); `src/maintenance/` detect-repair-retest loop (ADR-0273, settings `IMPEX_MAINTENANCE`, `IMPEX_MAINTENANCE_MIN`); repair goals run under the product's own grant and only inside its folder (E-870, E-871).
- Acceptance tests 1, 5, 6, 9 are now partial-mocked (were pending); none is live-verified; test 15 still pending. `docs/capabilities.json` brought up to date (five entries, two new).
- Verified: see the PR for the `npm run check` result. Not verified: a second live run (needs the fixed main on the PC), real exports for the analyses, a live Commons call (rate-limited), a screen reader.
- Two independent fresh-agent reviews of the first commit found 6 P1 that the tests missed (repair grant not really confined, unsandboxed check commands, popup outside the port fence, a flow that only looked cleared the form check, `run_command` always counted as repeatable); all fixed with tests (E-871, E-882, E-889, E-893, E-895; `src/maintenance/grant.ts`). `npm run check` after the fixes: 3,117 tests, 3,111 pass, 0 fail, evals pass.
- Follow-up on the same PR: E-890 (npm checks mapped to fenced node commands), E-891, E-892, E-894 fixed with tests; a real-Chrome dark-mode regression (`sitebuilder-darkmode.test.ts`, red without the palette fix) and the missing-form regressions are in place.
- Open: E-850..E-856, E-862..E-864, E-872..E-874, E-886..E-888, credit hash of E-894. Next free: E-896 (block E-850..E-899), ADR 0274 (block 0270..0279).

## 2026-12-13: deploy of main 61af022 to the PC and the server owner agent (Claude Code, branch claude/project-thread-8pv7dy)
- Changed: PC fast-forwarded a00bf0a -> 61af022 and restarted (`/v1/restart`). Server: new release `~/impex-release-main-61af022/owner` (git archive plus the previous `node_modules`; lock file unchanged); only `ExecStart` in `98-photon-release.conf` changed.
- Verified live on both: health 200, a plain `/v1/ask` answered "Ready.", `/v1/halt` on then off, no `JsonFileUnreadable`. Server: NRestarts 0, loopback listeners 7700/7701/7710/7723/17700 as before, unsigned webhooks 400/400/400 (and 404 on 7700 public-webhook) as before; `IMPEX_SALES=off`. `ask_chatgpt` is off by configuration (no `OPENAI_API_KEY`, no `IMPEX_PAID_SERVICES`).
- Not verified / assumed: plain-word "emergency stop" / "all clear" were only run as the deployed `plainOpsCommand` function, not sent over iMessage.
- Rollback: PC `git reset --hard a00bf0a` then restart; server `~/impex-backups/pre-main-61af022-20261213T181136Z/rollback.sh`.
- Open: the public line, pilot and brokers were left on 0cbd3cd.

## 2026-12-13: one-shot website and app builder (Claude Code, branch claude/project-thread-plng71, ADR-0245..0248, E-730..E-740, closes E-490)
- Changed: new `src/sitebuilder/` (design system, spec, renderer, preview server, file checks, real-Chrome audit, flows, five tools in group `site`), `src/app.ts` (tools, shared `previewPorts` into the workspace browser's `localPorts`, group prompt, shutdown), `src/brain/intent.ts` (`site` words), `src/brain/deliverables.ts` (`siteBuilderStatus`), `src/browser/internal.ts` (`Cdp.on`).
- Verified: `npm run check`; 6 test files `test/unit/sitebuilder-*.test.ts`; a generated 3-page site passes in headless Chrome 158 at 360/768/1280/1920, dark mode and keyboard; `web_go` opens a running preview and refuses another local port. Real Chrome, local pages only; the model is scripted.
- Not verified: any live model writing a spec (E-733), the server (no Chrome, E-735), any deployment (E-737), screen readers (E-739).
- Independent review (fresh subagent): 5 P1 and 8 P2 findings, all reproduced; fixed with tests that fail without the fix (download escape, other-local-port reach, partial or other-folder check accepted by `site_package` and the gate, `untrustedOutput`, `_headers` crash, load hang, page cap, vacuous `expect`, spec errors); Lighthouse removed (E-734); the rest is E-741.
- Open: E-733..E-741; merge and deploy are the owner's. Next free: E-742 (this block runs to E-759), ADR 0249.

## 2026-12-13: proactive missions, smart notifications, self-healing, standing authorizations (Claude Code, branch claude/project-thread-l0zegl, draft PR)
- Changed: `src/notify/courier.ts` (priority, dedupe, rate limit, retry with one timer, history, summaries, follow-up note; ADR-0240); `src/missions/state.ts` + goals store/worker/tools (twelve derived states, pause, cancel while running, `IMPEX_GOAL_CONCURRENCY`; ADR-0241); `src/proactive/` (scored opportunities, deadline timer, `improvements` tool; ADR-0242); `src/recovery/` + `Job.retryAt` + runner (classify, quiet bounded retries, one report, lessons; ADR-0243); `src/authz/` + `agent.ts`/`governor.ts` (scoped, limited, revocable permissions, never spend/delete/bulk, suspended when tainted; ADR-0244); `TaskOrigin.mission/job`; `/ops` lines; settings registry (five new settings).
- Verified: `npm run check` result is in the PR. New suites: `courier`, `missions`, `authz`, `recovery`, `proactive`, `notify-restart`; real SIGKILL child processes in `notify-restart` (2), `authz` (1), `recovery` (1), `proactive` (1). All with a fake provider and fake phone.
- Not verified: any live phone (retried notice, summary, "Continue." follow-up, deadline notice), a real day-long run, Photon read receipts into the courier (delivery stays "accepted"), rollback (section 21: not built; git and data backups are the rollback), automatic repair of dependencies or sign-ins (stays his decision).
- Open: block E-700..E-729 is used up (next thread takes E-850+ or what the coordinator assigns); owner merge and deploy decision; deploy needs `IMPEX_NOTIFY_RATE` etc. nothing (all default off or safe).

## 2026-12-13: capability registry, adapters, teams, strategy, PC scopes (Claude Code, branch claude/project-thread-trfdv1, ADR-0250..0253, E-760..E-775)
- Changed: `src/capabilities/` (registry view + routes, reviewed sandboxed adapters), `src/orchestration/team.ts` + `team` tool in `src/brain/delegate.ts` (waves, owns, board, budget split, measurement line), `src/strategy/ledger.ts` (+ router `taskScore`, `capabilities about` estimates), `src/pc-scopes.ts` + `pc-control.ts`/`bridge.ts`/`http/server.ts` (six revocable, time-limited scopes), `IMPEX_ALLOWED_HOSTS` internal setting row.
- Verified: `npm run check` (typecheck, tests, evals); new `capability-registry`, `adapters` (real Node permission-model child), `strategy-ledger`, `team-orchestration`, `pc-scopes`, `acceptance-tools-routing` (acceptance tests 5, 8, 12). All mocked: stub models, no live provider, no real PC.
- Not verified: live team-versus-single-agent quality (verdict stays "unproven"); the PC scope limit on a real PC (older PC refused when narrowed); adapter network limit is a wrapper plus static review, not a kernel boundary (E-762).
- Independent review (fresh reviewer) found adapter-sandbox, unscoped-tool, router and team-prompt defects: fixed with tests (E-762, E-772..E-775). Open: E-762 remainder, E-763, E-765, E-767, E-770, E-771. Not merged, not deployed; merge only on the owner's word.

## 2026-12-13: acceptance tests and capability inventory (Claude Code, branch claude/project-thread-gpxxbx, ADR-0260..0262, E-820..E-822)
- Changed: `docs/acceptance/` (manifest `tests.json`, README, generated RESULTS), `docs/capabilities.json`, `evals/acceptance.ts` (`npm run acceptance`), `evals/acceptance-manifest.ts`, `evals/acceptance-worker.ts`, `evals/benchmark/cases/acceptance.ts` (9 cases), `test/unit/acceptance.test.ts`, `src/goals/worker.ts` (E-820: cancel ends the running session), CLAUDE.md and AGENTS.md rules (done definition, inventory, acceptance).
- Verified: new cases pass; the t14 case failed before the fix (46 sends after cancel) and passes after; t13 fails with the acceptance gate disabled. `npm run acceptance`: 4 passing mocked, 6 partial, 5 pending, 0 live. `npm run check` result is in the PR.
- Not verified: nothing here ran on a live model, phone or account; the model is scripted. Tests 1, 5, 6, 9 are pending (features not on main), 15 needs a live run.
- Open: feature threads must add their case and move their test's status in `tests.json`; the full benchmark was not re-baselined (INVENTORY and GATES are dated 2026-12-13 a1ed6ad).

## 2026-12-13: deploy of main 0cbd3cd to PC and server (Claude Code, branch claude/project-thread-foix6e)
- Changed: PC fast-forwarded and restarted; server owner, public, pilot and both brokers on new release folders; backups and rollback scripts taken first. IMPEX_SALES stays off.
- Verified (live): health 200, loopback-only listeners, unsigned webhooks refused, ask, /v1/ops, emergency stop on and off, NRestarts 0. Merged pilot tree on the PC: 2740 pass, 2 fail (E-104 also fails on main there; settings docs drift from pilot-only settings), 2 known TS errors in off-git sales files.
- Not verified: a real iMessage or email round-trip, the status card by eye, any Windows-app path.
- Open: the pilot tree had carried an older router.ts and sessions.ts; both now equal main. Off-git pilot files still live only on the server.

## 2026-12-13: security audit and fixes (Claude Code, branch claude/project-thread-86zvc9, ADR-0195, E-430..E-457)
- Changed: `fetch-url.ts` (`fetchPublicFollowing`), new `exfil.ts`, `pc.ts`/`code.ts` secret reads, `github.ts`, `world.ts`, `triggers.ts`, `image.ts`, `lookup.ts` + `qr-png.ts` (local QR; `src/observer/qr.ts` copied byte-identical from PR 137), public mail tools/store/conversation, `bridge.ts`, `http/server.ts` (Siri log), `http/sites.ts`, `email/channel.ts`.
- Verified: new suites `security-*` (SSRF, URL exfil, secret reads, public mail, cross-user 6 tests, injection 19 attacks x 3 levels) plus edited existing tests; `npm run check` result is in the PR. All mocked: no live Photon, mailbox, server or model.
- Not verified: the live Cloudflare Worker's `Authentication-Results` handling (E-434), real redirects/DNS, Telegram/WhatsApp forwards (E-456).
- Also fixed here (rows are in PR 144's ISSUES.md; set them to `fixed` when both merge): E-400 (`isPrivateAddress` in `src/workspace/egress.ts` now expands every IPv6 spelling of an IPv4 address) and E-403 (`isOwnState`/`isProtectedControl` follow symlinks). Test: `security-symlink-egress.test.ts`.
- Open: E-441..E-457 (unfixed audit items, reported by read-only review and not reproduced). PR 137 keeps E-384..E-387; its E-385 (`qr_code` sends text to a third party) is fixed here by the local PNG, so close it when both merge. Not deployed.

## 2026-12-13: baseline inventory and benchmark (Claude Code, branch claude/project-thread-d0fdcm, ADR-0190, E-400..E-422)
- Changed: `evals/benchmark/` (runner, 12 weighted categories, adapters for the 7 offline evals, 155 native cases, 33 live definitions), `npm run benchmark`, `docs/benchmark/` (README, RESULTS, GATES, INVENTORY, RESEARCH, CHECKPOINT, results/, live-results.json), `test/unit/benchmark-registry.test.ts`, CLAUDE.md status section, `docs/capabilities.md`. No `src/` change.
- Verified: `npm run check` on main a1ed6ad (2,543 tests, 7 evals pass); benchmark baseline 85.3 mocked-only, 90.8 with the live record (5 unmeasured); coverage 95.0 % lines / 84.5 % branches; `npm audit --omit=dev` 0; booted `serve.ts` smoke. Live (Linux container, free keyless models, $0): everyday 15 of 20, playbooks 2 of 8, one run each.
- Not verified: soak/load, Windows, coding tasks and `pdf-summary` live, any real send, Oracle server, repeat runs (pass^k).
- Open: 13 failing native cases are product defects for other threads (E-400..E-412; E-400 and E-403 are P1); E-420 (no private-safe model for business data) needs an owner decision; E-421, E-422, E-417, E-419. After other threads merge: `npm run benchmark -- --label after-<topic> --write` and compare by case id.

## 2026-12-13: red Windows check on main, E-462/E-467 (Claude Code, branch claude/project-thread-hpsvng, E-560)
- Changed: `test/unit/failure-injection.test.ts` (`assertKilledItself`), `test/fixtures/inject-child.ts` (`dieHere` writes a marker), `windows.yml` PR paths, ISSUES E-560.
- Root cause (measured on a Windows runner): a child that kills itself is reported as `code=1 signal=null`; only a kill by the parent reports `SIGKILL`. The tests asserted the POSIX signal.
- Verified: Linux `failure-injection.test.ts` 8/8; Windows result in the PR (workflow `windows`). Mocked, no live service.
- Open: nothing. Do not merge or deploy without the owner.

## 2026-12-13: tools, routing, memory, skills, cost (Claude Code, branch claude/project-thread-x4ypqb, ADR-0210..0214, E-520..E-544)
- Changed: `src/tools/manifest.ts` + registry (output check, manifest, alternatives), router per-task cost cap, memory expiry and export, skill checks (`skill-check.ts`), `src/models/cost-report.ts`, `docs/cost-architecture.md`, tools `memory_export` and `cost_report`, routes `/v1/memory/export` and `/v1/costs`.
- Verified: new tests tool-contract (22), router-task-budget (4), memory-lifecycle (7), skill-validation (9), cost-report (8), Saunders walkthrough (8); `npm run check` result in the PR. All MOCKED; nothing live, nothing sent.
- Not verified: any live provider or customer send; paid-model cap on a real paid call; multi-agent was not added (no measurement).
- Test changes (deliberate): `agent.test.ts` "hitting a limit while verifying" now triggers on the step limit (a paid call can no longer overshoot the cost limit); new E-524 test covers the cost stop. `learning.test.ts` knows the real `browser__` names; `senses.test.ts` expects the "(the tool returned no output)" text.
- Open: E-532 (model notes rank confirmed), sensitivity field, skill availability per machine. Do not merge or deploy without the owner.

## 2026-12-11: conversation recorder and review (Claude Code, branch claude/project-thread-mj2lkz, ADR-0185, E-380..E-383)
- Changed: `src/sessionlog/` (events, recorder, analyze, findings, facade), hub/Photon/Telegram/WhatsApp wiring, `publicLineHook` + optional `session` option in `src/public/imessage-os.ts`, `selfdirect.ts` + `controller.ts` (`sessionFindings`: `SR:` tasks, report section), `src/cli/session-review.ts`, three settings.
- Verified: `npm run check` (numbers in the PR). New tests: recorder privacy and lifecycle, 12 analyzer rules, hub end to end, findings store, public hook, controller pickup and acceptance. All mocked.
- Not verified: a real chat, a real Photon delivery, a real controller cycle; the rules' false-positive rate on real conversations (E-382).
- Follow-up (owner: merge and deploy): `app.sessionLog` was never returned from `createApp`, so no real chat was recorded; fixed with a test that failed before. Server findings go to the PC over the bridge (`ship.ts`, `POST /v1/session-findings`), the controller finds the folder by a pointer file. Open: pilot wiring of `publicLineHook`, a live bridge run. Not deployed.

## 2026-12-06: Public landing page (Codex, branch codex/public-landing-page, PR #84)
- Changed: Light paper-and-pencil landing page introducing IMPEX as free, with the IMPEX mascot and “Hand it over” enrollment link.
- Verified: Chromium at 1440 and 390 pixels, signup navigation and mocked verification email. `npm run check` passed with 1,922 passes, 0 failures, 9 skips and five offline evaluations.
- Open: Draft review and deployment. Live enrollment was not tested.

## 2026-12-09 (night): free voice calls, web call page + free Cloudflare voice (Claude Code, branch claude/project-thread-wy0ty6, draft PR)
- Why: owner asked to call IMPEX from the public number with a good free voice. A real phone call to the shared iMessage number is not possible at $0 (ADR-0176 has the table, E-332).
- Changed: `src/public/call.ts`, `/api/call/{config,turn,speak}` in `platform-api.ts`, `PlatformChat.listen/speak/callAbilities` and a `voice` turn style, `web/call*.js` + Call view in `platform.html`, `/app` may use the microphone, broker `/v1/speech/synthesize` (`speakTransports`, 40% pool share), `src/voice/cloudflare-tts.ts`, Cloudflare engine in `createVoice`, settings `IMPEX_BROKER_TTS_MODEL/_VOICE`, `npm run voice:smoke`.
- Verified: 29 new tests (`call-vad`, `voice-call`); headless Chromium + fake microphone against a local HTTPS server: worklet loads under the CSP, an utterance becomes a turn, the reply is spoken sentence by sentence, talking over it starts the next turn; npm run check below.
- Not verified: anything against live Groq or Cloudflare (no keys here): run `npm run voice:smoke`; real voice quality and latency (E-333, E-334); iPhone Safari; the public line replying by voice note.
- Open: owner decides on a separate LiveKit number or a paid line (E-332). Deploy: broker needs `IMPEX_BROKER_CLOUDFLARE_API_TOKEN` + `_ACCOUNT_ID` and a `cloudflare` row in its reviewed provider file (endUsers allowed); the public pilot already uses `brokerSpeech()`.

## 2026-12-09: Windows app controlled from iMessage, ADR-0180, E-300..E-305 (Claude Code, branch claude/project-thread-cd0p62, PR #104)
- Changed: `src/devicelink/` (relay, client, device runtime), `src/cli/device.ts`, `src/desktop/device/DeviceApp.cs` (installer +
  tray, csc.exe), `scripts/build-device-windows.ps1` (build + secret scan), `scripts/sign-device-release.ps1`, `device-relay-dev.ts`.
- Verified: devicelink unit tests (mocked relay and fetch). Live on the owner's PC against the local dev relay (not the server,
  not real iMessage): consent, install, pairing + PC Confirm, a task answered by local Ollama, the PC approval box (No kept the
  file, Yes deleted it, a texted "I approve" did nothing), "disconnect" by text, update in place, uninstall with wipe.
- Not verified: the real relay on the server, real iMessage (waits for PR 95's intercept/deliver), the GitHub update path.
- Open: wire relay.handle into PR 95's intercept; owner's word for server deploy, release and the Download button; E-301, E-304.

## 2026-12-11: land open draft PRs, flaky Photon webhook test E-376 (Claude Code, branch claude/project-thread-tze22x)
- Landing: merged main into PRs 100, 121, 104, 44, 84 (docs-only conflicts, no force push) and 97 (merged by the owner). Real fixes the merge needed: coding eval and `device.ts` still used `import.meta.main` (E-104 test), `IMPEX_OWN_GIT_OWNERS` moved into `loadConfig` and the settings table (PR 44). `npm run check` green on each head; CI green on 100, 104, 44, 84, 121. PR 122 (Brevo) is superseded by ADR-0178; PR 83 (operator restart) has 17 code conflicts: rework or close.
- E-376: `photon-webhook.test.ts` read the clock at file load; now read per call, stale offsets ±303 s. Old test fails with a 2.1 s stall, new passes.
- Open: owner's word to merge; stale docs PRs 29, 32, 40, 42 and old PR 9 are for the owner to close.

## 2026-12-09: E-87, E-91, E-104, E-88: records that parse, tighter send guard, entry points (Claude Code, branch claude/project-thread-b5fiv9, PR #97)
- Changed: `src/shared/logger.ts` (`redactValue`: each string redacted before serializing; logger, task and interrupted records,
  hook input, saved conversations, old-credentials cleaner), `src/governor-asked.ts` + `src/governor-refusals.ts` (E-91),
  `src/shared/entry.ts` (`isEntryPoint`, nine entry points), `src/cli/agent.ts` (.env before the guard), ADR-0099 addendum.
- Found: E-87 was worse than recorded: with any key configured, a chat message holding a quoted password made the
  conversation save throw `SyntaxError` (the turn failed). Raised to P1.
- Verified: `npm run check` (Node 24, Linux): 1,976 pass, 0 fail, 8 skipped; reliability 44/44, playbooks 10/10, questions 81/81.
  New tests red on 6969f43 (E-87: 2, E-91: 2). Independent adversarial review agent on E-91: 3 regressions + 2 gaps, all fixed.
- Not verified: Node 24.0 itself (E-104); E-88 test is structural; no Codex review (limit); all model calls mocked.
- Open: E-131 (send-to-self, name binding, contacts); owner's word to merge.

## 2026-12-09: Test, performance and token audit: E-170 to E-175 (Claude Code, branch claude/project-thread-pm0xpd, draft PR)
- Changed: `src/http/ui-check.ts` + last line of `src/http/web/app.js` (E-170 Windows flake), `coding.test.ts` skips (E-171),
  `src/shared/tail.ts` used by `src/memory/tasks.ts` and `experience.ts` (E-172), `web_act` taints and asks before a new tab with a
  query (E-173, P1, reproduced: an injected page made IMPEX submit a form on full), `taint-guard.test.ts` (E-174).
- Verified: `npm run check` (Node 24.24, Linux, root): 1,982 tests, 1,976 pass, 0 fail, 6 skipped; all five evaluations pass. Each new
  regression test was run against main's code and failed (web-ui x2, tail 43.3 MB read, web_act x1). Real headless Chrome; models mocked.
- Measured: every model call carries about 20,900 characters before the conversation (prompt 3,686 + 24 tool specs 17,224; load_tools
  2,775); the suite takes 84 s, slowest test 15 s (login lock-out). Not verified on Windows itself (needs the windows workflow run).
- Open: E-175 (tools without taint to decide), S-08 (smaller tool list), `tasks.jsonl` still grows without limit; Codex/OpenCode review.

## 2026-12-10: game-development benchmark and goal acceptance gate, ADR-0183 (Claude Code, branch claude/project-thread-qafnof, PR #128)
- Why: owner asked for an end-to-end benchmark (IMPEX builds a sci-fi roguelike .exe). Five runs on free models; run 1 declared done after one session with a wrong Desktop, no tracking of the 25 requirements, false self-verification.
- Changed: `src/goals/{acceptance,store,worker}.ts` (acceptance gate, independent audit that can only reopen ticks, `unproven` block), `src/shared/known-folders.ts`, `src/memory/skill-library.ts` (ship-a-program skill), `src/tools/engine-folder.ts` + `app.ts` (goal shell commands with no cwd cannot write build/git history into the engine folder), tests, ADR-0183, ISSUES E-370..E-375, `docs/evals/game-benchmark/` (log, findings G-01..G-23, scores, QA shots, telemetry) and the Claude-written assisted game `assisted-game/voidline` (the Desktop VOIDLINE exe).
- Verified: 21 new Node tests, each failed before its fix; npm run check earlier green, full npm test 2291 pass / 1 fail (`public-feedback`, fails on main too); VOIDLINE exe 60 FPS at 1080p, save, crash dialog, 63 tests. IMPEX-only result: no playable game from free models (runs 4 and 5), run 5 ended blocked with 10 refuted claims.
- Not verified: engine-folder guard in a live goal run; human 20-minute playthrough; unseen-task baseline on main.
- Open: owner's merge decision (not deployed, nothing on the server); cost per goal (E-375); free models still ship software they never ran (E-374).

## 2026-12-10: iMessage messaging bugs (Claude Code, branch claude/project-thread-nhz3im, draft PR)
- Why: owner: "fix messaging, look at previous messaging in Photon, fix bugs". A read-only look at the PC found the real history is on the server, not the PC (E-358); bugs found from code plus the PC's data are E-355, E-356, E-346.
- Changed: `src/public/tool-offer.ts` + `conversation.ts` (at most 16 tools per model call, E-355); `src/photon/outbox.ts`, `delivery.ts`, `channel.ts` (owner told once of a part Photon took but never delivered, E-356); `src/public/mail/store.ts` (answers join the sent mail's conversation by "Re:" subject plus a recipient sender, E-346).
- Verified: mocked only; new tests failed before each fix. Nothing live, nothing deployed, the live pilot was not touched.
- Review follow-up (PR 126's OpenCode review, two P2): the undelivered window counts from the hand-off to Photon (`updated_at`), and a new request after a mail exchange keeps the general tools (mail is chosen from the message itself or a short reply such as "send it"). Both have tests that failed before.
- Open: E-357 (web chat unaware of iMessage), E-358 (read the server ledger with the owner's OK for latency/duplicates). The off-git public pilot must be rebuilt from the scratch pilot tree to get E-355 and E-356.

## 2026-12-10: goals that last a day or more, E-361 (Claude Code, branch claude/project-thread-t2uhrp, draft PR)
- Changed: `src/goals/worker.ts` (wall-clock allowance, watchdog from config, progress is not a hang, 24 h outage clock), `store.ts` (`startedAt`, `maxHours`, `faultSince`), `tools.ts` (`max_hours`), `src/brain/agent.ts` (`madeProgress` on a failed task's error, 4 lines), config + 2 new settings rows (`IMPEX_GOAL_HOURS`, `IMPEX_GOAL_SESSION_MIN`), `IMPEX_GOAL_ROUNDS` default 100 / max 500, generated `.env.example` and `docs/settings.md`, ADR-0182, capabilities.
- Verified: `goals-long-run.test.ts` (5, fail on main), `goals-durable.test.ts` and `goals.test.ts` updated and green; npm run check result in the PR. Mocked only.
- Not verified: a real 24-hour goal on the PC. $0 rules, the paid-model allowance, kill word, stop and approvals untouched. Not deployed.
- Open: deploy only on the owner's word. The game-benchmark thread's goal-done checklist gate lives in other files (this change leaves `parseOutcome` and `goalPrompt` alone).

## 2026-12-10: PC control in plain words, /reset (Claude Code, branch claude/pc-plain-words, draft PR, follow-up to #124)
- Why: owner: no switch or settings commands, just say it ("go on X on my PC"); the only slash command is /reset. E-360.
- Changed: `src/pc-control.ts` (no `/pc ...`, no pause; plain-word off/on/status/log), `src/chat/hub.ts` (`/reset`, `/restart` still works), `src/orchestrator.ts` (an "on my PC" request is a pc_do job, no setup question), parity, Telegram help, ADR-0181, capabilities.
- Verified: `pc-control*.test.ts`, `imessage-parity`, `chat-hub` pass; full check below in the PR.
- Kept: kill word, one-time notice, questions to the phone for destructive steps, untrusted output. Other chat commands (`/stop`, `/approve`, `/new`) are untouched: `/stop` and `/approve` are safety controls.

## 2026-12-10: owner's PC from his iMessage line (Claude Code, branch claude/project-thread-pxbh7t, draft PR)
- Why: owner: "Allow IMPEX to use my computer from iMessages." The bridge (ADR-0057) and `pc_do` already carried jobs; missing were a switch, consent, status, audit, approvals to the phone, stop, files back and taint (ADR-0181, E-350..E-353).
- Changed: `src/pc-control.ts` (switch/consent/audit/commands), `src/pc-files.ts`, `src/bridge.ts` (`pc_do`: gate, stream, approvals relay, stop, files, `untrustedOutput`, `preAuthorized`), `src/governor.ts` + `src/tools/registry.ts` (`preAuthorized`), `src/chat/hub.ts` (`control` hook; wired in iMessage, Telegram, WhatsApp), `src/http/server.ts` (`via: "phone"`, `POST /v1/pc/file`), `src/app.ts`.
- Verified: mocked only: `pc-control.test.ts` (19 tests), `pc-control-imessage.test.ts` (2, real channel and hub; Photon and PC are stub fetches).
- Not verified: anything live (PC, tunnel, phone). Deploy order: PC first, then the server's owner release; see the PR.
- Open: owner's live check (E-353).

## 2026-12-09 (evening): keyless free endpoints as last resort on the public line (Claude Code, branch claude/project-thread-2k3iid, PR #119)
- Why: owner chose "Allow, no private data" for Kilo / AI Horde / OpenCode Zen on the public line; the gate had no way to keep them last.
- Changed: `src/public/model-gate.ts` (`ProviderPolicy.lastResort`, sorted after every other provider, refused with trainsOnPrompts false), `src/public/conversation.ts` (a last-resort provider gets only the message's own words: no memory, history, attachments, tool results or tools; skipped after a tool or with a file/picture; 110 s limit), `src/billing/model-broker.ts` (110 s for last resort, was 25 s), `src/billing/broker-relay.ts` (idle 125 s, was 35 s), `models:policy --last-resort`.
- Verified: 8 new tests in `free-model-capacity.test.ts` (6 failed before); npm run check 2258 pass, 0 fail; live keyless probe on the server (Horde 7/7, Kilo 6/8, Zen 0/3 refused by address); Kilo and Horde answered through the server's broker.
- Deployed: public pilot and its broker run this branch (Kilo + Horde lastResort, Horde text-only, Zen left out).
- Open: none in code. Feedback mail timer waits for the owner's yes.

## 2026-12-09 (night): rate IMPEX on coding work, E-320..E-330 (Claude Code, branch claude/project-thread-9w45z4)
- Changed: `evals/coding-live.ts` + `evals/coding/` (4 graded tasks, hidden suites, reference solutions; `npm run eval:coding:live`),
  `src/brain/intent.ts` (coding requests: data/lookup/goals/machines/browser/workspace only on their own words, E-322, E-324),
  `src/brain/code-modes.ts` + `evidence.ts` (`run_command` counts as a test run E-323; relative and absolute path of one file settle a
  retry E-329), `src/app.ts` (the coding prompt names the workspace folder, E-321), tests, `docs/evals/coding-rating-2026-12-09.md`.
- Verified: live on free models in a throwaway container (runs C before, D after; one run per cell): average 69 to 92.5 of 100 against
  a Claude baseline at 100; first call 71K to 39K characters; `npm run check`: 2186 tests, 2178 pass, 0 fail, 8 skipped, evals green.
  Each fix has a test that failed without it.
- Not verified: variance (one run each), t4's reminder step (private-safe models were all at their limit), any run on the PC.
- Open: E-325, E-326, E-327, E-330 (plan step never closed: `incomplete` on finished work); rerun on a machine with a free Groq key.

## 2026-12-09 (late): welcome sequence for a new person's first messages (Claude Code, branch claude/project-thread-ai0kbe)
- Why: owner wants the very first thing IMPEX sends to be a cool welcome ("Founded by Michael Haber"), then the banner picture and how to add the contact and set its poster.
- Changed: `src/public/contact-card.ts` (`welcome`/`howTo` options, `DEFAULT_WELCOME`, `defaultHowTo()`; `defaultContactCard()` now returns the welcome sequence with the portrait poster on, `welcome: false` / `poster: false` opt out), `src/public/imessage-os.ts` (`sendCard` is a resumable sequence: welcome text, poster, .vcf, steps; files uploaded before anything is sent; a `step` column records each bubble so none repeats; with `welcome` set it goes before the first answer, so it works with or without `introduce`), tests in `public-contact-card.test.ts` (+2) and `public-imessage-os.test.ts` (+5). Fixed text, no model call, $0. The owner's own line does not use this layer: no variant.
- Verified: mocked (stub Photon fetch) only. The iOS tap path in the steps text (Contacts, IMPEX, Contact Photo & Poster, or Edit then Add Photo) follows TidBITS' iOS 26 walk-through, not a phone.
- Open: deploy thread, no code change needed if the pilot already passes `defaultContactCard({ url })` and calls `pub.introduce(...)` (docs/public-impex.md); delete the `public_imessage_cards` rows of test chats first if you want a number to see the welcome again (or `pub.forget(account)`).

## 2026-12-09: Native email for every public account (Claude Code, branch claude/project-thread-hmhcag)
- Changed: `src/public/mail/` (address, mime, sanitize, attach, store, inbound, outbound, service, tools), `src/billing/mail-broker.ts` and broker routes,
  public wiring (`index.ts`, `server.ts`, `platform*.ts`, `abilities.ts`, `conversation.ts`, `web.ts`), settings rows (`IMPEX_MAIL*`, `IMPEX_BROKER_RESEND_*`),
  `docs/decisions/0171-native-email.md`, `docs/native-email.md`, `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy`.
- Verified: mocked only (`test/unit/mail-*.test.ts`, stub fetch, in-memory SQLite); settings registry test passes. Nothing live: no real inbound message, no Resend send.
- Not verified / assumed: Cloudflare's retry behaviour (from its docs), the Worker contract, the Resend request shape and limits.
- Open: deploy thread deploys on the owner's word; the catch-all stays off until the test mail arrives (docs/native-email.md); E-306..E-309.

## 2026-12-09: iMessage chat background via Photon (Claude Code, branch claude/project-thread-66xqxh)
- Changed: `src/photon/background.ts` (24 Apple presets, `/background silver`), `capabilities.ts` (`space.background`, PATCH one space), `signals.ts` (`background`), `channel.ts` (owner command, no model call); ADR-0145 addendum; tests in `photon-background`, `photon-signals`, `photon-channel-os`.
- Verified: mocked only (stub fetch). Source: Photon live OpenAPI spec 2026-07-01 (UpdateSpaceRequest.background, SpaceBackgroundPresetName incl. colorSilver).
- Not verified: Photon accepting it on the shared line; Apple showing it on the owner's phone.
- Open: after deploy the owner texts `/background silver` to the IMPEX line; if Photon answers 422 the fallback is a wallpaper image the owner sets by hand.

## 2026-12-09: IMPEX contact card sent into the chat (Claude Code, branch claude/project-thread-4fyhxf)
- Changed: `src/public/contact-card.ts` (new: vCard 3.0 builder, `defaultContactCard()` with the site's 180px icon), `src/public/imessage-os.ts` (option `contactCard`; one sentence + `IMPEX.vcf` after the first answer of each chat, claimed once, 3 tries; `introduce(sender, account)` for the pilot's activation step; `forget` clears it), tests `public-contact-card.test.ts` (5) + 5 in `public-imessage-os.test.ts`.
- Verified: mocked only (stub Photon fetch). The card carries the line's number (a shared line's number differs per assignment), never the person's own.
- Not verified: how iOS shows the attachment and that "Add to Contacts" saves name, number and logo; only the owner's phone shows it. iOS never lets a sender write a contact, so it is one tap in the chat, not zero.
- Open: the off-git pilot passes `contactCard: defaultContactCard({ url })` to `createPublicIMessage` and calls `pub.introduce(...)` when the start phrase activates a seat (steps in `docs/public-impex.md`); the deploy thread deploys.

## 2026-12-09: iMessage wishlist gaps: inline replies in, status/pause/change-plan, public egress check (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `photon_outbox.preview` + `previewOf` (a reply to IMPEX's message is understood), `aggregate.ts replyContextLine`, `channel.ts`, `public/imessage-os.ts`;
  `chat/hub.ts` status / pause / continue / change-the-plan words (only while a task runs); `public/egress-check.ts`, `deploy/impex-public.service` (E-236).
- Verified: npm run check (Node 24); all mocked (stub fetch, FakeProvider). Not verified: any of it live; the owner's phone must try a reply to an old message, "status", "pause", "continue".
- Open: group chats and Stable-only effects stay out; no live-view stream.

## 2026-12-09: Photon read and typing API change (Claude Code, branch claude/photon-read-typing-api)
- Changed: `src/photon/signals.ts` (new: read receipt = message with message.read content and parentMessageId, typing = message with typing content), `channel.ts` and
  `src/public/imessage-os.ts` use it; `capabilities.ts` drops the removed routes and allows the typing content type.
- Verified: npm run check (Node 24): 2,129 pass, 0 fail, 8 skipped. All mocked (stub fetch); `photon-signals.test.ts` (4) and updated channel tests.
- Live (deploy thread): the message.read send answers 202 (the space /read route gave 422). Not verified: the owner-visible "Read" and typing dots. The SDK stays 0.10.0 (0.12.0 has markSpaceRead / SendTypingContent); bump separately when the check stays green.
- Open: owner phone test that "Read" and the typing dots show.

## 2026-12-11: backlog sweep (Claude Code, branch claude/project-thread-gr7n6v, ADR-0184)
- Why: owner said "build everything left"; picked open items on areas no open draft PR touches.
- Changed: `src/setup/autostart.ts` + chores `autostart`/`ollama-autostart` (E-362); `private` memory notes in `src/memory/store.ts`, `tools.ts`, `src/app.ts` (E-93 part); `src/business-os/legacy-optouts.ts`, `Crm.suppressLegacyHash`, CLI `import-optouts` (E-79); `test/unit/git-env.ts` + `scripts/measure-git.ts` (E-132 part); `src/photon/line-view.ts`, `imessage_status` tool, `App.imessage` (E-357).
- Verified: five new test files, mocked/temp files only. Not verified: a real Startup folder or reboot, the PC's git slowness, a real iMessage line, the server's old outreach files.
- Owner steps after deploy: press "Start IMPEX with Windows" and "Start Ollama with Windows" on the status page; run `npm run business -- import-optouts saunders` (dry run), then `--apply`, on the server's data before Saunders goes live; run `node scripts/measure-git.ts` on the PC and note the numbers in E-132.
- Next free: E-376 (E-362 used here; check open PRs), ADR 0185.

## 2026-12-11: review fixes on the backlog sweep (PR 132, Claude Code)
- OpenCode on PR 132: fixed `scripts/measure-git.ts` (credential.*/protocol.* values hidden, P1) and the legacy opt-out import (a ledger complaint is imported as `complained`; an old unsubscribe never softens a customer already marked `complained`; new test). Rejected P2 on `imessage_status`: `photon-chats.json` maps only the owner's paired chat (hub pairing), the tool already returns nothing when any message is `privateData`, and the texts are the owner's own.
- PR 133 review: `Crm.suppress` itself now never softens a complaint (suppression row and customer), so the plain-address import path is covered too; the import builds a Set instead of `includes` in a loop. New test failed before the fix.

## 2026-12-12: observers, watch-only connections (Claude Code, branch claude/project-thread-ijg4p7, ADR-0186)
- Why: owner asked for "connect to anything, working example Canvas, API or QR code, observer", then "build it with everything and anything".
- Changed: new `src/observer/` (guard, qr, pairing, presets, feeds, imap, observer, tools), `src/http/web/observe.html|js`, routes `/v1/observe/setup` and `POST /hook/observer/<id>/<secret>` in `src/http/server.ts`, wiring and the `observe` group in `src/app.ts`, an `observe` hint in `src/brain/intent.ts`, ADR-0186, E-384..E-387.
- Verified: `npm run check` (Node 24); all mocked (stub Canvas, a fake IMAP server on a local socket, HTTP end to end through `startHttpServer`). The QR encoder was decoded with OpenCV once, outside the repo.
- Not verified: any live Canvas, GitHub, mailbox, Microsoft or Google token; a phone opening the QR or the camera scan path; presets are from public docs.
- Owner steps: none needed to merge. To use: ask IMPEX to "connect my Canvas" (it returns a one-time link), make a Canvas token (Account, Settings, New Access Token), paste it on the page. For a phone to open the link, IMPEX needs an address it can reach (`IMPEX_PUBLIC_URL`).
- Next free: E-388, ADR 0187 (check open PRs).

## 2026-12-13: intent, planning and verification upgrade (Claude Code, branch claude/project-thread-pxgj44, ADR-0205/0206, E-330, E-490..E-492)
- Changed: `src/brain/plan.ts` (`closeFromEvidence`), `src/brain/deliverables.ts` (new), `src/brain/completion.ts` (`deliverable_incomplete`), `src/brain/agent.ts` (tracker note, deliverable nudge, closure before the completion decision), `evals/planning.ts` (+6 scenarios), tests `deliverables.test.ts`, `planning-engine.test.ts`.
- Verified: `npm run eval:planning` main 15/15 -> 21/21 (the 6 new ones: 4 red on main, 2 guards); new unit tests; `npm run check` in the PR. All mocked (scripted models); nothing live.
- Not verified / assumed: no live model run; no real browser opening of a generated page (E-490); word-list intent detection on real chats (E-492); unattended runs (goal sessions, scheduled tasks) are left out of the deliverable gate on purpose.
- Open: E-490, E-491, E-492; merge and deploy are the owner's.

## 2026-12-12: owner's "test IMPEX, find what it lacks, fix its external bugs and inconveniences" (Claude Code, branch claude/project-thread-9veqzj)
- Method: Node 24 container; baseline `npm run check` green (2,537 tests, 0 fail); `npm run serve` on keyless free models with a scratch data folder, probed over HTTP (13 prompts, a fuzz of the API), the web window, status page, Business page and public pages in a real browser (Playwright, screenshots), the one-shot CLI, and the live everyday pack (`npm run eval:everyday:live`, 17 of 20 jobs when this was written).
- Found and fixed (E-388..E-393, one draft PR): false `incomplete` after a retried image (new `Tool.repeatSafe`); `schedule_task` refusing agreeing `at` + `in_seconds`; the Business page could add only Saunders (now any business by name, id derived); `HEAD /health` 404; status/doctor pointing to a Settings control that does not exist; email tool text pushing weak models to draft instead of send.
- Verified: `npm run check` after the changes: 2,543 tests, 0 fail, 6 skipped, all seven evals pass. New tests failed before their fixes (repeat-safe, scheduler, business registry/tool/route, http HEAD, status). The Business form was also clicked in a real browser against the running app and created the business with the safe defaults. Live: the image retry and the reminder were seen live before the fixes; NOT re-run live after (the container's shared-IP free quotas ran out).
- Live pack result today (this container, not the PC): the failures were environmental or model quality, not IMPEX logic: OVH keyless rests until 2027 (private jobs `inbox-triage`, `remember-and-recall` have no private model), Open-Meteo 429 (weather fell back to a web page and said so), shops answering 403, search results off-topic (`research-doc`), a weak model drafting instead of sending (`send-email`, addressed by E-393 wording, not re-measured).
- Seen, not changed: the chat window forces Full access on every open (E-392, owner's 2026-12-01 choice); E-330 (a plan step the model never closes ends a finished task `incomplete`) also hit the live `reminder` job and still needs the planning-engine owner; a new API session answered with a number from an earlier session's chat (memory carries recent context into fresh sessions; left alone).
- Next free: E-394, ADR 0187 (0186 is the observers branch, PR 137, whose E-384..E-387 this avoids).

## 2026-12-13: durable missions and recovery (Claude Code, branch claude/project-thread-n26cbw, ADR-0200)
- Why: owner's master directive, sections 9, 24, 27, 30 (mission durability, resilience, performance, observability). Method: read the existing goals, scheduler, ledger and replay-guard code, then tried to break it with real SIGKILLs before changing anything.
- Found no defect in: goal store and ledger writes under a kill, a goal's payment replayed after a kill, concurrent scheduler passes, a model that answers only malformed tool calls (bounded at 32 calls). Those are now tests.
- Fixed (E-460, E-462, E-464, E-465, E-466): sent-mail ledger on the shared JSON store; one-off plain reminders delivered at least once; emergency stop (`src/shared/halt.ts`, tool guard in `app.ts`, goal worker, scheduler, `/v1/halt`, `/halt`, `/unhalt`); ops view (`src/ops/snapshot.ts`, `GET /v1/ops`, `/ops`); `withLogContext` correlation. New tests failed before the fixes (ledger damage, reminder kill).
- Changed: `src/email/sent-ledger.ts`, `src/scheduler/runner.ts`, `src/goals/worker.ts`, `src/shared/logger.ts`, `src/app.ts` (halt, ledger warn), `src/http/server.ts`, `src/cli/commands.ts`; new `src/shared/halt.ts`, `src/ops/snapshot.ts`, `scripts/perf-baseline.ts`, `test/fixtures/inject-child.ts`, `test/unit/{failure-injection,halt-ops,log-correlation}.test.ts`.
- Measured: `scripts/perf-baseline.ts` before and after (ADR-0200): nothing slower except the ledger write, +1 ms; no optimisation needed.
- Not verified: anything live (a real 24-hour goal, the deployed process killed, the stop from iMessage). Open: E-469 (breaker state), E-470 (iMessage outbox counts in the ops view).
- Next free: E-471 inside this thread's block (E-460..E-489), ADR 0201.

## 2026-12-13: iMessage as IMPEX's home (Claude Code, branch claude/project-thread-i6emng, ADR-0222..0224)
- Why: owner: iMessage is the only home; research it and apply it. Read ADR-0145, `src/photon/*`, `src/chat/hub.ts`, goals, scheduler, notifier first; Photon Beta facts from project memory (webhook only `message.received`, shared line direct chats only, person texts first).
- Gap analysis is in ADR-0222. Fixed (E-620..E-624, E-470): progress words from the live plan and tool names (`src/chat/progress.ts`); files a goal or scheduled job made now reach the phone (`NotifyOptions.files`, `sendOwnerFile` in `channel.ts`, `src/shared/reply-files.ts`); goal progress text every `IMPEX_GOAL_PING_HOURS`; quiet hours (`src/notify/quiet.ts`, `quiet_hours` tool, `IMPEX_QUIET_HOURS`); plain-word `/halt` `/unhalt` `/ops`; iMessage line and quiet hours in `/ops`.
- Changed: `src/chat/hub.ts`, `src/notify/{notifier,tools}.ts`, `src/photon/{channel,line-view}.ts`, `src/goals/{worker,store}.ts`, `src/scheduler/runner.ts`, `src/ops/snapshot.ts`, `src/app.ts`, `src/config/{index,registry}.ts`, `src/brain/intent.ts`; new `src/chat/{progress,plain-ops}.ts`, `src/notify/quiet.ts`, `src/shared/reply-files.ts`; tests `chat-progress`, `goal-ping`, `quiet-hours`, additions to `photon-channel-os`, `halt-ops`.
- Also fixed: E-625 (`src/photon/webhook.ts` reports unlisted content as `unsupported`; `channel.ts` answers once). Open: E-626 (nothing live-verified on a phone). Also: E-627 (one welcome text after pairing, ADR-0225). Next free in this thread's block: E-628, ADR 0226.

## 2026-12-13: benchmark tool and routing defects (Claude Code, branch claude/project-thread-vtrllk, ADR-0215, E-401, E-402, E-407, E-408, E-409, E-419)
- Why: PR 144's benchmark found these; each was read in source first, then a test written and watched failing.
- Changed: `src/tools/registry.ts` (`describeThrown`, capped failure text, long regexes out of specs), `src/brain/agent.ts` (`isSmallTalk`, `shortGroup`), `src/brain/intent.ts` (checkout/login/sign up, `delegation` and list words), `src/brain/delegate.ts`, `src/app.ts` (list tools in `schedule`, delegate/team in `delegation`), `src/setup/friendly.ts`, nine group descriptions shortened. New tests: `tool-failure-text`, `small-talk`, `prompt-size`, additions to `coding-eval` and `friendly`.
- Verified (mocked): `npm run check` green (typecheck, tests, seven evals); `npm run benchmark -- --label after-tools --write`: the six failing cases pass, none regressed (`docs/benchmark/RESULTS.md`). Plain-question tool specs 17,740 to 13,779 characters.
- Not verified: anything live; the server's 12,027-token first call (E-419 stays open, needs a request dump on the PC); whether free models still pick `team` or the lists as often when they load by words.
- Next free: E-570 block untouched here (nothing new found), ADR 0216.

## 2026-12-13: private-safe route for business data (Claude Code, branch claude/project-thread-szfl02, ADR-0221, E-610..E-613)
- Why: benchmark E-420: with strict private routing and only keyless providers, five of eight playbooks and `draft-reply` had no allowed model, and the task found out only after reading the mailbox. Decision (owner's standing rule, via the coordinator): serve business data from private-safe free routes only, never relax the rule.
- Changed: new `src/models/private-routes.ts` (report: Ollama, Groq, Cerebras, Cloudflare, OVH; states usable/tight/scarce/resting/off/not-set-up; `withPrivateRouteHold`); `src/app.ts` (`app.privateRoutes()`, the gate holds `privateOutput` tools while blocked); `src/setup/status.ts` + `from-app.ts` (a "Business data" item); `src/cli/doctor.ts` (offline line, `readPrivateMode`, local-Ollama finding carries `names`). Tests: `private-routes.test.ts` (18), `private-route-app.test.ts` (3, red before the wiring).
- Verified: `npm run check` (Node 24); everything mocked (FakeProvider, stub fetch). NOT verified: any live route. No Ollama, Groq, Cerebras or Cloudflare key was reachable from the cloud container, so whether the owner's CPU-only PC model answers a business step in time (E-129 timed out) is open (E-613).
- Facts used: Groq free plan 8,000 tokens a minute vs a business step of about 14,000 (E-109) = `tight`, not blocked (short steps fit); OVH anonymous = one request per model per year = `scarce`; Cerebras needs a card for new accounts (ADR-0160), so it is counted if the owner has a key but never suggested.
- Owner steps (free, none needed to merge): install Ollama + a small model on the PC, or add a free Groq or Cloudflare key on the Models page; then press Check now on the status page.
- Next free: E-614 inside this thread's block (E-610..E-619), ADR 0222.

## 2026-12-13: benchmark reliability and planning defects (Claude Code, branch claude/project-thread-vbkfgb, ADR-0218, E-404, E-405, E-406, E-410, E-411, E-421, E-422)
- Why: draft PR 144 (benchmark, ADR-0190) listed failing native cases and two live failures; each was checked against source and fixed with a test that failed first. This branch carries PR 144 (merged in) so the benchmark can be rerun.
- Fixed: E-404 (`evidence.ts` claim check counts source edits only), E-405 (`permission-claim.ts` "never ask ... before sending"), E-406 (`requirements.ts` quoted/forwarded/pasted text is data), E-410 (`hub.ts` plain "stop"), E-411 (`server.ts` `finishTitle`).
- E-421: budget-sheet reproduced offline (never-advanced plan steps; settling call fails, `catch` path ended incomplete): `plan.ts closeFromEvidence` now covers pending steps, `agent.ts closeStepsFromRecord` is used by the catch path too, 4 `eval:planning` scenarios (2 red before). a live repeat of budget-sheet (all plan steps done, file made by `data_table save_as`, status incomplete) found a third cause: `deliverables.ts` did not count `data_table` as a file maker (fixed, unit test red before). `plan-dates` did not reproduce in 5 live repeats (it passed, or answered with no date tool); `evals/live-kit.ts` now prints the plan and `incomplete` reasons of any task not done.
- E-422: the live total 3,634.48 was the tool's 3,694.47 less a suspected duplicate 59.99 the model removed itself (its last step was `calculate`), not an arithmetic slip. `expense-review` playbook text keeps a flagged duplicate in every total.
- E-407, E-408, E-409 were fixed here first and then dropped: draft PR 146 (tools thread) fixes the same three, and the two would conflict.
- Not touched on purpose: `registry.ts`, egress and code tools (other threads: E-400, E-401..E-403 still fail in the benchmark).
- Verified: unit tests per fix; `npm run eval:planning` 25/25; `npm run check` result and benchmark before/after in the PR text. Live: only plan-dates and budget-sheet reruns (before the closure change); nothing live after it.
- Next free in this block: E-590 (no new id was needed), ADR 0219.

## 2026-12-13: memory, research and business operations (Claude Code, branch claude/project-thread-s5fvmd, ADR-0255..0259, E-790..E-819)
- Done (all mocked, nothing deployed, nothing live): ten memory topics + last-confirmed + staleness/assumption words, public per-account expiry and isolation tests (0255); research ledger with credibility, dates, quote checks, cache and three tools (0256); checked lead dataset, safe CSV, drafts, preview that shares `screenAudience` with the send, `business_review`/`business_configure`/presets (0257); four-part lessons from a mistake fixed in the same task (0258); `IMPEX_CROSS_PROJECT_LINKS` (default off) links in `recall` (0259).
- Gotchas: always-sent tool specs are at the E-419 budget (14,300 chars) and the `load_tools` description at 2,400: no new always-sent params or long group lines; test hosts on `example.com` subdomains collapse to one registrable domain (use `name.example`); `mock.sent` counts campaigns, not recipients; public code must reach memory topics through `src/shared/`.
- Not built: competitor monitoring, pricing, inventory, orders, supplier research, reconciliation (E-817). Not measured: whether lessons change behaviour; the research engine on the real web (do after a deploy: research one real question and read `research_report`).
- Independent fresh-subagent review: no P1; P2s fixed with tests (E-818, E-819). Left open on purpose (P3): sentence-initial capitalised words can create false links; a model-rewritten note keeps its old confirmation date; expired public notes are never purged; `research_claim` output counts as untrusted because it echoes page quotes.
- The block E-790..E-819 and ADRs 0255..0259 are used up.

## 2026-12-14: contact facts need a source (Claude Code, branch claude/project-thread-t0uwg2, ADR-0274, E-897)
- Why: the live site test on the PC built a site with an invented phone, address and hours and `site_check` called it publish-ready.
- Changed: `src/sitebuilder/spec.ts` (`contact.source`/`sourceUrl`, `inventedPhone`, refusal text), `render.ts` (sample footer notice, schema.org without sample facts, sample list), `tools.ts` (prompt and spec help), fixtures + new `test/unit/sitebuilder-contact-facts.test.ts`.
- Verified (mocked, no browser model): `npm run check`; the new tests failed before. NOT verified: a live free-model run with the new rule (do one after the deploy).
- Still open from the live test: the Wikimedia `thumb.wikimedia.org` picture host is refused by the site tool; free models misformat the site input (9 rejections). Next free: E-899, ADR 0275.

## 2026-12-03: trust.ts allow-list (E-03) and checked opens (E-11) (Claude Code, branch claude/project-thread-6853ig)
- E-03: `commandIsThirdParty` now taints anything it does not know. Local: a list of programs (files, text, build/test/lint,
  PowerShell cmdlets), package managers only for run/test/build-type subcommands (their package.json scripts are followed),
  `npx` only for a tool in the list, `node`/`python` scripts and `-e`/`-c` code judged by whether they use the network,
  shell scripts judged line by line, `python -m` for listed modules. A repository whose remote belongs to another account
  (`inForeignRepo`; own accounts = IMPEX's own origin plus `IMPEX_OWN_GIT_OWNERS`) is third-party for shell, git, code and file tools.
- E-11: `src/shell/opened.ts` checks the file actually opened (`/proc/self/fd`) when a fence is on; pc, code, data, docs,
  office and library file tools read and write through it. Writes create inside a checked folder with `O_NOFOLLOW` and
  truncate only after the check, so a write through a symlinked final name now fails on the fenced server.
- Verified: both reproduced on `main` first (9 of 10 sampled commands wrongly local; a swapped link let `read_file` return a
  key file). Node 24 `npm run check`: 1673 tests, 0 fail, 7 skipped; all five evaluations pass.
- Behaviour change: at `auto`, commands with unknown programs (ffmpeg, docker, rsync, …) now taint the task, so later risky
  steps ask; at `full` nothing more asks (ADR-0099). Not verified on Windows; `mkdir -p` and hard links are not covered.

## 2026-12-16: the owner is told which contact details are made up (Claude Code, branch claude/project-thread-t0uwg2, ADR-0274, E-898)
- Why: the live run after PR 161 labelled the invented details sample on the page, but the reply to the owner never said so.
- Changed: `src/brain/deliverables.ts` (sample contact details in `unchecked`, so they reach the final answer), `src/sitebuilder/spec.ts` (`exampleDomain`: sample emails on example domains), tests in `sitebuilder-gate` and `sitebuilder-contact-facts`.
- Verified (mocked): `npm run check`. NOT verified: a live run with this change. Next free: E-899, ADR 0275.

- Still open from the live test: the Wikimedia `thumb.wikimedia.org` picture host is refused by the site tool; free models misformat the site input (9 rejections). Next free: E-898 (this thread), ADR 0275.

## 2026-12-16: review fixes for the sample contact rule (Claude Code, branch claude/project-thread-t0uwg2-fix, ADR-0274, E-899)
- Why: the OpenCode review of PR 162 (merged) said sample contacts would fail `site_check` as placeholder text and the note was missed when no passing check existed; both confirmed by tests.
- Changed: `src/sitebuilder/render.ts` (`mark`: data-impex-sample), `html.ts` (`textOf` dropSample), `check-static.ts` (placeholder scan skips marked values), `src/brain/deliverables.ts` (contact + sample notes before the early returns).
- Verified (mocked): `npm run check`. NOT verified live. Next free: E-899 is used; this thread's block is closed (next free overall: E-980 per the 2026-12-16 plan).

## 2026-12-18: keyboard-trap false positive and intent by function (Claude Code, branch claude/project-thread-a3ik1d, ADR-0310, E-1050, E-1051)
- Why: the owner asked for open P2 fixes outside PRs 163-178. Of the open P2 rows most sit in those PRs, need the owner or the PC (live runs, Photon billing, vault) or are by design; E-886 and E-492 were free and fixable in code.
- Changed: `src/sitebuilder/audit-script.ts` + `runner.ts` (focus walk compares element numbers, E-886), `src/brain/deliverables.ts` (`SOMETHING_ASKED`, E-492); tests `test/unit/sitebuilder-keyboard-trap.test.ts` (real Chrome, red before for the repeated buttons) and `deliverables.test.ts`; ISSUES rows E-886/E-492; ADR-0310.
- Verified (mocked, real headless Chrome): `npm run check`. NOT verified live. Left: E-492 other phrasings, E-333/E-334 (voice latency, Kokoro: ADR first), E-343 (needs a live Photon read), E-132 (PC measurement). Next free: E-1052, ADR 0292 in this block.

## 2026-12-16: coverage gate and dead code (Claude Code, branch claude/project-thread-ukvbhc, draft PR; E-414, E-415, E-417, plan item 7)
- Why: release gate "critical modules at 90% branch coverage" failed on four modules (E-417); three dead files (E-414); two key names reported without a settings row (E-415).
- Changed: tests only, in four new files so the recipients (item 1) and protected-paths (item 2) threads can edit the old ones freely: `test/unit/{open-tasks-recovery,json-store-repair,governor-asked-reading,trust-commands}.test.ts`; one test in `settings-registry.test.ts`. Deleted `src/voice/wake.ts`, `src/public/zero-cost.ts`, `test/unit/server-tools.test.ts.disabled` (no importer: `git grep`). No application code changed.
- Coverage (full `test/unit` suite, `--experimental-test-coverage`, Node 24.22, lcov per file), before febbc70 / after: open-tasks 76.5 / 100, json-store 80.0 / 96.8, governor-asked 87.7 / 95.6, trust 89.0 / 96.7 % branches; src overall 84.7 / 84.9 % branches, 95.7 % lines. Branch totals per file grow when more blocks run (V8 counts the blocks it saw), so "before" is the gentler number.
- E-415 rejected: both rows exist, generated from `keyEnv` (also on a1ed6ad); pinned by a test. E-414: the `serve.ts` boot test is still open (needs a boot that provably makes no network call).
- Left out on purpose: "me"/"cc me" cases (E-131, item 1) and `tmp` paths and `find -exec`/`awk system()` (E-326, E-445, item 2). No new defect found, so no id from E-960..E-969 was used.

## 2026-12-10: iMessage messaging bugs (Claude Code, branch claude/project-thread-nhz3im, draft PR)
- Why: owner: "fix messaging, look at previous messaging in Photon, fix bugs". A read-only look at the PC found the real history is on the server, not the PC (E-358); bugs found from code plus the PC's data are E-355, E-356, E-346.
- Changed: `src/public/tool-offer.ts` + `conversation.ts` (at most 16 tools per model call, E-355); `src/photon/outbox.ts`, `delivery.ts`, `channel.ts` (owner told once of a part Photon took but never delivered, E-356); `src/public/mail/store.ts` (answers join the sent mail's conversation by "Re:" subject plus a recipient sender, E-346).
- Verified: mocked only; new tests failed before each fix. Nothing live, nothing deployed, the live pilot was not touched.
- Review follow-up (PR 126's OpenCode review, two P2): the undelivered window counts from the hand-off to Photon (`updated_at`), and a new request after a mail exchange keeps the general tools (mail is chosen from the message itself or a short reply such as "send it"). Both have tests that failed before.
- Open: E-357 (web chat unaware of iMessage), E-358 (read the server ledger with the owner's OK for latency/duplicates). The off-git public pilot must be rebuilt from the scratch pilot tree to get E-355 and E-356.

## 2026-12-10: goals that last a day or more, E-361 (Claude Code, branch claude/project-thread-t2uhrp, draft PR)
- Changed: `src/goals/worker.ts` (wall-clock allowance, watchdog from config, progress is not a hang, 24 h outage clock), `store.ts` (`startedAt`, `maxHours`, `faultSince`), `tools.ts` (`max_hours`), `src/brain/agent.ts` (`madeProgress` on a failed task's error, 4 lines), config + 2 new settings rows (`IMPEX_GOAL_HOURS`, `IMPEX_GOAL_SESSION_MIN`), `IMPEX_GOAL_ROUNDS` default 100 / max 500, generated `.env.example` and `docs/settings.md`, ADR-0182, capabilities.
- Verified: `goals-long-run.test.ts` (5, fail on main), `goals-durable.test.ts` and `goals.test.ts` updated and green; npm run check result in the PR. Mocked only.
- Not verified: a real 24-hour goal on the PC. $0 rules, the paid-model allowance, kill word, stop and approvals untouched. Not deployed.
- Open: deploy only on the owner's word. The game-benchmark thread's goal-done checklist gate lives in other files (this change leaves `parseOutcome` and `goalPrompt` alone).

## 2026-12-10: PC control in plain words, /reset (Claude Code, branch claude/pc-plain-words, draft PR, follow-up to #124)
- Why: owner: no switch or settings commands, just say it ("go on X on my PC"); the only slash command is /reset. E-360.
- Changed: `src/pc-control.ts` (no `/pc ...`, no pause; plain-word off/on/status/log), `src/chat/hub.ts` (`/reset`, `/restart` still works), `src/orchestrator.ts` (an "on my PC" request is a pc_do job, no setup question), parity, Telegram help, ADR-0181, capabilities.
- Verified: `pc-control*.test.ts`, `imessage-parity`, `chat-hub` pass; full check below in the PR.
- Kept: kill word, one-time notice, questions to the phone for destructive steps, untrusted output. Other chat commands (`/stop`, `/approve`, `/new`) are untouched: `/stop` and `/approve` are safety controls.

## 2026-12-10: owner's PC from his iMessage line (Claude Code, branch claude/project-thread-pxbh7t, draft PR)
- Why: owner: "Allow IMPEX to use my computer from iMessages." The bridge (ADR-0057) and `pc_do` already carried jobs; missing were a switch, consent, status, audit, approvals to the phone, stop, files back and taint (ADR-0181, E-350..E-353).
- Changed: `src/pc-control.ts` (switch/consent/audit/commands), `src/pc-files.ts`, `src/bridge.ts` (`pc_do`: gate, stream, approvals relay, stop, files, `untrustedOutput`, `preAuthorized`), `src/governor.ts` + `src/tools/registry.ts` (`preAuthorized`), `src/chat/hub.ts` (`control` hook; wired in iMessage, Telegram, WhatsApp), `src/http/server.ts` (`via: "phone"`, `POST /v1/pc/file`), `src/app.ts`.
- Verified: mocked only: `pc-control.test.ts` (19 tests), `pc-control-imessage.test.ts` (2, real channel and hub; Photon and PC are stub fetches).
- Not verified: anything live (PC, tunnel, phone). Deploy order: PC first, then the server's owner release; see the PR.
- Open: owner's live check (E-353).

## 2026-12-09 (evening): keyless free endpoints as last resort on the public line (Claude Code, branch claude/project-thread-2k3iid, PR #119)
- Why: owner chose "Allow, no private data" for Kilo / AI Horde / OpenCode Zen on the public line; the gate had no way to keep them last.
- Changed: `src/public/model-gate.ts` (`ProviderPolicy.lastResort`, sorted after every other provider, refused with trainsOnPrompts false), `src/public/conversation.ts` (a last-resort provider gets only the message's own words: no memory, history, attachments, tool results or tools; skipped after a tool or with a file/picture; 110 s limit), `src/billing/model-broker.ts` (110 s for last resort, was 25 s), `src/billing/broker-relay.ts` (idle 125 s, was 35 s), `models:policy --last-resort`.
- Verified: 8 new tests in `free-model-capacity.test.ts` (6 failed before); npm run check 2258 pass, 0 fail; live keyless probe on the server (Horde 7/7, Kilo 6/8, Zen 0/3 refused by address); Kilo and Horde answered through the server's broker.
- Deployed: public pilot and its broker run this branch (Kilo + Horde lastResort, Horde text-only, Zen left out).
- Open: none in code. Feedback mail timer waits for the owner's yes.

## 2026-12-09 (night): rate IMPEX on coding work, E-320..E-330 (Claude Code, branch claude/project-thread-9w45z4)
- Changed: `evals/coding-live.ts` + `evals/coding/` (4 graded tasks, hidden suites, reference solutions; `npm run eval:coding:live`),
  `src/brain/intent.ts` (coding requests: data/lookup/goals/machines/browser/workspace only on their own words, E-322, E-324),
  `src/brain/code-modes.ts` + `evidence.ts` (`run_command` counts as a test run E-323; relative and absolute path of one file settle a
  retry E-329), `src/app.ts` (the coding prompt names the workspace folder, E-321), tests, `docs/evals/coding-rating-2026-12-09.md`.
- Verified: live on free models in a throwaway container (runs C before, D after; one run per cell): average 69 to 92.5 of 100 against
  a Claude baseline at 100; first call 71K to 39K characters; `npm run check`: 2186 tests, 2178 pass, 0 fail, 8 skipped, evals green.
  Each fix has a test that failed without it.
- Not verified: variance (one run each), t4's reminder step (private-safe models were all at their limit), any run on the PC.
- Open: E-325, E-326, E-327, E-330 (plan step never closed: `incomplete` on finished work); rerun on a machine with a free Groq key.

## 2026-12-09 (late): welcome sequence for a new person's first messages (Claude Code, branch claude/project-thread-ai0kbe)
- Why: owner wants the very first thing IMPEX sends to be a cool welcome ("Founded by Michael Haber"), then the banner picture and how to add the contact and set its poster.
- Changed: `src/public/contact-card.ts` (`welcome`/`howTo` options, `DEFAULT_WELCOME`, `defaultHowTo()`; `defaultContactCard()` now returns the welcome sequence with the portrait poster on, `welcome: false` / `poster: false` opt out), `src/public/imessage-os.ts` (`sendCard` is a resumable sequence: welcome text, poster, .vcf, steps; files uploaded before anything is sent; a `step` column records each bubble so none repeats; with `welcome` set it goes before the first answer, so it works with or without `introduce`), tests in `public-contact-card.test.ts` (+2) and `public-imessage-os.test.ts` (+5). Fixed text, no model call, $0. The owner's own line does not use this layer: no variant.
- Verified: mocked (stub Photon fetch) only. The iOS tap path in the steps text (Contacts, IMPEX, Contact Photo & Poster, or Edit then Add Photo) follows TidBITS' iOS 26 walk-through, not a phone.
- Open: deploy thread, no code change needed if the pilot already passes `defaultContactCard({ url })` and calls `pub.introduce(...)` (docs/public-impex.md); delete the `public_imessage_cards` rows of test chats first if you want a number to see the welcome again (or `pub.forget(account)`).

## 2026-12-09: Native email for every public account (Claude Code, branch claude/project-thread-hmhcag)
- Changed: `src/public/mail/` (address, mime, sanitize, attach, store, inbound, outbound, service, tools), `src/billing/mail-broker.ts` and broker routes,
  public wiring (`index.ts`, `server.ts`, `platform*.ts`, `abilities.ts`, `conversation.ts`, `web.ts`), settings rows (`IMPEX_MAIL*`, `IMPEX_BROKER_RESEND_*`),
  `docs/decisions/0171-native-email.md`, `docs/native-email.md`, `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy`.
- Verified: mocked only (`test/unit/mail-*.test.ts`, stub fetch, in-memory SQLite); settings registry test passes. Nothing live: no real inbound message, no Resend send.
- Not verified / assumed: Cloudflare's retry behaviour (from its docs), the Worker contract, the Resend request shape and limits.
- Open: deploy thread deploys on the owner's word; the catch-all stays off until the test mail arrives (docs/native-email.md); E-306..E-309.

## 2026-12-09: iMessage chat background via Photon (Claude Code, branch claude/project-thread-66xqxh)
- Changed: `src/photon/background.ts` (24 Apple presets, `/background silver`), `capabilities.ts` (`space.background`, PATCH one space), `signals.ts` (`background`), `channel.ts` (owner command, no model call); ADR-0145 addendum; tests in `photon-background`, `photon-signals`, `photon-channel-os`.
- Verified: mocked only (stub fetch). Source: Photon live OpenAPI spec 2026-07-01 (UpdateSpaceRequest.background, SpaceBackgroundPresetName incl. colorSilver).
- Not verified: Photon accepting it on the shared line; Apple showing it on the owner's phone.
- Open: after deploy the owner texts `/background silver` to the IMPEX line; if Photon answers 422 the fallback is a wallpaper image the owner sets by hand.

## 2026-12-09: IMPEX contact card sent into the chat (Claude Code, branch claude/project-thread-4fyhxf)
- Changed: `src/public/contact-card.ts` (new: vCard 3.0 builder, `defaultContactCard()` with the site's 180px icon), `src/public/imessage-os.ts` (option `contactCard`; one sentence + `IMPEX.vcf` after the first answer of each chat, claimed once, 3 tries; `introduce(sender, account)` for the pilot's activation step; `forget` clears it), tests `public-contact-card.test.ts` (5) + 5 in `public-imessage-os.test.ts`.
- Verified: mocked only (stub Photon fetch). The card carries the line's number (a shared line's number differs per assignment), never the person's own.
- Not verified: how iOS shows the attachment and that "Add to Contacts" saves name, number and logo; only the owner's phone shows it. iOS never lets a sender write a contact, so it is one tap in the chat, not zero.
- Open: the off-git pilot passes `contactCard: defaultContactCard({ url })` to `createPublicIMessage` and calls `pub.introduce(...)` when the start phrase activates a seat (steps in `docs/public-impex.md`); the deploy thread deploys.

## 2026-12-09: iMessage wishlist gaps: inline replies in, status/pause/change-plan, public egress check (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `photon_outbox.preview` + `previewOf` (a reply to IMPEX's message is understood), `aggregate.ts replyContextLine`, `channel.ts`, `public/imessage-os.ts`;
  `chat/hub.ts` status / pause / continue / change-the-plan words (only while a task runs); `public/egress-check.ts`, `deploy/impex-public.service` (E-236).
- Verified: npm run check (Node 24); all mocked (stub fetch, FakeProvider). Not verified: any of it live; the owner's phone must try a reply to an old message, "status", "pause", "continue".
- Open: group chats and Stable-only effects stay out; no live-view stream.

## 2026-12-09: Photon read and typing API change (Claude Code, branch claude/photon-read-typing-api)
- Changed: `src/photon/signals.ts` (new: read receipt = message with message.read content and parentMessageId, typing = message with typing content), `channel.ts` and
  `src/public/imessage-os.ts` use it; `capabilities.ts` drops the removed routes and allows the typing content type.
- Verified: npm run check (Node 24): 2,129 pass, 0 fail, 8 skipped. All mocked (stub fetch); `photon-signals.test.ts` (4) and updated channel tests.
- Live (deploy thread): the message.read send answers 202 (the space /read route gave 422). Not verified: the owner-visible "Read" and typing dots. The SDK stays 0.10.0 (0.12.0 has markSpaceRead / SendTypingContent); bump separately when the check stays green.
- Open: owner phone test that "Read" and the typing dots show.

## 2026-12-11: backlog sweep (Claude Code, branch claude/project-thread-gr7n6v, ADR-0184)
- Why: owner said "build everything left"; picked open items on areas no open draft PR touches.
- Changed: `src/setup/autostart.ts` + chores `autostart`/`ollama-autostart` (E-362); `private` memory notes in `src/memory/store.ts`, `tools.ts`, `src/app.ts` (E-93 part); `src/business-os/legacy-optouts.ts`, `Crm.suppressLegacyHash`, CLI `import-optouts` (E-79); `test/unit/git-env.ts` + `scripts/measure-git.ts` (E-132 part); `src/photon/line-view.ts`, `imessage_status` tool, `App.imessage` (E-357).
- Verified: five new test files, mocked/temp files only. Not verified: a real Startup folder or reboot, the PC's git slowness, a real iMessage line, the server's old outreach files.
- Owner steps after deploy: press "Start IMPEX with Windows" and "Start Ollama with Windows" on the status page; run `npm run business -- import-optouts saunders` (dry run), then `--apply`, on the server's data before Saunders goes live; run `node scripts/measure-git.ts` on the PC and note the numbers in E-132.
- Next free: E-376 (E-362 used here; check open PRs), ADR 0185.

## 2026-12-11: review fixes on the backlog sweep (PR 132, Claude Code)
- OpenCode on PR 132: fixed `scripts/measure-git.ts` (credential.*/protocol.* values hidden, P1) and the legacy opt-out import (a ledger complaint is imported as `complained`; an old unsubscribe never softens a customer already marked `complained`; new test). Rejected P2 on `imessage_status`: `photon-chats.json` maps only the owner's paired chat (hub pairing), the tool already returns nothing when any message is `privateData`, and the texts are the owner's own.
- PR 133 review: `Crm.suppress` itself now never softens a complaint (suppression row and customer), so the plain-address import path is covered too; the import builds a Set instead of `includes` in a loop. New test failed before the fix.

## 2026-12-12: observers, watch-only connections (Claude Code, branch claude/project-thread-ijg4p7, ADR-0186)
- Why: owner asked for "connect to anything, working example Canvas, API or QR code, observer", then "build it with everything and anything".
- Changed: new `src/observer/` (guard, qr, pairing, presets, feeds, imap, observer, tools), `src/http/web/observe.html|js`, routes `/v1/observe/setup` and `POST /hook/observer/<id>/<secret>` in `src/http/server.ts`, wiring and the `observe` group in `src/app.ts`, an `observe` hint in `src/brain/intent.ts`, ADR-0186, E-384..E-387.
- Verified: `npm run check` (Node 24); all mocked (stub Canvas, a fake IMAP server on a local socket, HTTP end to end through `startHttpServer`). The QR encoder was decoded with OpenCV once, outside the repo.
- Not verified: any live Canvas, GitHub, mailbox, Microsoft or Google token; a phone opening the QR or the camera scan path; presets are from public docs.
- Owner steps: none needed to merge. To use: ask IMPEX to "connect my Canvas" (it returns a one-time link), make a Canvas token (Account, Settings, New Access Token), paste it on the page. For a phone to open the link, IMPEX needs an address it can reach (`IMPEX_PUBLIC_URL`).
- Next free: E-388, ADR 0187 (check open PRs).

## 2026-12-13: intent, planning and verification upgrade (Claude Code, branch claude/project-thread-pxgj44, ADR-0205/0206, E-330, E-490..E-492)
- Changed: `src/brain/plan.ts` (`closeFromEvidence`), `src/brain/deliverables.ts` (new), `src/brain/completion.ts` (`deliverable_incomplete`), `src/brain/agent.ts` (tracker note, deliverable nudge, closure before the completion decision), `evals/planning.ts` (+6 scenarios), tests `deliverables.test.ts`, `planning-engine.test.ts`.
- Verified: `npm run eval:planning` main 15/15 -> 21/21 (the 6 new ones: 4 red on main, 2 guards); new unit tests; `npm run check` in the PR. All mocked (scripted models); nothing live.
- Not verified / assumed: no live model run; no real browser opening of a generated page (E-490); word-list intent detection on real chats (E-492); unattended runs (goal sessions, scheduled tasks) are left out of the deliverable gate on purpose.
- Open: E-490, E-491, E-492; merge and deploy are the owner's.

## 2026-12-12: owner's "test IMPEX, find what it lacks, fix its external bugs and inconveniences" (Claude Code, branch claude/project-thread-9veqzj)
- Method: Node 24 container; baseline `npm run check` green (2,537 tests, 0 fail); `npm run serve` on keyless free models with a scratch data folder, probed over HTTP (13 prompts, a fuzz of the API), the web window, status page, Business page and public pages in a real browser (Playwright, screenshots), the one-shot CLI, and the live everyday pack (`npm run eval:everyday:live`, 17 of 20 jobs when this was written).
- Found and fixed (E-388..E-393, one draft PR): false `incomplete` after a retried image (new `Tool.repeatSafe`); `schedule_task` refusing agreeing `at` + `in_seconds`; the Business page could add only Saunders (now any business by name, id derived); `HEAD /health` 404; status/doctor pointing to a Settings control that does not exist; email tool text pushing weak models to draft instead of send.
- Verified: `npm run check` after the changes: 2,543 tests, 0 fail, 6 skipped, all seven evals pass. New tests failed before their fixes (repeat-safe, scheduler, business registry/tool/route, http HEAD, status). The Business form was also clicked in a real browser against the running app and created the business with the safe defaults. Live: the image retry and the reminder were seen live before the fixes; NOT re-run live after (the container's shared-IP free quotas ran out).
- Live pack result today (this container, not the PC): the failures were environmental or model quality, not IMPEX logic: OVH keyless rests until 2027 (private jobs `inbox-triage`, `remember-and-recall` have no private model), Open-Meteo 429 (weather fell back to a web page and said so), shops answering 403, search results off-topic (`research-doc`), a weak model drafting instead of sending (`send-email`, addressed by E-393 wording, not re-measured).
- Seen, not changed: the chat window forces Full access on every open (E-392, owner's 2026-12-01 choice); E-330 (a plan step the model never closes ends a finished task `incomplete`) also hit the live `reminder` job and still needs the planning-engine owner; a new API session answered with a number from an earlier session's chat (memory carries recent context into fresh sessions; left alone).
- Next free: E-394, ADR 0187 (0186 is the observers branch, PR 137, whose E-384..E-387 this avoids).

## 2026-12-13: durable missions and recovery (Claude Code, branch claude/project-thread-n26cbw, ADR-0200)
- Why: owner's master directive, sections 9, 24, 27, 30 (mission durability, resilience, performance, observability). Method: read the existing goals, scheduler, ledger and replay-guard code, then tried to break it with real SIGKILLs before changing anything.
- Found no defect in: goal store and ledger writes under a kill, a goal's payment replayed after a kill, concurrent scheduler passes, a model that answers only malformed tool calls (bounded at 32 calls). Those are now tests.
- Fixed (E-460, E-462, E-464, E-465, E-466): sent-mail ledger on the shared JSON store; one-off plain reminders delivered at least once; emergency stop (`src/shared/halt.ts`, tool guard in `app.ts`, goal worker, scheduler, `/v1/halt`, `/halt`, `/unhalt`); ops view (`src/ops/snapshot.ts`, `GET /v1/ops`, `/ops`); `withLogContext` correlation. New tests failed before the fixes (ledger damage, reminder kill).
- Changed: `src/email/sent-ledger.ts`, `src/scheduler/runner.ts`, `src/goals/worker.ts`, `src/shared/logger.ts`, `src/app.ts` (halt, ledger warn), `src/http/server.ts`, `src/cli/commands.ts`; new `src/shared/halt.ts`, `src/ops/snapshot.ts`, `scripts/perf-baseline.ts`, `test/fixtures/inject-child.ts`, `test/unit/{failure-injection,halt-ops,log-correlation}.test.ts`.
- Measured: `scripts/perf-baseline.ts` before and after (ADR-0200): nothing slower except the ledger write, +1 ms; no optimisation needed.
- Not verified: anything live (a real 24-hour goal, the deployed process killed, the stop from iMessage). Open: E-469 (breaker state), E-470 (iMessage outbox counts in the ops view).
- Next free: E-471 inside this thread's block (E-460..E-489), ADR 0201.

## 2026-12-13: iMessage as IMPEX's home (Claude Code, branch claude/project-thread-i6emng, ADR-0222..0224)
- Why: owner: iMessage is the only home; research it and apply it. Read ADR-0145, `src/photon/*`, `src/chat/hub.ts`, goals, scheduler, notifier first; Photon Beta facts from project memory (webhook only `message.received`, shared line direct chats only, person texts first).
- Gap analysis is in ADR-0222. Fixed (E-620..E-624, E-470): progress words from the live plan and tool names (`src/chat/progress.ts`); files a goal or scheduled job made now reach the phone (`NotifyOptions.files`, `sendOwnerFile` in `channel.ts`, `src/shared/reply-files.ts`); goal progress text every `IMPEX_GOAL_PING_HOURS`; quiet hours (`src/notify/quiet.ts`, `quiet_hours` tool, `IMPEX_QUIET_HOURS`); plain-word `/halt` `/unhalt` `/ops`; iMessage line and quiet hours in `/ops`.
- Changed: `src/chat/hub.ts`, `src/notify/{notifier,tools}.ts`, `src/photon/{channel,line-view}.ts`, `src/goals/{worker,store}.ts`, `src/scheduler/runner.ts`, `src/ops/snapshot.ts`, `src/app.ts`, `src/config/{index,registry}.ts`, `src/brain/intent.ts`; new `src/chat/{progress,plain-ops}.ts`, `src/notify/quiet.ts`, `src/shared/reply-files.ts`; tests `chat-progress`, `goal-ping`, `quiet-hours`, additions to `photon-channel-os`, `halt-ops`.
- Also fixed: E-625 (`src/photon/webhook.ts` reports unlisted content as `unsupported`; `channel.ts` answers once). Open: E-626 (nothing live-verified on a phone). Also: E-627 (one welcome text after pairing, ADR-0225). Next free in this thread's block: E-628, ADR 0226.

## 2026-12-13: benchmark tool and routing defects (Claude Code, branch claude/project-thread-vtrllk, ADR-0215, E-401, E-402, E-407, E-408, E-409, E-419)
- Why: PR 144's benchmark found these; each was read in source first, then a test written and watched failing.
- Changed: `src/tools/registry.ts` (`describeThrown`, capped failure text, long regexes out of specs), `src/brain/agent.ts` (`isSmallTalk`, `shortGroup`), `src/brain/intent.ts` (checkout/login/sign up, `delegation` and list words), `src/brain/delegate.ts`, `src/app.ts` (list tools in `schedule`, delegate/team in `delegation`), `src/setup/friendly.ts`, nine group descriptions shortened. New tests: `tool-failure-text`, `small-talk`, `prompt-size`, additions to `coding-eval` and `friendly`.
- Verified (mocked): `npm run check` green (typecheck, tests, seven evals); `npm run benchmark -- --label after-tools --write`: the six failing cases pass, none regressed (`docs/benchmark/RESULTS.md`). Plain-question tool specs 17,740 to 13,779 characters.
- Not verified: anything live; the server's 12,027-token first call (E-419 stays open, needs a request dump on the PC); whether free models still pick `team` or the lists as often when they load by words.
- Next free: E-570 block untouched here (nothing new found), ADR 0216.

## 2026-12-13: private-safe route for business data (Claude Code, branch claude/project-thread-szfl02, ADR-0221, E-610..E-613)
- Why: benchmark E-420: with strict private routing and only keyless providers, five of eight playbooks and `draft-reply` had no allowed model, and the task found out only after reading the mailbox. Decision (owner's standing rule, via the coordinator): serve business data from private-safe free routes only, never relax the rule.
- Changed: new `src/models/private-routes.ts` (report: Ollama, Groq, Cerebras, Cloudflare, OVH; states usable/tight/scarce/resting/off/not-set-up; `withPrivateRouteHold`); `src/app.ts` (`app.privateRoutes()`, the gate holds `privateOutput` tools while blocked); `src/setup/status.ts` + `from-app.ts` (a "Business data" item); `src/cli/doctor.ts` (offline line, `readPrivateMode`, local-Ollama finding carries `names`). Tests: `private-routes.test.ts` (18), `private-route-app.test.ts` (3, red before the wiring).
- Verified: `npm run check` (Node 24); everything mocked (FakeProvider, stub fetch). NOT verified: any live route. No Ollama, Groq, Cerebras or Cloudflare key was reachable from the cloud container, so whether the owner's CPU-only PC model answers a business step in time (E-129 timed out) is open (E-613).
- Facts used: Groq free plan 8,000 tokens a minute vs a business step of about 14,000 (E-109) = `tight`, not blocked (short steps fit); OVH anonymous = one request per model per year = `scarce`; Cerebras needs a card for new accounts (ADR-0160), so it is counted if the owner has a key but never suggested.
- Owner steps (free, none needed to merge): install Ollama + a small model on the PC, or add a free Groq or Cloudflare key on the Models page; then press Check now on the status page.
- Next free: E-614 inside this thread's block (E-610..E-619), ADR 0222.

## 2026-12-13: benchmark reliability and planning defects (Claude Code, branch claude/project-thread-vbkfgb, ADR-0218, E-404, E-405, E-406, E-410, E-411, E-421, E-422)
- Why: draft PR 144 (benchmark, ADR-0190) listed failing native cases and two live failures; each was checked against source and fixed with a test that failed first. This branch carries PR 144 (merged in) so the benchmark can be rerun.
- Fixed: E-404 (`evidence.ts` claim check counts source edits only), E-405 (`permission-claim.ts` "never ask ... before sending"), E-406 (`requirements.ts` quoted/forwarded/pasted text is data), E-410 (`hub.ts` plain "stop"), E-411 (`server.ts` `finishTitle`).
- E-421: budget-sheet reproduced offline (never-advanced plan steps; settling call fails, `catch` path ended incomplete): `plan.ts closeFromEvidence` now covers pending steps, `agent.ts closeStepsFromRecord` is used by the catch path too, 4 `eval:planning` scenarios (2 red before). a live repeat of budget-sheet (all plan steps done, file made by `data_table save_as`, status incomplete) found a third cause: `deliverables.ts` did not count `data_table` as a file maker (fixed, unit test red before). `plan-dates` did not reproduce in 5 live repeats (it passed, or answered with no date tool); `evals/live-kit.ts` now prints the plan and `incomplete` reasons of any task not done.
- E-422: the live total 3,634.48 was the tool's 3,694.47 less a suspected duplicate 59.99 the model removed itself (its last step was `calculate`), not an arithmetic slip. `expense-review` playbook text keeps a flagged duplicate in every total.
- E-407, E-408, E-409 were fixed here first and then dropped: draft PR 146 (tools thread) fixes the same three, and the two would conflict.
- Not touched on purpose: `registry.ts`, egress and code tools (other threads: E-400, E-401..E-403 still fail in the benchmark).
- Verified: unit tests per fix; `npm run eval:planning` 25/25; `npm run check` result and benchmark before/after in the PR text. Live: only plan-dates and budget-sheet reruns (before the closure change); nothing live after it.
- Next free in this block: E-590 (no new id was needed), ADR 0219.

## 2026-12-09 (night): rate IMPEX on coding work, E-320..E-330 (Claude Code, branch claude/project-thread-9w45z4)
- Changed: `evals/coding-live.ts` + `evals/coding/` (4 graded tasks, hidden suites, reference solutions; `npm run eval:coding:live`),
  `src/brain/intent.ts` (coding requests: data/lookup/goals/machines/browser/workspace only on their own words, E-322, E-324),
  `src/brain/code-modes.ts` + `evidence.ts` (`run_command` counts as a test run E-323; relative and absolute path of one file settle a
  retry E-329), `src/app.ts` (the coding prompt names the workspace folder, E-321), tests, `docs/evals/coding-rating-2026-12-09.md`.
- Verified: live on free models in a throwaway container (runs C before, D after; one run per cell): average 69 to 92.5 of 100 against
  a Claude baseline at 100; first call 71K to 39K characters; `npm run check`: 2186 tests, 2178 pass, 0 fail, 8 skipped, evals green.
  Each fix has a test that failed without it.
- Not verified: variance (one run each), t4's reminder step (private-safe models were all at their limit), any run on the PC.
- Open: E-325, E-326, E-327, E-330 (plan step never closed: `incomplete` on finished work); rerun on a machine with a free Groq key.

## 2026-12-09 (late): welcome sequence for a new person's first messages (Claude Code, branch claude/project-thread-ai0kbe)
- Why: owner wants the very first thing IMPEX sends to be a cool welcome ("Founded by Michael Haber"), then the banner picture and how to add the contact and set its poster.
- Changed: `src/public/contact-card.ts` (`welcome`/`howTo` options, `DEFAULT_WELCOME`, `defaultHowTo()`; `defaultContactCard()` now returns the welcome sequence with the portrait poster on, `welcome: false` / `poster: false` opt out), `src/public/imessage-os.ts` (`sendCard` is a resumable sequence: welcome text, poster, .vcf, steps; files uploaded before anything is sent; a `step` column records each bubble so none repeats; with `welcome` set it goes before the first answer, so it works with or without `introduce`), tests in `public-contact-card.test.ts` (+2) and `public-imessage-os.test.ts` (+5). Fixed text, no model call, $0. The owner's own line does not use this layer: no variant.
- Verified: mocked (stub Photon fetch) only. The iOS tap path in the steps text (Contacts, IMPEX, Contact Photo & Poster, or Edit then Add Photo) follows TidBITS' iOS 26 walk-through, not a phone.
- Open: deploy thread, no code change needed if the pilot already passes `defaultContactCard({ url })` and calls `pub.introduce(...)` (docs/public-impex.md); delete the `public_imessage_cards` rows of test chats first if you want a number to see the welcome again (or `pub.forget(account)`).

## 2026-12-09: Native email for every public account (Claude Code, branch claude/project-thread-hmhcag)
- Changed: `src/public/mail/` (address, mime, sanitize, attach, store, inbound, outbound, service, tools), `src/billing/mail-broker.ts` and broker routes,
  public wiring (`index.ts`, `server.ts`, `platform*.ts`, `abilities.ts`, `conversation.ts`, `web.ts`), settings rows (`IMPEX_MAIL*`, `IMPEX_BROKER_RESEND_*`),
  `docs/decisions/0171-native-email.md`, `docs/native-email.md`, `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy`.
- Verified: mocked only (`test/unit/mail-*.test.ts`, stub fetch, in-memory SQLite); settings registry test passes. Nothing live: no real inbound message, no Resend send.
- Not verified / assumed: Cloudflare's retry behaviour (from its docs), the Worker contract, the Resend request shape and limits.
- Open: deploy thread deploys on the owner's word; the catch-all stays off until the test mail arrives (docs/native-email.md); E-306..E-309.

## 2026-12-09: iMessage chat background via Photon (Claude Code, branch claude/project-thread-66xqxh)
- Changed: `src/photon/background.ts` (24 Apple presets, `/background silver`), `capabilities.ts` (`space.background`, PATCH one space), `signals.ts` (`background`), `channel.ts` (owner command, no model call); ADR-0145 addendum; tests in `photon-background`, `photon-signals`, `photon-channel-os`.
- Verified: mocked only (stub fetch). Source: Photon live OpenAPI spec 2026-07-01 (UpdateSpaceRequest.background, SpaceBackgroundPresetName incl. colorSilver).
- Not verified: Photon accepting it on the shared line; Apple showing it on the owner's phone.
- Open: after deploy the owner texts `/background silver` to the IMPEX line; if Photon answers 422 the fallback is a wallpaper image the owner sets by hand.

## 2026-12-09: IMPEX contact card sent into the chat (Claude Code, branch claude/project-thread-4fyhxf)
- Changed: `src/public/contact-card.ts` (new: vCard 3.0 builder, `defaultContactCard()` with the site's 180px icon), `src/public/imessage-os.ts` (option `contactCard`; one sentence + `IMPEX.vcf` after the first answer of each chat, claimed once, 3 tries; `introduce(sender, account)` for the pilot's activation step; `forget` clears it), tests `public-contact-card.test.ts` (5) + 5 in `public-imessage-os.test.ts`.
- Verified: mocked only (stub Photon fetch). The card carries the line's number (a shared line's number differs per assignment), never the person's own.
- Not verified: how iOS shows the attachment and that "Add to Contacts" saves name, number and logo; only the owner's phone shows it. iOS never lets a sender write a contact, so it is one tap in the chat, not zero.
- Open: the off-git pilot passes `contactCard: defaultContactCard({ url })` to `createPublicIMessage` and calls `pub.introduce(...)` when the start phrase activates a seat (steps in `docs/public-impex.md`); the deploy thread deploys.

## 2026-12-09: iMessage wishlist gaps: inline replies in, status/pause/change-plan, public egress check (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `photon_outbox.preview` + `previewOf` (a reply to IMPEX's message is understood), `aggregate.ts replyContextLine`, `channel.ts`, `public/imessage-os.ts`;
  `chat/hub.ts` status / pause / continue / change-the-plan words (only while a task runs); `public/egress-check.ts`, `deploy/impex-public.service` (E-236).
- Verified: npm run check (Node 24); all mocked (stub fetch, FakeProvider). Not verified: any of it live; the owner's phone must try a reply to an old message, "status", "pause", "continue".
- Open: group chats and Stable-only effects stay out; no live-view stream.

## 2026-12-09: Photon read and typing API change (Claude Code, branch claude/photon-read-typing-api)
- Changed: `src/photon/signals.ts` (new: read receipt = message with message.read content and parentMessageId, typing = message with typing content), `channel.ts` and
  `src/public/imessage-os.ts` use it; `capabilities.ts` drops the removed routes and allows the typing content type.
- Verified: npm run check (Node 24): 2,129 pass, 0 fail, 8 skipped. All mocked (stub fetch); `photon-signals.test.ts` (4) and updated channel tests.
- Live (deploy thread): the message.read send answers 202 (the space /read route gave 422). Not verified: the owner-visible "Read" and typing dots. The SDK stays 0.10.0 (0.12.0 has markSpaceRead / SendTypingContent); bump separately when the check stays green.
- Open: owner phone test that "Read" and the typing dots show.

## 2026-12-11: backlog sweep (Claude Code, branch claude/project-thread-gr7n6v, ADR-0184)
- Why: owner said "build everything left"; picked open items on areas no open draft PR touches.
- Changed: `src/setup/autostart.ts` + chores `autostart`/`ollama-autostart` (E-362); `private` memory notes in `src/memory/store.ts`, `tools.ts`, `src/app.ts` (E-93 part); `src/business-os/legacy-optouts.ts`, `Crm.suppressLegacyHash`, CLI `import-optouts` (E-79); `test/unit/git-env.ts` + `scripts/measure-git.ts` (E-132 part); `src/photon/line-view.ts`, `imessage_status` tool, `App.imessage` (E-357).
- Verified: five new test files, mocked/temp files only. Not verified: a real Startup folder or reboot, the PC's git slowness, a real iMessage line, the server's old outreach files.
- Owner steps after deploy: press "Start IMPEX with Windows" and "Start Ollama with Windows" on the status page; run `npm run business -- import-optouts saunders` (dry run), then `--apply`, on the server's data before Saunders goes live; run `node scripts/measure-git.ts` on the PC and note the numbers in E-132.
- Next free: E-376 (E-362 used here; check open PRs), ADR 0185.

## 2026-12-11: review fixes on the backlog sweep (PR 132, Claude Code)
- OpenCode on PR 132: fixed `scripts/measure-git.ts` (credential.*/protocol.* values hidden, P1) and the legacy opt-out import (a ledger complaint is imported as `complained`; an old unsubscribe never softens a customer already marked `complained`; new test). Rejected P2 on `imessage_status`: `photon-chats.json` maps only the owner's paired chat (hub pairing), the tool already returns nothing when any message is `privateData`, and the texts are the owner's own.
- PR 133 review: `Crm.suppress` itself now never softens a complaint (suppression row and customer), so the plain-address import path is covered too; the import builds a Set instead of `includes` in a loop. New test failed before the fix.

## 2026-12-12: owner's "test IMPEX, find what it lacks, fix its external bugs and inconveniences" (Claude Code, branch claude/project-thread-9veqzj)
- Method: Node 24 container; baseline `npm run check` green (2,537 tests, 0 fail); `npm run serve` on keyless free models with a scratch data folder, probed over HTTP (13 prompts, a fuzz of the API), the web window, status page, Business page and public pages in a real browser (Playwright, screenshots), the one-shot CLI, and the live everyday pack (`npm run eval:everyday:live`, 17 of 20 jobs when this was written).
- Found and fixed (E-388..E-393, one draft PR): false `incomplete` after a retried image (new `Tool.repeatSafe`); `schedule_task` refusing agreeing `at` + `in_seconds`; the Business page could add only Saunders (now any business by name, id derived); `HEAD /health` 404; status/doctor pointing to a Settings control that does not exist; email tool text pushing weak models to draft instead of send.
- Verified: `npm run check` after the changes: 2,543 tests, 0 fail, 6 skipped, all seven evals pass. New tests failed before their fixes (repeat-safe, scheduler, business registry/tool/route, http HEAD, status). The Business form was also clicked in a real browser against the running app and created the business with the safe defaults. Live: the image retry and the reminder were seen live before the fixes; NOT re-run live after (the container's shared-IP free quotas ran out).
- Live pack result today (this container, not the PC): the failures were environmental or model quality, not IMPEX logic: OVH keyless rests until 2027 (private jobs `inbox-triage`, `remember-and-recall` have no private model), Open-Meteo 429 (weather fell back to a web page and said so), shops answering 403, search results off-topic (`research-doc`), a weak model drafting instead of sending (`send-email`, addressed by E-393 wording, not re-measured).
- Seen, not changed: the chat window forces Full access on every open (E-392, owner's 2026-12-01 choice); E-330 (a plan step the model never closes ends a finished task `incomplete`) also hit the live `reminder` job and still needs the planning-engine owner; a new API session answered with a number from an earlier session's chat (memory carries recent context into fresh sessions; left alone).
- Next free: E-394, ADR 0187 (0186 is the observers branch, PR 137, whose E-384..E-387 this avoids).

## 2026-12-10: native email over Photon Beta (Claude Code, branch claude/project-thread-u0kt75)
- Why: owner replaced the Brevo outbound plan with Photon Beta for inbound and outbound mail on impex.dpdns.org, paid only from promotional credit.
- Changed: `src/billing/photon-credit.ts` (credit hard stop), `photon-mail.ts`, `photon-mail-api.ts` (broker, allow-listed SDK adapter), routes in `broker.ts` and `broker-index.ts`; `src/public/mail/photon.ts` (signed webhook, dedupe, broker client), `store.ts` (four tables, verdict and link), `service.ts` (thread lookup, delivery follow-up), `tools.ts` (forward, `email_status`), wiring in `index.ts`, `server.ts`, `platform.ts`, `conversation.ts`; 15 settings rows; ADR-0178; `docs/native-email.md` rewritten (billing, options, DNS runbook, credentials, checklist); issues E-341..E-345.
- Verified: three new test files (44 tests, mocked). Not verified: any live Photon call, real credit, key scope, MX, real mail.
- Not deployed, DNS not touched. Deploy thread: credentials by file path only (0600, outside OneDrive); sending stays off until `IMPEX_BROKER_PHOTON_MAIL_SEND=on` and a budget are set by the owner.

## 2026-12-09 (night): follow-up to PR 115 review findings (Claude Code, branch claude/free-model-probe-fixes)
- Why: OpenCode reviewed merged PR 115 and found four valid P2 defects in the probe and the broker-file builder (E-331).
- Changed: `src/models/probe.ts` (pacing and call budget count every call; tool test is `null` unless the provider refused it with 400/404/422; listed context window carried), `src/billing/policy-builder.ts` (`tools: null` never overwrites; new models use the listed context), `test/unit/free-model-capacity.test.ts` (4 tests, each failed before). `npm run check` 2,259 pass, 0 fail. Mocked; not deployed.

## 2026-12-09 (night): free-model capacity for the iMessage lines (Claude Code, branch claude/project-thread-ns678q)
- Why: owner asked for 100+ free models so the lines never run out of credits. Honest result: 16 free endpoints answered keyless
  from the cloud container; 100+ at $0 does not exist (ADR-0175). The real failure was per-provider pools vs per-model allowances.
- Changed: `src/public/model-gate.ts` (per-model `pool`, rotation, `coolDown`), `src/public/conversation.ts` (`provider/model`
  exclusion, 429 rest, plain-text fallback), `src/billing/model-broker.ts` (`takeModel`, model cooldown, `IMPEX_BROKER_KEYLESS`),
  `src/models/free-providers.ts` (zen, meganova, requesty, TEXT_ONLY horde, LLM7 fallback), `src/models/probe.ts` +
  `scripts/probe-free-models.ts` (`npm run models:probe`), `src/billing/policy-builder.ts` + `scripts/build-broker-policy.ts`
  (`npm run models:policy`), `test/unit/free-model-capacity.test.ts`, `deploy/impex-egress.service` (4 hosts), settings docs.
- One existing test changed on purpose (`public-model-gate.test.ts`: rotation spreads by pool fullness); keyless-provider lists in
  four tests gained `zen`.
- Not deployed. The broker's provider file is off git: deploy steps are in ADR-0175. Mocked tests plus one keyless live probe.

## 2026-12-09 (night): contact card icon and banner (Claude Code, branch claude/project-thread-35ntsy)
- Why: the card's picture was the opaque dark 180 px app icon (mascot about 70% of the frame); the owner wanted a transparent,
  bigger icon and a contact background/banner.
- Changed: `scripts/make-contact-art.sh` (ImageMagick, rebuilds the art), `src/public/web/contact-{icon,photo}.png`,
  `contact-{poster,banner}.jpg` (about 310 KB together), `src/public/contact-card.ts` (default photo is `contact-photo.png`; `poster`
  option, `contactPosterFile`), `src/public/imessage-os.ts` (optional poster after the card), `src/public/server.ts` (3 routes),
  tests in `public-contact-card.test.ts` and `public-imessage-os.test.ts`, `docs/public-impex.md`.
- Verified: typecheck, the two test files (28 pass, Node 22), PNG header checks (RGBA, 512/256 px). Mocked only.
- Not verified: how iOS draws a transparent contact photo or shows the card; the site button is off git and still uses `/icon.png`.

## 2026-12-09 (night): public turns that fail (Claude Code, branch claude/project-thread-1nx1d7)
- Found live by the deploy thread: when the broker answered pool-limit, one public turn retried Gemini about 9 times instead of
  moving to Groq, and failed turns used up the user's own daily allowance (a fresh account hit user-limit after 3 failed turns).
- Changed: `src/public/conversation.ts` (a provider that failed this turn is excluded for the rest of it; a broker pool-limit
  marks the provider used up until 00:00 UTC), `src/public/model-gate.ts` (`exclude`, `exhausted()`, and a provider-side
  failure refunds the user's request and token allowance while the provider pool stays charged), `test/unit/public-turn-failures.test.ts`
  (3 of 4 fail on the old code). The pool is not raised; $0 unchanged. Mocked only.

## 2026-12-09 (night): everything from iMessage (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `src/manage.ts` (new; `doManage` moved out of `server.ts`), `src/tools/builtin/dashboard.ts` (new group `dashboard`,
  14 tools), `src/chat/hub.ts` (/approvals, /approve, /deny), `src/app.ts` (registers the group, describes `business`),
  `src/brain/intent.ts` (dashboard words), `src/photon/parity.ts` + `test/unit/imessage-parity.test.ts` (route and tool
  parity guard), ADR-0145 addendum. Verified: parity test and `npm run check` (see PR). Mocked only.
- Not verified: any of it from a real phone. Owner test: "show my settings", "switch on the evening recap", "what is
  waiting for me" then /approve 1.

## 2026-12-05: E-94, the answer's "Not verified" note after a failed model call (Claude Code, branch claude/project-thread-xyjsub, PR #70)
- Main's Windows check is red since PR #56: the Windows-only test "in the app: coding requests..." (`test/unit/coding.test.ts`) expected no
  Gemini call. Reproduced on Linux by removing its skip. The test's script ran out at the code check (ADR-0094); before E-60 that failure ended the
  task through the catch exit, which returned the bare draft; since E-60 the exhausted fake goes on to Gemini. The test fix is PR #67 (#68 has an equivalent).
- The real defect (E-94): `runTask`'s two error exits returned the earlier answer without IMPEX's own note (unverified code, failed or
  unknown-outcome actions, unchecked app change). Now one `ownNote()` is added on the limit exit and both error exits.
- Verified: new test in `test/unit/agent.test.ts` fails on main (bare answer), passes with the fix. `npm run check` (Linux, Node 24): typecheck,
  all unit tests 0 fail, all five evaluations pass. The coding app test of PR #67 and of PR #68, each with this change, passes on Linux with its skip removed.
- Windows: a hand-started run on the PR before #67 merged failed only that stale test (now with the note); the new test passed there.
  Merged on the owner's "Merge and deploy everything" after main (with #67) was merged in and checked again. Not deployed by this thread.

## 2026-12-05: Deployed main e1852cc to PC and server; Saunders readout (Claude Code, branch claude/project-thread-a9biqo, PR #75)
- Deployed main e1852cc (PRs through #74, with #57, #63, #67, #68) on the owner's "Deploy" and "Merge and deploy everything": PC from
  b121fd6, server from 3721275 (code by `git archive`, no npm ci: lockfile unchanged; restarted impex and impex-egress-relay; backup
  `~/impex-backups/pre-maine1852cc-20261205T224413Z/` with rollback.sh, not needed). IMPEX and Ollama were not running on the PC; started.
- Verified: PC health and page 200, doctor ok (every model service answers). Server: services active, health 200, fenced `cat .env`
  refused, web_search + fetch_url via /v1/ask, Telegram polling, Business OS in dry run with nothing sent.
- Saunders readout on the server's data: `docs/evals/saunders-readout-2026-12-05.md` (would email nobody today; E-101 fixed).
- Not verified: the Venmo mute (PR 57) is added by its own thread after this deploy. The PC's Claude Code auto mode blocks the server
  copy step: the owner switches that window to an asking mode and allows it.
- Open: a second single deploy after PRs 59, 64-66, 69-73 merge. `~/impex-backups/pre-mainf8bef96-20261204T200328Z` has no rollback.sh
  (an abandoned attempt); doctor warnings on the PC (duplicate .env settings, old saved credentials, data in OneDrive) wait for the S-06 buttons.

## 2026-12-05: E-80 fixed, a model's question about asked work goes back to it (Claude Code, branch claude/project-thread-d8sy30, PR #71)
- Changed: `src/brain/hesitation.ts` (new), `src/brain/agent.ts` (answer nudge `HESITATION_NUDGE`; pop-ups declared by `Tool.asksMichael`
  are sent back once, never run in the parallel lane), `verifier.ts` (`askedActionUndone`), `notify/prompts.ts`, ADR-0110,
  `evals/questions.ts` (`HABITS_MAX` 6 to 0, pop-ups counted when shown, habits must send once), `test/unit/hesitation.test.ts`.
- Verified: `npm run check` (Node 24.23, with main 0395e08 in): 1904 tests, 0 fail, 8 skipped; questions 81/81, habits 0 of 6. 5 of
  the new tests fail without the `src/` change; removing the answer nudge or the pop-up send-back turns `eval:questions` red (throwaway copy).
- Kept with him: secrets/sign-ins, spending, deleting, `done` pop-ups, offers when he asked for no change, and after outside text a
  question naming an address or link he never gave. The governor still decides the call the model then makes.
- Not verified: live free-model rate of the habit (S-01). Open: Codex audit.

## 2026-12-05: E-85/E-89 paid tools never run unless named (Claude Code, branch claude/project-thread-e133je, PR #69)
- Root cause: `ask_chatgpt` (OpenAI API key) was registered and granted whenever the key was set; the paid-service rule was a
  local helper in `app.ts` that only SMS and ElevenLabs called, and tools could not say that they bill.
- Changed: `src/config/paid.ts` (one list and rule: only `IMPEX_PAID_SERVICES` opens a service; owner 2026-12-05 "Nothing goes
  above $0", so a budget above $0 no longer does, E-89), `Tool.paid` refused by `src/tools/registry.ts` fail-closed, `validate`
  fails (no approval prompt), `inheritedLimits` for sub-agents; `ask_chatgpt` offered only when named; settings rows, status
  page text, ADR-0094 addendum, `docs/capabilities.md`, DECISIONS row. Merged main (PR #67) into the branch.
- Verified: `npm run check` after merging main 50c4706: 1914 tests, 1906 pass, 0 fail, 8 skipped; reliability 40/40, playbooks 10/10. Mocked only.
- Not changed: paid Claude models still follow `IMPEX_DAILY_BUDGET_USD` (metered by the router; 0 by default). The executive's
  ChatGPT subscription path (`childEnv` never passes an API key; test added).

## 2026-12-05: S-04, the two old Saunders outreach engines retired, merged (Claude Code, branch claude/project-thread-n5xq2v, PR #64)
- Changed: `src/business/` deleted; what the Business OS used moved to `src/business-os/{csv,errors,gmail-inbox,site-check}.ts`; `/sales` page and
  routes, `sales` tools and intent words, `sales:ops`, `eval:sales`, `gmail:auth --sales`, the E-30 hold and `heldInBackground` removed; a set
  `IMPEX_SALES*` (not `off`) is one config warning by name. The nine old outreach settings (`IMPEX_SALES*`, `BREVO_API_KEY`, `BRAVE_SEARCH_API_KEY`)
  are retired rows in `src/config/registry.ts`, out of `.env.example`. ADR-0108; ISSUES E-30 superseded, E-79 new. Net -2,971 lines of `src/**/*.ts`.
- Review fixes (OpenCode on f09411a): E-106 a profile's time zone must be one the clock knows (`profileSchema`), E-107 a CSV line of only
  spaces is a blank line; both tests failed before. `npm run check` (Node 24.23, Linux) with main 8389f96 merged in: 1887 tests, 1879
  pass, 0 fail, 8 skipped; engineering, business, reliability 40/40, playbooks 10/10, questions 81/81. E-72 fixed by the removal. Merged on the owner's "Merge and deploy everything".
- Not verified: the server's `.env` (owner's approval needed); project notes say `IMPEX_SALES=off`. All tests mocked/stubbed. Not deployed.
- Open: before deploying, check no `IMPEX_SALES*` is on on the server; E-79 before Saunders goes live; `MailAccounts.byAddress` has no
  caller left.

## 2026-12-05: S-03 follow-up, the rest of PR #65 (Claude Code, branch claude/project-thread-ea54qc, PR #65)
- PR #73 carried PR #65 to main up to 5ad4007. What PR #65 adds since: main merged in, and E-103 from the OpenCode review of 8f318d1
  (`evals/questions.ts`: a filter that matches no scenario exits 1; a run the 15 s guard cuts off is aborted through its `signal` and
  waited for; the temp-folder point rejected, `test/temp-sandbox.ts` deletes the folder on exit).
- Second OpenCode review (b0cba39): the pop-up answerer and the grace timer stop before the wait, a task that does not stop within
  5 s ends the eval, and both fixes have tests (`test/unit/questions-eval.test.ts`, each fails with its fix taken out).
- Verified: `evals/questions.ts no-such-scenario` exits 1; a probe model that never answers: 2 of 2 tasks aborted, eval exits 1;
  `npm run check` with main a7b1999 (PR #64) merged in: 1892 tests, 0 fail, 8 skipped; reliability 40/40, playbooks 10/10, questions 81/81.
- Open: owner decides E-82; E-104 (entry points that need Node 24.2). E-80 is fixed by PR #71.

## 2026-12-05: S-02 private business data stays off providers that may train on it (Claude Code, branch claude/project-thread-39qbgv, PR #72)
- Terms read on each provider's own page 2026-12-04 (`PROVIDER_TERMS`, ADR-0109): Gemini's unpaid tier trains and is
  human-reviewed; Mistral, OpenRouter, LLM7 may train; Groq, Cerebras, OVHcloud, local Ollama do not; Kilo, Pollinations,
  NVIDIA, custom unknown (= may train). Not read: OVH's contract appendix, Pollinations (JavaScript page), Cerebras's ToS date.
- Changed: `privateOutput` on mail, contact, calendar, Drive, Business OS tools; mark kept on messages, summaries and the task
  scope (`src/models/private-data.ts`); router keeps such requests on no-training providers; `privateRouting` on the Models page.
- Verified after merging main 294ec61: 1914 tests, 1906 pass, 0 fail, 8 skipped; all five evaluations pass. Mocked only.
  `private-routing.test.ts` 22/22; its behaviour tests and the reliability scenario fail on main. Tests that script turns after
  a mail result now script them on Groq (stage4b, email-channel, Business OS 14, `hesitation.test.ts`), same assertions.
- Open: E-93 (memory notes, MCP connectors, business files, owner-typed text, a local custom endpoint); mail tasks have fewer
  models: measure with S-01's live runs. Codex could not review (usage limit): verify E-92.

## 2026-12-06: E-109, private mail gets an answer from its private-safe model or a plain reason (Claude Code, branch claude/project-thread-39qbgv, PR #79)
- Changed: `src/models/router.ts`: a request held to the private-safe models (S-02) also waits out a guessed (soft) rest of
  its own models within `IMPEX_MAX_WAIT_MIN`; a model that refused it as too long is sent it again at once, fitted smaller
  (up to 4 tries; the same size sent twice ends it), one that cannot take it is not waited for, nor is a refused (bad)
  request; the failure names that model and the way out.
- Why: server (OVH keyless 429 + `lfm2:350m` timeout) and PC (Ollama `qwen3.5:4b` too long) failed every mail task at once
  after `email_search` (reported by the S-01 deploy thread). OpenCode: gate on "private", not on "a provider was held back".
  A fresh Claude review (Codex at its limit, OpenCode failed on the second push): 2 P2s fixed, with tests.
- Verified: `npm run check` 1917 pass, 0 fail, 8 skipped, five evaluations pass; `private-routing.test.ts` 34/34. Mocked only.
- Open: not deployed. A 4B local model probably cannot take IMPEX's prompt at any size; a free Groq key is the lasting fix (owner).

## 2026-12-06: Deployed main 7bd11ab, then e8de710, to PC and server; IMPEX's self-edit "done" with failing checks (Claude Code, branch claude/project-thread-a9biqo, PR #80)
- Deployed on the owner's word: server about 00:05Z (backup `pre-main7bd11ab-20261206T000353Z`), PC about 00:30Z. No `IMPEX_SALES*`
  on. Start-up, health, warnings, `ask_chatgpt` absent, a plain question pass on both; mail fails on both (S-02 strict, PR #79).
- The PC fast-forward was blocked by uncommitted edits that IMPEX made itself (`edit_code`): the nightly self-improvement job and a
  chat request. Saved (`git diff`, files, `data/self-backups/current`) to `impex-backups/pc-self-edits-20261206T002901Z/`, undone the
  way `self_undo` does, then updated. The chat request ("fix the reason IMPEX skips steps") is left for a proper thread.
- Fixed E-110 (`deepCodeGate`: the newest run of every check after the last change must pass) and E-111 (`self_check`/`ui_check`
  run with `childEnv()`). A fresh Claude review found a narrower run (`filter`, self_check `tests`) could stand in for a failed full
  run and that never-run checks held work: fixed. Verified: new tests and reliability scenario fail on 7bd11ab and pass; `npm run check`.
- PR #79 deployed as e8de710 (server 01:14Z, PC 01:27Z): mail still fails on both (E-109 not fixed in the field).
- Open: deploy this PR once merged; then a `self_check` on the PC should pass on unchanged code (E-111 acceptance).

## 2026-12-06: E-109 field result, mail fails closed with the real reason (Claude Code, branch claude/project-thread-39qbgv, PR #81)
- Found (deployed e8de710, evidence from the S-01 thread + one probe): no private-safe free model can take a mail step on
  either machine. OVH keyless: one request per model a year now (`x-ratelimit-limit-year: 1`, Retry-After to 1 January);
  Groq free: 8,000 tokens a minute against a ~13,500-token step (skipped in silence); Cerebras held; server local model
  350M; PC Ollama context below IMPEX's ~51,000-character prompt (no per-request `num_ctx` on Ollama's /v1 API).
- Changed: `src/models/router.ts`: no wait for a model that hung (on this request or an earlier one; a bench for hanging,
  kept across a restart, included: OpenCode review); the failure names each private-safe model that cannot take the step
  and why, leads with that, says long rests in hours; OVH note; ADR-0109 consequence.
- Verified: `npm run check` 1923 pass, 0 fail, 8 skipped, five evaluations pass; 8 new cases fail on e8de710 (the 2 review
  cases on 9569cbc). Mocked only.
- Open: owner's choice (private routing off, or a bigger Ollama context on the PC); trimming IMPEX's prompt (S-08) would let Groq fit.

## 2026-12-06: Background goal and scheduler recovery review (Codex, branch codex/deep-reliability-review)
- Changed: added four isolated regressions and the audit report for E-112 through E-114. Findings cover goal
  replay after a known rate-limit wait, stale scheduler claims after cancellation or delivery, and a one-off lost on shutdown.
- Verified against `ae3f853`: main `npm run check` 1922 pass, 0 fail, 9 skipped and all five offline evaluations pass.
  The reproduction branch has 1922 pass, 4 expected failures, 9 skipped. All four reproduce in the isolated test file.
- Not verified: real providers or production behavior. Telegram standby and vault sync were outside this review.
- Open: Claude implements the fixes. Codex independently verifies them against the report's acceptance criteria.

## 2026-12-06: live web-UI audit fixes (OpenCode, branch opencode-qa-live-ui-fixes, draft PR #86)
- Owner's exception for this branch is recorded in `docs/engineering/DECISIONS.md` (2026-12-06); scope is the five defects
  in `docs/audit/2026-12-06-webui-live-audit.md`, nothing else.
- Changed: `src/http/server.ts` (overview and the preset dedupe use `app.schedules.jobs()`, and "Turn off" cancels through
  the schedule service so a job on the server goes); `src/http/web/app.js` (history times from the stored `at`; New chat/open
  chat say why they are ignored while busy; one request per preset click; the Scheduled form re-checks the list);
  `src/http/web/app.css` (Copy visible without hover); `src/memory/sessions.ts` (a cut title ends in "…").
- Verified: `npx tsc --noEmit` clean; `test/unit/http-api.test.ts` + `test/unit/sessions.test.ts` 29 pass (two new tests,
  one new assertion); the five offline evaluations pass; full `npm test` and `npm run check` recorded in the PR.
- Not verified: the four UI behaviours by hand from this worktree — the running app serves the other clone, which has
  uncommitted Photon work, so it was left untouched; `test/` has no DOM harness. Restart the PC app to see them.
- Open: Claude to review and merge; the owner restarts the app; the audit chats left in history can be deleted on request.

## 2026-12-07: Photon Beta owner messaging and landing routing (Codex, PR #85)
- Changed: Paired-owner ChatHub, replies, media and notifications. Removed the Photon billing gate on the owner's request. Added a landing route and Caddy matcher.
- Verified: Nine offline cases including a signed owner event producing one reply across retries. The live site still serves the older pairing-only UI. Full check: 1,933 passed, 0 failed, 9 skipped. Five offline evaluations passed. Caddy validated the combined route snippets.
- Open: Deployment, live device tests and public enrollment. The latter requires a separate tenant router and a Photon route for unassigned senders.

## 2026-12-07: code tools cannot create new top-level folders in IMPEX's folder (OpenCode, branch opencode-qa-build-containment, PR #87)
- Found in the build exercise (`docs/audit/2026-12-07-impex-build-exercise.md`): in a workspace task, `write_code`
  resolved `w-5eopvafu7hcd/check-safety.cjs` against the process folder and left it in the checkout (untracked; left
  in place for the owner to delete, `C:\Users\Mikej\OneDrive\Desktop\impex-core\w-5eopvafu7hcd\`).
- Owner's exception for this branch is recorded in `docs/engineering/DECISIONS.md` (2026-12-07); scope is the containment
  defect and its test, nothing else. The exercise's other defects are in `data/` artifacts and were not edited.
- Changed: `src/tools/builtin/code.ts` — `guardWrite` refuses a new top-level folder in IMPEX's own folder with a pointer
  to `workspace_write`; `write_code`/`edit_code` descriptions say where a relative path goes.
- Verified: `npx tsc --noEmit` clean; `node --import ./test/temp-sandbox.ts --test test/unit/coding.test.ts` 22 pass
  (one new test that fails on main); full `npm run check` result recorded in the PR (the known Windows E-108 failure
  expected).
- Not verified: against the running app (it serves the other clone); the guard is unit-tested only. The stray
  `w-5eopvafu7hcd/` folder is evidence and was not deleted.
- Open: Claude to review and merge; owner deletes the stray folder when done with it.

## 2026-12-07: build-exercise findings filed as E-122 to E-127 (OpenCode, branch opencode-qa-exercise-findings, PR #88)
- From `docs/audit/2026-12-07-impex-build-exercise.md` (three apps built through the live UI, artifacts executed in Chrome):
  E-122 the code/deep-code gates accept any `PASSED` check, including one that re-implements the logic instead of
  exercising the artifact (P2); E-123 an answer can claim tests passed above a footer that says they failed (P3);
  E-124 a max_tokens cut is shown as an unfinished sentence (P3); E-125 one observation of a scheduled job's report
  inside the open chat (Info, needs a repro); E-126 the workspace/code write-path overlap (Info, design note);
  E-127 record of the 9 defects in the three `data/` artifacts, which are not repo code (Info).
- E-121's status updated to fixed (PR #87, `7d16a9e`). Docs only; no application code changed.
- Verified: `node --import ./test/temp-sandbox.ts --test test/unit/docs-budget.test.ts` 5 pass (eight-column and link
  checks over the new rows).
- Open: Claude to pick up E-122/E-123/E-124; the owner's call on E-126.

## 2026-12-08: E-108 follow-up (written 12-05, main merged in 12-08), the json-store kill test cannot hang on an early writer exit (Claude Code, branch claude/project-thread-sgrgnr, PR #78)
- Changed: `test/unit/json-store.test.ts` (test only): `startWriter` makes one exit promise at spawn, races it with "ready" and awaits
  the same one after the kill; two new cases (a writer that cannot import fails fast with its stderr; one that exits after "ready" but
  before the kill still ends the wait). ISSUES E-81, E-90 (PR #73) and E-108 (PR #76) moved to `ISSUES-closed.md` as verified.
- Verified: the old pattern with a writer that exits after "ready" never settles (Node: "unsettled top-level await"); new cases pass in
  0.06 s and 0.35 s. `npm run check` on Linux: 1889 tests, 1881 pass, 0 fail, 8 skipped; eval:questions 81/81, gaps 0.
- Not verified: the Windows runner (the PR's own Windows check runs it).
- Open: none.

## 2026-12-08: E-128 why IMPEX skipped plan steps (Claude Code, branch claude/project-thread-a2286a, PR #89)
- Root cause: one verifier turn per task (`MAX_NUDGES = 1`), shared by the plan check and the answer checks. A model that
  answered early a second time, after real progress, ended with its other steps undone. IMPEX's own self-edit of 2026-12-06
  (intent words, plan restore) was read as a hint only: the data words already match the playbook requests.
- Changed: `src/brain/agent.ts` (plan turns counted apart, repeated while progress is made, cap 12); tests `agent.test.ts` "E-128" x3.
- Verified: the three tests failed on main 490e772; `npm run check` 1937 tests, 1929 pass, 0 fail, 8 skipped; all five evaluations pass. Mocked only (`FakeProvider`).
- Not verified: no live run; the PC's task records were not read (no access in that session).
- Open: unbackedDone (E-28) still refuses "done" for a step written open after its work already ran; watch live runs for it.

## 2026-12-08: E-112 to E-114 fixed, background goals and scheduled jobs (Claude Code, branch claude/project-thread-niuoui, draft PR #90)
- Changed: `src/goals/worker.ts` (a known-wait rate limit after work keeps the session carried on), `src/scheduler/store.ts`
  (`complete`/`defer` apply only to the occurrence a pass saw and say so; `due()` returns copies), `src/scheduler/runner.ts`
  (a stale occurrence is skipped; a shutdown leaves a one-off queued, no failure message). Contains Codex's PR #82.
- Verified: Codex's 4 reproductions fail on main and pass; 5 new cases in `background-recovery.test.ts` (the audit's acceptance
  criteria; the restart and second-wait cases fail with the fixes reverted); `npm run check` exit 0: 1943 tests, 1935 pass, 0 fail, 8 skipped; reliability 41/41, playbooks 10/10, questions 81/81. Mocked only.
- OpenCode review (P2, fixed): a shutdown used up one of the five tries and moved the job on; `interrupted()` gives the try
  back. Its other P2 (third attempt starts fresh) was checked and rejected: a test shows the carry-on holds on try 3.
- Open: Codex re-verification; the owner's word to merge; then the next deploy.

## 2026-12-08: E-129, the PC's local model gets a context that holds a mail step (Claude Code, branch claude/project-thread-39qbgv, PR #91)
- Changed: `src/models/providers/ollama.ts` (Ollama's own `/api/chat`, `options.num_ctx` sized to each request, 8K to 256K steps),
  `freeAdapter` in `src/app.ts`, new setting `IMPEX_OLLAMA_CONTEXT` (auto: 64K from 16 GiB, 32K from 6 GiB, none below), ADR-0111.
- Verified: `npm run check` 1938 pass, 0 fail, 8 skipped, five evaluations pass; `ollama-native.test.ts` 12/12, 2 fail with the old
  `/v1` adapter, 4 from a fresh Claude review (memory error, pictures, `truncate: false`, auto only on this computer) fail on d1534b2. Mocked only.
- Not verified: a real Ollama. On a PC without a capable graphics card the first 21K-token step may pass `IMPEX_TIMEOUT_MS`.
- Open: after deploy, ask the PC "Which of my emails need an answer today?" under strict routing. The server stays fail-closed.

## 2026-12-08: E-122/E-123/E-124: checks must exercise what was built; false "tests pass"; cut-off replies (Claude Code, branch claude/project-thread-798bqf, PR #92)
- Changed: `src/brain/evidence.ts` (`hollowCheck`, `deepGate`, claim vs record), `src/brain/code-modes.ts` (workspace writes are
  changes, `workspace_run` a check, optional hollow judge), `src/brain/agent.ts` (finishing pass after max_tokens, `UNFINISHED`).
  Contains PR #80 (E-110/E-111, which rewrote the same gate): merge #80 first or with it.
- Verified: `npm run check` (Node 24.23, Linux): 1,934 pass, 0 fail; reliability 44/44 (2 new build-exercise scenarios on the
  real workspace sandbox, both red on main); questions 81/81. All model calls mocked.
- Not verified / assumed: the exercise rule is a source-text heuristic (a checker that names the page and calls `vm` passes);
  no live rerun of the three builds; no independent review yet.
- Open: Codex/OpenCode review of #92; rerun the build exercise after deploy to measure.

## 2026-12-09: E-96, a refused input put right another way is done (Claude Code, branch claude/project-thread-wfprlw, PR #94)
- Changed: `src/tools/outcome.ts` (`NotAttempted`), `src/tools/registry.ts` (`rejected` on schema failures and `NotAttempted`),
  `src/brain/agent.ts` (`StepRecord.rejected`, never for a refusal), `src/brain/evidence.ts` (settled by a later same-kind success
  acting on everyone the refused call named; document makers one family), pre-checks of `workspace_make`, `create_artifact`, `write_document`.
- Verified: `npm run check` (Node 24.23, Linux): 1,970 pass, 0 fail; reliability 45/45 (new scenario on the real workspace tools,
  red on main); new `test/unit/evidence-corrected-input.test.ts` (2 of 5 red before). All model calls mocked.
- Not verified: live (`eval:everyday:live` presentation, research-doc; `eval:playbooks:live` customer-inbox).
- Open: other tools still throw plain `Error` for input checks (then the old same-target rule applies); convert them as found.

## 2026-12-09: E-98 and E-102, unasked drafts and guessed or asked-for facts (Claude Code, branch claude/project-thread-wfprlw, PR #94)
- Changed: `src/memory/skill-library.ts` (email-triage drafts only when asked to answer; `FORMER_SEED_STEPS`), `src/memory/skills.ts`
  (`seedSkills` updates an installed skill still word for word an old seed text; an edited one is kept), `src/playbooks/library.ts`
  (customer-inbox: a missing fact is neither guessed nor asked mid-task; the draft says it will confirm; listed for Michael at the end).
- Verified: `npm run check` green (1,973 pass before the E-102 test; reliability 45/45, playbooks 10/10, questions 81/81); new unit tests.
- Not verified: live. `eval:playbooks:live -- customer-inbox` from the cloud container: every keyless OVH model rests until 2027-01-01
  (monthly allowance for this address) and private routing keeps the inbox off the others, so the run cannot answer. Rerun on the PC.
- Open: both are prompt changes; the acceptance is two live passes each.

## 2026-12-09: ADR-0125 planning and execution engine: requirements, enforced plan transitions, one completion controller (Claude Code, branch claude/project-thread-o8mxap, PR #98)
- Changed: new `src/brain/requirements.ts`, `src/brain/completion.ts`; `plan.ts` (`after`, `superseded`/`replacedBy`, guards,
  version/changes, readySteps/criticalPath/planLevel), `agent.ts` (decideCompletion, replan window, bounded parallel reads,
  plan journal), `evidence.ts` (`replaced`), `orchestrator.ts` (`restorePlan` seeds the objective), `open-tasks.ts` (plan line).
- Verified: `npm run check` green (Node 24, Linux); new `eval:planning` 15/15 (main 6969f43: 12/15, 2 false completions,
  4 omitted steps; 66 vs 67 model calls); `planning-engine.test.ts` 22 cases. Fresh-Claude review: 4 findings, all fixed with
  its repros as tests. All model calls scripted (mocked).
- Not verified / assumed: no live free-model run; bullet extraction is a heuristic; plan spec +315 chars per call.
- Open: E-194 (a read can back an action step); Codex/OpenCode review; live rerun after the owner merges and deploys.

## 2026-12-09: E-130, the code gate's last gaps from the PR #80 review (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Changed: `src/brain/code-modes.ts` (`deepCodeGate` needs a passing whole check; `isTestCommand` strips `timeout`/`time`/`exec`/
  `sudo`/`(` and counts a test command only where its failure fails the line; only `kind: test` takes a filter),
  `src/self/tools.ts` (`self_check` that ran 0 tests is an error), `src/brain/evidence.ts` (note for the narrowed case).
- Verified: the 3 new tests fail on bdb7528 and pass with the fix; an independent Claude review's findings (quotes, line
  continuations, pipefail/set -e, subshell exit, regex backtracking) each got a test; `npm run check` 1,975 tests, 0 fail.
- Not verified / assumed: mocked only. Shell-level test filters (`pytest -k`, one test file) are not parsed; `npm run check` via
  `shell` is still not recognised as a check.
- Open: PR #93 merged (ff27ea9) before the review fixes were pushed; they are in PR #101 (owner's word to merge).

## 2026-12-09: Deployed main 6969f43 to the PC (not the server); self_check on the PC (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Deployed: PC fast-forward e8de710 -> 6969f43 on the owner's "Merge all six and deploy"; IMPEX's Dec 6 self-edits saved to
  `impex-backups/pc-self-edits-20261209T120100Z` and restored. Health, a plain question, tool list pass. Server NOT deployed: it runs a
  separate Photon release through a systemd drop-in (STATUS.md); the Photon thread stages server releases.
- Changed: `test/unit/json-store.test.ts` writes `writer.mts` and puts a `"type": "commonjs"` package.json beside it (the PC's user
  folder has one; `writer.ts` then loaded as CommonJS and the kill test failed there). Fails with `writer.ts`, passes with `.mts`.
- Open: E-132 (executive git tests ten times slower on the PC; measure before fixing). Private routing is off on the PC (owner's call,
  S-02 card), so PR #91's local-model path is not live-tested.

## 2026-12-09: Adaptive user memory: preferences from his own words, typed notes, lean retrieval (Claude Code, branch claude/project-thread-yf38iu, PR #96)
- Changed: `src/memory/learn.ts` (new), `src/memory/store.ts` (source/confidence/dim, permission refusal, ranked notes in
  1,200 chars), `src/app.ts` (style block, "like last time" recall), `src/orchestrator.ts` (session id to the owner hook),
  `src/public/conversation.ts`, Memory page Edit/Confirm, `IMPEX_MEMORY_LEARNING`, `evals/adaptive.ts`, ADR-0135.
- Verified: `npm run check` (Node 24.22, Linux): 1,995 tests, 0 fail; all six evals pass; fresh-Claude review: 1 P1 + 3 P2 fixed; `eval:adaptive` vs baseline:
  repeated mistake 2/10 vs 10/10, retrieval 11/12 vs 9/12 at ~1,470 vs ~2,000 chars, continuity 4/4 vs 0/4. All mocked.
- Not verified: real free models following the style block (E-212); paraphrase coverage of the reader (E-211).
- Open: independent review; owner Merge; deploy; then a live check. (Older entries not trimmed here, to avoid conflicts.)

## 2026-12-09: ADR-0160 free-model coverage, trial hold, Cloudflare + Z.ai, E-250..E-257 (Claude Code, branch claude/project-thread-yw8muq, PR #102)
- Changed: `free-providers.ts` (Cloudflare Workers AI, Z.ai, Gemini list rules), `app.ts` (trial providers held from production,
  E-250), `config/` (CLOUDFLARE_ACCOUNT_ID), broker, `outcome.ts` NotAttempted (E-254), egress hosts, `npm run models:count`.
- Verified: `npm run check` 1,997 pass, 0 fail; eval:planning 15/15. Live (PC keys, $0): scout passed 14 models of ~60 listed;
  everyday-20 11 pass / 8 fail / 1 skip (`docs/evals/everyday-live-2026-12-09.md`); playbooks-8 2/8 (`playbooks-live-2026-12-09.md`).
- Not verified / assumed: Cloudflare and Z.ai not live-tested (no keys yet); NVIDIA trial traffic stops only once deployed.
- Open: owner adds Cloudflare token + account ID and Z.ai key; E-255 private routing capacity (only Groq is private-eligible
  on the PC); E-256 invented recipient; 100+ free models is not reachable at $0 (ADR-0160).

## 2026-12-09: Photon Beta iMessage deployed; public iMessage line answers with free models (Claude Code, branch claude/project-thread-2k3iid, PR #99)
- Changed: server release fd438fc (main + PR 85 + `photonMediaType` + dashboard chat-list fixes) switched in through the systemd drop-in;
  owner site on its own hostname; the ADR-0112 public pilot opened (25 seats) and given a model broker (`broker-relay.ts` takes the socket).
- Root cause of "texting works, no AI reply": the pilot had no reviewed provider file or broker; later its only provider (Groq) tripped
  the per-provider breaker because gpt-oss-20b returned 429 on the shared key. Fixed by disabling that model and adding Gemini and OpenRouter.
- Verified on the server: owner HTTPS 200, API 401 without token, Photon paired; apex serves no owner path (404), unsigned webhook 400;
  each public model answered through the broker; a throwaway public account got 3 model replies (Gemini, 1 to 5 s). `npm run check` here:
  1,983 tests, 1,973 pass, 9 skipped, 1 environmental fail (E-215); evals pass.
- Not verified: a real phone round trip on either line at the time of writing (owner asked to test).
- Open: E-213, E-214; merge PR 99 so `main` matches the server.

## 2026-12-09: iMessage operating environment foundation, ADR-0145 (Claude Code, branch claude/project-thread-1nx1d7, PR #95)
- Changed: `src/photon/` capabilities, outbox, delivery, aggregate, render, attachments (new); receipts claim/ack; channel wired
  (gate on every Photon request, tracked sends, hub queue file, capability brief to the model); `src/chat/hub.ts` sendText, busy, asking.
- Verified: npm run check (Node 24, Linux): 2,012 pass, 0 fail, 8 skipped; reliability 44/44, playbooks 10/10, questions 81/81; 9 photon test files incl. the wired channel (`photon-channel-os.test.ts`). All
  Photon calls and models mocked. Independent fresh-Claude review: 4 reproduced + 8 reasoned findings, fixed with tests (render, stop mid-reply, timer errors, gate refusals, upload fallback, approval answers).
- Not verified: anything live; no phone test. Stacked on PR #85 + #99 (deploy thread).
- Open: owner's live two-way test (then mark rows "verified" in capabilities.ts); inline replies, delivery webhooks, multi-user (needs Photon assignments + tenant router), proactive first message (shared line cannot send first); E-235.

## 2026-12-09: Public assistant abilities, ADR-0170, E-270 (Claude Code, branch claude/project-thread-yyb0hp, PR #103)
- Changed: `src/public/abilities.ts`, `web.ts`, `research.ts`, `files.ts`, `media.ts`, `reminders.ts` (new);
  `conversation.ts` (tools, prompt, attachments, 6 rounds), `model-gate.ts` (`vision`, `providerAllowed`), `jobs.ts`
  (`waiting`), `platform.ts` (`speech`, `deliver`, `hooks`), `platform-api.ts` (reminder jobs).
- Verified: `public-abilities.test.ts` (11) and `public-media-reminders.test.ts` (8), mocked provider + stub fetch;
  npm run check (Node 24) passes. Real ffmpeg conversion tested here (skipped where absent).
- Not verified: anything live; no free vision model is in the owner's provider file yet; speech engine not wired.
- Open: pilot wiring (speech, `hooks.deliver = pub.deliver`, `acceptsAttachments: true`, egress proxy env).

## 2026-12-09: E-09 personal contact details out of the files (Claude Code, branch claude/project-thread-bsposn, PR #53)
- Changed: docs and test fixtures (owner and business mailbox addresses, the owner's phone number) now use reserved domains,
  555 numbers or the setting that holds the value; new `test/unit/no-personal-contacts.test.ts` in `npm run check`.
- Verified: the test failed on the tree before the scrub; `npm run check` result is in the PR.
- Not verified / assumed: nothing. The business line in the sales facts stays: it is printed on the business website.
- Open: git history still holds the old values (owner decides on a rewrite). New tests and docs use reserved domains and
  555 numbers, or extend the allow-lists at the top of the test with a reason.

## 2026-12-09 (night): feedback collector (Claude Code, branch claude/project-thread-ws697i)
- Why: owner wants wishes people text IMPEX (public line and any user) recorded and emailed to him.
- Changed: `src/public/feedback.ts` (rules, store, dedupe, limits, digest schedule, `submit_feedback` tool, `feedbackFromEnv`),
  `feedback-text.ts`, `feedback-digest.ts` (digest schema, `FeedbackMailer`, spool, owner-side drain), `src/cli/feedback-mail.ts`
  (`npm run feedback:mail`), `conversation.ts` / `platform.ts` / `abilities.ts` (permission `feedback.submit`), `src/public/index.ts`,
  settings rows (4 public, 2 owner side) + loader `config.feedback`, ADR-0172, ISSUES E-279, `test/unit/public-feedback.test.ts`.
- Verified: new test file passes; see PR for `npm run check`. Mocked only: no real Gmail send, no phone.
- Deploy steps for the deploy thread: `/mnt/project-files/public-abilities/feedback-wiring.md`.

## 2026-12-04: S-03 count the questions, `npm run eval:questions` (Claude Code, branch claude/project-thread-ea54qc, PR #65)
- Changed: `evals/questions.ts` (new), `docs/evals/questions-2026-12-04.md` (baseline), `package.json` (script, joins `check`), one line each in
  `AGENTS.md`/`CLAUDE.md` (six evaluations), ISSUES E-80..E-82, a TASKS row. No `src/` change.
- Verified: `npm run check` on Node 24.23 with main e780799 merged in: 1794 tests, 1786 pass, 0 fail, 8 skipped; reliability 39/39,
  playbooks 10/10, questions 79/79.
  Own-words work: 0 questions and 0 blocks on `auto` and `full` (22 requests). Ten mutations in a throwaway copy (governor, initiative,
  money `mustAsk`, hand-back nudge, standing rules, a naive E-81 fix) each turn the eval red: table in the baseline doc.
- Found: E-80 (weak-model permission questions reach Michael, 6/6), E-81 (`full` refuses "email Bob that...", "tell her...", "add the
  sender to my contacts" after reading mail, 3/3; a word-list fix lets an injected send out), E-82 (Info: `auto` asks once on 8 of 30).
- Not verified: how often real free models have the habits (scripted here; S-01 measures live); browser, screen and PC tools.
- Open: fix E-80 and E-81 (lower `HABITS_MAX`/`GAPS_MAX` to 0 in the same PR, Codex audit for E-81); owner decides E-82.

## 2026-12-05: S-01 live proof pack (Claude Code, branch claude/project-thread-a9biqo, PR #74)
- Changed: evals only. `evals/everyday-live.ts` (20 everyday jobs), `evals/live-kit.ts` (shared harness: $0 check from the usage log, question count, in-memory Gmail client, `ask_michael` gets no answer as when Michael is away), `evals/playbooks-live.ts` on the kit, `evals/business-readout.ts` (Saunders dry-run readout, read-only), two unit tests, `docs/evals/`.
- Verified: live on e780799, keyless free models, cloud container: everyday 15/20 on `auto` (16 after one eval check fix), reruns on `auto` and `full`; playbooks 5/8 on `full`; every run $0.00. Summary `docs/evals/live-proof-2026-12-05.md`. `npm run check` green.
- Not verified: the PDF job (needs computer control), the Saunders readout on the server's real data, anything on the PC or server network (web search there may behave differently).
- Open: ISSUES E-95 to E-102 (web search from datacenter IPs, false "not done" after a corrected call, `auto` questions, email-triage drafting unasked, the 1.7B model, two playbooks, the readout run on the server, customer-inbox guessing a fact it lacks). E-81 reproduced live. The PR 60 request to rerun `eval:playbooks:live` after its change: this run is it (5/8, causes in the summary).

## 2026-12-04: Security audit of main 9789906: executive dashboard crash, unscrubbed controller records (Claude Code cloud session, branch claude/project-thread-idvbt2, PR #59)
- Scope read: credential exposure in logs and errors, tool execution, SSRF and egress, auth on the HTTP API and the executive
  dashboard, the executive controller, the mute list of draft PR #57. Findings E-70 to E-73 in `ISSUES.md`.
- Changed: `src/executive/dashboard.ts` (E-70: `tokenMatches` on digests, the listener cannot throw, `Host` check, live port for the
  Origin check, `referrer-policy`), `src/executive/store.ts` (E-71: `scrubbed` in `log`, `saveState`, `saveQueue`),
  `src/executive/controller.ts` (E-71: key shapes removed from every prompt, check results scrubbed), `test/unit/executive-security.test.ts`.
- Verified (Linux, Node 24.23, loopback server and scripted agents only, nothing live): the 5 new tests pass; with the fixes turned
  off 4 of the 5 fail (the dashboard one with `ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH`); `npm run check` exit 0: 1743 tests, 1735 pass,
  0 fail, 8 skipped; the five evaluations pass.
- Held up on reading (no defect found): bearer checks in `http/server.ts` and the public service, `fetch_url`'s address rules and
  per-hop redirect checks, `childEnv` for the controller's children, the router's redacted error details.
- Not verified: the running controller on the PC (old code until merged; its `data/executive/` was not read). Not fixed here: E-72
  (legacy sales engine, off) and E-73 (belongs to PR #57).
- Open: Codex audit of this PR; the owner's word to merge. The PC controller then updates itself; no server change.

## 2026-12-05: E-81 and E-90, send words read as requests on `full` (Claude Code, branch claude/project-thread-oiabhd, PR #73)
- Changed: `src/governor-asked.ts` (new), `src/governor-refusals.ts`, `src/shared/address.ts` (the mail address-list parser moved
  here from `gmail.ts`, unchanged), `evals/questions.ts` (`GAPS_MAX` 0, gaps must run, two E-90 phrasings, a new must scenario),
  `test/unit/addressed-sends.test.ts`, ADR-0099 addendum, ISSUES E-81 (fixing), E-90 (new, fixing), E-91 (new, open). Contains PR #65.
- Verified: `npm run check` on Node 24.22: 1808 tests, 1800 pass, 0 fail, 8 skipped; reliability 39/39, playbooks 10/10,
  questions 81/81 (gaps 0 of 3). On the old guard 6 of 8 first tests and 2 must scenarios fail (the injected mail went out).
- Independent audit (fresh agent, adversarial, 2026-12-05): 4 bypasses in the first version (a person word in the object, quoted
  text, address forms the regex skipped, a far "don't") and 9 regressions, plus a 139 s parse of a 580 KB message: all fixed,
  each with a test. What it found that stays open is E-91.
- Not verified: live models; only `email_send` recipients are bound (other sending tools are refused for an addressed request).
- Open: Codex review on the PR; merge after #65; E-91.

## 2026-12-04: S-03 count the questions, `npm run eval:questions` (Claude Code, branch claude/project-thread-ea54qc, PR #65)
- Changed: `evals/questions.ts` (new), `docs/evals/questions-2026-12-04.md` (baseline), `package.json` (script, joins `check`), one line each in
  `AGENTS.md`/`CLAUDE.md` (six evaluations), ISSUES E-80..E-82, a TASKS row. No `src/` change.
- Verified: `npm run check` on Node 24.23 with main e780799 merged in: 1794 tests, 1786 pass, 0 fail, 8 skipped; reliability 39/39,
  playbooks 10/10, questions 79/79.
  Own-words work: 0 questions and 0 blocks on `auto` and `full` (22 requests). Ten mutations in a throwaway copy (governor, initiative,
  money `mustAsk`, hand-back nudge, standing rules, a naive E-81 fix) each turn the eval red: table in the baseline doc.
- Found: E-80 (weak-model permission questions reach Michael, 6/6), E-81 (`full` refuses "email Bob that...", "tell her...", "add the
  sender to my contacts" after reading mail, 3/3; a word-list fix lets an injected send out), E-82 (Info: `auto` asks once on 8 of 30).
- Not verified: how often real free models have the habits (scripted here; S-01 measures live); browser, screen and PC tools.
- Open: fix E-80 and E-81 (lower `HABITS_MAX`/`GAPS_MAX` to 0 in the same PR, Codex audit for E-81); owner decides E-82.

## 2026-12-04: S-09 one way to keep state on disk, first batch (Claude Code, branch claude/project-thread-hbl48u, PR #66)
- Changed: `src/shared/json-store.ts` (new `jsonFile`: shape-checked read; flushed temp file of this process renamed into place;
  replaced file kept as `.bak` only when whole; damaged file copied aside and the last good copy put back; a file it could not
  read is never moved, `JsonFileUnreadable`), `whileLocked` in `fs-retry.ts`. Moved: `src/memory/` (notes, contacts, lessons, lists,
  skills, proposals, `_threads.json`; conversation files get the flushed write without backup), schedule, inbox, mutes, rules (+ held
  counts), go-aheads (+ daily counts). ISSUES E-83, E-84.
- Verified: `npm run check` (numbers in the PR). `state-recovery.test.ts` 15 of 16 fail on main, 16 pass; `state-formats.test.ts`
  passes on main and here (files unchanged byte for byte); `json-store.test.ts` 12 pass, one kills a writing process. Offline only.
- On purpose: a file that is there but cannot be read now throws at start-up (notes, contacts, lessons, lists, skills, proposals,
  inbox) instead of starting empty and being erased by the next save.
- Open: S-09b (goals, connections, settings, model ledgers, business state); wire `warn` to the logger in `app.ts` (restores are told
  on stderr until then); a Windows run of `json-store.test.ts` (OpenCode Q1).

## 2026-12-04: S-05, one table of settings (Claude Code, branch claude/project-thread-kqvela, PR #67)
- Changed: `src/config/registry.ts` (new: 218 rows, every environment name IMPEX reads: default, values, secret, where, one
  sentence, retired), `src/config/index.ts` (checked settings take their default and "expected" text from the table;
  `loaderNames()`), generated `.env.example` and `docs/settings.md` (`npm run settings:docs`), `test/unit/settings-registry.test.ts`.
- Rule for everyone: a new setting gets a row and is read through `loadConfig`; the 61 settings still read straight from
  `process.env` are a list in the test that may only shrink. S-06 can flag unknown `.env` names with `settingNamed()`.
- Verified: `npm run check` 1768 tests, 1760 pass, 0 fail, 8 skipped, five evaluations pass (before merging main e780799;
  after merging it: 1807 tests, 1799 pass, 0 fail). The new test failed, as it should, on: a new `process.env.IMPEX_*` read, a row nothing reads, a
  stale `.env.example`, `IMPEX_AUTONOMY` defaulting to `full`. Old and new loader defaults and error texts compared: identical.
- Found: E-85 (`ask_chatgpt` bills OpenAI with no $0 hold), E-86 (the old `.env.example` was wrong in places; dead `whatsapp.ts`).
- Open: E-85 fix (outside S-05's files); S-04 marks the `IMPEX_SALES*` rows retired and takes them off the test's list.
- Windows CI: this branch carried its own fix for the stale Windows-only `coding.test.ts` test; PR #68 fixed the same test on
  `main` first, so the merge keeps `main`'s version.

## 2026-12-04: S-06, IMPEX fixes its own setup chores (Claude Code, branch claude/project-thread-f97uqu, PR #68)
- Changed: `src/setup/chores.ts`, `data-folder.ts`, `credentials.ts` (new), `src/config/env-file.ts` (checked .env rewrites), `src/cli/doctor.ts`
  (`--fix[=id] [--apply]`), status page Housekeeping + `POST /v1/status/fix`, start-up hook in `src/cli/app.ts`, code tools refuse a moved data folder.
- Verified: `npm run check` 1776 tests, 1768 pass, 0 fail, 8 skipped, five evaluations pass; new tests on temp folders only; doctor `--fix --apply`
  end to end on a temp copy of the repo (found and fixed an ordering bug: credentials are now cleaned before a move); status page button in headless Chromium.
- Not verified: a real restart with a pending move through the relaunch helper; the owner's real files (untouched).
- Windows workflow: red on main too (one test, `coding.test.ts` "self-edit loads both groups", Windows-only). The test's scripted model
  never ran the checks, so the code gate (ADR-0094) sent it back, and since E-60 the exhausted script falls to Gemini. Fixed in the
  test: it runs `run_checks` before answering, Gemini answers the reflection, and it asserts the task itself stayed on Groq
  (reproduced and verified on Linux with the skip lifted, 3 runs).
- Open: owner presses the buttons on the PC (or `npm run doctor -- --fix --apply` with IMPEX closed), runs `--fix=old-credentials --apply` on the
  server, rotates the password (E-10). New findings E-87 (logger can write invalid JSON lines), E-88 (`npm run agent` guard ignores `.env` data dir).

## 2026-12-04: S-07 docs and repository diet (Claude Code, branch claude/project-thread-b09zws, PR #63)
- Changed: `CLAUDE.md` Status paragraph (17 KB) moved to `docs/capabilities.md`, one section per area (edit that, not
  `CLAUDE.md`); `CLAUDE.md` 29,474 to under 12,000 bytes, the directive unchanged but step 9's pointer. Dated reports and
  old HANDOFF entries to `docs/archive/`; closed ISSUES rows to `ISSUES-closed.md`; root guides to `docs/`. Deleted:
  `clean-glass.css`, Hermes (`npm run hermes`), `demo_website/`, `brevo_home.png`, `update_icon_svg.js`, three logo copies.
- Kept on purpose: `docs/impex-status.md`, `capability-plan.md`, `changelog.md`, `engineering-notes.md` (code reads them).
- Verified (after merging main c27b9a4): `npm run check` exit 0, 1820 tests, 1812 pass, 0 fail, 8 skipped; five evaluations pass. New
  `test/unit/docs-budget.test.ts` (sizes, links, ISSUES columns) fails on main 1d74228 (3 of 5), passes here. Found E-78.
- Open: open PRs that edit the `CLAUDE.md` Status line now put that sentence in `docs/capabilities.md` when they rebase.

## 2026-12-04: Docs brought in line with main f741137 (Claude Code, branch claude/project-thread-la3i62, docs only)
- `STATUS.md`, `TASKS.md` and the `CLAUDE.md` Status paragraph now say: executive controller (PRs #49, #51) merged and deployed 2026-12-04;
  merged since, not deployed: #50 (E-43), #52 (whole ChatGPT window, Fable 5.2 planning rule), #55, #56, #57, #58. Open drafts: #53, #59, #60;
  #9 stays do-not-merge. The watchdog and never-idle rule are in `docs/exec/README.md`.
- Verified: facts from origin/main and the PRs' GitHub state at the time. No code touched, no checks re-run.
- Assumptions, not verified from the repo: PC watchdog task registered, server egress units installed, E-34 on Windows.

## 2026-12-04: Simplification plan, docs only (Claude Code, branch claude/project-thread-6qgmfl, PR #61)
- Changed: `docs/superpowers/plans/2026-12-04-simplify-impex.md` (new), a queue of 12 work items in `TASKS.md`. No code.
- Found (counted on main f8bef96): 161 `IMPEX_*` settings, 108 read outside `src/config/`, 66 documented nowhere; three outreach
  engines, two switched off (3,176 lines); `createApp` is 1,063 lines; 54 files parse state JSON by hand and only goals keep a
  backup; `CLAUDE.md` Status is 17 KB; `clean-glass.css` and Hermes are dead; the router does not know what data a request carries
  while Gemini's unpaid terms allow training and human review.
- Verified: the counts above by grep and `wc` in this session; the Gemini terms from secondary sources quoting the terms of
  2026-03-23, not re-read on Google's page. Nothing was run; no test changed.
- Open: land the open PRs first, then start wave 1 (S-01 to S-09) in parallel; recommended feature freeze until S-01 has run.

## 2026-12-04: Token audit: what a task sends to the model (Claude Code, branch claude/project-thread-p61qx1, PR #60)
- Measured with scripted models (`test/unit/context-budget.test.ts`), then fixed three causes (ISSUES E-74 to E-76):
  a tool group stayed loaded for the whole conversation (45,008 -> 20,845 characters of prompt and tool list per call for a
  plain question later on); the newest four results stayed whole whatever their size (reading 12 large pages: 883,899 ->
  522,354 characters); a call's long arguments were re-sent for ever (writing 10 files: 423,243 -> 266,569).
- Changed: `src/brain/agent.ts` (`keepRecentResults` by size as well as count, old call arguments cut, applied to the history
  too; `TaskRecord.sent`), `src/brain/compact.ts` (`recentFrom`), `src/orchestrator.ts` (same window for the group prompt).
- Only the model's view changes: saved conversations, step records, the replay guard and the evidence checks read the full text.
- Verified: `npm run check` on Linux, Node 24.23: 1747 tests, 1739 pass, 0 fail, 8 skipped; all five evaluations pass
  (reliability 39/39, playbooks 10/10). Mocked only (FakeProvider); no live model was called.
- Not verified: answer quality on real free models with the shorter view (run `npm run eval:playbooks:live` after a deploy).
- Looked at and left: the executive controller (one bounded prompt per role per cycle, runs on subscription CLIs, PRs 52/59
  in flight there), reflection and post-mortems (already gated), the always-sent tool list (E-07, another branch). E-77: decide
  the compaction threshold and preloading from the new `sent` figures.

## 2026-12-04: End-to-end tests for the core flows (Claude Code, branch claude/project-thread-5dguwh)
- New `test/unit/e2e-core-flows.test.ts` (13 tests, offline, about 1 s): a real app (router, governor, registry, directive gate, playbook
  hold, goal worker) driven through `orchestrator.handle` / `runGoalRound` with scripted `FakeProvider` replies and stub tools; plus the
  model broker through its real client (`brokerModels`) with a stub `fetch`. Covers: read-only retry; no replay of a payment after an
  unknown outcome (HTTP 503); ask-mode denial and approval; injection guard on `auto` after a page was read; fall-through on a 429;
  playbook hold in a chat and in an unattended goal; goal rounds in one conversation, "done" not believed without a tool result,
  out-of-sessions pause, blocked goal, all-models-resting wait without a failure; broker round trip (text, tool calls, no `native`),
  403 for a non-free model, 429 with a wait from the daily pool.
- Verified: new file 3 runs in a row green; removing the playbook hold in `src/app.ts` makes the two playbook tests fail (mutation check,
  reverted); `npm run check` typecheck, 1743 pass, 0 fail, 8 skipped (Linux, Node 24); all five evaluations pass.
- Findings: no product bug found by these flows, so no ISSUES row for a defect. Test-writing notes (not bugs): which free model the router
  tries first depends on the request (script both providers in goal tests); the broker pool uses 90% of `requestsPerDay` (BROKER_SAFETY),
  so a pool of 1 request a day admits none.
- Not covered: live providers, Windows, real HTTP relay between the public service and the broker.

## 2026-12-04: Muted alerts, the Venmo banners (Claude Code, branch claude/project-thread-atngvv, PR #57)
- Owner report: IMPEX keeps telling him when he gets a Venmo. Cause (read in code, not seen on his machines: the PC was offline): the
  important-email watch (`src/automations/email-watch.ts`) judges every Venmo mail (sender not on the robot list, the prompt says money
  matters). No way to mute one subject existed. ISSUES E-57, ADR-0107.
- New: `src/notify/mutes.ts` (`data/alert-mutes.json`, synced; set and lifted by his own message through `onOwnerMessage`, tools
  `alert_mutes`/`alert_mute`/`alert_unmute` in group `rules`, `IMPEX_ALERT_MUTE`). Applied in the email watch (before the model) and in
  email triggers (`TriggerDeps.muted`). A message the mute reader took is no longer read as a standing rule against spending.
- Verified: `test/unit/alert-mutes.test.ts` 8 pass; with the two hooks reverted, 2 fail. `npm run check` on Node 24: 1732 tests, 1724 pass, 0 fail, 8 skipped; all five evaluations pass.
- Not verified: live Gmail, the PC or the server. After deploy the mute must exist on the server: one message from Michael
  ("stop reminding me about venmo") in the window, or `IMPEX_ALERT_MUTE=venmo` in the server `.env` (owner's go-ahead).
- If the banners continue after that, the cause is a scheduled task in live `data/schedule.json` (not readable from here): `schedule_list`.
- Follow-up (E-73, security audit in PR #59): a mute now reads only the registered domain of the From address (`senderMatches`), never the
  subject, snippet or display name. Spoof cases added to `alert-mutes.test.ts` (9 tests).

## 2026-12-04: Stress test of the free-model fallback, E-60 to E-65 (Claude Code, branch claude/project-thread-pspxyd, PR see ISSUES)
- Done: a seeded offline stress test of the router (every kind of failure at once, one healthy model last) and six fixes,
  each with a test that failed on main: unforeseen answers go to the next model (E-60), `Retry-After: 0` (E-61), failures
  said with HTTP 200 (E-62), a busy server's Retry-After (E-63), failed connections not counted against the allowance
  (E-64), a stalled connection benches nobody (E-65). ADR-0102 has an addendum.
- Verified: `npm run check` (result in the PR). All mocked (`FakeProvider`, stub `fetch`); nothing was run against a live
  provider. The 200-with-error shape is from OpenRouter's documentation, not from a captured body.
- Changed on purpose: `router.test.ts` "code bug in adapter (UNKNOWN) stops without fallback" now expects the next model
  to answer; `scheduler.test.ts` "a failing job ..." uses a failure that is for good (two providers refuse alike).
- Left alone, by design: a plain completion's empty answer (no tools) is still handed on (E-42's own test says so).
- For Codex / OpenCode: verify E-60 to E-65 (revert `src/models/` in a copy; `router-stress.test.ts` must fail 14 of 17).
  A live capture of a 200-with-error body from OpenRouter or Kilo would turn E-62 from "per the docs" into "seen".

## 2026-12-04: E-53 flaky Windows sealer test, root cause (Claude Code, branch claude/project-thread-h4fyem)
- Changed: `src/secrets/seal.ts` (the PowerShell script calls .NET only, no `Add-Type`; the error says why), `test/unit/vault-sync.test.ts`, ISSUES E-53.
- Root cause: the child has no `PSModulePath`, so the first cmdlet cost 12.5 s idle and over 45 s with four sealers at once (measured on a
  GitHub Windows runner; a temporary stress workflow, removed again, is in this branch's history).
- Verified: `npm run check` on Linux, 1726 tests, 1718 pass, 0 fail, 8 skipped, five evals pass. Windows runner: 198 real DPAPI calls under
  load, 0 failures (before: every call timed out under CPU load); real sealer test 1.1 s.
- Not verified: the owner's PC itself (the controller's next `npm run check` there runs the real test).
- Rule for PowerShell children with a cut-down environment: no cmdlets, or pass `PSModulePath`.

## 2026-12-04: E-43, main merged in and the audit's findings fixed (Claude Code cloud session, branch claude/exec-t-013, PR #50)
- Changed: merged `main` (3721275, PR #49 and #51) into the branch; conflicts were `CLAUDE.md` and this file only. Fixed the six
  findings of Codex's audits of 2b32d7e (`docs/exec/reports/R-0001`): `src/app.ts` (`beforeList`: no scout file or `.env` model on
  a gateway before today's list; a fixed Kilo model is held by the list; every entry of an id must be usable; `discoverTurn`: the
  refresh started last wins; one scout run at a time; `mayCall`), `src/models/router.ts` (`RouterOptions.mayCall`, asked before
  every call), `src/models/scout.ts` (a model listed twice: the entry that rules it out decides). ADR-0089 "After the independent audit".
- Behaviour that changed: with the scout on, OpenRouter has no model until its list is read (it had the scout's); `IMPEX_KILO_MODEL`
  is used only once Kilo's list shows it free (it was used as set); a second `runModelScout` during a run returns that run.
- Verified (Linux, Node 24.22, mocked lists and `FakeProvider` only, nothing live): `test/unit/trial-routing.test.ts` 14 of 14 pass;
  on the unfixed source 8 of the 14 fail (the 6 new ones and 2 older ones whose expectations encoded the audited behaviour);
  `npm run check` exit 0: 1738 tests, 1730 pass, 0 fail, 8 skipped; the five evaluations pass (reliability 39/39, playbooks 10/10).
- Not verified: the real Kilo and OpenRouter lists; Codex has not audited this version. The audit's own wording is in the
  controller's log on the PC, which this session could not read: the fixes follow the summary in R-0001 and my own reading.
- Open: the PC controller's own unpushed T-013 revisions (ff5a18a and later) cover the same findings and will conflict with this
  push; it should fetch this branch and drop or merge its copies. Merge and deploy wait for the owner's word.

## 2026-12-04: Executive controller never idle + watchdog (Claude Code, branch claude/project-thread-w5erg3, on top of PR #49)
- Owner rule: something should always be running. New: `src/executive/selfdirect.ts` (GPT cannot direct -> Claude takes authorized work,
  then queue, then open ISSUES rows, then a maintenance sweep; marked self-directed, capped 6/day, owner-only words never picked, no
  directive written in GPT's name, always ends in review) and `src/executive/watchdog.ts` (`watchdog [--recover]`, `loop.json`,
  bounded restarts, owner stop/pause never overridden). `docs/exec/README.md` "Never idle". Scheduled task script registers the watchdog.
- Verified: `executive.test.ts` 38 pass (7 new); typecheck clean; real runs on this Linux box (not the PC): GPT/Claude commands missing ->
  the controller started the open finding itself and failed only at Claude with a backoff; a real daemon frozen with SIGSTOP was found
  `stalled` after 2 minutes (thresholds lowered in that test config) and replaced by a new process, old pid gone.
- Not verified: on the PC (Windows task registration not run: needs the owner's go-ahead for PC scheduler changes); with live GPT/Claude.
- Changed behaviour: a GPT usage limit used to leave Claude waiting; now Claude carries on with self-directed work. One older test updated.

## 2026-12-04: Executive controller live on the PC (Claude Code, branch claude/project-thread-nbzv47, PR #49)
- Changed: `src/executive/`, `src/cli/executive.ts`, `scripts/executive-task.ps1`, `docs/exec/`, ADR-0106, AGENTS/CLAUDE/STATUS/TASKS/DECISIONS.
- Verified: `npm run check` 1711 tests, 1703 pass, 0 fail, 8 skipped; `test/unit/executive.test.ts` 27 pass (mocked). Live on the PC:
  4 cycles without the owner (GPT directive, Claude on `claude/exec-t-013`, controller check, Codex audit, GPT "revise" x3), crash
  and stop tests, branch pushed unattended, scheduled task running the daemon. Report: `docs/exec/reports/R-0001-executive-system-live.md`.
- Not verified: a real usage-limit rest (none hit); a GPT acceptance live (first task still under revision).
- Open: owner's answer on letting GPT-accepted PRs merge; after PR #49 merges, point the PC controller checkout at `main`.

## 2026-12-03: E-43, the remaining trial-model routing paths on Kilo and OpenRouter (Claude Code, branch claude/exec-t-013, PR none: not pushed)
- Changed: one rule `eligibleModel` (`src/models/free-providers.ts`): on Kilo and OpenRouter never a router (`openrouter/free`,
  `openrouter/auto`, `kilo-auto/...`, `kilo/auto`), never an `nvidia/` id, on OpenRouter only `:free`. Asked by the list choice
  (`pickModels`, `usable`), the scout (`judge`, `verifiedModels`), `.env` overrides (`src/config/index.ts`: left out with a start-up
  note, not an error) and `createApp` (`choose`, the probe). OpenRouter's zero-price check is unchanged. ADR-0089 addendum.
- Behaviour that changed besides: a gateway list that was read and offers nothing eligible leaves Kilo with no model (it kept an
  unlisted fallback); a scouted gateway model must be free on today's list; a "Trial use only" entry is not chosen by name;
  through a gateway `IMPEX_SCOUT_TRIAL=keep` no longer admits trial endpoints (it still speaks for NVIDIA's own provider).
- Verified (Windows, Node 24.12, mocked lists and `FakeProvider` only, nothing live): `node --import ./test/temp-sandbox.ts --test
  test/unit/trial-routing.test.ts` on a6e2ac1 0 of 8 pass (the regression returned `openrouter/free` beside the concrete model),
  after 8 of 8; `npm run check` exit 0: 1694 tests, 1687 pass, 0 fail, 7 skipped; the five evaluations pass (playbooks 10/10).
- Not verified: no Codex or OpenCode review (nothing is pushed); the real Kilo and OpenRouter lists were not read.
- Open: the owner's word to push and open the draft PR; Codex audits it; `api.kilo.ai` on the server allowlist is still the owner's.

## 2026-12-03: E-34 verified on Windows (Claude Code, branch claude/project-thread-eumy01)
- E-34 ran on a real Windows PC (origin/main with PR #37 and #41 in): the DPAPI sealer test ran un-skipped and passed (14.7 s in the full suite). All five offline evals passed.
- The same run found `first-run.test.ts` red on that PC. My guess (the machine's provider keys) was only part of it: the root cause is `npm run setup` reading the working folder's stored keys, fixed on main by the deploy thread (`loadStoredKeys` takes a root). My test change was dropped in favour of that fix.

## 2026-12-03: Deployed main 02480d1 to PC and server; setup reads its own folder's keys (Claude Code, branch claude/project-thread-uw6uhj)
- Deployed main 02480d1 (PRs through #46) on the owner's word: server from a836902 (backup ~/impex-backups/pre-main02480d1-20261203T221107Z/
  with rollback.sh), PC from a836902. IMPEX_TELEGRAM_CHAT_IDS was already set in both .env files. Checked on the server: services active,
  health 200, fence on (fenced `cat .env` refused), web_search + fetch_url via /v1/ask, Telegram polling, npm in the fence, Saunders dry run
  with nothing sent. PC: page and health 200, doctor ok.
- Fixed: `npm run setup` loaded stored model keys from the working folder's data/, not the folder being set up (`loadStoredKeys` takes a root);
  first-run.test.ts failed on the PC only. The test now runs setup from a folder with a stored key: failed before, passes after.
- Open: the PC .env has two IMPEX_API_TOKEN lines (the first is stale); owner removes it.

## 2026-12-03: Business playbooks on real free models (Claude Code, branch claude/project-thread-797vgo, PR #46)
- New: `evals/playbooks-live.ts` (`npm run eval:playbooks:live [-- filter] [--report]`): the eight playbooks end to end on the
  keyless free models (no key), mock mailbox, nothing sent or paid, autonomy `full`. Not in `npm run check` (network).
- Live result: 4/8 on main, 7/8 with the fixes (`docs/evals/playbooks-live-2026-12-03.md`). find-leads is slow on free models
  (30+ web reads) and ran past the harness's 6-minute limit.
- Fixed (ISSUES E-37 to E-43, each with a test that failed on main): playbook work at effort high; a playbook's result is checked
  before the task ends (`Playbook.result`, `playbookResultMissing`); `write_document` saves `.md`/`.txt` as `.docx`; a missing
  table file's error lists the files there; `data_table` takes `csv` text; an empty free-model turn goes to the next model;
  discovery never picks NVIDIA trial endpoints or Kilo's routers (`kilo-auto/free`).
- Verified: `npm run check` 1682 tests, 1674 pass, 0 fail, 8 skipped; all six evaluations pass (reliability 39/39, playbooks 10/10).
- Not verified: Groq, Gemini, Cerebras or other keyed providers (no keys in the cloud), a real mailbox, the server or PC.
- Open: E-44 (`IMPEX_MAX_WAIT_MIN` defaults to 0, ADR-0028 says 15). Model quality on Kilo's free models varies run to run:
  expect a different failure on a given day; rerun the live eval after deploys.
- Follow-up the same day (commits 039862b, b4f4092): E-44 (`IMPEX_MAX_WAIT_MIN` default 3), E-45 (playbook research budget: note at
  12 web reads, no more reads at 24), E-46 (overwrite of the file a playbook read is held unless his words ask), E-47 (`/workspace/...`
  means IMPEX's workspace). `npm run check` 1685 tests, 0 fail; live run 5: 7/8, find-leads now saves its list.

## 2026-12-03: E-12, E-05, E-06 (Claude Code, branch claude/project-thread-shpb45)
- E-12 (public sign-up, not live): `src/billing/broker.ts` keeps a third of the usable daily Brevo emails for password
  resets (`resetReserve`, requests carry `purpose`, missing = sign-up), readiness reports `signup`, and the queue
  replaces the drop in `exclusive()` (10 waiting, in order, allowance re-checked in turn); `/api/register` answers 503
  "New accounts are full for today" before any code when the broker says sign-up is full (`signupOpen`); codes are per
  (email, browser) (`email_codes` table replaced on open when it has the old key); `src/public/passwords.ts` has 8
  reserved waiting places for proven requests, served first; sign-up and sign-in also count per IPv6 /48 (`networkKey`).
- E-05: `test/unit/rate-limit-fixtures.test.ts` feeds documented (OpenRouter, Mistral) and reported (Gemini) 429 bodies
  through `OpenAiCompatProvider` and the ledger. Found a real defect: Gemini's daily quota was read as a per-minute
  limit (details dropped, list-shaped errors lost). Fixed in `openai-compat.ts` (`quotaDetails`, list unwrap) and
  `parseRateMessage` (a per-day quota id ignores Google's 1-second retry hint).
- E-06: `.github/workflows/windows.yml` runs `npm run check` on windows-latest (main, by hand, PRs touching
  Windows-sensitive paths).
- Verified: Node 24, `npm run check` as root on Linux: 1672 tests, 1665 pass, 0 fail, 7 skipped; all evaluations pass.
  Each new test was red before its fix. Changed existing assertions: the broker's "parallel requests" test (the second
  now waits, then finds the slot spent), "someone else registering" (the attacker gets their own code), the hand-written
  Gemini string in `limits.test.ts` (no retry for a per-day quota).
- Windows: the first run (PR #45) passed all 6 Windows-only tests; one new test had a too-tight ordering bound, fixed. Report `docs/audit/2026-12-03-windows-baseline.md`.
- Not verified: live Brevo, live provider refusals (no keys here).
- Behaviour to know: a stranger re-registering your email now sends you a second code (theirs, useless to them).

## 2026-12-03: npm works inside the fence (Claude Code, branch claude/project-thread-efrkbu, PR #27)
- Found on the server: a plain `npm` in a fenced shell failed (~/.npm is shut). `src/shell/fence.py` now sets
  `npm_config_cache=/tmp/impex-npm-cache-<uid>` (only if that folder is the user's own and not group/other-writable)
  and `npm_config_update_notifier=false`. Kernel test runs real npm inside the fence: failed before, passes after;
  a planted world-writable folder is not used.
- Open: deploy with the next server deploy.

## 2026-12-03: Small findings E-04, E-07, E-08 (E-13 rejected); PR 41 and 27 merged (Claude Code, branch claude/project-thread-uw6uhj)
- Changed: `impex.mcp.json` / `impex.mcp.example.json` pin npx MCP packages (E-04); new `test/unit/tool-budget.test.ts`
  (tools of the first real request <= 18,900 characters, measured 17,163 to 17,492; pinned npx versions); `docs/ENGINEERING.md` test
  count (E-08). E-13 rejected after Codex's review: the host platform read in `seal.ts` is intended (comment added).
- Verified: the pin test fails on the old configs; `npm run check` on Node 24 (result in the PR).
- Open: server and PC deploy of main waits for the PC (the server is only reachable over SSH from it). Before the
  deploy, each `.env` gets `IMPEX_TELEGRAM_CHAT_IDS` if it lacks one (the old code default), or Telegram goes quiet.

## 2026-12-03: Codex review of PR 37: three fixes (Claude Code, branch claude/project-thread-eumy01, PR see below)
- Codex found 3 real defects in the E-26..E-34 fixes; all reproduced by test before fixing. (1) P1: a retried one-off started a fresh conversation, so a non-email `noReplay` action (payment, post) could run twice; the retry now continues the first try's session (`Job.sessionId`, `resume: true`). My earlier claim that the sent ledger covered this was wrong (email only). (2) Publish/deploy requests were only backed by `site_publish`; any tool named `publish`/`deploy` now counts (Cloudflare Pages). (3) `claimsUnrelatedAction` keyed on any record noun in a sentence; it now judges the record the sentence says was changed.
- Checked: `npm run check` green on Node 24 (new tests in `audit-e26-e34.test.ts`; the retry test fails without the runner change). E-34 on Windows still unverified (PC off).

## 2026-12-03: Fixed the flaky sign-in limit test at its root (Claude Code, branch claude/project-thread-9smnjt, PR see ISSUES E-36)
- Changed: `src/public/accounts.ts` (sliding buckets live one window longer; `charge` takes `sliding`), `src/public/platform-api.ts` (wrong-password counters
  are sliding), `src/public/server.ts` (`now` option, one clock for clean-up and everything else), tests in `public-platform-api.test.ts` (2 new, daily-allowance test
  frozen), `limits.test.ts` and `switching.test.ts` (no wall-clock bound: the general limit is above the hang).
- Verified: both new tests fail without their fix (200 instead of 429); load alone never reproduced the flake (24 parallel runs of the test, 8 of the file, full suite).
  Node 24.23 downloaded and checked against its SHA-256; `npm run check` results are in the PR text.
- Not verified: that this was exactly the failure the E-26..E-34 thread saw (their output was not kept); the mechanism needs a run of over a minute, which a loaded machine can reach.
- Open: only the public-*, model-broker, limits and switching tests were swept for real-clock use; the Telegram, goals and scheduler tests were not.

## 2026-12-03: OpenCode audit findings E-26 to E-34 (Claude Code, branch claude/project-thread-eumy01)
- Each finding was reproduced with OpenCode's own test (PR #29, all ten red on `main`), then fixed at the root; E-31 and E-32
  turned out to be only partly as described (see their rows). E-25 (payment retry on 503) is another thread's.
- Changed: `verifier.ts` (claim checks tied to the request and to the kind of record), `plan.ts` (one success backs one step),
  `extras.ts`/`app.ts` (calendar delete is consequential), `automations/index.ts` (Business OS waits for a legacy engine),
  `compact.ts`/`agent.ts` (a summary of untrusted text keeps the mark for a continued task), `sites.ts`/`intent.ts` (smaller
  always-on tool list), `scheduler/{runner,store}.ts` and `models/errors.ts` (a one-off kept for a retry after a temporary
  failure), `secrets/seal.ts` (45 s timeout, one retry).
- Tests: `test/unit/audit-e26-e34.test.ts` (18 tests, both directions), two `eval:reliability` scenarios (now 38). With
  OpenCode's `test/regressions` from PR #29 applied: 13 of 14 pass; the one red is `P0-1` (E-25).
- Not verified: E-34 on Windows (the sealer was tested with an injected spawn only). Behaviour changes to know about: a
  scheduled one-off can now run twice if the process dies mid-run (it is retried after its delay); a continued task after a
  compaction that swallowed untrusted text starts tainted.

## 2026-12-03: E-25, a payment no longer runs twice after HTTP 503 (Claude Code, branch claude/project-thread-k3bo5o, PR #36)
- Changed: `src/tools/outcome.ts` (503 / "service unavailable" / "upstream connect error" are `ambiguous`; reads keep
  the temporary-failure advice), `src/connections/api.ts` (`noAnswer`: a lost answer to an API write is "did not
  answer", a connection never made names its code; a 2xx write with a broken body is done), ADR-0094 addendum
  (decision reversed), `test/unit/payment-replay.test.ts`, eval scenario `payment-answered-503-is-not-sent-twice`,
  503 expectations in `agent.test.ts` and `execution-evidence.test.ts` changed with the reason.
- Verified: OpenCode's P0-1 fails on main (2 runs) and passes here; every new test and the eval scenario fail with
  the old `outcome.ts`; `npm run check` on Node 24 (rebased on main 1feff80): 1636 tests, 0 fail, 7 skipped; reliability 37/37; all five evaluations pass.
- Not verified: a real payment API (all mocked: stub `fetch`, `FakeProvider`); real gateway 503 bodies beyond Envoy's
  documented text.
- Open: Codex/OpenCode re-verify; PR #29's own P0-1 should pass once it is on top of this; owner's word to merge.

## 2026-12-03: Verified Codex's findings E-18 to E-24; fixed the four OpenCode-reviewer ones (Claude Code, branch claude/project-thread-egtgpj)
- Changed: `scripts/opencode-review/` (`workspaceProblem` refuses a workspace whose `.git/config` holds the job token; `attempt` scans
  the fresh comment and checks the installed OpenCode version against the pin; `plan` subtracts the text the action adds from the
  diff budget), `.github/workflows/opencode-review.yml` (step that moves `.git` out of the folder; each attempt step gets its own
  provider's value for the scan), `docs/engineering/opencode-review.md`, `ISSUES.md` (E-18..E-24 evidence and status; E-25..E-34 are
  OpenCode's PR #29 findings, renumbered because its E-18..E-27 collided), `test/unit/opencode-review.test.ts` (5 new tests).
- Verified: read OpenCode 1.19.6 `grep.ts`, `glob.ts`, `read.ts`, `github.handler.ts` and the action's `action.yml`: grep/glob permission
  is matched against the searched text, not a path; the checkout's token is the one left in `.git/config`; the action appends the whole
  PR body, comments and reviews to the prompt; its cache key ignores `VERSION`. Local repro of the git-directory move (token found
  before, none after, git still works). Each new test fails when its fix is removed (five mutations). E-22..E-24 re-checked on main
  (already fixed; mutations of five go-ahead fixes each fail one test). OpenCode's ten expected-red tests were run: all ten still fail.
- Not verified: a real GitHub run (needs a provider key); that the OpenCode action follows the `.git` pointer file for its own `git fetch`
  (git does; checked locally with git only).
- Also: E-35 (from PR #34): `Accounts.take/used` have a `sliding` mode, used by every rate limit in `src/public/` (daily quotas stay calendar). Reproduced (100 + 100 guesses across an hour edge all allowed), fixed, test fails with `sliding` ignored.
- Open: E-25 (P0, a payment can run twice after HTTP 503) and E-26..E-33 need their own threads; the owner's word to merge.

## 2026-12-03: Main test failures seen in one container (Claude Code, branch claude/project-thread-q9zqmz)
- Changed: `test/node-version.ts` + `test/temp-sandbox.ts` (tests stop at once on Node below 24 with one clear message), `src/public/platform.ts` (`now` option), `test/unit/public-platform-api.test.ts` (three limit tests use a frozen clock), `ISSUES.md` T-01, T-02, E-18.
- Cause: the report (14 failed, 32 cancelled) was Node 22.23.5, not a bug on main: 14 sandbox tests need Node 24's permission model, 32 wait on `unref()`'d timers that Node 22's runner does not keep alive. Reproduced with the same numbers. A separate real flake on Node 24: a 20 s sign-in test straddled an hour edge of a fixed rate-limit window (reproduced by shifting `Date.now`).
- Verified: Node 22: guard prints the message and stops; Node 24.23.0: the edge-shifted run of `public-platform-api.test.ts` passes 18/18 (failed 200 !== 429 before the fix); `npm run check` on Node 24.23.0: 1616 tests, 1609 pass, 0 fail, 7 skipped; all five offline evaluations pass.
- Open: the fixed-window limit gap it found is ISSUES E-35 (renumbered; fixed in the findings thread's PR).

## 2026-12-03: Permanent lead engineer directive installed (Claude Code, branch claude/project-thread-hd3dfq)
- Changed: docs only. `CLAUDE.md` "Permanent Lead Engineer Directive" (hierarchy, authority boundaries, the 10-step cycle,
  standards, evidence rule); `AGENTS.md` rewritten for the same (5979 characters, under the 6000 cut; the Code Review Rules
  keep their text and gain one P0/P1: a `codex/*` or `opencode-qa*` change to application code without the owner's recorded
  exception); `docs/agents/codex-prompts.md` and `opencode.md` are verification-only (they no longer fix product code);
  `docs/engineering/ISSUES.md` is the findings backlog (ID, severity, evidence, reporter, responsible, status, acceptance
  criteria) with E-01..E-17 migrated and Codex's review findings on PRs #17, #21, #28 added (E-18..E-24; closed E-C1..E-C3);
  `TASKS.md` moves the fixes Codex was to make to Claude's queue; `STATUS.md`, `DECISIONS.md`, `opencode-review.md` reconciled.
- Verified: AGENTS.md length measured (5979); the OpenCode reviewer reads only the "Code Review Rules" section, whose heading is
  unchanged. E-18 re-read on main 4f946f5 (`grep: "allow"` still at `scripts/opencode-review/lib.ts:227`). `test/unit/opencode-review.test.ts`
  (reads AGENTS.md): 30 pass on Node 22 with `--experimental-strip-types`. Not run: full `npm run check` (docs only).
- Not verified / assumed: E-19..E-22 are Codex's claims, not re-checked; E-23, E-24 fixes are taken from commit messages.
- Open: Claude evaluates E-18..E-21 next. Older entries below still say Codex fixes bugs or is "tester": they are history.

## 2026-12-03: Standing go-aheads for playbooks, ADR-0105 (renumbered from 0103, which the zero-config PR #22 took first) (Claude Code, branch claude/project-thread-vlyisk, PR #21)
- Changed: `src/playbooks/standing.ts` (go-ahead reader from Michael's own message, store in
  `data/playbook-go-aheads.json`, per-day counts by local day), `playbookHold`/`withPlaybookHolds` take the store,
  `app.ts` reads go-aheads in `onOwnerMessage` after his rules (a message that sets a rule is never a go-ahead),
  `evals/playbooks.ts` 9th scenario, `test/unit/playbook-go-aheads.test.ts`.
- Verified: `npm run check` on Node 24 (with main merged, after both Codex review rounds): 1606 tests, 0 fail; `eval:playbooks` 9/9 (the new
  scenario fails with the go-ahead unwired).
- Not verified: a real mailbox send under a go-ahead; go-aheads are per computer (not synced).
- Open: run tests on Node 24 (`/opt/node24/bin`): Node 22 cancels execution-evidence and notify tests.

## 2026-12-03: Verifier no longer rejects fetched URLs (Claude Code, branch claude/project-thread-9n6aat)
- Reported on the server: after `fetch_url` succeeded the answer was refused with "cites a URL without a successful
  source fetch". Not the egress proxy. Four causes in `src/brain/verifier.ts` / `agent.ts` (see ADR-0094 addendum):
  redirected pages were only known by their final address; continued tasks forgot earlier fetches; markdown and
  punctuation around a URL (`**…**`, `_`, `:`, parentheses) changed the address read; a trailing slash differed.
- Changed: `citationKey`, `fetchedBefore`, `unsupportedCitations` (verifier.ts); sources seeded and the asked-for
  address added (agent.ts). Made-up citations are still refused (tests prove both directions).
- Tests: `test/unit/verifier-citations.test.ts`, two in `agent.test.ts`; `eval:reliability` 33 of 33.
- Not verified: against the live server (no deploy from this thread).

## 2026-12-03: Three-agent coordination docs (Claude Code, branch claude/project-thread-hhq8d5)
- Changed: docs only. `AGENTS.md` rewritten to 5466 characters (under the 6000 cut): team table, coordination protocol, privacy
  rule for free hosted models; Code Review Rules unchanged. New `docs/engineering/{STATUS,TASKS,ISSUES,DECISIONS}.md`; this log
  moved from `docs/agents/HANDOFF.md` (git rename, no copy left); `docs/agents/codex-prompts.md` now the reliability role;
  new `docs/agents/opencode.md` (privacy, unverified model table, first task Q1, other prompts); `CLAUDE.md` points here.
- Verified: `npm run check` on Node 24, Linux as root, before and after the doc edits: 1544 tests, 1537 pass, 0 fail, 7 skipped;
  reliability 31/31, playbooks 8/8. ISSUES rows E-01, E-03, E-04, E-06, E-07, E-08, E-09, E-13 were checked in the code.
- Not verified / assumed: OpenCode's models (names from the owner; limits, terms and quality unchecked); that the `opencode-qa`
  branch exists (not created here); deploy state in STATUS comes from project notes, not from the servers.
- Open: PR #20 merged while this was open and its entry followed the rename after a conflict fix; PR #21 will do the same:
  if it conflicts, put its entry at the top of the new file. OpenCode runs Q1 first. Owner: close PR #9, decide E-09.

## 2026-12-03: Durable background goals, ADR-0104 (Claude Code, branch claude/project-thread-0d3git, PR #57)
- Changed: `src/goals/store.ts` (`running`/`cutOff`/`interrupted`, `recoverRunning`, flushed save + `goals.json.bak`),
  `src/goals/worker.ts` (carry-on as a continuation, crash-loop stop, 90-min watchdog, growing waits, passing vs lasting
  faults, done needs evidence), `HandleOptions.resume` in `src/orchestrator.ts`, `runWithin` in `src/tools/registry.ts`
  (a call ends when its task is stopped), `splitResumable` keeps goal sessions out of the restart report.
- Verified: `npm run check` (Node 24, Linux): 1555 tests, 0 fail, 7 skipped; reliability 33/33. The three new
  kill-and-resume scenarios (real child process killed inside a goal's tool) fail on `main`: 2 payments, a false
  "done", 4 crashes in a loop. New unit tests: `test/unit/goals-durable.test.ts` (13).
- Not verified: on the PC or the server (not deployed); a real out-of-memory kill (simulated with `process.exit`).
- Open: deploy with the next combined deploy.

## 2026-12-03: Zero-config first run (Claude Code, branch claude/project-thread-q6p7pb)
- Changed: `src/setup/` (first-run .env, status report, plain-language errors), `src/cli/setup.ts` (`npm run setup`),
  `start-impex.cmd`, `GET/POST /v1/status` + `/status` page + Settings "Setup status", config starts with no key (open
  endpoints) unless `IMPEX_KEYLESS=off`, doctor findings carry an `id`; ADR-0103, README, guide, `.env.example`.
- Verified: `npm run check` 1559 tests, 1552 pass, 0 fail, 7 skipped; all five offline evaluations pass; new tests `first-run`, `friendly`, `status`; a real zero-key server
  start on Linux answered `/health` and `/v1/status`.
- Not verified / assumed: `start-impex.cmd` on Windows; the Electron window; pasting a real key on the status page; the
  live checks against real services.
- Also: `IMPEX_TELEGRAM_CHAT_IDS` now defaults to empty (was the owner's chat id); the status page flags a bot with nobody
  allowed. Before deploy, the owner's PC and server `.env` must set it explicitly (this PR edits no `.env`).
- Open: owner decides on merge and deploy.

## 2026-12-03: Security audit follow-up: fence egress, Chrome without keys (Claude Code, branch claude/project-thread-9flxk2)
- Changed: `IMPEX_FENCE_PROXY` (fence.ts, fence.py): shells and scripts leave only through the fence's own proxy or
  none; connectors and browsers keep IMPEX's (`egress: "service"`). Units `deploy/impex-egress-fence.*`,
  `impex-egress-fence-relay.service`, drop-in `97-fence-egress.conf`; the relay takes its port and socket from env.
  Chrome is started with `childEnv()` in all three places.
- Verified: fence tests as an ordinary user with the kernel fence (proxy env set and removed, 3128 refused with "off");
  `chrome-env.test.ts`; `egress-proxy.test.ts` (fence unit refuses ntfy.sh, Telegram, public web). Full check below.
- Not verified: the units on the server (not installed; needs the owner's deploy).
- Open: install the fence egress units on the server (steps in `docs/zero-cost-egress.md`).

## 2026-12-02: Codex's sweep merged; its 6 cloud-only failures fixed (Claude Code, branch claude/project-thread-efrkbu)
- Codex's evidence fix (PR #15) cherry-picked onto main unchanged. The 6 failures it reported were real:
  `processes.test.ts` counted zombies as alive when PID 1 does not reap (reproduced with `unshare --pid --fork`:
  4 fail before, 6 pass after); `ui-check.ts` started Chromium without `--no-sandbox` on Linux, so it died as root
  (reproduced with /opt/pw-browsers/chromium: fail before, pass after); `fence.test.ts` crashed loading on a
  read-only home: its fixture now falls back to the working folder (never a temp folder), so the kernel test still
  runs (checked as an ordinary user with HOME read-only: 8 pass); Codex's review caught a first version that skipped.
- Verified: `npm run check` on Node 24 as root: 1522 tests, 1515 pass, 0 fail, 7 skipped; reliability 31/31,
  playbooks 8/8. Fence tests as an ordinary user: 7 pass, kernel test included. Node 22 cancels many tests: use 24.

## 2026-12-02: Free-model fallback and quota hardening (Claude Code, branch claude/project-thread-49ghdc, PR #13)
- Changed: `src/models/router.ts` (timed provider disable, new key lifts old refusal, shared-allowance rest, provider
  breaker, decaying per-kind health, persisted benches), `limits.ts` (`sharedAllowance`), `tools.ts` (shows "failing
  lately"), `src/app.ts` (a provider off for a refused key takes a new key), ADR-0102, `CLAUDE.md` status.
- Verified: Node 24, `npm run check`: 1510 tests, 0 fail, 7 skipped; all four evaluations pass (reliability 30/30).
  New: `test/unit/router-resilience.test.ts` (12), one app-level re-key test in `limits.test.ts`.
- Not verified: against live providers (no keys in a cloud session); real shared-quota wording of OpenRouter/Gemini.
- Open: owner decides on deploy. Under Node 22 the sandbox tests fail (need Node 24: `export PATH=$HOME/.local/node24/bin:$PATH`
  after `bash scripts/codex-setup.sh`).

## 2026-12-02: Code Review Rules for Codex's automatic review; Windows browser path fix (Claude Code, branch claude/project-thread-efrkbu, PR #14)
- Changed: `AGENTS.md` "Code Review Rules" (what Codex's automatic PR review flags as P0/P1; file stays under 6000
  characters for IMPEX's project-instructions reader). `src/browser/internal.ts` `useInternalBrowser` recognises a
  Windows (backslash) path to a local `@playwright/mcp` copy.
- Verified: new assertion in `internal-browser.test.ts` failed without the fix, passes with it; GitHub check green.
- Open: owner turns on Automatic review at chatgpt.com/settings/code-review. PR #12's server deploy goes out together
  with PR #16 (one combined deploy).

## 2026-12-02: Security audit of the newest surfaces (Claude Code, branch claude/project-thread-9flxk2, PR #17)
- Changed: fence handles listening ports and keeps 9333 for IMPEX's Chrome only; no links in shared temp folders;
  `hiddenInput` fails closed; durable owner stop in the model broker; owner's provider file overrides the catalog;
  public "private" sticks to the account and to background tasks; reset/sign-in limits that leaked or locked people out.
  Report: `docs/audit/2026-12-02-security-audit-new-surfaces.md` (8 fixed, open items with reasons).
- Verified: `npm run check`: 1506 tests, 1499 pass, 0 fail, 7 skipped; offline evaluations pass (reliability 30/30).
  Fence tests as an ordinary user (kernel fence active): 8 pass, the new kernel attacks fail without the fix.
- Not verified: on the live server (not deployed); Chrome under the new fence on the server (the server has no Chrome).
- Open: egress allowlist for fenced children (deploy change), `baseEnv()` for Chrome, see the report's "Open".

## 2026-12-02: Business playbooks, ADR-0101 (Claude Code, branch claude/project-thread-vlyisk, PR #16)
- Changed: `src/playbooks/` (8 playbooks as built-in skills, calculators `receivables_aging`, `compare_periods`,
  `plan_dates`, drafts-first hold composed into the app's gate), `data_table` `categorize` step, `data` intent words,
  `HandleOptions.request` / `TaskOrigin.objective` for unattended runs, `evals/playbooks.ts` added to `npm run check`.
- Verified: `npm run check` on Linux (Node 24): 1512 tests, 1505 pass, 0 fail, 7 skipped (Windows-only and root);
  engineering, sales, business, reliability (30/30) and playbooks (8/8) evaluations pass. With the hold switched
  off, 3 of the 8 playbook scenarios fail.
- Not verified / assumed: real Gmail drafts, real accounting or bank exports, live lead research; the reply quality of
  a free model following a playbook (only scripted models run offline).
- Open: playbooks are seeded only with `IMPEX_SELF_IMPROVE=on`; if the server runs without it, the calculators and the
  hold still work but the playbook steps are not offered there.

## 2026-12-02: Main regression sweep (Codex, branch codex/regression-sweep-2026-12-02)
- Changed: completion evidence considers only later successes. At `src/brain/evidence.ts:60`, two identical
  sample-add calls with outcomes success then failure used to report done. Expected incomplete and a failure note.
  Added a unit test and a reliability scenario that both failed before the fix, plus MCP named-bin coverage.
- Verified: `npm run check` at main `3823388`: 1486 pass, 6 fail, 6 skip. Branch: 1488 pass, same 6 fail, 6 skip.
  Typecheck passed both. 55 focused tests and all four offline evaluations passed separately, reliability 31/31.
- Not verified: live integrations and deployment. Reviewed recent broker, cloud goal, Telegram, MCP, egress,
  and Linux test changes against their offline coverage.
- Open: Codex Cloud has a read-only home for the fence fixture, Chromium startup fails in the owner UI check,
  and four process cleanup tests time out because PID 1 leaves terminated children unreaped.

## 2026-12-02: Server reads the public web; Codex's role is tester and QA (Claude Code, branch claude/project-thread-efrkbu)
- Owner chose public web reads for the server (ADR-0083 amendment): egress proxy `IMPEX_EGRESS_PUBLIC=1` with paid
  APIs refused by name; `fetch_url` and the workspace browser's proxy go through it. Tests: `egress-proxy.test.ts`.
- The Playwright browser server cannot run inside `impex.service` (no AF_UNIX by design): removed from the server's
  MCP list (backup in ~/impex-backups/pre-pr11-20261202T230433Z/), +53 MB free.
- Owner set Codex's role: tester and QA (`AGENTS.md` "Roles", prompts in `docs/agents/codex-prompts.md`).
- Open: deploy the proxy and unit change to the server (root), then check a real `web_search` and `fetch_url`
  from inside the service with the PC off.

## 2026-12-02: Server browser tool runs from ~/impex-tools again (Claude Code, branch claude/project-thread-efrkbu)
- Cause: the ADR-0100 deploy copied the repo's impex.mcp.json over the server's own, so the browser server became
  `npx -y @playwright/mcp@latest`, which the fence and egress allowlist block by design (npm refused, every boot).
- Server fixed by hand 23:16Z (entry back to node + ~/impex-tools cli.js, `--browser chromium`; backup in
  ~/impex-backups/pre-pr11-20261202T230433Z/): `mcp_connected browser tools 32`, fence on, website 200.
- Code: `src/mcp/local-install.ts` runs any `npx <package>` MCP server from its copy in ~/impex-tools when one exists,
  so a config overwrite can't break it again. Tests: `test/unit/mcp-local-install.test.ts`.
- Not verified: a real page opened by the server's browser tool under the fence (Chromium starts on first use).
- Rule: deploys to the server never copy impex.mcp.json or .env.

## 2026-12-02: GitHub runs npm run check on every PR (Claude Code, branch claude/project-thread-efrkbu)
- Changed: `.github/workflows/check.yml` (Node 24, `npm ci` without Electron, `npm run check`; read-only token,
  no secrets); `AGENTS.md` mentions it.
- Verified: `npm run check` as an ordinary (non-root) user on Linux, like GitHub's runner: 1497 tests, 1490 pass,
  0 fail, 7 skipped (6 Windows-only, 1 root-only); the kernel fence test runs and passes there.
- Not verified: the first real run on GitHub (shown on the PR). Private repository: it uses the account's included
  Actions minutes (about 1.5 minutes a run); at the default $0 Actions budget it stops instead of billing.
- Open: none.

## 2026-12-02: Codex cloud can work on the repository (Claude Code, branch claude/project-thread-efrkbu)
- Changed: `AGENTS.md` (shared rules and commands), `scripts/codex-setup.sh` (Node 24 + `npm ci` in a Linux
  container), `npm run check`, this log; `CLAUDE.md` and `README.md` point to them.
- Linux fixes the clean run found: code tools refuse backslash paths into `data/` on Linux; the fence refuses to
  start as root (root read the parent's environment through it); desktop tool tests name their platform; Claude
  reports of one millisecond sort in order (was a flaky test).
- Verified: fresh clone on Linux starting from Node 22, both setup paths (nvm, and the nodejs.org tarball with its
  checksum): Node 24 installed and on PATH for a new shell. `npm run check` as root: 1497 tests, 1490 pass,
  0 fail, 7 skipped (6 Windows-only, the kernel fence test as root); all four evaluations pass (reliability
  30/30). Fence and security tests as an ordinary user: 18 pass, kernel fence test included.
- Not verified: a real Codex cloud run (needs the owner's ChatGPT account and environment set-up); that the
  server runs IMPEX as an ordinary user (the deploy files say so; if it ran as root the fence would now refuse
  and the Business OS would stay off computer control, which is the safe side).
- Open: owner creates the Codex environment for `michaelhaber0/impex` with setup script `bash scripts/codex-setup.sh`.
- State before this: everything up to ADR-0100 merged to `main` (PR #10); Saunders Business OS stays in dry
  run (nothing sent) until the owner says go live; public AI stays off until a provider's terms are reviewed.
