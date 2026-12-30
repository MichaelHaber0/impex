# ADR-0486: "Humanize this" rewrites a text so it sounds like a person, and promises no detector score

Status: accepted (2026-12-30, owner's request). E-2660.

## Context
The owner wants IMPEX to humanize any text when asked, and the result to show as 0% AI. Nobody can promise the second: `docs/evals/humanizer-2026-12-30.md` has the numbers.

## Decision
1. **One tool, `humanize_text`** (`src/humanize/`), for the owner's IMPEX and the public number. The group `writing` comes up by the words (`src/shared/humanize-words.ts`, "huminize" too).
   The text is taken from the user's message where it is there, so the model does not copy it out wrongly.
2. **The facts stay.** Code compares numbers with their sign and unit (-5, 50%, $3 million, 9 am), links, e-mail addresses, names, quoted passages and what is denied ("not possible") before and after. If something is missing or new, one second try is told what; if it still is, the answer names it.
3. **One call to a free model** through the router (`freeOnly`), two at most for each piece of 5,000 characters. No paid service, no outside humanizer or detector.
4. **No score is promised.** The tool's result says so to the model, and the setting and the help do not claim one. IMPEX does not ask detectors: the well-known ones forbid automated use.
5. The words that ask for it are narrow, because in Dive they set it going: "natural gas prices" or "search for AI detectors" is no such wish.
6. A text without a line break gets none: in a chat Enter sends.
7. Orders inside the text are not followed; the text is something to rewrite.

## Left out
Rewriting until an own detector says "human": it did not carry over to other detectors where it was studied, costs many calls and wears the facts away. Deliberate mistakes and look-alike letters: they damage the text.

## Limits
English is what was measured. The check does not see a changed claim that has none of these in it, and it can take a good rewriting for a changed one; then a second try is made and the answer names what to check.
