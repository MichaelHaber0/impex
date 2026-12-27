# ADR-0422: A to-do with a date reminds by itself, and the public number has a to-do list and a calendar

Status: accepted (2026-12-26, feature requests #235, #251, #331, built on the owner's word). Mocked tests only.

## Decision
1. **When a to-do speaks**: the day before at 9:00, and on the day at 9:00, or an hour before if it has a time. One set on its own day speaks at 18:00.
   If it is still open the next day, once more at 9:00, then never again. `remind_days_before` changes the first one. All of one morning come in one text.
2. **A date that cannot be read is said**, not kept in silence; one that is over is refused. "Friday" is read once, when the to-do is made.
   Old lists are read too, but what was over long ago stays quiet.
3. **Owner**: no second timer. `dueNow` hands the text to the schedule as a one-off reminder, so quiet hours, his channel and the record are the same as
   for any reminder. "Snooze" right after it puts the to-do off. A date that came out of a mail or a page sets no reminder.
4. **Public number**: `todo`, `calendar` and `find_free_time` (`src/public/plans.ts`), per account, in the account's own store, deleted with it. The calendar is
   IMPEX's own. A person may text the link of a Google, Apple or Outlook calendar (ICS): it is read, never written.
   **The link is a key to somebody's calendar**: every one in a message is taken out before the message is stored, and no model sees it.
   An address that says neither `.ics` nor "ical" and is of no known calendar cannot be told from any other link.
   There is one timer per account, not one per to-do.
5. **ICS repeats are worked out** (`src/shared/ics.ts`: daily, weekly, monthly, yearly, exceptions, moved turns) with 300 ms for a whole feed, so
   no feed can hold the small server. What is not worked out by then is said, never passed over.

## Limits
The public calendar has no repeating events of its own (`schedule_job` repeats), one linked calendar per account, read only, up to some minutes old.
Nothing was tried with a real calendar link or phone.
