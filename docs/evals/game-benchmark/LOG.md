# Benchmark log (newest last)

- 2026-12-10 01:30Z Phase 1 started. Machine and IMPEX inspected (see README). Worktree `impex-core-gamebench` on branch
  `claude/project-thread-qafnof` (junction node_modules; never `git worktree remove` it with the junction in place).
  Game folder: `impex-core/workspace/game-benchmark/` (gitignored, IMPEX's own workspace). Telemetry tool: `scripts/task-telemetry.ts`.
- 2026-12-10 01:32Z Phase 2 started. Goal g_254762e2 added through `/v1/manage` (the app's own goal path), objective points at
  BRIEF.md. IMPEX-only so far (0 interventions). Watch: `node scripts/task-telemetry.ts --data ../impex-core/data --since 2026-12-10T01:32:00Z`;
  goal state in `impex-core/data/goals.json`; game in `impex-core/workspace/game-benchmark/`.
- 2026-12-10 01:32-02:00Z RUN 1 (IMPEX main 58312dd, owner's live app, 3 sessions, 0 interventions, goal g_254762e2) ended `done`:
  Void Breach, 752-line prototype, wrong Desktop. QA: 9/25 features pass (`qa/QA-run1-2026-12-10.md`), findings G-01..G-08.
- 2026-12-10 02:00-02:10Z Phase 4 (branch claude/project-thread-qafnof, worktree impex-core-gamebench): fixes F1 acceptance gate
  (`src/goals/acceptance.ts`), F2 known folders (`src/shared/known-folders.ts`), F3 skill ship-a-program. Tests in
  `test/unit/goal-acceptance.test.ts`, `known-folders.test.ts`, `ship-skill.test.ts`.
- 2026-12-10 02:10Z RUN 2 started on the improved code: a SECOND isolated IMPEX (`node src/cli/agent.ts` from the worktree, port 7711,
  data dir `C:\Users\Mikej\impex-bench-data` with only model keys + settings copied; no Gmail/Telegram/WhatsApp/connections, so it
  cannot touch the owner's mail or accounts; self-improve off; IMPEX_GOAL_ROUNDS=30). Same objective text and BRIEF.md as run 1,
  goal g_33d78132, project folder under `impex-core-gamebench/workspace/game-benchmark/`.
  Condition differences vs run 1 (not equivalent, recorded honestly): run 2 starts with empty memory/lessons/skills-from-use
  (run 1 had 43 memories, 183 lessons) and 188 tools (run 1: 709 incl. MCP connectors). Same models and keys.
  Stop the instance: kill the `node src/cli/agent.ts` process listening on 7711.
- 2026-12-10 02:49-03:12Z RUN 3 (F1-F4 live): modular 802-line game, delivered to the right Desktop folder, passed the gate, but 8+ ticks false (G-15).
  Added F4b (checklists found by file change time, G-14) and F5 (independent audit session, can only reopen). Run 4 started 03:16Z (goal g_8b253ac8).
  Run 2/3 project folders archived under impex-core-gamebench/workspace/archive-*. Their Desktop deliveries (NexusSurvivor, VoidDrift on the OneDrive
  Desktop, VoidBreach on C:\Users\Mikej\Desktop) are intermediates to remove before the final delivery.
- 2026-12-10 03:16-03:55Z RUN 4 (F1-F5): done after 12 sessions; audits=2; delivered Desktop\VoidRunner\VoidRunner.exe but the exe goes straight to GAME OVER (G-18). Tick falsity down (3 of 18 vs 8 of 26) but the game does not work. Added unproven-claims block (G-17). Run 5 started 04:07Z (goal g_1b8c7afa) with the final gate.
- 2026-12-10 05:30Z Run 5 at round 12/30 (goal g_1b8c7afa, delivered NeonRogueGame exe, still iterating). VOIDLINE assisted game built, exe delivered Desktop\VOIDLINE (see assisted-game/voidline, qa/vl). Unseen non-game task LOGSCOPE added as goal g_f7ef5161 (workspace/unseen-logscope/BRIEF.md), no baseline on main for it (stated limitation). Goals interleave on one instance, so wall times are not comparable between them.
- 2026-12-10 07:58Z Unseen task LOGSCOPE (g_f7ef5161) ended done at round 15/30; QA in findings G-25 (one miscounted line). Run 5 ended blocked. Benchmark complete; PR 128.
