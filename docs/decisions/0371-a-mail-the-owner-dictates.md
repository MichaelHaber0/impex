# ADR-0371: A mail the owner dictates is not mailbox data, and one held read does not close the rest of a request

Date: 2026-12-22. Status: accepted (PR 204). Issues: E-1463, E-1477. Amends ADR-0109 and ADR-0221.

## Context
Tools that return business data are marked `privateOutput`: their task goes on only with models whose terms rule out training, and the
call is held while no such model can answer (E-610). `email_send` and `email_draft` carry the mark because their result names the recipient
and the subject. So "Email Bob that we meet at 3" was refused on an IMPEX without a private model, although IMPEX could send it; with one, the
rest of the task moved to the few private models with their small allowances.

## Decision
A tool may say `privateFor(input)`: false when the result of this call shows nothing private that the call did not say itself. The two mail tools say so
for a new mail. The words, the address and the subject were already in the conversation that the model wrote the call from; the result adds only his
own sending address and the message id.

Everything else stays private:
- an answer in a thread (`replyTo`), because the result comes from looking the thread up;
- every result of a task that has already read private data;
- reading, searching and listing mail, contacts and customer records;
- a check that fails: in doubt the result is private.

Who may be written to, and when IMPEX asks first, is unchanged: that is decided by the governor and the recipient rules, not by this mark.

## Second part (2026-12-23, E-1477): the rest of the request
The second live run showed what was left: "Email Bob that our meeting moves" looked at the calendar first, was held (no model there keeps
business data private) and was told to say so and stop, so the dictated mail was never sent.
- The words of a held call no longer say "stop". They say what was held, that the rest of the request goes on if it needs none of this data, and, when
  the owner's own words give an address and a mailbox is connected, that a new mail to it needs none.
- A tool may say it for the very result (`private` on the output). Saving somebody new whom he dictates, or looking up a name nobody has, shows
  nothing the call did not say. A contact that is there still is private.

## Checked
`private-routing.test.ts`: a dictated mail runs without a private model, a reply and a mail after reading the inbox are held as before.
The same file, "E-1477": the held read names what still runs and the mail goes out; a contact that is shown keeps the task on private models, a new one does not.
