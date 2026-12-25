# ADR-0368: A small free search engine is asked when the big ones refuse

Status: accepted (2026-12-23). Builds on ADR-0080, ADR-0170 and ADR-0369. Issue E-1622.

## Context
DuckDuckGo refuses the addresses of data centres, also the server's, and Bing answers programs with pages about one word of the question:
"best robot vacuum under 300" brought dictionary pages about "best". The page about the question that ADR-0369 asks for was then an article
of Wikipedia, which knows no prices and no tests. A background job about robot vacuums came back as a PDF with "Not verified" in every row.

## Decision
1. **Mwmbl** (`https://mwmbl.org/api/v1/search/`), a non-profit engine with an open interface, is asked when DuckDuckGo, the owner's agent search
   and Bing gave no page about the question, together with Wikipedia. No key, no account, no price. Both lines use it.
2. **Its pages are checked and put in order here.** Only pages about the question count (`fitsQuestion`), and those that hold its rare words come
   first ("roomba" before "best"). The model is told that a small engine may miss the best page, and to read a page before it gives a price.
3. **It is asked sparingly**: once for a search, one search at a time for everybody together, ten minutes of rest after a refusal. Its terms forbid
   scraping and "excessive automated queries".
4. **What reaches it**: up to ten words of the question. Never who asks; not at all when the question holds an email address or a phone, card or
   account number (`namesSomeone`). Its privacy page, read 2026-12-23, says "we do not keep a record of your searches that is linked to you
   or your account", and also that the words go on to other sources and that what is learned from them (new pages and their words) may enter its
   public index. So people are told where their search words go (`/privacy`).

## Rejected
- **Parallel's agent search** for people who text the public number: its terms let it learn from what it is asked (ADR-0369).
- **Google's and Bing's news feeds**: their terms allow a personal reader, not a service for others.
- **Brave, Google, Tavily**: a key with a card, or terms that use the questions as well.
- **Looking like a browser** to get past a refusal: never.

## Checked
Three tests with stub answers in the shape of its real ones. Live from a refused address: RTINGS, Mashable and TechRadar for the vacuums, and the job that
had said "Not verified" everywhere returned a two-page comparison. A sample, not a rate.

## Limits and the way back
Small index: a narrow or a very new question may find nothing, and then the answer says that search is down, as before. The server must be able to
reach `mwmbl.org` (`deploy/impex-egress.service`); the same name added to `IMPEX_EGRESS_DENY` there switches it off without a release.
