# ADR-0364: A goal waits for the model that comes back, and its final check is worked for like the goal

Status: accepted (2026-12-22, last part 2026-12-23). E-1431, E-1433, E-1439, E-1562 to E-1567, E-1569, E-1572, E-1578, E-1702, E-1755, E-1757, E-1761, E-1797, E-1798. Builds on ADR-0028, ADR-0183. Live runs:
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
One that settles every item and refutes something ends the audit at once, whatever its own plan still says: sent back for that, "5 failed of 8"
came back as 8 of 8, three of them made up (E-1755). One that clears everything has to have done what it planned.
What a check owes is its verdict. Its plan is its own: it may write it anew, no reminder asks for it, and at its limit it is asked for the verdict in its form (E-1761).

**He is told what the goal said it did.** A session that is asked for its open plan answers "OK / GOAL: done"; that confirms its report and does not
replace it (E-1757: after twelve hours the message was "OK" and the files).

**Each further audit settles only what is open**: the ticks no audit has confirmed (new and reworded items too) and what the last one refuted, told
what that found. A small model that looks for faults in everything finds one somewhere, so checking all again each time never let a
repaired goal end. After three in a row that found no less than the one before, the goal ends "needs you".

**An audit speaks only about the checklist** (E-1702). It is given its items as a numbered list, also when it goes on after a cut. A line of its
verdict counts for the item it means: the same text or its start, its number, or nearly all of its words. A name that is on no checklist
neither sends the work back nor blocks the goal; the audit is asked again and told what it made up. After a repair it may add one line of its own:
the project's own tests fail now. An audit can take a tick back, it cannot ask for something new.

**What it refutes gets a second look** (E-1578): a fresh conversation in the same copy, told only the claims and what was found, tries to show each
fault with a tool. What it cannot show is dropped; the rest sends the work back. Without a complete verdict of its own the first one stands.

**A verdict has a word for what holds** (E-1797): one line for every item, `HOLDS:` or `FAIL:`. With a word only for a fault, a second look that had
disproved seven of them wrote "FAIL: <claim> - <why there is none>" seven times, and the finished goal ended "needs you". When every item has its own
line the lines decide, whatever the sum says; both words for one item are a fault. What an earlier audit found is shown as quoted data that may be wrong or out of date.

**When check and work still disagree he reads about what** (E-1798): that the work is finished, up to four doubted points in plain words, and his files.

**It works in a copy** of each project (`TenantWorkspaces.copyOf`), opened by its id only, shown by no list or search, deleted once no waiting audit names
it. Items it refutes are opened again in the project itself, and the next session is told what it found, not only which box it opened.

**He can stop it** like any session (halt, pause, cancel, shutdown). What it costs counts for the goal's allowance.

## Limits
- A free model audits as well as it can: of the last four faults of one live audit three were not there. The second look is a free model too: it can
  drop a true fault as well as a made-up one.
- What the checklist leaves out is not checked. The goal wrote that list; only a specification he gave is held against it (ADR-0183).
- A repair can break an item that was confirmed before. The next audit runs the project's tests once for that; it does not look at every item again.
- Work outside project workspaces cannot be copied; there the audit is only told not to change anything.
- What an audit cost before a fault ended it is not counted (the same holds for a work session).
