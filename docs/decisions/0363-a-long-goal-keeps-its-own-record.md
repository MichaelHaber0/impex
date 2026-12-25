# ADR-0363: A long goal keeps its own record, and its checks read that

Status: accepted (2026-12-22). E-1420 to E-1430, E-1432, E-1434 to E-1436, E-1568, E-1570, E-1571, E-1763, E-1791, E-1792, E-1795, E-1796, E-1799, E-1952, E-1953. Builds on ADR-0020 (goals), ADR-0094 (a task is judged by
its record), ADR-0104 (durable goals), ADR-0182 (a day or more), ADR-0183 (acceptance). Live runs: `docs/evals/live-goals-2026-12-22.md`.

## Context
The first long goals run live on free models did the work and then could not end. A goal is many work sessions; every check judged one
session by that session alone. The one that finished a goal by checking the finished work said "I wrote the lessons", had no writing step
of its own, was refused as a false claim, and the goal's notes were replaced by the refusal. The next session knew less than the last.

## Decision
**The record** (`src/goals/record.ts`, on the goal in `goals.json`): what its tools changed (`did`), the pages they read (`read`) and where the
request's own requirements stand (`plan`). Taken from tool results after every session, never from what a model says, bounded, and kept
when the conversation is shortened. Each session starts with it and with what is on the disk now, marked as data. The answer checks of
ADR-0094 take it as "done earlier", so a true sentence about yesterday's work is no false claim.

**His words** in a session are the request as he gave it and what he typed when he resumed it. Goal notes, a trigger's evidence and a model's account
of his answer give no permission, no address and no requirement.

**A refused "done" says why** in the notes of the next session. Four in a row that change nothing end the goal as blocked, with the reason,
instead of using up its sessions. "Resume goal" gives it every check afresh.

**"Resume goal" needs no model** (E-1799, `src/goals/words.ts`): what IMPEX tells him to say (resume, pause or cancel; with the goal's id, without it when one
goal fits, or "all goals") is carried out when it is his whole message, before a model is asked, because it is said most when every model is at its limit.
A model that resumes a goal is told that the goal works by itself: one did the goal's work a second time in the chat, on the same files.

**The gates look where goals work**: in the project workspaces its record names. A specification is a file that was there before the goal wrote
one of that name, never the file it was asked to make or IMPEX's own README. In the folder every chat, task and goal shares, a checklist counts
only when a step of the goal names it: somebody else's open box held every running goal back.

**What it made goes to him** (`src/workspace/deliver.ts`): the end of a goal carries what its answer does not already hand over, up to three documents as
they are, otherwise one zip of the folder the request names with the files beside it that the request or the answer names (E-1763), as a link and
as an attachment. Also when it ends unfinished (not accepted
by its own check, out of sessions or hours, stopped by faults), as "As it is now"; not with a question of its own. What changed counts from the goal's
beginning, not from the last "resume goal" (E-1952): the first goal that was resumed handed over one file of ten. The goal's own list of requirements stays out
unless he asked for a checklist or the answer names the file, and a goal is told that its working files belong in the project's `tmp/` (E-1955). The last note
of a goal is written to him, not a protocol of checks, and IMPEX's own number of a project is left out of what he is told (E-1953).

**A file repeated to a model only from its start says so** (`src/shared/only-start.ts`): cut inside a line and marked "Shortened", a good file read as damaged.

**A slip that leaves no doubt is no refusal**: `null` for a field that may be left out, and a project call without a workspace when the task works in
exactly one (`src/brain/project-in-use.ts`). The record and the answer say which. A model that takes over and opens the same project under a nearly
equal title gets the one the conversation has (E-1995). An edit that is asked for again after a restart and is there already succeeds and says so, and
a call refused for its path or for a missing field is put right by the next one of its kind (E-1791, E-1795). An edit that puts in the text it takes
out says that nothing was changed, and is no change (E-1958).

**Hours a goal stood still are not hours of work** (E-1792, E-1796): the goals file is touched once a minute while goals may be worked on, and a gap
of more than five minutes (off, a power cut, a sleeping computer, his emergency stop) is taken off the allowance of ADR-0182 and off the day an outage
may last; the time of a pause is taken off when it ends. Waiting for a free model still counts.

## Limits
- A goal of one or two sentences, or without a project of its own, that wrote no checklist ends on its own session's word plus the deterministic
  checks; the others are checked by the request itself (ADR-0392).
- A clock set forward by more than five minutes counts as time off: such a goal gets that much more of its allowance.
- Files a goal writes outside a project workspace are listed in the record but not handed over by themselves.
- One goal at a time by default; two at once share the browser and the PC tools (ADR-0241).
