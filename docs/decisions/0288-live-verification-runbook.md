# ADR-0288: One live-verification run for the owner's PC

2026-12-18. Status proposed. Issues E-1020..E-1025.

## Context
The work of 2026-12-09 to 2026-12-18 (ADR-0170 to ADR-0287) is almost all mocked only. The only live run of the next-generation
features (2026-12-13, `docs/evals/live-pc-2026-12-13.md`) gave research PASS, one-shot website FAIL and notification PARTIAL, and was
driven by a Remote Control session that improvised its own prompts and judged the output by reading it. A second run after a deploy
would be improvised again, and a result in a chat message is not a record.

## Decision
1. **One entry, one table** (`npm run live:verify`, `scripts/live-verify.ts`, thin PowerShell wrapper `scripts/live-verify.ps1`; no new
   dependency, no new setting). Nine rows: Node version, `IMPEX_OWNER_EMAILS`, doctor, `/health`, the API token, Groq as a private
   route, and the three live acceptance tests. Exit code 1 only when a row FAILED.
2. **The live tests run against the RUNNING IMPEX over its own HTTP API** (`/v1/messages` streamed, `/v1/manage` to start the goal,
   `/v1/overview` to watch it), not an in-process copy. That is the deployed code, its real data folder, its real channels: the
   thing a deploy must prove. The in-process harness (`evals/live-kit.ts`) stays for model evaluations on a fresh folder.
3. **Judged from records, never from the model's words** (ADR-0094): step records for research and the website, the goal's state and
   `data/notify-history.json` for the notification. The research answer is compared with the official Node `schedule.json` fetched at
   run time (so the check does not rot when Node 26 becomes Node 28); without it the row is unjudged, not PASS.
4. **Three outcomes besides PASS are kept apart**: FAIL, `????` (code cannot judge alone: a PARTIAL site check, routing `off`, the
   schedule unreachable, Groq rate-limited) and SKIP. Only PASS passes; none of them is ever rounded up. A notification `accepted` by
   a channel is reported as accepted, with the words that the phone showing it is the owner's to confirm.
5. **The script never records a result**: it does not edit `docs/benchmark/live-results.json` or `docs/acceptance/tests.json`. The deploy
   thread does that by hand from the table, with the date, so a live record is always a person's act (docs/acceptance/README).
6. **Evidence is scrubbed** (`scrub`): setting values named like keys, tokens, passwords or addresses, long key-like strings and email
   addresses never reach the screen or a report. The owner-email row prints a count only.
7. **Side effects are named**: one small background goal and its file in IMPEX's workspace, one notification to the owner's own channels,
   one free Groq call, free-model calls IMPEX already makes. Nothing is sent to anyone else, paid, merged or deployed.

## Consequences
- A deploy can be called verified only with this table (or its failing rows in `ISSUES.md`), not with "the app started".
- The file the goal writes is found by name under the data folder and the IMPEX folder (workspace location is not exposed over HTTP):
  fail closed, so a goal that wrote elsewhere shows as FAIL with the reason (E-1024).
- The wrapper `live-verify.ps1` could not be run where it was written (no PowerShell); the Windows check on GitHub runs it since 2026-12-23 (E-1025).
- Not covered, listed in `docs/live-verification.md`: the phone, ADR-0282's small-window form (`usage.jsonl` `sent.form` is not on main),
  the server and public lines, rates (each row is one sample).
