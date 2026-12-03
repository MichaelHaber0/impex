# Regression suite: audit findings

These tests reproduce defects from `docs/audit/2026-12-02-independent-audit.md`. Each asserts the **correct**
behaviour. A failing test is a repro, not a broken test.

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

Status on `main` `eb103e4` (Claude's fixes for E-26..E-34, PR #37), 2026-12-03:

| Finding | Test | Today | Owner |
|---|---|---|---|
| P0-1 `noReplay` action replayed after 503 (E-25) | `reliability.test.ts` "P0-1" | **red — still open** | Claude (error classification) |
| P1-1 bare "Done." with no tool call (E-26) | `reliability.test.ts` "P1-1" | green | Claude (evidence gate) |
| P1-2 unrelated success backs a claim (E-27) | `reliability.test.ts` "P1-2" (2 tests) | green | Claude (evidence gate) |
| P1-3 plan step done without its own evidence (E-28) | `plan-evidence.test.ts` | green | Claude (plan) |
| P1-4 calendar delete labelled reversible and granted (E-29) | `security.test.ts` "P1-4" | green | Claude (tool risk) |
| P1-5 two outreach engines run together (E-30) | `business.test.ts` | green | Claude (composition) |
| P2-2 taint lost when a continued task is compacted (E-31) | `security.test.ts` "P2-2" | green | Claude (agent/compaction) |
| P2-3 fixed payload over the smallest free ceiling (E-32) | `performance.test.ts` "P2-3" | green | Claude (tool groups/schema) |
| P2-4 temporary schedule failure loses the occurrence (E-33) | `scheduler.test.ts` | green | Claude (scheduler) |
| Guard: compaction keeps untrusted flags | `security.test.ts` guard | green | — |
| Guard: one due job runs once in one process | `scheduler.test.ts` guard | green | — |
| Guard: a step with no success since it opened is rejected | `plan-evidence.test.ts` second test | green | — |
| Guard: chit-chat sends no tool schemas | `performance.test.ts` guard | green | — |

Counts on 2026-12-03 after the fixes: 14 tests, **13 pass, 1 fail**. The single failure is P0-1 (E-25), which is
still confirmed and unfixed. Before the fixes the same suite was 4 pass / 10 fail.

Note: `npm run check` can still be red on Windows for a reason outside this suite — `test/unit/first-run.test.ts:73`
when a provider key is exported in the shell (E-36). The old sealer failure (E-34) is fixed: on `eb103e4` the full
Windows suite is 1,648 tests, 1,643 pass, 0 fail, 5 skipped. `check` does not run this suite.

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
  On `eb103e4` the plain question is 20,861 characters (86.9% of the 24,000 ceiling); it was 24,533 (102.2%).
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

## When the last fix lands

1. Run the command above; P0-1 must flip to green with no test edit.
2. Add the reproduced cases to `evals/reliability.ts` (they are absent today), so `npm run check` covers them.
3. Only when this suite is fully green should `test/regressions/**` be added to `npm test` (or a separate CI job),
   otherwise the shared gate goes red for everyone.
4. A Windows job is still needed for E-34 (`test/unit/vault-sync.test.ts`); it cannot fail on Ubuntu. E-36 needs a
   test-only fix (clear provider keys) by Claude Code.
