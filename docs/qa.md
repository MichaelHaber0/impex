# Quality assurance: how to run every check

What each command proves, and what it cannot. The latest results and scores: `IMPEX_QA_REPORT.md`. Decision: ADR-0291.

| Command | What it does | Mocked or live | Time |
|-|-|-|-|
| `npm run check` | typecheck, all unit tests, seven offline evals | mocked | about 7 min |
| `npm run qa:fuzz` | seeded property tests; `QA_FUZZ_SEED=7 QA_FUZZ_N=1500 npm run qa:fuzz` widens a run | mocked | 1 s |
| `npm run qa:probe` | real server on a private port: auth, traversal, body limits, headers, lockout, load to 500 concurrent | real server, no model | 15 s |
| `npm run acceptance` | the owner's 15 acceptance tests (view of the benchmark) | mocked, none live-verified | 1 min |
| `npm run benchmark` | 12 weighted categories, `docs/benchmark/` | mocked plus recorded live | 5 min |
| `npm run live:verify` | PC runbook (ADR-0288) | live, needs the PC | PC only |

Rules: a fuzz failure prints its seed; fix the code, never the generator. A new defect gets a row in `docs/engineering/ISSUES.md`
and a test that failed before the fix. Node 24 (`/opt/node24/bin` in the cloud container). Unit tests never touch the network.

A Claude Code session can run all of this with the skill in `.claude/skills/impex-verify/SKILL.md`.
