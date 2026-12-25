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

## 2026-12-24: the website builder finishes a site on free models (Claude Code, branch claude/project-thread-715u7p, PR #210; ADR-0360..0362, E-1298, E-1392, E-1399..E-1419, E-1970..E-1989, E-2050..E-2069, E-2130..E-2134)
- Why: on 04699b35 a free model needed 879 s for one site, had 5 of 6 descriptions refused, wrote the form by hand and found no pictures. Nearly every stop was IMPEX's own.
- Changed: `src/sitebuilder/` (new: `spec-read`, `markup`, `fix`, `facts`, `owner-words`, `asked-forms`, `picture-words`, `unfinished`, `hand-edits`), what a passed check stands for in `src/brain/{evidence,deliverables,plan,step-work,carry-on}.ts`, questions nobody can answer in `src/notify/prompts.ts` + `src/chat/{hub,questions}.ts`, bracket repair in `src/models/providers/tool-args.ts`, message boxes in `src/workspace/browser.ts`.
- Verified: every website-builder test file with real headless Chrome, the seven offline evals, CI on the PR. Independent reviewers ran attack scripts four times; every finding is a test or a row in `ISSUES.md`.
- Live (keyless free models, cloud container, $0): seven website runs: PASS 879 s before this work, then 563 s, 840 s and 216 s (the newest); 1 FAIL, 2 not finished, 1 finished but poor. Seven app runs: no full pass, see Open. `docs/evals/live-site-2026-12-24.md`.
- Whoever merges after this: PR 200 gives a call without `workspace` a default, `inItsDescription` (`app.ts`) must resolve it the same way; PR 203's `put`/`noteWritten` is also needed where `.site/edited/`, `takeAlong` and the credits are written; PRs 202 and 207 touch the same lines of `chat/hub.ts`, PR 204 `evidence.ts`, `deliverables.ts` and `plan.ts`: keep both sides, then run every `sitebuilder-*`, `chat-questions` and `execution-evidence` test.
- Not verified: the owner's PC, a phone (E-1410), pictures at a busy time, anyone but a test looking at a finished site.
- Open: E-1412 (half in PR 201), E-733 (a rate, not single runs), E-734, E-740. Next free: E-2135 to E-2139. Small apps on free models: seven runs, two delivered an app that works (runs 5 and 7, 18 to 20 min), neither a full pass: an answer withheld, an app that needs a web server (fixed after them, E-2067 to E-2069, E-2130 to E-2133).

## 2026-12-24: IMPEX for Windows, a download that updates itself (Claude Code, branch claude/project-thread-1og5wy, PR 270; ADR-0412, E-2110, E-2111)
- Why: the owner wants a download on the site, always the latest version, that updates when it is started.
- Changed: `src/desktop/app/` (installer and updater, C#), `scripts/build-pc-app.ts`, `scripts/check-pc-app.ts`, `.github/workflows/pc-app.yml`, `deploy/live-pc.json`, installed mode in `main.cjs`, `IMPEX_OWNER_NAME` (`src/shared/owner-name.ts`), the button on the public page.
- Verified: update logic 261 checks, one with a real Sigstore proof; the rest on a Windows runner in PR 270 (its checks say what passed).
- Not verified: a person's own PC, the Windows warning, a model's answer in an installed copy.
- Owner said yes 2026-12-24 23:15Z. Open: the first release BEFORE the page goes on the site, or the button leads nowhere.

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
- Not verified: a real release through it, npm inside its 400 MB. Open: E-2091; the public line as a further target. The PC updates itself in another thread (`deploy/live-pc.json`).

## 2026-12-24: files that never end, what a web page could take through the browser tool, a window that restarted itself (Claude Code, branch claude/project-thread-t0uwg2, PR 211; E-1767..E-1769, E-1754, E-1940..E-1946, E-1960..E-1969, E-2040..E-2043)
- Why: on 2026-12-23 at 06:02:16Z the server's memory limit ended IMPEX at 820 MB: a file under `/proc` reports 0 bytes and may never end, and `find_files` with words read "the whole file". On the PC, with full access, a web page could have `.env` and `data/` uploaded to itself through the browser tool, and `.env` overwritten (seen with the real `@playwright/mcp` 0.0.86 and made-up files). After its update the PC's window restarted itself once because its files had been read.
- Changed: `src/shared/read-start.ts` (new: reads by what is there, up to a limit, never waits for a pipe), used in `src/tools/builtin/{pc,code,trust,github,library,project-instructions}.ts`, `src/shell/opened.ts` and seven other readers; `find_files` checks every folder it opens; it, `code_search` and `code_outline` let the rest of IMPEX run, and a pattern that never ends is turned down after a second (`src/shared/turns.ts`, new). `src/governor*.ts`, `src/mcp/browser-target.ts`: uploads (what counts as asking for one: `src/governor-uploads.ts`, new), page scripts, drops, pop-ups, keys and odd addresses after outside text, and a click goes by the name the page gives the control, read again right before (ADR-0087, ADR-0099). `src/mcp/tools.ts`: where the browser saves; `src/automations/health.ts`: what the clean-up may take. `src/desktop/electron/changes.cjs` (new). `src/self/guard.ts`: a `data` folder that is a link. What strangers send: `src/tools/builtin/data.ts` (a new Excel reader; a table that was cut says so), `src/shared/{xml,stars}.ts` (new) for feeds, a shop's page, robots.txt and names with `*`; answers from elsewhere end at 2 MB (`readCapped`). New: `npm run check:browser` (a bad page and ordinary jobs against the real browser server and IMPEX's own Chrome; job `browser` in `windows.yml`) and `scripts/rehearse-owner.ts` (the owner's IMPEX moved from one release to another and back, made-up data, real processes).
- Verified: `npm run check` is green on GitHub's Linux and Windows at the commit that is merged, all seven evals with it. `npm run check:browser`: 15 of 15 here and on GitHub's Windows; main (1c32542) 5 of 15. `npm run check:window`: 12 of 12 on both. Rehearsed there and back from 04699b3 (server) and 1c32542 (PC): every check passed. Each fix has a test that failed before. Old and new readers give the same on 82 workbooks (but for formulas never computed, now empty instead of 0) and on 18 public feeds.
- Not verified: Windows by hand; a real model on a bad page; that the search was the last step on the server that night (it is not on record).
- Open: limits of the browser's rules (ADR-0087; more comes with PR 203); E-1944, E-2042; the memory of `impex.service` after its deploy.

## 2026-12-23: texts Photon never confirms as delivered (Claude Code, branch claude/project-thread-2zo8ew, PR 208, merged 1c32542; ADR-0383, E-1305, E-1630..E-1637)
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
