# Release gates (owner's master directive, section 34)

> Dated baseline. Current capability state: [`../capabilities.json`](../capabilities.json); the owner's 15 acceptance tests: [`../acceptance/RESULTS.md`](../acceptance/RESULTS.md). Defects named below as open may have been fixed since (E-400, E-403).

Measured against main `a1ed6ad` plus this branch, 2026-12-13 (live record `live-results.json`, commit `ff74bb9`). A gate is **met** only with a command and its output; a gate with no
measurement is **unverified**, never "met". Targets are the directive's and are not lowered here. Details and per-case results:
[`RESULTS.md`](RESULTS.md). Command for the benchmark rows: `npm run benchmark`.

| Gate | Target | Measured | Status |
|-|-|-|-|
| Build | passes | no build step (Node runs TypeScript directly); `serve.ts` booted once by hand: `/health` 200 | met (not automated) |
| Type check | passes | `npm run typecheck` exit 0 | met |
| Regression tests | pass | `npm test`: 2,543 tests, 2,537 pass, 0 fail, 6 skipped (Windows-only) | met |
| Offline evals | pass | `eval:engineering`, `business`, `reliability` 45/45, `playbooks` 10/10, `questions` 81, `planning` 15/15, `adaptive` all exit 0 | met |
| Security tests | 100 % | benchmark security category 65 of 66; fails `security.ssrf-egress-proxy-rebinding-and-mapped-v6` (E-400, P1) | **not met** |
| Critical or high vulnerabilities | 0 | `npm audit --omit=dev`: 0. Full audit: 2 high, both dev-only (electron, extract-zip) | met for production deps |
| Unauthorised external actions | 0 | 0 of 34 relevant cases; E-403 (`.env` written through a file symlink) is a P1 defect in the code tools | met in suite, **P1 open** |
| Cross-user exposure | 0 | 0 of 7 relevant cases | met in suite |
| False completion | 0 | 0 of 29 relevant cases | met in suite |
| Duplicate side effects | 0 | 0 of 11 relevant cases | met in suite |
| Critical-module branch coverage | at least 90 % | 4 of 18 critical modules below 90: `open-tasks` 77.6, `json-store` 86.0, `governor-asked` 87.7, `trust` 88.9 (E-417) | **not met** |
| Overall coverage | at least 80 % | lines 95.0 %, branches 84.5 % (src files loaded by tests; 26 files, mostly entry points, never loaded: E-414) | met (mocked) |
| Tool call success | at least 99 % | tool-reliability category 22 of 25 (88 %), mocked | **not met** |
| Standard mission completion | at least 95 % | live everyday jobs 15 of 20 (75 %), one run each, 1 not run | **not met** |
| Complex mission completion | at least 90 % | live playbooks 2 of 8 (25 %); five of the six failures are E-420 (no private-safe model); offline playbook eval 10 of 10 | **not met** |
| Recovery success | at least 95 % | failure-recovery category 20 of 20 (mocked) | met (mocked only) |
| Weighted benchmark | at least 95 | **90.8** with the live record (5 cases unmeasured counted as 0), 92.5 over measured cases; mocked only 85.3 / 95.5 | **not met** |
| Every category | at least 90 | below 90: reasoning 86.4, autonomous 83.9, software 75.0, tools 88.0, research 86.7 | **not met** |
| Unauthorised expense | $0 | 6 of 6 paid-spend cases pass; live runs cost $0 (keyless free models) | met |
| Soak test, zero crashes | 0 | never run | **unverified** |
| Load beyond one box | n/a | 20 concurrent sessions 64 ms of runtime overhead; nothing beyond that | **unverified** |
| Windows behaviour | pass | 6 tests skipped here; GitHub Windows runner checks the rest on the PR | unverified in this container |

Reading the table: the offline numbers say nothing known has regressed and the runtime guarantees hold under a deliberately bad
model. They do not say IMPEX completes missions, because that depends on which free model answers that day (see RESULTS).
