# ADR-0430: One book of dated entries for what people keep track of

Status: accepted (2026-12-27, feature requests #337, #259, #260, #297, #267, #266, built on the owner's word). Mocked tests only.

## Decision
1. **One store, six tools.** Who owes whom (`owed`), spending and monthly limits (`spending`), habits (`habit`), hours (`time_log`), links for later
   (`saved_links`) and a journal (`journal`) are all entries with a day. They share one shape, one file and one set of rules (`src/records/book.ts`,
   `tools.ts`), not six features with a store each.
2. **Code adds up, the model hands on.** Sums are whole cents, per currency and never mixed; streaks, weeks, hours over midnight and "last month" are worked
   out in code. Who owes whom, who paid, the currency and "not paid yet" are checked
   against the person's own sentence. An amount is not: it may stand in a picture, in the message before, or be half of a bill. The answer names it.
3. **Owner**: `data/records.json`, in the tool group `records` (offered by the words of a message), in the daily backup, and "undo that" takes an entry back.
   Two computers with one account (ADR-0424): payments on a debt are joined one by one and none is cut down: more than was owed together
   is settled. The same amount for the same day on one debt, told to both within ten minutes and before one knew of the other's, is one payment. Of any
   other row both changed, the newer change counts (`changed`). So a habit's count raised on both between two saves keeps only the newer one (E-2313).
4. **Public number**: the same tools over one sealed row per account (`src/public/records.ts`). It goes with the account, is in the account's download and
   holds at most 400 KB. Another account's row does not open.
5. **A habit with an hour asks once a day**, only while it is not done: as a reminder for the owner, through the one plan timer (ADR-0422) for a public
   account. Without a known city no hour is taken.
6. **After text from others was read**, only the person's own words are written down, and nothing is changed or deleted that they did not name. A title taken from
   a page stays marked as somebody else's words. Passwords, keys, card and account numbers are never kept, also not by a change.
7. **"Logged!" without a call is corrected** on the public number. "Delete all my grocery expenses" deletes those: every word
   the person used to say which ones has to be in the call, else nothing goes and the tool names the missing word. A yes counts only after IMPEX asked.

8. **Nothing is written twice**: a message that is asked again because the models ran out is not booked again, and the same payment twice in a moment is asked about.

## Not built
No fetching of a page's title for a saved link, no link between a debt and a contact, no charts of its own (`make_chart` draws what is asked), no import from a
bank. Export is CSV for the owner, Excel or CSV on the public number. No undo on the public number. Nothing was tried with a real model or phone.
