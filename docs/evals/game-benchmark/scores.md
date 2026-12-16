# Scores and counts (benchmark 2026-12-10)

Scores are **estimates** (my judgement from the evidence cited, 0-100), not instrument readings. Counts are **measured** from
`telemetry/`, `findings.md`, `LOG.md`, git. "Before" = IMPEX main 58312dd (run 1, and the pre-run baseline telemetry); "after" =
branch `claude/project-thread-qafnof` (runs 4-5 and the unseen task). The "after" engine still cannot make a free model ship a
playable game; it makes the report honest and the goal stop with named gaps.

## 15 dimensions

| Dimension | Before | After | Evidence |
|-|-|-|-|
| Reasoning | 50 | 55 | Same free models; audit adds a second look but the author is unchanged (G-17, G-23). |
| Planning | 35 | 60 | Run 1 ignored the 25 requirements in BRIEF.md (G-05); gate + coverage rule now track them; run 3/4 wrote a 26-item checklist. |
| Coding quality | 40 | 45 | Run 1 single 752-line file; run 3 modular 802 lines; run 4 regressed to one 567-line file; run 5 531 lines with 1-line modules (G-18, G-23). Unchanged model limit. |
| Tool reliability | 45 | 55 | Failed tool calls: run 1 12/46, run 4 22/211, run 5 33/315 (about 10% vs 26%). Schema errors (G-03) not root-fixed; wrong-Desktop and cwd pollution fixed (known folders, engine-folder guard, unit-tested only). |
| Autonomy | 55 | 70 | Goals run 30 rounds unattended (run 5: 98 min, 0 interventions); gate keeps them going instead of declaring done. Cost per goal is high (50M chars, E-375). |
| Error recovery | 45 | 55 | Gate refusals made models fix missing checklists (G-14/G-21); no recovery of an unplayable game (G-18). |
| Memory | 50 | 50 | Not exercised: the isolated instance starts with empty memory by design (conditions differ, LOG.md). No change made. |
| Context retention | 45 | 55 | Requirements live on the goal through rounds (ADR-0125 plus F1); run 5 still lost the brief's depth by round 16. |
| Debugging | 35 | 40 | Models still "verify" by process-alive checks (G-06, G-12). Audit refuted 10 ticks in run 5. |
| Testing | 25 | 40 | Models wrote 13-29 line test files; audit now checks claims against source. A game that runs but misbehaves is not caught (unverified). |
| Visual understanding | 30 | 30 | One screenshot taken per run, never interpreted for playability. Not changed. |
| Efficiency | 40 | 35 | Run 1 7.2M chars for 861 lines; run 5 50.7M chars, 315 tool calls. The audit and gate add rounds. Worse, accepted for honesty (E-375 open). |
| Security | 70 | 75 | Isolated instance never touched mail/accounts; credentials never printed; guard stops goal commands writing git history into the engine checkout. |
| Task completion | 15 | 25 | Zero IMPEX runs produced a playable game on free models (run 1: 9/25 features; run 4 exe goes to game over; run 5 black window). Honest "blocked" is not completion. |
| Delivery | 25 | 55 | Run 1: wrong Desktop; after: right Desktop folder, exe built, honest status. Delivered exe still unplayable (run 4, run 5). |

## Counts (measured)

| Item | Value |
|-|-|
| IMPEX goal runs | 5 game runs plus 1 unseen task (LOGSCOPE: `done` at round 15/30; modular, 17 tests, right Desktop, 215 of 216 counts right: one miscounted line, G-25) |
| Work sessions (tasks) | run 1: 1 (incomplete), run 2: 3 (2 done, 1 failed), run 3: 9 (8 done, 1 incomplete), run 4: about 12, run 5: 30 (15 done, 11 incomplete, 4 limit) |
| Goals ended | run 1 done (false), run 2 done, run 3 done (8+ false ticks), run 4 done (exe unplayable), run 5 **blocked** (audit refuted 10 claims) |
| Tool calls / failed | run 1 46/12, run 2 39/4, run 3 85/3, run 4 211/22, run 5 315/33 = **696 / 74** (10.6%) |
| Recovered failures | not separately measured; run 5 telemetry shows 33 failed calls inside tasks that continued (cannot split recovered vs wasted) |
| Claude interventions in IMPEX runs | **0** during any IMPEX goal run. 1 assisted deliverable (`interventions.jsonl`): the VOIDLINE game is **Claude-written**, not IMPEX output. Claude also removed stray engine-checkout files after runs 3 and 5 (cleanup, not steering) |
| Bugs found in IMPEX | 23 findings G-01..G-23 plus E-370..E-375 |
| Fixed with a regression test | acceptance gate (G-05/10/11/14), wrong Desktop (G-02), false ticks/unproven blocks (G-15/16/17), cwd pollution (G-13/20/22: unit-tested, not live-run). 21 new Node tests in 5 files (each failed before its fix); Node suite: 2291 pass, 1 fail (`public-feedback`, fails on main too), 11 skipped |
| Not fixed | G-03 schema slips, G-04/E-375 cost, G-06/G-12 shallow verification, G-18 game quality, visual checking |
| Game tests (assisted game) | 63 Python tests, all pass; bot soak: 12 sectors cleared in about 18.4 min simulated time |
| IMPEX improvements shipped | acceptance gate with coverage rule, independent audit, unproven-block, known folders, ship-a-program skill, engine-folder guard (ADR-0183) |

## Verified vs not verified

Verified: exe of VOIDLINE at 60 FPS (p99 18 ms) at 1080p fullscreen, save and corrupt-save recovery, crash dialog + log + exit code 1, 63 tests; runs 1, 4, 5 exes launched and screenshotted; telemetry numbers above.
Unseen task: no baseline on main exists, so it shows the new engine finishes a tractable task honestly, not that it improved. Not verified: a human playing VOIDLINE for 20+ minutes (bot only), gamepad, whether the audit would catch a program that runs but misbehaves, the engine-folder guard in a live goal run, any improvement on the unseen task versus main (no baseline).
