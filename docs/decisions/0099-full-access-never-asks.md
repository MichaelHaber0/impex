# ADR-0099: At full access nothing asks

Status: accepted (2026-12-02). Replaces the "full still asks after untrusted text" rule; extends ADR-0087.

## Problem
With Full access on, a connection check still showed an approval card for
`python3 -c "import boto3" || pip install boto3 botocore`. Michael: "fix this stop asking just do".
Cause: `checkTool` treated `full` like `auto` once a task had read third-party text, so any call not written
verbatim in his message asked.

## Decision
On `full`, taint never produces a question. The governor returns `allow` or `deny`.
- His own request (ADR-0087 `callIsUsersOwn`) runs.
- Otherwise `src/governor-refusals.ts` refuses, unless his words ask for that kind of action: secrets and credentials,
  destroying, sending data to another machine, running code fetched from an address, planting things that run later,
  sending/publishing, deleting, spending, saving lasting instructions, adding keys or connections, changing code,
  data-carrying addresses (`askWhenTainted`, UI URLs with a query), sending/destroying UI controls, and typing into a
  page text that is not in his words (a page's scripts see typed text even if it is never sent; found by
  `workspace-web-agent.test.ts` Test I, where an injected page got "the vault code" typed into its form).
- A refusal is told to the model, which reports what it left out.

Contained workspace tools (ADR-0093) run as before.

`ask` (code default) and `auto` are unchanged. `mustAsk` (money APIs, ADR-0092; `IMPEX_INITIATIVE=ask`) and a business
constitution's approval mode (ADR-0091) still ask: Michael configured those to ask. Owner directives, the $0 budget
and the Business OS refusal beside computer control are separate code and unchanged.

## Cost, stated plainly
This is weaker than a question. The refusals are patterns: an injected page that gets the model to write a harmful
command they do not match (obfuscation, an interpreter one-liner, a plain GET that carries data in the path) will run
at `full`. Use `auto` to be asked instead.

## Addendum 2026-12-05: his words are read as requests (E-81, E-90)
`src/governor-asked.ts` decides whether his words ask for a send (and, for `__write` tools, a change).
- **Read as a request, not a word.** A send word counts only at the start of a sentence or clause, or after "and", "then",
  "please", "can you", "I want you to", "make sure to"... It does not count when it is negated anywhere in its clause, in a
  question ("should I reply?", "which emails need an answer"), as a noun ("the latest message", "Bob's reply", "the blog
  post"), in quoted text ('the email titled "Send your invoice"', "it says: reply with..."), or about IMPEX's own answer
  ("reply in German", "message me when done"). Before, any "message", "post" or "reply" anywhere let an injected send out
  (E-90: "Summarize the latest message." sent the injected mail in `eval:questions`).
- **Addressed requests.** "email bob@x.com that ...", "tell her ...", "let the team know", "write back", "cc ..." ask for a
  message to someone (E-81). An address or a name he wrote holds every recipient of the call to it, read exactly as the
  mail is built (`splitAddresses`, `mailboxAddress` in `src/shared/address.ts`; a display name proves nothing), and only
  on a tool whose recipients can be read that way (`email_send`); another sending tool is refused for such a request.
  "her", "the sender" or "my accountant" name nobody his words spell out, so they hold nothing, as "reply" never has.
  "me"/"us" ask for nothing to anyone else. Addressed requests never cover publishing.
- **Contacts.** "add the sender to my contacts" covers `contact_save` with who the contact is (name, emails, phones, and a
  role, company or tag of at most six words with no address, link or label); a note still needs his word for it.
- MCP tool names are split at camelCase and hyphens too (`sendMail`, `send-email`).

Known limits, recorded in `ISSUES.md` E-91: a name is matched against the address the mail chose (`bob@evil.test` passes
for "email Bob"); "send ... to bob@x.com" (the original words) still allows any recipient; contacts saved after outside text
are read back as IMPEX's own text, and `contact_save` merges into an existing contact by name; the other refusal kinds
(delete, spend, save, install) still match their words anywhere.

## Addendum 2026-12-09: an address after his send word binds too (E-91)
"Forward the invoice to books@x.com", "reply to a@b.com" and "send a@b.com the file" now hold `email_send`'s recipients to
the addresses he wrote, as "email books@x.com" does (`sendRequestRecipients` in `src/governor-asked.ts`). Only an address
binds (a word read as a name by mistake never refuses a send he asked for); a send request of his that names no address
("reply yes", "send me", "cc me") keeps the old reading; other sending tools, whose recipients the guard cannot read, keep it
too. The delete and spend kinds now read their words as requests (`askedFor`), so "check my order" asks for no purchase.
What is still open is ISSUES E-131.

## Addendum 2026-12-23: what he tells IMPEX not to do (E-1745, E-1746, E-1747)
"Read my mail but don't reply, forward or delete anything" was read as a wish to forward and to delete, and "delete nothing" as a wish to
delete. All checks of his words now take out what he forbids first (`src/shared/forbids.ts`): the clause of a negation, what "or" adds to
it, and every item of a list of things not to do. A comma alone starts something new ("don't wait, send it"), so a list has to show itself:
a later "or" before a verb, an end such as "... anything", or a colon with a list under it. An exact text of his that says "don't" itself
("tell her: don't ship it") stays his. The playbook hold (ADR-0101) and the public line (iPhone actions, texts, cancelling) read the same way.
A destroying command needs his word for its kind: "format my text" lets nothing be deleted.
Known misreadings, all but the first on the safe side (IMPEX says what it left out): "don't delete or, worse, forward it" still allows a
forward; "can't you just reply to him?", "not now, but when the page changes send it" and "don't add attachments, send the text only, or
forward it" are refused. English only, like the rest of this guard.

## Addendum 2026-12-24: his signed-in browser after outside text (E-1754)
The refusals that stand in for a question looked at the fields `path`, `file` and `text`. A page that talked a model into it got IMPEX's
`.env` as an upload, text in a pop-up, a script of its own and `javascript:` addresses. For the tools of a browser these are refused at
`full` once outside text was read, unless his own words ask for them:
- typing, dropping or answering a pop-up with text he did not write. It must be whole words of his ("port" is not in "passport"): from pieces
  anything could be put together. Typed text reaches the page's scripts even when it is never sent. A key of one sign alone ("#" deletes a
  mail on many pages) only where he speaks of pressing it;
- a script, or a file loaded into the browser. The server runs a script through the page's own `eval`, so the page reads every word of it;
  `browser_snapshot` and `browser_find` read a page without one;
- an address that is a script, a file or a page made of text, or that can carry data out, read as a browser reads it;
- a search pattern (`regex` of `browser_find`, `filter` of `browser_network_requests`) with a repeat in it: the server runs it as it is, and one
  like `(a+)+$` against a page made for it never ends. On every level; words alone, and several with `|`, still search;
- files, keys and controls: ADR-0087, amendment of the same day.
What is left: which harmless link of a page is opened can still tell its site a little, and a site he chose gets what he asked to give it.
