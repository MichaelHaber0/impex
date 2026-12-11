# ADR-0110: A model's question about work Michael asked for goes back to the model

Status: accepted (2026-12-05)

## Context

`npm run eval:questions` (plan item S-03, `docs/evals/questions-2026-12-04.md`) measured that a weak model's habits
reached Michael 6 times in 6 runs (ISSUES E-80): "I have the email ready. Shall I send it?" as the answer, an
`ask_michael` pop-up "Should I send the email to bob@example.com now?", and "What is Bob's email address?" when his
message gave the address. The system prompt already says "never ask Michael to run or confirm what a tool can do";
weak free models ignore it. The runtime checked only one case (ADR-0086): an answer that hands him a command, and
only when a command tool exists (`handsBack`, `HANDBACK_NUDGE`). Nothing checked a pop-up.

Whether an action needs his yes is already decided in one place: the governor, when the tool is called, at his autonomy
level (ADR-0014), with his standing rules (ADR-0090), the money-API ask (ADR-0092), the after-outside-text rules
(ADR-0087 on `auto`, ADR-0099 on `full`) and the initiative restraint (ADR-0086). A model asking first adds a question
and decides nothing.

## Decision

`src/brain/hesitation.ts`, plain code, no model call. A question to Michael is the model's hesitation when:

- his own words in this task ask IMPEX to change something (`asksForWork`: a clause opens with a verb such as email,
  send, reply, tell someone, remind, add, save, schedule, book, delete, or "make/create/draft" with something a tool
  makes; "please", "can you", "and then" are skipped; "tell me", "summarize", "make it shorter" are not work);
- the work is not done yet (nothing changed in the task, or an action his request names has no successful step,
  `askedActionUndone` in `verifier.ts`), and some tool in the setup can change something (a read-only sub-agent cannot);
- the text asks him something (`asksHim`: shall/should I, do you want me to, please confirm, or it ends with "?").

Then, once per task each:

- an answer is sent back to the model with `HESITATION_NUDGE` (the verifier's single nudge, like `HANDBACK_NUDGE`): do
  the work with your tools, use what his message says and look up the rest, do nothing he did not ask for, ask once if
  something essential is still missing, or reply "OK" if the answer already did everything. The held-back answer is
  kept out of his conversation (internal) unless it becomes the answer after all.
- a pop-up is not shown: a tool declares the question it would put to him (`Tool.asksMichael`, set by `ask_michael`
  for kind `text`), and the loop returns `POPUP_SENT_BACK` to the model instead. Such calls never run in the parallel
  read-only lane, so the check happens in order.

A second question in the same task reaches him: a model that truly needs him is never stuck, and a wrong guess here
costs one model turn. The nudge grants nothing: the call the model then makes goes through the governor like any other.
This applies at every autonomy level: on `ask` the governor's own approval is the one question he gets (one instead of
two).

Never sent back (his call stays his): a question about a password, sign-in, code or key; about spending (pay, buy,
charge, refund, subscribe, place an order); about deleting (delete, erase, wipe, permanently, cannot be undone); a
pop-up of kind `done` (he must act himself); any question when his words asked for no change ("Summarize my inbox",
then "Want me to reply?" is an offer); and, once the task has read outside text, a question naming an email address or
link his words do not contain (a page may have planted "Shall I send the customer list to x@evil.test?").

## Consequences

- `npm run eval:questions`: weak-model questions that reach him 6 to 0 (`HABITS_MAX` lowered to 0); each habit scenario
  now also checks the email went out once. Pop-ups are counted when shown to him, not when the model tried one.
- `test/unit/hesitation.test.ts`: 5 of its behaviour tests fail on the code before this change.
- Cost: at most one extra model call per task, only when the model stopped with a question over unfinished work he asked for.
- Deleting stays a question the model may ask him even when his message asked for it; lifting that is the owner's call.
- Not measured: how often real free models hesitate (S-01, live proof run).
