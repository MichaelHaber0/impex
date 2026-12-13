# ADR-0257: A researched lead batch becomes a checked dataset, drafts and a campaign preview; nothing is sent

2026-12-13. Status accepted (mocked tests only; not deployed). Directive section 15 and acceptance test 4.
Saunders is the real-world integration case; nothing here is Saunders-specific (tested with a second business).

## Decision
`src/business-os/review-package.ts`, all read-only except one approval item and one CSV in the business's own folder:
1. `buildDataset`: each new prospect is `ready`, `needs_review` or `rejected`, with its reasons: excluded domain, suppressed,
   already a customer or signup, duplicate (by registrable domain or address), free-mail, email domain differs from the
   website, contact not read from the business's own site, no email, no evidence, only low-credibility evidence.
2. `datasetCsv` / `saveDataset`: spreadsheet-safe (a cell starting `= + - @` gets a leading quote).
3. `draftOutreach`: one-to-one drafts only for ready rows, built from the business's own profile (description, first two facts,
   first product, signature), the prospect's record and an opt-out line. No price, promise or claim the owner did not configure. Status `draft`: nothing sends it.
4. `previewCampaign`: what the next approved send would do, by `screenAudience`, the **same function** `dispatch` uses, so a
   preview cannot promise what a send refuses (tested: preview count equals real recipients). Reads only.
5. `submitForReview`: one `outreach.review` approval per day and content. Approving it records that the owner read the drafts; it does **not** approve a send (tested).
6. Tools: `business_review` (reversible; builds all of the above, optionally submits), `business_configure` (owner origin only,
   consequential, strict schema; cannot set mode, permissions, budget or approvals), `business_setup` gains `preset`
   (`wholesale-b2b`, `local-business-services`).

## Review fixes (independent review, E-819)
The preview now also asks the policy (emergency stop, refusals for send and import: only a refusal is written to the audit) and
uses the send's capacity formula. It says what only the provider can tell (template still approved, credits, blocked
addresses) was **not checked**. The approval item carries the first five drafts' text and its key follows the text.

## Unchanged on purpose
Saunders is not live; old outreach stays off; nothing leaves without the owner's approval; researched businesses have no
marketing consent, so they are never in the campaign audience: drafts are for the owner to send himself.

## Not built (honest)
Competitor monitoring, pricing analysis, inventory, order management, supplier research, financial reconciliation. The
dataset takes the leads the existing discovery produced; it does not itself search the web.
