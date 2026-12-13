# ADR-0212: Memory notes can expire, and the owner can export them

2026-12-13. Status proposed. Directive section 16. Builds on ADR-0135 (source, confidence, private).

## Context
Notes had source, confidence and privacy but no expiry (a "for the trip to Lisbon" note lived forever) and no way to take
everything out. The owner could inspect (`/memory`), correct (`update`) and delete, not export.

## Decisions
1. `expiresAt` on a note (`remember` takes `expires_in_days` 1 to 365, also with `replaces`). Expired notes leave every prompt
   block, search and `current()`; lines show `, until YYYY-MM-DD`. They are kept 30 days, then dropped on load and tombstoned
   so a sync cannot bring them back; saying it again after expiry makes a fresh note.
2. `exportMemory()` (`src/memory/export.ts`): version, date, every note with status current, outdated or expired, source,
   confidence, expiry, what replaced it, private flag. Read-only tool `memory_export` (private output) and token-protected
   `GET /v1/memory/export`. No credentials are in memory (`containsCredential` refuses them at write).
3. Layers (working, conversation, personal, project, procedural, operational) already live in separate stores (task state,
   sessions, notes, skills, usage ledger); no new umbrella store was added.

## Not changed, open
Model-written notes still rank as confirmed (ADR-0135 default); no `sensitivity` field beyond `private`.
