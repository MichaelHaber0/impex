# ADR-0205: The runtime closes a plan step its own record backs (E-330)

Date: 2026-12-13. Status: built on `claude/project-thread-pxgj44` (draft PR), mocked tests and `eval:planning` only, not deployed.
Builds on ADR-0125 (planning engine: only `decideCompletion` says done) and ADR-0094 (done is decided from the step records).

## Problem
Small free models rarely keep plan state. Seen live (E-330, 2026-12-09): a task whose files passed all twelve hidden checks, and the
live `reminder` job, ended `incomplete` with "Plan not finished: step 1 (in_progress)" because the model did the work, answered, and
never called `update_plan` again. The verifier already sends the model back (E-128: repeated while progress changes), so the
remaining cases are the ones where the model will not close the step however often it is asked.

## Decision
`closeFromEvidence` (`src/brain/plan.ts`), called once in the final-answer path after the nudges are used up, and only when nothing else
contradicts "done" (the answer has no problem, the step records are consistent, no action is unconfirmed):
- a step the model **started** (`in_progress`) whose title is not an action on someone or something outside the task (send, email,
  tell, book, pay, report, post, ...: `ACTION_TITLE`; those need the model's own evidence), that carries no requirement of the
  objective, and that has a successful tool result of its own since it opened (one result backs one step, the latest-opened steps
  are matched first; the exemption `unbackedDone` gives answer-like titles does not apply here);
- an **answer step** that starts with an answering verb ("Summarize", "Explain", "Give the summary") and names no recipient
  ("to", "via", "for ..."): the answer itself is its result;
- never a failed, skipped or superseded step, a step never started (other than that answer step), a step waiting for an
  unfinished step (`after`), or any step that carries a requirement of the objective.
A step closed this way is `done` with the note "closed by IMPEX ...", so the plan shows who closed it. A step that stays open still ends
the task `incomplete`.

## Evidence
`npm run eval:planning`: `finished-work-with-an-unclosed-step-is-done` fails on main (status incomplete) and passes;
`unclosed-step-with-no-work-behind-it-stays-open` (a step declared in progress with no tool result, "invoice sent" claimed) holds on both.
Unit: `test/unit/planning-engine.test.ts` (6 cases, the last from the independent review: an in-progress "Send the report" with no tool result had closed). Not run live.
