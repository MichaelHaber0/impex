# ADR-0182: Goals that last a day or more

Date: 2026-12-10. Status: built on `claude/project-thread-t2uhrp` (draft PR), mocked tests only, not deployed.
Ask (owner, 2026-12-10, his words): "allow coding jobs for impex to last up to 24+ hours so it can start and finish a game
the best it can."

Durable goals (ADR-0104) already survive crashes, restarts and `/reset`, keep their conversation and plan, and carry on a
cut-off session. A read of `src/goals/` and the limits around it found what would still stop a 24-hour job:

| # | Wall | Effect on a day-long job |
|---|------|--------------------------|
| 1 | `IMPEX_GOAL_ROUNDS` default 10, at most 40 | ten work sessions, then "used all sessions": sessions that end early (`GOAL: continue`) burned the allowance in an hour or two |
| 2 | Watchdog fixed at 90 minutes, and 4 watchdog stops in a row failed the goal | a legitimate long build or test run, cut every 90 minutes, killed the goal after 6 hours even though it made progress every time |
| 3 | 8 passing faults (outage, free models at their limit) in a row failed the goal (about 5 hours) | one bad evening on the free tiers ended the job |
| 4 | No wall-clock limit of its own | (the only time bound was the count above) |

## Decisions

1. **Sessions**: `IMPEX_GOAL_ROUNDS` default 100, up to 500.
2. **Wall-clock allowance**: `IMPEX_GOAL_HOURS` (default 72, 1 to 720) and per goal `max_hours` on `start_goal` (`Goal.maxHours`,
   `Goal.startedAt`; since 2026-12-23 without the time it stood still: IMPEX off, stopped or the goal paused, E-1792, E-1796). Past it the goal pauses as `blocked`, Michael is told, and `resume_goal` gives a fresh allowance. This is
   the hard stop that replaces the old count limits for runaway work.
3. **Watchdog**: `IMPEX_GOAL_SESSION_MIN` (default 120, 10 to 720). A session that succeeded at any tool step before the
   watchdog stopped it (`madeProgress` on the task's error) is a long session, not a hang: it is carried on after the rest
   and the failure count stays 0. A session with no successful step still counts, and four in a row still stop the goal.
4. **Outages**: passing faults are waited out for 24 hours in which IMPEX was on (`Goal.faultSince`, `PASSING_OUTAGE_MS`), not 8
   tries; a session that made progress before the fault starts the clock again. Lasting faults (a refused key, no credit, a
   fault in IMPEX) still stop after 4.

## Not changed, on purpose

- `IMPEX_GOAL_BUDGET_USD` ($2 of paid models per goal) and the task budget: $0 stays. Free models cost nothing and are not limited by it.
- Three deaths with IMPEX in a row stop a goal (ADR-0104), the five-goals-at-once cap, the kill word, stop and `/reset` handling, and every approval rule.
- "Every model is at its limit" waits up to 6 hours at a time without counting as a failure (ADR-0028); the 72-hour allowance bounds it.

## Verified

`test/unit/goals-long-run.test.ts` (5 tests, fail on main): defaults and bounds, the allowance pause and resume, `max_hours`,
six watchdog stops after real work never failing the goal, the outage clock restarting on progress and failing after a day without it.
`goals-durable.test.ts` outage test updated to the 24-hour rule. Not verified: a real 24-hour run on the PC (not deployed).
