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
## 2027-01-01: The public iMessage number: a text no longer waits behind a photo, and a forget says what stayed (Claude Code, branch claude/project-thread-2ugps6, PR #547; E-2976, E-2979, E-3021)
- Changed: `src/public/imessage-inbox.ts` (a chat's pictures and its other messages wait apart: `held`, `due`, `wake` by kind), `imessage-os.ts` (a new text is never joined to a waiting picture; after a
  refusal for want of a model that sees only the pictures are kept; the late answer waits for a running turn and, five minutes in all, for an unanswered question), `conversation.ts` (two notes for the model),
  `limits.ts`, `forget.ts` (after "forget all of that" the notes that stayed are named and asked about once; "remember that" right after an exchange that goes, goes with it and its answer).
- Verified: `public-line-e2976.test.ts` (12 tests, 10 fail on 3780dda) and `public-line-e2979.test.ts` (30 tests; of the 24 "E-2979" 14 fail on 3780dda, of the 6 "E-3021" 3 do), scripted models and a stub
  Photon; the whole `npm test` and the typecheck on the head, numbers on PR 547. Live with made-up people on keyless free models: `docs/evals/public-talk-2026-12-31.md`, last section.
- Independent review (another Claude thread, `/mnt/project-files/qa/pr547-review/`): two faults in the first cures, both seen again here (5 of its tests failed) and fixed with its diff unchanged: the E-3021 rule
  took unrelated chat along (a game of yes and no, a summary that was offered, small talk), and a photo's answer was put off again after every answer that ends in a question.
- Not verified / assumed: a picture read late by a real model that sees (no keyless model read one; on the server two Gemini models do); the new question on a real phone or with a live model.
- Known limits: a second photo within ten minutes of the note "kept" gets no second note; videos and scanned PDFs are not pictures for the split; a bare "ok" is no yes to the new question; an answer of
  IMPEX that repeats a deleted fact only in other words can stay (after a bare "yes", or elsewhere under 60% of the note's words). This file holds 16 entries until the release is joined.

## 2027-01-01: One joined release instead of four: PRs 527, 514, 528, 529 and 513 go live together (Claude Code, branch claude/project-thread-cyu8p1; PR 530)
- Changed: no code by this thread. The release commit 0199ddaa is main e35b4d86 with 5602e632 (PR 527), f2088ecc (PR 514 with PR 528's 16907f26 inside) and
  eb505e39 (PR 529 with its reviewer's patch). Two files were changed by more than one part: `package.json` (one script line beside the others) and
  `src/orchestrator.ts` (each part's change alone equals its own pull request, by patch-id). On top: the notes of PR 529 (a44b3953), Dive's own join 141474e9 (8d0185f0 with 0199ddaa; notes conflicts only) and
  the go-live commit: `deploy/live.json` names 0199ddaa for updater, owner and line (web stays), `deploy/live-pc.json` names 141474e9.
- Verified: every GitHub check green on 0199ddaa and on 141474e9 (check on Linux and Windows, window, Dive on four machines, phone, browser, the install tries).
  Here on 0199ddaa: `npm test` with 8,397 tests (8,374 pass, 0 fail, 23 skipped), the seven offline evals of `npm run check` and the typecheck, all green. The three reviewers' yes for exactly these commits. Pretend models and phones, unless a part's own entry says otherwise.
  Live by the builders on the joined commits, one run each: made-up users on the public line, 184 of 189 checks (0199ddaa, free models); Dive on the real practice test with Electron 45.8.2 on the owner's PC (141474e9): all 80 answered after 167 s, handed in by itself after 179 s, 79 of 80 counted from the chosen answers, simulated hands.
- Not verified when this was written: the move itself (what was seen afterwards is in `STATUS.md` and on PR 530); the voice on a real phone; a person's Windows
  or Mac window; Dive's gain over more than one run, and the real mouse.
- Traps: push nothing on top of a release commit while its `check` runs: the run is cancelled (one per branch) and the updater waits for it for good. A joined
  branch and the go-live commit go up in ONE push, so that the joined commit keeps the checks of its own pull request. The red `dive (macos-15-intel)` on
  5602e632 was the check, not Dive (E-3008). After an Electron change the PC checkout needs `npm ci` once, with the window closed.
- Open: E-3008 (that check); E-2979 ("forget all of that" on the public number can leave a note worded unlike the list, found with made-up users on the
  joined commit). By hand after the line has moved: `/app-window.jpg` into the server's Caddy list (E-2954).

## 2026-12-31: Faster start, less memory at rest, one Electron, the updater's retry (Claude Code, branch claude/project-thread-b6h2yu; E-2980..E-2985, E-2876, ADR-0534)
- Changed: `src/cli/boot.ts`, `src/app.ts` (`toolsComing`: the interfaces start before the tool servers answered; a job waits for them, 15 s at most);
  `src/shared/room.ts` (`givesBackWhenIdle`); `src/self/guard.ts` (no self-heal where the code is not IMPEX's to write); `deploy/updater/impex-updater.mjs`
  (a merge GitHub does not list yet is "not yet" for 15 minutes, E-2876); `package.json` + lock (Electron 45.8.2 exact, root `postinstall`);
  `src/desktop/electron/dive/dive.cjs`, `phone/call.cjs` (the screen under the permission name of Electron 45); `mac.yml`, `linux.yml` (run on a lock change).
- Verified (before: PC 10.8 s median from `app_started` to `http_started` over 259 starts, server 15 s, 317 MB at rest here): the new tests fail without their change (`start-before-tools-e2980`, `room` E-2983, `self-heal` E-2981, `server-updater` E-2876, `one-electron-e2985`).
  Real Electron 45.8.2 on Linux (xvfb): the whole `check:window`, Dive's 14 steps, `check-phone.ts` 14 of 14; before the change two of them were red.
  Real `serve.ts`: `/health` after about 2 s with a silent tool server; 317 to 186 MB after 36 s of rest. `npm audit` 0 (was 2 high).
- Not verified: a person's Mac; the gain on the server (1 GB, smaller young room) and on the owner's PC until the release is on them; the updater's race for real.
- Traps: Electron's package has no install step any more (`require("electron")` fetches the program on first use): keep the root `postinstall`.
  Under Electron 45 the film of the screen is the permission `display-capture`, not `media`, and the window list of a desktop without a window manager takes 3 s. `--max-semi-space-size` set after the start does nothing.
- Open: nothing in code. The server keeps 11 GB of old copies from before each deploy in the service user's `impex-backups`; deleting them is the owner's word.

## 2026-12-31: The public iMessage number: a voice of its own, and faults seen with made-up users (Claude Code, branch claude/project-thread-2ugps6, PR #514; ADR-0531, E-2960..E-2978)
- Changed: new `src/voice/gemini-tts.ts`; the broker's `gemini` voice and its rest after a limit (`model-broker.ts`, `model-broker-client.ts`); `src/public/`: `conversation.ts` (voices in order, the background sentence, no "no file was made" after a job started), `closing.ts` (`saidOnce`, `ownOrigin`), `forget.ts` (list lines), `claims.ts` ("is sent" about privacy), `imessage-os.ts` (log line `public_imessage_turn`), `calls.ts` (hello: 4 s, begun at the link), `reminders.ts` (a corrected time moves the reminder whatever its new words, "tomorrow" on another day is refused, a model may take back what it set in the same message). `eval:talk:live`: `--set fresh` (ten new people), `--trace`, a photo step.
- Verified: `public-line-e2961.test.ts`, `public-voice-adr0531.test.ts`, `public-line-review-514.test.ts`, two tests in `public-conversations.test.ts` and one in `public-line-abilities.test.ts`, each failing before its fix (scripted model, stub `fetch`). Live with the line's own key and made-up words: Google's voice answered five times in 2.2 to 4.5 s; a model without a free tier refused the key with `FreeTier` quotas, so the key has no billing. Live with made-up people on four keyless free models: `docs/evals/public-talk-2026-12-31.md`.
- Independent review (another Claude thread, `/mnt/project-files/qa/pr514-review/`): five faults in the first cures (E-2971..E-2975) and three in the first reminder rules (`suggestion-2.diff`, 11 of its 12 cases failed), all reproduced and fixed with its diffs unchanged.
- Not verified / assumed: a voice note or a call heard on a real phone; Google's daily limit for the voice; the server's own models (Groq, Gemini) in the measurement; a photo read by any keyless free model.
- Open: E-2968 (free models wander through tools after "I can't"), E-2969 (one "models didn't answer", not reproduced), E-2976 (texts wait behind a photo no model can read). After release: read `public_imessage_turn` on the server for real answer times. If billing is ever switched on for the Google project: `IMPEX_BROKER_GEMINI_VOICE=off` first.

## 2026-12-31: The app people see: answers drawn in full, the window's place, right click and text size, the keyboard, a first start, the download page (Claude Code, branch claude/project-thread-68t93t; ADR-0528..0530, E-2940..E-2954)
- Changed: `src/http/web/` (`app.js`: the markdown part, the palette, shortcuts, tabs, the welcome; `index.html`, `mono.css`, `app.css`), new `src/desktop/electron/comfort.cjs` called from `main.cjs`, `scripts/window-check.ts` (one new step), `src/public/web/messages-landing.*` with the new `/app-window.jpg` (one route in `src/public/server.ts`).
- Verified: `web-markdown.test.ts` 8, `window-comfort.test.ts` 9, `web-keys.test.ts` 4 and `public-landing.test.ts` 3 pass (the first and third fail on c0be8441); axe-core 4.14: 19 failures before, 0 after on 11 screens and 4 site pages; a real Electron window under xvfb: place kept, menus as written, zoom by key and from the page. Independent review (`/mnt/project-files/qa/pr528-review/`): yes with six repairs, all in (E-2951..E-2953). RELEASE NOTE (E-2954): the page is served by the public LINE (7723) behind an exact list of addresses in the server's Caddyfile; `/app-window.jpg` must be added there by hand (`deploy/impex-messages-landing.caddy` says how), until then the page shows without its picture.
- Not verified / assumed: Windows and a Mac by hand, a real screen reader, spelling suggestions, a maximized window coming back, Safari, Firefox and a phone on the download page (headless Chrome with their names).
- Open: the download page is served by the public line's unit, so it shows only after that unit is moved. `mono.css` is a layer of `!important` rules: an override belongs in a later `@layer mono` block. The picture on the page is retaken with the practice model when the window's look changes.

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
- Joined 2027-01-01 with the first release of the night (PR 530 at 0199ddaa = PRs 527, 514, 528, 529; Electron 33 to 45.8.2, and PR 527 changes `src/desktop/electron/dive/dive.cjs`, `places.cjs`, `phone/call.cjs`): conflicts only in these notes. On the join, in a Linux container: all `dive-*.test.ts` 373 pass (fake brain), typecheck clean, and the window check's 15 "Dive:" steps pass in a real window on Electron 45.8.2 (pretend model, pretend hands). Real run on the join with Electron 45.8.2 (73a, owner's PC, a folder of its own with `npm ci`, Google's live model, simulated hands, one run): pictures arrive, all 80 answered after 167 s, handed in by itself after 179 s, "done" 5 s later; 79 of 80, counted from the chosen answers in the log (the model did not read the page's score out; the miss is question 77, "How many hours are in 1/3 of a day?", a question in words, as in 71a).
- GitHub's window check "Dive: a goal ..." was red on every platform since fb1e3f76: it typed "really?" between the two "reached", and new words from the user end a claim now (review). The check says it both ways now (`scripts/dive-steps.ts`): after new words a first one again, and the second one without words ends the goal.
- Not verified / assumed: the gain over several runs; the real mouse; a real school site; E-3006 in a real run (the state cannot be called up); the careful pace is unchanged; the calculator works only at the quick pace and where a slow model is set up.
- Open: the worked-out answer is one free model's answer, and an evening of probe runs uses the free models up (Dive then works at about its old speed). A one-question-at-a-time quiz counts as one question in "Questions so far" (`answers.ts` knows questions by their fields). Window-check flakes (scroll "up,down" on Ubuntu, Intel Mac goal timing) and `public-records.test.ts:67` are still unrepaired.

## 2027-01-01: Chat questions are answered, not turned into jobs: a live test of 80 questions (Claude Code, branch claude/project-thread-04a0ss; E-2900..E-2912)
- Changed: new `evals/smart-live.ts` (`npm run eval:smart:live`, 80 chat questions whose answers code checks); `src/brain/deliverables.ts` (a question about a scene in
  which something is made orders nothing), `src/shared/song-named.ts` + `song.ts` (bold text is a song's name only with a singer or a word of music), new
  `src/brain/unseen-draft.ts` + the checks' wording in `agent.ts` (no "Correction:" about a try nobody saw), `src/orchestrator.ts` + `common-sense.ts` (a message that
  only tells something comes with a sentence saying so; the prompts themselves are unchanged).
- Verified: `smart-chat-e2900.test.ts` 10 pass (each case failed before; no model). LIVE on keyless free models in a container, one run each: the 55 first questions
  45 right and clean before (main c0be844), 52 after; 20 written after the fixes 19; numbers and every question in `docs/evals/smart-live-2026-12-31.md`.
- Not verified: the owner's PC with his keys (memory questions need a model that keeps data private; the container has none), Windows, the public number.
- Independent review (thread "Review changes before they go live", 3aad0a6f): five faults in these repairs, each with a test that failed, cured by the reviewer's
  patch, applied unchanged (`smart-chat-review.test.ts`, 10 tests): orders with a question behind them were lost (E-2906), `onlyTells` took orders, wishes and trouble
  for told (E-2907), `asFirstAnswer` cut the fact away with the opening (E-2908), bold song answers were no longer held against the song (E-2909). None was ever live.
  The live numbers above were measured before the patch; for the 80 questions the patch changes one decision made without a model (`new-plate` is no longer "told").
  LIVE again on the patched head, 13 of the questions, one run: 10 right and clean. The three misses are a model's doing: two told messages were looked up in spite
  of the sentence, and one "only the code" question built a workspace (no decision of the code differs from main for it: its earlier pass was no repair, E-2912).
- Open: E-2904 (tool groups load by loose words), E-2905 (one made-up fact in three tries; a settled fact researched for 157 s), E-2910 (an order whose question asks
  for a date names nothing to make; the same on main), E-2911 ("Celsius only" still got "451 °F" twice), E-2912 ("only the code" sometimes builds a project first).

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
