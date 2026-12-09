# Agent hand-off log: older entries

Entries moved out of `docs/engineering/HANDOFF.md`, which keeps the newest 15. Newest first; history, not current state
(some name files at the paths they had then).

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

## 2026-12-05: S-03 follow-up, the rest of PR #65 (Claude Code, branch claude/project-thread-ea54qc, PR #65)
- PR #73 carried PR #65 to main up to 5ad4007. What PR #65 adds since: main merged in, and E-103 from the OpenCode review of 8f318d1
  (`evals/questions.ts`: a filter that matches no scenario exits 1; a run the 15 s guard cuts off is aborted through its `signal` and
  waited for; the temp-folder point rejected, `test/temp-sandbox.ts` deletes the folder on exit).
- Second OpenCode review (b0cba39): the pop-up answerer and the grace timer stop before the wait, a task that does not stop within
  5 s ends the eval, and both fixes have tests (`test/unit/questions-eval.test.ts`, each fails with its fix taken out).
- Verified: `evals/questions.ts no-such-scenario` exits 1; a probe model that never answers: 2 of 2 tasks aborted, eval exits 1;
  `npm run check` with main a7b1999 (PR #64) merged in: 1892 tests, 0 fail, 8 skipped; reliability 40/40, playbooks 10/10, questions 81/81.
- Open: owner decides E-82; E-104 (entry points that need Node 24.2). E-80 is fixed by PR #71.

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

## 2026-12-05: E-80 fixed, a model's question about asked work goes back to it (Claude Code, branch claude/project-thread-d8sy30, PR #71)
- Changed: `src/brain/hesitation.ts` (new), `src/brain/agent.ts` (answer nudge `HESITATION_NUDGE`; pop-ups declared by `Tool.asksMichael`
  are sent back once, never run in the parallel lane), `verifier.ts` (`askedActionUndone`), `notify/prompts.ts`, ADR-0110,
  `evals/questions.ts` (`HABITS_MAX` 6 to 0, pop-ups counted when shown, habits must send once), `test/unit/hesitation.test.ts`.
- Verified: `npm run check` (Node 24.23, with main 0395e08 in): 1904 tests, 0 fail, 8 skipped; questions 81/81, habits 0 of 6. 5 of
  the new tests fail without the `src/` change; removing the answer nudge or the pop-up send-back turns `eval:questions` red (throwaway copy).
- Kept with him: secrets/sign-ins, spending, deleting, `done` pop-ups, offers when he asked for no change, and after outside text a
  question naming an address or link he never gave. The governor still decides the call the model then makes.
- Not verified: live free-model rate of the habit (S-01). Open: Codex audit.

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
