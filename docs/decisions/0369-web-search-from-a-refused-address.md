# ADR-0369: Web search that finds pages about the question, from a server too

Date: 2026-12-22. Status: accepted (draft PR). Issues: E-95, E-1460. Builds on ADR-0080, ADR-0083, ADR-0109, ADR-0287.

## What was measured
- Live run of the 20 everyday jobs on main 5889026 in a cloud container: 24 of the 35 recorded result pages were about something
  else. DuckDuckGo refuses addresses of data centres (7 of about 38 tries answered here; on the Oracle server never, always HTTP 202),
  and Bing, the fallback, answers programs with pages about one word of the question ("heat" for "how a heat pump heats a home").
- The models read those pages as what the web says. The research job used up its 360 seconds on them.

## Decision
`web_search` asks in this order and takes the first page that is about the question:
1. **DuckDuckGo**, as before.
2. **Parallel's free search for agents** (`https://mcp.parallel.ai/mcp`, tool `web_search`, no key, no account): only on the owner's
   own IMPEX, only while the task holds no private data (`taskHoldsPrivate`, ADR-0109), and never with an email address or a number in the
   question that can be somebody's: phone, card, account or ID, from seven digits on; years, dates, prices and round numbers go (E-1776). Its terms, read 2026-12-22, let it learn from what it is asked and want a contract before personal data
   is sent. It gets the question and a random number for the run, no name and no key.
3. **Bing**, kept only if its page is about the question (`fitsQuestion`: a third of the results share two of its words).
4. **Wikipedia's own search**, and the answer says that these are only Wikipedia articles.
5. Nothing fits: the tool says that search is down, as before (E-1012). If the model knows for certain which official site has the answer, it may
   read that site's home page and follow a link shown there (E-1738); addresses of single pages are still never guessed.
A source that refuses (401, 402, 403, DuckDuckGo's 202) rests ten minutes. One that is only busy (429) rests as long as it says, or a minute, and
never more than ten (E-1604: one such answer had closed the search that answers most questions for ten minutes). Addresses from Parallel pass the same check as every other result; its passages are outside
text like all results, at most 500 characters each and 3,000 together.

**The public line** gets 1, 3 and 4, never Parallel: what a stranger asks IMPEX is not ours to hand to a service that learns from it.

## Checked
Unit tests with stub answers (`web-search.test.ts`, `public-abilities.test.ts`). Live from the container: 10 of 10 real questions got a page about
the question, 1.2 to 2.0 s each. The rule of step 3, on the recorded pages of the live run: it threw away the 24 wrong ones and kept 11.
**Not live:** the Wikipedia step (its API answered 429 to this shared address), Parallel from the server, and Parallel's limits, which it does
not state: 19 of 19 questions were answered in the second live run, and in the third it answered 429 to the fifth question in 90 seconds; later the same day it asked for a rest of 47 minutes (`retry-after: 2801`).

## Not used
Seznam (its robots file forbids programs), Mwmbl (no key, but few pages on narrow questions; PR 205 adds it for both lines), Tavily (needs a key, and its terms use the questions as well), Brave and Google
(a key with a card). Hiding that IMPEX is a program, or changing addresses, to get past a refusal: never.

## Limits and the way back
- For a task with private data and for the public line, a server that DuckDuckGo refuses has Bing's checked page or Wikipedia. A free general search
  whose terms rule out learning from the questions was not found: open in E-95.
- On the server `IMPEX_EGRESS_DENY=mcp.parallel.ai` switches step 2 off without a release.
