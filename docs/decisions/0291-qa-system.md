# ADR-0291: A permanent QA system, and the defects its first pass found

2026-12-20. Status proposed. E-1043..E-1045. Mocked and local only; nothing deployed, merged or sent.

## Context
The owner asked for a full test, audit and quality pass. Most of IMPEX's checks are examples someone thought of. Three kinds of
check were missing: properties that must hold for every input (fuzz), a black-box probe of the real HTTP server, and a single
place that says what was and was not measured (`IMPEX_QA_REPORT.md`).

## Decision
1. `test/unit/qa-fuzz.test.ts` (in `npm test`, so in CI): seeded property tests, `QA_FUZZ_SEED` / `QA_FUZZ_N` to rerun or widen.
   Six properties: no header injection in outgoing mail, no key shape or registered secret left in a record, no spelling of a
   secret path is sendable to the phone, IMPEX's own state is never writable by the code tools, a damaged state file always
   reads as a usable value, an unsigned webhook is never a message. No new dependency (a seeded generator, not fast-check).
2. `scripts/qa-http-probe.ts` (`npm run qa:probe`): boots the real server on a private port with an empty data folder, no keys
   and no tool servers; checks auth, traversal, body limits, headers, login lockout; times 1 to 500 concurrent requests.
3. The first pass found and fixed E-1043 (control characters in addresses), E-1044 (Windows spellings of secret paths), E-1045
   (start-up waited up to 90 s for a stalled tool server; now a 15 s budget, tools join when they connect).
4. Honest limits: no model answers from the cloud container (no network for the free pool), so intelligence, autonomy and
   assignment-completion scores rest on the recorded mocked evals and earlier live records, never on a new live run.
