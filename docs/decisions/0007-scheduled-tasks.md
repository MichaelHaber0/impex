# ADR-0007: Scheduled tasks

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- Jobs live in `data/schedule.json` (`src/scheduler/`): objective, `repeat` (none/hourly/daily/weekly), next run time, optional chat.
- Tools: `schedule_task` (reversible, **not** granted: every new schedule asks Michael), `list_schedules` (read-only), `cancel_schedule` (reversible, granted).
- Runner: the Telegram bot checks for due jobs every 30 s and runs each as a normal task (same governor, limits, budget) in a fresh session, prefixed "Scheduled task (you set this up earlier): …". Results and any approval questions go to the job's chat (default: the first allowed chat).
- A job is advanced before it runs, so a failure or crash never causes a tight retry loop; missed runs (bot was off) are skipped, not replayed.

## Consequences
- Scheduled work only happens while `npm run telegram` is running.
- `/schedule` in the CLI lists jobs.
