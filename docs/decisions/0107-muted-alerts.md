# ADR-0107: Muted alerts

Status: accepted (2026-12-04)

## Context

The owner reported: "it keeps reminding me when I get venmos, tell it to stop". The important-email watch (ADR-0059,
`src/automations/email-watch.ts`) asks a model about every new primary-inbox mail whose sender does not look automated,
and tells the model that money matters. Venmo's sender address is not on the robot list and its mail is about money, so
every payment became a banner on his phone. There was no way to say "not this subject": the only switch was
`IMPEX_EMAIL_ALERTS=off`, which turns every important-email banner off. Asking IMPEX to stop did nothing lasting (a
model can only say "OK"), and a message such as "stop reminding me about venmo payments anymore" was even read by the
standing-rule reader (ADR-0090) as a rule against spending.

Adding Venmo to the robot list would fix one sender and leave the next one (PayPal, Cash App, a chatty client portal).

## Decision

A mute list, set by Michael's own words (`src/notify/mutes.ts`, `data/alert-mutes.json`):

- "Stop reminding me about venmo", "don't notify me when I get Venmos", "no more venmo notifications", "it keeps
  reminding me when I get venmos, tell it to stop" are read by plain code from his own message before any model runs
  (the `onOwnerMessage` path of ADR-0090: never a scheduled run, a model's text, an email or a page). The subject is the
  telling word or two of what he named ("venmo payments" is about Venmo). A message the mute reader took is not also
  read as a standing rule. One-off wording ("not today", "I already know") is not a mute.
- "Unmute venmo" or "you can tell me about venmo again" lifts it. `alert_mutes`, `alert_mute` and `alert_unmute` (group
  `rules`) are the model's handles for wording the reader does not catch; both check that his own message names the
  subject and asks for it.
- A mute is applied by code where IMPEX speaks first about mail: the important-email watch drops muted mail before the
  model is asked (so a mute also saves the model call), and an email trigger (ADR-0066) takes muted mail as seen without
  firing. A mute reads only the registered domain of the mail's From address ("venmo": `x@venmo.com`,
  `x@email.venmo.com`; never `venmo.evil.example`, the display name, the subject or the snippet): everything else in
  a mail is written by whoever sends it, so a stranger could have hidden a mail by using the muted word (audit E-73).
- When a mute is set, scheduled tasks that mention the subject are named to the model in the confirmation note, so a
  watch he once asked for can be cancelled in the same turn. Plain reminders are never cancelled by code.
- The file is synced between the PC and the server like his rules (`src/cli/sync.ts`); a lift is the newer copy and
  wins. `IMPEX_ALERT_MUTE=venmo,paypal` fixes mutes in `.env` for a copy nobody chats with.

## Not done

- Reminders and watches he set himself are not muted (only email triggers skip muted mail); he cancels those.
- `notify_michael` in a background run is not filtered: that text is IMPEX's own report of work he asked for.
- Nothing in the mailbox is changed, labelled or deleted.

## Consequences

A mute names a sender, not a topic: "stop telling me about payments" stores "payment" and mutes nothing unless a
sender's domain is called that. The confirmation says it mutes mail sent from that address, and `unmute` undoes it.
A forged `venmo.com` sender is left to the mail provider (DMARC); IMPEX does not read authentication headers.

Tests: `test/unit/alert-mutes.test.ts` (the report reproduced, the mute, the trigger, the tools, the app path). All
offline (stub `fetch`, fake model). Not verified against his live mailbox.
