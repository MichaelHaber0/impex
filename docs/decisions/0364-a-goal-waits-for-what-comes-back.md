# ADR-0364: A goal waits for the model that comes back, and its final check is worked for like the goal

Status: accepted (2026-12-22). E-1431, E-1433, E-1439, E-1562 to E-1567, E-1569, E-1572. Builds on ADR-0028, ADR-0183. Live runs:
`docs/evals/live-goals-2026-12-22.md`.

## Context
On free models the limit is not the exception: a long goal meets it every hour. Two things went wrong there.
- The model that did most of the work was free again while others were being asked, and nobody looked: the goal slept 38 minutes for the
  first model that had named a time.
- The end of a goal is when the allowance is lowest, and there the independent audit runs. One that could not run counted as one of the
  two and "done" went through as if somebody had looked. After a crash it began again from nothing. Seen live: it ran the program in the
  goal's own project, so the next one took its test entries for the project's data, and it deleted a file there.

## Decision
**Waiting.** Before any longer wait the router asks a model whose rest ended meanwhile. A goal looks again after 5, 10, 20, 40, then 60
minutes, never later than the time a model named; progress starts that again.

**"Done" is kept before it is checked.** When IMPEX's own checks pass, the claim is saved on the goal (`claim`: the report, the audit's
conversation, its copies). A stop, a crash or a limit goes on with that conversation; no work session comes in between, and waiting takes
none of the goal's sessions or hours. Something new from him, or a box opened meanwhile, makes it work again.

**An audit counts when it gave a verdict on every item** (`auditVerdict`). No model, out of time, an error, "so far so good", failures it does
not name, or fewer items than the checklist has: not counted, it goes on. After five tries the goal ends and the message says that
nobody else checked it; it ends blocked when something was refuted, or failures were counted.

**A verdict counts once it is given.** The engine's checks of an answer about work do not send it back or change its words, it is read from all the
audit answered (the newest complete one first), and one given before IMPEX was killed is taken at the next start without asking a model again.

**Each further audit settles only what is open**: the ticks no audit has confirmed (new and reworded items too) and what the last one refuted, told
what that found. Up to three. A small model that looks for faults in everything finds one somewhere, so checking all again each time
never let a repaired goal end.

**It works in a copy** of each project (`TenantWorkspaces.copyOf`), opened by its id only, shown by no list or search, deleted once no waiting audit names
it. Items it refutes are opened again in the project itself, and the next session is told what it found, not only which box it opened.

**He can stop it** like any session (halt, pause, cancel, shutdown). What it costs counts for the goal's allowance.

## Limits
- A free model audits as well as it can: of seven refutations in the first live audit one said itself that the item holds, and one was wrong.
  Still refuted after three, a goal ends "needs you" with its files, not "finished".
- A repair can break an item that was confirmed before. The next audit runs the project's tests once for that; it does not look at every item again.
- Work outside project workspaces cannot be copied; there the audit is only told not to change anything.
- What an audit cost before a fault ended it is not counted (the same holds for a work session).
