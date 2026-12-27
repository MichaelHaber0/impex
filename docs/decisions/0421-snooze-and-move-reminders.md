# ADR-0421: A reminder can be put off or moved, and the code finds which one

Status: accepted (2026-12-26, feature request #252, built on the owner's word). Issues E-2240, E-2241. Mocked tests only.

## Decision
1. **One tool moves, none makes a second one.** `reschedule_reminder` (owner) and `move_reminder` (public number) take his words for the reminder, or
   nothing for "snooze" right after one came, and `in_minutes` or `at`. The waiting entry keeps its id. One that has fired is set again; a second snooze
   moves that same one.
2. **The code decides which one is meant**, by id, then by his words (typos allowed), then by what came last. If two came within 30 minutes, or two fit
   his words, nothing changes and the answer names them. A model that guesses would move the wrong one.
3. **What he does not say stays.** "To 4pm" keeps the day, "to Friday" keeps the hour. A time that is over, or more than a year away, is refused.
4. **A repeating one moves once**, and the turn after comes at its usual hour; with `every` the series moves. A cron line with several hours is not
   rewritten: he is told to cancel it and set it anew.
5. **The hour a series started with is kept** (`anchorAt`). Before, a daily 2:30 in the spring clock change became 3:30 for good (E-2240).
6. **One writer at a time.** `data/schedule.json` is read, changed and written under a lock file (`src/shared/file-lock.ts`). Before, the window and the server
   process lost each other's reminders: 29 of 100 were left in the test (E-2241). A lock whose owner died is taken over.
7. On the public number "snooze", "snooze 20 min" and the like need no model.

After a text from outside (mail, web) the owner's tool moves something only if he asked for a move himself.

## Limits
On the owner's own line a snooze goes through the model. No live run with a free model or a phone.
