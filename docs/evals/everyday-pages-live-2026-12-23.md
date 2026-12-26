# Long pages and refused searches: live run 2026-12-23T14:20:11.460Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 6/6 pass.
Code: 2013b458 (E-1736..E-1739 fixed). Cloud container, no key of any provider. Four of the six ask about one part of a long page: an article of 79,000 characters, a second one, a whole book (578,000 characters) and a tax publication. `potatoes` had failed twenty minutes earlier on the code before (360 s, 16 questions to Michael; `everyday-fresh-live-2026-12-23.md`). E-1738 was not put to the test: the search answered. What this run showed: E-1771 and E-1772, fixed since. Every answer was read and compared with its page.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| python-version | PASS | done | 0 | kilo/reflection/beam-contributor | 23 (13) | 784,842 | 35,479/1,874 | 148 s |
| node-lts | PASS | done | 0 | kilo/stealth/glyph-cluster | 24 (18) | 850,451 | 52,050/1,921 | 92 s |
| potatoes | PASS | done | 0 | kilo/particle-ai/particle-1:free | 6 (3) | 173,585 | 19,292/461 | 23 s |
| decaf | PASS | done | 0 | ovh/gpt-oss-20b | 18 (15) | 663,020 | 16,933/798 | 44 s |
| red-headed | PASS | done | 0 | kilo/reflection/beam-contributor | 14 (5) | 586,232 | 64,564/1,662 | 133 s |
| deduction | PASS | done | 0 | kilo/reflection/beam-contributor | 8 (4) | 201,414 | 16,616/596 | 29 s |
| **total** | 6/6 | | 0 | | 93 (58) | 3,259,544 | | 469 s |

### PASS  python-version  [kilo/reflection/beam-contributor, status done, 148 s, 23 model calls (13 refused), 784,842 chars sent, 0 questions]

- request: What's the newest stable Python version and when was it released? Link please.
- steps: load_tools[research] > web_search > fetch_url > research_claim (failed) > research_read > research_claim
- failed research_claim {"claim":"The newest stable Python release is Python 3.15.3, released on December 8, 2026.","kind":"fact","source":1,"quote":"Python 3.15.3\n\nRelease date: Dec. 8, 2026\n\nThis is the third maintenance release of Python 3.15","key":"newest stable Python version","value":"Python 3.15.3","about":"Pyt -> Not filed: no source has been read yet. Read a page with research_read first.
- reply: Python **3.15.3**, released **December 8, 2026** — third maintenance release of the 3.15 series. Link: https://www.python.org/downloads/latest/
- models that answered: kilo/recursive/flint-v1.1:free x1, kilo/reflection/beam-contributor x5, kilo/stealth/glyph-cluster x3

### PASS  node-lts  [kilo/stealth/glyph-cluster, status done, 92 s, 24 model calls (18 refused), 850,451 chars sent, 0 questions]

- request: Which version of Node.js is the LTS right now? Give me the link you got it from.
- steps: load_tools[research] > fetch_url > fetch_url > research_claim (failed) > research_claim (failed)
- failed research_claim {"claim":"The current Node.js LTS line is v26 (codename Lithium), with v26.15.1 the latest LTS release, published 17 December 2026.","kind":"fact","source":1,"quote":"v 26 | Lithium | May 05, 2026 | Dec 17, 2026 | LTS","value":"v26.15.1","about":"nodejs.org","implication":"Answer for any install or  -> Not filed: no source has been read yet. Read a page with research_read first.
- failed research_claim {"claim":"The nodejs.org site labels v26.15.1 as the Latest LTS, while v27.0.0-alpha.0.4.0 is the latest alpha.","kind":"fact","source":1,"quote":"v26.15.1Latest LTSv27.0.0-alpha.0.4.0Latest Alpha","value":"v26.15.1","about":"nodejs.org","implication":"Confirms 26 is the recommended production line, -> Not filed: no source has been read yet. Read a page with research_read first.
- reply: **Current LTS (right now):** Node.js 26 “Lithium” (Active LTS). **Latest LTS release:** v26.15.1 (published 2026-12-17). **Source:** https://nodejs.org/en/about/previous-releases (confirmed against the official release index: https://nodejs.org/dist/index.json)
- models that answered: kilo/recursive/flint-v1.1:free x1, kilo/particle-ai/particle-1:free x2, ovh/laguna-xs-2.1 x1, kilo/stealth/glyph-cluster x1

### PASS  potatoes  [kilo/particle-ai/particle-1:free, status done, 23 s, 6 model calls (3 refused), 173,585 chars sent, 0 questions]

- request: How should I store potatoes according to this page? https://en.wikipedia.org/wiki/Potato
- steps: fetch_url > fetch_url
- reply: Straight from the page's Storage section ([Wikipedia – Potato](https://en.wikipedia.org/wiki/Potato#Storage)): **The three rules** - **Dark** — light turns them green and raises glycoalkaloids (solanine), which is the toxic part. - **Well ventilated** — airflow prevents condensation and CO₂ buildup. - **Temperature depends on how long you're keeping them:** - **Long-term: near 4 °C (39 °F).** Optimal commercial conditions hold potatoes 10–12 months. - **Short-term: 7–10 °C (45–50 °F)** is preferred. **Why not just go as cold as possible:** below 4 °C the starch converts to sugar — taste and co
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/particle-ai/particle-1:free x1

### PASS  decaf  [ovh/gpt-oss-20b, status done, 44 s, 18 model calls (15 refused), 663,020 chars sent, 0 questions]

- request: How do they take the caffeine out of coffee, according to https://en.wikipedia.org/wiki/Coffee?
- steps: fetch_url > fetch_url
- reply: They do it while the beans are still green. All commercial methods either: 1. **Soak** the green beans in hot water (often dubbed the *Swiss‑water process*) or 2. **Steam** them and then use a solvent to dissolve the caffeine‑containing oils. After the caffeine is removed, the beans are dried and roasted. Source: <https://en.wikipedia.org/wiki/Coffee> (Decaffeination section). (Answered by a small model (gpt-oss-20b) because no stronger model was available for this task: check names and numbers before relying on them.)
- models that answered: kilo/recursive/flint-v1.1:free x2, ovh/gpt-oss-20b x1

### PASS  red-headed  [kilo/reflection/beam-contributor, status done, 133 s, 14 model calls (5 refused), 586,232 chars sent, 0 questions]

- request: In the story of the Red-Headed League on https://www.gutenberg.org/files/1661/1661-h/1661-h.htm, how much was Mr. Wilson paid a week, and what did he have to do for it?
- steps: fetch_url > fetch_url > fetch_url > fetch_url > fetch_url > fetch_url > fetch_url
- reply: Mr. Wilson was paid **£4 a week**. His job was to **copy out the Encyclopædia Britannica** — he sat at a table at the League's office from **ten to two** each day, writing it out in longhand, and was paid four gold sovereigns at the end of each week. (It was purely nominal busywork, designed to keep him out of his pawnbroker's shop in the mornings.)
- models that answered: kilo/recursive/flint-v1.1:free x4, kilo/particle-ai/particle-1:free x1, kilo/reflection/beam-contributor x3

### PASS  deduction  [kilo/reflection/beam-contributor, status done, 29 s, 8 model calls (4 refused), 201,414 chars sent, 0 questions]

- request: According to https://www.irs.gov/publications/p501, what is the standard deduction for a single person under 65?
- steps: fetch_url > fetch_url > web_search
- reply: According to IRS Publication 501 (2025), for a single person under 65 (not blind, not a dependent), the standard deduction is **$15,750** (Table 6, "Standard Deduction Chart for Most People"). Source: https://www.irs.gov/publications/p501
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/reflection/beam-contributor x1
