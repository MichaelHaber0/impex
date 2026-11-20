# IMPEX business plan (draft for Michael, 2026-11-19)

**Status (2026-11-19):** Michael picked **Option A**, with his limits:
- Stay away from Saunders' existing orders, sign-ups and leads.
- Every order goes to him.
- No Brevo campaigns.

IMPEX only finds and emails new stores, answers their questions, and hands interested ones to him. Built as ADR-0064 (`src/business/`). It runs on the server with `IMPEX_SALES=on`.

## The honest part first

- No business makes money with zero people. IMPEX can do the computer work every day:
  research, writing, emails, follow-ups, lists, reports.
- Someone still has to:
  - own the accounts and get the payouts;
  - ship physical goods;
  - decide prices.
- Nothing here is guaranteed or "passive" income. Most new online shops earn little or nothing in the first months.
- Seller and payout accounts (Gumroad, Stripe, PayPal, Etsy, Amazon Associates) require you to be 18 or older.
  If you are under 18, a parent or guardian has to own those accounts.

## What I found

You already have a real business to grow: **Saunders Wholesale** (saunderswholesale.com).
It sells wholesale bedding by the case and ships from NJ.

Your Brevo account (free plan, sender saunderswholesalesales@gmail.com) has four campaigns:

| Campaign | List | Sent | Opens | Hard bounces |
|---|---|---|---|---|
| Nov 16 "BLACK FRIDAY Wholesale Bamboo Sheets" | Orders Saunders (526) | 262 | **23%** | 3% |
| Nov 18 "Discounted Bamboo Sheets & Pillows" | 11/18/26 (236) | 236 | 5.5% | **7%** |
| Nov 19, same email | 11/19/26 (244) | 244 | 5.3% | **5%** |

- **Your customer list works:** 23% opens is healthy.
- **The new daily lists have a problem:** they bounce a lot and get few opens, which looks like cold or bought lists.
  - Brevo's rules forbid sending to contacts who never opted in.
  - Bounce rates above roughly 2% get accounts suspended.
- If those lists keep going through Brevo, you risk losing the account, and your customer list along with it.
- IMPEX will not automate that part.

## Option A: IMPEX runs sales and marketing for Saunders Wholesale (recommended)

IMPEX becomes the sales assistant for the business you already have.

1. **Find stores.** Every day IMPEX searches the web for shops that resell bedding, for example:
   - discount and dollar stores;
   - linen and furniture shops;
   - motels and Airbnb suppliers.

   It keeps a lead list with each shop's public business email.
2. **Personal intro emails from Gmail.** It sends at most 25 new emails a day.
   - Each one is written for that shop.
   - Each one has an honest subject, the business address and a one-line opt-out.
   - It sends at most one follow-up, and never emails anyone twice after they say no.
3. **Answers replies.** When a reply comes in, IMPEX answers it using only the facts on the website (case prices, what's in a case, shipping).
   - It escalates to you anything it can't answer from the website: custom prices, payment terms, complaints, orders.
   - You get a phone push for each one, with the reply already drafted.
4. **Customer campaign.** Once a week (or twice in the Black Friday season), IMPEX sends one Brevo campaign to people who already bought or asked.
   - It removes bounces and unsubscribes before each send.
5. **Weekly report** on Monday mornings, by push and Telegram:
   - emails sent;
   - replies;
   - new leads;
   - orders you tell it about, plus Brevo opens and clicks;
   - what it will change next week.
6. **Learns from the results.** It keeps the subject lines, store types and states that get replies, and drops the ones that don't.

| | |
|---|---|
| **Cost** | $0. Uses Brevo free, Gmail and the free models IMPEX already uses. |
| **Your time** | One-time setup of about 15 minutes, then about 5 minutes a day to handle the orders IMPEX passes to you. Whoever ships today keeps shipping. |
| **Realistic income** | A first case order is $66 to $200. A pallet is about $500 or more. If 1 to 3 new stores a month start ordering, that could be a few hundred to a few thousand dollars a month in extra sales, before costs. It could also be zero for the first month; B2B buyers are slow. |
| **Risks** | Cold email annoys people if done badly, which is why it is capped, personal and has an opt-out. Gmail may limit sending if people mark it as spam. IMPEX stops for the day if anything bounces or complains. |

## Option B: digital products shop (Gumroad or Payhip)

- **What IMPEX does:** writes and designs simple digital products (printable planners, checklists, small business templates as PDFs). It lists them, writes product pages, and posts pins on Pinterest within Pinterest's rules.
- **Your setup:** an account that you open (18+), with payouts going to you.
- **Cost:** $0 up front; the platform takes about 10% per sale.
- **Realistic income:** $0 to $100 a month for the first 3 months. Thousands of AI-made templates already compete, so most new shops sell very little.
- **Risks:**
  - Low quality or no sales.
  - IMPEX can't use paid image models (no credits), so the designs will be plain.

## Option C: niche review site with affiliate links

- **What IMPEX does:** builds and hosts a site on the Oracle server (for example, a bedding buying guide), writes real, useful articles, and adds affiliate links.
- **Your setup:** Amazon Associates or similar (18+). Amazon closes the account if there are no 3 sales in the first 180 days.
- **Cost:** $0 to $12 a year for a domain. That would need your OK.
- **Realistic income:** $0 to $50 a month for the first 6 months. Search traffic takes months, and Google demotes mass-produced AI content.
- **Risks:** slow, and the result is uncertain.

## Recommendation

**Option A.** It already has:
- products people buy;
- a customer list that opens your emails;
- a website.

The money goes to a business that exists today, instead of starting from zero. B can be added later if you want something that is only yours.

## What only you can do (once)

For **Option A**:
1. **Check with whoever owns Saunders** (family?) that IMPEX may email stores in the business's name. Agree on who handles the orders it finds.
2. **Connect the Saunders Gmail to IMPEX.** Sign in to saunderswholesalesales@gmail.com and click Allow on Google's screen. IMPEX opens the page; you click.
3. Tell IMPEX the business's mailing address for the email footer, which the US CAN-SPAM law requires.
4. Stop sending the bought or cold daily lists through Brevo, or tell me where they come from.

For **Option B or C**, also:
- open the Gumroad, Payhip or Amazon Associates account yourself;
- accept their terms;
- add your tax info (W-9) and bank payout.

IMPEX never does these steps.

## What IMPEX will never do

- create accounts in your name;
- enter passwords, bank, card or ID numbers;
- accept terms;
- spend money or move money;
- send spam, fake reviews or misleading claims.

It also caps daily sends and stops on bounces or complaints.

## Your pick

Reply **A**, **B**, **C**, or **A then B**, and confirm the one-time steps above. IMPEX starts building as soon as you answer.
