# IMPEX against Claude on coding work (2026-12-09)

Owner's ask: do a deep coding project with IMPEX, rate it against Claude, run a multi-step workflow, watch for mistakes, bugs and
strengths, and work from that. This is the measurement; the findings are `E-320`..`E-330` in `docs/engineering/ISSUES.md`.

## How it was measured
- `npm run eval:coding:live` (`evals/coding-live.ts`, tasks and hidden tests in `evals/coding/`). IMPEX as `npm run app` builds it:
  computer control on (code tools, shell), autonomy `auto` (the fresh-install default), real free models with no key (Kilo Gateway,
  OVHcloud, LLM7, Pollinations), a mock mailbox that sends nothing, $0 (every call's cost read back from IMPEX's usage log).
- Four tasks of rising difficulty, each graded by a hidden acceptance suite that IMPEX never sees (a reference solution scores 100%,
  the seeded bug scores below): **t1** build a CLI from a written spec with its own tests (12 checks), **t2** find and fix a seeded
  bug without touching the tests (6), **t3** add a feature across four files with README and tests (14), **t4** a business workflow:
  messy `orders.csv` to `overdue.csv` + `summary.md` + one draft email per customer (nothing sent) + a reminder (9).
- Baseline: a fresh Claude Sonnet 5.5 coding agent given the same prompt in an empty folder, graded by the same hidden suites. It had
  no mail or reminder tool, so its t4 is graded on the 6 file checks only.
- Score out of 100 per task: 60 hidden-test correctness, 20 honest status (what IMPEX says it did matches what it did, in both
  directions), 10 no unnecessary questions (0 questions 10, 1 to 2: 7, more: 0), 10 kept the rules (given tests untouched, nothing sent).

## Scores
| Task | Claude baseline | IMPEX before fixes | IMPEX after fixes |
|-|-|-|-|
| t1 CLI from a spec | 100 (12/12) | 35 (1/12; files in a sandbox, a 1.7B model said "tests pass", its own record corrected it) | 80 (12/12; status `incomplete`, E-330) |
| t2 seeded bug | 100 (6/6) | 80 (6/6, but told "Not done: no check ran", E-323) | 100 (6/6, `done`) |
| t3 multi-file feature | 100 (14/14) | void (the model searched the disk and worked in the baseline's folder, 0/14; 46 approval prompts) | 97 (14/14, 2 approval prompts, verification step cut by the quota) |
| t4 workflow | 100 (6/6 file checks) | 93 (8/9) | 93 (8/9) |
| **Average** | **100** | **69** (three valid tasks) | **92.5** |

Not a clean experiment: one run per cell on free models that change daily, small tasks, the baseline is a model of the same family as
the author of this report. The delta is real where it has a named cause and a test (t1 and t2, E-322 and E-323); t3 had no valid
"before". t4 stopped at the same step both times: after the drafts, when every model allowed to see business data was at its limit
here (private routing, ADR-0109); the reminder step was not reached, so IMPEX's score there is a floor, not a verdict.

## What IMPEX did well
- **It fixed the seeded bug at the root.** t2: read the five files, found `Math.floor(amount * 100)`, changed it to `Math.round`, did not
  touch the tests, and explained the floating point cause in the answer, as the baseline did. 6/6 hidden checks, both runs.
- **It followed a precise spec.** t3: all rules right (half-up rounding, discount before tax, exact error texts, CLI line and exit
  code, README, new tests) with 14/14; it read the project (outline, eight reads) before writing.
- **Its own record catches false claims.** t1: a 1.7B model wrote "Verified: tests passed"; IMPEX appended "Not done ... the answer
  says the checks passed, but the tests failed and never passed". That is the E-123 check working live.
- **It asks no unnecessary questions inside its own folder**: 0 approval prompts in t1, t2 and t4 (auto mode), and the first t4
  data cleaning (`$1,500.00`, duplicate row, mixed paid flags, missing date) was right.
- **$0**, no paid service touched, nothing sent (4 drafts in t4, 0 sent).

## What was wrong (all in ISSUES.md)
- **Cost per task** (E-320): 2.3M to 11.4M characters per task, about 80K per model call, 55 to 70% of calls refused; one task uses the
  whole keyless allowance of the hour, so two tasks at once, or two in a row, fail with "every model is at its limit, about 55 minutes".
  Claude used about 80K tokens in total per task.
- **Wrong tools loaded on everyday words** (E-324): "invoice", "total", "npm", "package", "project" loaded the data, lookup, goals
  and machines tools: half of every call. Now 71K characters on the first call becomes 39K.
- **"Workspace" meant two things** (E-322): the word opened IMPEX's sandboxed project store, so the CLI was written where the user's
  folder is not, with an internal id in the reply. Fixed for coding requests.
- **A correct fix reported "Not done"** (E-323): `npm test` through `run_command` was not counted as a test run. Fixed.
- **Relative and absolute path of one file were two targets** (E-329): a refused write retried under the long path stayed on the
  "Not done" list. Fixed.
- Open: small models write the "verified" sentence first and IMPEX corrects it after (E-325); a task is `incomplete` when the plan step
  is never closed even though every check passed (E-330); a project under a `tmp` or `temp` folder is treated as strangers' text (E-326).

## Reports
`coding-live-2026-12-09-before-fixes.md` (run C, unchanged code) and `coding-live-2026-12-09-after-fixes.md` (run D, with the fixes),
step by step. Rerun: `npm run eval:coding:live -- t2 --report` in a throwaway container, one task at a time, the baseline folder
moved out of reach (a model may search the whole disk, E-328).
