# Native IMPEX email (ADR-0171, Photon Beta transport ADR-0178)

Every public account gets a permanent private address `name@impex.dpdns.org`, a mailbox, and mail tools in the assistant
(web, iMessage). Two transports exist side by side, both **off by default**, both $0 until the owner switches them on:

| Transport | In | Out | State |
|-|-|-|-|
| Cloudflare (ADR-0171, merged) | Cloudflare Email Routing + Worker `impex-email` posts to `/api/email/inbound` | Resend through the broker (never set up) | live inbound; stays as the **rollback** |
| Photon Beta (ADR-0178, this change) | Photon webhook `POST /api/email/photon` | Photon through the billing broker | mocked only, nothing live |

Brevo is **not** used for user mail any more (ADR-0177's public sending stays disabled); Brevo sign-up codes are untouched.
Nothing here is live-verified until the owner's first real message in each direction (see "Verified / not verified").

## What is where

| Piece | File |
|-|-|
| Addresses, MIME parser, sanitizer, quarantine, sealed mailbox, quotas | `src/public/mail/address.ts`, `mime.ts`, `sanitize.ts`, `attach.ts`, `store.ts` |
| Cloudflare inbound route | `src/public/mail/inbound.ts` |
| Photon webhook (events, dedupe, billing count, spam, threading, delivery) and broker client | `src/public/mail/photon.ts`, route in `src/public/server.ts` |
| Send guard, draft/approve/send, notifications, delivery follow-up | `src/public/mail/service.ts`, `outbound.ts`, `tools.ts` |
| Photon broker routes (the only code that holds the key or reaches Photon) | `src/billing/photon-mail.ts`, `photon-mail-api.ts`, routes in `broker.ts` |
| Credit hard stop (money gate) | `src/billing/photon-credit.ts` |
| Old Resend route (used only when no Photon key is configured) | `src/billing/mail-broker.ts` |
| Reference Cloudflare Worker (rollback) | `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy` |

The public service has no network and no keys (ADR-0100): it receives Photon's signed webhooks and asks the **broker**
(loopback 7711) for everything else. The webhook URL is `https://public.theimpex.duckdns.org/api/email/photon`.

## What the Photon transport does

- **Inbound:** a signed `message.received` event (Standard Webhooks, secret from the destination, two secrets accepted during
  rotation). The event id is claimed in the database first, so Photon's retries are no-ops. The account comes only from the
  address the mail was sent **to** (our address table). Attachments are fetched through the broker (each ≤ 5 MiB, 10 a mail)
  and go through the same sniffing and quarantine as before. Other platforms' events in the same project (iMessage) are ignored.
- **Spam and impersonation:** Photon gives no SPF/DKIM result, so a From address on our own domain is never trusted (spam
  folder, flagged), Photon's own spam verdict is honoured, and floods are dropped with 200 (never 429, which would hold up
  everyone's mail because Photon delivers in order). Text is untrusted data exactly as in ADR-0171 (`<mail-data>`, taint).
- **Outbound:** From is only the account's own address (the broker rejects any other). Replies go into the same Photon
  conversation, found in **our** database from the draft's `In-Reply-To`, never from message content. Forwarding is
  `email_compose` with `forward_id` (draft only; sending still needs the user's plain "send"). Attachments up to 3 × 5 MiB.
- **Delivery truth:** "sent" only when Photon accepted with an id. A timeout is "unknown" and is never retried by IMPEX
  (only one same-key retry inside the request). Events `message.accepted`, `delivered`, `failed` update a per-message result; a
  lost event is found by asking Photon after 2 minutes. A failure is told once in the user's own chat; `email_status` shows it.
- **Identities:** every account already has an address from sign-up; Photon creates the receiving User when mail first
  arrives and the broker creates the sending User the first time an account sends. Nothing is provisioned per user in advance.
- **Preserved:** no table was changed or dropped; four tables and two columns were added. Existing addresses, messages and
  the Cloudflare route work unchanged (tested: `test/unit/mail-photon-inbound.test.ts`, "migration").

## Billing: what is verified and what is not (read 2026-12-10)

From Photon's pricing and email docs: the **Free plan bills $0.001 per email, incoming and outgoing**, with no emails
included; a **$100 welcome credit** is consumed before the card; a **card is required to connect an email domain**; no spend
cap, no prepaid-only mode and no "stop at $X" setting is documented; unpaid invoices lead to suspension after 14 days; a new
Organization may send 50 recipients a minute and 500 a day. The $100 is the owner's report: the real balance can be read
only with an organization-level token (`GET /v1/organizations/{id}/billing/credit`), which the broker tries when
`IMPEX_BROKER_PHOTON_ORG_ID` is set and otherwise cannot see.

What IMPEX does about it:

| Control | Where | Effect |
|-|-|-|
| Sending is **off** by default | `IMPEX_BROKER_PHOTON_MAIL_SEND` | nothing leaves until the owner sets `on` **and** a budget |
| Lifetime budget in cents, default **0** | `IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS` | 0 = nothing is ever sent; the count never resets |
| Reserve kept untouched, default 1,500 cents | `…_RESERVE_CENTS` | inbound mail cannot be refused, so the reserve pays for it |
| Counts in **and** out at $0.001, persistent | `photon-credit.ts` | spend = the larger of our count and Photon's own usage figure |
| Photon's reported credit | broker refresh each minute | sending stops if the credit falls below the reserve |
| Per-day and per-account limits **in the broker** | `…_DAY_UNITS` (300), `…_USER_DAY_UNITS` (10) | the public service cannot raise them |
| Optional kill switch | `IMPEX_BROKER_PHOTON_MAIL_KILL=release-domain` | at the hard stop the broker disconnects the Photon domain so inbound stops being billed |
| Route allow-list | `photonMailRequestAllowed` | the broker can reach only the mail routes of `api.photon.codes`, no redirects, never iMessage lines or voice |

**What cannot be guaranteed, plainly:**

1. **Unsolicited inbound is billed by Photon on arrival**, before IMPEX sees it. IMPEX can drop it after the fact and
   count it, but not refuse the charge. Anyone who knows an address can spend credit at $0.001 a message. 1,000 junk
   messages cost $1; the reserve and the optional kill switch limit the damage, they do not remove it.
2. **A card is on file** because Photon requires one to connect a domain, and Photon has no documented spend cap. If the
   credit runs out and the domain stays connected, inbound mail is billed to the card. Only the kill switch (or the owner
   disconnecting the domain in the dashboard) stops that, and the switch needs the key to be allowed to release the domain
   (**unverified**: the scope of the key was not testable without the account).
3. IMPEX's own count can lag Photon's by the length of one refresh; the reserve covers that.
4. Whether the promotional credit really is $100, and whether it expires, is unverified until someone reads the dashboard.

**Front door options** (the owner asked for a recommendation):

| | A. Photon MX at the apex (full migration) | B. Cloudflare keeps the apex; Photon only sends (+ subdomain inbound) | C. Cloudflare front door forwarding **registered** addresses only to Photon |
|-|-|-|-|
| Junk billed by Photon | **all** of it | none inbound | only mail for registered users |
| Needs the Cloudflare MX removed | yes (single-MX rule) | no | no |
| Replies by email thread correctly | yes | partly (Reply-To) | yes, if the forward keeps the address |
| Rollback | re-add 3 MX + SPF | none needed | none needed |
| Extra code | none | none | a Worker rule per user (Cloudflare rules do not scale; a Worker can check our `/api/email/known` list: not built) |

**Recommendation: B (hybrid) first.** Keep Cloudflare Email Routing and the Worker as the apex front door (free, already
works, junk costs nothing). Connect Photon on a **subdomain** `mail.impex.dpdns.org` (Photon requires an unused subdomain
anyway when other MX records exist). Outgoing mail is sent as `name@mail.impex.dpdns.org` with `Reply-To: name@impex.dpdns.org`,
so replies come back through Cloudflare. Inbound-by-Photon then exists only for the subdomain, which nobody knows. Move to
A only if the owner accepts point 1 above. The code supports both with `IMPEX_MAIL_PHOTON_DOMAIN` / `IMPEX_BROKER_PHOTON_DOMAIN`.
Option C is the only way to get Photon inbound without junk billing, and it is not built.

## DNS migration and rollback (owner does this in Cloudflare; IMPEX does not touch DNS)

Before anything: in Cloudflare DNS, export the zone (Advanced → Export) and keep the file. Cloudflare Email Routing normally
adds, at the apex `impex.dpdns.org`: three MX records (`route1/2/3.mx.cloudflare.net`, priorities 71 / 21 / 5 or similar), one SPF
TXT (`v=spf1 include:_spf.mx.cloudflare.net ~all`) and `cf2024-1._domainkey` TXT. **Confirm against the export; do not
trust this list.** Already added by the owner: 3 DKIM CNAMEs, `bounce` MX and `bounce` SPF TXT (they do not clash with
Cloudflare's records).

**Path B (recommended), subdomain `mail.impex.dpdns.org`:**

1. Dashboard: connect the domain `mail.impex.dpdns.org` in the project "IMPEX Public Pilot" (this starts Photon's provisioning
   and shows its **own** six records for that domain; the five already added belong to the apex and are not reused).
2. Add the six records exactly as the dashboard shows, **DNS only (grey cloud)**, TTL **Auto** (300 s while testing).
3. Wait until the domain shows READY / healthy. Nothing changes for the apex: Cloudflare keeps all apex records.
4. Add the webhook destination and credentials below, set the settings, deploy (deploy thread), send the verification mails.
5. Roll back: delete the six subdomain records and disconnect the domain in the dashboard. Nothing else was touched.

**Path A (apex), only on the owner's explicit word:**

1. Dashboard: connect `impex.dpdns.org` (the five existing records match it). Do **not** add the receiving MX yet.
2. Ship and test everything with the webhook first (below) so the first real message has somewhere to go.
3. In one sitting, in Cloudflare DNS: delete the three Cloudflare MX records at the apex, the Cloudflare SPF TXT is left alone only
   if Photon's check passes (Photon's SPF is on `bounce.`, so the apex SPF may stay), then add MX priority **10**
   `inbound-smtp.us-west-2.amazonaws.com` at `impex.dpdns.org`, TTL 300 s. Photon requires that to be the **only** MX at the host.
4. Mail between the delete and Photon's check passing is lost or bounced: do it when nobody expects mail. Email Routing's own rules
   and the Worker stay configured (disabled records, not deleted rules) so they can be restored.
5. **Rollback:** delete the Photon MX, re-add the three Cloudflare MX records from the exported zone with their original
   priorities, or press "Enable Email Routing" in Cloudflare (it recreates them). TTL 300 s makes caches expire in minutes. Messages in
   flight are retried by senders for days; the Worker route is unchanged, so inbound works again as before.

## Dashboard steps and credentials (owner)

1. Photon dashboard → project **IMPEX Public Pilot** → Email → connect the domain (card is required here; see billing).
2. Webhooks → add a destination `https://public.theimpex.duckdns.org/api/email/photon` with the events `message.received`,
   `message.accepted`, `message.delivered`, `message.failed`, `platform.sending.paused`, `platform.sending.resumed`. Copy the
   signing secret (`whsec_…`).
3. Create an API key for the broker with the **minimum** permissions: platforms read/write for email (domain, policy),
   users and spaces write, messages write/read, attachments read/write, billing read. Add organization billing read only if
   you want the broker to read the credit.
4. Put the values in a file **outside OneDrive** with owner-only permissions (0600), e.g. `~/impex-secrets/photon-mail.env`, and tell
   the deploy thread the **path**. Never paste a key or secret into chat. Names: public side `IMPEX_MAIL_PHOTON_PROJECT_ID`,
   `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET`; broker `IMPEX_BROKER_PHOTON_MAIL_KEY`, `IMPEX_BROKER_PHOTON_PROJECT_ID`,
   `IMPEX_BROKER_PHOTON_MAIL_DOMAIN`, optional `IMPEX_BROKER_PHOTON_DOMAIN` (subdomain), `IMPEX_BROKER_PHOTON_ORG_ID`.
5. **Sending stays off** until the owner sets `IMPEX_BROKER_PHOTON_MAIL_SEND=on` and a budget, for example
   `IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS=8000` ($80 of the $100, leaving $20 for unsolicited inbound).
6. Brevo is unchanged: its key and sender settings keep sign-up codes working; no Brevo mail setting is needed here.

## Verification checklist (nothing below has been done)

1. Webhook health: send a test event from the dashboard; expect `200` and `x-impex-result: ignored` or `stored`.
2. Inbound: a real mail from outside to the owner's own address arrives in the inbox once (not twice), on the web and as an iMessage notice.
3. Unknown address: mail to a name that does not exist is not stored and shows in the broker status as counted.
4. Outbound: `email_status` says sending is available; the owner asks for a draft to a personal address, answers "send";
   the mail arrives with the account address as From; `email_status` later says delivered.
5. Reply: answer that mail from the outside; it arrives in the same thread.
6. Failure: send to a bad address; the owner is told once that it could not be delivered.
7. Credit: the broker status (`GET /v1/mail/photon/status` on loopback, counts and cents only) matches the Photon dashboard to within the refresh.
8. Hard stop: set the budget to the current spend; the next send is refused with nothing sent.

## Limits

Inbound: 15 MiB a message, 200 a mailbox an hour, 40 per sender per 10 minutes, 2,000 an hour in total. Mailbox: 50 MB,
4 GB overall, 20,000 messages. Outgoing: 5 recipients, 3 files, 5 MB; per account and per day set in the broker (10 and 300 by default).
Photon's own: 50 recipients a minute and 500 a day for a new organization.

## Not supported, said plainly

- Attachment text extraction from PDF and Office files; rich HTML (the web shows sanitized text, images are never loaded).
- Custom display names or headers (Photon's send request has none), sending as another domain.
- A third-party spam score beyond Photon's own verdict; no SPF/DKIM results exist to show.
- Guaranteed inbound during a long outage of IMPEX (Photon retries up to 4 days and 20 attempts, then drops it).
- Automatic switching between Cloudflare and Photon: it is a DNS change by the owner.

## Verified / not verified

Verified (mocked: in-memory SQLite, scripted Photon API, real Standard Webhooks signatures): `test/unit/photon-mail-broker.test.ts`
(ledger, send flow, error classes, same-key retry, kill switch, route allow-list, SDK adapter, HTTP routes),
`test/unit/mail-photon-inbound.test.ts` (signature, dedupe, isolation, spam, floods, attachments, delivery, migration),
`test/unit/mail-photon-service.test.ts` (threaded replies, forwarding, status tool, delivery follow-up). **Not verified:** any real
Photon call, the real credit balance, the key's permissions, webhook delivery from Photon, the receiving MX, real inbound or
outbound mail, the kill switch against the real API. Do not report production success before checklist items 1 to 6 pass.
