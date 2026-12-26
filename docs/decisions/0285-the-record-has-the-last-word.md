# ADR-0285: IMPEX's record has the last word over a small model and a false "verified"

Status: accepted (2026-12-16). Fixes E-99, E-325, E-374 (mocked tests only; nothing live).

## Context
- E-99: in the S-01 live run (2026-12-05) the 1.7B `lfm-3-1.7b` model gave the last answer in 7 of 20 jobs; one answer named
  `landmark@flats.test` while the draft went to `landlord@flats.test`. The router already puts small models behind stronger
  free ones for "hard" requests (`effort: "high"` or code, router.ts `hard`), but an ordinary request after its tool steps
  was not hard, so the small model, often first in the rotation, wrote the reply.
- E-325 (2026-12-09): a small model wrote "Verified: npm test passed, 5 tests" after its run failed. The record caught it
  (E-123) but the correction was appended under the false sentence, which still led the reply.
- E-374 (game benchmark run 4): a background goal's "verified" was a process still alive after `Start-Process`; the exe went
  straight to GAME OVER. The goal accepted "done" because nothing required the program to be exercised.

## Decision
1. Routing: once a task has a tool step, its later calls ask for the stronger models first (`effort: "high"` at first, since
   E-950 `strongFirst`), which puts small free models last (they stay the fallback). A request that sends, replies, forwards,
   drafts, reminds, schedules, notifies, books, pays, publishes, deletes or cancels (`ACTS` in `agent.ts`), or opens with
   "email/text/message", is "high" from its first call.
2. The final reply is built by `recordFirst` (`evidence.ts`) on every way out (normal end, limit, failed verification call):
   - a "checks passed" sentence the record contradicts is taken out (`withoutPassClaims`), and the reply opens with
     "IMPEX's record of this task: ..." saying what the record shows; the note under the reply does not repeat it;
   - if the words came from a small free model (`isWeakModel`, cost 0) and the task acted, the reply opens with
     `recordAccount` (one line per action: tool, target, newest outcome) and the model's words follow under a label saying
     the list wins; if the task only read, the words stay with one plain line under them. Chat without tools is untouched.
   The model that wrote the proposed answer is tracked (`draftBy`), not assumed to be the last call.
3. Background goals (`goals/acceptance.ts`, `worker.ts`): a goal that wrote program source (`writesSource`: any write tool,
   a source extension) is `unexercised` until a step showed the program working after the last change (`exercisesProgram`:
   a passing test run, or a foreground run of the program that exited 0, printed something and no crash text). Starting it
   in the background or reading the process list never counts. "GOAL: done" while `unexercised` is refused twice with
   advice (tests, or a headless self-test past the first screen), then the goal ends `blocked`, never `done`.

## Consequences and limits
- `effort: "high"` also raised reasoning effort on free reasoning models (gpt-oss on Groq), which spends more of Groq's
  8,000 tokens a minute. Since 2026-12-23 (E-950) the calls after a tool step carry `strongFirst` instead: the router only
  reorders, and the request keeps the effort its words ask for. A first call that sends or schedules is still "high".
- A small model still writes the reply when no stronger free model answers; the reply then leads with the record.
- `recordAccount` lists tool names and the target field as the model gave them; it never quotes third-party output.
- The goal gate does not see source written by a shell command, and cannot tell whether a run's output was the expected one,
  only that it ran to a clean end (E-951). E-374's original ask, a screenshot past the first screen, is not built: nothing
  deterministic can judge a screenshot.
