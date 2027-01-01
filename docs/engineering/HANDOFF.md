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

## 2027-01-01: IMPEX finishes more of its own work: what real jobs showed, four repairs (Claude Code, branch claude/project-thread-us7t58, PR #515; ADR-0525, E-2920..E-2927)
- Measured first: the job records of the owner's PC (404 of 1,545 commands failed, about 125 only because a model wrote bash for Windows PowerShell 5.1; 38 of 59 timeouts at the default limit) and a new live battery, `npm run eval:work:live` (`evals/work-live.ts`).
- Changed: new `src/shell/for-powershell.ts` and `src/shell/time-limit.ts`, used by `run_command` (`pc.ts`) and `shell` (`code.ts`); `src/brain/agent.ts` (`OWN_NOTE`: IMPEX's own tool notes are marked as its own); `library.ts` (`recall_past` leaves out the running request); `completion.ts` (`ownCheck`).
- Verified: `for-powershell.test.ts`, `own-notes-e2921.test.ts`, `time-limit-e2927.test.ts`, `planning-engine.test.ts` "E-2923", two new `eval:planning` cases (scripted models, stand-in shells; each failed before its repair). Real Windows PowerShell 5.1 on GitHub's Windows machine: the two "real PowerShell" tests. Live, free models, a container: 7 of 11 on main c0be844, 9 of 10 after (`docs/evals/work-live-2027-01-01.md`), one run each.
- Review (thread "Review changes before they go live", 48 lines run in bash and PowerShell 7.4): a line with `&&` ran nothing in 5.1 before, so translating it brought its other bash parts to life (`test -f .env || cp .env.example .env` wrote over `.env`); `ownCheck` let 14 of 15 skipped errands end "done". The reviewer's patch is in unchanged: a chain runs only when each part says the same in both shells (`same`), `ownCheck` covers only what IMPEX itself made, a server or watcher keeps the usual time limit, `find -maxdepth` beside names (5.1 ignores `-Depth` with `-Include`).
- Not verified / assumed: the owner's PC with a real model writing bash; a week of his jobs after the change; whether `Select-Object -First` leaves a stopped program's exit code behind in 5.1.
- Open: E-2924 (small jobs take 1 to 2 million characters of prompt), E-2925 (calls nobody asked for at a job's end), E-2926 (customer data needs a private model). Not translated on purpose: `rm -rf`, heredocs, `sed`, `awk`, `xargs`. Count the PC's failed commands again after a week: `data/tasks.jsonl`, steps of `run_command` and `shell`.
## 2026-12-31: Dive on tests: twice as fast, hands in, written answers and boxes (Claude Code, branch claude/project-thread-93wz15; E-2807, E-3000..E-3007)
- Changed: `src/dive/session.ts` (`afterList`, `aheadSoon`, `workedOut`, `aheadFor`, `checkSoon`), `second.ts` (`saidOf`, `linesOf`, names `ITEMn`), `answers.ts`, `names.ts` (bets, autopay, "Score my test"), `goal.ts` (`quiet`), `prompt.ts`; probes `scripts/probe-dive-test.ts` (through the app's router, `--page=hard`, ten minutes on a real page) and `probe-dive-page.cjs` (an input button has its name).
- Verified: all `dive-*.test.ts` (fake brain, no network). Real, owner's PC, Google's live model, simulated hands, https://www.tests.com/practice/math-test, one run each: all 80 answered after 528 s and not handed in before; after 273 s, handed in after 290 s, the page's own score 79 of 80. Made-up hard test (`--page=hard`, 16 questions with written answers and boxes): before (7986618e) 15 of 16 answered and right, one box question left empty, handed in after 269 s; with E-3003 alone (c6fe089b) 14 of 16 in 151 s; after (940e96c3) 16 of 16 answered, 15 right, handed in after 146 s; one run each, and the one miss came while every free model was at its limit (no worked-out answer for that question).
- After the review (2027-01-01, E-3006 and three faults): a second real run (66a) met every free slow model at its limit and took 560 s, with 69 s of silence and 21 answers clicked twice; the watcher's word now says where the test stands, and a failing slow model rests as long as it says (`stands`, `restOf`). The reviewer's faults: a quiz that uses the same fields for each question got the old answer (`sameAsked`, `keyNow`), a note under the slow model's answer replaced it (`partsOf`, `picked`, `ticked`, `wrote` in `second.ts`), a page that moved after the look made the next click hit the next question (`kept` in `aim.ts`); "Bet $20" and "Autopay $20" as a choice. Each with a test that failed before; the reviewer's scripts `bd1-lines.mjs` 18 of 18, `bd2.sh` 10 of 11 (the page moving back by exactly one question puts a same-named choice at the same place: main does the same).
- Third real run on 9573e79d (67a): all 80 answered after 217 s, handed in after 234 s. It also showed that E-3004's early word does nothing: Google's live model gave no sign to a word sent while the minute's allowance was used up, and "done" came 65 s after the first "reached" as before. The early word (`quiet`, `midJob` in `goal.ts`) is taken out; instead the answer to the first "reached" asks for the second one as the very next call, without a word to the user. Not measured yet.
- Fourth real run on 3840d08c (68a): the second try at E-3004 works ("done" 4.7 s after the first "reached"), but the run was worse than the third: all 80 answered after 312 s and NOT handed in (the model found no "submit" and said so), the free slow models gave out after 32 s. So the answer at the page's end now names the button that goes on or hands in with its number, and an early "reached" is not sent to the top again when every question seen has its answer (`onward`, `seenAll`). In the review (bf1-goal.mjs): the short word keeps the record of what went out, and new words from the user end a claim.
- Fifth real run on fb1e3f76 (69a): all 80 answered after 208 s and handed in after 225 s by itself (the named button was pressed), but 70 of 80 right: the slow models were gone after 32 s and the live model miscalculated alone. So a question that is nothing but a sum is now calculated by IMPEX itself (E-3007, `src/dive/sums.ts`, the `calculate` tool's arithmetic), given like a worked-out answer. E-3004 is open again: the second "reached" came 64.5 s late in this run (the model spoke all the same). A test opened below its top is still sent to the top after an early "reached" (review).
- Sixth real run (71a, 8ff4f236 = joined with main e35b4d86, PR 515): 59 sums calculated, no `think` call, all 80 answered after 221 s, 79 of 80 right by the answers chosen at the hand-in. But the model said "reached" before the page's end, was sent to the top and came all the way down again: handed in after 362 s. Now such a "reached" sends it on down from where it is. (A run before it, 70a, ended at 42 answered, 42 right: the PC lost its network for a moment and Google's connection closed.)
- Seventh real run (72a, e35a6da9, the reviewed code): all 80 answered after 207 s, handed in by itself after 223 s, the page's own score 79 of 80, "done" 65 s after the first "reached" (E-3004 stays open). 58 sums calculated, no `think` call, the slow models failed after 160 s.
- GitHub's window check "Dive: a goal ..." was red on every platform since fb1e3f76: it typed "really?" between the two "reached", and new words from the user end a claim now (review). The check says it both ways now (`scripts/dive-steps.ts`): after new words a first one again, and the second one without words ends the goal.
- Not verified / assumed: the gain over several runs; the real mouse; a real school site; E-3006 in a real run (the state cannot be called up); the careful pace is unchanged; the calculator works only at the quick pace and where a slow model is set up.
- Open: the worked-out answer is one free model's answer, and an evening of probe runs uses the free models up (Dive then works at about its old speed). A one-question-at-a-time quiz counts as one question in "Questions so far" (`answers.ts` knows questions by their fields). Window-check flakes (scroll "up,down" on Ubuntu, Intel Mac goal timing) and `public-records.test.ts:67` are still unrepaired.
## 2026-12-31: Dive is right more often at the quick pace (Claude Code, branch claude/project-thread-93wz15; E-2804..E-2806)
- Changed: new `src/dive/second.ts`; `session.ts` (`checkSoon`, the wait before a scroll or a press that leaves the page), `actions.ts` and `prompt.ts` (`think` at the quick pace), `policy.ts` (an answer naming a price), probes `scripts/probe-dive-test.ts` (`--ask`, WRONG lines) and new `scripts/probe-dive-check.ts`.
- Verified: all `dive-*.test.ts` (fake brain, no network). Real, owner's PC, Google's live model, simulated hands, https://www.tests.com/practice/math-test: 71 of 80 right before, 75 of 80 after, one run each. The check alone through the app's router: 9 of 9 wrong caught, 0 of 9 right doubted.
- Not verified / assumed: the gain over several runs; the real mouse; a real answer of `think` to a spoken calculation (Groq answered 429 to the probe twice); tests whose choices are not radio buttons.
- Open: the probe calls Groq directly and meets its limit (9 of 28 checks lost); the app goes through the router. Window-check flakes (scroll "up,down" on Ubuntu, Intel Mac goal timing) and `public-records.test.ts:67` are still unrepaired.
## 2026-12-31: Connected accounts, part 3: a job goes on by itself after he signed in again (Claude Code, branch claude/project-thread-9du7qx; ADR-0514, E-2870)
- Changed: new `src/accounts/go-on.ts`; `registry.ts` (`endedAt`, `onBack`), `src/app.ts` (the task-end hook, closing), `accounts-waiting.json` in the two data-file lists. After the review (E-2871..E-2875): the job keeps its limits (`agent.ts` marks the finished record), takes its turn (`hub.ts`, the window's runner), yields to Stop and another account, and has a note of its own (`carry-on.ts`).
- Verified: `accounts-go-on.test.ts` 6 pass, `accounts-go-on-review.test.ts` 18 pass (all 18 fail on 8fda9296): the whole app, window and chat, with a pretend Google and a scripted model. The note alone with three free text models: right first call in 26 of 26 tries.
- Not verified / assumed: a real Google account whose sign-in really ended; a real model inside the whole loop; Windows, a phone. Hosted connections do not take part: nothing says that their sign-in ended.
- Open: other providers by their own APIs need an app registered by the owner at each; the real-account tests A to H wait for his three steps at Google.
## 2026-12-31: Dive's lessons from the screen go into the shared knowledge store (Claude Code, branch claude/project-thread-0jrop3; E-2844)
- Changed: `src/dive/session.ts` (optional part `found`, called after `learn` with `worked` was kept), `src/knowledge/shared.ts` (a note without a try; the teacher reads any note with steps), wiring in `src/app.ts`.
- Verified: `dive-session.test.ts`, `knowledge.test.ts`, all `dive*.test.ts` (fake brain, no network). Release 6f38d0b6 (PRs 457, 464, 465) is on the owner's PC as main 5e5af6aa since 11:08Z: health 200, `learn_video` read a real MIT OpenCourseWare lecture and a TED talk there.
- Not verified / assumed: Dive's live model on a real screen keeping a lesson and IMPEX finding it; that needs the owner's window.
- Open: E-2840 (YouTube gives no transcript). No search by meaning.
## 2026-12-31: Dive looks which account is signed in when the user named one (Claude Code, branch claude/project-thread-93wz15; E-2803, for E-2854)
- Changed: `src/dive/session.ts` (`beforeStep`: one hold for a wish, before the first step that sends, pays or deletes; `namedAccount`), `docs/dive.md`.
- Verified: `dive-session.test.ts` "the user named an account ..." failed before, passes now; all Dive unit tests pass (mocked).
- Not verified: any real model on this code, a real browser with two accounts. The count of 12 of 12 comes from the review of PR 465 (its own trial code), not from this code.
- Open: nothing checks that Dive really read the account after the hold; the second press goes through. "send it with a@b.c" and "in the account of my school" are not noticed.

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

