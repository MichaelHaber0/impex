# ADR-0301: a task a restart cut off goes on by itself, and does nothing outside twice

2026-12-21. Status accepted. Closes E-1140 to E-1146. Replaces the resume rule of ADR-0095 (only a task that had merely looked was
run again, from its start); keeps ADR-0094 (replay guard), ADR-0104 (goals) and ADR-0200 (emergency stop).

## Context
The owner (2026-12-21) wants IMPEX to stop making him say "continue". ADR-0300 removed the pauses a model makes; a restart still left
every task that had done anything waiting for him. The reason was right (a repeated payment is worse than an unfinished task), but
the guard behind it was not: only `noReplay` tools were written down before they ran, so a shell command or a click that was
running when IMPEX died left no trace, the task looked read-only, and it was run again (E-1140, reproduced: the order ran twice).

## Decision
**Written down first.** Every call that is not read-only is journalled and put into the saved conversation as "Outcome unknown" before
it runs. A stop of IMPEX itself (SIGTERM, self-restart) carries the abort reason `RESTARTING` and leaves the task open in the
journal; Michael's Stop still closes it.

**Which steps** (`src/brain/carry-on.ts`, code only, no model decides):

| What the step was | After the restart |
|-|-|
| Finished | stays done; the same call, or the same tool to the same person, is refused |
| Cut off, harmless to repeat (reads, build, test, install, `git push`, a dev server) | may run again |
| Cut off, can be looked up (`Tool.settle`: `email_send` by its ledger and the SENT folder, `email_draft` by the drafts) | looked up; done, or done now; if SENT may still lag, the task waits until ten minutes have passed |
| Cut off, nobody can tell | never run again, in the same or other words; the rest is finished and he is told in one line |

**Who goes on** (`src/cli/resume.ts`, `data/task-resume.json`): his own tasks with a sign of life in the last 6 hours. The chat or email
thread that asked claims its task, so progress, /stop, questions and the answer are there; others run through the window and are told
by a notification. Goals and one-off schedules keep their own way. Reported only: work that is not his request, a scoped job from the
phone, a caller without a stream, a task about pictures (they are not kept), and a conversation that lacks steps the journal has.

**Bounds.** Emergency stop on: it waits, he is told once. /stop ends a waiting one too. Models down: the pauses of ADR-0243 (5 min to
4 h), then one message. Three cuts in a row without a finished step, or ten in all: given up, with the reason. $0, autonomy,
approvals and taint are the task's own, unchanged; grants for the session are asked for again. Something else written meanwhile wins.

## Consequences
- `src/shared/stopping.ts` is the one place that says why a signal fired. New long-running entry points must abort with `RESTARTING`.
- A tool whose effect can be looked up should get `settle`; "not_done" only when that is certain. Without it nothing is repeated.
- A cut-off script IMPEX cannot read (`node import.js`) counts as "nobody can tell", also in a coding task.
- An answer finished but not delivered is sent again: he may read one twice (E-1143). Same for the reply to his own email.

## Not verified
Mocked models and services. Real: child processes and the real server killed (SIGKILL) and stopped (SIGTERM) on Linux with a scripted
local model. Not on the Windows PC, not on the live iMessage, Telegram or Gmail, not deployed.
