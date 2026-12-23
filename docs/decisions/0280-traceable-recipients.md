# ADR-0280: Recipients IMPEX can trace

2026-12-16. Status proposed. Closes E-256 (P1) and E-131; review findings E-900..E-906, what is left E-907.

## Context
In the live everyday pack (2026-12-09) a weak model drafted the landlord's reply to `mark@flats.test`, an address that
appears nowhere: the landlord wrote from `landlord@flats.test` (E-256). Nothing stopped it at any autonomy level: at `ask`
Michael would have been asked to approve a draft to an invented address, at `auto` or `full` before outside text it simply ran.
Separately, the full-access guard (ADR-0099, E-81/E-91) did not know who "me" is, so "send me the summary" let any recipient
through, and a name he wrote ("email Bob") bound to whatever address a mail chose (E-131).

## Decision
1. **No invented recipient, at every autonomy level** (`src/governor-recipients.ts`, first check in `checkTool`). A call that
   is not read-only (and not a contained workspace change) and carries an "@" under a recipient-like key (`to`, `cc`, `bcc`,
   `recipients`, `toRecipients`, `attendees`, `email`, `emailAddress`, `sendTo`, `replyTo`, `shareWith`, `members`, ...;
   compared without case or separators, at any depth) runs only when every such token is one exact ASCII address that the
   task can trace. Otherwise it is refused (a deny, not a question: it is not Michael's decision) with the address named and
   up to ten addresses the task does know, so the model can use the right one or say whose address is missing.
2. **What "traceable" means** (`traceAddresses`, decided by code from the conversation, never from the model's answer):
   his own messages (an unattended run counts its request, not its objective, which holds IMPEX's notes); successful results
   of registered tools that read the world, read from the whole saved conversation (`traceFrom`), not the shortened copy the
   model sees; the system prompt (his memory and rules); his saved contacts; his own addresses. Never: the model's answers or
   tool inputs, an address the model wrote before anything else gave it (so a result that echoes the call adds nothing),
   failed calls and refusals, `update_plan`/`load_tools` results, IMPEX's internal notes, and outputs of tools marked
   `modelWrittenOutput` (delegate, team, ultracode, ask_chatgpt). A compaction summary carries the addresses its part could
   trace as a field (`ChatMessage.addresses`), since its prose is model text.
3. **Who "me" and a name are** (full-access guard, `governor-asked.ts`, `governor-refusals.ts`): with a `PeopleBook`,
   "send me", "email me", "cc me", "forward it to my inbox/phone" give `self`, which binds `email_send` to his own addresses
   (`IMPEX_OWNER_EMAILS` plus the connected Gmail accounts); none known: refused, naming the setting. A name binds to the
   addresses saved for his contact of that name; addresses marked as from outside text do not count; a name that is not a
   contact keeps the old reading. An address he typed always passes. A second send word with no address ("and reply yes to
   Rita") no longer lifts a binding he gave elsewhere; a send word inside "that ..." is what the message says.
4. **Contact provenance** (`src/memory/contacts.ts`): an address or note that reaches a contact while the task has read
   outside text (`ToolContext.tainted`) is marked (`outsideEmails`, `notes[].outside`), shown to the model as "from outside
   text", and never binds a name. The mark goes only when a task of his whose words give the address saves it again. After
   outside text, a save may not add an address to a contact he already has (same name) unless his words give it.

## Consequences
- `npm run check` stays green; fixtures in older tests (seven files) had the model write to addresses nobody gave: their requests now
  name the address (the assertions are unchanged).
- `eval:questions` stays at HABITS_MAX 0 and GAPS_MAX 0: a legitimate send to an address from the mail being answered, his
  words or his contacts is untouched.
- Cost: one scan of the conversation per task and one of the task's own messages per non-read-only call; the known set is
  capped at 5,000 addresses.

## Limits (E-907)
A memory note the model saved in an earlier conversation still makes an address known once the call that wrote it has left
the history. Addresses split across a line or written "bob @ x.com" and internationalized addresses are refused. Phone
numbers are marked and asked about where a text goes to a contact (E-1205, ADR-0316), and not checked elsewhere. A name that is not a contact binds to any address that holds the name (as before). All mocked:
scripted models and fake mail tools; nothing live.
