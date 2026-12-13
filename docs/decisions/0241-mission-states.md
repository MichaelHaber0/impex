# ADR-0241: Mission states, pause, cancel while running, concurrent missions

2026-12-13. Status proposed. Owner directive section 3 and 6.

## Decision
A goal is a mission. Its **state** is read from facts by `missionState` (`src/missions/state.ts`), never stored as a claim: Queued,
Researching, Planning, Executing, Testing, Improving, Waiting for authorization, Temporarily blocked, Scheduled, Completed,
Failed, Cancelled. A running session's phase comes from the tools it really uses (`nextPhase`); between sessions it reads
Executing; with the emergency stop on it reads Temporarily blocked. `describeGoal`, `/ops` and `GET /v1/ops` show it, with the due date.
`pause_goal` and `resume_goal`; cancelling or pausing **stops a running session at once** (the goal store tells the worker: no
polling) and what already ran stays in the conversation for the resume. `IMPEX_GOAL_CONCURRENCY` (1 default, up to 4) lets
unrelated missions run together; each has its own session and objective, so no context mixes (tested). A goal that was
held up an hour or more tells him once when it works again; a goal that stops says what it already finished.
Resuming a goal he only paused keeps its allowance (a stopped goal's resume still renews it). With concurrency above 1 two missions
share one browser and the PC tools: leave it at 1 unless they are unrelated.
The goal's notification is queued before the goal changes state, so a crash between the two loses neither.
