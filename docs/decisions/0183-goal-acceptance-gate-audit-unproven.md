# ADR-0183: A goal is done only against its own checklist: acceptance gate, independent audit, unproven claims

2026-12-10. Status accepted (draft PR on `claude/project-thread-qafnof`, not merged, not deployed). Builds on ADR-0090 (durable
done), ADR-0104 (durable goals), ADR-0125 (planning requirements). Evidence: `docs/evals/game-benchmark/` (runs 1 to 5, `findings.md`
G-01..G-19).

## Context

The owner asked IMPEX to build, test, package and deliver a polished Windows game on its own, as a durable goal on free models.
Four runs on the unchanged-then-improved engine showed one pattern: a free flash-lite model declares "done" when a process stays
alive, and a model that writes its own checklist grades itself.

| Run | What it did | Why the engine accepted it |
|-|-|-|
| 1 (main) | 752-line prototype, wrong Desktop folder, 9 of 25 features | the goal text pointed at a brief; no requirement from the brief was tracked (G-05) |
| 2 | 574-line prototype | it rewrote the checklist as 7 process lines ("venv initialised") and ticked them (G-10, Goodhart) |
| 3 | 802 lines, 6 modules | 8+ ticks false: settings, pause, lighting did not exist in the source (G-15) |
| 4 | 567 lines, exe boots into GAME OVER | audits reopened ticks, the author re-ticked without implementing, audits ran out, done accepted (G-17, G-18) |

## Decision

Four general rules, none specific to games (all in `src/goals/`):

1. **Acceptance gate** (`acceptance.ts`, F1). When a goal's text points at a specification file, "GOAL: done" is refused until
   the project holds a checklist (one `- [ ]` line per requirement) that covers the specification's requirement count
   (the coverage rule, which defeats the 7-process-lines trick) and has every box ticked. Checklists are found by file change time
   since the goal started (`discoverDocs`, F4b), so a file written by a shell command counts (G-14).
2. **Independent audit** (`worker.ts runAudit`, F5). Once the checklist is fully ticked, a fresh session with no author context
   re-checks every tick against the source and the delivered artifact. The asymmetry is the point: the auditor can only reopen ticks,
   never grant done. A model grading itself is not evidence; a context-free second model that can only say no is cheap and
   resistant to Goodhart. Two audits per goal (`MAX_AUDITS`).
3. **Unproven claims block** (`Goal.unproven`, G-17). When audits are used up while the last audit's refutations stand, "done"
   is reported `blocked` with "Not verified: ...", not accepted. The owner sees a blocked goal and the exact unverified claims instead
   of a false completion.
4. **Engine folder guard** (`tools/engine-folder.ts`, E-373): see Not done below.
5. **Known folders** (`shared/known-folders.ts`, F2) and the ship-a-program skill (F3): "the Desktop" resolves through the shell's
   known folder (`...\OneDrive\Desktop`), not a guessed path (G-02).

## Consequences

- Measured on the same brief: false ticks fell from 8 of 26 (run 3) to 3 of 18 (run 4); the wrong-Desktop and process-lines
  failures are gone. The gate does not make a free model write a working game (run 4 still shipped a non-playable exe); it makes
  the report honest and the goal stop with named gaps.
- Cost: a gate-refused session is one more round (5 to 6M characters when the checklist cannot be found); the audit adds one session.
- Tests: `test/unit/goal-acceptance.test.ts` (including "a checklist written by a shell command is found" and "done with standing
  refutations is blocked"), `known-folders.test.ts`, `ship-skill.test.ts`. Each failed before its fix.

## Not done

- G-13 and G-20 (shell commands with no `cwd` run in IMPEX's own checkout: PyInstaller wrote `*.spec` and `build/` there in runs 3 and 5, and in run 5 a `git commit` committed an unrelated edit to the engine's branch) are handled narrowly by `src/tools/engine-folder.ts`: in a background goal, `shell` and `run_command` refuse build and git-writing commands (`pyinstaller`, `git add/commit/...`, `venv`, `npm install`) when no `cwd` is given and the process folder is the engine's own; an explicit `cwd`, even the engine's, is respected, so self-editing is unchanged. The change was made after run 5 started, so runs 5 and the unseen task ran without it.
- The audit uses the same free models as the author; it is cheaper and asymmetric, not infallible.
