# ADR-0454: a job that builds something goes on by itself until it is done

2026-12-27. Status accepted. Closes E-2460 to E-2470. Keeps ADR-0094 (the record decides what is done), ADR-0125 (completion),
ADR-0301 (after a restart) and ADR-0182/0448 (goals): those are unchanged.

## Context
The owner (2026-12-27): "when building it stops mid way make sure it [always] completes an finishes and if it hits roadblocks it finds a way
around it and [auto] continues". The real case that day: a game ordered on the PC failed after 152 model calls and 202 steps with
`Cannot read properties of undefined (reading 'text')`. No limit, no restart, no tool: the reader that looks which files a shell
command shows threw on a command inside a command (E-2460), and one exception ended the whole job. Reading the loop for other ends
showed four more: every free model at its limit, a third reply that was cut off anywhere in the job, one lazy answer after a
reminder, and three progress checks without progress.

## Decision
All of it is in the task loop (`src/brain/agent.ts`), switched on by `persist`, which only `src/app.ts` passes. No second system.

| Obstacle | What happens now | When it ends |
|-|-|-|
| A fault in IMPEX's own code | The call it hit gets an honest result from what is known of it (not run, outcome unknown, or ran and its answer is lost) and the marks any other call gets; what may have acted outside is held as after a restart (ADR-0301); the place in the code is logged, never the message; the job goes on. A window that breaks costs the job nothing | 4 in a row without a new answer the model got; 40 in a job |
| Every free model is at its limit, busy or not reachable | The job waits as long as the service said (else 30 s, doubling; it looks again every 15 min at most) and goes on; a message of his or a stop ends the wait; a restart carries it on. Only where he is told of it (`onWait`: the window, the command line, a chat, there one message with the time): a mail, a program or Siri is answered at once | 24 h without any answer; at once when the error is not one that passes |
| Reply cut off at its length limit | Only replies cut off in a row count; then "smaller pieces" | with the row below |
| The answer comes while the plan is open or an ordered file is missing | Back to work | 2 in a row without a new step; 12 while nothing of what is owed gets settled; 60 in a job |
| A step failed or was given up, a failed action has no replacement, going in circles | Back to work, another way | twice in a job |

It holds for a job that made something already, which he waits for. The wait also holds for an ordered file or program not yet begun.
The first row holds for every task. The others not for a goal or a scheduled task (they have their own rules), a question, or a check.
Never past: his stop, an answer to what he wrote in the meantime, his "no", one of his rules, an approval that got no answer, a
question only he can answer, the cost and time limits, or an action outside that may have happened already. The end of a round of
steps is no limit while the job gets another round.

What ends unfinished still says so, from the record, also when no model answers any more: then the job ends as it would have
ended without the last push.

## Changed 2026-12-30 (E-2740): every job, not only a building one
The owner: "make sure it always finishes a job". His PC's record from 2026-12-22 to 12-29: four of six runs of his scheduled routine
ended unfinished (a plan with open steps; a command that failed with nothing in its place while every step was marked done), and so
did jobs that only looked something up. None of them had made a file, and the scheduled ones ran without him, so nothing sent them back.
Now a job is under way once one step of real work succeeded (anything but the plan and loading tools), and a scheduled job is sent
back like one he watches. All bounds above hold unchanged. Left out: a goal's run (the orchestrator passes it no `persist`; it has
its own rounds), a check that owes a verdict, and a job that comes round again within the hour (E-2155). A job nobody watches still
does not wait for a free model: nobody would be told, and its next run comes anyway.

## Not chosen
Starting the job again from outside (`src/cli/resume.ts`): a second run loses what the loop knows, and "stopped" would be told first.
Catching the fault in the command reader only: the next fault would end the next job.
