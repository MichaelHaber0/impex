# ADR-0125: Requirements, enforced plan transitions and one completion controller

Status: accepted (2026-12-09)

## Context

The owner asked for a planning and execution engine that never skips required work, never reports a false "done", keeps
the objective through compaction, model switches and restarts, replans without losing verified work, and stays $0 and
fast on simple tasks. IMPEX already had most of the machinery: the `update_plan` tool, steps seeded from a numbered
objective, "keep every step", "done needs a tool result since the step opened" (ADR-0090, E-28), the verifier's repeated
plan turns (E-128), the evidence check over step records (ADR-0094, E-110, E-122), no replay of a `noReplay` action and
"outcome unknown" after a restart, read-only calls of one turn in parallel (ADR-0027).

A new offline evaluation, `npm run eval:planning` (scripted bad models, real app, counted side effects), measured main
`6969f43` before this change: 12 of 15 scenarios passed, 2 false completions, 4 required steps omitted in tasks recorded as
done, 67 model calls. The three failures were real gaps:

1. **E-190** A bulleted list of work was not seeded as requirements; a model that did one of three bullets and said "All
   done!" ended `done`.
2. **E-191** After a restart, "continue" rebuilt the plan only from `update_plan` calls in the transcript. The requirements
   seeded from the objective are not a tool call, so a task cut off before the model's first update lost them, and a
   forgetful model's "All done!" ended `done`.
3. **E-192** A legitimate replan (the channel was archived, so the update went elsewhere) had to mark the old step
   `skipped`, which ends the task `incomplete`; a model is pushed towards faking "done" instead.

Also missing against the brief: no dependencies between steps, no machine-readable record of why a task was not done,
the parallel read lane was unbounded (E-193), the plan was not in the restart journal.

## Decision

Build on the existing loop; no new model calls, no new agent, no new dependency.

- **Requirements** (`src/brain/requirements.ts`): taken from the objective before any model call, `R1..Rn`: the numbered
  list as before, or exactly one block of top-level bullets after a directive lead-in ("Please do all of this:") or made
  only of imperatives when the list is the whole message (a pasted email's or a bug report's bullets are not work).
  Constraints ("don't email Bob"), examples and facts are not requirements; two lists are a guess and
  seed nothing. They live on the plan (`plan.requirements`, each seeded step's `req`), so they are in the task record, the
  checkpoint and the journal, and `restorePlan` seeds them from the objective before replaying updates (E-191).
- **The plan is the runtime's** (`applyPlanUpdate`). A step's title is its id (unique, never removed). New, optional
  fields: `after` (step numbers that must finish first; stored as titles) and the status `superseded` with `replacedBy`.
  Enforced: cycles in `after` or `replacedBy` are refused; a step cannot start or be done before its `after` steps are
  satisfied; superseded is terminal; done work cannot be skipped or superseded; a replacement must still be open when it
  takes over (so it earns its own tool result) and inherits the requirement; what replaces a superseded step never changes; a step that already serves another
  requirement cannot be a replacement (one-to-one). Shape changes bump `version` and add a line to `changes`.
  Derived states: READY = `readySteps`, RUNNING = in_progress, BLOCKED = a pending step whose `after` is not met,
  NOT_APPLICABLE = skipped, SUPERSEDED = superseded; VERIFYING/RETRYING are the loop's existing gates and retries.
- **One completion controller** (`src/brain/completion.ts`, `decideCompletion`): the 12-term condition that ended a task
  in `finish` is now one pure function with named reasons, plus two new ones (`requirement_uncovered`,
  `replacement_unfinished`). Reasons are stored on the task record (`incomplete`), with `level` (1 no plan, 2 plan, 3
  graph or replan).
  Since 2026-12-23 (E-1590) a skipped step counts against done only if a requirement, the words of the request or a failure
  stands behind it: "install missing packages if needed" with nothing missing is not work left undone.
- **What backs a done step** (E-1474, E-1591, 2026-12-23): one result may back several steps when each note repeats that result;
  a step whose product is the model's own words (translate, draft) is backed by what was made with them; a step resent with one small word or plural
  changed is the same step, if exactly one fits. A step that sends or checks still needs its own result.
- **Handing over is the answer's work** (E-1605, 2026-12-23): "Deliver the file to Michael" is done by the reply that gives the path, once something
  was made. A hand-over to anybody else needs its own result.
- **A look-up is not the job** (E-1607): when he dictated the words and the address, or the reminder and its time, and that went out, a look-up the
  model had planned first and gave up does not keep the job open. If he left anything to find out, it does.
- **Steps joined into one** (E-1609): open steps nobody asked for by name that a new open step says in full are recorded as replaced by it. They
  excuse no failed action. A plan refused twice in the same words is answered with "go on with the work".
- **Replanning around a failure** (E-192): a clear failure inside the window of a step that was later superseded, and
  that a later successful action of the same kind did another way, is said in the note ("the plan was changed to do that step another way") and not held against done. Never a refusal, a decline
  or an unknown outcome: a replan must not route around a permission or repeat what may have happened.
- **Scheduler**: the model still chooses calls; the runtime blocks premature transitions, renders "Ready now: 2, 4
  (independent)" when the plan has dependencies, and runs a turn's read-only calls at most `MAX_PARALLEL` (6) at once.
- **Journal**: each accepted plan (redacted) goes into `tasks-open.jsonl`; an interrupted record carries it and the restart
  report says how many plan steps were open.

## Consequences

- `eval:planning` after the change: 15 of 15, 0 false completions, 0 omissions, 66 model calls (67 before).
- An independent fresh-Claude review of the first version found a replan excusing an unrelated failure (a false done),
  bullets in quoted text seeded as work, old transcripts reset by the seeded restore, and a re-pointable `replacedBy`; all
  four are fixed with the reviewer's reproductions kept as tests.
- Still open (E-194): one successful tool step of any kind backs one plan step (E-28), so a read can back a step that
  names an action; the evidence check over the answer (E-26) catches the common cases, not all.
  `eval:reliability` 44/44, `eval:questions` 81/81 unchanged.
- The `update_plan` spec grew from 1,525 to 1,840 characters (about 80 tokens per call that carries it).
- Bullet extraction is a heuristic; a list it misreads as work leaves a task incomplete (the safe side), and a list it
  misses keeps the old behaviour. Plain-prose requirements ("do A and then B") are still the model's to plan.
- Not done here (named, not claimed): hierarchical sub-plans, a runtime that maps each tool call to a step, cost
  estimates per step, and a live run on free models.
