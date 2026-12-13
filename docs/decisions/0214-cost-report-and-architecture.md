# ADR-0214: Spend is reported from the ledger, and the cost rules are written down

2026-12-13. Status proposed. Directive sections 26 and 19 (cost). Builds on ADR-0098-era paid-service rule and PR 69
(`IMPEX_PAID_SERVICES`, fail-closed).

## Context
`data/usage.jsonl` had every call and its cost but the views were "today" and "this session". Nothing showed spend by day,
model or session, free against paid, fallbacks, estimated prices, or whether the $0 rule held. The rules existed in code but
not in one document.

## Decisions
1. `costReport()` (`src/models/cost-report.ts`): window in UTC days, by day, model and session, paid against free, fallback
   and estimated-price counts, which paid services are named in `IMPEX_PAID_SERVICES`, and a verdict that says BREACH when the
   daily budget is $0 and any paid spend exists. Tool `cost_report` and `GET /v1/costs?days=N`. Read-only.
2. `docs/cost-architecture.md`: the rules and where they are enforced, capabilities by cost (free, free with a quota, needs the
   owner's own money), and what the file does not claim. A test fails if a paid service or free provider id is missing from it.
3. Prices in the ledger come from the registry and may be estimates; the report counts them instead of hiding them.

## Not claimed
Free compute is not unlimited: free quotas are per model and reset daily. Nothing here was measured against a live provider.
