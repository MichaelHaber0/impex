# Saunders sales operations

> **Retired (2026-12-04, ADR-0108).** The `IMPEX_SALES_OPERATIONS` worker, `npm run sales:ops` and the code this page
> describes were removed; the Business OS runs businesses now (`docs/business-os.md`). Kept as a record of how it worked.

## Current status

The `IMPEX_SALES_OPERATIONS` worker is integrated with IMPEX server startup. The checked-out code supports an isolated benchmark, shadow operation and explicit per-action activation. The production server still runs the legacy Saunders outreach configuration. A read-only production inventory found a Google OAuth client and a legacy Saunders mailbox token. It found no Brevo key, Brave key, consent or ordering token, or new worker configuration in the inspected locations.

A production rollout requires the owner-controlled connections below. Use shadow mode for acceptance and leave the provider accounts' campaigns and recipient lists untouched while verifying.

## Historical customer intelligence

Import the original exports from a private path. The database receives aggregate metrics and hashed email/phone keys to exclude historical identities from discovery. Keep the raw CSVs outside the repository and keep the SQLite file plus its WAL protected and backed up together.

```powershell
npm run sales:ops -- analyze <orders.csv> <signups.csv>
npm run sales:ops -- import-history <orders.csv> <signups.csv> <dataDir>
npm run sales:ops -- status <dataDir>
npm run sales:ops -- prospects <dataDir> 2026-11-29
npm run sales:ops -- audit <dataDir> 2026-11-29T00:00:00Z
```

Prioritize retailers and distributors whose public catalog already carries queen and king bed sheets and whose assortment can support a trial of one or two cases. Existing orders establish the product and basket profile. The independent bedding, mattress, décor, wholesale, discount, reseller, online and hospitality segments are test hypotheses because the exports lack industry codes and verified business labels. Compare conversion and contribution margin by segment before expanding spend.

Use unique fulfilled buyers to prioritize markets. Florida, Pennsylvania and Georgia had the highest buyer counts. Texas and Ohio also had eight identifiable fulfilled buyers each. Apparent state revenue can be driven by a single order.

Positive lead qualification requires a business website, evidence of human bedding products and a local address, and a first-party business phone or address. The verifier accepts explicit proof of wholesale or case sales and independently operated stores as additional evidence. A public contact counts as prospecting evidence. Marketing eligibility is determined by the separate consent system.

## Sending schedule

Customer communications run Sunday through Friday, New York time. Proactive Gmail outreach, requested quote follow-ups and Brevo campaigns use the 9 a.m. to 4 p.m. sending window. On Saturdays, discovery, consent checks, suppression, order ingestion and internal reports continue. The inbox holds customer replies until Sunday. IMPEX suspends a configured Brevo campaign that is still queued or sending when the Saturday check runs.

Brevo dispatches at most one approved draft per sending day. Use a different campaign and dedicated audience list per draft. Set a draft's optional ISO date field `sendOn` to approve a specific local day. Dated drafts take precedence over undated drafts and a missed date does not roll forward. Schedule the next set of approved drafts in advance. Sending still depends on eligible consented contacts and safe deliverability.

The production Gmail worker cools down for 48 hours after the latest bounce when the safeguard trips. Recovery rechecks each address against its business website and mail DNS, and allows up to three outreach emails per day. It stays at that level for at least seven days and five attempts. Any new bounce during recovery restarts the cooldown.

## Server setup

1. Deploy the code and create `<dataDir>/sales-operations/operations.json` with `mode` set to `shadow`. Configure the server's existing `IMPEX_PUBLIC_URL` and `IMPEX_SALES_OPERATIONS=on`. When the new switch is on, the legacy worker is skipped on that instance.
2. Supply read and write scopes only for the intended connections. Use the IMPEX encrypted vault or protected service environment variables. Use service-managed environment credentials for unattended restart when the vault requires a manual unlock. Keep credential values out of the JSON config, repository, audit logs and chat.
3. Import the history exports. If marketing is in scope, import the complete historical Brevo send audience as a private CSV with an `Email` column. The command `npm run sales:ops -- import-prior-audience <email-history.csv> <dataDir> --confirm-complete` sets the prior audience gate. Confirm completeness only against the account's campaign exports.
4. From the server secret environment, run `npm run sales:ops -- campaign <approved-id>`. It makes a read-only Brevo request and returns the campaign fingerprint. Record the approved fingerprint and dedicate a single exclusive list for it. Keep other automations and operators from changing campaign targeting, draft content or list membership during dispatch.
5. Restart in shadow mode. Check provider identity, prospect yield over several days, order and margin reconciliation, and the sales-label inbox. Review high-scoring prospects, rejected pages, missed businesses and draft decisions. Decide the acceptable daily budget, order-value limits, discount rules, minimum contribution and campaign capacity.
6. Activate only the approved lanes. `mode: active` still requires explicit `brevo.send`, `inbox.replies`, `inbox.followUps` and/or `ordering.checkout` flags. Checkout creates the approved storefront's unpaid link after an authenticated customer accepts a current quote. Payment remains in the storefront.

```json
{
  "mode": "shadow",
  "target": 300,
  "minScore": 68,
  "discovery": {
    "markets": ["Orlando, FL", "Tampa, FL", "Philadelphia, PA", "Atlanta, GA", "Houston, TX", "Columbus, OH"],
    "searchPerDay": 50,
    "searchPerMonth": 1500,
    "concurrency": 4,
    "authorizedProviderPlan": true
  },
  "inbox": {
    "address": "sales@example.com",
    "label": "Label_123",
    "startAt": "2026-11-29T14:00:00Z",
    "replies": false,
    "followUps": false,
    "replyPerDay": 25
  }
}
```

The example's dates, markets, mailbox, label and budgets are operator inputs. Include `discovery` only for an approved plan and approved use of search data. Brave results are transient. The ledger stores provenance verified independently from the business's website. The production daily target depends on search coverage, provider quota and first-party evidence. The worker records shortfalls and leaves unqualified results out.

### Credentials and provider contracts

- **Search.** `BRAVE_SEARCH_API_KEY` or vault `brave-search-api-key`. Approve the provider terms, allowed use and billing cap. Check volume across the configured markets.
- **Brevo.** Connect a restricted API key on the authenticated IMPEX `/sales` page. IMPEX checks Contacts and Email campaigns access before it saves the key. The worker also accepts `BREVO_API_KEY` or vault `sales-brevo-api-key`. Campaign sending requires explicitly approved write permissions and the activation settings below. Add `brevo.campaigns` with `{id, list, cap, fingerprint, sendOn?}`, `consentUrl`, `consentOrigin` and `recipientsPerDay`. The owner must confirm `previousCampaignAudienceComplete` and `dedicatedListsExclusive` before setting `send: true`. Account-level limits, sender verification and unsubscribe handling continue to apply.
- **Consent source.** `IMPEX_SALES_CONSENT_TOKEN` or vault `sales-consent-token`. `GET <consentUrl>/consents?cursor=...` returns `{next, caughtUp, records}` with `{email, consentId, source, verifiedAt, marketingEmail: true, doubleOptIn: true, revoked}`. Return all changes, including revocations, with an opaque durable cursor. `caughtUp` means the feed is current. Double opt-in verifies control of the address. Historical signup and order emails confer no campaign permission.
- **Gmail.** Google OAuth client and Saunders-specific `IMPEX_SALES_GMAIL_REFRESH_TOKEN` or vault `sales-gmail-refresh-token`. Reuse the verified Saunders token with secret storage. Approve the Gmail sales label ID and explicit start time. Point the approved Brevo reply-to at that mailbox and label its replies. The worker checks the authenticated mailbox and requires aligned DMARC for actions. Unsupported messages enter the escalation audit. Follow-ups require a request, an approved permission, and an unchanged thread.
- **Ordering and fulfillment.** `IMPEX_SALES_ORDERING_TOKEN` or vault `sales-ordering-token`. Supply `ordering.url`, `checkoutOrigin`, `maxCases`, `maxOrderCents`, `maxDiscountBps`, `minContributionCents`, `discountMinCases` and `factsMaxAgeMinutes`. Verify the `GET /catalog`, `POST /quote`, `POST /checkout` and `GET /outcomes?cursor=...` contract in [sales-dialog.ts](../src/business/sales-dialog.ts) and [sales-adapters.ts](../src/business/sales-adapters.ts). The live Saunders ordering backend must supply the adapter or compatible endpoints. The storefront owns availability, exact quotes, taxes, shipping, and idempotent creation of an unpaid checkout. The outcome feed owns confirmed fulfillment, net revenue, contribution and refunds. Include verified `campaignId`, `sku`, and `strategy` when attributable.

### Recovery and operation

- Every worker lane uses an expiring transactional SQLite lease. Retry delays and provider cursor checkpoints persist. The discovery worker verifies a bounded number of sites in parallel and keeps local daily and monthly search budgets.
- Mutations use a durable intent record. A provider response that proves campaign scheduling can reconcile an ambiguous send. For ambiguous Gmail replies or checkout creates, review the provider and audit before making any recovery action. The worker does not automatically replay an uncertain send.
- Use `npm run sales:ops -- pause marketing <dataDir>` or `pause inbox <dataDir>` to stop those actions. After review, `resume <lane> <dataDir> --reviewed` clears the local hold. Safety metrics can reassert a hold. The pause is observed at the next worker checkpoint.
- Use `status` for the most recent report and lane retries. `audit` identifies provider failures, screening decisions, action intents and completion, opt-outs, purchases, and report creation. The report tracks accepted discovery, daily receipts, fulfillment, contribution and escalations. Campaign performance is monitored through Brevo metrics. Segmentation and product ranking adapt when verified outcomes reach their sample thresholds.
- Restore with the matching SQLite database and WAL or a consistent database backup. Verify server data-directory access, secure secret injection, and a working outbound network after service restart.

### Verification

`npm run eval:sales` runs the seven-day simulated business loop with no provider network access. It exercises 2,100 unique fixture prospects, labeled pages, consent and prior sends, safe Brevo campaign dispatch and suspension via a REST fake, follow-up, accepted quotes and checkout, verified simulated fulfillment, margin-based learning, retries, a child-process crash, and ambiguous reply recovery.

The public website spot check tested four selected first-party sites independently of Brave. It verifies examples of product and contact evidence, rather than estimating population-wide accuracy. Production volume and conversion have not been measured.

Provider references include [Brevo consent requirements](https://help.brevo.com/hc/en-us/articles/213405965-Build-a-legitimate-contacts-database-for-optimal-deliverability-and-compliance), [Brevo immediate send](https://developers.brevo.com/reference/send-email-campaign-now), [Gmail OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), and [Brave Search limits](https://api-dashboard.search.brave.com/documentation/guides/rate-limiting).
