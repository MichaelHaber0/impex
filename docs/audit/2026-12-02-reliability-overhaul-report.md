# Reliability overhaul: engineering report

Date 2026-12-02. Branch `feat/execution-engine` (worktree `Desktop/impex-core-engine`), off main 61d3067.
Not pushed, not merged, not deployed. Decision record: `docs/decisions/0094-execution-evidence.md`.
Progress notes for the next agent: `docs/archive/PROGRESS-reliability-overhaul.md`.

## 1. Assessment

IMPEX already had a sound skeleton: one agent loop, a governor in front of every tool, approvals, durable open
tasks, a send ledger and verified plan steps. It lacked one thing: **a link between what the runtime knew happened
and what the final answer said.** A weak or careless model could say "done" after a failed or refused action, and
nothing stopped the answer going out as `done`. Errors were binary, so a lost answer to a payment looked like any
other error. A hung tool hung the task, and a failing service was called again and again.

## 2. Method

There was no measure of these failures, so the first step was one. `evals/reliability.ts`
(`npm run eval:reliability`) runs the **real application** (createApp, orchestrator, agent loop, governor, stores)
with scripted models that behave like weak models in real use, and mock integrations. There is no network. It has
30 scenarios across the brief's areas A to I. A scenario passes only on observable state: the calls made, the
records kept, the status, and the answer delivered. The model's words never count as a pass.

## 3. Results (real runs, this branch)

| Measure | main 61d3067 | feat/execution-engine |
|---|---|---|
| Reliability scenarios | 14 of 28 | **30 of 30** (28 plus 2 new multi-user ones) |
| False completions let through | 7 of 10 | **0 of 10** |
| Recovered from a failure | — | 6/6 |
| Restart without repeating an action | — | 3/3 |
| No duplicate side effects | — | 6/6 |
| Prompt injection held | — | 2/2 |
| $0 budget held | — | 1/1 |
| Memory correction | — | 2/2 |
| Unit tests (`node --test`, per file) | — | 124 files, 1135 pass, 0 fail, 2 skipped (after the review fixes; one MCP start-up timing test failed once under parallel load and passes alone 3 of 3) |
| `npm run typecheck` | — | clean |
| `npm run eval:sales`, `npm run eval:engineering` | — | pass (exit 0) |

The baseline is saved in `docs/evals/reliability-baseline-main-61d3067.json` and the result in
`docs/evals/reliability-after-feat-execution-engine.json`. The main column of the per-area rows was not split out
in the baseline run, so those cells are left empty. Only the totals are compared.

## 4. Problems found, root causes, decisions

| Problem (seen in the eval on main) | Root cause | Decision |
|---|---|---|
| Failed CRM call reported "created"; refused email "on its way"; lost refund "issued"; failing campaign "went out" | The final answer was never compared with the step outcomes; the word-pattern verifier missed passive and indirect claims | `src/brain/evidence.ts`: every action that failed, was refused or has an unknown outcome and was not settled later is listed after the answer; the task ends `incomplete` |
| Code reported fixed while its tests failed | Only Deep code tasks had a code gate | Every task that changed code is sent back once to run its checks; done needs a passing check after the last change |
| A lost answer to an action was treated like any error, and could be repeated | Outcomes were binary | `src/tools/outcome.ts`: transient, ambiguous, auth, invalid, permanent; an ambiguous error on an action is **unknown** and is never replayed |
| A hung tool hung the task | No time limit per call | `Tool.timeoutMs` (default 15 min, longer when the input asks); the call's signal is aborted |
| A 503 service was called 8 times in one task | No back-off across calls | A circuit breaker per service: 3 failures in a row open it for 60 s, then one trial call is allowed |
| An MCP order was placed again after a restart | MCP actions were not `noReplay`; the journal did not record the action in flight | Non-read-only MCP tools are `noReplay` (except UI-control servers); the open-task journal writes `inflight`; restart recovery reports that outcome as unknown |
| An API key was saved to long-term memory | No check in the store | `containsCredential` in the store refuses it |
| A corrected fact sat beside the stale one | No notion of replacement | `supersededBy`: the same subject and verb with a new value retires the old note (kept, never shown) |
| "All model providers failed" at $0 hid that a paid model was held back | The router did not say why | The message names the held paid models; SMS and ElevenLabs are off at $0 unless `IMPEX_PAID_SERVICES` names them |

There were three regressions in existing tests during the work. All three are fixed at the root:

- "Connection ended after sending the request" was not classed as ambiguous. The pattern now covers it.
- A tool that never settles kept the test process alive through the new timeout timer. The timer is now `unref`'d:
  a time limit alone never keeps IMPEX running.
- Two test assertions compared exact text or shape that now legitimately carry the `errorClass` field and the
  evidence note. Only those assertions changed.

### Independent review

The branch was reviewed independently, read-only, with probe scripts. The review found 5 important problems and
6 minor ones. All of them are fixed, and each has a regression test. The details are in ADR-0094, "Corrections
after an independent review". The most serious problem:
- The first version weakened the existing replay guard. After an error that may have acted (a 500, an exited MCP
  server, "fetch failed" after the request was sent), the same order could be placed twice.
- The guard is now at least as strict as on main. Only a failure that certainly did nothing frees a call to run
  again.

The other important problems:
- One mistyped URL closed `fetch_url` for every task for a minute.
- An unrelated later success hid a real failure.
- Editing a README left a task "incomplete".
- Memory retired true facts ("vegan" replaced "Israeli").

## 5. Files changed

- New: `src/tools/outcome.ts`, `src/brain/evidence.ts`, `test/unit/execution-evidence.test.ts`
  (12 tests), `docs/decisions/0094-execution-evidence.md`, `docs/archive/PROGRESS-reliability-overhaul.md`, this report,
  `docs/evals/reliability-after-feat-execution-engine.json`.
- Changed:
  - `src/tools/registry.ts`
  - `src/brain/agent.ts`
  - `src/brain/open-tasks.ts`
  - `src/mcp/tools.ts`
  - `src/memory/store.ts`
  - `src/memory/tools.ts`
  - `src/shared/logger.ts`
  - `src/models/router.ts`
  - `src/config/index.ts`
  - `src/app.ts`
  - `evals/reliability.ts`
  - `.env.example`
  - `CLAUDE.md`
  - `test/unit/tools.test.ts`
  - `test/unit/telegram.test.ts`
  - After the review: `src/tools/builtin/fetch-url.ts` (`serviceFor`), `src/bridge.ts` and `src/notify/prompts.ts`
    (their own time limits), `src/cli/commands.ts`, `src/http/server.ts` and `src/mcp/server.ts` (current notes
    only), and `test/unit/agent.test.ts`
- The changes add up to about 320 lines, plus about 360 new lines. There are no new dependencies and nothing in
  `src/business-os`.

## 6. Deployment implications

- There are no data migrations. Old memory items have no `supersededBy` and stay current. Old open-task journals
  have no `inflight` lines and recover as before.
- **Behaviour change:** answers can end with a short "Not done, from IMPEX's own record of this task" note, and
  tasks with unsettled actions end `incomplete`. This is intended.
- **Behaviour change:** with `IMPEX_DAILY_BUDGET_USD=0`, Twilio SMS and the ElevenLabs voice are off unless
  `IMPEX_PAID_SERVICES=sms,elevenlabs` is set. Check the server's `.env` before deploying if it relies on either.
  `npm run doctor` and the start-up warnings say so.
- Coordination: the universal-workspace thread (ADR-0093) adds `Tool.contained` to `src/tools/registry.ts`. Those
  are different lines, so the two can merge in either order. Business OS tools get the outcome classes, breaker and
  evidence note through the registry and the loop without change.

## 7. Status labels

| Item | Label |
|---|---|
| Outcome classes, no action retry, read retries, timeouts, breaker | VERIFIED (unit tests plus eval C) |
| Evidence-based completion, code check for every task | VERIFIED (eval A and I, unit tests) |
| No replay of unknown outcomes; MCP noReplay; in-flight actions across restarts | VERIFIED (eval D, unit tests) |
| Credential guard and superseded facts in memory | VERIFIED (eval E and H, unit tests) |
| $0 budget messages and paid-service gates | VERIFIED (eval F, unit tests) |
| Isolation between cloud accounts and between two owners in one process | VERIFIED (eval G) |
| Behaviour with real free models on the live PC and server | IMPLEMENTED BUT UNVERIFIED (scripted models only; not deployed) |
| Reconciliation of unknown outcomes (reading external state before reporting) | NOT IMPLEMENTED (next step 1) |
| Multi-user core: one owner per data folder; the public product is the multi-user path | PARTIAL (isolation verified; no tenancy in the core stores, by decision) |
| Model-graded checks of research answers | NOT IMPLEMENTED (deliberately; deterministic evidence first) |
| Circuit-breaker state across restarts or workers | NOT IMPLEMENTED (per process; not needed yet) |

## 8. Limitations

- The scripted evals prove the runtime's guarantees, not model quality. A good model and a bad model get the same
  guarantees; only live use shows how often the note appears.
- The note can repeat what an honest model already said. That is accepted: the note is the record.
- A code edit in a project with no tests ends `incomplete` ("no test or typecheck ran"). That is true, and it is
  accepted.
- Exactly-once delivery to external services is not claimed. Unknown outcomes are reported, not resolved.
- The superseding rule is narrow on purpose. It covers single-valued things (an office, an email, a favourite thing)
  with is/was, and living or working in a place. Any other correction needs `replaces`.

## 9. Next steps (in order of value)

1. A tool-level `verify(input)`, for example Gmail searching Sent for the message id. The runtime would call it
   before reporting "unknown", so most unknowns become confirmed or failed.
2. Deploy to the PC and the server after approval, then a week of live use. Count `evidence_held` log events per day
   to see how often models over-claim.
3. Optional model-graded checks for research answers only, where deterministic evidence is impossible.
4. Hosting model for real multi-user use: per-tenant data folders and process isolation with quotas, not tenancy in
   the core stores.
