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

## Review fixes (independent review, E-818)
A value must stand in the quote as a whole token; without a value, the quote must say at least half of what the claim says; a
model-named subject makes a page primary only when the page's registered name is that name (or begins it, 4+ letters) and never
for a forum or social site; units are whole words and numbers must agree within 0.1% (versions compare as words); a key is
the same question only with the same words; "strong" needs at least one source of credibility 45 or more; an undated page
cannot verify a time-sensitive claim; the HTTP Last-Modified header is not a date; `registrableDomain` knows `com.sg`-style
suffixes and shared hosts (github.io, wixsite.com, ...).

## Not done
No live run: nothing here searched the real web. Credibility lists are hand-written (a site missing from them is "unknown",
which scores low, not zero). Image and PDF text are not read.
