# ADR-0376: the last quarter of a free day is kept for people who used little

Date: 2026-12-23. Status: accepted (PR #203). Issues: E-1503 to E-1506, E-1512. Builds on ADR-0175, 0305, 0355.

## Context
Everybody on the public number shares one free allowance per provider and day. Three faults let one person end that day for all:
- a call the provider turned away for its rate limit was charged as if it had been answered (twelve refusals used up a model's day);
- nothing limited one busy person beyond their own daily allowance, which is larger than a small provider's whole day;
- speech recognition was not counted at all. Groq writes down 100 recordings or two hours a day per model, for the public number and
  the owner's own line together, and a 20 KB file can hold two hours of silence.

## Decision
1. **What was not answered is not charged as answered.** A call that was never sent costs nothing; one turned away costs a request, no tokens.
   The line and the broker count the same way (`settle`: `unsent`, `rested`).
2. **The last quarter of each provider's day is kept** for accounts that have had less than a tenth of it. Whoever had more reads
   "You have had your part of today's free AI" and is served again after 00:00 UTC. Accounts on the operator's unlimited list are exempt.
3. **Listening has a day of its own with the same rule** (E-1512). It counts length, not files: every started 72 seconds is one of the day's
   100, a tenth of which is held back. Every recording except a call sentence of known length goes through `ffmpeg`, which ends it after
   five minutes; the person is told. The broker counts recordings apart from the chat.
4. **The public number listens with `whisper-large-v3-turbo`**, whose day is separate from the model the owner's line uses.
5. **A longer job waits for midnight UTC** when the day is used up, and says so (E-1505). It gave up after an hour before.
6. A rate limit while research is planned rests one model, not the provider. More than three tool calls at once each get an answer
   (E-1506); before, the extra ones had none and every provider refused the next request.

## What it means for people
With today's free plan all public users together get about 90 spoken sentences or voice notes a day. After that IMPEX asks them to type.
More needs a second free speech provider or a program on a larger machine; neither is part of this change.

## Checked
Simulated providers and a fixed clock (`public-model-limits`, `public-model-gate`, `model-broker-media` and `public-line-abilities`
tests, load scenario `voicenotes`). Groq's limits
are those of its published table, not measured with the real key.
