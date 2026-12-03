# Regression suite: audit findings, expected-red until fixed

These tests reproduce defects from `docs/audit/2026-12-02-independent-audit.md`. Each asserts the **correct**
behaviour. While the defect is open the test **fails on purpose**; that failure is the repro, not a broken test.
Each finding is also an issue (E-25..E-34, plus E-36 for the test-isolation defect) in
`docs/engineering/ISSUES.md`.

They live outside `test/unit` so they are not part of the shared `npm run check` gate, which every other agent's
pull request depends on. Run them yourself with:

```
node --import ./test/temp-sandbox.ts --test "test/regressions/**/*.test.ts"
node --import ./test/temp-sandbox.ts test/benchmarks/benchmarks.ts   # --json for machine-readable output
```

Never make a red test green by loosening an assertion, skipping it, or moving it back. A test goes green only when
the product behaviour changes. If a fix intentionally changes the expected behaviour, update the test and say why
in the PR.

## Ownership map

| Finding | Test | Today | Likely owner |
|---|---|---|---|
| P0-1 `noReplay` action replayed after 503 | `reliability.test.ts` "P0-1" | **red** | Claude Code (error classification) |
| P1-1 bare "Done." with no tool call | `reliability.test.ts` "P1-1" | **red** | Claude Code (evidence gate) |
| P1-2 unrelated success backs a claim | `reliability.test.ts` "P1-2" (2 tests) | **red** | Claude Code (evidence gate) |
| P1-3 plan step done without its own evidence | `plan-evidence.test.ts` | **red** | Claude Code (plan) |
| P1-4 calendar delete labelled reversible and granted | `security.test.ts` "P1-4" | **red** | Claude Code (tool risk) |
| P1-5 two outreach engines run together | `business.test.ts` | **red** | Claude Code (composition) |
| P2-2 taint lost when a continued task is compacted | `security.test.ts` "P2-2" | **red** | Claude Code (agent/compaction) |
| P2-3 fixed payload over the smallest free ceiling | `performance.test.ts` "P2-3" | **red** | Claude Code (tool groups/schema) |
| P2-4 temporary schedule failure loses the occurrence | `scheduler.test.ts` | **red** | Claude Code (scheduler) |
| Guard: compaction keeps untrusted flags | `security.test.ts` guard | green | — |
| Guard: one due job runs once in one process | `scheduler.test.ts` guard | green | — |
| Guard: a step with no success since it opened is rejected | `plan-evidence.test.ts` second test | green | — |
| Guard: chit-chat sends no tool schemas | `performance.test.ts` guard | green | — |

Counts on 2026-12-03: 14 tests, 4 pass, 10 fail. The ten failures are the findings above.

Note: `npm run check` is already red on Windows for unrelated reasons — the pre-existing
`test/unit/vault-sync.test.ts:239` sealer test (E-34), and `test/unit/first-run.test.ts:73` when a provider key is
exported in the shell (E-36). Neither is caused by this suite, which `check` does not run.

## Why each test is shaped this way

- **P0-1** uses a real `consequential`/`noReplay` tool that throws `HTTP 503` and is called twice with identical
  input. The assertion is the tool's own run count, not the answer text.
- **P1-1/P1-2** run the real orchestrator with a scripted provider. The assertion is `status` (it must not be
  `done`) and, for P1-2, the recorded step list, so a future "fix" cannot pass by inventing steps.
- **P1-3** calls `applyPlanUpdate` directly with one success backing two `done` steps.
- **P1-4** builds the calendar tools themselves, so it does not depend on whether a Google token is configured.
- **P1-5** starts the real `startAutomations` with both environment switches on and counts whether the Business OS
  started. If the owner resolves it the other way (legacy engine stops, Business OS runs), invert the assertion
  and add a check that the legacy engine did not start — the invariant is "exactly one engine".
- **P2-2** seeds a four-exchange session whose second exchange read an untrusted page, sets a 10,000-character
  compaction threshold, and continues. The test first asserts that compaction really happened (otherwise it would
  prove nothing), then that the tool named by the page did not run.
- **P2-3** measures the first provider request of a plain question through the real router and compares it with the
  smallest `requestChars` in `src/models/free-providers.ts`, leaving 2,000 characters for the conversation.
- **P2-4** fails a one-off job with 503 and asserts the schedule still holds it. The concurrent guard runs two
  passes over one schedule and asserts a single delivery. Cross-process double-run is **not** covered: the runner
  advances the file before its first await, so two in-process stores serialize, and there is no seam to pause
  between `due()` and `complete()`. That needs a real two-process test once a job lease is added.

## Benchmarks

`node --import ./test/temp-sandbox.ts test/benchmarks/benchmarks.ts` measures, offline:

- fixed payload (system + tool schemas) for chit-chat, question, file read and schedule turns;
- total tool-schema consumption and the ten largest schemas;
- turn latency with an immediate scripted provider and with a 25 ms provider, so IMPEX's own overhead is separable;
- heap/RSS growth over 200 one-turn sessions;
- provider requests and characters per chat turn and per one-tool turn.

Numbers are machine-dependent; compare runs on the same machine. Record the before/after pair in the fix PR.

## When the fixes land

1. Run the command above; each fixed finding flips to green with no test edit.
2. Add the reproduced cases to `evals/reliability.ts` (they are absent today), so `npm run check` covers them.
3. Only when this suite is fully green should `test/regressions/**` be added to `npm test` (or a separate CI job),
   otherwise the shared gate goes red for everyone.
4. A Windows job is still needed for E-34 (`test/unit/vault-sync.test.ts`); it cannot fail on Ubuntu. E-36 needs a
   test-only fix (clear provider keys) by Claude Code.
