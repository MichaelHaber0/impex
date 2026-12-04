# ADR-0064: Saunders Wholesale outreach, run by IMPEX on the server

Date: 2026-11-19. Status: superseded by ADR-0108 (2026-12-04): the engine is retired and its code removed. Was accepted (Michael picked Option A of `docs/business-plan.md`).

## Decision
IMPEX grows Saunders Wholesale (saunderswholesale.com) by finding new independent stores and emailing them, by itself, on the server (`IMPEX_SALES=on`).

Michael's limits:
- New stores only.
- Stay away from the business's existing orders, sign-ups and leads.
- Every order and every interested store goes to him.

Code:
- `src/business/sales.ts`: pure rules.
- `src/business/engine.ts`: timers and I/O.
- `src/business/tools.ts`: the `sales` group with `sales_status` and `sales_pause`.

The steps run one at a time on timers:
- **Find (every 90 min):**
  1. The next US city's independent home-goods stores from OpenStreetMap's Overpass API (free, keyless, made for programs; unbranded shops only), or one Brave Search API query when `BRAVE_SEARCH_API_KEY` is set. DuckDuckGo was dropped: it challenged the server.
     IMPEX identifies itself in the user agent. A 202 rate limit or challenge counts as a failed step, retried 90 minutes later; it is never worked around.
  2. Up to 6 new sites. Directories, chains and social sites are skipped.
  3. Emails are read from each site's home or contact page.
  4. One model call keeps only independent US stores and notes one true detail from the site.
  5. The search stops while 40 leads are waiting.
- **Send (every 12 min):**
  - At most one email per run, Mon–Fri 9:00–16:00 New York time.
  - Daily cap: 10 in week 1, then 5 more each week, up to `IMPEX_SALES_DAILY_CAP` (default 25, max 50).
  - Before a first email, the address and its company domain are searched in the Saunders mailbox. A hit means an existing contact, which is skipped for good. If `BREVO_API_KEY` is set, Brevo's contacts are checked too.
  - The model writes the body from a fixed fact sheet taken from the website. `checkBody` rejects invented numbers, other links, hype, health claims and placeholders, and then a fixed, true template goes out instead.
  - Code adds the footer: sender, site, phone, postal address (CAN-SPAM) and a "no thanks" opt-out.
  - Each store gets one follow-up after 5 days, in the same thread, and is never emailed after that.
- **Answers (every 15 min):**
  - Messages in the threads IMPEX started, plus bounce notices.
  - A bounce or "no thanks" suppresses the address. Company domains are suppressed as a whole, and suppression is stored as sha256.
  - Questions the facts answer get a checked reply, at most 2 per store.
  - Orders, quotes, terms, calls and anything unclear are handed to Michael with a push notification. IMPEX does not write to that store again.
- **Safety:** 3 bounces in a day, or 5 of the last 50, pause sending for 2 days and tell Michael.
- **Learning:** the subject line and the kind of store with the best answer rate, scored as (good+1)/(sent+2), are used most. Others are still tried 25% (subject) or 50% (store kind) of the time.
- **Report:** Monday from 8:00 New York time: sent, answered, handed off, opt-outs, bounces, best subject and store kind, and anything still missing.

The Saunders mailbox signs in with `npm run gmail:auth -- --sales`. This asks for the Gmail scope only and saves `IMPEX_SALES_GMAIL_REFRESH_TOKEN`. When `IMPEX_SYNC_HOST` is set, it also copies the token to the server's `.env` and restarts IMPEX there.

Setup needs no PC: Michael uses the server's `/sales` page, behind the IMPEX sign-in, from his phone.
- **Saunders Gmail:** he taps Connect and signs in to Google himself, so IMPEX never sees a password. The sign-in returns to http://127.0.0.1:53682, which a phone cannot open, so he pastes that address back into the page. The server then finishes the sign-in (PKCE, Gmail scope only).
- **Footer address and optional keys:** he types the postal address and, if he wants, a Brevo or Brave Search key.
- **Storage:** everything is kept in `data/business/settings.json` (mode 600), which takes precedence over `.env`. The running outreach picks changes up at once (`refreshSales`).

Sending waits until the Gmail sign-in and the postal address are set. Finding stores and the report run without them.

## Why
The business already sells, and its site takes orders. New stores are the growth Michael can't spend time on.

The safeguards keep it on the right side of CAN-SPAM, Gmail's sender rules and Michael's limits: business hours, warm-up, one follow-up, opt-out, bounce stop, existing contacts skipped, and no Brevo for cold mail.

## Not done
- No Brevo campaigns and no work on existing lists or orders (Michael's limit).
- No paid data sources.
- Orders are only handed off.
