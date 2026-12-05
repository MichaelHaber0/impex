# ADR-0108: Retire the two older Saunders outreach engines

Status: accepted (2026-12-04). Supersedes ADR-0064 and the `IMPEX_SALES_OPERATIONS` worker (`docs/sales-operations.md`).
Work item S-04 of `docs/superpowers/plans/2026-12-04-simplify-impex.md`.

## Context

IMPEX had three outreach engines: the Saunders cold-email engine (`src/business/engine.ts`, `IMPEX_SALES`, ADR-0064),
the Saunders operations worker (`src/business/sales-operations.ts`, `IMPEX_SALES_OPERATIONS`) and the Business OS
(`src/business-os/`, `IMPEX_BUSINESS_OS`, ADR-0091), which replaced both for every business. The two older ones were
3,176 lines in 12 files, switched off (the owner's decision: `IMPEX_SALES=off`), and still cost: a `/sales` page and
`/v1/sales` routes on the server, a `sales` tool group, the `sales:ops` command, the `eval:sales` evaluation in every
`npm run check`, a hold that kept the Business OS waiting while one of them was on (audit E-30), an unfixed SSRF path
(audit E-72: lead websites read with the plain `fetch` and `redirect: "follow"`) and the plain risk of two engines mailing
the same person. The Business OS borrowed seven pieces from them.

## Decision

- The borrowed pieces move into the Business OS, with their tests: the strict CSV reader (`src/business-os/csv.ts`),
  `ProviderError` and `retryAfter` (`errors.ts`), the business mailbox (`gmail-inbox.ts`, which now throws the Business
  OS's own `NotSent`/`Unsendable` instead of the two hold errors, and keeps the Saturday reply hold in the business's
  own time zone, New York by default as before), and the website check with the email finder (`site-check.ts`: only
  the checks the Business OS calls; the Brave Search API client went with the engine).
- Everything else of `src/business/` is deleted, with the `/sales` page and routes, the `sales` tools and intent words,
  `src/cli/sales-ops.ts`, `npm run sales:ops`, `evals/sales-operations.ts` and `npm run eval:sales`, the `--sales` option
  of `npm run gmail:auth`, the E-30 hold and `heldInBackground`, which only those engines used. `npm run check` runs four
  offline evaluations; `eval:reliability` keeps its business scenario, now running the Business OS simulation.
- A retired setting is a note, not an error: any `IMPEX_SALES*` that is set and not `off` gives one start-up note that
  names it (never its value) and says it is ignored (`src/config/index.ts`, shown by start-up, `npm run setup` and
  `npm run doctor`). Nothing starts from it, and it no longer holds the Business OS.
- Data files on the machines are left alone: `data/business/` (`sales.json`, `settings.json`, `control.json`,
  `osm-cache.json`) and `data/sales-operations/` (`operations.json`, `ledger.sqlite`). Nothing reads them now.

## Consequences

- About 2,900 fewer lines of application code and one business system instead of three. E-72 is closed by removal.
- The opt-outs and bounces the old engines recorded are not in the Business OS's suppression list (they never were:
  E-79). The Business OS never mails researched prospects and Brevo keeps its own unsubscribes, so the reach is a store
  that opted out of the cold Gmail outreach and is also a Saunders signup or customer. They must be carried over before
  Saunders goes live on the Business OS; the old files hold what is needed (plain addresses with a status in
  `sales.json` leads, hashed addresses with a reason in `ledger.sqlite`).
- Credentials only the old engines read are now read by nothing: `BREVO_API_KEY`, `BRAVE_SEARCH_API_KEY` and every
  `IMPEX_SALES_*` token in `.env`, the vault entries `sales-gmail-refresh-token`, `brave-search-api-key`,
  `sales-brevo-api-key`, `sales-consent-token` and `sales-ordering-token`, and the keys in `data/business/settings.json`.
  Deleting them is the owner's step (with E-10's old credentials, S-06).
- Bringing an engine back is `git revert` of this change; its data is still on disk.
