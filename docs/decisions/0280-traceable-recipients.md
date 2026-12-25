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

## Amended 2026-12-23 and 24 (E-907, E-1205, E-1487, E-1488, E-1496, E-1497)
- **How he gives an address does not matter.** Said aloud and transcribed ("jane at acme dot example"), written with spaces or
  hidden from robots on a page ("jane [at] acme.example"): the address the model writes is looked up in the text as typed,
  whole words only. It is never read out the other way round, so "look at acme.example" offers no address. Words that only
  sound like one ("ask Jane at acme.example") make it a guess, unless IMPEX had just asked for the address.
- **His "yes"** to a question the address or number stands in ("Is it jane@acme.example?", "I will write to ... Is that ok?")
  makes it known. A yes to another question ("I could not trace x@y.z. Shall I look it up?"), to "this one or that one?", or
  one that asks back ("Yes? Who is that?") does not (`askedAbout`, `saysYesTo`, `confirms`).
- **A guess is used only after he saw it.** What the model reads off a picture he sent (code cannot check it; his next ten
  messages) or out of such words may be kept as a contact's, with a mark (`unsureEmails`, `unsurePhones`). Before anything goes
  there, or it is kept anywhere else, he is asked once, at every autonomy level and in every later conversation. His yes settles
  it: for the rest of the conversation (`addresses` on the tool message) and in the contact. It was a refusal, so "save this
  card" failed. Without a picture an address nothing gives is refused as before.
- **What IMPEX made up stays made up** (E-1496, E-1497). A tool that repeats an address the model wrote first ("No contact
  matches ...") gives nothing, in whatever form either wrote it. IMPEX's own words shown again (his other conversations in the
  prompt, `recall_past`, `notification_history`, a goal's notes) stand on lines that begin with `OWN_LINE` and prove nothing. His
  notes, rules and other chats are traced before the conversation, so what he gave there is his however often IMPEX repeats it.
- **Text kept for later** (`Tool.keepsText`: notes, contacts' notes, lists, reminders, scheduled tasks, goals, skills) may hold
  only addresses and phone numbers that can be traced: in a later run they count as something he said or IMPEX knows. A number
  is looked for inside neighbouring groups of digits, and a country code the model adds is no reason to refuse keeping it.
- A call's input is read string by string: read as JSON, an address after a line break was not seen as the model's own.

## Limits
Accepted (lead engineer, 2026-12-23): an address split across a line is refused, with the address named; an internationalized one
passes only exactly as he typed it, because a look-alike cannot be told from the real one; a name that is not a contact binds to
any address that holds the name (as before), since nothing else says who that person is; notes saved before this change stay. A
file IMPEX wrote earlier makes its addresses known when it is read again: one it made up in a draft saved as a workspace file is
not caught when that file is mailed in a later conversation. A number saved with a country code the model added is asked about
once in a contact, and counts as given in a list or a note.
All mocked: scripted models and fake mail tools, also in the independent review's random conversations (100 of them on the
last code: nothing sent to an address nobody gave, nothing he gave refused); nothing live.
