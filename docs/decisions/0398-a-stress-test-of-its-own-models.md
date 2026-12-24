# ADR-0398: IMPEX tests its own models when asked, for $0 and within its share

Status: accepted (2026-12-24). Builds on ADR-0355 (free limits), ADR-0175 (pools). Issue E-1840.

## Context
On 2026-12-23 the owner asked IMPEX over iMessage for "a stress test on all its models" and read that it can't. No tool did that, on
neither line. Free models have small daily allowances, both lines share one Groq key, and a test must not use up what normal chats need.

## Decision
1. `stress_test_models` (`src/models/stress.ts`): per model one full-size request that needs a tool call, and short questions sent at
   once. Answers are checked by arithmetic, never by another model. The report names each model as right, wrong, held back by its limit
   or down, with times.
2. It asks **free models only**. A paid model is named as left out. A model at its limit is reported as resting, not asked again.
3. The request is read by rule (`src/shared/model-test-words.ts`), so it also works while the models are down, when it is asked for.
4. Owner's line: every free model of the setup; a result less than an hour old is given again. Public line: one result serves everybody
   for six hours, at most four tests a day, never past half of a model's day; started from a text, the result is texted when it is there.

## Checked
Live from a cloud container with keyless models: 22 models in 1 min 42 s on the owner's code (3 right, 14 held back by a limit, 1 wrong,
4 down); 4 models in 49 s on the public code, started by a text. Cost $0. Rules and limits: mocked (`model-stress`, `model-test-words`,
`public-model-test`).

## Limits
Not run with the owner's keys or on the server. "Held back" says what a provider allowed that minute, not how good the model is.
