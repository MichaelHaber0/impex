# ADR-0433: Days that come back every year, and people to stay in touch with, on both lines

Status: accepted (2026-12-27, feature requests #240 and #286, built on the owner's word). Mocked tests only.

## Decision
1. **One piece of code for both lines** (`src/shared/people-dates.ts`: when and what is said; `people-tools.ts`: the tools `important_dates` and
   `keep_in_touch`). Each line gives it a place to keep them, the names it knows and its own rule for text from outside.
2. **A yearly day** (birthday, anniversary, renewal) speaks 7 days before and on the day at 9:00 there; `remind_days_before` changes that, `[]` keeps it
   silent. After a stop only the last word counts, up to a week late and then said to be late. February 29 is the 28th where there is none. Age and
   years are said only when the first year is known.
3. **Keeping in touch** counts from the last time they were in touch. When the time is over IMPEX says so once, once more after 14 days, then not until
   they were in touch: a list that nags every day is switched off. Everything of one morning is one text.
4. **Owner**: `data/people.json`, linked to his contacts by their id, so a new name follows, and a mail, call or meeting noted with the contact counts. The
   notice goes to the schedule as a one-off private reminder, as due to-dos do (ADR-0422): quiet hours and his channel hold. `/today` names days within a
   week and who has waited too long. IMPEX sets nothing up he did not speak of (`restrained`, kind `people`).
5. **Public number**: the account's own sealed row `people`, in the download and gone with the account; the same one timer as its to-dos and events.
   "Snooze" right after it puts the person off, or repeats the day as a reminder.
6. **Text from outside**: the owner's IMPEX keeps such a date marked and silent until he says it himself; the public number refuses it. Adding, changing or
   ending anything else needs the person's own words.

## Limits
The owner's PC and server each keep their own list, as with to-dos; an IMPEX account carries it between his computers. Nothing was tried on a phone.
