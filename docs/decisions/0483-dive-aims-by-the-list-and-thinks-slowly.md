# ADR-0483: Dive aims by the window's own list, and thinks slowly without Google's thinking

Date: 2026-12-30. Owner: "give skydive better mouse control ... so it can take a test in real time and click the answers", "deliberate thinking dosent work make it so it can think slow and still work".

## Why "Careful" did nothing
Google's live model calls no tool on a free key once a thinking level is set: it says a filler, then "a system error occurred" (seen on the owner's PC, `gemini-4-live`, MEDIUM, 0 of 12;
[Google's forum, topic 185649](https://discuss.ai.google.dev/t/185649), 2026-12-23: omit the thinking level, or use a project with billing). "Careful" in Dive's settings sent LOW, so it was broken for everybody without billing.

## Decision
1. No thinking level is ever sent to the live model; its tools stay `BLOCKING`.
2. "Careful" gives the live model a tool `think` (`src/dive/think.ts`): whole questions as text go to a free chat model at high effort, only one that does not learn from what it gets, for at most 90 seconds.
   Afterwards a new picture and a new numbered list are taken before anything is clicked. It is reminded once for each part of the page. A failed or slow answer never stops the job; Stop ends it.
3. In a test, a click by picture goes to the control that is called exactly what the model says it aims at, when one is near and no other is about as near. Signs count: "-2" is not "2". (ADR-0484 widens this to every click.)
4. After a click on an answer the window itself says whether it is chosen; that takes a moment instead of the 0.8 seconds for "nothing changed", and a click that chose nothing is told as such.
5. The list of open questions asks for all answers in view in one act.

## Limits
- Not tried with Google's real model or a real thinking model: tests use pretend ones.
- `think` gets words only; what a drawing shows depends on how the live model describes it.
- Answers that are plain boxes without a role are still hit by the picture alone.
