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

## 2026-12-31: Dive is told what each step changed, knows the user from IMPEX's memory, slow and student writing (Claude Code, branch claude/project-thread-93wz15, PR #457; E-2694, E-2695, E-2800..E-2802, ADR-0506)
- Changed: `src/dive/session.ts` (`whatChanged`: new, gone or "reads the same" after every step of the live model, numbers that stay), `policy.ts` (a bare
  "Subscribe" is no payment only when the window's own words show a newsletter and no sign of money; `lacks: "words"`), `steps.ts` (a one-line field that still
  holds its old text ends the act; keys on a typing step), `prompt.ts` (one paragraph), `about.ts` (`about_user`), `humanize.ts` (style "student", `slips`), typing "slow".
- Verified: Dive unit tests (mocked) pass; `scripts/probe-dive-tasks.ts` on the owner's PC with Google's live model and simulated hands, eight made-up pages
  (tests A to H): before the change 2 of 8 reached; while it was built 5, 6, 6, 7 and 7 (the search test G lost twice in about 110 s, a name saved behind the old one once); on the last four commits 8, 8, 8, 7, 8, 7 and 8 of 8 (lost: G once, since repaired; D once, when Google's model spoke about another subject and made no call for 120 s). One run each, about 15 to 40 s a test.
- Not verified: the real mouse and real websites for A to H; the private model path; `about_user` with the real model; the slow pace on a real keyboard;
  Hands.cs and Hands.swift changes compile only on GitHub. The student style is NOT under 10% on AI detectors (10 of 10 and 9 of 10 called AI).
- Open: Dive does not yet hand what a job taught to the shared learning (`found()`, ADR-0509); "Choose Gold or Silver" beside Subscribe is not seen as money (E-2801).

## 2026-12-31: The learning system tried on the owner's PC (Claude Code, branch claude/project-thread-0jrop3; E-2840, E-2841)
- Changed: `learn_video` names why a YouTube transcript is missing; `knowledge_keep` reads a string of programs as a list; ADR-0510, capabilities and issues say what was seen.
- Verified: on the PC (main db0db571) `learn_video` against two real videos and one that does not exist: data and sections read, transcript empty, the missing one "Unavailable". `knowledge.test.ts` 16, `knowledge-video.test.ts` 3 (mocked).
- Not verified / assumed: `npm run eval:learning:live` on the PC ended 0 of 3 because the free keyless models were used up at that hour; the three jobs pass from the cloud container only. `POST /v1/messages` from a script is refused on the PC by design (only the window and the phone give orders), so no real conversation was driven there.
- Later the same day (E-2842, E-2843): `learn_video` reads video pages that publish their captions or transcript (live: MIT OpenCourseWare, TED, Wikimedia Commons); versions are kept as numbers and linked; `remember` points to `knowledge_keep` for technical how-to. Live from the cloud container: learns-from-a-lecture PASS, newer-version PASS on the fourth run, contradiction PASS on the third (`docs/evals/learning-live-2026-12-31.md`).
- Open: E-2840 (no YouTube transcript without going around the site's protection); Dive's own session and the store (waits for PR 457 on main); a contradiction's doubt and history never taken with a live model.

## 2026-12-31: Connected accounts, part 2: the account list in the window, and Dive knows about accounts (Claude Code, branch claude/project-thread-9du7qx; ADR-0514, E-2854, E-2855)
- Changed: `src/http/web/app.js` ("Your accounts" at the head of the Connectors page), `src/accounts/registry.ts` (`forDive`), `src/app.ts` (one line about accounts after his own rules in Dive's `rules`).
- Verified: `accounts-page.test.ts` in a headless Chrome on the real HTTP server (pretend Google), `accounts-youtube.test.ts` 13 pass, the Dive tests that touch its instructions 209 pass. On the owner's PC part 1's list showed his real Google account and seven connections (2026-12-31 07:12Z).
- Independent review of 70d1c8e1: "Sign in again" did nothing, the rows spoke to the model, Dive's lines sent his account list to Google's live model, pushed out two of his rules and took back what ADR-0443 allows (E-2867..E-2869, fixed with its patch).
- Tried with three free text models and made-up windows: 8 of 12 tries used the account he named, 3 of 9 without the line. Not verified: Google's live model, his PC, YouTube with a real account (the owner was asked for three steps at Google).
- Open: a one-time hold in Dive's code before it acts for good when he named an account (E-2854), who is signed in on a website, a default account chosen in the window, going on after a new sign-in, more providers by their own APIs.

## 2026-12-31: Connected accounts, part 1: account list, Google permissions one by one, YouTube (Claude Code, branch claude/project-thread-9du7qx; ADR-0514, E-2850..E-2856)
- Changed: new `src/accounts/registry.ts` (one list over the Google sign-in, further Gmail accounts and every connection; tool `my_accounts`; `accounts` in `GET /v1/overview`),
  `src/connections/google-services.ts`, `src/tools/builtin/youtube.ts` (group `youtube`), `setup.ts` (a permission asked by itself with Google's incremental authorization; the signed-in
  address kept with the sign-in and compared on every later one; renewal of an ended sign-in), `gmail.ts` (`onSignIn`), `connect_service` (`permissions`), intent words.
- Verified: `accounts-youtube.test.ts` and the security review's `accounts-review-e2857.test.ts` (E-2857..E-2866, its patch applied unchanged) pass; about 700 more tests around connections, mail accounts, prompts, sizes, intent pass; typecheck clean. All against a stub `fetch`.
- Not verified: anything with a real Google account or YouTube channel; the whole suite and the evals here (left to GitHub).
- Open: security review before it goes live; the owner signs in once at Google (YouTube Data API v3 on in his Google project, project not in "Testing"); E-2854, E-2855.

## 2026-12-31: Importing memory has a place in the app, and reads real-shaped answers (Claude Code, branch claude/project-thread-mmc7um; ADR-0503, E-2780..E-2783)
- Changed: `src/shared/memory-import.ts` (a list without its first line, labels, capitals), new `src/memory/bring.ts` (one importer, undo on disk), `own-files.ts`, `app.ts` (`app.bring`), `server.ts` (`/v1/memory/import`), the web app (card on Memory & skills, Menu entry).
- Verified: `memory-import-adr0503.test.ts` and `edit-files.test.ts`; the page in a headless Chrome (copy, paste, import, undo, phone width). The answers are written to the shape of real ones.
- Not verified: an answer of a live ChatGPT or Claude; the installed app on the owner's PC.
- Known limit: without the first line a line that is no sentence about the person can become a note; undo takes the whole import out.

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

## 2026-12-30: every job goes on until it is done, not only a building one (Claude Code, branch claude/project-thread-peuqyp; E-2740, ADR-0454 "Changed 2026-12-30")
- Changed: `src/brain/agent.ts` (`goesOn`, `underWay`: one step of real work is enough, scheduled jobs too, not one that comes round within the hour), `src/orchestrator.ts` (a goal's run gets no `persist`).
- Verified: `every-job-goes-on-e2740.test.ts` (three cases fail on main), `build-goes-on-adr0454.test.ts` unchanged; `npm test` 8,054 pass, 0 fail; scripted models.
- Not verified: a real free model, the owner's PC, the server, a phone. Found in his PC's record of jobs; no job of his was run again.
- Reviewed 2026-12-31: E-2741 to E-2747 found and fixed in the same PR (`every-job-goes-on-review-e2741.test.ts`); also `src/brain/hesitation.ts` (`wantsASay`, `leftToHim`), `src/shared/his-answer.ts` (`endsAskingHim`),
  `src/shared/asks.ts` (`asksWhether`), `src/brain/evidence.ts` (`Unsettled.command`), `src/http/server.ts` (a handed-over job hears of no wait).
- Open: the public number has a loop of its own (`src/public/conversation.ts`) and is not reached by this. Next free: E-2753, ADR 0497. E-2752 (reviewer's third patch, applied unchanged): `ordersTheCure` reads requests through `askedFor`, not words.

## 2026-12-31: App reminders as iMessages on the owner's linked phone (Claude Code, branch claude/project-thread-cneu0z; ADR-0519, E-2880..E-2883)
- Changed: new `src/public/app-link.ts` (the line: register, code, send into the tied chat only, state, wait), `src/notify/imessage-link.ts` (the app: number, code,
  notifier channel `imessage`, kept retries, states), `src/photon/app-chat.ts` (his texts answered by his app after "use my app"), routes `/v1/imessage*`, a tile on
  the Connections page, `IMPEX_IMESSAGE_URL`, the line's host in the egress list, one sentence in the schedule tool. Small additions in `imessage-os.ts`, `imessage.ts`, `outbox.ts`.
- Verified: `imessage-link-adr0519.test.ts` 10 pass: the real line and app code over loopback with Photon as a stub, one of them in headless Chrome through the page
  and the real scheduler. `npm run check`: see the PR.
- Not verified: any real phone, Photon itself, the server's egress fence with the new host, delivery receipts from Photon (stubbed), a long two-way talk on a free model.
- Open: E-2881 (the owner links his phone and presses the test button). The sender is the IMPEX number; his own Apple account needs an always-on Mac (E-2882).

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
