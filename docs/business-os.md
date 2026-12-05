# Business OS: running a business with IMPEX (ADR-0091)

Nothing here runs until you switch it on. Tested on mocks only: do the first live day with a small limit and watch it.

## Start
```
npm run business -- saunders                      # creates the profile: off, advisory, dry run, $0
npm run business -- import saunders orders.csv signups.csv
npm run business -- status saunders
```
Then open **Businesses** in the IMPEX sidebar (`/business`).

## Activate Saunders, in this order
1. Add the facts customers may be told, one per line: prices, minimum order, shipping time, returns. Without them every
   customer question comes to you.
2. Unlock the vault. Save the Saunders Brevo API key on the Business page.
3. Connect the Saunders Gmail as an extra account labelled `saunders` (ADR-0085), for replies.
4. Look at the Brevo template campaign (the id defaults to 4, unconfirmed) and approve exactly what you see.
5. Tick the confirmation that past customers and signups may receive Saunders marketing, only if that is true.
6. The older Saunders engines are retired (ADR-0108): delete any `IMPEX_SALES*` lines from `.env` (IMPEX names them in a
   note at start). Before the first live send, carry their opt-outs and bounces over to Saunders (`ISSUES.md` E-79).
7. Set `IMPEX_BUSINESS_OS=on` on **one** computer (the server) and restart it. On the server, computer control may
   stay on at `auto` or `full`: commands run inside a kernel fence that keeps them from IMPEX's rules, keys and state
   (so `server_shell` no longer reads `data/`, except logs). On a computer that cannot be fenced (the Windows PC),
   autonomy must be **ask**, or the Business OS refuses and says so. Live campaigns also need `api.brevo.com` in the
   server's egress allowlist.
8. Switch the business on. Start in **approval** mode: each send waits for your yes.
9. Turn dry run off. When you trust it, change to **autonomous** and tick the standing permissions you grant.

For the first days set "Campaign emails per day" low (it includes 20 kept for replies, so 40 means at most 20
campaign emails) and read the report.

## Controls
| You want | Do this |
|---|---|
| Stop everything now | "Stop everything" on the page, `npm run business -- stop`, or ask IMPEX |
| A permanent rule | Text IMPEX: "Never offer discounts above 10%", or add it on the page |
| End a rule | "lift rule B1", or Lift on the page |
| Allow spending | Set a monthly budget and categories, and the spend permission. Default is $0 |
| Never email an address again | "Never email an address again" on the page. It cannot be undone there |
| Give it orders | Upload the CSV on the page, or drop files in `data/businesses/<id>/import/` |

## What it does each day
Syncs dropped files, reads the support mailbox, alternates a prospect day (research leads, write to signups who have
not bought) and a customer day (reorders, unpaid orders, best customers), looks for opportunities, and sends you a
report. At most 300 campaign emails a day, less a reserve for replies, and never more than Brevo has left.

A reply is sent only if every number, term and promised action in it is in your facts; otherwise it comes to you. A
message that may be asking to be left alone stops marketing to that address and is shown to you.

## Another business
Create it (`business_setup` from chat), then give it its own facts, segments, markets, credentials
(`biz.<id>.*`) and permissions. Nothing is shared between businesses. Facts and permissions are on the page; its
segments and markets are set through `POST /v1/business/<id>/settings` (`leads`) or in its `profile.json`, which the
page does not edit yet.

## Customer data
It lives in `data/businesses/<id>/business.db`, ignored by git. Never commit exports.
