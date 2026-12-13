# ADR-0270: Business operations as read-only, dry-run analyses

2026-12-13. Status proposed.

## Context
The owner runs businesses (Saunders is the first real test, not a special case) and asks for the everyday operations work:
watch competitors' prices, check margins, know what to reorder, find late or stuck orders, compare supplier quotes,
reconcile the bank against the books. Models are bad at arithmetic over hundreds of rows, invent numbers when a field is
missing, and a tool that changes prices, orders stock or posts journal entries is consequential with real money at stake.

## Decision
Six tools in the `bizops` group (`src/bizops/`), loaded by words, each a pure deterministic analysis plus a thin tool:
`bizops_competitors`, `bizops_pricing`, `bizops_inventory`, `bizops_orders`, `bizops_suppliers`, `bizops_reconcile`.
- Input is data already in a project workspace (CSV through the strict `readCsv` of `src/business-os/csv.ts`, or JSON),
  paths checked by `cleanRelative`/`resolveInside`; 8 MB and 20,000 rows per file, refused whole above that.
- Money is integer minor units; an amount that needs a guess (`1,200`, `1.200`) is refused with its line, never guessed. An
  unmeasured input (velocity, minimum margin, shipping, duties, elasticity) is shown as "unknown", never as zero.
- Every report lists the skipped rows with the reason and the assumptions used (lead time default, the landed-cost
  formula, the matching passes) and says that it changed nothing. Suggestions (prices within ±10% that never undercut the
  minimum margin, a reorder list, the cheapest supplier, reconciliation causes) are proposals for the owner.
- The only effect is a report under `reports/bizops/` (and snapshots under `bizops/competitors/`) in the same workspace,
  so the tools are `reversible` + `contained`, like the site builder. File tools are `privateOutput` and untrusted when the
  file came from outside (`thirdPartyPath`, `ws.isUntrusted`). The competitor monitor is always untrusted output, reads
  pages with GET through the guarded public fetch (`fetchPublicFollowing`), asks before a model-chosen address with data in
  it once the task is tainted (`mayCarryOut`), marks its snapshots untrusted, and shows page text only as quoted,
  80-character excerpts. CSV cells starting with `= + - @` get an apostrophe.

## Consequences
The numbers are reproducible from the files and testable on fixtures; a free model only has to choose the tool and
read the answer. Owners must export their data first; a connector that drops exports into a workspace makes it automatic.
`contained` on the competitor monitor is a judgement call: its effects stay in the workspace, but it reads the public web
(the same exposure as `fetch_url`, which is `read_only`).

## Not built
Live data connectors (shop, POS, bank, accounting APIs); any write, send, order, payment, price change or ledger post;
demand forecasting or revenue effects from price elasticity; currency conversion; checking a supplier's `source_url`
online; scheduled competitor runs (a scheduler can call the tool; none is wired here).
