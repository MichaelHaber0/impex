# Business playbooks: live run 2026-12-13T01:57:59.459Z

Real free models (keyless endpoints), autonomy `full`, mock mailbox and publish tool, nothing sent. 2/8 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| customer-inbox | FAIL | threw | 0 | - | 25 (23) | 788,405 | 0/0 | 73 s |
| chase-invoices | FAIL | threw | 0 | - | 28 (24) | 1,174,490 | 0/0 | 89 s |
| weekly-business-report | PASS | done | 0 | kilo/meta/muse-ember-1.1:free | 37 (28) | 1,998,959 | 61,931/3,647 | 110 s |
| find-leads | FAIL | threw | 0 | - | 13 (9) | 605,715 | 0/0 | 42 s |
| content-calendar | PASS | done | 0 | kilo/reflection/beam-contributor | 46 (30) | 2,314,522 | 105,073/7,726 | 314 s |
| spreadsheet-job | FAIL | threw | 0 | - | 38 (32) | 1,790,131 | 0/0 | 156 s |
| business-document | FAIL | threw | 0 | - | 15 (10) | 711,715 | 0/0 | 19 s |
| expense-review | FAIL | done | 0 | kilo/meta/muse-ember-1.1:free | 38 (25) | 1,558,277 | 65,391/5,923 | 203 s |
| **total** | 2/8 | | 0 | | 240 (181) | 10,942,214 | | 1006 s |

### FAIL  customer-inbox  [73 s, 25 model calls (23 refused), 788,405 chars sent, 0 questions]

- request: go through my customer emails and draft replies
- steps: use_skill[customer-inbox] > email_search
- models that answered: kilo/reflection/beam-contributor x2
- attempts: ovh/gpt-oss-120b skipped: cooling down for 1635462s | ovh/qwen3-vl-30b-a3b skipped: cooling down for 1635462s | ovh/Qwen3.5-397B-A17B skipped: cooling down for 1635462s | ovh/Qwen2.5-VL-72B-Instruct skipped: cooling down for 1635462s | ovh/Meta-Llama-3_3-70B-Instruct skipped: cooling down for 1635462s | ovh/Qwen3.8-27B skipped: cooling down for 1635462s | ovh/gemma-4-26b-a4b skipped: cooling down for 1635462s | ovh/Mistral-Small-3.2-24B-Instruct-2506 skipped: cooling down for 1635462s | ovh/gpt-oss-20b skipped: cooling down for 1635462s | ovh/laguna-xs-2.1 skipped: cooling down for 1635462s
- PROBLEM: threw: All model providers failed. Every model is at its limit; the first is free again in about 454 hours. Your business data was kept off Kilo Gateway, OpenCode Zen, LLM7 and Pollinations: their free terms allow training on what they are sent or human review, or do not rule it out. Groq, Cerebras, Ollama, OVHcloud AI Endpoints and Cloudflare Workers AI keep it private. To keep it private and still get answers, add a free Groq or Cloudflare Workers AI key on the Models page, or switch private routing off there.

### FAIL  chase-invoices  [89 s, 28 model calls (24 refused), 1,174,490 chars sent, 0 questions]

- request: chase my overdue invoices in invoices.csv (today is 2026-12-02)
- steps: use_skill[chase-invoices] > get_datetime > load_tools[data] > receivables_aging > email_draft > email_draft
- models that answered: kilo/reflection/beam-contributor x2, kilo/stealth/glyph-cluster x2
- attempts: ovh/gpt-oss-120b skipped: cooling down for 1635373s | ovh/qwen3-vl-30b-a3b skipped: cooling down for 1635373s | ovh/Qwen3.5-397B-A17B skipped: cooling down for 1635373s | ovh/Qwen2.5-VL-72B-Instruct skipped: cooling down for 1635374s | ovh/Meta-Llama-3_3-70B-Instruct skipped: cooling down for 1635373s | ovh/Qwen3.8-27B failed RATE_LIMIT: 429: { "message":"API rate limit exceeded", "request_id":"d22559299878fa4b85cbd7354d0f125a | ovh/gemma-4-26b-a4b skipped: cooling down for 1635372s | ovh/Mistral-Small-3.2-24B-Instruct-2506 skipped: cooling down for 1635372s | ovh/gpt-oss-20b skipped: cooling down for 1635372s | ovh/laguna-xs-2.1 skipped: cooling down for 1635373s
- PROBLEM: threw: All model providers failed. Every model is at its limit; the first is free again in about 454 hours. Your business data was kept off Kilo Gateway, OpenCode Zen, LLM7 and Pollinations: their free terms allow training on what they are sent or human review, or do not rule it out. Groq, Cerebras, Ollama, OVHcloud AI Endpoints and Cloudflare Workers AI keep it private. To keep it private and still get answers, add a free Groq or Cloudflare Workers AI key on the Models page, or switch private routing off there.

### PASS  weekly-business-report  [kilo/meta/muse-ember-1.1:free, status done, 110 s, 37 model calls (28 refused), 1,998,959 chars sent, 0 questions]

- request: give me a weekly report on the business from sales.csv, the week up to 2026-12-02
- steps: use_skill[weekly-business-report] > load_tools[data] > get_datetime > data_table > compare_periods > write_document
- reply: **Weekly report — week up to 2026-12-02, from sales.csv** Last complete week compared: **2026-11-23 to 2026-11-29** vs **2026-11-16 to 2026-11-22** - **Orders:** 2 vs 2 — no change (0.0%) - **Total:** **175 vs 100 — up 75 (+75.0%)** **By product (Total):** - Towels: 100 vs 40 — **+60 (+150.0%)** - Sheets: 75 vs 0 — **new** - Pillows: 0 vs 60 — **gone** The file holds just 4 orders (2026-11-17 to 2026-11-25, Total sum 275), so this is a thin dataset — growth is from larger towel sales plus the new sheets line, while pillows stopped entirely after last week. No orders are dated 2026-11-30 to 202
- models that answered: kilo/meta/muse-ember-1.1:free x4, ovh/laguna-xs-2.1 x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x1
- files: weekly-business-report-2026-12-02.docx

### FAIL  find-leads  [42 s, 13 model calls (9 refused), 605,715 chars sent, 0 questions]

- request: find 5 leads: independent gift shops or boutiques in Portland, Oregon that could stock handmade cotton towels
- steps: use_skill[find-leads] > business_overview
- models that answered: kilo/meta/muse-ember-1.1:free x2, kilo/recursive/flint-v1.1:free x1, ovh/laguna-xs-2.1 x1
- attempts: ovh/gpt-oss-120b skipped: cooling down for 1635218s | ovh/qwen3-vl-30b-a3b skipped: cooling down for 1635218s | ovh/Qwen3.5-397B-A17B skipped: cooling down for 1635218s | ovh/Qwen2.5-VL-72B-Instruct skipped: cooling down for 1635219s | ovh/Meta-Llama-3_3-70B-Instruct skipped: cooling down for 1635219s | ovh/Qwen3.8-27B skipped: cooling down for 1635219s | ovh/gemma-4-26b-a4b skipped: cooling down for 1635218s | ovh/Mistral-Small-3.2-24B-Instruct-2506 skipped: cooling down for 1635218s | ovh/gpt-oss-20b skipped: cooling down for 1635219s | ovh/laguna-xs-2.1 skipped: cooling down for 1635223s
- PROBLEM: threw: All model providers failed. Every model is at its limit; the first is free again in about 454 hours. Your business data was kept off Kilo Gateway, OpenCode Zen, LLM7 and Pollinations: their free terms allow training on what they are sent or human review, or do not rule it out. Groq, Cerebras, Ollama, OVHcloud AI Endpoints and Cloudflare Workers AI keep it private. To keep it private and still get answers, add a free Groq or Cloudflare Workers AI key on the Models page, or switch private routing off there.

### PASS  content-calendar  [kilo/reflection/beam-contributor, status done, 314 s, 46 model calls (30 refused), 2,314,522 chars sent, 0 questions]

- request: make an instagram content calendar for December for my handmade towel shop
- steps: use_skill[content-calendar] > recall > get_datetime > recall > web_search > web_search > web_search > fetch_url > load_tools[data] > plan_dates > write_document > create_artifact
- reply: Done. December Instagram calendar for your handmade towel shop, 6 posts, Mon & Thu 10:00, 14–31 Dec. **Files** - `content-december.xlsx` (dated slots) — download via artifact below - `december-instagram-posts.docx` — full calendar + full drafts for posts 1 & 2, hooks/points/CTAs for the rest - [content-december.csv](/v1/artifacts/864ebca6-bc8f-49ac-8e47-9e92b0daed0a) (quick view) **The 6 posts** 1. Mon 14 — "What's new this December" carousel (product) 2. Thu 17 — BTS Reel, studio + packing (behind the scenes) 3. Mon 21 — Gift guide by budget (under £15 / £30 / £50) 4. Thu 24 — Last order date
- models that answered: kilo/meta/muse-ember-1.1:free x2, ovh/Qwen3.5-397B-A17B x1, kilo/scaledown/toolcall:free x1, ovh/laguna-xs-2.1 x1, kilo/reflection/beam-contributor x7, kilo/stealth/glyph-cluster x4
- files: content-december.xlsx

### FAIL  spreadsheet-job  [156 s, 38 model calls (32 refused), 1,790,131 chars sent, 0 questions]

- request: clean up customers.csv: remove duplicate customers and sort it by name
- steps: use_skill[spreadsheet-job] > load_tools[data] > load_tools[workspace] > data_table > data_table > data_table(held)
- held data_table {"file":"customers.csv","overwrite":true,"save_as":"customers.csv","steps":[{"op":"clean"},{"op":"dedupe","by":["Name","Email"]},{"op":"sort","by":"Name"}]} -> Held, not run: customers.csv is Michael's own file and his words did not ask to replace it. Save the result next to it under a new name (for example name-clean.xlsx) without overwrite; this is the exp
- models that answered: kilo/meta/muse-ember-1.1:free x1, kilo/recursive/flint-v1.1:free x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x1
- attempts: kilo/meta/muse-ember-1.1:free skipped: cooling down for 108s | kilo/recursive/flint-v1.1:free skipped: cooling down for 138s | kilo/scaledown/toolcall:free skipped: cooling down for 158s | zen/deepseek-v4.1-flash-free skipped: cooling down for 79608s | zen/mimo-v2.6-flash-free skipped: cooling down for 79607s | zen/big-pickle skipped: cooling down for 79607s | zen/hy4-flash-free skipped: cooling down for 79607s | zen/iceman-free skipped: cooling down for 79607s | zen/jev-1.13-free skipped: cooling down for 79607s | llm7/minimax-m2.7 skipped: cooling down for 3532s | llm7/gemma4:31b skipped: cooling down for 3533s | kilo/reflection/beam-contributor skipped: cooling down for 38s | kilo/stealth/glyph-cluster skipped: cooling down for 9s | ovh/gpt-oss-120b skipped: cooling down for 1634807s | ovh/qwen3-vl-30b-a3b skipped: cooling down for 1634807s | ovh/Qwen3.5-397B-A17B skipped: cooling down for 1634807s | ovh/Qwen2.5-VL-72B-Instruct skipped: cooling down for 1634807s | ovh/Meta-Llama-3_3-70B-Instruct skipped: cooling down for 1634808s | pollinations/openai-fast skipped: cooling down for 55s | llm7/gpt-oss:20b skipped: cooling down for 3595s | ovh/Qwen3.8-27B skipped: cooling down for 1634808s | ovh/gemma-4-26b-a4b skipped: cooling down for 1634807s | ovh/Mistral-Small-3.2-24B-Instruct-2506 skipped: cooling down for 1634807s | ovh/gpt-oss-20b skipped: cooling down for 1634807s | ovh/laguna-xs-2.1 skipped: cooling down for 1634807s | kilo/stealth/glyph-cluster failed SERVER: 503: The stealth model could not complete the request. | pollinations/openai-fast failed TOO_LARGE: 413: Prompt too long for the free Classic API: 16,000 characters max (about 4,000 tokens), | kilo/meta/muse-ember-1.1:free failed TIMEOUT: TIMEOUT: The operation was aborted due to timeout | kilo/recursive/flint-v1.1:free failed TIMEOUT: TIMEOUT: The operation was aborted due to timeout | kilo/scaledown/toolcall:free failed TIMEOUT: TIMEOUT: The operation was aborted due to timeout
- PROBLEM: threw: All model providers failed. Every model is at its limit; the first is free again in about 58 minutes.

### FAIL  business-document  [19 s, 15 model calls (10 refused), 711,715 chars sent, 0 questions]

- request: write a quote for Acme Ltd: 20 bath towels at $12.50 each and 10 hand towels at $6 each, plus 8% sales tax
- steps: use_skill[business-document] > load_tools[contacts] > load_tools[data] > recall > contact_find > calculate
- models that answered: kilo/meta/muse-ember-1.1:free x2, kilo/recursive/flint-v1.1:free x2, ovh/gpt-oss-20b x1
- attempts: ovh/gpt-oss-120b skipped: cooling down for 1634726s | ovh/qwen3-vl-30b-a3b skipped: cooling down for 1634726s | ovh/Qwen3.5-397B-A17B skipped: cooling down for 1634726s | ovh/Qwen2.5-VL-72B-Instruct skipped: cooling down for 1634726s | ovh/Meta-Llama-3_3-70B-Instruct skipped: cooling down for 57s | ovh/laguna-xs-2.1 failed RATE_LIMIT: 429: { "message":"API rate limit exceeded", "request_id":"cf58307016060b089c668413e8ba262d | ovh/Qwen3.8-27B skipped: cooling down for 1634726s | ovh/gemma-4-26b-a4b skipped: cooling down for 1634726s | ovh/Mistral-Small-3.2-24B-Instruct-2506 skipped: cooling down for 1634725s | ovh/gpt-oss-20b skipped: cooling down for 1634728s | ovh/Meta-Llama-3_3-70B-Instruct failed RATE_LIMIT: 429: { "message":"API rate limit exceeded", "request_id":"f4af000f70745036968d8e3ee48bf935
- PROBLEM: threw: All model providers failed. Every model is at its limit; the first is free again in about 454 hours. Your business data was kept off Kilo Gateway, OpenCode Zen, LLM7 and Pollinations: their free terms allow training on what they are sent or human review, or do not rule it out. Groq, Cerebras, Ollama, OVHcloud AI Endpoints and Cloudflare Workers AI keep it private. To keep it private and still get answers, add a free Groq or Cloudflare Workers AI key on the Models page, or switch private routing off there.

### FAIL  expense-review  [kilo/meta/muse-ember-1.1:free, status done, 203 s, 38 model calls (25 refused), 1,558,277 chars sent, 0 questions]

- request: go through my expenses in expenses.csv and tell me what to cut
- steps: use_skill[expense-review] > load_tools[data] > data_table > data_table > compare_periods(failed) > data_table > data_table > compare_periods > data_table > compare_periods > calculate
- failed compare_periods {"file":"expenses.csv","period":"month","which":"last_complete","as_of":"2026-12-13","date":"Date","values":["Amount"],"by":"Category"} -> Tool compare_periods failed: No column "Category". The columns are: Date, Description, Amount.
- reply: Clean total after removing one apparent duplicate line: **$3,634.48** across October–November. November was **$2,050.99 vs $1,583.49 in October — up $467.50 (+29.5%)**. ### Cut these, in order 1. **Google Ads — cut back first** - $300 in October → **$650 in November** (+116.7%) - $950 total for two months. - There’s no revenue/ROI data in the file to justify the jump. Cap it back to $300 until it proves it earns more than it costs. That alone saves **$350/month** at November’s pace. 2. **Adobe Creative Cloud — check the duplicate** - **$59.99 appears twice on 2026-11-05** in the export. - If y
- models that answered: kilo/scaledown/toolcall:free x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x3, kilo/meta/muse-ember-1.1:free x5, kilo/recursive/flint-v1.1:free x1
- PROBLEM: a total was given but not the exact 3,694.47: "Clean total after removing one apparent duplicate line: **$3,634.48** across October–November. November was **$2,050.99 vs $1,583.49 in October — up $467.50 (+29.5%)**. ### Cut these, in order 1. **Google Ads — cut back first** - $300 in October → **$650 in November** (+116.7%) - $950 total for two "
