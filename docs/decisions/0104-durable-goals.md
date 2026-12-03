# ADR-0104: Durable background goals: a cut-off work session is carried on, never redone

Status: accepted (2026-12-03). Built and tested offline (`test/unit/goals-durable.test.ts`, three kill-and-resume
scenarios in `evals/reliability.ts`); not deployed.

Goal: a background goal (ADR-0020) runs for hours or days, on the PC and on the 1 GB server, through crashes, kills,
deploys, self-restarts and outages, without doing anything twice, without hanging, without crashing IMPEX in a loop,
and without calling itself done when it is not. B-10 and ADR-0094/0095 made one task safe across a restart; a goal is
many tasks that start by themselves, and a read of `src/goals/` found these holes:

| # | Hole | Shown by |
|---|------|----------|
| 1 | A session cut off by a crash was started again as a new task. The replay guard (ADR-0094) only sees actions of the task being continued, so a forgetful model repeated the payment it had already made. | eval `goal-killed-after-an-action`: 2 payments on `main` |
| 2 | The same, while the payment was in flight: it ran again, and the session was then reported done. | eval `goal-killed-in-the-middle-of-an-action`: 2 payments, goal "done" |
| 3 | A goal whose session takes IMPEX down (out of memory on the server) was started again at every start, forever. | eval `goal-that-keeps-crashing-stops-and-says-so`: 4 crashes, goal still active |
| 4 | No time limit on a session (`IMPEX_TASK_TIMEOUT_MS` defaults to none), and a tool that ignores its signal kept a stopped task waiting up to 15 minutes. One hung session held every goal behind it. | unit test (watchdog) |
| 5 | Every failure waited 5, 10, 15 minutes and stopped the goal at the 4th, so a one-hour provider outage killed goals; a refused key was treated the same. | unit test (outage) |
| 6 | Without a GOAL line, a session was done on a complete plan alone; a session with an action of unknown outcome could be done. | unit test (done needs evidence) |
| 7 | At start-up Michael was told a cut-off goal session "was not run again", but the goal worker ran it again. | unit test (restart report) |
| 8 | goals.json was renamed into place without being flushed: a power cut could leave it empty, and a damaged file lost every goal. | unit test (last good copy) |

## Decisions

1. **A session is marked as running before it starts** (`Goal.running`: round, start, pid, in goals.json) and the mark
   is removed whatever way it ends. Only one process holds the data folder (`takeLock`), so a mark found when the
   goal worker starts (`recoverRunning`, called by `runGoals` before its first session) belonged to a process that died.
2. **A cut-off session is carried on as a continuation of the same task** (`Goal.cutOff`, `HandleOptions.resume`). The
   engine already saves a task's messages as it goes and before every no-replay action (ADR-0090, ADR-0094). When the
   saved conversation still ends in that session's task (`endsInRound`), the next session is sent as a continuation
   with `resumePrompt`: the replay guard sees every action it ran or may have run ("Previously completed" or "Not run
   again"), its plan is carried, its taint stays. If the process died before anything was saved, the session simply
   starts again: nothing it did was a no-replay action. A clean shutdown (`stopped`), a watchdog stop (`timeout`) and a
   failure after some steps ran (`failed`) are carried on the same way.
3. **Three deaths in a row stop the goal.** The first death is carried on at once (restarts are normal), the second
   after 5 minutes, the third stops the goal (`failed`, with the reason in `needs`) and Michael is told once. A clean
   shutdown or self-restart is not counted. `resume_goal` starts a fresh count.
4. **A watchdog stops a session after 90 minutes** (`ROUND_LIMIT_MS`, wall clock, model waits included). It counts as
   a passing failure (below), so the goal waits and carries on, and four in a row stop it. Tool calls now also end
   when their task's signal aborts, even a tool that ignores its signal (`runWithin` in `src/tools/registry.ts`):
   Stop, a shutdown and the watchdog no longer wait for the tool's own 15-minute limit. An action cut this way has an
   unknown outcome, as before.
5. **Waits grow, and passing outages are waited out longer.** 5, 10, 20, 40, then 60 minutes. A passing fault (rate
   limit, overload, 5xx, timeout, no connection, or every model failing or resting for such a reason) stops the goal
   after 8 sessions in a row (about four hours); a lasting one (refused key, no credit, a bad request, a fault in
   IMPEX) after 4, as before. "Every model is at its limit" with a known wait still waits for it (ADR-0028).
6. **Done needs evidence**: the session ended `done`, a tool step succeeded, and no step has an unknown outcome; also
   when the model wrote no GOAL line.
7. **A goal session is not in the restart report** (`splitResumable` returns it in `goals`): the goal worker carries it
   on and reports what comes of it.
8. **goals.json is flushed before it is renamed into place**, and the file it replaces is kept as `goals.json.bak`; a
   damaged goals.json is set aside (as before) and the goals come back from that copy, with a warning.

## Not done, on purpose

- No re-run of a cut-off ordinary task Michael started, beyond ADR-0095's read-only rule: unchanged.
- The replay guard is not extended across finished sessions of a goal. A goal may legitimately repeat an action with
  the same input on another day; finished sessions report what they did in the notes, and email has its own sent
  ledger (ADR-0090).
- No per-goal memory limit on the server: a goal that exhausts memory is stopped by decision 3 after three deaths.

## Verified

`npm run check` on Linux, Node 24: all unit tests pass (Windows-only tests skipped), reliability 33/33 including the
three new scenarios, which run a real child process that dies inside the goal's tool (`process.exit`, no clean-up)
and a fresh IMPEX on the same data folder. All three fail on `main` before this change.

Not verified: on the PC or the server (not deployed); a real out-of-memory kill (simulated by `process.exit`).
