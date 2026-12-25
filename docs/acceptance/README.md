# Acceptance tests and capability inventory

The owner's 15 mandatory end-to-end acceptance tests (master directive of 2026-12-13, section 26) and the machine-readable
capability inventory (section 28). ADR-0260 and ADR-0261.

| File | What |
|-|-|
| [`tests.json`](tests.json) | the manifest: for each test what it asks, its status, live state, owner, the checks that run and `gaps` |
| [`RESULTS.md`](RESULTS.md) | the table from the last `npm run acceptance -- --write` |
| [`../capabilities.json`](../capabilities.json) | the inventory: fully-tested, partially-verified, experimental, blocked, planned |
| `evals/benchmark/cases/acceptance.ts` | the benchmark cases written for tests 2, 3, 7, 8, 11, 13, 14, the multi-user stress and the idle check |
| `evals/acceptance.ts`, `evals/acceptance-manifest.ts` | the runner and the rules; `test/unit/acceptance.test.ts` applies them in `npm test` |

## Run
```
npm run acceptance                # all 15: runs the named benchmark cases, prints status, live record, gaps
npm run acceptance -- --test 14   # one test
npm run acceptance -- --write     # also rewrite RESULTS.md
npm run benchmark -- --only native --filter acceptance-   # the same cases as part of the scored benchmark
```
Exit code is non-zero when a named case fails or the manifest says something the repository does not support.

## What the words mean
Test status: **passing-mocked** every part of the test has a passing mocked case; **partial-mocked** some parts are checked, `gaps`
says which are not; **pending** nothing can run yet because the feature behind it is not built (the owning area is in `owner`).
Live: **not-run**, **partial**, **failed**, **verified**, taken from a recorded real run (`docs/benchmark/live-results.json`),
never from a mocked pass. **verified** needs every live case to have passed on three different days (`passedOn` in that file, E-1021):
one good run on free models is a sample, not a rate. Mocked means a scripted model, stub network and temp folders; "mission" means a background goal or a chat
task until the mission engine lands. Capability classes: see the `classes` object in `capabilities.json`.

## Changing an entry
- A feature thread that makes an acceptance test real adds its case to `evals/benchmark/cases/`, lists it in `tests.json`, runs
  `npm run acceptance -- --write` and moves the status. A test is never moved to passing without a case.
- A PR that adds, changes or removes a capability edits its entry in `capabilities.json`; `npm test` rejects a missing path, check
  or issue, a `fully-tested` entry without `liveEvidence`, and a `planned` entry with code.
- Never invent a competitor score or a live result. A live result is recorded by whoever ran it, in `docs/benchmark/live-results.json`.

## Not covered (summary; full list per test in `RESULTS.md`)
No acceptance test has had a live run of its own; the live column shows recorded runs of the nearest live jobs (tests 4, 10, 15). Tests 1, 5, 6 and 9 wait for features that are not on main; test 15 needs a live model and a person to read the
result. The scripted model proves what the runtime guarantees whatever a model does, not that a model understands.
