# ADR-0200: Durable missions, recovery proof, emergency stop and the ops view

Date: 2026-12-13. Status: built on `claude/project-thread-n26cbw` (draft PR), mocked tests with real process kills, not deployed.
Ask (owner's master directive, sections 9, 24, 27, 30): missions that survive restarts and never repeat an external action,
bounded retries and circuit breakers, dead-letter handling, failure-injection tests, observability with correlation ids,
an emergency stop, and performance measured before and after. Rule: reuse what exists, no second mission system.

## What already existed (read, then tested rather than assumed)

A "mission" is a background goal (`src/goals/`, ADR-0020, 0104, 0182, 0183): durable state in `goals.json` (atomic write,
`.bak`, `running` mark, `recoverRunning`, carry-on prompt, crash-loop stop after 3, watchdog, wall-clock allowance, passing
outage clock, acceptance gate). Scheduled work is `src/scheduler/`. Side effects are guarded by `noReplay` plus the replay
guard in `agent.ts`, `tasks-open.jsonl` (inflight lines), the sent-mail ledger and the Photon outbox (idempotency keys).
Service circuit breaker: `createBreaker` in `src/tools/outcome.ts`. Models rest after failures in the router.

## Failure injection: what was tested with a real SIGKILL (`test/unit/failure-injection.test.ts`, child process in `test/fixtures/inject-child.ts`)

| Scenario | Result before | Fix |
|-|-|-|
| Sent-mail ledger killed mid-writes | no defect: every acknowledged send survives | none |
| Goal store killed mid-saves | no defect: file whole, every acknowledged update present | none |
| Goal session killed right after its payment went out, new process on the same data folder | no defect: carried on, the payment is not made again, the goal asks Michael to check (E-467) | none (the old test hand-built the dead process's state; this one kills a real one) |
| Many passes over one schedule at once | no defect: each reminder delivered once (E-463) | none |
| Model that only answers with malformed tool calls | no defect: stopped by the progress guard after 32 calls, goal stays active (E-468) | none |
| Independent review (fresh Opus reviewer) | found a P1 in this change: a damaged `halt.json` was restored from `.bak`, usually OFF, so other processes lifted the stop; fixed by rewriting the switch as ON when damage is found, with a test that keeps `.bak` | |
| Sent-mail ledger found damaged | **defect (E-460)**: a cut-off or emptied `email-sent.json` read as "nothing was ever sent", so the next task, retry or restart sent the same email again, and the next save erased the history | the ledger now uses the shared JSON store (flushed, `.bak`, damaged file copied aside and restored, in-memory fallback), reports it as `sent_ledger_damaged` |
| One-off plain reminder, process killed between taking it and delivering it | **defect (E-462)**: the reminder was removed first, so it was lost for good | a one-off plain reminder is moved two minutes on, and removed only after delivery: delivered at least once, dropped after 3 cut-off tries; repeating reminders are unchanged |

## Decisions

1. **Emergency stop** (E-464, `src/shared/halt.ts`, `data/halt.json`): one switch on disk that survives restarts. While on, the tool
   boundary (`placed` guard in `app.ts`, so every tool call whoever asks) refuses every tool that is not read-only; the goal worker
   and the scheduler start no model run (a plain reminder is only a message and still goes out); a goal session already running is
   cut off within seconds and carried on after the resume (not counted as a failure); `POST /v1/halt {on, reason}` also aborts
   every running chat task and stops background processes. Reading and answering still work. A damaged switch file fails closed
   (halted until Michael resumes). Only Michael's routes change it (HTTP with his token, `/halt` and `/unhalt` in the CLI); no tool
   reaches it, so no model can lift it. `/halt [why]`, `/unhalt` and `/ops` also work in Michael's own chats (the shared chat hub: iMessage, Telegram, WhatsApp; `src/photon/parity.ts`). The switch is per data folder: halting the server does not stop the PC's own goals. A file deleted while halted reads as off (nothing inside IMPEX can delete it).
2. **Ops view** (E-465, `src/ops/snapshot.ts`, `GET /v1/ops`, `/ops`): missions with state, sessions, hours, cost; the scheduled queue
   with due and overdue counts; dead letters (failed or blocked goals, failed or interrupted tasks); cost today against the budget;
   the stop; process uptime and memory. Built from state IMPEX already keeps; titles, needs and the stop reason are clipped and put through the log redaction, no reply text.
3. **Correlation** (E-466, `withLogContext` in `src/shared/logger.ts`): every log line written inside a goal session carries
   `goal` and `round`, inside a scheduled run `job`, so one grep of `data/log.jsonl` shows everything for it. `goal.sessionId`
   joins the goal to its task records in `tasks.jsonl`.

## Measured (this container, Node 24.24, Linux x64, 4 cores; `node scripts/perf-baseline.ts`, mocked model, three runs each)

| What | main | this branch |
|-|-|-|
| whole app built with a fake model | 107-112 ms | 90-115 ms (noise) |
| goal store update, 30 goals on file | 0.59-0.66 ms | 0.53-0.72 ms |
| sent-mail ledger begin+sent at up to 2,000 entries | 3.3-3.5 ms | 4.4-4.6 ms (flushed write and `.bak` copy) |
| ledger lookup at 2,000 entries | 1.0-1.2 ms | 1.2 ms |
| schedule `due()` with 100 jobs | 0.03 ms | 0.02-0.03 ms |
| logger line | 0.02 ms | 0.02 ms |

Nothing here is a bottleneck: real volumes are a handful of sends a day, and a model call is seconds. The ledger's +1 ms per write is
the price of surviving a damaged file. No optimisation was made, because nothing measured needed one.

## Not done, on purpose or for lack of evidence

- A mission ledger that replaces goals: goals already hold id, objective, status, rounds, cost, notes, needs, cut-off reason and
  audit state. Requirements, artifacts and decisions of a mission live in its conversation, plan and acceptance checklists.
- A generic cross-task action ledger: the replay guard, the inflight journal and the email and iMessage ledgers cover the paths
  tested; no unguarded path was found that a crash can repeat. Not proved for every one of the 43 consequential tools.
- Circuit-breaker state in the ops view (E-469) and iMessage outbox counts (E-470): other threads' stores, need small interfaces (both
  built since: ADR-0222 and 2026-12-23).
- Live runs: nothing here touched a real model, mailbox, phone or server. A real 24-hour goal and a real kill of the deployed
  process on the PC are unverified.
