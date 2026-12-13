# ADR-0260: The owner's 15 acceptance tests are a checked view of the benchmark

2026-12-13. Status proposed. Master directive section 26 (mandatory end-to-end acceptance tests), sections 25 and 29.

## Decision
One manifest, `docs/acceptance/tests.json`, ties each of the 15 tests to what really runs: benchmark case ids
(`evals/benchmark/cases/`, run by `npm run acceptance` and scored by `npm run benchmark`: no second benchmark), offline suites,
unit tests and live case ids (read from `docs/benchmark/live-results.json`, never run by the command). Each test has a status
(`passing-mocked`, `partial-mocked`, `pending`), a `live` state (`not-run`, `partial`, `failed`, `verified`), an owner area and
`gaps`, the list of what no check covers; `gaps` is never empty. `npm run acceptance -- --write` stores `docs/acceptance/RESULTS.md`.
`test/unit/acceptance.test.ts` (part of `npm test`) fails when the manifest names a case, script or file that does not exist, when
a status is flattering (pending with cases, passing without a case, `verified` without a recorded live pass) and when any
acceptance case fails.

Cases written now run today against what exists, where "mission" is a background goal or a chat task: 2 (a finished goal is
announced once), 3 (a real SIGKILL of a worker process, then a new process on the same data folder), 7, 8, 11, 13, 14, plus a
twelve-account job-queue stress and an idle CPU and memory measurement. Tests 1, 5, 6, 9 are `pending` (their features are being
built elsewhere) and 15 needs a live model; none of them is counted as passing. No test is `verified` live.

## Limits
The model is scripted: the cases prove what the runtime guarantees whatever a model does, not that a real model understands.
Mocked never becomes live by being listed. A test changes status only in the PR that makes the feature real, with its case.
