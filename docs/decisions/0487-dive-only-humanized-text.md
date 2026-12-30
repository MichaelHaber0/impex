# ADR-0487: Dive's setting "Only humanized text"

Status: accepted (2026-12-30, owner's request). Builds on ADR-0393 and ADR-0486. E-2661.

## Decision
1. A setting in Dive's settings, off at first (`human` in `data/dive.json`). On, every longer text Dive types is rewritten by the humanizer first (`src/dive/human.ts`). Off, a job that asks for it ("write it so it sounds human") gets it for that job.
2. **What is left as it is:** words the user gave to be typed, code, anything with a password or a code in it, texts under 12 words, and one-line answers in a test, where the exact words count.
3. **It never holds a job up.** At most 40 seconds; if no free model answers or a fact got lost, Dive types its own text and says so in the bar.
4. The live model is told that the typed text differs from its own on purpose, so it does not "repair" it.
5. The label promises no detector score (ADR-0486).

## Limits
The rewriting goes to a free text model through IMPEX's router. On the private way it uses only models that keep private data.
