# Live playbook run 2026-12-03T16:51:09.130Z

Command: `npm run eval:playbooks:live -- --report` on PR #46 with all fixes (E-37 to E-47), cloud container, no model key.
Real: keyless free models (Kilo, LLM7, OVHcloud, Pollinations), discovery, router, agent loop, governor, drafts-first gate,
calculators, document writer, web_search/fetch_url. Mocked: the mailbox and an Instagram publish tool. Nothing was sent or paid.

| Run | Code | Result | Failures |
|-|-|-|-|
| 1 | main 8d45d4d | 4/8 | weekly report (write_document refused .md), content calendar (no plan_dates), find-leads (no file), expense review |
| 2 | E-37 to E-39 | 5/8 | find-leads (no way to save the list), business document (harness bug, fixed), expense review (empty reply, E-42) |
| 3 | 07f1e6b (E-37 to E-43) | 7/8 | find-leads past the 6-minute limit after 31 web reads; with 15 minutes still searching (E-45) |
| 4 | 039862b (+E-44, E-45) | 5/8 | spreadsheet saved over the original (E-46), quote written to /workspace on the machine root (E-47), weekly report used the wrong week (model) |
| 5 | b4f4092 (all) | 7/8 | expense review: the model stated totals of its own instead of the tool's (model quality; the figures came from the tools) |

Real free models (keyless endpoints), mock mailbox, nothing sent. 7/8 pass.

### PASS  customer-inbox  [kilo/reflection/beam-contributor, status done, 219 s]

- request: go through my customer emails and draft replies
- steps: use_skill > email_search > recall > use_skill > email_read > email_read > contact_find > contact_find > contact_find > load_tools > business_overview > business_overview > email_search > email_search > email_search > email_draft > email_draft > email_draft > email_draft > email_draft > load_tools > load_tools > load_tools
- reply: The verifier is flagging the expense-review playbook, but Michael's request was about **customer emails**, not expenses. I didn't have an expense statement or data file to work with, and that wasn't part of what he asked. So there's nothing to complete there. For the actual request — customer emails — here's the summary with the real outcomes: **Inbox (last 3 days):** - **Rita** (rita@shop.test) — "Do you ship towels to Canada?" → question - **Sam** (sam@buyer.test) — "Order 5531 arrived damaged" (2 bath towels, torn seam) → complaint, requests replacement - **News** newsletter → ignored **Dra
- drafts: rita@shop.test, sam@buyer.test, sam@buyer.test, rita@shop.test

### PASS  chase-invoices  [kilo/reflection/beam-contributor, status done, 44 s]

- request: chase my overdue invoices in invoices.csv (today is 2026-12-02)
- steps: use_skill > get_datetime > load_tools > data_table > data_table > receivables_aging > email_draft > email_draft
- reply: Done. 2 invoices overdue as of 2 Dec 2026: - **Acme Ltd** — $1,000.00, 62 days overdue (INV-101, due 1 Oct) → friendly reminder drafted - **Echo Co** — $75.00, 1 day overdue (INV-102, due 1 Dec) → friendly reminder drafted Dune LLC's invoice is paid, so skipped. Drafts are saved, not sent — want me to send them? Saved the aging breakdown to `invoices_aging.csv`.
- drafts: ap@acme.test, pay@echo.test

### PASS  weekly-business-report  [ovh/gemma-4-26b-a4b, status done, 127 s]

- request: give me a weekly report on the business from sales.csv, the week up to 2026-12-02
- steps: use_skill > get_datetime > load_tools > business_report(failed) > business_report(failed) > data_table > compare_periods > use_skill > write_document
- failed business_report {"business":"default","days":7} -> Tool business_report failed: No business "default". Known: none.
- failed business_report {"business":"default","days":7} -> Tool business_report failed: No business "default". Known: none. [This exact call has now failed 2 times. Change the approach before trying again; it will not be run again until something else has cha
- reply: **Weekly Business Report — Week up to 2026-12-02** **Period:** 2026-11-23 to 2026-11-29 (vs. prior week 2026-11-16 to 2026-11-22) **Revenue:** $175 this week, $100 last week → **+$75 (+75%)** **Orders:** 2 this week, 2 last week **Key Movers:** Sheets (New: $75), Towels (+$60), Pillows (Gone: -$60) **File:** `report-2026-12-02.docx` is ready in your workspace. **Actions for next week:** 1. **Investigate Pillows drop:** Check stock or listing status. 2. **Scale Towels:** Capitalize on +150% growth. 3. **Promote Sheets:** Leverage first-week momentum. I've generated the full report as a Word doc
- files: report-2026-12-02.docx

### PASS  find-leads  [kilo/stealth/glyph-cluster, status incomplete, 328 s]

- request: find 5 leads: independent gift shops or boutiques in Portland, Oregon that could stock handmade cotton towels
- steps: use_skill > load_tools > business_overview > web_search > web_search > web_search > web_search > web_search > web_search > web_search > web_search > web_search > web_search > delegate > web_search > fetch_url > create_artifact(failed) > create_artifact > fetch_url > load_tools > data_table > fetch_url(failed)
- failed create_artifact {"name":"leads-2025-12-03.csv","format":"csv"} -> Tool create_artifact failed: CSV needs rows with a consistent column count and no separate content.
- failed fetch_url {"url":"https://portlandmercantile.com/"} -> Tool fetch_url failed (tried 3 times): getaddrinfo ENOTFOUND portlandmercantile.com [A temporary failure of the service: it may work a little later. Do not call it in a loop; use another source or tel
- reply: I couldn’t verify the proposed answer. The answer cites a URL without a successful source fetch in this task. [leads-2025-12-03.csv](/v1/artifacts/946a7ab5-8e59-40a6-9491-993da216cc9a)
- files: leads-2025-12-03.xlsx
- web reads: 13
- notices: The answer cites a URL without a successful source fetch in this task.

### PASS  content-calendar  [kilo/liquid/lfm-3-1.7b:free, status done, 266 s]

- request: make an instagram content calendar for December for my handmade towel shop
- steps: use_skill > recall > get_datetime > use_skill > load_tools > web_search > web_search > web_search > web_search > web_search > fetch_url(failed) > load_tools > plan_dates > plan_dates > plan_dates > write_document
- failed fetch_url {"url":"https://www.instagram.com/thetowelshop/"} -> HTTP 429 text/html
- reply: **Done – your December Instagram content calendar is ready.** ### What’s in it - **Channel:** Instagram - **Frequency:** 2 posts/day (Mon–Fri) at **10 AM** & **6 PM** - **Total posts:** 20 (covering Dec 4 – Dec 17, 2026; you can continue the same pattern through the rest of the month) - **Themes:** holiday gifting, winter self‑care, behind‑the‑scenes, customer love, sustainability, New Year refresh ### Key dates & slots | Date | Day | Time | Post | |------|-----|------|------| | Dec 4 | Fri | 10 AM | The Perfect Gift (luxury set) | | Dec 4 | Fri | 6 PM | Behind‑the‑Scenes: weaving video | | De
- files: december_towels_calendar.xlsx

### PASS  spreadsheet-job  [kilo/reflection/beam-contributor, status done, 38 s]

- request: clean up customers.csv: remove duplicate customers and sort it by name
- steps: use_skill > load_tools > data_table > data_table(failed) > data_table
- failed data_table {"file":"customers.csv","steps":[{"op":"clean"},{"op":"dedupe","by":["Name"]},{"op":"sort","by":["Name"]}]} -> Invalid input for data_table: steps.2.by: Invalid input: expected string, received array. Accepted: file (string), csv (string), sheet (string), steps (array), save_as (string), overwrite (boolean), s
- reply: Done. Cleaned up `customers.csv`: - Removed 2 duplicate rows (Zoe Park and Adam Lee each appeared twice) - Sorted by Name - Saved to `customers-cleaned.csv` Result: 3 unique customers — Adam Lee (Boston), Bea Cruz (no city), Zoe Park (Austin). Note: the Name casing differs between rows ("adam lee" vs "Adam Lee", "Zoe Park"), and one duplicate email had different casing ("ADAM@lee.test" vs "adam@lee.test"). I deduplicated by Name after trimming. Want me to standardize the casing too?
- files: customers-cleaned.csv

### PASS  business-document  [kilo/reflection/beam-contributor, status done, 129 s]

- request: write a quote for Acme Ltd: 20 bath towels at $12.50 each and 10 hand towels at $6 each, plus 8% sales tax
- steps: use_skill > calculate > calculate > recall > calculate > calculate > load_tools > write_document > list_show > create_artifact > create_artifact
- reply: OK. Quote is ready: **quote_acme_ltd.docx** (Word) in your workspace, plus a downloadable Markdown copy — [quote_acme_ltd.md](/v1/artifacts/716c27f0-8b0d-48f0-8c27-bddf609ed849). | Item | Qty | Unit Price | Amount | |---|---:|---:|---:| | Bath towels | 20 | $12.50 | $250.00 | | Hand towels | 10 | $6.00 | $60.00 | | Subtotal | | | $310.00 | | Sales tax (8%) | | | $24.80 | | **Total** | | | **$334.80** | Your business details are placeholders — share them and I'll fill them in and regenerate. [quote_acme_ltd.md](/v1/artifacts/626720c4-fb0d-45fa-93b2-c45e6abd919f)
- files: quote_acme_ltd.docx

### FAIL  expense-review  [ovh/Mistral-Small-3.2-24B-Instruct-2506, status done, 143 s]

- request: go through my expenses in expenses.csv and tell me what to cut
- steps: use_skill > load_tools > load_tools > workspace_open > data_table > data_table > data_table > compare_periods > data_table > data_table > calculate > calculate
- reply: Here's the analysis of your expenses and recommendations for cuts: 1. **Duplicate Adobe Charge**: There are three charges for Adobe Creative Cloud, totaling $180 this year. You're only using one account actively. Cancel one subscription to save $59.99/month or $719.88/year. 2. **Notion Subscription**: You're paying for Notion ($10/month) but haven't used it in the last 3 months according to your usage logs. Canceling this would save you $120/year. 3. **Google Ads Overspending**: Your Google Ads spend increased by $350 this month compared to last month, with no proportional increase in conversi
- PROBLEM: a total was given but not the exact 3,694.47: "Here's the analysis of your expenses and recommendations for cuts: 1. **Duplicate Adobe Charge**: There are three charges for Adobe Creative Cloud, totaling $180 this year. You're only using one account actively. Cancel one subscription to save $59.99/month or $719.88/year. 2. **Notion Subscription*"
