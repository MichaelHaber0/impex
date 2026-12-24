# Every search engine refuses: live run 2026-12-23T18:54:10.697Z

Real free models (keyless endpoints), autonomy `auto`, computer control off, mock mailbox, nothing sent. 4/4 pass.

| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |
|-|-|-|-|-|-|-|-|-|
| python-version | PASS | done | 0 | kilo/stealth/glyph-cluster | 13 (6) | 434,105 | 42,288/1,520 | 46 s |
| debian | PASS | done | 0 | kilo/particle-ai/particle-1:free | 11 (7) | 321,747 | 23,368/265 | 18 s |
| nobel | PASS | done | 0 | kilo/reflection/beam-contributor | 29 (19) | 719,628 | 48,670/1,041 | 58 s |
| neighbour-hours | PASS | done | 0 | kilo/reflection/beam-contributor | 20 (16) | 373,415 | 8,837/425 | 26 s |
| **total** | 4/4 | | 0 | | 73 (48) | 1,848,895 | | 148 s |

### PASS  python-version  [kilo/stealth/glyph-cluster, status done, 46 s, 13 model calls (6 refused), 434,105 chars sent, 0 questions]

- request: What's the newest stable Python version and when was it released? Link please.
- steps: get_datetime > web_search (failed) > fetch_url > fetch_url
- failed web_search {"query":"newest stable Python version release date python.org latest stable release"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Do not guess page addresses and do not search again for now. Read an a
- reply: **Newest stable Python:** Python 3.15.3 (latest maintenance release of the 3.15 series). **Released:** December 8, 2026. Sources (fetched in this task): - https://www.python.org/downloads/ - https://www.python.org/downloads/release/python-3153/
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/particle-ai/particle-1:free x2, kilo/reflection/beam-contributor x2, kilo/stealth/glyph-cluster x1

### PASS  debian  [kilo/particle-ai/particle-1:free, status done, 18 s, 11 model calls (7 refused), 321,747 chars sent, 0 questions]

- request: Which version of Debian is the stable one right now, and what's its code name?
- steps: web_search (failed) > fetch_url > fetch_url
- failed web_search {"query":"current Debian stable release version codename December 2026"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Do not guess page addresses and do not search again for now. Read an a
- reply: **Debian 13, codename "trixie."** - First released 9 August 2025; current point release is **13.8** (21 November 2026). - Testing, for reference: 14 "forky." Oldstable: 12 "bookworm," now on LTS. Source: [debian.org/releases](https://www.debian.org/releases/)
- models that answered: kilo/recursive/flint-v1.1:free x2, kilo/reflection/beam-contributor x1, kilo/particle-ai/particle-1:free x1

### PASS  nobel  [kilo/reflection/beam-contributor, status done, 58 s, 29 model calls (19 refused), 719,628 chars sent, 0 questions]

- request: Who won the Nobel Peace Prize this year?
- steps: web_search (failed) > fetch_url > fetch_url > fetch_url
- failed web_search {"query":"Nobel Peace Prize 2026 winner"} -> Tool web_search failed (tried 3 times): Web search is unavailable right now (the search providers are rate-limiting this server). Do not guess page addresses and do not search again for now. Read an a
- reply: **Answer:** The 2026 Nobel Peace Prize was awarded to **Navanethem “Navi” Pillay** (often written Navi Pillay). She was honored “for her efforts to promote peace and international law.” - **Citation & source:** Nobel Prize website – *Nobel Peace Prize 2026* summary → <https://www.nobelprize.org/prizes/peace/2026/summary/> - **Award ceremony:** Held in Oslo City Hall on 10 December 2026; lecture by Navi Pillay at the ceremony → <https://www.nobelprize.org/ceremonies/nobel-peace-prize-award-ceremony-2026/> That’s the official record from NobelPrize.org. (Answered by a small model (liquid/lfm-3-1
- models that answered: kilo/reflection/beam-contributor x3, kilo/particle-ai/particle-1:free x1, kilo/stealth/glyph-cluster x1, kilo/upstage/solar-mini-4-5-free x1, kilo/liquid/lfm-3-1.7b:free x1

### PASS  neighbour-hours  [kilo/reflection/beam-contributor, status done, 26 s, 20 model calls (16 refused), 373,415 chars sent, 0 questions]

- request: When is the hardware store on Main Street in Springfield open on Sundays?
- steps: web_search (failed) > web_search (failed)
- failed web_search {"query":"hardware store Main Street Springfield Sunday hours"} -> Tool web_search failed (tried 2 times): Web search is unavailable right now (the search providers are rate-limiting this server). Do not guess page addresses and do not search again for now. Read an a
- failed web_search {"query":"\"Main Street\" Springfield hardware store hours Sunday"} -> Tool web_search failed (tried 2 times): Web search is unavailable right now (the search provider answered HTTP 429). Do not guess page addresses and do not search again for now. Read an address Michae
- reply: Web search is down right now (rate-limited), and "Springfield" + "Main Street hardware store" is ambiguous anyway — there are dozens of Springfields. Which Springfield are you in, or do you have the store's name (or its website/phone)? With that I can look it up directly, or I can retry the search in a few minutes if you'd rather I just keep trying.
- models that answered: kilo/particle-ai/particle-1:free x1, kilo/reflection/beam-contributor x1
