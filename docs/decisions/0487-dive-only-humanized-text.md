# ADR-0487: Dive's setting "Only humanized text"

Status: accepted (2026-12-30, owner's request). Builds on ADR-0393 and ADR-0486. E-2661.

## Decision
1. A setting in Dive's settings, off at first (`human` in `data/dive.json`). On, every longer text Dive types is rewritten by the humanizer first (`src/dive/human.ts`). Off, a job that asks for it ("write it so it sounds human") gets it for that job.
2. **Right before typing**, when it is known which field has the keyboard. If the user is in another window or field once the new text is there, nothing is typed; the model looks again, and the text is not rewritten twice.
3. **What is left as it is:** a text of which the user said a large part themselves (single passages of theirs stay word for word inside a longer one), everything when they say "exactly this" or "word for word", code, searches,
   texts under 12 words, one-line answers in a test. Never sent to the humanizer: anything for a password field, a password manager or a terminal, and texts that seem to hold a password, a code or a recovery phrase.
4. **It never holds a job up.** At most 40 seconds for a text; if no free model answers or a fact got lost, Dive types its own text and says so in the bar.
5. The live model is told that the typed text differs from its own on purpose, so it does not "repair" it.
6. The label promises no detector score (ADR-0486).

## Limits
The rewriting goes to a free text model through IMPEX's router. On the private way it uses only models that keep private data.
