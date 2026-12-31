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

## 2026-12-31: Learning by doing, research when stuck, the Learned tab: parts 3 and 4 of the learning system (Claude Code, branch claude/project-thread-0jrop3, PR #456; E-2832..E-2837, ADR-0511..0513)
- Changed: `src/knowledge/practice.ts` (`knowledge_tried`, tries recorded from a task's calls, the line on a second failure), option `stuck` of `createToolRegistry`, fields `expect`/`check` on a note, tab Learned in `src/http/web/app.js`.
- Verified: `knowledge-practice.test.ts` 6 pass (mocked: calls fed by hand, no model); the tab by hand in headless Chromium on practice data (`/mnt/project-files/learning/learned-tab.png` in the project files).
- Not verified / assumed: a live model calling `knowledge_tried` or following the stuck line; the tab in the installed window on the PC.
- Open: Dive's own session (its thread); search by meaning; frames of YouTube videos.

## 2026-12-31: Learning from videos, part 2 of the learning system (Claude Code, branch claude/project-thread-0jrop3, PR #456; E-2829..E-2831, ADR-0510)
- Changed: `src/knowledge/video.ts` (`learn_video`: YouTube data, transcript with times, sections; four states), `watch_video` files what it saw as a source, `knowledge_keep` takes "v1"; the group `knowledge` is preloaded when a request speaks of a video.
- Verified: `knowledge-video.test.ts` 3 pass with a stub `fetch` (mocked); typecheck. Live from the cloud container YouTube refuses (429): only the metadata path was seen there.
- Not verified / assumed: a real YouTube transcript read by IMPEX on the owner's PC; a free model using `learn_video` in a conversation.
- Open: no frames of a YouTube video (terms); ADR-0511..0513 as below.

## 2026-12-31: One knowledge store for IMPEX and Dive, part 1 of the learning system (Claude Code, branch claude/project-thread-0jrop3; E-2820..E-2828, ADR-0509)
- Changed: `src/knowledge/` (store, tools, shared.ts for Dive), wiring in `src/app.ts` (store, tool group `knowledge` preloaded when notes fit or the request is research, one code-built prompt line, Dive's teacher wrapped), routes `/v1/knowledge`, backup, sync and own-state lists, intent words for research, `evals/learning-live.ts`.
- Verified: `npm run check` (see the PR); `knowledge.test.ts` 13 pass; live on keyless free models `npm run eval:learning:live` (`docs/evals/learning-live-2026-12-31.md`).
- Not verified / assumed: the owner's PC and the server (not deployed when this was written); Dive's own session using the store (its thread adds the calls); retrieval by meaning does not exist.
- Open: ADR-0510 videos, ADR-0511 learning by doing from step records, ADR-0512 skills made from notes and research when stuck, ADR-0513 the page in the app. `src/dive/` belongs to the Dive thread.

## 2026-12-31: IMPEX for Linux, with Dive's hands (Claude Code, branch claude/project-thread-480yeq; E-2760..E-2765, ADR-0500, ADR-0501)
- Changed: `src/desktop/mac/{main,updates}.cjs` know Linux (`kind`, `~/.local/share/IMPEX`, `/proc`, a menu entry); `electron/main.cjs` (the Linux app is its own
  launcher, "Open when I sign in" as a file in `~/.config/autostart`), `installed.cjs`, `launch.ts`; new `scripts/{build,check}-linux-app.ts` (.deb and .tar.gz, x64 and Arm);
  new `src/dive/linux/{hands.py,apps.ts}`, `hands.ts` (Linux branch, `linuxHandsEnv`), `app.ts`, `prompt.ts`; `scripts/dive-hands-check-linux.ts`, `scripts/linux/window.py`;
  `pc-app.yml` (jobs `linux`, `linux-arm`, `try-linux`; `publish` needs `linux`), new `linux.yml`; the site's Linux button.
- Verified in a Linux container: the app check 16 of 16 steps (real package, Electron, Node, IMPEX; as root, so Chromium's guard was off there), the hands check 22 of 22
  (real X11 mouse and keyboard, GTK, a page in Chrome), `window-check "--only=Dive:"` 15 of 15, `linux-app.test.ts` and the Dive, pc-app and mac-app tests.
- Not verified: a person's Linux computer or desktop, Wayland (no hands there by its design, ADR-0501), Google's real model on Linux, Firefox, Qt, the login in the Linux app.
- Open: never name a commit from before this one in `deploy/live-pc.json` (nothing would be published). E-2765 (Wayland) only if the owner asks.

## 2026-12-30: T3 Code inside the IMPEX app, with low memory use (Claude Code, branch claude/project-thread-u9pt2h, PR #438; E-2700..E-2703, ADR-0491)
- Changed: new `src/desktop/electron/t3code/` (`release.cjs`: the pinned version and SHA-256 of each archive; `server.cjs`: start, stop, when it is unused; `t3code.cjs`: the window),
  `main.cjs` (tray menu "T3 Code", the link `impex://t3code`, its pages' own rules, no self-restart under it), a button in the app's page, `scripts/check-t3code.cjs`, `t3code.yml`.
  IMPEX ships none of T3 Code (github.com/pingdotgg/t3code, T3 Tools Inc.): the first opening downloads its own release.
- Verified: `t3code.test.ts` 19 pass (stand-ins). The real Electron with T3 Code's real release on GitHub's Windows, Mac (Apple chip) and Linux: 15 of 15 steps each
  (download and checksum, signed-in page, own store, stays at its address, memory, closed page, stopped server, reopened). Numbers: `docs/evals/t3code-memory-2026-12-30.md`.
- Not verified: a coding agent run through it (none was signed in), a person's PC or Mac, T3 Code's own desktop app for comparison, the app's tray menu and button by hand.
- Open: nothing. A newer T3 Code: change the version and the five checksums in `release.cjs` from that release's SHA256SUMS, then run the workflow.

## 2026-12-30: Live Dive without hunting for a key: one's own free key, in the bar (Claude Code, branch claude/project-thread-rh66sx; ADR-0494, E-2720)
- Owner asked to make his Gemini key public for all Dive users. Not done: read in Google's documentation, one free key carries about one Dive (65,000 tokens a minute per project) and its terms rule out other people's screens, EEA/UK users and under-18s on an unpaid key (ADR-0494).
- Built: `dive/key.cjs` + the bar: "Open Google's key page", paste, "Use it"; IMPEX tries and stores the key over `/v1/models/key`; the settings point there when Live has no key.
- Checked: `dive-window.test.ts` (new test), `dive-http.test.ts`, typecheck; the bar's page in Chromium with a pretend window (picture in the PR).
- Not checked: the real Electron window with a real new key. Open: the owner's choice (card in the thread): a paid key for everybody, or stay with this.
## 2026-12-31: Dive stands still when Google's live model goes silent (Claude Code, same branch, PR 439; E-2692)
- Real runs on the owner's PC, Google's live model on the Free project, hidden window, simulated hands, https://www.tests.com/practice/math-test (80 questions): commit a3e7eb95 run A 2 answered in 5.5 min (silent 100 s after the second answer), run B 58 answered in 6 min (silent from 180 s on); commit 42b05d6 (push after 10 s, new talks after 12, 18, 27 s) 51 answered, 47 right, in 6 min, silent 120 s through three new talks. So faster pushes alone do not cure it.
- Change: `DEAD_OWED_MS` 10 s, `DEAF_LIVE_MS` 12 s, growth by 1.5 up to `DEAF_STEADY_MS`; after `DEAF_HANDS_OVER` (2) fruitless new talks `think("private")` with `handedOver`, `takeOver()` tells the new model the job, `backSoon` brings Live back after a minute (not while a step runs; while the other model only thinks it does). Without a private model Live is kept and renewed as before.
- Not known: why Google goes silent (no error, no close; a connection refused with 1006 five times in 30 s was seen once at the start of a run). Mocked: everything in `dive-session.test.ts`. Real: the runs above; results in the project files, dive/probe-pr439-real-runs.txt.

## 2026-12-30: Dive on a real test page, and the owner's list of faults (Claude Code, branch claude/project-thread-93wz15; E-2689..E-2691)
- Owner, 22:14Z to 22:31Z: Dive thinks and does nothing, circles the wrong word, cannot do tests.com/practice/math-test, should type like a person, take its time, wait when a page makes it wait, reach the web, never ask.
- Changed: `answers.ts`, `aim.ts` (`questionsOf`, `cutOff`, new `inLine`), `session.ts` (`afterStep` can say a step failed; `lookUp`; `wordsAt` for marks), `steps.ts` (`after` may return `{ failed }`),
  `actions.ts` (tool `look_up`, `target` on a mark), `learn.ts` (`createFinder`), `prompt.ts`, `store.ts` + `bar.html` (setting `typing`, "Like a person" at first), `Hands.cs` and `Hands.swift` (a person's pace; Windows tells each read word's box).
- New way to try a real page: `xvfb-run -a node scripts/probe-dive-test.ts --dry --url=https://...` (hidden Electron window, hands simulated from the page, a pretend model that takes the first choice). Electron's binary: `node node_modules/electron/install.js`.
- Verified: Dive's unit tests (mocked), `tsc`, the real page and both made-up pages with the pretend model.
- Not verified: Google's real model on that page, the real mouse there, the typing pace and the word boxes on a real Windows PC or Mac (the helpers compile only on GitHub), "thinks, does nothing, thinks again" (nothing in the code explains it yet; read `data/log.jsonl` on his PC for such a minute).
- Never asks: that is the setting "Ask me before risky steps" (`asks` in `data/dive.json`); its default follows `IMPEX_AUTONOMY` and stays. The one press before a payment stays.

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
