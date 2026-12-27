# ADR-0438: A rehearsal shows every change and every message before anything is done

Status: accepted (2026-12-27, feature request #216, built on the owner's word). Tests with the real app and files, scripted models and a stub mailbox.

## Decision
1. **One place decides.** `src/brain/rehearsal.ts` puts a registry in front of the tools: a call that only reads runs as always, every other one (a helper too) is
   written down and answered with "not done". It is recorded as a step that did not happen, so no record, no "undo that" and no evidence can say it did.
2. **The checks are the real ones.** The agent loop judges each call as in earnest: an invented address or a standing rule stops it in the rehearsal already. Only the
   question to the owner is left out, because nothing is going to happen; a look that needs his yes is still put to him. What he allowed in advance is not used up.
3. **Code writes the list** (action, whole mail or text, what goes and comes in a file that is there), the model adds one or two sentences.
4. **"Go ahead" runs that list, not a new idea of a model.** `playback` stands in the place of the model and hands the recorded calls one by one to the same loop: rules,
   approval questions, records and "undo that" are the usual ones, and it costs no tokens. "Go ahead but skip 2", "do only 1 and 3" work.
5. **What no longer fits is not done.** A file that is not as it was is left alone. After a step that failed or that he refused, nothing further starts, because the rest may
   have counted on it; "go on with the rest" takes it up, also after he stopped it in the middle.
6. **Only his own words start it**, right after the list, in that conversation, within 24 hours, once. A plain "yes" does too, unless the list ended with a question;
   an inline reply to another message does not. After outside text the steps run as in a task that read it. The list is in
   `data/rehearsals.json`, one of the files whose change by a command is noticed; it is in no backup.
7. **What began as a rehearsal stays one until he lets it go.** His answer to its question, "continue" or "try again", a restart, and whatever he writes after the list
   ("the second one to Ann") are shown again, never done at once. Only what is plainly another matter is an ordinary message; the list of those is closed, because
   what is shown once too often costs a "go ahead", and what is done unseen cannot be taken back. "Send it" lets a list of nothing but mail and messages go. `rehearse: true` on `POST /v1/messages` does the same as his words.

8. **"Dry run" counts wherever it stands in his words** ("I want a dry run", "only after a dry run", "you didn't do a dry run"); only his own refusal ("no dry run", "I don't
   need one") is cut out of the sentence, and the rest of it counts. "Let me see it first" is a rehearsal where something that is there changes or goes. For a thing to be made he
   gets the thing. For a mail he gets the mail, and it waits for his word (`SEE_FIRST`, `heldEarlier` in `src/playbooks/gate.ts`), through "make it shorter" and "a bit warmer" too.

## Limits
- What a command or a click on a page does cannot be shown, only that it would run. A step that needs the result of an earlier one is planned without it.
- At most 60 actions. Scheduled runs and goals do not rehearse. Not on the public number: there a mail is shown before it is sent already, and no files are changed.
