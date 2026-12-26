# Web search from a datacenter address, 2026-12-22 (E-95)

Live, from a cloud container (not the Oracle server, not the PC), real web, neutral questions, no keys. Code: main `04699b35`
plus this branch. Scripts were throwaway; the recorded Bing answers are in `test/fixtures/bing-from-a-datacenter.json`.

| Way | Questions | Got results | About the question | Time each |
|-|-|-|-|-|
| `web_search` on main (DuckDuckGo, then Bing) | 10 | 10 | 8 | 2.1 to 4.9 s |
| of these: DuckDuckGo answered itself | 10 | 5 | 5 | |
| Bing alone | 14 | 14 | 4 | about 1 s |
| DuckDuckGo again while it refuses, 4 tries 2 s apart | 6 | 0 of 24 tries | 0 | |
| Exa's hosted search through IMPEX's own connector, no account | 12 | 12 | 12 | 0.5 to 1.0 s |

What it means:
- **Bing's answer to a server is mostly about the first word of the question only.** "best CRM for small landscaping business" gave
  Best Buy, "how to file an LLC in Delaware cost" gave a file app. The model got these as real results. The other words of the
  question tell the two apart: in the 4 good answers all of them occur in the results, in the 10 bad ones 60% at most.
  `aboutTheQuestion` now asks for two thirds; below that the answer counts as none and IMPEX says that search is down.
- **Trying again at once does not help**, and the registry did it three times on top of the tool's own tries: one refused search
  made 9 requests in 9 s and closed `web_search` for a minute. `web_search` now says it tries by itself (`ownRetries`): 3 requests.
- **Other keyless pages refuse a server too** (one request each): Wikipedia's API 429, Ecosia 403, Startpage and Brave a robot
  check, Mojeek 403, Yahoo 500. IMPEX does not work around such checks.
- **Exa** documents its keyless search for programs ("rate-limited", for trying it out). It may keep the words searched for to
  improve its service, so IMPEX uses it only after the owner connects it (Connectors, "Exa search", or "connect exa" in chat); then
  `web_search` asks it whenever DuckDuckGo gives nothing. Not for the public number: its terms do not cover other people's searches.
- Tavily also has a keyless mode; not used, because using it opens an account in the owner's name and it may train on the searches.

Not measured: the Oracle server and the PC (a home address is usually not refused). After the next deploy: ten questions from each.
