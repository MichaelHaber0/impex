# ADR-0509: One knowledge store that IMPEX and Dive share, where code decides what a note has earned

Status: accepted (2026-12-31, owner's specification "autonomous research, video learning, knowledge retention"). E-2820..E-2826.
Part 1 of the learning system: research, keep, find again after a restart, apply. Videos, learning by doing, skills made from
knowledge and the app's page follow in ADR-0510..0513.

## Context
IMPEX already had: notes about the owner (`src/memory/store.ts`), lessons from its own mistakes (`insights.ts`, `corrections.ts`),
saved procedures (`skills.ts`), a research ledger that grades sources and claims for ONE conversation (`src/research/`), and Dive's
teacher, which searches the web for a how-to and forgets it when the job ends (`src/dive/learn.ts`). None of them keeps what was
studied: the ledger is lost with the conversation, and the same documentation was read again for the next task.

## Decision
1. **One store, `data/knowledge.json`** (`src/knowledge/store.ts`), for IMPEX and Dive. Not two that are synchronised: what one keeps the
   other finds at once. A note has an id, title, subject, one of six categories (concept, skill, technical, troubleshooting, research,
   experience), an explanation in IMPEX's own words, instructions, its sources (how each was taken in, publisher, official or not, date
   read), the days it was acquired and last verified, the version it holds for, tools it needs, related notes, tries, doubts and history.
2. **Code decides the standing, never the model and never the page**: tested (the last try worked), verified (the subject's own site or an
   official body, and at least half of the note's words are in what was read), supported (two independent publishers, or the owner said
   it), unverified, disputed (a doubt is open), failed (the last try did not work). Confidence is a number worked out from that, how far
   the note is grounded in its sources, and its age.
3. **A page counts only when it was read.** `knowledge_keep` takes source numbers of `research_read`; a source with almost no text is
   refused, so is a note that is an address or a title, one whose only source is a video's title, a long passage copied word for word, a
   credential, and a claim of permission. "Said by the owner" must be in his message.
4. **A weaker source never overwrites a stronger note**: it is kept on the note as a doubt and the note becomes disputed. An equal or
   stronger one replaces the text and the old text goes into the history with the reason. The same thing learned again is one note with
   one more source (nearly the same words and the same numbers). Another version of a technology is its own note; the older one points to
   the newer, which comes first unless the request names the old version.
5. **Found through a word index** (rarity-weighted, subject and title count most), not by reading every note. A note fits when a rare word
   of the request names its subject, title or tools, or three words meet in its text. Measured: 601 notes, under 1 ms a search.
6. **Nothing of a note is ever in a prompt.** A note is model-written text from pages anyone can publish. When notes fit a request the
   prompt gets one line built by code ("Knowledge on file fits this request: 2 notes ... read them with knowledge_find") and the tool
   group `knowledge` is loaded; the text itself comes only as the result of `knowledge_find`, which is `untrustedOutput` and taints the
   task exactly as reading the page would. `knowledge_keep` is `reversible` and `contained`: it changes only this closed store.
7. **Dive** gets `app.sharedKnowledge` (`src/knowledge/shared.ts`): `about(job)` as text to read, `found(...)` for what it worked out on
   the screen, `tried(...)`. Its teacher is wrapped (`teacherWithMemory`): a how-to on file is returned without a search or a model call,
   a new one is kept with the pages it came from. Private jobs read and write private notes.
8. **Costs nothing when unused**: no model call anywhere in the store; the two tool specs travel only when notes fit or the request is
   research. One group line was added to `load_tools` (50 characters, budget raised by that).
9. The file is in the backup, in the owner's state list and in the PC-server sync (newer `updatedAt` wins).

## Dive's session and the store (2026-12-31, E-2844)
Dive already keeps a way of working for itself (`learn` with `worked`, its own store with its own refusals: no names, addresses,
keys, permissions). The same lesson is now offered to the shared store through one optional part of the session, `found`: only
after Dive's store took it, never while a password is in view, as private when the job ran in Private. When the window showed something new after a click or keys of the same wish within the last 15 minutes (`whatChanged`; the mark
starts over with every new wish), a try marked "seen" is recorded: "the window changed after Dive's steps; the result was not
checked". A seen try never makes a note "tested" and does not move its verified date; what Dive merely says is kept without any
try. The lesson's text is the live model's own words about a third-party screen: it is untrusted like a page, IMPEX reads it
only through `knowledge_find` (`untrustedOutput`) and Dive only as the answer of its `learn` tool, and no note, whoever kept it,
is ever put into a system prompt. Reading goes the other way through the teacher
(`teacherWithMemory`): any note with steps that is not old, failed or disputed, not only Dive's own skills. Nothing of a note
reaches Dive's system prompt: it comes back as the answer of the `learn` tool, marked as text to read.

## Consequences and limits
- Retrieval is by words and stems, not by meaning: "container" does not find a note that only says "Docker". Embeddings exist in IMPEX
  only with a local Ollama (`src/memory/semantic.ts`); not used here yet.
- Grounding counts shared words. A note can hold the page's words and still be wrong; a try (ADR-0511) is what makes it tested.
- A note read back taints the task, so at autonomy `ask` and `auto` later risky steps of that task are asked about, as after any web page.
- A removed note can come back from the other computer through the sync (no tombstones).
- Contradictions are found between claims filed in the ledger with the same key, and between a new note and a like note. Two notes that
  disagree under different titles are not noticed.
