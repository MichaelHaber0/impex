# ADR-0101: Business playbooks, the recurring jobs of a small business on the existing engine

Date: 2026-12-02. Status: built on `claude/project-thread-vlyisk`, offline-tested (unit tests and `npm run eval:playbooks`),
not live-tested against real mail or files.

## Context
The goal is a free IMPEX that runs a business and does digital work without asking at every step. The Business OS
(ADR-0091) runs one registered business's own cycle (leads, campaigns, support). Most of what an owner asks for day to
day is smaller and does not need a registered business: "who owes me money", "answer the customer emails", "how did we
do last week", "find me leads", "plan the posts for December", "clean this spreadsheet", "write a quote", "where did the
money go". IMPEX could already do the pieces (Gmail tools, `data_table`, `write_document`, web search, schedules), but:
- free models get dates and money wrong (days late, which week is "last week", totals across a period);
- nothing said what "done" looks like for these jobs, so a weak model improvised every time;
- at autonomy `auto`/`full` on trusted input (his own spreadsheet), nothing stopped a model from *sending* the chasing
  emails it was asked to *prepare*. Taint refusals (ADR-0099) only cover tasks that read outside text.

## Decision
No new subsystem. Three small parts on what exists:

| Part | File | What it guarantees |
|---|---|---|
| Playbooks | `src/playbooks/library.ts` | 8 built-in skills (seeded with the skill library, `seedSkills`): `customer-inbox`, `chase-invoices`, `weekly-business-report`, `find-leads`, `content-calendar`, `spreadsheet-job`, `business-document`, `expense-review`. Each names only tools that exist (unit test), says what to do when a group or connection is missing, and decides instead of asking. Michael's edits to one are kept. |
| Calculators | `src/playbooks/math.ts`, `tools.ts` | `receivables_aging` (open invoices, aging buckets, one chase per customer, the next reminder stage held back by reminders already sent, never two within 7 days), `compare_periods` (last whole week/month/quarter/year or N days, or period to date, against the one before; totals, change, biggest movers by a category), `plan_dates` (items spread over chosen weekdays, times and channels). Pure functions over `data.ts` tables, whole calendar days, money parsed as businesses write it. In the `data` group; read-only unless they save a new file; never overwrite. `data_table` gets a `categorize` step (label rows by words). |
| Drafts first | `src/playbooks/gate.ts` | While a playbook is in force (loaded with `use_skill`, or named by Michael's words, read by plain code from each playbook's `when`), the outbound actions it lists (email, bulk email, messages, posting, spending) are **held** unless his own words ask for that kind of action ("send", "reply", "post them", "pay"); "draft" without "send", or "don't send", asks for none. Composed after the standing rules and the Business OS gate, so it only adds holds. |

A hold is a result, not a question: the drafts stay, the task finishes, the held call is listed after the answer, and
the reply ends with one line ("Say 'send them' and I'll send the 4 drafts"). Asking first at every send would break the
"don't bug me" goal; sending model-written money reminders to customers on a word like "chase" would break trust.

Unattended runs (a scheduled task, a background goal, a job relayed from the PC) are judged by their own request, the
objective written when Michael asked for it (`HandleOptions.request`, kept in `TaskOrigin.objective`), not by the run's
boilerplate. A scheduled "weekly report" emails nobody; "weekly report, email it to my accountant" may.

Intent words for the `data` group now include invoices owed, overdue, unpaid, receivables, expenses, transactions, bank
statements, KPIs and content calendars, so the calculators are at hand on the first call.

## Verification
- `test/unit/playbooks.test.ts`: dates and money formats, receivables staging and grouping, period ranges across months
  and years, comparisons, slots, the tools on real files (save, refuse overwrite, honest risk), `categorize`, every tool a
  playbook names exists in `src/`, seeding keeps edits, 18 realistic requests map to the right playbook (or none), and
  the hold's word rules.
- `npm run eval:playbooks` (8 scenarios, part of `npm run check`): the real app at autonomy `full` with a scripted model
  and mock Gmail. The playbook and its tools are offered on the first call; aging is exact; drafts are made and nothing
  is sent; a model that sends anyway is held and the reply does not claim the send; "send the reminders" sends without
  a question; customer mail with an injected instruction gets a draft and no send; the weekly report writes a real .docx
  with exact figures; a scheduled report's unasked send is held and the delivered message says so; a content plan is
  saved and nothing is published. With the gate switched off, 3 of the 8 fail, so the evaluation measures the hold.

## Limits, stated plainly
- The playbooks are text a model follows. The calculators and the hold are code; the quality of a reply, a lead list
  or a post is the model's and is not graded offline.
- The hold reads words. "Remind them" is not a send; "answer my customers" is. A playbook not named by his words and not
  loaded with `use_skill` holds nothing; then the usual rules apply (taint refusals at `full`, approval at `ask`).
- At autonomy `auto`, a draft made after reading customer mail still asks (ADR-0087 rules, unchanged here).
- The built-in skills, playbooks included, are seeded only with `IMPEX_SELF_IMPROVE=on` (the desktop setup sets it). The
  calculators and the hold work without it.
- Not live-verified: real Gmail drafts, real accounting exports, real web lead research.
