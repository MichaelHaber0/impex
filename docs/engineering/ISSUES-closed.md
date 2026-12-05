# Issues: closed findings

Rows of `ISSUES.md` that are closed: `verified` (the verifier's command and output are recorded), `rejected` (with the evidence
that shows it is not a defect) or `accepted` (the owner accepts the risk). Moved here on 2026-12-04 (S-07) so the open backlog
stays short; a row keeps its ID and text. Open findings and the row format: [`ISSUES.md`](ISSUES.md).

## Closed from the open backlog (same columns as `ISSUES.md`)
| ID | Sev | Finding | Evidence | Reported by | Responsible | Status | Acceptance criteria |
|-|-|-|-|-|-|-|-|
| E-13 | P3 | `serverKeySealer().check` reads `process.platform`, not its `platform` argument, so the Windows branch cannot be tested on Linux (harmless in production) | Checked: `src/secrets/seal.ts:59` (the function takes `platform` at line 48) | Claude | Claude / OpenCode | rejected (Codex on PR #43 showed why): the `process.platform` read is intended. Mode bits are a property of the host file system (Windows reports group/other bits even after `chmod 600`), and `vault-sync.test.ts` builds a Linux sealer on Windows; reading the argument instead would fail that test on Windows. A comment at the check now says so | The Windows branch is tested on Linux through the argument |
| E-14 | Info | The server has no browser, so work that must run with the PC off cannot use websites; goals made on the PC run on the server only with `where: cloud` | Reported: `docs/STATUS-done-definition.md` item 4, ADR-0100 | Claude | owner | accepted for now: bigger server and Chrome are the owner's | Owner provides a server that can run Chrome |
| E-17 | P3 | Landlock ABI 5/6 features (device ioctls, signal and abstract-socket scopes) are not handled; UDP is covered only by `PrivateNetwork` | Reported: security audit "Open" 6 | Claude (security audit) | Claude / Codex | accepted: low risk | Revisit when the server kernel supports ABI 5 |

## Closed before the backlog had a Status column
| ID | Sev | Finding | Evidence and fix | Reported by | Verified by |
|-|-|-|-|-|-|
| E-C1 | P1 | Completion evidence counted an earlier success when a later identical call failed, so the task reported done | Codex regression sweep: `src/brain/evidence.ts:60`, sample-add success then failure. Unit test and reliability scenario failed before the fix. Fixed in PR #19 (Codex's PR #15 cherry-picked) | Codex | `npm run check` on main: 1522 tests, 0 fail; reliability 31/31 |
| E-C2 | P1 | A fix for the cloud-only failures skipped the kernel fence test and the root-rejection test when the home directory was read-only, so security guarantees went unchecked while the suite passed | Codex review of PR #19 (`test/unit/business-os/fence.test.ts`). Fixture now falls back to the working folder, never skips; fence tests as an ordinary user: 8 pass | Codex | Codex re-review of the fixed PR #19 |
| E-C3 | P2 | Six tests failed only in Codex's cloud: zombie PIDs counted as alive when PID 1 does not reap (`processes.test.ts`), `ui-check.ts` started Chromium without `--no-sandbox` as root, the fence fixture crashed on a read-only home | Reproduced by Claude: `unshare --pid --fork` (4 fail before, 6 pass after) and `/opt/pw-browsers/chromium` (fail before, pass after). PR #19 | Codex | Claude's `npm run check` on Node 24: 1522 tests, 0 fail |
| E-C4 | P3 | `npm test` on Node 22 (one OpenCode cloud container): 14 failed, 32 cancelled on clean main | Environment, not a code bug (the project needs Node 24). Test processes now stop at once on Node below 24 with one message (`test/node-version.ts`, `test/unit/node-version.test.ts`). Details: HANDOFF 2026-12-03 "Main test failures" | OpenCode | Claude |
| E-C5 | P3 | `public-platform-api.test.ts` "guessing from many places..." failed once (`200 !== 429`) in a run that crossed an hour edge: the test depended on the wall clock | The limit tests use a frozen clock (`now` option of `createPlatform`); the product gap behind it is E-35 | OpenCode | Claude |

No OpenCode report has been filed yet (first task Q1, `TASKS.md`). Earlier fixes without a row here are in `HANDOFF.md` and the documents named above.
