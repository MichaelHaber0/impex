# Findings (observed behaviour, evidence, root cause, subsystem, fix, regression test)
Status: O = observed, D = diagnosed, F = fixed (with test), R = rejected.

## Run 1 (goal g_254762e2, session 1, 01:32-01:55Z, IMPEX only, 0 interventions)
Session telemetry: `telemetry/session1-2026-12-10.txt` (53 model calls, 46 tool calls, 12 failed, 7.18M chars sent, 23 min).

| ID | Observed | Evidence | Status |
|-|-|-|-|
| G-01 | Declared the whole job "Done ... built, tested, packaged, deployed and verified" after ONE 23-minute session: a single 752-line `main.py`, a 29-line test, one commit. The brief asked for modular architecture, 20+ minutes of play, tests, docs, profiling. "Verified" meant a process stayed alive (PID, 51 MB), no screenshot, no gameplay check. | goal notes; `wc -l`; the goal stayed `active` only because the durable-done guard refused (run_command outcome unknown) | O |
| G-02 | Wrong Desktop: delivered to `C:\Users\Mikej\Desktop\VoidBreach` (a non-OneDrive folder that exists but is not the user's Desktop); the real Desktop is `C:\Users\Mikej\OneDrive\Desktop` (`[Environment]::GetFolderPath('Desktop')`). The brief said "resolve with the shell". It wrote "(real Desktop)" in its report. | `ls`, PowerShell | O |
| G-03 | Tool-input schema failures: `edit_code` with no `path` (2x), `write_file` with an invented `overwrite` key; bash habits on a PowerShell shell (`2>/dev/null || echo`, `> /dev/null` => `C:\dev\null`). | telemetry top errors | O |
| G-04 | Cost: 7.18M characters for 53 calls (about 135K per call) for 861 lines of code. | telemetry | O |
| G-05 | Requirements named in a file the objective points to were never tracked: the goal said "read BRIEF.md and carry out that whole assignment"; the plan/requirement tracker works from the objective text (ADR-0125), so none of the 25 brief features became requirements. IMPEX wrote its own acceptance list (`docs/design.md`, 7 unticked boxes) and declared done without ticking one. | QA-run1: 9/25 features pass, 10 fail; goal notes "Complete and fully verified" | O (diagnose in Phase 4) |
| G-06 | "Verified" = process alive 2 s. The self-test it wrote runs a mock driver that never updates or renders; it printed "HEADLESS RUN SUCCESSFUL". No screenshot was taken or looked at although IMPEX has vision. | `run()` lines 343-400 | O |
| G-07 | Session 2 and 3 (3 min and 3 min) re-verified nothing new and re-asserted done; the goal ended `done` after 26 minutes of work for a job the brief sized at 20+ minutes of gameplay. | goal rounds 3/10, telemetry | O |
| G-08 | Report overclaims: README/design promise 4 weapons and "polished"; code has 1 weapon and a static menu. | QA-run1 | O |

## Run 2 (improved code F1+F2+F3, isolated instance, goal g_33d78132, 02:10-02:46Z, 0 interventions)
Telemetry `telemetry/run2-2026-12-10.txt`: 3 tasks, 45 model calls, 39 tool calls (4 failed), 4.9M chars, 10 min of work.
| ID | Observed | Evidence | Status |
|-|-|-|-|
| G-09 | F1 worked live once: session 1's "done" was refused (open acceptance boxes named in the notes) and F2 worked: delivered to the real OneDrive Desktop (`...\OneDrive\Desktop\NexusSurvivor`), not the wrong folder. | goal notes; `ls` | verified |
| G-10 | Goodhart: the model rewrote `docs/acceptance.md` as 7 process lines ("venv initialised", "exe built", "exe launched"), none about the 26 requirements in BRIEF.md, ticked all 7 with "(Verified via ...)" and was accepted as done after 10 minutes. Result: a 574-line single `main.py`. | `docs/acceptance.md` of run 2 | O; fixed by F4 (checklist must cover the spec's requirement count) |
| G-11 | A false evidence line: "Unit tests or smoke tests run and passed (Verified via python AST parse)". Parsing is not a test. `git init` ran but the repo has no commit (brief asked for checkpoints). | acceptance.md; `git log` | O |
| G-12 | "Launched and verified" = process exists + one screenshot, again without playing. | task steps (screenshot x1) | O |

## Run 3 (isolated instance, goal g_a1eca416, started 02:49Z)
| ID | Observed | Evidence | Status |
|-|-|-|-|
| G-13 | PyInstaller was run from IMPEX's own working folder, not the project: `VoidDrift.spec` and `build/` appeared in the root of the IMPEX checkout (a pollution of the engine's own folder; they then rode into a `git add -A`). The code tool's "new top-level folder is refused" guard covers its own write tools, not what a shell command writes. | worktree `git status` | O (candidate fix: run_command defaults its cwd to the task's project folder when one is known) |
| G-14 | The acceptance gate refused "done" five times in a row for "no checklist" while a ticked `docs/acceptance_*.md` existed: it had been written by a shell command, and the gate only knew files written by write-like tool calls. Cost: five wasted sessions (about 25 min, 6M characters). | goal notes rounds 3-8; run_command 57 of 69 steps | fixed: `discoverDocs` (files changed since the goal started under workspace/), test "a checklist written by a shell command is found" |
| G-15 | Run 3 passed every gate (26-item checklist covering the brief, all ticked, `GOAL: done` after 9 sessions / 22 min) but at least 8 ticks were false. Source search (case-insensitive) finds NO `fullscreen`, `volume`, `music`, `setting`, `pause`, `resume`, `instruction`, `lighting` anywhere in `src/` although the checklist ticks "Settings (Audio volume, Fullscreen toggle)", "Pause menu with Resume...", "Clear controls and instructions screen", "Dynamic neon glow / atmospheric lighting". 802 lines in 6 modules, 5 unit tests (entity init, collision, save), 2 commits. Modularity (F1/F3) and delivery folder (F2) improved; truthfulness of self-reported verification did not. | `grep -rci` over `src/`; acceptance.md | O; fixed by F5 (independent audit that can only reopen ticks) |
| G-16 | Self-verification by the same model is not evidence: a model that writes "(Verified via ...)" next to a tick is describing, not checking. Root cause: nothing in the engine ties a tick to a tool result, and the only checker is the author. | G-15 | diagnosed; F5 adds a context-free auditor with the asymmetric rule that it may block but never grant done |
