# ADR-0088 — Failed-call memory survives harmless changes

Date 2026-12-01. Status accepted. Bug B-15 part 3 (docs/archive/BUGS-2026-12-01.md).

## Problem

The agent loop refuses an exact tool call (same tool, same input) after it failed twice in a task (ADR-0021).
Since 2026-11-26 any successful change (a write, a command) cleared that memory for every call, because a Deep code
run stayed blocked from its tests after it had fixed the cause. The side effect: a model that alternates a failing
call with any harmless write (a note, a log line) is never stopped, and burns its whole step budget.

## Options

1. Keep clearing everything on any change. Fixes the Deep code case; leaves the loophole open.
2. Never clear. Closes the loophole; brings the Deep code block back.
3. Clear only failures "related" to the change. There is no general way to know which call a write affects.
4. Remember each failure with its error. A change lets a blocked call run again; a different error starts its
   count over; the same error keeps counting across changes, up to a hard limit for the task.

## Decision

Option 4 (`src/brain/failures.ts`). Two identical failures in a row block the call until something else has
changed; it then runs once more. A different error (compared after taking out timings, counters and long hex ids)
means the change did something, so the count starts at 1. The same error four times, changes or not, refuses the
call for the rest of the task. A success forgets the call's failures.

Why this is the safest choice: it never blocks a fix-and-retest cycle that makes progress (each run fails
differently, or passes), and it bounds the worst case. Alternating a failing call with harmless writes now ends
after 4 runs instead of running until the step limit. The cost is that a fix that only changes numbers in an
error message (e.g. "expected 3, got 5" to "expected 3, got 4") counts as the same error; four tries remain.

## Tests

`test/unit/failures.test.ts`: the memory itself, alternation ending at the hard limit, and a progressing
fix-and-retest run that is never blocked. `test/unit/learning.test.ts` still covers the original two-failure stop.
