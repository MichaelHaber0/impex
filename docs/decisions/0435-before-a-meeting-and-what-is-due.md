# ADR-0435: What is known before a meeting, and what comes due by his mail

Status: accepted (2026-12-27, feature requests #241 and #234, built on the owner's word). Made-up calendars and mails only.

## Before a meeting (`src/tools/builtin/meeting-prep.ts`)
1. `meeting_prep` puts together by plain code what a model used to have to look up in six calls: time, place, link, who comes, notes, the last emails with each
   and whose answer is open, open to-dos, earlier talks. Every line has its day. It reads and changes nothing.
2. **The address says who somebody is, not the name on the invitation**: whoever sends one picks that name. A known name with another address is said to be that.
   The address goes into a mail search only when it is one plain address.
3. Several events fit: all are named and none is chosen. A weekly meeting is its next time.
4. A calendar feed names nobody: the people are those his contacts and the title have in common, and that is said.
5. By itself before each meeting (`meeting_brief`) only after he asks. It is a scheduled look by code every 5 minutes, without a model.

## What comes due (`src/email/bill-words.ts`, `bills.ts`)
1. `obligations` reads new automated mail **when he asks**, and once a day while the reminders are on; the request proposed a look every 30 minutes. Nobody
   needs his mail read all day for a question asked once a week. 60 mails a look; what is left is said and read next time.
2. Patterns only, no model. A day in two readings (03/04) is not guessed outside the US; a bill without a day, from a private address, from a sender whose
   domain does not vouch for it, or in Gmail's promotions is "maybe", with the reason, and brings no reminder.
3. **Anybody can send a bill.** The sender's domain stands in every line, no link is shown or opened, and nothing is ever paid.
4. A payment settles a bill of the same sending domain, sum and time, and is shown as "looks paid". What he said of an entry stays, whatever mail comes.
5. After mails were read, only his own words change the list. "Undo that" takes it back.

## Limits
A receipt from another domain (a payment service) does not tick a bill off: he says "I paid it". A bill moved by 20 days or more stands twice.
English mails. A bill that is only in a PDF is listed without its day. A day in "business days" or "next month" is not read. Public number: no, it has no mail
or contacts of the person (ADR-0345); its calendar, to-dos and birthdays are there already.
