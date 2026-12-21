# ADR-0300: IMPEX does not stop to wait for "continue", and the sign-in card takes the access key

2026-12-21. Status accepted. Closes E-1100, E-1101, E-1102, E-1103.

## Context
The owner (2026-12-21): "find all inconveniences ... like the bug where IMPEX would stop coding and ask for you to continue,
and fix them; I want IMPEX to be as easy as possible to use." The benchmark set he named (read from their public pages, not
used): Claude Duet (watches connected apps, morning brief, "you stay in control"), Grok Bot (link a phone in settings, then it is
in iMessage), ChatGPT dots (proactive, "keeps tasks moving"), Meta Muse (does multi-step work on its own computer). What they
share: you hand over a job, it finishes without being walked through it, and getting in takes one step, not a terminal.

IMPEX already has most of that (unlimited auto-continue of the step budget, no time limit, hesitation guard, iMessage, briefs).
A probe of the guards with 12 answers a weak or tired model really writes found the holes:
1. `asksForWork` knew send-style verbs ("email", "schedule") but not "implement", "refactor", "code", "develop", "finish",
   "debug", "migrate". So `hesitates` was false for every coding request, which is the job where the model stops most.
2. Only a question mark was caught. "Say continue and I'll do step 2", "I'm pausing here, reply go", "I'll do the rest in my next
   message", "Ready for the next step whenever you are" were not detected at all (probe: 5 of 5 missed).
3. All verifier turns about the answer share `MAX_NUDGES = 1`: after one send-back for any reason, a second pause reached him.
4. The step/time/cost stop said "Raise the limit and I will pick it up", a setting he cannot change without editing `.env`; saying
   "continue" already resumes a limit-stopped task (`isContinuation`).
5. The window's sign-in card asked for an email and password that a fresh IMPEX does not have (`/v1/login`: "not set up"), with
   a red "Not signed in ... run: npm run app" bubble behind it. Opening the address in a second browser was a dead end.
6. Google tool errors and the capability report told him to run `npm run gmail:auth` (and `npm run gmail-auth`, which does not exist).

## Decision
- `src/brain/hesitation.ts`: coding and finishing verbs join `WORK`; `waitsForGoAhead(answer)` reads the wait-for-continue wording
  (deterministic, tail of the text only, never when the answer asks for something only he has: `onlyHis`); `GO_AHEAD_NUDGE`.
- `src/brain/agent.ts`: an answer that waits for a go-ahead, while some tool in the setup can change something, goes back to the
  model with `GO_AHEAD_NUDGE`, up to `MAX_GO_AHEAD_NUDGES = 3` and apart from the shared nudge; the pause is kept out of his
  conversation. After the third, what the model says stands. Replying "OK" keeps the earlier answer. Nothing is run by the guard:
  the governor, standing rules and every limit still apply to what the model then does.
- The limit stop says "Say continue and I will pick it up where I left off".
- `src/http/web/app.js`: the sign-in card has "Use my access key instead" (the key is checked against `/v1/state` before it is
  kept), switches to it by itself when the server says no password is set up, and the red bubble behind the card is gone.
- Google tool errors and the capability report name Settings, Connectors, Google Account instead of a command.

## Consequences
- A finished answer that offers more ("If you'd like, I can also add dark mode") is not touched; one that offers to "proceed
  with the rollout" costs one extra model call and the nudge's "reply OK" lets it stand.
- Not done: an interrupted task is still not resumed by itself after a restart (it says what ran and waits for "continue"),
  because a restart can leave an action's outcome unknown (ADR-0094). Not measured live: only scripted models were used.
