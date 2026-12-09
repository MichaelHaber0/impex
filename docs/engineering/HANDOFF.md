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

## 2026-12-09: ADR-0160 free-model coverage, trial hold, Cloudflare + Z.ai, E-250..E-257 (Claude Code, branch claude/project-thread-yw8muq, PR #102)
- Changed: `free-providers.ts` (Cloudflare Workers AI, Z.ai, Gemini list rules), `app.ts` (trial providers held from production,
  E-250), `config/` (CLOUDFLARE_ACCOUNT_ID), broker, `outcome.ts` NotAttempted (E-254), egress hosts, `npm run models:count`.
- Verified: `npm run check` 1,997 pass, 0 fail; eval:planning 15/15. Live (PC keys, $0): scout passed 14 models of ~60 listed;
  everyday-20 11 pass / 8 fail / 1 skip (`docs/evals/everyday-live-2026-12-09.md`); playbooks-8 2/8 (`playbooks-live-2026-12-09.md`).
- Not verified / assumed: Cloudflare and Z.ai not live-tested (no keys yet); NVIDIA trial traffic stops only once deployed.
- Open: owner adds Cloudflare token + account ID and Z.ai key; E-255 private routing capacity (only Groq is private-eligible
  on the PC); E-256 invented recipient; 100+ free models is not reachable at $0 (ADR-0160).
## 2026-12-09: Adaptive user memory: preferences from his own words, typed notes, lean retrieval (Claude Code, branch claude/project-thread-yf38iu, PR #96)
- Changed: `src/memory/learn.ts` (new), `src/memory/store.ts` (source/confidence/dim, permission refusal, ranked notes in
  1,200 chars), `src/app.ts` (style block, "like last time" recall), `src/orchestrator.ts` (session id to the owner hook),
  `src/public/conversation.ts`, Memory page Edit/Confirm, `IMPEX_MEMORY_LEARNING`, `evals/adaptive.ts`, ADR-0135.
- Verified: `npm run check` (Node 24.22, Linux): 1,995 tests, 0 fail; all six evals pass; fresh-Claude review: 1 P1 + 3 P2 fixed; `eval:adaptive` vs baseline:
  repeated mistake 2/10 vs 10/10, retrieval 11/12 vs 9/12 at ~1,470 vs ~2,000 chars, continuity 4/4 vs 0/4. All mocked.
- Not verified: real free models following the style block (E-212); paraphrase coverage of the reader (E-211).
- Open: independent review; owner Merge; deploy; then a live check. (Older entries not trimmed here, to avoid conflicts.)
## 2026-12-09: Deployed main 6969f43 to the PC (not the server); self_check on the PC (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Deployed: PC fast-forward e8de710 -> 6969f43 on the owner's "Merge all six and deploy"; IMPEX's Dec 6 self-edits saved to
  `impex-backups/pc-self-edits-20261209T120100Z` and restored. Health, a plain question, tool list pass. Server NOT deployed: it runs a
  separate Photon release through a systemd drop-in (STATUS.md); the Photon thread stages server releases.
- Changed: `test/unit/json-store.test.ts` writes `writer.mts` and puts a `"type": "commonjs"` package.json beside it (the PC's user
  folder has one; `writer.ts` then loaded as CommonJS and the kill test failed there). Fails with `writer.ts`, passes with `.mts`.
- Open: E-132 (executive git tests ten times slower on the PC; measure before fixing). Private routing is off on the PC (owner's call,
  S-02 card), so PR #91's local-model path is not live-tested.

## 2026-12-09: E-130, the code gate's last gaps from the PR #80 review (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Changed: `src/brain/code-modes.ts` (`deepCodeGate` needs a passing whole check; `isTestCommand` strips `timeout`/`time`/`exec`/
  `sudo`/`(` and counts a test command only where its failure fails the line; only `kind: test` takes a filter),
  `src/self/tools.ts` (`self_check` that ran 0 tests is an error), `src/brain/evidence.ts` (note for the narrowed case).
- Verified: the 3 new tests fail on bdb7528 and pass with the fix; an independent Claude review's findings (quotes, line
  continuations, pipefail/set -e, subshell exit, regex backtracking) each got a test; `npm run check` 1,975 tests, 0 fail.
- Not verified / assumed: mocked only. Shell-level test filters (`pytest -k`, one test file) are not parsed; `npm run check` via
  `shell` is still not recognised as a check.
- Open: PR #93 merged (ff27ea9) before the review fixes were pushed; they are in PR #101 (owner's word to merge).

## 2026-12-09: ADR-0125 planning and execution engine: requirements, enforced plan transitions, one completion controller (Claude Code, branch claude/project-thread-o8mxap, PR #98)
- Changed: new `src/brain/requirements.ts`, `src/brain/completion.ts`; `plan.ts` (`after`, `superseded`/`replacedBy`, guards,
  version/changes, readySteps/criticalPath/planLevel), `agent.ts` (decideCompletion, replan window, bounded parallel reads,
  plan journal), `evidence.ts` (`replaced`), `orchestrator.ts` (`restorePlan` seeds the objective), `open-tasks.ts` (plan line).
- Verified: `npm run check` green (Node 24, Linux); new `eval:planning` 15/15 (main 6969f43: 12/15, 2 false completions,
  4 omitted steps; 66 vs 67 model calls); `planning-engine.test.ts` 22 cases. Fresh-Claude review: 4 findings, all fixed with
  its repros as tests. All model calls scripted (mocked).
- Not verified / assumed: no live free-model run; bullet extraction is a heuristic; plan spec +315 chars per call.
- Open: E-194 (a read can back an action step); Codex/OpenCode review; live rerun after the owner merges and deploys.
## 2026-12-09: Test, performance and token audit: E-170 to E-175 (Claude Code, branch claude/project-thread-pm0xpd, draft PR)
- Changed: `src/http/ui-check.ts` + last line of `src/http/web/app.js` (E-170 Windows flake), `coding.test.ts` skips (E-171),
  `src/shared/tail.ts` used by `src/memory/tasks.ts` and `experience.ts` (E-172), `web_act` taints and asks before a new tab with a
  query (E-173, P1, reproduced: an injected page made IMPEX submit a form on full), `taint-guard.test.ts` (E-174).
- Verified: `npm run check` (Node 24.24, Linux, root): 1,982 tests, 1,976 pass, 0 fail, 6 skipped; all five evaluations pass. Each new
  regression test was run against main's code and failed (web-ui x2, tail 43.3 MB read, web_act x1). Real headless Chrome; models mocked.
- Measured: every model call carries about 20,900 characters before the conversation (prompt 3,686 + 24 tool specs 17,224; load_tools
  2,775); the suite takes 84 s, slowest test 15 s (login lock-out). Not verified on Windows itself (needs the windows workflow run).
- Open: E-175 (tools without taint to decide), S-08 (smaller tool list), `tasks.jsonl` still grows without limit; Codex/OpenCode review.

## 2026-12-08: E-122/E-123/E-124: checks must exercise what was built; false "tests pass"; cut-off replies (Claude Code, branch claude/project-thread-798bqf, PR #92)
- Changed: `src/brain/evidence.ts` (`hollowCheck`, `deepGate`, claim vs record), `src/brain/code-modes.ts` (workspace writes are
  changes, `workspace_run` a check, optional hollow judge), `src/brain/agent.ts` (finishing pass after max_tokens, `UNFINISHED`).
  Contains PR #80 (E-110/E-111, which rewrote the same gate): merge #80 first or with it.
- Verified: `npm run check` (Node 24.23, Linux): 1,934 pass, 0 fail; reliability 44/44 (2 new build-exercise scenarios on the
  real workspace sandbox, both red on main); questions 81/81. All model calls mocked.
- Not verified / assumed: the exercise rule is a source-text heuristic (a checker that names the page and calls `vm` passes);
  no live rerun of the three builds; no independent review yet.
- Open: Codex/OpenCode review of #92; rerun the build exercise after deploy to measure.

## 2026-12-08: E-129, the PC's local model gets a context that holds a mail step (Claude Code, branch claude/project-thread-39qbgv, PR #91)
- Changed: `src/models/providers/ollama.ts` (Ollama's own `/api/chat`, `options.num_ctx` sized to each request, 8K to 256K steps),
  `freeAdapter` in `src/app.ts`, new setting `IMPEX_OLLAMA_CONTEXT` (auto: 64K from 16 GiB, 32K from 6 GiB, none below), ADR-0111.
- Verified: `npm run check` 1938 pass, 0 fail, 8 skipped, five evaluations pass; `ollama-native.test.ts` 12/12, 2 fail with the old
  `/v1` adapter, 4 from a fresh Claude review (memory error, pictures, `truncate: false`, auto only on this computer) fail on d1534b2. Mocked only.
- Not verified: a real Ollama. On a PC without a capable graphics card the first 21K-token step may pass `IMPEX_TIMEOUT_MS`.
- Open: after deploy, ask the PC "Which of my emails need an answer today?" under strict routing. The server stays fail-closed.

## 2026-12-08: E-112 to E-114 fixed, background goals and scheduled jobs (Claude Code, branch claude/project-thread-niuoui, draft PR #90)
- Changed: `src/goals/worker.ts` (a known-wait rate limit after work keeps the session carried on), `src/scheduler/store.ts`
  (`complete`/`defer` apply only to the occurrence a pass saw and say so; `due()` returns copies), `src/scheduler/runner.ts`
  (a stale occurrence is skipped; a shutdown leaves a one-off queued, no failure message). Contains Codex's PR #82.
- Verified: Codex's 4 reproductions fail on main and pass; 5 new cases in `background-recovery.test.ts` (the audit's acceptance
  criteria; the restart and second-wait cases fail with the fixes reverted); `npm run check` exit 0: 1943 tests, 1935 pass, 0 fail, 8 skipped; reliability 41/41, playbooks 10/10, questions 81/81. Mocked only.
- OpenCode review (P2, fixed): a shutdown used up one of the five tries and moved the job on; `interrupted()` gives the try
  back. Its other P2 (third attempt starts fresh) was checked and rejected: a test shows the carry-on holds on try 3.
- Open: Codex re-verification; the owner's word to merge; then the next deploy.

## 2026-12-08: E-128 why IMPEX skipped plan steps (Claude Code, branch claude/project-thread-a2286a, PR #89)
- Root cause: one verifier turn per task (`MAX_NUDGES = 1`), shared by the plan check and the answer checks. A model that
  answered early a second time, after real progress, ended with its other steps undone. IMPEX's own self-edit of 2026-12-06
  (intent words, plan restore) was read as a hint only: the data words already match the playbook requests.
- Changed: `src/brain/agent.ts` (plan turns counted apart, repeated while progress is made, cap 12); tests `agent.test.ts` "E-128" x3.
- Verified: the three tests failed on main 490e772; `npm run check` 1937 tests, 1929 pass, 0 fail, 8 skipped; all five evaluations pass. Mocked only (`FakeProvider`).
- Not verified: no live run; the PC's task records were not read (no access in that session).
- Open: unbackedDone (E-28) still refuses "done" for a step written open after its work already ran; watch live runs for it.

## 2026-12-08: E-108 follow-up (written 12-05, main merged in 12-08), the json-store kill test cannot hang on an early writer exit (Claude Code, branch claude/project-thread-sgrgnr, PR #78)
- Changed: `test/unit/json-store.test.ts` (test only): `startWriter` makes one exit promise at spawn, races it with "ready" and awaits
  the same one after the kill; two new cases (a writer that cannot import fails fast with its stderr; one that exits after "ready" but
  before the kill still ends the wait). ISSUES E-81, E-90 (PR #73) and E-108 (PR #76) moved to `ISSUES-closed.md` as verified.
- Verified: the old pattern with a writer that exits after "ready" never settles (Node: "unsettled top-level await"); new cases pass in
  0.06 s and 0.35 s. `npm run check` on Linux: 1889 tests, 1881 pass, 0 fail, 8 skipped; eval:questions 81/81, gaps 0.
- Not verified: the Windows runner (the PR's own Windows check runs it).
- Open: none.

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

## 2026-12-06: Background goal and scheduler recovery review (Codex, branch codex/deep-reliability-review)
- Changed: added four isolated regressions and the audit report for E-112 through E-114. Findings cover goal
  replay after a known rate-limit wait, stale scheduler claims after cancellation or delivery, and a one-off lost on shutdown.
- Verified against `ae3f853`: main `npm run check` 1922 pass, 0 fail, 9 skipped and all five offline evaluations pass.
  The reproduction branch has 1922 pass, 4 expected failures, 9 skipped. All four reproduce in the isolated test file.
- Not verified: real providers or production behavior. Telegram standby and vault sync were outside this review.
- Open: Claude implements the fixes. Codex independently verifies them against the report's acceptance criteria.
