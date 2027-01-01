# ADR-0543: Coding jobs without a limit on how many, side by side, each until it is done

Date: 2027-01-01. Status: accepted and built; tested with scripted models only. Extends ADR-0020, ADR-0241 and ADR-0448.

## Context
The owner asked for "unlimited coding jobs where its non stop working" and for coding work that is faster and more reliable. Background
goals had three stops: five at most, one at a time (the next waited for a whole session of up to two hours), and an end after 100 sessions
or 72 hours unless he typed `/goal`. His own record of 136 coding jobs shows about one tool call for each call of a model.

## Decision
- He may give any number of goals; they wait for their turn. The limit of five stays for goals that are IMPEX's own idea or were begun
  after outside text, and on the server for goals handed over from the PC that are not to go on until done.
- A coding job in his own words (`isCodingJob`), given for the background, is a goal that goes on until it is done and checked, as with
  `/goal`, unless an end was set for it.
- `IMPEX_GOAL_CONCURRENCY` is 0 by default: 1 to 3 at once by the memory of the computer (`src/goals/side-by-side.ts`). The 1 GB server
  stays at one.
- Two goals that name the same folder or repository, or opened the same project, take turns, and one held back keeps its place in the line.
  When IMPEX chose the number, two goals that are not coding jobs never run together: they use his screen, browser and accounts.
- The coding prompt asks for calls that do not need each other to be sent in one reply.

## Not done
- No model is asked beside a slow one (since 2026-12-20 a third of the waiting on his PC was for models that did not answer in time). It
  would change the router, which every request passes: a change of its own, with its own review.
- IMPEX does not look for coding jobs by itself.

## Limits
The free models' allowances are shared: three jobs do not finish three times as fast. A project opened in a goal's first session is known
to the others from its next session on. The money limit is for each goal; the day's limit and the $0 default hold for all of them.
