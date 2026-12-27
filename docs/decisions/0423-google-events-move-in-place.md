# ADR-0423: A Google event moves in place, and IMPEX sees clashes and free time

Status: accepted (2026-12-26, feature requests #331, #251, built on the owner's word). Mocked tests only.

## Decision
1. **`google_calendar_update` changes the event that is there** (PATCH with the version read before). Guests, notes and answers stay. If somebody changed
   it in between, Google refuses (412) and nothing is overwritten. An event somebody else organizes is not touched.
2. **Which event** is found by the code: id, his words, or its time ("my 3pm"). If several fit, nothing changes and they are named.
3. **Guests are never written to by surprise.** With guests `notify_guests` must be said; then, and with new guests, the call is `consequential` and asks.
   After text from outside only people of his own words can be invited, also at full access, and with `google_calendar_add`.
4. **A repeating event** changes for one turn unless he said every one. Another weekday for a whole series is refused, because the rule would contradict it.
5. **Clash.** Making or moving an event looks at what is there. His own entry is made anyway and the answer names the clash and free times, since it can be
   undone and a question would hold him up. With guests it is held until `allow_overlap`, since a mail cannot be taken back. Request #251 wanted a stop
   in both cases.
6. **`calendar_free_slots`** reads every page of Google, or the ICS link when there is no Google. Declined events and those shown as free do not count; all-day ones
   are named, not counted. Without other words the day is 8:00 to 20:00.

## Limits
One calendar (`primary`). A clash is looked for at the first turn of a series only. Not tried with a real Google account.
