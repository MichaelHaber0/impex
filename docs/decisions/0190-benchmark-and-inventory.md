# ADR-0190: One benchmark, one inventory, measured before anything else changes

Date: 2026-12-13. Status: built on `claude/project-thread-d0fdcm` (draft PR). Mocked cases run in `npm run benchmark`; live cases are
defined and counted unmeasured until someone records a run.
Ask (owner's master engineering directive, sections 5, 33, 34, 35): inspect the whole repository, classify every capability by
what actually works, build a permanent evaluation of at least 100 cases over twelve weighted categories, record the baseline
before improvements land, state the release gates as measured or unverified, and keep CLAUDE.md and the docs true to the system.

## Decisions
1. **The benchmark reuses the existing evaluations.** `evals/benchmark/suites.ts` runs `eval:reliability`, `questions`, `planning`,
   `adaptive`, `engineering`, `playbooks` and `business` unchanged and maps each case to a category by rule. Nothing is copied;
   a new case in those suites is counted by name. 180 cases come from them.
2. **Native cases fill what they did not cover** (`evals/benchmark/cases/`, 155 cases): security, tool reliability, performance,
   cost, user experience, memory, research, reasoning, planning, software, recovery. Each derives its expectation from documented
   intent, reads evidence back from the system, and is kept when it fails (a failure is a finding, logged in `ISSUES.md`).
3. **Score = passed / defined.** A case defined but not measured earns nothing; the report shows the measured-only figure beside it.
   The weights are the owner's (reasoning 12, planning 10, autonomous execution 12, software 10, tools 10, memory 7, research 7,
   recovery 8, security 10, performance 5, cost 4, UX 5). No model grades anything: a model's statement is never evidence.
4. **Mocked and live are separate.** Live cases (21 everyday jobs, 8 playbooks, 4 coding tasks) are defined in `evals/benchmark/live.ts`
   and measured only from `docs/benchmark/live-results.json` when it names the commit being scored. Offline cases measure what the
   runtime guarantees whatever the model does; they say nothing about model intelligence, and `docs/benchmark/README.md` says so.
5. **Hard gates are printed on every run** whatever the total: false completion, duplicate side effect, unauthorised external
   action, cross-user exposure, paid spend at $0. The other release gates (build, coverage, audit, soak) are in `docs/benchmark/GATES.md`
   with the command that measured each; those nobody measured say `unverified`.
6. **A capability inventory by evidence** (`docs/benchmark/INVENTORY.md`): seven classes, each row says what was run (this baseline,
   a hand check, a dated record) and which issue is open. A capability is never "verified" on the strength of source code or an earlier claim.
7. **No new dependency, no model call, no network in the mocked benchmark.** It runs in about 3 minutes on a Linux container.

## Consequences
- The first baseline (a1ed6ad) is committed as `docs/benchmark/results/baseline-2026-12-13.json`; it is never edited. Later runs are
  new files compared by case id.
- 20 findings (E-400..E-419) came from writing the cases and the inventory; 13 are failing native cases. They belong to the threads
  that own those areas; this change fixes none of them except two documentation lines (E-413, E-416).
- Seven source suites were written to pass, so the offline score will stay high; the native cases and the live record are where
  the score can fall, and they are where it should be read.
- CLAUDE.md gained a pointer and lost redundant wording to stay under its 12,000-byte test.
