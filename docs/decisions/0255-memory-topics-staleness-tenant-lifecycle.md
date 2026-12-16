# ADR-0255: Memory the owner can tell apart, that says when it was checked, and that is not trusted just because it is old

2026-12-13. Status accepted (mocked tests only; not deployed). Directive 2026-12-13 sections 13 and 14.
Builds on ADR-0135 (adaptive memory), ADR-0212 (expiry, export), ADR-0170 (public platform boundary).

## Context
Notes had a kind (fact, preference, instruction) and, since ADR-0135, a source and a confidence. They did not say what a note
is about, when anyone last confirmed it, or that a project fact from last spring is weaker than one from yesterday. The
public per-account store (`src/public/tenant-store.ts`) had no expiry and no confirmation date at all, so a person's
"I'm in Lisbon this week" lived forever.

## Decision
1. **Ten topics** (`src/shared/memory-topics.ts`): preference, personal, project, business, objective, mission, responsibility,
   environment, decision, workflow. The topic is read from the text by ordered plain rules (`topicOf`), can be given outright, and is stored.
   The safe default is `personal`: a note is never invented as a project or a decision. `src/memory/topics.ts` re-exports it
   so the public platform (which must not import `src/memory`, ADR-0170) shares the same logic.
2. **Last confirmed.** Michael saying a note again refreshes `confirmedAt`. `verifiedAt` = confirmedAt, else updatedAt, else createdAt.
3. **Staleness by topic**: project 60 days, environment 120, objective 120, responsibility 120, business 180, workflow 180;
   preference, personal, decision, mission have none, and standing instructions are never stale. A stale note is still shown
   (hiding it would lose it) but says "not confirmed since <date>, may be outdated". An **assumption** (tentative, or written
   by the model and never confirmed) says so in the same words, in `recall`, the prompt block and the export.
4. **Public accounts** (`tenant-store.ts`): `expires`, `verified`; expired notes are not recalled, not shown, and flagged in
   the account's own list; migration adds the two columns to an existing database (PRAGMA-guarded); the conversation
   `remember` tool gains project and business kinds and `expires_in_days`. Isolation between accounts is tested, not assumed.
5. `recall` takes no topic filter and `remember` describes its topic in four words: the always-sent tool specs have a
   measured budget (E-419, 14,300 characters) and this slice was at the edge of it.

## Not done
No sensitivity field; model-written notes still rank "confirmed" in one path (E-532, open). Staleness windows are judgment
calls, not measured: change them in `STALE_AFTER_DAYS` if they annoy.
