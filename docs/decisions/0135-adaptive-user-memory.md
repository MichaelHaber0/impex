# ADR-0135: Adaptive user memory: preferences read from Michael's own words, typed notes, lean retrieval

Status: accepted (2026-12-09)

## Context

The owner asked (2026-12-09) that IMPEX adapt to each user instead of the user adapting to IMPEX: learn how they want
to be answered from ordinary conversation, keep typed memory with source and confidence, carry it across conversations
and models, retrieve only what a request needs, and never let memory become a permission. What existed:

- `src/memory/store.ts`: notes (fact / preference / instruction) written only when the model chose to call `remember`.
  Nothing read a preference from Michael's own words, so "too long" in one conversation was lost by the next
  (`eval:adaptive` baseline: the same mistake repeated in 10 of 10 conversations, 0 of 5 stated preferences carried).
- Every note went into every request while there were 24 or fewer; above that, instructions plus notes sharing a raw
  word, so a word most notes share ("number") pushed the right note out (baseline retrieval 9 of 12, ~2,000 chars).
- Other conversations were recalled only from the last six hours: "do it like last time" after a day found nothing.
- Notes had no source, confidence or confirmation date; the Memory page could only delete.
- The public platform (ADR-0096) already isolates per-account layered memory; it learned nothing either.

## Decision

1. **Preference reader** `src/memory/learn.ts`, plain code, no model call: it reads only Michael's own message (the hook
   that reads his standing rules, never a scheduled job, goal, steered tool text or anything a tool returned) for seven
   dimensions: length, technical level, format, emoji, tone, questions, progress reporting. Quoted and code text, messages
   over 300 characters, negations ("don't keep answers short") and requests about something else ("make the report
   shorter") are not read. Scope: "this time / for now" holds in that conversation only and is never written; "always /
   from now on", "I'm a developer" and words about answers in general are a confirmed note from Michael; a bare correction
   ("too long") holds in the conversation and is counted (`data/learning.json`), becoming a tentative note the second time
   and a strong one the third. A guess never replaces a surer note; what he says in a message wins in that conversation.
   `IMPEX_MEMORY_LEARNING`: `auto` (default) | `explicit` (no counted corrections are saved) | `off`.
2. **Typed notes** (optional fields, old files read unchanged): `source` (owner | learned | model), `confidence`
   (confirmed | strong | tentative; outdated is `supersededBy`), `confirmedAt`, and `dim`/`value` for a read preference
   (one current value per dimension, the older kept as outdated). The five categories the owner named are views of what
   exists, not new stores: working = the conversation, episodic = task records and other conversations, semantic = fact
   notes, procedural = instruction notes and skills, preference = preference notes (`memoryCategory`).
3. **Style block**: one short deterministic block per request, "How Michael likes to be answered", saying it changes
   wording only, never what may run, and is no reason to agree when facts differ. The same block reaches any model, so
   switching providers or restarting keeps it (test 17.9).
4. **Lean retrieval** (`relevantBlock`): all notes only while they are few and fit 1,200 characters (~300 tokens);
   otherwise instructions first, then notes whose stemmed words meet the request weighted by rarity (IDF), confidence and
   recency, within the budget. Retrieval 11 of 12 vs 9 of 12, ~1,400 vs ~2,000 characters.
5. **Continuity**: a request that refers back ("like last time", "where we left off", "fix that again") recalls the
   earlier conversation that shares its words, or the latest, at any age (never a private-data one, S-02).
6. **Poisoning and authorization**: the note store refuses, from every writer, a note that claims a permission
   ("without asking", "pre-approved to pay", "ignore previous instructions", "has given you full permission"); the refusal
   tells Michael to say it as a standing rule, which the governor reads from his own message. Structurally nothing that
   decides what may run (`governor*.ts`, directives) imports memory, and a test pins that and equal governor verdicts with
   and without "stop asking me questions" learned. Tool-written notes in a tainted task still need approval (ADR-0087).
7. **Public platform**: the same reader writes per-account preferences, as fixed sentences only (never the stranger's
   text), one per dimension in the account's own layer; isolation and deletion are the account's (tests 17.11, eval).
8. **Memory page**: each note shows its kind, who wrote it and a tentative/strong badge; Edit corrects it (Michael's own
   words, so it becomes confirmed and stops being a structured guess), Confirm makes a guess certain, Delete tombstones it.

## Consequences

- No extra model call and ~0.25 ms per request (eval). The reader is a phrase list: it misses paraphrases and other
  languages (the model's `remember` still covers those) and its labelled set was written with it, so its 100% is a
  regression guard, not a measure of generalisation.
- Measured on 271 messages by another author (a free model, 2026-12-23, E-211): the first reader understood 10 of 95
  wishes, misread an eleventh and took 5 of the 176 other messages for a wish. A wrong reading changes every later
  answer, so a phrase now counts only where the words around it say it is about IMPEX's answers: its clause starts with
  it, names nothing else, and no other clause is about something else; words that name the answers ("your answers are too
  long") and facts about himself count beside any request; somebody else's words and pasted letters never do. First
  reading of the two halves by the new reader: 0 wrong of 176, 12 of 95 wishes. General phrases from both halves were
  added afterwards (63 of 95), so that figure is a guard too: expect new wording to be missed far more often than
  misread. The eval fails under 95% precision.
- Whether a real free model follows the style it is given is not measured offline (E-212); run a live eval after deploy.
- An independent review (fresh Claude, 2026-12-09) found one P1 and three P2s before merge, all fixed with tests that
  failed first: standing instructions were cut by the budget (now exempt); negated or topical wording ("don't stop asking
  me", "the meeting was too long", "I hate emojis in Slack") was saved; a correction counted per message (now once per
  conversation, expiring after 30 days); the permission filter refused ordinary facts (now only claims addressed to IMPEX).
- A preference never authorizes anything; autonomy is still IMPEX_AUTONOMY, standing rules and go-aheads.
- Measured by `npm run eval:adaptive` (part of `npm run check`), tests in `test/unit/adaptive-memory.test.ts`.
