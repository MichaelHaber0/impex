# ADR-0103: Standing go-aheads for business playbooks

Status: accepted (2026-12-02)

## Context

ADR-0101 made business playbooks drafts-first: while a playbook is in force, its sends, posts and payments are held
unless Michael's own words in that task ask for them. That is right for a first run, but Michael's main goal is an
IMPEX that does not bother him for permission. A weekly invoice chase that drafts the same friendly reminders every
week and waits for "send them" is exactly the kind of prompt he does not want. Turning the hold off would let any model
that "helpfully" sends something do so, which is the failure ADR-0101 closed.

## Decision

Michael can give a playbook a standing go-ahead in his own words, once:

- "From now on send the invoice reminders automatically, at most 5 a day"
- "You can reply to customer emails on your own"

`src/playbooks/standing.ts` reads it with plain code from his own message only (the same `onOwnerMessage` path as his
standing rules, ADR-0090: never a scheduled run, a model's text, an email or a web page). It needs a lasting word
("from now on", "automatically", "without asking", "always", ...), a send/reply/post verb given as an instruction (a
question such as "why are you sending ... automatically?" or a description such as "IMPEX automatically sends ..." is not
one; a go-ahead to *draft* lets nothing go out), and a playbook named by its words; a message that also forbids something
is not a go-ahead. A daily limit he names must be read ("up to 5 a day", "two a day"); a limit not read ("2 per week", "a
few a day") saves nothing rather than falling back to the default. An end he
names must be read exactly ("for 2 days", "until Friday", "until December 4", "until 2026-12-04"); any other "until ..."
(except "until I say so") saves nothing, so a misread deadline never becomes no deadline. It is saved in `data/playbook-go-aheads.json`, and the
task gets a note so the reply confirms it in one line with its number.

While a go-ahead is active, `playbookHold` lets that playbook's held sends run, in chat and in scheduled or unattended
runs. Hard limits no go-ahead loosens:

- His standing rules, the business constitution and the emergency stop are checked first (gate order unchanged).
- Words of the task itself that hold sends back ("drafts only", "don't send them yet") win over the go-ahead.
- Spending and deleting are never covered: a payment still needs his words in that task.
- At most `perDay` covered sends a day per go-ahead (10 unless he names a number, never more than 50), counted per
  computer in `data/playbook-go-ahead-counts.json` by local day. A send is counted only after it really ran (or its
  outcome is unknown), through the gate's `ran` hook in the agent loop: a call that is allowed by the hold but refused
  later, stopped or failed uses none of the day's allowance. Once used, further sends are held with a reply that
  says how many wait.
- The governor still applies (taint rules, refusals at `full`, the excluded domains of a business profile).
- It ends when he says so ("stop sending the invoice reminders automatically", "lift go-ahead 2", "stop sending things
  automatically"), on the date he gave ("for 2 days", "until Friday"), or when a newer go-ahead for the same playbook
  replaces it. A message that sets a standing rule is never also read as a go-ahead.

## Consequences

- Routine sends can run unattended without a prompt, which is what Michael asked for, while a model still cannot
  decide by itself to send: only his words create the go-ahead.
- `npm run eval:playbooks` has a 9th scenario: after the go-ahead, a scheduled chase sends exactly one reminder under a
  1-a-day limit and holds the second; it fails with the go-ahead not wired.
- Not synced between the PC and the server: a go-ahead is given on the computer that runs the job. Not live-verified
  against a real mailbox (the evaluation uses a mock Gmail).
