# ADR-0421: A reminder can be put off or moved, and the code finds which one

Status: accepted (2026-12-26, feature request #252, built on the owner's word). Issue E-2241. Mocked tests only.

## Decision
1. **One tool moves, none makes a second one.** `reschedule_reminder` (owner) and `move_reminder` (public number) take his words for the reminder, or
   nothing for "snooze" right after one came, and `in_minutes` or `at`. The waiting entry keeps its id. One that has fired is set again; a second snooze
   moves that same one.
2. **The code decides which one is meant**, by id, then by his words (typos allowed), then by what came last. If two came within 30 minutes, or two fit
   his words, nothing changes and the answer names them. A model that guesses would move the wrong one.
3. **What he does not say stays.** "To 4pm" keeps the day, "to Friday" keeps the hour. A time that is over, or more than a year away, is refused.
4. **A repeating one moves once**, and the turn after comes at its usual hour; with `every` the series moves. A cron line with several hours is not
   rewritten: he is told to cancel it and set it anew.
5. **The hour a series is meant for is kept** over the spring clock change (`Job.meant`, E-2223), also when that turn was moved by hand.
6. **One writer at a time.** `data/schedule.json` is read, changed and written under a lock file (`src/shared/file-lock.ts`). Before, the window and the server
   process lost each other's reminders: 29 of 100 were left in the test (E-2241). A lock whose process has ended is taken over at once,
   one that nobody can tell about after 5 seconds.
7. On the public number "snooze", "snooze 20 min" and the like need no model.

After text from outside (mail, web) nothing that is there moves, is ticked off, dated anew or deleted, on either line, unless his own words ask for it
(`src/shared/asks-change.ts`): a verb of moving together with the thing's name, or with "it" or "my reminder" and nothing else named.

## Limits
On the owner's own line a snooze goes through the model. No live run with a free model or a phone.
