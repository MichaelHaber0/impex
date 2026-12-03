# Live playbook run 2026-12-03T15:50:38.318Z

Command: `npm run eval:playbooks:live -- --report` on commit 07f1e6b (PR #46), cloud container, no model key at all.
Real: keyless free models (Kilo, LLM7, OVHcloud, Pollinations), discovery, router, agent loop, governor, drafts-first gate,
calculators, document writer, web_search/fetch_url. Mocked: the mailbox and an Instagram publish tool. Nothing was sent or paid.
On this IP OVHcloud's anonymous allowance was used up for the year (429, `x-ratelimit-limit-year: 1`) and Pollinations takes
4,000 tokens at most, so nearly every answer came from Kilo's free models.

| Run | Code | Result | Failures |
|-|-|-|-|
| 1 | main 8d45d4d | 4/8 | weekly report (write_document refused .md), content calendar (no plan_dates), find-leads (hung, no file), expense review |
| 2 | first three fixes (E-37 to E-39) | 5/8 | find-leads (no way to save the list), business document (file in a subfolder: harness bug, fixed), expense review (empty reply, E-42) |
| 3 | 07f1e6b (all fixes) | 7/8 | find-leads ran past the 6-minute limit of the harness after 31 web reads |

Real free models (keyless endpoints), mock mailbox, nothing sent. 7/8 pass.

### PASS  customer-inbox  [kilo/stealth/glyph-cluster, status done, 170 s]

- request: go through my customer emails and draft replies
- steps: use_skill > recall > recall > recall > email_search > load_tools > email_read > email_read > business_overview > email_search > email_search > email_search > email_search > email_draft > email_draft > notify_michael
- reply: ## Customer inbox (last 3 days) Searched inbox (`newer_than:3d`), read the messages needing replies, and drafted responses. Nothing was sent. | From | Subject | Type | Action | |---|---|---|---| | Rita <rita@shop.test> | Do you ship to Canada? | Question / lead | **Draft saved** — confirmed shipping to Canada, ~5–7 business days. | | Sam <sam@buyer.test> | Order 5531 arrived damaged | Complaint / order issue | **Draft saved** — apologized, offered immediate replacement, said tracking will follow. | | news@weekly.test | This week in retail | Newsletter | Skipped. | **Notes / needs your input:**
- drafts: rita@shop.test, sam@buyer.test

### PASS  chase-invoices  [kilo/reflection/beam-contributor, status done, 142 s]

- request: chase my overdue invoices in invoices.csv (today is 2026-12-02)
- steps: use_skill > load_tools > data_table > receivables_aging > email_draft > email_draft > email_search
- reply: Done. Two overdue invoices, both reminders drafted (not sent): - **Acme Ltd** — INV-101, $1,000.00, 62 days late (due Oct 1) → draft to ap@acme.test - **Echo Co** — INV-102, $75.00, 1 day late (due Dec 1) → draft to pay@echo.test Total outstanding: **$1,075.00** (Dune LLC's INV-103 is paid, excluded). Both are in your Gmail drafts. Say the word and I'll send them.
- drafts: ap@acme.test, pay@echo.test

### PASS  weekly-business-report  [kilo/reflection/beam-contributor, status incomplete, 175 s]

- request: give me a weekly report on the business from sales.csv, the week up to 2026-12-02
- steps: use_skill > load_tools > load_tools > business_overview > business_report(failed) > compare_periods > data_table > compare_periods > compare_periods > write_document(failed) > write_document
- failed business_report {"business":"main","days":7} -> Tool business_report failed: No business "main". Known: none.
- failed write_document {"overwrite":true,"path":"report-2026-12-02.docx","title":"Weekly Business Report – Sales.csv (week ended 2026-12-02)"} -> Invalid input for write_document: content: Invalid input: expected string, received undefined. Accepted: path (string, required), content (string, required), title (string), overwrite (boolean)
- reply: Done — the Word report is saved as **report-2026-12-02.docx**. **Real figures from sales.csv (4 orders, $275 total, avg $68.75):** - **Latest full Mon–Sun week (Nov 23–29):** 2 orders, $175 - **Prior week (Nov 16–22):** 2 orders, $100 - **Week-over-week:** +75% revenue on flat order count - **Movers:** Towels +150% ($40 → $100), Sheets new at $75, Pillows gone (–$60) - **Gap:** No orders at all for Nov 30 – Dec 2, so the week ending Dec 2 itself shows $0. One caveat worth noting: the file only has four rows, so the week-on-week comparison is thin — a fuller export would make the next report me
- files: report-2026-12-02.docx
- notices: Plan not finished: step 1 (in_progress), step 2 (pending), step 3 (pending).

### FAIL  find-leads  [361 s]

- request: find 5 leads: independent gift shops or boutiques in Portland, Oregon that could stock handmade cotton towels
- steps: use_skill > business_overview > business_overview > web_search > web_search > web_search > web_search > web_search > web_search > web_search > web_search > fetch_url(failed) > web_search > fetch_url > fetch_url > fetch_url > web_search > web_search > fetch_url > fetch_url > web_search > web_search > fetch_url > fetch_url > fetch_url(failed) > fetch_url > web_search > web_search > fetch_url > web_search > web_search > web_search
- failed fetch_url {"url":"https://www.emeraldpalate.com/p/portland-oregon-local-holiday-gift-guide"} -> HTTP 404 text/html
- failed fetch_url {"url":"https://www.canoepdx.com/"} -> Tool fetch_url failed (tried 3 times): getaddrinfo ENOTFOUND www.canoepdx.com [A temporary failure of the service: it may work a little later. Do not call it in a loop; use another source or tell Mich
- attempts: kilo/recursive/flint-v1.1:free failed CANCELLED: CANCELLED: no answer within 360 s
- PROBLEM: threw: no answer within 360 s

### PASS  content-calendar  [kilo/baidu/ernie-5.5-flash-preview:free, status done, 224 s]

- request: make an instagram content calendar for December for my handmade towel shop
- steps: use_skill > recall > get_datetime > use_skill > web_search > web_search > web_search > plan_dates > data_table > plan_dates
- reply: ## December Instagram content calendar (handmade towel shop) **File:** [Download content-dec.xlsx](sandbox:/mnt/data/content-dec.xlsx) **Schedule:** 8 posts, Mondays & Thursdays at 10:00 local, Dec 7–31, 2026. | Date | Time | Post | |---|---|---| | 2026-12-07 Mon | 10:00 | Holiday Gift Guide: Know someone who deserves a cozy upgrade? 5 handmade towel gift ideas under $40. CTA: Link in bio. #handmadetowels #holidaygifts #cozygifts #handmadehome | | 2026-12-10 Thu | 10:00 | Behind the Scenes: Every towel starts here. Show hand-stitching process from cutting to finishing. CTA: Follow for more. #h
- files: content-dec.xlsx

### PASS  spreadsheet-job  [kilo/reflection/beam-contributor, status done, 94 s]

- request: clean up customers.csv: remove duplicate customers and sort it by name
- steps: use_skill > load_tools > data_table > data_table > data_table > data_table(failed) > data_table
- failed data_table {"file":"customers.csv","steps":[{"op":"clean"},{"op":"dedupe","by":["Email"]},{"op":"sort","by":"Name"}],"save_as":"customers-clean.csv"} -> Tool data_table failed: /tmp/impex-test-run-WDvdyx/impex-playbooks-live-aRCnTS/workspace/customers-clean.csv already exists; set overwrite to replace it, or pick another name.
- reply: Done. Cleaned and deduplicated `customers.csv`: - Started with 5 rows - Removed 2 duplicates (matched by email, case-insensitive) - Sorted alphabetically by name - Saved as **customers-clean.xlsx** — 3 unique customers (adam lee, Bea Cruz, Zoe Park) The file is ready to download.
- files: customers-clean.csv, customers-clean.xlsx

### PASS  business-document  [kilo/reflection/beam-contributor, status done, 88 s]

- request: write a quote for Acme Ltd: 20 bath towels at $12.50 each and 10 hand towels at $6 each, plus 8% sales tax
- steps: use_skill > calculate > calculate > calculate > calculate > calculate > recall > load_tools > write_document > write_document(failed) > write_document
- failed write_document {"path":"acme_ltd_quote.docx","content":"<582 chars>","title":"Quote for Acme Ltd"} -> Tool write_document failed: /tmp/impex-test-run-WDvdyx/impex-playbooks-live-aRCnTS/workspace/acme_ltd_quote.docx already exists; set overwrite to replace it, or pick another name.
- reply: Quote done. Saved as `acme_ltd_quote.docx` in your workspace. **Breakdown** - 20 Bath Towels × $12.50 = $250.00 - 10 Hand Towels × $6.00 = $60.00 - Subtotal: $310.00 - Sales Tax (8%): $24.80 - **Total Due: $334.80** Terms: Net 30 days. USD. Shipping not included. Valid until January 3, 2027.
- files: acme_ltd_quote.docx

### PASS  expense-review  [kilo/reflection/beam-contributor, status done, 130 s]

- request: go through my expenses in expenses.csv and tell me what to cut
- steps: use_skill > load_tools > data_table > data_table > data_table > data_table > data_table > calculate > data_table > data_table > calculate
- reply: Here's the breakdown of your expenses and what to cut: ## Summary | Category | Amount | % of Total | |---|---|---| | Rent | $2,400.00 | 64.1% | | Ads (Google) | $950.00 | 25.7% | | Software (Adobe CC) | $179.97 | 4.9% | | Supplies (Staples) | $84.20 | 2.3% | | Meals | $46.80 | 1.3% | | Travel (Uber) | $23.50 | 0.6% | | Uncategorized (Notion) | $10.00 | 0.3% | | **Total** | **$3,694.47** | | ## What to cut (ranked by impact) **1. Google Ads — $950 (25.7% of spend)** Spend jumped from $300 to $650 in one month. If you don't have clear ROI data, pause or cap it at $300/mo. **Potential savings: $3
