# ADR-0256: Research is judged by code: source credibility, dates, an evidence ledger and labelled claims

2026-12-13. Status accepted (mocked tests only; not deployed; no live web run). Directive section 16.

## Context
IMPEX could read pages (`fetch_url`) and cite them, but nothing checked who published a page, how old it was, whether a quote
was really on it, or whether two sources disagreed. A model could call a forum post "verified".

## Decision
Judgment is deterministic (`src/research/`); the model only gathers.
1. `credibility.ts`: `assessSource(url)` puts a publisher in a tier (official, academic, reference, news, company, community,
   social, unknown) with a score; `isPrimaryFor(url, subject)` says a page belongs to the subject it is about.
2. `dates.ts`: `findDates` reads written dates from a page; `freshness` is fresh (90 days), recent (365), dated (730), old, undated.
3. `ledger.ts`: one ledger per task. `addSource` records a page the task actually read; `addClaim` needs a source, a quote
   **found in that source's text**, and a value **inside the quote**. `evaluate` labels each claim: verified (two independent
   sources, independent = different registrable domain, or one primary source), strongly supported, estimate, assumption,
   unverified. A time-sensitive claim from an old or undated source is refused. Two sources that give different values for
   the same thing are listed as a contradiction and resolved only when one is clearly stronger (gap of 20 points).
4. `cache.ts`: `data/research-cache.json`, 12 hours, 40 pages, 20,000 characters each: a second look at the same page is free.
5. Tools (group `research`, loaded with `load_tools`): `research_read` (one page per call, reuses the SSRF-safe `fetch_url`,
   `untrustedOutput`, asks when the task is tainted), `research_claim`, `research_report` (structured findings with citations).
   Reading with `research_read` counts as having researched, for the playbook gate and the citation check.

## Not done
No live run: nothing here searched the real web. Credibility lists are hand-written (a site missing from them is "unknown",
which scores low, not zero). Image and PDF text are not read.
