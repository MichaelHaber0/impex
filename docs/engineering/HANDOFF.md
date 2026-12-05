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
## 2026-12-04: E-53 flaky Windows sealer test, root cause (Claude Code, branch claude/project-thread-h4fyem)
- Changed: `src/secrets/seal.ts` (the PowerShell script calls .NET only, no `Add-Type`; the error says why), `test/unit/vault-sync.test.ts`, ISSUES E-53.
- Root cause: the child has no `PSModulePath`, so the first cmdlet cost 12.5 s idle and over 45 s with four sealers at once (measured on a
  GitHub Windows runner; a temporary stress workflow, removed again, is in this branch's history).
- Verified: `npm run check` on Linux, 1726 tests, 1718 pass, 0 fail, 8 skipped, five evals pass. Windows runner: 198 real DPAPI calls under
  load, 0 failures (before: every call timed out under CPU load); real sealer test 1.1 s.
- Not verified: the owner's PC itself (the controller's next `npm run check` there runs the real test).
- Rule for PowerShell children with a cut-down environment: no cmdlets, or pass `PSModulePath`.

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
