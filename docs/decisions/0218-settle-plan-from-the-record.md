# ADR-0218: Settle the plan from the record when the model cannot (E-421)

Date: 2026-12-13. Status: built on `claude/project-thread-vbkfgb` (draft PR), mocked tests and `eval:planning` only, not deployed.
Builds on ADR-0205 (the runtime closes a started plan step its own record backs) and ADR-0125 (only `decideCompletion` says done).

## Problem
The 2026-12-13 live baseline (ADR-0190) ended two everyday jobs `incomplete` after real work. `budget-sheet`: `calculate`, `data_table`
x3, `create_artifact`, a correct answer, and the notices "Verification step failed: All model providers failed ... Plan not finished:
step 1 (in_progress), step 2 (pending), step 3 (pending)". Two causes, both reproduced offline (`evals/planning.ts`):
1. ADR-0205 only closes steps the model *started*. A three-step plan whose steps 2 and 3 were never advanced stayed open although the
   work behind them ran.
2. The plan nudge sends the model back once more; when that call fails (every free model at its limit, which on the free pool is the
   normal state: 60 to 80 % of calls refused), the `catch` path ended the task `incomplete` without looking at the record at all.

## Decision
- `closeFromEvidence` treats a never-advanced (`pending`) step like a started one: not an action title, no requirement, a successful
  tool result of its own since the plan was written, one result per step, and a result a step the model already marked done used is not counted again (found by the E-128 tests).
  A plan with more open steps than results keeps the surplus open (`a-plan-with-more-open-steps-than-work-stays-open`).
- When the call that was to settle the plan fails, the same deterministic closure and `decideCompletion` run on the draft answer, so a task
  the record shows finished is `done`; one whose evidence, answer or deliverables are contradicted stays `incomplete`. Only for the plan
  nudge: a failed claim, code, deliverable or hesitation nudge still ends `incomplete`. The "Verification step failed" notice stays.
- A spreadsheet saved by `data_table` with `save_as` counts as a made file (`deliverables.ts`). Found by live repeat 4 of `budget-sheet`: plan
  all done, the file `budget.xlsx` existed, but only `create_artifact`/`workspace_make` counted, so the task was sent back for a file it had
  made and, the call failing, ended `incomplete`.
- Not changed: `plan-dates` (a plan step skipped after an unrequested `schedule_task` and `cancel_schedule`) could not be reproduced in five
  live repeats and `steps_failed_or_skipped` still means incomplete; loosening it would let a model skip a real step and be called done.
  The live report now prints the plan and the reasons of every task that did not end `done`, so the next occurrence explains itself.

## Evidence
`npm run eval:planning`: 4 new scenarios (2 red before: the failed settling call, the never-advanced plan; 2 guards that hold on both).
Unit: `planning-engine.test.ts`, `http-api.test.ts` (the streamed plan now reports the closed step). Live: not rerun after the change.
