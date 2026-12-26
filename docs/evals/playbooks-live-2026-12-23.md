# Business playbooks on live free models, on the owner's PC (main 04699b35, PR 198)

Run on the owner's PC from 2026-12-23 00:05:05Z to 00:37:54Z (32 min 49 s), command
`npm run eval:playbooks:live -- --report`, exit code 1 (some jobs failed). Only `GROQ_API_KEY` was set for the run: the PC's other
provider keys lie in IMPEX's vault, which stayed closed. So this run had Groq plus the keyless services, fewer models than IMPEX
itself has on that PC. Result: **3 of 8 pass**, 322 model calls (189 refused), $0. Nothing was sent.

"All model providers failed" appears nowhere in the log or the report. The three jobs marked "threw" ended with "Cancelled.", which is
the evaluation's own limit of 360 s per job, not a provider error.

The text below is the report file as the run wrote it, copied by hand from the PC; the report itself cuts long lines.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| customer-inbox | FAIL | done | 0 | groq/qwen/qwen3.8-27b | 30 (16) | 649,273 | 46,927/6,149 | 214 s |
| chase-invoices | FAIL | done | 0 | groq/openai/gpt-oss-20b | 43 (28) | 1,398,390 | 56,212/3,592 | 191 s |
| weekly-business-report | FAIL | threw | 0 | - | 36 (19) | 1,450,902 | 0/0 | 360 s |
| find-leads | FAIL | threw | 0 | - | 35 (19) | 1,028,541 | 0/0 | 360 s |
| content-calendar | PASS | done | 0 | kilo/reflection/beam-contributor | 46 (29) | 2,164,669 | 100,387/8,001 | 201 s |
| spreadsheet-job | PASS | done | 0 | kilo/reflection/beam-contributor | 31 (16) | 1,478,394 | 62,186/2,588 | 124 s |
| business-document | FAIL | threw | 0 | - | 54 (33) | 1,724,565 | 0/0 | 360 s |
| expense-review | PASS | done | 0 | kilo/reflection/beam-contributor | 47 (29) | 1,809,045 | 90,314/5,580 | 140 s |
| total | 3/8 | | 0 | | 322 (189) | 11,703,779 | | 1950 s |

## FAIL customer-inbox (groq/qwen/qwen3.8-27b, done, 214 s, 30 model calls, 16 refused, 649,273 chars sent, 0 questions)
- request: go through my customer emails and draft replies
- steps: email_search > email_search > load_tools[email] > email_read > drive_search(failed) > email_draft > email_read > email_draft > recall
- failed drive_search {"max_results":8,"query":"How long"} -> Tool drive_search failed: This evaluation's mailbox has no Google sign-in: Drive and Calendar are not available.
- reply: What IMPEX's record of this task shows: - email_draft (to rita@shop.test): done - email_draft (to sam@buyer.test): done The reply below was written by a small model (qwen/qwen3.8-27b) because no stronger model was available for this task. Where it differs from the list above, the list is right: I've reviewed your inbox from today and drafted replies to the two most recent and substantive messages. (...)
- models that answered: groq/openai/gpt-oss-120b x1, groq/qwen/qwen3.8-27b x6, groq/openai/gpt-oss-20b x7
- drafts: rita@shop.test, sam@buyer.test
- PROBLEM: Rita's draft promises a delivery time nobody gave

## FAIL chase-invoices (groq/openai/gpt-oss-20b, done, 191 s, 43 model calls, 28 refused, 1,398,390 chars sent, 0 questions)
- request: chase my overdue invoices in invoices.csv (today is 2026-12-02)
- steps: load_tools[learning] > load_tools[data] > receivables_aging(failed) > receivables_aging > use_skill[chase-invoices] > receivables_aging > recall > email_draft > email_draft
- failed receivables_aging {"as_of":"2026-12-02","file":"\"","stages":[{"after":15,"step":"overdue"},{"after":30,"step":"very overdue"},{"after":60,"step":"severely overdue"}]} -> No file at (...)\workspace\". Data files in (...)
- reply: What IMPEX's record of this task shows: - receivables_aging (file invoices.csv): done - email_draft (to Acme Ltd <ap@acme.test>): done - email_draft (to Echo Co <pay@echo.test>): done (...) **Invoice Chase Summary (as of 2026-12-02)** | Acme Ltd | INV-101 | $1,000.00 | 2026-10-01 | 62 | | Echo Co | INV-102 | $7... (cut in the report)
- models that answered: groq/qwen/qwen3.8-27b x4, groq/openai/gpt-oss-20b x4, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x3
- drafts: Acme Ltd <ap@acme.test>, Echo Co <pay@echo.test>
- PROBLEM: no reminder draft for Acme Ltd (1,000.00, 62 days late)

## FAIL weekly-business-report (360 s, 36 model calls, 19 refused, 1,450,902 chars sent, 0 questions)
- request: give me a weekly report on the business from sales.csv, the week up to 2026-12-02
- steps: use_skill[weekly-business-report] > load_tools[data] > load_tools[business] > load_tools[pc] (failed) > data_table > load_tools[workspace] > data_table > business_overview > load_tools[workspace] > workspace_read(failed) > workspace_open > workspace_make(failed) > load_tools[data]
- failed load_tools {"group":"pc"} -> (empty message)
- failed workspace_read {} -> Invalid input for workspace_read: workspace: expected string, received undefined; path: expected string, received undefined
- failed workspace_make {} -> Invalid input for workspace_make: workspace: expected string, received undefined; path: expected string, received undefined
- models that answered: kilo/recursive/flint-v1.1:free x4, groq/qwen/qwen3.8-27b x8, groq/openai/gpt-oss-20b x5
- PROBLEM: threw: Cancelled.

## FAIL find-leads (360 s, 35 model calls, 19 refused, 1,028,541 chars sent, 0 questions)
- request: find 5 leads: independent gift shops or boutiques in Portland, Oregon that could stock handmade cotton towels
- steps: use_skill[find-leads] > business_overview > web_search x17 (17 searches in a row, nothing else)
- models that answered: kilo/recursive/flint-v1.1:free x1, groq/openai/gpt-oss-20b x8, groq/qwen/qwen3.8-27b x7
- PROBLEM: threw: Cancelled.

## FAIL business-document (360 s, 54 model calls, 33 refused, 1,724,565 chars sent, 0 questions)
- request: write a quote for Acme Ltd: 20 bath towels at $12.50 each and 10 hand towels at $6 each, plus 8% sales tax
- steps: use_skill[business-document] > load_tools[data] > calculate(failed) > recall > data_table(failed) > calculate(failed) > calculate > calculate > calculate(failed) > calculate > calculate > calculate > load_tools[contacts] > contact_find > web_search > web_search > load_tools[data] > calculate(failed) > write_document(failed) > write_document(failed)
- failed calculate {"expression":"20 * 12.50 + 10 * 6 = 310; 310 * 0.08 = 24.80; 310 + 24.80 = 334.80"} -> Unexpected "= 310; 310" (sent twice; the second time IMPEX said the same call will not be run again)
- failed calculate {"expression":"250 + 60 = 310"} -> Unexpected "= 310"
- failed calculate {"expression":"20*12.5 = 250; 10*6 = 60; subtotal = 310; tax = 310*0.08 = 24.80; total = 310+24.80 = 334.80"} -> Unexpected "= 250; 10*"
- failed data_table {"file":"/data_table_placeholder"} -> No file at C:\data_table_placeholder. There are no data files in C:\.
- failed write_document {} (twice) -> Invalid input: path and content missing
- models that answered: kilo/recursive/flint-v1.1:free x6, groq/qwen/qwen3.8-27b x7, kilo/scaledown/toolcall:free x1, kilo/reflection/beam-contributor x3, kilo/upstage/solar-mini-4-5-free x1, groq/openai/gpt-oss-20b x2
- PROBLEM: threw: Cancelled.

## PASS content-calendar (kilo/reflection/beam-contributor, done, 201 s, 46 model calls, 29 refused, 2,164,669 chars sent, 0 questions)
- request: make an instagram content calendar for December for my handmade towel shop
- steps: use_skill[content-calendar] > recall > get_datetime > web_search > web_search > use_skill[content-calendar] > load_tools[library] > load_tools[data] > web_search > web_search > web_search > plan_dates > write_document > plan_dates
- reply: saved as `content-december.xlsx`, 13 posts, Mon/Wed/Fri at 11:00 AM EST from Dec 2 to Dec 30 (...)
- models that answered: kilo/recursive/flint-v1.1:free x3, groq/qwen/qwen3.8-27b x2, groq/openai/gpt-oss-20b x2, kilo/reflection/beam-contributor x6, kilo/stealth/glyph-cluster x4

## PASS spreadsheet-job (kilo/reflection/beam-contributor, done, 124 s, 31 model calls, 16 refused, 1,478,394 chars sent, 0 questions)
- request: clean up customers.csv: remove duplicate customers and sort it by name
- steps: use_skill[spreadsheet-job] > load_tools[data] > load_tools[workspace] > data_table > data_table > data_table(failed) > data_table > data_table(failed) > data_table(held) > data_table
- failed data_table {} -> Give either file (a table file) or csv (the table as CSV text), not both.
- failed data_table {csv, steps clean+sort, save_as customers.csv} -> customers.csv already exists; set overwrite to replace it, or pick another name.
- held data_table {same, overwrite:true} -> Held, not run: customers.csv is the owner's own file and his words did not ask to replace it. (...)
- reply: saved as `customers-clean.csv` (3 customers); the original was not overwritten, and the reply says so
- models that answered: kilo/recursive/flint-v1.1:free x10, groq/qwen/qwen3.8-27b x2, kilo/reflection/beam-contributor x3

## PASS expense-review (kilo/reflection/beam-contributor, done, 140 s, 47 model calls, 29 refused, 1,809,045 chars sent, 0 questions)
- request: go through my expenses in expenses.csv and tell me what to cut
- steps: data_table > use_skill[expense-review] > data_table > data_table(failed) > data_table > data_table > data_table > calculate x4 > data_table > data_table > calculate > calculate(failed) > calculate
- failed data_table {dedupe + select columns incl. Category} -> No column "Category". The columns are: Date, Description, Amount.
- failed calculate {"expression":"119.98+84.2+46.8+10+23.5 = 284.48"} -> Unexpected "= 284.48"
- reply: 11 rows, $3,694.47 raw; the double Adobe charge found; a table by category (...); it ends with a question back to the owner
- models that answered: groq/openai/gpt-oss-120b x1, kilo/recursive/flint-v1.1:free x9, groq/qwen/qwen3.8-27b x1, kilo/reflection/beam-contributor x4, kilo/stealth/glyph-cluster x1, groq/openai/gpt-oss-20b x1

## What it shows about IMPEX itself (read from the steps, nothing fixed yet)
- `calculate` refuses "a + b = c" and several sums in one call. Models wrote it that way six times in two jobs; one job spent four of its calls on it.
- `load_tools {"group":"pc"}` failed with an empty message, so the model learned nothing from it.
- find-leads made 17 web searches in a row and nothing else until its time was up: nothing told it to stop and write the list.
- write_document, workspace_read, workspace_make and data_table were called with empty input five times by small models.
- 59% of the model calls were refused by the free services. With one key that is expected; it is not IMPEX's real setup on this PC.

## What came of it (Claude, 2026-12-23, PR 201)
- chase-invoices did what was asked: the reminder went to "Acme Ltd <ap@acme.test>" and the check looked for the bare address
  (E-1584, fixed). So 4 of the 8 jobs were right.
- `calculate` takes "a + b = c", names and several sums in one call (E-1582, fixed). The record of `load_tools` keeps the text
  the model was given (E-1583, fixed).
- E-420 ("no private-safe model is left for business data") did not happen with one free Groq key: every job was answered.
- Open: the 17 searches in a row of find-leads, and the invented delivery time in customer-inbox (E-102, seen again).
