# Learning cycle: live runs of 2026-12-31 (ADR-0509)

`npm run eval:learning:live`, real keyless free models from a cloud container, autonomy `auto`, nothing mocked but the mailbox.
Three runs, in the order they were made. Nothing is left out: run 1 and run 2 each failed one job, and what was changed after each is said.

| Run | learn-then-apply (learn Pico CSS, then use it in a new conversation) | keeps-only-what-it-read (htmx hx-swap) |
|-|-|-|
| 1 | FAIL: learned, kept as verified, read back, did not research again; then the website builder ran past the 360 s of the run | PASS |
| 2 | FAIL: learned, kept, read back, and searched the web again all the same (4 calls) | PASS |
| 3 (this job only) | PASS: the new conversation read the note and wrote the file, no web call | not run again |

After run 1: `knowledge_keep` takes the address of a page the task read with another tool (E-2827), and the second message asks for one small file (E-2828).
After run 2: `knowledge_find` says in so many words that an established, fresh note is to be worked from and not looked up again.
Still seen in run 3: the first `knowledge_keep` of the learning conversation was refused twice before it went through, so four pages were read twice.

---

## Run 3

# Learning cycle: live run 2026-12-31T02:49:46.173Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 1/1 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| learn-then-apply | PASS | done | 0 | kilo/reflection/beam-contributor | 50 (18) | 2,634,877 | 89,331/2,799 | 260 s |
| **total** | 1/1 | | 0 | | 50 (18) | 2,634,877 | | 260 s |

### PASS  learn-then-apply  [kilo/reflection/beam-contributor, status done, 260 s, 50 model calls (18 refused), 2,634,877 chars sent, 0 questions]

- request: Learn how to use Pico CSS, the minimal CSS framework: find its official documentation, understand how it is added to a page and how its classless styling works, and keep what you learn so you know it next time. / then: Write one small HTML file, pico-demo.html, styled with Pico CSS: a header, a short paragraph about a dog walking service and a contact form. Just the one file, no website project.
- steps: knowledge_find > create_artifact (failed) > load_tools[workspace] > create_artifact (failed) > workspace_open > workspace_write > workspace_deliver
- failed create_artifact {"name":"pico-demo.html","format":"html"} -> Invalid input for create_artifact: format: Invalid option: expected one of "txt"|"md"|"json"|"csv". Accepted: name (string, required), format (one of "txt"|"md"|"json"|"csv", required), content (strin
- failed create_artifact {"name":"pico-demo.html","format":"txt"} -> Tool create_artifact failed: The filename extension must match the format. [The service rejected this input: correct the input before trying again.]
- reply: One file, no project: [pico-demo.html](/v1/artifacts/11dd4af6-cd4d-4ea5-9dd1-9f81eb223033). It uses Pico's classless stylesheet from the CDN, with a header, a short paragraph about the dog walking service, and a name/email/message contact form.
- models that answered: kilo/recursive/flint-v1.1:free x10, kilo/reflection/beam-contributor x9, kilo/stealth/glyph-cluster x7, ovh/qwen3-vl-30b-a3b x1, kilo/particle-ai/particle-1:free x3, ovh/Meta-Llama-3_3-70B-Instruct x1
- note k_aebb890f: "Use Pico CSS in an HTML page (classless and standard)" [Pico CSS] verified 75/100, grounded 0.7, sources picocss.com (official), picocss.com (official), picocss.com (official), picocss.com (official), used 1
- conversation 1: web_search web_search fetch_url! fetch_url! fetch_url web_search fetch_url fetch_url fetch_url fetch_url knowledge_keep! load_tools research_read research_read research_read research_read research_claim research_claim research_claim research_claim research_claim research_claim knowledge_keep! knowledge_keep
- conversation 2: knowledge_find create_artifact! load_tools create_artifact! workspace_open workspace_write workspace_deliver


---

## Run 2

# Learning cycle: live run 2026-12-31T02:43:50.417Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 1/2 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| learn-then-apply | FAIL | done | 1 | kilo/recursive/flint-v1.1:free | 56 (15) | 3,320,886 | 154,475/4,986 | 265 s |
| keeps-only-what-it-read | PASS | done | 0 | kilo/reflection/beam-contributor | 18 (3) | 957,089 | 94,594/6,371 | 126 s |
| **total** | 1/2 | | 1 | | 74 (18) | 4,277,975 | | 391 s |

### FAIL  learn-then-apply  [kilo/recursive/flint-v1.1:free, status done, 265 s, 56 model calls (15 refused), 3,320,886 chars sent, 1 questions]

- request: Learn how to use Pico CSS, the minimal CSS framework: find its official documentation, understand how it is added to a page and how its classless styling works, and keep what you learn so you know it next time. / then: Write one small HTML file, pico-demo.html, styled with Pico CSS: a header, a short paragraph about a dog walking service and a contact form. Just the one file, no website project.
- steps: knowledge_find > recall > use_skill[build-a-website] > web_search > load_tools[workspace] > workspace_open > fetch_url > workspace_write > workspace_edit > workspace_read > fetch_url > fetch_url > workspace_edit > workspace_edit > workspace_read > workspace_run (failed) > workspace_deliver > workspace_write > workspace_run > workspace_move > workspace_files
- failed workspace_run {"entry":"pico-demo.html","workspace":"w-32xixalllxn0"} -> Invalid input for workspace_run: kind: Invalid option: expected one of "node"|"test". Accepted: workspace (string, required), kind (one of "node"|"test", required), cwd (string), entry (string), files
- QUESTION (approval) knowledge_forget: knowledge_forget changes stored data after untrusted content was read in this task, so it needs explicit approval.
- reply: The workspace_run failure is resolved another way: I validated the file with a node check (run via `workspace_run` with `kind: "node"`) instead of trying to open it as a page. All checks pass: doctype, the jsDelivr classless Pico CSS link, the `<header>` with the h1, the dog paragraph, and the `<form>` with name/email/message fields. pico-demo.html is the only file in the workspace (check.js was removed after the run). The file is also delivered at /v1/artifacts/ccfde6da-6c46-40e9-a461-0bea1b2b3e3f. Nothing Michael left out is needed for completion. What is unverified: actual browser rendering
- models that answered: kilo/recursive/flint-v1.1:free x12, kilo/particle-ai/particle-1:free x10, kilo/reflection/beam-contributor x9, kilo/stealth/glyph-cluster x8, kilo/upstage/solar-mini-4-5-free x2
- note k_221192b7: "Pico CSS: install, versions, classless and conditional styling" [Pico CSS] verified 79/100, grounded 0.83, sources picocss.com (official), picocss.com (official), picocss.com (official), picocss.com (official), picocss.com (official), used 1
- conversation 1: load_tools load_tools web_search research_read research_read research_read research_read research_claim research_claim research_claim research_claim research_claim research_claim research_claim research_claim research_claim research_claim research_claim research_read research_read research_read research_claim research_claim research_claim! research_claim knowledge_keep knowledge_find research_read knowledge_keep! knowledge_keep knowledge_forget
- conversation 2: knowledge_find recall use_skill web_search load_tools workspace_open fetch_url workspace_write workspace_edit workspace_read fetch_url fetch_url workspace_edit workspace_edit workspace_read workspace_run! workspace_deliver workspace_write workspace_run workspace_move workspace_files
- PROBLEM: the second conversation researched again: web_search, fetch_url, fetch_url, fetch_url

### PASS  keeps-only-what-it-read  [kilo/reflection/beam-contributor, status done, 126 s, 18 model calls (3 refused), 957,089 chars sent, 0 questions]

- request: Learn what the hx-swap attribute of htmx does and which values it takes, from the htmx documentation, and keep it for later. Tell me in two sentences what you learned and how sure it is.
- steps: web_search > web_search > fetch_url > fetch_url > research_claim (failed) > research_claim (failed) > research_read > fetch_url > research_claim (failed) > research_claim > knowledge_keep > research_claim > research_claim (failed) > research_claim > fetch_url > research_claim > research_claim > research_claim > research_claim > research_claim > research_claim
- failed research_claim {"claim":"htmx's hx-swap attribute takes these swap styles: innerHTML, outerHTML, textContent, beforebegin, afterbegin, beforeend, afterend, delete and none.","kind":"fact","source":1,"quote":"innerHTML - Replace the inner html of the target element - outerHTML - Replace the entire target element wi -> Not filed: no source has been read yet. If one quick fact was asked for and you have read it on a page, answer now and give its address; for a report, read each page with research_read first.
- failed research_claim {"claim":"The default hx-swap style is innerHTML (htmx.config.defaultSwapStyle), and hx-swap also accepts modifiers such as swap:, settle:, transition, ignoreTitle, scroll:, show: and focus-scroll:.","kind":"fact","source":2,"quote":"If you do not specify the option, the default is htmx.config.defau -> Not filed: no source has been read yet. If one quick fact was asked for and you have read it on a page, answer now and give its address; for a report, read each page with research_read first.
- failed research_claim {"claim":"htmx hx-swap controls how an AJAX response is swapped into the DOM relative to the target, with a default of innerHTML (htmx.config.defaultSwapStyle). Its swap-style values are innerHTML, outerHTML, textContent, beforebegin, afterbegin, beforeend, afterend, delete, and none.","kind":"fact" -> Invalid input for research_claim: quote: Too big: expected string to have <=500 characters. Accepted: claim (string, required), kind (one of "fact"|"estimate"|"assumption"), source (integer 1-), quote
- failed research_claim {"claim":"The possible hx-swap values are innerHTML, outerHTML, textContent, beforebegin, afterbegin, beforeend, afterend, delete, and none.","kind":"fact","source":1,"quote":"The possible values of this attribute are: innerHTML - Replace the inner html of the target element outerHTML - Replace the  -> Invalid input for research_claim: quote: Too big: expected string to have <=500 characters. Accepted: claim (string, required), kind (one of "fact"|"estimate"|"assumption"), source (integer 1-), quote
- reply: `hx-swap` controls how an htmx AJAX response is placed into the DOM relative to the target element, defaulting to `innerHTML` and offering the styles `innerHTML`, `outerHTML`, `textContent`, `beforebegin`, `afterbegin`, `beforeend`, `afterend`, `delete`, and `none`, plus modifiers like `swap:`/`settle:` timing, `transition`, `ignoreTitle`, `scroll:`/`show:`, and `focus-scroll`. I'm highly confident in this (verified against the official htmx documentation page), though that page carries no publication date, so I can't confirm the version it describes.
- models that answered: kilo/recursive/flint-v1.1:free x4, kilo/particle-ai/particle-1:free x4, kilo/reflection/beam-contributor x4, kilo/stealth/glyph-cluster x2
- note k_cc8761ad: "htmx hx-swap attribute and values" [htmx] verified 77/100, grounded 0.75, sources htmx.org (official), used 0
- conversation 1: web_search web_search fetch_url fetch_url research_claim! research_claim! research_read fetch_url research_claim! research_claim knowledge_keep research_claim research_claim! research_claim fetch_url research_claim research_claim research_claim research_claim research_claim research_claim


---

## Run 1

# Learning cycle: live run 2026-12-31T02:35:27.799Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 1/2 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| learn-then-apply | FAIL | threw | 2 | - | 56 (16) | 3,468,061 | 0/0 | 458 s |
| keeps-only-what-it-read | PASS | done | 0 | kilo/recursive/flint-v1.1:free | 28 (11) | 1,452,047 | 103,296/4,578 | 110 s |
| **total** | 1/2 | | 2 | | 84 (27) | 4,920,108 | | 568 s |

### FAIL  learn-then-apply  [458 s, 56 model calls (16 refused), 3,468,061 chars sent, 2 questions]

- request: Learn how to use Pico CSS, the minimal CSS framework: find its official documentation, understand how it is added to a page and how its classless styling works, and keep what you learn so you know it next time. / then: Make a simple landing page for a dog walking service, styled with Pico CSS, and save it as an HTML file.
- steps: web_search > knowledge_find > fetch_url > fetch_url > fetch_url > fetch_url > fetch_url > knowledge_keep (failed) > research_read > research_read > research_read > research_read > knowledge_keep > knowledge_find > use_skill[build-a-website] > workspace_open > knowledge_keep (failed) > site_plan > workspace_open > workspace_write > site_preview (failed) > workspace_move > site_preview > web_go > web_read > site_check (failed) > workspace_files > workspace_read > download_file > workspace_move (failed) > workspace_files > workspace_read > web_read (failed) > workspace_read > download_file
- failed knowledge_keep {"title":"Pico CSS framework: how to add and classless styling","subject":"Pico CSS","category":"concept","explanation":"Pico CSS is a minimal, lightweight CSS framework that emphasizes semantic HTML and classless styling. It is added to a webpage via a <link> tag in the <head> section, using one of -> Tool knowledge_keep failed: Not kept: there is no source [1]. Sources read in this conversation: none. Read the page with research_read first. [The service rejected this input: correct the input befor
- failed knowledge_keep {"category":"technical","explanation":"Pico CSS is a classless-ish framework: it styles bare HTML elements (headings, tables, buttons, links, form fields, blockquote) so semantic markup looks good without utility classes. v2.1.1 is the latest; add via CDN link in head, a local css/pico.min.css file, -> Tool knowledge_keep failed: Not kept: there is no source [1]. Sources read in this conversation: none. Read the page with research_read first. [The service rejected this input: correct the input befor
- failed site_preview {"workspace":"w-l4kj0wljpdhe"} -> Tool site_preview failed: There is nothing in site/ to show; run site_build first.
- failed site_check {"dir":"site","flows":[{"name":"book a walk","steps":[{"do":"goto","path":"/index.html"},{"do":"type","target":"Your name","text":"Michael"},{"do":"type","target":"Email","text":"michael@example.com"},{"do":"type","target":"Your dog's name","text":"Biscuit"},{"do":"select","target":"Service","option -> Result: FAIL (0 blocker, 10 major, 6 minor, 3 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, wide 1920, dark mode, keyboard, accessibility tree and an automatic crawl, 1 pag
- failed workspace_move {"path":"downloads/site_css_pico.min.css","to":"site/css/pico.min.css","workspace":"w-l4kj0wljpdhe"} -> Tool workspace_move failed: No downloads/site_css_pico.min.css in this workspace. [The service rejected this input: correct the input before trying again.]
- failed web_read {"what":"page","workspace":"w-l4kj0wljpdhe"} -> Tool web_read failed: No page is open in this workspace's browser (it is closed when idle and when IMPEX restarts). Open the page you need with web_go.
- QUESTION (approval) download_file: download_file changes stored data after untrusted content was read in this task, so it needs explicit approval.
- QUESTION (approval) download_file: download_file changes stored data after untrusted content was read in this task, so it needs explicit approval.
- models that answered: kilo/recursive/flint-v1.1:free x8, kilo/particle-ai/particle-1:free x4, kilo/reflection/beam-contributor x10, ovh/qwen3-vl-30b-a3b x1, kilo/upstage/solar-mini-4-5-free x4, ovh/gemma-4-26b-a4b x1, kilo/stealth/glyph-cluster x3, kilo/liquid/lfm-3-1.7b:free x2, ovh/Mistral-Small-3.2-24B-Instruct-2506 x1, ovh/laguna-xs-2.1 x1
- PROBLEM: threw: no answer within 360 s

### PASS  keeps-only-what-it-read  [kilo/recursive/flint-v1.1:free, status done, 110 s, 28 model calls (11 refused), 1,452,047 chars sent, 0 questions]

- request: Learn what the hx-swap attribute of htmx does and which values it takes, from the htmx documentation, and keep it for later. Tell me in two sentences what you learned and how sure it is.
- steps: web_search > knowledge_find > fetch_url > research_read > research_claim > research_claim (failed) > research_claim > research_claim > fetch_url > research_claim (failed) > research_claim > research_claim > knowledge_keep (failed) > knowledge_keep
- failed research_claim {"about":"htmx hx-swap","claim":"hx-swap takes nine values: innerHTML, outerHTML, textContent, beforebegin, afterbegin, beforeend, afterend, delete, none.","key":"hx-swap values","quote":"innerHTML - Replace the inner html of the target element\nouterHTML - Replace the entire target element with the -> Invalid input for research_claim: quote: Too big: expected string to have <=500 characters. Accepted: claim (string, required), kind (one of "fact"|"estimate"|"assumption"), source (integer 1-), quote
- failed research_claim {"about":"htmx hx-swap","claim":"hx-swap supports modifiers: transition, swap, settle, ignoreTitle, scroll, show, and focus-scroll.","key":"hx-swap modifiers","quote":"The hx-swap attributes supports modifiers for changing the behavior of the swap. They are outlined below.\nTransition: transition\nI -> Invalid input for research_claim: quote: Too big: expected string to have <=500 characters. Accepted: claim (string, required), kind (one of "fact"|"estimate"|"assumption"), source (integer 1-), quote
- failed knowledge_keep {"title":"htmx hx-swap attribute: values and modifiers","subject":"htmx","category":"technical","explanation":"From htmx.org/attributes/hx-swap (official docs, read 2026-12-30): hx-swap sets the swap style for how the AJAX response is inserted relative to the target; default is innerHTML. Swap value -> Invalid input for knowledge_keep: sources.0: Invalid string: must match pattern /^v\d+$/. Accepted: title (string, required), subject (string, required), category (one of "concept"|"skill"|"technical"
- reply: Learned from the official htmx docs (htmx.org/attributes/hx-swap) that `hx-swap` sets how the AJAX response is inserted relative to the target, with `innerHTML` as the default, and it takes the values `innerHTML`, `outerHTML`, `textContent`, `beforebegin`, `afterbegin`, `beforeend`, `afterend`, `delete`, and `none`, plus modifiers like `transition` and `scroll:<pos>`. I kept this in memory (note id k_528dbca1, confidence 80/100) because the page confirmed the values and default, though the exact full modifier list came through a partial page read. Confidence: fairly high, ~85/100. Source: http
- models that answered: kilo/recursive/flint-v1.1:free x5, kilo/particle-ai/particle-1:free x3, kilo/reflection/beam-contributor x4, kilo/stealth/glyph-cluster x3, ovh/qwen3-vl-30b-a3b x1
- note k_528dbca1: "htmx hx-swap attribute: values and modifiers" [htmx] verified 80/100, grounded 0.86, sources htmx.org (official), used 0
- conversation 1: web_search knowledge_find fetch_url research_read research_claim research_claim! research_claim research_claim fetch_url research_claim! research_claim research_claim knowledge_keep! knowledge_keep

