# Background goal and scheduler recovery review

Reviewed revision `ae3f8537c7d65be028129c18d459ed7a23b676ea` on `main`. This review covers the Codex recovery task
for background goals and scheduled jobs. The reproductions use the real worker, scheduler, stores, and orchestrator
with synthetic state and fake providers. They make no external calls. Telegram standby and vault sync are outside this
review. E-25 concerns a tool's own failure classification. E-33 concerns a temporary model failure in one-off scheduled
work. The cases here exercise different paths.

Run the four regressions from the reproduction branch:

```sh
node --import ./test/temp-sandbox.ts --test test/unit/background-recovery-review.test.ts
```

The tests assert the intended behavior and are expected to fail on the reviewed revision. Use `--test-name-pattern`
before the test file to select one case.

## E-112 (P1) — A provider rate-limit wait can repeat a completed goal action

- **Location** — `src/goals/worker.ts:186`, with continuation selected at line 144 and enabled at line 159.
- **Evidence and reproduction** — Select `rate-limited goal`. Let the fake model perform a `noReplay` fixture action,
  then have its next call return HTTP 429 with a two-minute retry hint. Advance the injected clock to the saved
  `nextRunAt`. The test confirms that the first round was deferred with the retry hint and the first action saved one
  sample. The fake model issues the identical call on the next round. Expected one sample total. Observed two.
- **Root cause** — The `ALL_PROVIDERS_FAILED` branch with `retryAfterMs` schedules the next attempt and clears
  `running` without writing `cutOff`. It returns before the ordinary failure path considers the completed transcript.
  The next attempt starts a new task and the replay guard does not load the earlier action as part of that task.
- **Impact** — A partially completed unattended goal can repeat a non-idempotent action when its providers become
  available again. The fixture proves duplicate local writes. External integrations were not exercised.
- **Recommended solution** — Persist an interruption marker for the same round when there is completed work, including
  on the known-wait path. Retain the provider-directed delay and continuation semantics in ADR-0104.
- **Regression test and acceptance** — The reported test passes with one action invocation across both calls.
  Add coverage for a known wait before any work and for a second wait during a resumed round. A wait before work can
  start fresh. A resumed round must keep the original action receipts and respect the retry time.
- **Verification** — Reproduced on the reviewed revision. Application fix pending.

## E-113 (P2) — A stale scheduler snapshot bypasses cancellation and can run the same occurrence twice

- **Location** — `src/scheduler/runner.ts:88-90` and `src/scheduler/runner.ts:101-103`. The store silently returns
  from `complete` when the entry is absent (`src/scheduler/store.ts:160-163`).
- **Evidence and reproduction** — Select `cancelling a queued reminder|overlapping scheduler pass`.
  Queue two due one-off reminders. Cancel the second during the first delivery. Cancellation returns true, yet
  delivery sees both IDs. In the second test, pause the first delivery, let another pass complete the second
  reminder, then release the original pass. Expected one delivery per ID. Observed first, second, second.
- **Root cause** — `schedule.due()` provides a list before any async work. Later items are used after an arbitrary
  wait. The claim set only prevents overlapping ownership while a pass holds a claim. It does not prove that the
  captured occurrence still exists or is still due. The runner continues when the store mutation does nothing.
- **Impact** — Cancelling a queued job can report success while the job still runs. The race is proved with local
  reminders, and the same selection path precedes model-driven work. Duplicate delivery is verified for overlapping
  calls to the same scheduler instance. The frequency of overlapping calls in production was not measured.
- **Recommended solution** — Bind the claim to the current persisted occurrence, such as an ID and due timestamp.
  Skip execution when the occurrence was removed or advanced. Ensure the store distinguishes a successful mutation
  from a stale claim.
- **Regression tests and acceptance** — Both tests pass. Cancelling a later job while another is running yields no
  delivery for the cancelled job. Two passes deliver the second one-off once. A recurring job advances only once per
  valid occurrence.
- **Verification** — Both cases reproduced on the reviewed revision. Application fix pending.

## E-114 (P2) — Graceful shutdown deletes interrupted one-off scheduled work

- **Location** — `src/scheduler/runner.ts:190-195`.
- **Evidence and reproduction** — Select `shutdown during`. Start a one-off inventory summary through the real
  scheduler and orchestrator. Wait until the fake model call has started and abort the scheduler signal. Expected the
  job to remain queued and no terminal failure notification. Observed an empty schedule and a terminal failure report.
- **Root cause** — The scheduler defers the one-off before running it. Its catch path excludes an aborted signal from
  the retry branch, then unconditionally completes the one-off. That removes the durable entry even when IMPEX was
  shutting down and the owner did not cancel the job.
- **Impact** — A routine stop or restart can permanently drop pending one-off work that a hard process crash would
  leave queued. The fixture uses a model call interrupted before it could return. A real restart was not exercised.
- **Recommended solution** — Handle scheduler shutdown separately from user cancellation and terminal failure. Preserve
  the deferred occurrence and saved session so restart can resume it using existing replay protection.
- **Regression tests and acceptance** — Keep the shutdown test and add a restart case that reloads the store, completes
  the queued work once, and retains completed no-replay actions. Explicit cancellation and genuine permanent failure
  still remove the job.
- **Verification** — Reproduced on the reviewed revision. Application fix pending.
