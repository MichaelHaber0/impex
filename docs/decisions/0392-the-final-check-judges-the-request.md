# ADR-0392: The final check judges the request, not only the checklist

Status: accepted (2026-12-24). E-1954. Builds on ADR-0285 (acceptance gate), ADR-0364 (final check in a copy, second look), E-1702 (no made-up items).
Live run: `docs/evals/live-goals-2026-12-22.md` (the third goal).

## Context
A goal's "done" is checked by a fresh conversation that tries to refute the ticked lines of the goal's own checklist. The sessions that do the
work write that checklist. The third live goal was asked for a report with a table, a recommendation and a section on what it could not find
out; its checklist of six lines had no line for the report, none for "their own websites only", none for "if a page cannot be opened, say so".
Four final checks never looked at any of it. The first live goal wrote no checklist and had no independent check at all. E-1702 forbids the
check to add items: a weak model had made up five requirements.

## Decision
**The request is held against the checklist by code** (`src/goals/asked.ts`). It is cut into pieces: a bullet with the lines under it, a sentence,
a clause of a list between semicolons; at most 20, only his own words, no pasted or forwarded text. A piece of which some part stands in no
line of the checklist goes into the final check beside the ticks, word for word, marked `[request]`. "Stands in" is two thirds of the part's words
by their first five letters, so "ten files" is covered by "All 10 files exist". Too strict costs one more item to look at, too loose costs a gap.
**A goal without a checklist is checked by its request alone** when that has three pieces or more and there is a project to make a copy of. One or
two sentences are one thing: its own look and the deterministic checks do, as before.
**Nothing is made up.** Every item is a piece of the request, so E-1702 stands. The check is told that a piece which only gives background or tells
the worker how to work holds, sees the report he will get (an answer he asked for is in no file), and what he wrote when he resumed the goal counts
where it changes an item.
**What is to be sent, said, booked or published is not asked.** The check works in a copy and cannot see it, the step records settle it (ADR-0094),
and a goal sent back for "email it to Anna" might send it twice. Such an order is cut off the piece.
**A goal IMPEX wrote itself** (`Goal.ask`, the repair of a product) is left out: what started it checks the result with the product's own checks.

## Consequences
One final check more for a goal of several parts without a checklist (20 to 60 calls of free models), and some more items for the others: the live
requests give 6 lines + 7 pieces, 10 + 6, and 2 pieces for a checklist that had copied the request.
A longer list is a longer check, and a small model always finds one more thing to look at: live, one had the answer to all sixteen items, looked on,
and was cut off after 30 minutes without a verdict. Five minutes before its time is up a check is now asked for its verdict with what it has, without
tools, and one that goes on after a cut is told to give it at once when its results answer every item (E-1957).

## Limits
- A piece with several parts gets one verdict; a lazy check may pass it on the first part. The checklist's own lines are finer.
- An objective the chat model wrote (`start_goal`) is judged as that model worded it, not as he did.
- A goal whose files lie outside a project, without a checklist, still ends on its own session's word: there is nothing to make a copy of.
- The words are compared, not their meaning: "opening times" does not cover "hours", so that piece is looked at once more.
