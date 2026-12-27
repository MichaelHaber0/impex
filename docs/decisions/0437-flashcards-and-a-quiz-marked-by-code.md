# ADR-0437: Flashcards, and a quiz that code marks

Status: accepted (2026-12-27, feature request #287, built on the owner's word). Tests with scripted models only.

## Decision
1. **Two tools, the same on both lines.** `flashcards` keeps the decks (add, list, rename, set aside, remove, delete, export), `quiz` asks one card at a time.
   Pure logic in `src/study/cards.ts`, tools in `tools.ts`; the owner's cards are in `data/flashcards.json` (group `study`, in the backup, in his account's
   sync, "undo that" takes a change back), a public account's in a sealed row of its own.
2. **Code marks, counts and plans.** What is right (capitals, accents and an article do not matter, nor a slip in a word of five letters and more that sounds the same,
   changes places of two letters or, inside a word of six and more, drops, doubles or mistakes a vowel; a number, another consonant, a first or last letter, or a slip
   that makes another card's answer, does: "horse" is not "house", "increase" is not "decrease"), when the card comes back (1 day, 3 days, then by its ease; not known: again in this quiz) and the score. A model marking answers lets
   wrong ones pass. Only a long answer said in other words, or a part of a list, goes to the model, which then sees both texts.
3. **The other side is not given out before the answer**, so no model can give it away; and a question cannot be answered in the turn that asked it
   (`ToolContext.turn`), nor with a word the person did not say: their own message counts then. "I did know that" marks the last card anew.
   "Stop", "pass" and "next" are an answer first where they are the right one.
4. **"dog" is about the quiz while a question is open** (30 minutes): the tools are there without a word about cards.
5. **Deleting a deck asks** on the owner's line; the public number, which has no undo, needs the person's own words or their yes. Passwords and keys are never
   made into cards.

## Limits
- One quiz at a time per person; at most 50 new cards a quiz, 5,000 cards (about 2,000 on the public number).
- Both directions of a card share one date. Cards that are not due can be practised, which moves only those not known.
- No notice by itself that cards are due: a plain reminder does that. No pictures on cards, no Anki import (CSV and pasted lists work).
