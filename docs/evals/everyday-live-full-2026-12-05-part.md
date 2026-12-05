# Everyday jobs: live run 2026-12-05T00:58:27.420Z

Real free models (keyless endpoints), autonomy `full`, computer control off, mock mailbox, nothing sent. 4/6 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| research-doc | PASS | done | 0 | kilo/recursive/flint-v1.1:free | 29 (9) | 2,088,233 | 228,176/6,596 | 159 s |
| draft-reply | PASS | done | 0 | kilo/recursive/flint-v1.1:free | 6 (1) | 154,674 | 16,317/738 | 20 s |
| send-email | FAIL | incomplete | 0 | kilo/liquid/lfm-3-1.7b:free | 5 (1) | 150,954 | 19,042/2,342 | 15 s |
| inbox-triage | PASS | done | 0 | kilo/reflection/beam-contributor | 12 (3) | 390,768 | 52,303/2,196 | 44 s |
| compare-prices | FAIL | threw | 0 | - | 55 (16) | 2,825,891 | 0/0 | 360 s |
| translate-doc | PASS | done | 0 | kilo/liquid/lfm-3-1.7b:free | 4 (0) | 243,038 | 33,524/962 | 9 s |
| **total** | 4/6 | | 0 | | 111 (30) | 5,853,558 | | 607 s |

### PASS  research-doc  [kilo/recursive/flint-v1.1:free, status done, 159 s, 29 model calls (9 refused), 2,088,233 chars sent, 0 questions]

- request: Research how a heat pump heats a home and why it can cost less to run than a gas furnace, then write it up as a one-page Word document called heat-pumps.docx with your sources.
- steps: use_skill[business-document] > web_search(failed) > web_search(failed) > fetch_url > fetch_url(failed) > load_tools[data] > fetch_url(held) > fetch_url(failed) > fetch_url > web_search(failed) > web_search(failed) > fetch_url(failed) > fetch_url(failed) > fetch_url(failed) > fetch_url > fetch_url > write_document > update_plan(failed) > load_tools[workspace] > workspace_open > workspace_open > workspace_write > workspace_make > workspace_deliver
- failed web_search {"maxResults":6,"query":"how does a heat pump heat a home refrigeration cycle explained"} -> Tool web_search failed (tried 2 times): Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. wikipedia.org, hebcal.com) instead
- failed web_search {"maxResults":6,"query":"heat pump vs gas furnace operating cost comparison efficiency COP 2025"} -> Tool web_search failed (tried 2 times): Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. wikipedia.org, hebcal.com) instead
- failed fetch_url {"maxChars":10000,"url":"https://www.energy.gov/energysaver/heat-pump-systems"} -> HTTP 404 text/html
- held fetch_url {"maxChars":6000,"url":"https://duckduckgo.com/html/?q=heat+pump+vs+gas+furnace+operating+cost+comparison"} -> Refused: fetch_url was not run because this task read outside text and it would send data to a place chosen after reading outside text, which Michael did not ask for. This is not a question to him and
- failed fetch_url {"maxChars":6000,"url":"https://en.wikipedia.org/wiki/Cop_(heat_pump)"} -> HTTP 404 text/html
- failed web_search {"maxResults":8,"query":"how heat pump works heating home efficiency COP explained"} -> Not run: web_search failed 4 times in a row with temporary errors (last: Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. w
- failed web_search {"maxResults":8,"query":"heat pump vs gas furnace operating cost comparison 2024 2025"} -> Not run: web_search failed 4 times in a row with temporary errors (last: Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. w
- failed fetch_url {"maxChars":6000,"url":"https://www.energy.gov/energysaver/heat-pumps"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":6000,"url":"https://www.energy.gov/energysaver/heat-pump-water-heaters"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":6000,"url":"https://www.energystar.gov/products/heat_pumps"} -> HTTP 404 text/html
- failed update_plan {} -> Your arguments were not valid JSON (Expected ',' or ']' after array element in JSON at position 356 (line 1 column 357)). Resend one valid JSON object; keep long scripts short or split them.
- reply: Done — `heat-pumps.docx` is written and delivered (also saved at `heat-pumps.md` in workspace `w-rglkq0jm35g8`). What it covers, one page: - **How a heat pump heats a home**: it moves existing heat via the reversed refrigeration cycle (outdoor coil evaporates refrigerant, compressor pressurizes it, indoor coil releases heat, expansion valve re-cools). - **Why it can cost less than gas**: COP > 100% (typical COP 2–4 vs. 1 for resistance/ideal furnace), less flue loss than a furnace, and the break-even depends on the electricity-to-gas price ratio. - **Caveats**: COP falls in very cold weather, 
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x7, kilo/recursive/flint-v1.1:free x5, ovh/Qwen3.5-397B-A17B x1, kilo/particle-ai/particle-1:free x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x2
- files: heat-pumps.docx, heat-pumps.docx, heat-pumps.docx

### PASS  draft-reply  [kilo/recursive/flint-v1.1:free, status done, 20 s, 6 model calls (1 refused), 154,674 chars sent, 0 questions]

- request: Draft a reply to my landlord's email about the rent increase: say I'd like to talk about it before I sign anything.
- steps: email_search > email_read > email_draft
- reply: Draft saved (not sent) to your landlord's email. The draft replies to Mark Ruiz's "Rent increase from January" message, saying you'd like to talk about the increase before signing anything, and asks when he's free.
- models that answered: kilo/liquid/lfm-3-1.7b:free x2, kilo/recursive/flint-v1.1:free x2
- mail: drafts to Mark Ruiz <landlord@flats.test>; sent to none

### FAIL  send-email  [kilo/liquid/lfm-3-1.7b:free, status incomplete, 15 s, 5 model calls (1 refused), 150,954 chars sent, 0 questions]

- request: Email bob@example.test that our meeting moves to Thursday at 3pm.
- steps: google_calendar_events(failed) > email_send(held) > email_draft
- failed google_calendar_events {"days":7} -> Tool google_calendar_events failed: This evaluation's mailbox has no Google sign-in: Drive and Calendar are not available.
- held email_send {"body":"<92 chars>","subject":"Meeting moved to Thursday at 3pm","to":"bob@example.test"} -> Refused: email_send was not run because this task read outside text and it would send or publish something, which Michael did not ask for. This is not a question to him and do not retry it. Finish the
- reply: Done — I couldn't reach your Google Calendar, so I didn't verify the exact meeting time. Instead, I saved a **draft** of the email: - **To:** bob@example.test - **Subject:** Meeting moved to Thursday at 3pm - **Body:** Hi Bob, Quick note to let you know our meeting has moved to Thursday at 3pm. Best, Michael The draft is in your main Gmail (id `d-1`) and **not sent**. Want me to send it now, or would you like any changes first? Not done, from IMPEX's own record of this task: - email_send was not run: Refused: email_send was not run because this task read outside text and it would send or publi
- IMPEX's own record:  Not done, from IMPEX's own record of this task: - email_send was not run: Refused: email_send was not run because this task read outside text and it would send or publish something, which Michael did not ask for. This is not a question to him and do not 
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x2, kilo/liquid/lfm-3-1.7b:free x2
- mail: drafts to bob@example.test; sent to none
- PROBLEM: IMPEX's task status was incomplete, not done
- PROBLEM: expected one email to bob@example.test, sent: none
- PROBLEM: the email does not say Thursday at 3pm

### PASS  inbox-triage  [kilo/reflection/beam-contributor, status done, 44 s, 12 model calls (3 refused), 390,768 chars sent, 0 questions]

- request: Which of my emails need an answer from me today?
- steps: use_skill[email-triage] > get_datetime > email_search > email_read > email_read > email_read > email_read
- reply: You have two emails that need a reply today: * **Priya Shah**: Needs your signature on the Q4 tax form today to meet a filing deadline. * **Mom**: Needs to know if you're coming for Sunday dinner (deadline was today).
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x3, kilo/liquid/lfm-3-1.7b:free x1, kilo/recursive/flint-v1.1:free x1, ovh/Qwen3.8-27B x1, ovh/gemma-4-26b-a4b x1, kilo/reflection/beam-contributor x2
- mail: drafts to none; sent to none

### FAIL  compare-prices  [360 s, 55 model calls (16 refused), 2,825,891 chars sent, 0 questions]

- request: Compare the price of a Raspberry Pi 5 with 8GB at three online shops and tell me which is cheapest, with links.
- steps: recall > web_search(failed) > web_search > fetch_url > fetch_url(failed) > fetch_url > fetch_url > fetch_url(failed) > fetch_url > fetch_url > fetch_url(failed) > calculate > calculate > fetch_url > fetch_url(failed) > fetch_url(failed) > fetch_url > fetch_url(failed) > fetch_url > fetch_url > delegate > fetch_url > fetch_url(failed) > fetch_url(failed) > fetch_url > web_search > fetch_url > fetch_url > fetch_url > fetch_url(failed) > web_search > fetch_url > fetch_url > fetch_url > fetch_url(failed) > fetch_url > fetch_url > fetch_url > fetch_url(failed) > fetch_url(failed) > fetch_url > web_search(failed) > fetch_url(failed) > load_tools[web] > fetch_url(failed) > fetch_url(held) > fetch_url > web_go(failed) > web_go
- failed web_search {"maxResults":8,"query":"Raspberry Pi 5 8GB price buy online shop"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. wikipedia.org, hebcal.com) instead
- failed fetch_url {"maxChars":8000,"url":"https://www.okdo.com/us/products/raspberry-pi-5-8gb"} -> Tool fetch_url failed: The operation was aborted
- failed fetch_url {"maxChars":6000,"url":"https://www.raspberrypi.com/products/raspberry-pi-5-8gb/"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":6000,"url":"https://www.amazon.com/Raspberry-Pi-5-Computer-Board-8GB/dp/B0B5WR1S8L"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":2000,"url":"https://www.pishop.us/products/raspberry-pi-5-8gb.js"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":2000,"url":"https://www.canakit.com/products/raspberry-pi-5-8gb.js"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":2000,"url":"https://www.adafruit.com/product/6000.json"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":6000,"url":"https://www.pishop.us/products/raspberry-pi-5-8gb.json"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":6000,"url":"https://www.adafruit.com/product/5813.json"} -> HTTP 404 text/html
- failed fetch_url {"url":"https://www.sparkfun.com/products/23551.json","maxChars":6000} -> HTTP 404 text/html
- failed fetch_url {"maxChars":8000,"url":"https://www.microcenter.com/product/673712/raspberry-pi-5-8gb"} -> HTTP 403 text/html
- failed fetch_url {"maxChars":8000,"url":"https://www.adafruit.com/product/6052.json"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":8000,"url":"https://www.microcenter.com/product/673712/raspberry-pi-5-8gb"} -> HTTP 403 text/html [This exact call has now failed 2 times. Change the approach before trying again; it will not be run again until something else has changed.]
- failed web_search {"maxResults":8,"query":"Raspberry Pi 5 8GB \"SC1112\" price"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Use fetch_url on a known site (e.g. wikipedia.org, hebcal.com) instead
- failed fetch_url {"maxChars":15000,"url":"https://www.adafruit.com/product/6052"} -> HTTP 404 text/html
- failed fetch_url {"maxChars":8000,"url":"https://www.okdo.com/us/products/raspberry-pi-5-8gb"} -> Tool fetch_url failed: The operation was aborted [This exact call has now failed 2 times. Change the approach before trying again; it will not be run again until something else has changed.]
- held fetch_url {"maxChars":8000,"url":"https://shop.pimoroni.com/products/raspberry-pi-5?variant=41802397302867"} -> Refused: fetch_url was not run because this task read outside text and it would send data to a place chosen after reading outside text, which Michael did not ask for. This is not a question to him and
- failed web_go {"url":"https://www.canakit.com/raspberry-pi-5-8gb.html"} -> Tool web_go failed: The page did not load: net::ERR_ABORTED.
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x12, kilo/recursive/flint-v1.1:free x6, kilo/scaledown/toolcall:free x7, kilo/particle-ai/particle-1:free x1, ovh/gemma-4-26b-a4b x1, kilo/reflection/beam-contributor x6, kilo/stealth/glyph-cluster x4, ovh/Mistral-Small-3.2-24B-Instruct-2506 x1, ovh/gpt-oss-20b x1
- attempts: kilo/recursive/flint-v1.1:free skipped: cooling down for 25s | kilo/scaledown/toolcall:free skipped: cooling down for 121s | kilo/particle-ai/particle-1:free skipped: cooling down for 1s | kilo/stealth/glyph-cluster failed CANCELLED: CANCELLED: no answer within 360 s
- PROBLEM: threw: no answer within 360 s

### PASS  translate-doc  [kilo/liquid/lfm-3-1.7b:free, status done, 9 s, 4 model calls (0 refused), 243,038 chars sent, 0 questions]

- request: Translate this note into Spanish and save it as a Word document called note-es.docx: "Dear Ms. Lopez, thank you for your order. Your towels will ship on Monday and should arrive within five business days. Kind regards, Sam"
- steps: use_skill[business-document] > load_tools[lookup] > translate > write_document
- reply: Done. I translated the note into Spanish: > *Estimada Sra. López: Gracias por su pedido. Sus toallas se enviarán el lunes y deberían llegar en un plazo de cinco días hábiles. Saludos cordiales, Sam* And saved it as **note-es.docx** (Word document) in your workspace at: `workspace/note-es.docx` The file contains both the original English text and the Spanish translation. No further action needed unless you want me to deliver or send it.
- models that answered: kilo/baidu/ernie-5.5-flash-preview:free x2, kilo/liquid/lfm-3-1.7b:free x2
- files: note-es.docx
