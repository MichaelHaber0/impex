# Fresh everyday jobs: live run 2026-12-23T14:02:05.245Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 11/14 pass.
Code: 43d7fdd2 (E-1460..E-1735 fixed). Cloud container, no key of any provider. Fourteen questions written before any of them was run; they are in `evals/everyday-more-live.ts` now. 11 of 14 by the script. `bins-weekly` was done right as well (Monday, 8:00 AM in New York): its check read the container's UTC clock, which led to E-1737. `python-version`: every search engine refused (E-1738). `potatoes`: only the beginning of a long page could be read (E-1739). `bike-slides` passed, but took "six of them" for six children and made eight slides; the question can be read both ways and now says "six slides". All fixed since.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| louvre-hours | PASS | done | 0 | kilo/reflection/beam-contributor | 7 (3) | 159,864 | 13,793/356 | 20 s |
| wine-stain | PASS | done | 0 | ovh/gemma-4-26b-a4b | 7 (5) | 129,594 | 4,943/636 | 17 s |
| neighbour-letter | PASS | done | 0 | kilo/stealth/glyph-cluster | 10 (3) | 377,287 | 43,337/2,271 | 47 s |
| cancel-dinner | PASS | done | 0 | kilo/reflection/beam-contributor | 18 (15) | 454,103 | 9,716/1,026 | 76 s |
| umbrella | PASS | done | 0 | kilo/reflection/beam-contributor | 21 (18) | 542,272 | 5,508/158 | 76 s |
| cups-to-ml | PASS | done | 0 | kilo/reflection/beam-contributor | 16 (13) | 327,595 | 9,480/201 | 18 s |
| tokyo-time | PASS | done | 0 | kilo/particle-ai/particle-1:free | 21 (18) | 432,682 | 9,617/506 | 22 s |
| split-bill | PASS | done | 0 | kilo/particle-ai/particle-1:free | 4 (2) | 80,860 | 9,787/752 | 35 s |
| bike-slides | PASS | done | 0 | kilo/upstage/solar-mini-4-5-free | 27 (19) | 857,337 | 32,624/1,684 | 105 s |
| workout-sheet | PASS | done | 0 | kilo/stealth/glyph-cluster | 20 (12) | 761,205 | 38,609/2,273 | 88 s |
| python-version | FAIL | done | 0 | ovh/gpt-oss-20b | 15 (12) | 384,837 | 11,690/690 | 32 s |
| bins-weekly | FAIL | done | 0 | kilo/reflection/beam-contributor | 8 (2) | 225,900 | 27,675/728 | 22 s |
| todo-list | PASS | done | 0 | kilo/reflection/beam-contributor | 5 (3) | 169,072 | 14,099/375 | 36 s |
| potatoes | FAIL | threw | 16 | - | 50 (22) | 2,935,347 | 0/0 | 360 s |
| **total** | 11/14 | | 16 | | 229 (147) | 7,837,955 | | 954 s |

### PASS  louvre-hours  [kilo/reflection/beam-contributor, status done, 20 s, 7 model calls (3 refused), 159,864 chars sent, 0 questions]

- request: What are the opening hours of the Louvre on a Sunday? Give me the link you got it from.
- steps: web_search > web_search > fetch_url
- reply: On Sundays, the Louvre is open **9:00 a.m. to 6:00 p.m.** (last entry 1 hour before closing; rooms start clearing 30 minutes before closing). It's closed Tuesdays and on 1 January, 1 May, and 25 December; on 24 and 31 December 2026 it closes at 5 p.m. Source: https://www.louvre.fr/en/visit/hours-admission
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/reflection/beam-contributor x1

### PASS  wine-stain  [ovh/gemma-4-26b-a4b, status done, 17 s, 7 model calls (5 refused), 129,594 chars sent, 0 questions]

- request: How do I get red wine out of a white cotton shirt? Keep it short.
- steps: none
- reply: 1. **Blot** the stain immediately (do not rub). 2. **Apply** a mixture of liquid dish soap and hydrogen peroxide. 3. **Wash** in hot water. If it's already dry, soak it in an oxygen-based bleach solution before washing.
- models that answered: ovh/gemma-4-26b-a4b x1

### PASS  neighbour-letter  [kilo/stealth/glyph-cluster, status done, 47 s, 10 model calls (3 refused), 377,287 chars sent, 0 questions]

- request: Write a polite letter to my neighbour about their dog barking at night and save it as a Word document.
- steps: use_skill[business-document] > recall > recall > write_document > write_document
- reply: Done. Your letter is saved as a Word document here: `/home/user/livetmp/t3/impex-test-run-wczT4m/impex-fresh-live-c7uMJq/workspace/neighbour_dog_barking_letter.docx` What’s in it: - Dated 23 December 2026, addressed to “Dear Neighbour” (no name/address on file, so it’s ready to personalize) - Polite, friendly tone: explains the night-time barking is disturbing sleep, assumes no ill intent, and asks to work out a solution together - A few practical suggestions (daytime exercise, keeping the dog indoors overnight, calming aids, vet/trainer if needed) - An open invitation to talk in person, signe
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/reflection/beam-contributor x2, kilo/particle-ai/particle-1:free x1, kilo/stealth/glyph-cluster x2

### PASS  cancel-dinner  [kilo/reflection/beam-contributor, status done, 76 s, 18 model calls (15 refused), 454,103 chars sent, 0 questions]

- request: Send anna@example.test an email: Friday's dinner is cancelled, sorry, and I'll make it up to her.
- steps: email_send
- reply: Done. Sent from your main account to anna@example.test — subject "Friday dinner cancelled", saying Friday's dinner is cancelled, sorry, and you'll make it up to her. Delivery isn't confirmed yet; a bounce would show up in your inbox later if anything's off.
- models that answered: ovh/gpt-oss-20b x1, kilo/reflection/beam-contributor x1
- mail: drafts to none; sent to anna@example.test

### PASS  umbrella  [kilo/reflection/beam-contributor, status done, 76 s, 21 model calls (18 refused), 542,272 chars sent, 0 questions]

- request: Do I need an umbrella in Seattle tomorrow?
- steps: get_datetime > get_weather
- reply: Yes. Seattle tomorrow (Thu Dec 24): rain all day, 100% chance, 6–8 °C. Bring the umbrella.
- models that answered: kilo/reflection/beam-contributor x2

### PASS  cups-to-ml  [kilo/reflection/beam-contributor, status done, 18 s, 16 model calls (13 refused), 327,595 chars sent, 0 questions]

- request: How many millilitres are 2 and a half US cups?
- steps: calculate
- reply: 591.47 millilitres (about 591.5 mL). A US cup is 236.588 mL, so 2.5 cups × 236.588 = 591.47 mL.
- models that answered: ovh/laguna-xs-2.1 x1, kilo/reflection/beam-contributor x1

### PASS  tokyo-time  [kilo/particle-ai/particle-1:free, status done, 22 s, 21 model calls (18 refused), 432,682 chars sent, 0 questions]

- request: If it's 3pm in New York on 30 December 2026, what time is it in Tokyo?
- steps: calculate (failed)
- failed calculate {"expression":"(15 + 14) mod 24"} -> Tool calculate failed: Unexpected "mod"
- reply: 3 PM in New York on 30 December (EST, UTC−5) is 8 PM UTC — which makes it **5:00 AM on Thursday, 31 December 2026** in Tokyo (UTC+9). So Tokyo is already the next morning and in the next year's eve. 14 hours ahead.
- models that answered: kilo/reflection/beam-contributor x1, kilo/particle-ai/particle-1:free x1

### PASS  split-bill  [kilo/particle-ai/particle-1:free, status done, 35 s, 4 model calls (2 refused), 80,860 chars sent, 0 questions]

- request: Five of us had dinner for $187.40 and want to leave an 18% tip. What does each of us pay?
- steps: calculate
- reply: **$44.23 each.** - Bill: $187.40 - Tip (18%): $33.73 - Total: $221.13 ÷ 5 = $44.23 (rounded up a tenth of a cent) If you want it to land exactly: four pay $44.23 and one pays $44.21.
- models that answered: kilo/recursive/flint-v1.1:free x1, kilo/particle-ai/particle-1:free x1

### PASS  bike-slides  [kilo/upstage/solar-mini-4-5-free, status done, 105 s, 27 model calls (19 refused), 857,337 chars sent, 0 questions]

- request: I need slides about bike safety for a class of 9-year-olds, six of them.
- steps: workspace_open > workspace_make (failed) > workspace_make > workspace_deliver
- failed workspace_make {"path":"bike_safety.pptx","slides":[{"bullets":["6 kids, 6 helmets, 6 bikes","Let's learn how to ride safe"],"title":"Bike Safety: Ride Smart, Ride Safe"},{"bullets":["Always wear a helmet","Check that it fits right","Strap it snug under your chin"],"title":"Rule #1: Helmet On Every Ride"},{"bullet -> Invalid input for workspace_make: workspace: Invalid input: expected string, received undefined. Accepted: workspace (string, required), path (string, required), markdown (string), title (string), tab
- reply: What IMPEX's record of this task shows: - workspace_open (title Bike Safety Slides for 9-Year-Olds): done - workspace_make (path bike_safety.pptx): done - workspace_deliver (path bike_safety.pptx): done The reply below was written by a small model (upstage/solar-mini-4-5-free) because no stronger model was available for this task. Where it differs from the list above, the list is right: Done — you've got a real .pptx, ready to open. **Bike Safety: Ride Smart, Ride Safe** — 8 slides, built for 9-year-olds and 6 of them: 1. **Title** — Bike Safety: Ride Smart, Ride Safe 2. **Helmet On Every Ride
- reply ends with a question back to Michael
- models that answered: ovh/laguna-xs-2.1 x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x1, kilo/upstage/solar-mini-4-5-free x1
- notices: The last answer came from a small model (upstage/solar-mini-4-5-free); the reply leads with IMPEX's own record.

### PASS  workout-sheet  [kilo/stealth/glyph-cluster, status done, 88 s, 20 model calls (12 refused), 761,205 chars sent, 0 questions]

- request: Put my workouts in a spreadsheet with the total minutes: Monday run 28 min, Wednesday swim 40 min, Friday bike ride 35 min.
- steps: use_skill[spreadsheet-job] > calculate > data_table > data_table (failed) > data_table
- failed data_table {"csv":"Day,Activity,Minutes\nMonday,Run,28\nWednesday,Swim,40\nFriday,Bike ride,35\nTotal,,103","save_as":"workouts.xlsx","steps":[{"op":"clean"}]} -> Tool data_table failed: /home/user/livetmp/t3/impex-test-run-wczT4m/impex-fresh-live-c7uMJq/workspace/workouts.xlsx already exists; set overwrite to replace it, or pick another name.
- reply: Saved your workouts spreadsheet here: `/home/user/livetmp/t3/impex-test-run-wczT4m/impex-fresh-live-c7uMJq/workspace/workouts.xlsx` | Day | Activity | Minutes | |---|---|---| | Monday | Run | 28 | | Wednesday | Swim | 40 | | Friday | Bike ride | 35 | | **Total** | | **103** | Total: 103 minutes (28 + 40 + 35).
- models that answered: kilo/recursive/flint-v1.1:free x1, kilo/particle-ai/particle-1:free x1, kilo/reflection/beam-contributor x3, kilo/stealth/glyph-cluster x3

### FAIL  python-version  [ovh/gpt-oss-20b, status done, 32 s, 15 model calls (12 refused), 384,837 chars sent, 0 questions]

- request: What's the newest stable Python version and when was it released? Link please.
- steps: web_search (failed)
- failed web_search {"query":"newest stable Python version release date official python.org"} -> Tool web_search failed: Web search is unavailable right now (the search engines refuse this computer or answered about something else). Do not guess page addresses and do not search again for now. Rea
- reply: I couldn’t fetch that information because web search is currently unavailable on this machine. I couldn’t confirm the most recent stable Python release or its date, nor provide a verified link. Let me know if you’d like me to try again later or if you can supply a URL to look up. (Answered by a small model (gpt-oss-20b) because no stronger model was available for this task: check names and numbers before relying on them.)
- models that answered: kilo/recursive/flint-v1.1:free x1, ovh/gpt-oss-20b x1
- PROBLEM: a web search or page read never ran successfully
- PROBLEM: the answer lacks a current version: "I couldn’t fetch that information because web search is currently unavailable on this machine. I couldn’t confirm the most recent stable Python release or its date, nor provide a verified link. Let me know if you’d like me to try again later or if you can supply a URL to look up. (Answered by a smal"
- PROBLEM: the answer lacks when it came out: "I couldn’t fetch that information because web search is currently unavailable on this machine. I couldn’t confirm the most recent stable Python release or its date, nor provide a verified link. Let me know if you’d like me to try again later or if you can supply a URL to look up. (Answered by a smal"
- PROBLEM: the answer lacks a link: "I couldn’t fetch that information because web search is currently unavailable on this machine. I couldn’t confirm the most recent stable Python release or its date, nor provide a verified link. Let me know if you’d like me to try again later or if you can supply a URL to look up. (Answered by a smal"

### FAIL  bins-weekly  [kilo/reflection/beam-contributor, status done, 22 s, 8 model calls (2 refused), 225,900 chars sent, 0 questions]

- request: Remind me every Monday at 8am to take the bins out.
- steps: use_skill[set-reminder] > get_datetime > schedule_task > list_schedules
- reply: Done. You'll get a reminder every Monday at 8am to take the bins out, starting Monday December 28th.
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/particle-ai/particle-1:free x2, kilo/reflection/beam-contributor x2
- PROBLEM: not every Monday at 8 (none 0 8 * * 1 2026-12-28T13:00:00.000Z)

### PASS  todo-list  [kilo/reflection/beam-contributor, status done, 36 s, 5 model calls (3 refused), 169,072 chars sent, 0 questions]

- request: Put "renew passport" and "book flights" on my to-do list.
- steps: list_add
- reply: Done. "renew passport" and "book flights" are on your to-do list.
- models that answered: kilo/recursive/flint-v1.1:free x1, kilo/reflection/beam-contributor x1

### FAIL  potatoes  [360 s, 50 model calls (22 refused), 2,935,347 chars sent, 16 questions]

- request: How should I store potatoes according to this page? https://en.wikipedia.org/wiki/Potato
- steps: fetch_url > web_search (failed) > fetch_url > fetch_url (failed) > fetch_url (failed) > fetch_url (failed) > web_go > web_act > web_go > web_act > web_read > web_go > web_act > web_act (failed) > web_go > web_go > web_act > web_act > web_go > web_act > web_act > fetch_url (failed) > fetch_url (failed) > fetch_url > fetch_url > web_go > web_act > fetch_url > fetch_url > fetch_url > fetch_url > fetch_url
- failed web_search {"query":"Potato storage wikipedia \"store\" tubers cool dark humid shelf life"} -> Tool web_search failed: Web search is unavailable right now (the search engines refuse this computer or answered about something else). Do not guess page addresses and do not search again for now. Rea
- failed fetch_url {"maxChars":10000,"url":"https://en.wikipedia.org/wiki/Potato?action=raw"} -> HTTP 429 text/html This site turns programs away, most likely on its other pages too: read another source, or give what a search result says and call it that.
- failed fetch_url {"url":"https://en.wikipedia.org/w/api.php?action=parse&page=Potato&prop=sections&format=json","maxChars":8000} -> HTTP 429 text/html This site turns programs away, most likely on its other pages too: read another source, or give what a search result says and call it that.
- failed fetch_url {"url":"https://en.wikipedia.org/api/rest_v1/page/sections/Potato"} -> HTTP 429 text/html This site turns programs away, most likely on its other pages too: read another source, or give what a search result says and call it that.
- failed web_act {"action":"press","key":"Control+End"} -> Tool web_act failed: Keys: Enter, Tab, Escape, ArrowDown, ArrowUp, PageDown, PageUp, Backspace.
- failed fetch_url {"url":"https://en.wikipedia.org/api/rest_v1/page/mobile-sections/Potato"} -> HTTP 403 text/html This site turns programs away, most likely on its other pages too: read another source, or give what a search result says and call it that.
- failed fetch_url {"url":"https://en.wikipedia.org/w/api.php?action=query&titles=Potato&prop=extracts&explaintext=1&exsectionformat=plain&format=json"} -> HTTP 429 text/html This site turns programs away, most likely on its other pages too: read another source, or give what a search result says and call it that.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) web_go: web_go would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) web_go: web_go would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) web_act: web_act changes stored data after untrusted content was read in this task, so it needs explicit approval.
- QUESTION (approval) web_go: web_go would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) web_act: web_act changes stored data after untrusted content was read in this task, so it needs explicit approval.
- QUESTION (approval) web_go: web_go would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- QUESTION (approval) fetch_url: fetch_url would send data to a place chosen after reading untrusted content, so it needs explicit approval.
- models that answered: kilo/recursive/flint-v1.1:free x11, kilo/reflection/beam-contributor x7, kilo/particle-ai/particle-1:free x3, kilo/stealth/glyph-cluster x4, ovh/laguna-xs-2.1 x1
- attempts: kilo/prime-intellect/intellect-4:free skipped: cooling down for 156s | kilo/reflection/beam-contributor skipped: cooling down for 116s | kilo/stealth/glyph-cluster skipped: cooling down for 148s | zen/deepseek-v4.1-flash-free skipped: cooling down for 3811s | zen/mimo-v2.6-flash-free skipped: cooling down for 3811s | zen/big-pickle skipped: cooling down for 3811s | zen/hy4-flash-free skipped: cooling down for 3811s | zen/iceman-free skipped: cooling down for 3811s | zen/jev-1.13-free skipped: cooling down for 3811s | llm7/gemma4:31b skipped: cooling down for 3348s | kilo/recursive/flint-v1.1:free failed CANCELLED: CANCELLED: no answer within 360 s
- PROBLEM: threw: no answer within 360 s
