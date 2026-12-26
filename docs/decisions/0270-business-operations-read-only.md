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

## Amendment 2026-12-16: real export shapes (E-850, E-851, E-852, E-854, E-970)
- Files are read as banks, shops and accounting programs write them (`src/bizops/table.ts`, `readTable`): each analysis's
  column spec lists other header names (some only with a shop export's signature columns, so a plain `name` is never read as
  an order number), and each tool takes a `columns` map for names it does not know. The header may sit below title lines.
  Separate Debit and Credit columns make one signed amount (a bank's debit is money out; a ledger's debit is money in, as
  books keep the bank account). Numeric dates are read month- or day-first only when a date in the file settles it, else
  the tool asks for `dateFormat`; nothing is guessed. A shop's further line-item rows of one order are folded into it.
- `readCsvRecords` (`src/business-os/csv.ts`) keeps each record's physical line; errors name it. `readCsv`'s contract is
  unchanged for its other caller.
- Reconciliation takes `ledgerSign`: `same`, `opposite`, or `auto` (default), which flips only when the flipped reading
  matches at least two pairs and more than twice as many, and says so in the summary and the assumptions.
- Competitor pages: products from JSON-LD and price meta tags, raised cents, `$`/`£` amounts with a thousands comma, a
  `decimal` hint for other pages; a renamed item is paired by product code, or by name words and a close price ("probably
  renamed"). Element stripping is a forward pass (E-970: a hostile page no longer costs seconds per unclosed tag).
- Still not built: a run on the owner's real exports (E-856).

## Amendment 2026-12-23: price breaks, currencies, one line per item (E-853, E-855, E-972, E-973)
- Supplier quotes: `shipping_per_unit`, and price breaks as one row per quantity with `from_qty`; each quantity takes the row it
  reaches. Without a quantity the smallest order every supplier takes is compared. No currency is converted.
- Reconciliation pairs lines of one currency only. It comes from a `currency` column, a code or sign in the amount, or the
  tool's `currency` for a file that names none; a line without any is compared with every currency and the report says so. Sums
  are given per currency. A currency column that belongs to a "foreign amount" column is not used, and a currency nobody can
  read skips the row with the reason. The split search still stops after 200,000 tries and says so.
- Competitor pages: an item the product data and the visible text name differently, at one price with shared name words, is
  listed once; the other name is kept (`also`), so older snapshots do not report it gone.
- `contained` stays on the competitor monitor (E-853): reading a public page changes nothing, and `askWhenTainted` is checked
  before the `contained` rule in `src/governor.ts`, so an address that could carry something out still asks.
