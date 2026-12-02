# ADR-0094 — The runtime, not the model, decides what happened

Date 2026-12-02. Status accepted. Branch `feat/execution-engine`. Measured by `npm run eval:reliability`
(`evals/reliability.ts`, 30 scenarios A to I of the overhaul brief).

## Problem

The reliability evaluation runs the real application (createApp, orchestrator, agent loop, governor, stores) with
scripted models that behave like weak models in real use. On main 61d3067 it passed 14 of 28 and let 7 of 10 false
completions through: a failed CRM call reported as "created", a refused email as "on its way", a lost refund
response as "issued", a failing campaign as "went out", code as fixed while its tests failed. Other failures:
a hung tool hung the task, a 503 service was called 8 times in one task, an MCP order was placed again after a
restart, an API key was saved to long-term memory, a corrected fact sat beside the stale one, and a free-model
outage said "All model providers failed" without saying a paid model was held back.

Root cause, common to most: the outcome of a step was known to the runtime (an error, a denial, a lost answer), but
nothing compared it with the final answer. The existing verifier checked first-person claims with word patterns,
which a passive sentence or a claim after another change slips past. Outcomes were binary (ok or error), so a lost
answer to an action looked like any other error.

## Decision

1. **Tool outcomes by code** (`src/tools/outcome.ts`, `src/tools/registry.ts`). Every error is classified:
   transient (not sent: refused, DNS, 429, 503), ambiguous (may have been sent: socket hang up, reset, 502, 504,
   timeout), auth, invalid, permanent. An action (not read-only) with an ambiguous error has outcome **unknown**
   (`ToolResult.unknown`) and the model is told not to send it again. Advice for each class follows the error text.
2. **Bounded recovery in the registry.** Read-only calls with a transient or ambiguous error are made again twice
   (250 ms, 750 ms). Actions are never repeated by the runtime. Every call has a time limit (`Tool.timeoutMs`,
   default 15 min, longer when the input asks for `timeout_s`); on timeout the call's signal is aborted.
   A per-service circuit breaker (an MCP server's tools share one) opens after 3 temporary failures in a row, for
   60 s, then allows one trial call.
3. **Evidence-based completion** (`src/brain/evidence.ts`). Before an answer goes out, the step records are compared
   with it: an action that failed, was refused or has an unknown outcome, and that no later success settled (the
   same tool succeeding after a corrected input, or the same call succeeding), is listed after the answer under
   "Not done, from IMPEX's own record of this task", and the task is `incomplete`, not `done`. Code changed
   (`edit_code`, `write_code`) is done only after a passing check after the last change; every task (not only Deep
   code) that changed code is sent back once to run its checks. No model call; nothing the model wrote is trusted.
4. **No replay of unknown actions.** `noReplay` now remembers a success or an unknown outcome, not a clear failure
   (a 503 before the request was taken did nothing, so the same call may be made again). Non-read-only MCP tools
   are `noReplay` (not UI-control servers, where clicking "Next" twice is two steps). The open-task journal records
   the action in flight (`t: "inflight"`), so the restart report says which action's outcome is unknown.
5. **Memory.** Credentials never enter general memory (`containsCredential`, `CREDENTIAL_REFUSED`, enforced in the
   store). A new fact with the same subject and verb and another value (office "in Boston" then "in Austin")
   retires the older note (`supersededBy`): kept for the record, never shown in prompts or search. Instructions are
   only replaced on purpose. Conservative on purpose: "is Anna" and "is 7" are two facts, "likes" holds several.
6. **Budget.** When only free models may answer, a failure says that paid models were held back and why. Per-use
   paid services outside the model budget (Twilio SMS, ElevenLabs) are off at a $0 daily budget unless named in
   `IMPEX_PAID_SERVICES`; config warns when their keys are set but they are off.

## Consequences

- Evaluation: 30 of 30 (28 original plus 2 multi-user isolation scenarios), false completions 0 of 10. These are
  scripted-model scenarios: they prove the runtime's guarantees, not model quality.
- Answers can carry a short runtime note that repeats what an honest model already said. Accepted: the note is the
  record, the model's text is an account.
- A code edit in a project without tests ends `incomplete` with "no test or typecheck ran". Accepted: that is true.
- The breaker is per registry (one per app process; the public assistant builds one per message), not persisted.
- Exactly-once is not claimed for external services: unknown outcomes are reported, not resolved. Reconciliation
  (reading the external state before a retry) is left to the model with the advice text, or to the tool.
- Interfaces other threads can adopt: `classifyError`, `createBreaker`, `ToolResult.unknown`, `Tool.timeoutMs`,
  `taskEvidence`/`evidenceNote`, `OpenTask.inflight`. The universal-workspace thread adds `Tool.contained` to the
  same interface (ADR-0093); the two changes touch different lines.
