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

## 2026-12-24: the owner's safeword (Claude Code, branch claude/project-thread-lepn7v, draft PR 242; ADR-0404, E-1920..E-1939)
- Why: the owner asked for a word that always gives him full access, IMPEX's own code included, and that IMPEX cannot give out.
- Changed: new `src/override/` (`word`, `words`, `safeword`, `keeper`, `access`, `gate`, `sweep`, `says`) and `src/self/approved.ts`; its hooks in `src/governor*.ts`, `src/orchestrator.ts`, `src/brain/agent.ts`, `src/directives/store.ts`, `src/business-os/policy.ts`, `src/app.ts`, `src/bridge.ts`, `src/chat/hub.ts`, the four chat channels, `src/http/server.ts` and its page, `src/tools/registry.ts`, `src/tools/builtin/{code,pc,protected}.ts`, `src/models/router.ts`, `src/shared/logger.ts`, `src/self/{journal,claude}.ts`, `src/cli/{main,commands,sync,boot}.ts`. Without a safeword set nothing behaves differently.
- For anyone who touches this: code hears the word before anything keeps the message. A new way in for texts calls `safeword.hear` (what he types himself) or `safeword.clean` (all else) first; a new place that saves or sends text goes through `safeword.hide`. Only a refusal with a `why` can become a question. Never write his word or its fingerprint anywhere; tests use a made-up one. `src/public/` must not import `src/override/`. A new file that holds a spending limit goes into `MONEY_CODE` (`protected.ts`), and a tool that changes a limit sets `guardsMoney`: then full access never answers its question.
- An independent review found ten points (E-1930..E-1939); all are answered in the code, each with a test, and held in its second look (b2940b72). More ways of asking for a first word were added after it.
- Joined with main 390de87e on 2026-12-25 (PRs 269, 253, 200, 276, 270, 277). While full access is open, `watchProgram` looks after `MONEY_CODE` as well as `SAFETY_CODE`. A question with `hisOwn` (money, a stored secret, anything asked while full access is open) takes a yes only from his window or phone, also in an IMPEX that knows no window. The server's word about full access to the PC now carries the PC's key (`pcFetch`); without it "close full access" from the phone would not have arrived. Verified: typecheck clean; 5,504 tests in 508 files, 5,490 pass, 0 fail, 14 skipped; all seven evals pass. All mocked, the window in a real headless Chrome.
- Not verified: anything live, no real phone, PC or server (E-1920).
- Open: merge and deploy on the owner's word; then he sets a new word himself, the first one stands in a chat. E-1921, E-1922 (the desktop pet never gets an answer, on main). Holds before the deploy: the reviewer's word on the joined commit. Next free: E-1924, ADR 0405.

## 2026-12-25: IMPEX knows who is asking (Claude Code, security thread; brought to main by branch claude/project-thread-4ky1uc; E-2075, E-2076, E-1905)
- Changed: `src/http/who.ts` (his window, his phone, or only somebody with the sign-in code), `src/shared/window-key.ts`, `src/bridge.ts`, `src/desktop/`, `src/pet/`; entering or switching on the paid key asks for his window or phone, everybody else gets free models.
- Verified (all mocked, Linux): 4,184 tests pass, 0 fail, 11 skipped; the seven evals; the reviewer's money scripts. Not verified: Windows by hand, the real link, his phone.
- For tests: paid calls over the local address need `who: createWho({ windowKey })` and the header `x-impex-proof: window KEY`.
- Deploy: PC and server together, no setting. A browser tab on the PC may only look and stop afterwards.
- Open: E-1892 (first real call), after the reviewer's word on the deployed version.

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
- First release (PR 272) failed safely 23:27Z: IMPEX could not be stopped (E-2092). npm inside its 400 MB worked. The fix goes out through the target `updater`.
- Not verified: a release that goes live through it. Open: E-2091, E-2092; the public line as a further target. The PC updates itself in another thread (`deploy/live-pc.json`).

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

## 2026-12-23: long goals finish on free models (Claude Code, branch claude/project-thread-gamt8u, PR 200; ADR-0363..0365, 0390, 0391; E-1420..E-1439, E-1560..E-1579, E-1700..E-1709, E-1755..E-1764, E-1790..E-1795)
- Changed: `src/goals/` (record, final check in a copy with a second look, waits, hand-over), `src/models/router.ts`, `providers/fit.ts`, `src/brain/{agent,quotes,project-in-use}.ts`,
  `src/workspace/` (sandbox doors, kills, paths, browser), `src/approval/unattended.ts`, `scripts/live-goal.ts`. No new dependency or setting; `Goal.offMs` is optional.
- Live (cloud container, keyless free models, $0): three goals, two of them for hours across SIGKILL, clean restarts, power cuts and model limits: `docs/evals/live-goals-2026-12-22.md`,
  which also says what was only scripted. Every row in `ISSUES.md` names its test, which failed before the fix.
- Not verified: the owner's PC, Windows with a live model, his keys; a goal that sleeps through a limit of every model; a rate.
- Open: after the deploy `npm run live:verify -- --only live-goal --limit-min 120` on the PC. Next free here: E-1796, ADR 0392.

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
- Open: E-1910 (the words that start a business playbook are too wide) and E-1919 (a pop-up asks what a typo means), next pull request. One song and one mistyped reminder on each line from a phone after the deploy. Tests whose old wording changed on purpose are listed in the PR. No setting, no data change; `src/public/` changes, so the public line needs its own release.

## 2026-12-23 and 24: the rest of the open issue list (Claude Code, branch claude/project-thread-wplegv, draft PR #207; ADR-0372..0374, E-1480..E-1499)
- Why: the owner wanted everything done. Each open row nobody held was reproduced on main 58890260 or later before it was touched; 37 rows are closed with their evidence, 31 of them fixed long ago or a decision already made.
- Changed, by row: quoted words (E-930, E-1480), private data on other ways out, in voices and in what a private task leaves behind (E-93, E-1481, E-1482, E-1222, E-1498), vault (E-444), owner's name (E-301), web search from a server (E-95, E-1483, E-1484), recipients, phone numbers and pasted pictures (E-907, E-1205, E-1487, E-1488, E-1496, E-1497), the search in old talks (E-1499), learned style (E-211), scheduler lanes (E-1489, E-412), model record (E-775, E-1486), files by mail (E-307), restart at once (E-1492), "Done." (E-1493), requests for a file in other words and a formula taken for one (E-492, E-1494), and the small rows of `ISSUES.md` marked "fixed on the branch".
- Reviewed three times by another Claude thread (`/mnt/project-files/qa/pr207-review/REVIEW.md`, scripts in `repro/`): 21 findings and some remarks, all confirmed. Fixed, each with a test that failed before, but for what the rows E-492 and E-1495 call open.
- The unknown ffmpeg on the server (2026-12-16 entry below) was IMPEX's own nightly test run at 03:30, whose picture test needed 1.9 GB (E-1491; the server's log fits every night but one). The run is gone and the test needs 149 MB.
- Old PRs 9, 29, 32, 40, 42, 83, 135 compared with main: none is needed any more, what was missing from 83 and 135 is here (E-16).
- Verified: mocked, except `docs/evals/web-search-2026-12-22.md` (live from a container), headless Chrome for E-125 and E-872, and `live-verify.ps1` on GitHub's Windows runner. The full run is in the PR. Not verified: PC, server, phone, any keyed provider.
- For the deploy: a vault opened with its passphrase on this version cannot be opened by an older one, so keep a copy of the file and update PC and server together. A Business OS that is switched on now really searches the web and opens shops' sites (E-1483); in dry run it still sends nothing.
- For a branch that joins this one: `/mnt/project-files/qa/pr207-joins/README.md`. A new store that a model fills and another chat reads needs `keptPrivate` and `showsKept` (E-1498) and `keepsText` (E-907); IMPEX's own words shown again need `OWN_LINE` (E-1496).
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
