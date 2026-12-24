# Native IMPEX email (ADR-0171, Photon Beta transport ADR-0178)

Every public account gets a permanent private address `name@impex.dpdns.org`, a mailbox, and mail tools in the assistant
(web, iMessage). Two transports exist side by side, both **off by default**, both $0 until the owner switches them on:

| Transport | In | Out | State |
|-|-|-|-|
| Cloudflare (ADR-0171, merged) | Cloudflare Email Routing + Worker `impex-email` posts to `/api/email/inbound` | Brevo through the broker (ADR-0177; never set up, gated off) | live inbound; stays as the **rollback** |
| Photon Beta (ADR-0178) on the subdomain `mail.impex.dpdns.org` | Photon webhook `POST /api/email/photon` (bounces, delivery results, mail to the subdomain) | Photon through the billing broker, Reply-To is the root address | mocked only, nothing live, sending off and budget 0 |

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
| Brevo route (ADR-0177; used only when no Photon key is configured, and only with Brevo's terms confirmation) | `src/billing/mail-broker.ts`, `mail-store.ts`, `src/public/mail/send-limits.ts` |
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

**Front door: decided by the owner on 2026-12-10, the subdomain layout.** Cloudflare Email Routing and the Worker stay in front of
`impex.dpdns.org` exactly as today (free, junk costs nothing). Photon is connected only for the unused subdomain
`mail.impex.dpdns.org`. Outgoing mail is sent as `name@mail.impex.dpdns.org` with `Reply-To: name@impex.dpdns.org`, so a person's
answer goes to the real address and arrives through Cloudflare. Nobody is told the subdomain address, so Photon-billed inbound
mail is limited to bounces, delivery notices and whatever scanners guess. Moving the root domain to Photon, or forwarding
registered addresses from a Cloudflare Worker (E-344), were considered and are **not** part of this change: the first bills all
junk and needs Cloudflare's MX records removed, the second is not built.

Consequences of this layout to know about:

- Photon's inbound path is almost unused, so most of the billing risk above (point 1) shrinks to the subdomain only.
- An answer to a sent mail arrives through Cloudflare carrying Photon's own Message-ID, which IMPEX does not know, so it may show
  as a **new conversation** in the mailbox instead of joining the sent one (E-346). Nothing is lost.
- The recipient sees `name@mail.impex.dpdns.org` as the sender; mail clients answer to the Reply-To.
- The five Photon records already added at the root domain (`impex.dpdns.org`, `bounce.impex.dpdns.org`) belong to a connection
  that will not be made. They are harmless; delete them after the subdomain is healthy if you want a clean zone.

## Subdomain setup and rollback (owner does this in Cloudflare and Photon; IMPEX does not touch DNS)

Settings for this layout (names only): public `IMPEX_MAIL_DOMAIN=impex.dpdns.org`, `IMPEX_MAIL_PHOTON_DOMAIN=mail.impex.dpdns.org`;
broker `IMPEX_BROKER_PHOTON_MAIL_DOMAIN=impex.dpdns.org`, `IMPEX_BROKER_PHOTON_DOMAIN=mail.impex.dpdns.org`.

**DNS: only these, only for the subdomain.** Nothing at `impex.dpdns.org` changes: its Cloudflare MX, SPF and DKIM records stay.
Photon shows six records for `mail.impex.dpdns.org` after you connect it. Their shape (copy the exact DKIM names and targets from
the dashboard, never from here):

| Record | Host | Value |
|-|-|-|
| CNAME x 3 (DKIM) | `<token>._domainkey.mail.impex.dpdns.org` | the host Photon shows for each token |
| MX, priority 10 (bounces) | `bounce.mail.impex.dpdns.org` | `feedback-smtp.us-west-2.amazonses.com` |
| TXT (SPF for bounces) | `bounce.mail.impex.dpdns.org` | `v=spf1 include:amazonses.com ~all` |
| MX, priority 10 (receiving) | `mail.impex.dpdns.org` | `inbound-smtp.us-west-2.amazonaws.com` |

In Cloudflare, add each as **DNS only** (grey cloud). TTL: Auto, or 300 s while testing. Photon needs each MX to be the only MX at its
host: `mail.impex.dpdns.org` and `bounce.mail.impex.dpdns.org` have none today, so there is no conflict. Do **not** touch the
apex MX records.

**Rollback:** delete the six subdomain records (and disconnect the domain in the Photon dashboard). Nothing else was changed, so
Cloudflare inbound is unaffected at every step. To stop sending without touching DNS: set `IMPEX_BROKER_PHOTON_MAIL_SEND=off`.

## Dashboard steps and credentials (owner)

1. Photon dashboard, project **IMPEX Public Pilot**, Email: connect the domain `mail.impex.dpdns.org` (Photon asks for a card here).
2. Add the six records it shows to Cloudflare DNS (above). Wait until the domain shows healthy (minutes, up to an hour).
3. Webhooks: add a destination `https://public.theimpex.duckdns.org/api/email/photon` with the events `message.received`,
   `message.accepted`, `message.delivered`, `message.failed`, `platform.sending.paused`, `platform.sending.resumed`. Copy its signing
   secret (`whsec_...`).
4. API key: create one for the broker with the minimum permissions: email platform read/write (domain, sending policy), users and
   spaces write, messages read/write, attachments read/write, billing read. Add organization billing read only if you want the
   broker to see the real credit; note the organization id (`pho_org_...`) if so.
5. Look at the real credit balance and whether it expires (billing page) and write it down for the budget.
6. Credentials go in a file on the PC **outside OneDrive** that only your Windows user can read, for example
   `C:\Users\<you>\impex-secrets\photon-mail.env` (right-click, Properties, Security: remove everyone else). Lines are
   `NAME=value` using the names below. Tell the deploy thread **only the path**; never paste a key or secret into chat or a message.
   Public side: `IMPEX_MAIL_PHOTON_PROJECT_ID`, `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET`. Broker: `IMPEX_BROKER_PHOTON_MAIL_KEY`,
   `IMPEX_BROKER_PHOTON_PROJECT_ID`, optional `IMPEX_BROKER_PHOTON_ORG_ID`.
7. Sending stays **off, budget 0** until you decide: later set `IMPEX_BROKER_PHOTON_MAIL_SEND=on` and
   `IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS` (for example 8000 of the $100, keeping $20 for unsolicited inbound).
8. Brevo is unchanged: its sign-up settings keep working; no Brevo mail setting is needed.

## Webhook signing secret: how the owner hands it over

The secret (`whsec_...`) is shown by Photon for the email webhook destination. It must never go into chat, a message, a ticket or git.

1. On the PC, create the folder `C:\Users\Mikej\impex-secrets` (not inside OneDrive) and keep only your own Windows user on it:
   `icacls "C:\Users\Mikej\impex-secrets" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`.
2. In it create `photon-mail-webhook.txt` with exactly one line: `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET=whsec_...` (paste the secret from the
   Photon dashboard into Notepad, not into chat).
3. Tell the deploy thread only the path. It copies the line into the public service's environment without printing it, then you may
   delete the file. If the secret is ever shown anywhere else, rotate it in the dashboard: the code accepts a second secret
   (`IMPEX_MAIL_PHOTON_WEBHOOK_SECRET_NEXT`) so there is no gap.

## Deploy thread handoff (existing Photon key, sending off)

The email integration **reuses the existing public-line Photon key and project** (project `pho_prj_01m990kxnbe028jmk2k6qn3adh`, "IMPEX
Public Pilot"). Do not create, rotate or replace a key, and do not touch the `IMPEX_PUBLIC_PHOTON_*` settings or the iMessage route.
The broker's route allow-list means the key, inside the broker, can only reach the email routes; the iMessage code keeps its own use.

1. **Before deploying (read-only, prints no secret):** after PR 123 is on main, from the checked-out release run
   `node scripts/photon-mail-preflight.ts --env <the file that holds the public-line key> --key-name <that key's variable name> --project-name <its project variable name> --project pho_prj_01m990kxnbe028jmk2k6qn3adh --domain mail.impex.dpdns.org`.
   Expected: `PASS` for the policy read, the healthy domain and the usage read (the credit read is optional and needs `--org`).
   Any `FAIL` (403 or 404 means the key is not for this project or lacks the read permission; "not healthy" means DNS is not done) means
   **stop and report to the owner**; never make a new key. Never `cat` or echo an environment file. The write permissions (users,
   spaces, messages, attachments) are not tried: the iMessage line already uses them with this key.
2. **Release:** new release folder plus drop-in switch with rollback, exactly as the previous Photon releases (`docs/engineering/HANDOFF.md`);
   back up the environment files first. Check no `IMPEX_SALES*` is on.
3. **Broker settings** (`impex-free-broker`): `IMPEX_BROKER_PHOTON_MAIL_KEY` copied by a script from the existing key's file to the broker's
   file (read one, write one, print nothing), `IMPEX_BROKER_PHOTON_PROJECT_ID=pho_prj_01m990kxnbe028jmk2k6qn3adh`,
   `IMPEX_BROKER_PHOTON_MAIL_DOMAIN=impex.dpdns.org`, `IMPEX_BROKER_PHOTON_DOMAIN=mail.impex.dpdns.org`,
   `IMPEX_BROKER_PHOTON_MAIL_SEND=off`, `IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS=0`. Leave the Brevo settings alone.
4. **Public service settings:** `IMPEX_MAIL=on`, `IMPEX_MAIL_DOMAIN=impex.dpdns.org`, `IMPEX_MAIL_PHOTON_PROJECT_ID`,
   `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET` (from the owner's file), `IMPEX_MAIL_PHOTON_DOMAIN=mail.impex.dpdns.org`. Leave `IMPEX_MAIL_SEND` unset
   (read and draft only). Sending stays off and the budget 0 until the owner decides after the safeguards are verified.
5. **Restart** the broker first, then the public service. Do not restart or reconfigure the iMessage pilot. Afterwards confirm an iMessage
   still gets an answer and `/photon/public-webhook` is unchanged.
6. **Check:** broker status shows `sendEnabled` false and `budgetCents` 0; an unsigned POST to `/api/email/photon` gets 401; the dashboard's test
   event gets 200; one outside mail to `name@mail.impex.dpdns.org` arrives once; mail to `name@impex.dpdns.org` still arrives through
   Cloudflare. Report names and numbers only.
7. **Rollback:** switch the drop-in back and restore the environment backups. Removing the broker key and the public Photon settings
   returns to Cloudflare-only mail; no DNS change is needed in either direction.

## Verification checklist (nothing below has been done)

Done by the deploy thread and the owner after deployment, in this order; stop at the first failure.

1. Broker status (loopback `GET /v1/mail/photon/status`, counts and cents only): `domain` is `mail.impex.dpdns.org`, `sendEnabled` false,
   `budgetCents` 0, `reason` says sending is off. Photon domain healthy.
2. Webhook: use the dashboard's test event; the public service answers 200 and `x-impex-result` is `ignored` or `stored`; a wrong secret gets 401.
3. Inbound on the subdomain (the only Photon inbound path): from an outside address send one mail to `name@mail.impex.dpdns.org` for
   the owner's account; it appears once in the inbox. A name that does not exist is not stored and `inUnits` in the status rises by one.
4. Cloudflare still works: mail to `name@impex.dpdns.org` arrives as before.
5. Turn sending on with a small budget (for example 200 cents). Ask IMPEX for a draft to a personal address and answer "send";
   `email_status` says accepted, the mail arrives From `name@mail.impex.dpdns.org`, and Reply-To is the root address.
6. Reply from the outside: the answer arrives through Cloudflare in the same mailbox (it may be a new conversation, E-346).
7. Delivery: `email_status` later says delivered; a send to an invalid address makes IMPEX tell the owner once that it failed.
8. Credit: the status `localCents` matches Photon's usage within the refresh; set the budget to the current spend and check the
   next send is refused with nothing sent; set it back.

## Limits

Inbound: 15 MiB a message, 200 a mailbox an hour, 40 per sender per 10 minutes, 2,000 an hour in total. Mailbox: 50 MB,
4 GB overall, 20,000 messages. Outgoing: 5 recipients, 3 files, 5 MB; per account and per day set in the broker (10 and 300 by default).
Photon's own: 50 recipients a minute and 500 a day for a new organization.

## Not supported, said plainly

- Attachment text from scans (a PDF without a text layer), pictures, archives and the old .doc, .xls and .ppt; rich HTML (the web shows sanitized text, images are never loaded).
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

## Brevo outbound (ADR-0177): kept, off

Replaces the never-deployed Resend route. Off unless the broker has `IMPEX_BROKER_BREVO_MAIL=on` **and** `IMPEX_BROKER_BREVO_TERMS_REF` (a ticket id
of Brevo's written confirmation that this public multi-user use is allowed: its terms, section 5.1 "non-sublicensable" and 5.4 "strictly personal ...
not ... distributed ... to any third party", do not say so, E-335) **and** no Photon key. It reuses the sign-up Brevo key, account id and pin
(`IMPEX_BROKER_BREVO_KEY`, `_ACCOUNT_ID`, `_KEY_SHA256`) unless `IMPEX_BROKER_BREVO_MAIL_KEY` and `_MAIL_KEY_SHA256` are given; also
`IMPEX_BROKER_BREVO_MAIL_DOMAIN` and `IMPEX_BROKER_BREVO_MAIL_HEADROOM` (default 100). Evidence: `brevo/send-email` and `brevo/verify-email` in
ONE pool (allowance 300, safety buffer 20, same `perUserLimit`), so 280 a day cover sign-up codes and user mail; the broker refuses otherwise. Before
a send it asks Brevo: free plan, this account, daily credits above the buffer, domain authenticated. A key is given as a file path on the PC outside
OneDrive that the deploy thread reads; never in chat. Sign-up codes through Brevo are not touched. Open: E-335..E-339.
