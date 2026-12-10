# Native IMPEX email (ADR-0171)

Every public account gets a permanent private address `name@impex.dpdns.org`, a mailbox, and mail tools in the assistant
(web, iMessage). Inbound arrives from one Cloudflare Email Worker; outgoing goes through the billing broker to Brevo's transactional API (ADR-0177).
Everything is **off by default** and costs $0. Code and tests are mocked; nothing here is live-verified until the owner's
first real message (see "Verified / not verified").

## What is where

| Piece | File |
|-|-|
| Addresses (reserved names, collisions, retired names never reused) | `src/public/mail/address.ts`, `store.ts` |
| MIME parser (limits on depth, parts, sizes) | `src/public/mail/mime.ts` |
| HTML allow-list sanitizer | `src/public/mail/sanitize.ts` |
| Attachment byte sniffing and quarantine | `src/public/mail/attach.ts` |
| Mailbox, threads, sealed bodies, blinded search, quotas | `src/public/mail/store.ts` |
| `POST /api/email/inbound` | `src/public/mail/inbound.ts`, route in `src/public/server.ts` |
| Send guard, draft/approve/send, notifications | `src/public/mail/service.ts`, `outbound.ts`, `tools.ts` |
| Broker route to Brevo (shared pool, sender registration, anti-impersonation) | `src/billing/mail-broker.ts`, `mail-store.ts` |
| What attachments may be sent | `src/public/mail/send-limits.ts` |
| Reference Worker | `docs/cloudflare/impex-email-worker.js` |
| Optional Caddy route | `deploy/impex-email-inbound.caddy` |

The inbound route lives in the **public service** (the owner service holds the owner's own mail and keys and is not
reachable from the internet except for Photon). `https://public.theimpex.duckdns.org/api/email/inbound` already reaches it.
The proposed `https://theimpex.duckdns.org/api/email/inbound` needs the one Caddy `handle` in
`deploy/impex-email-inbound.caddy`; the endpoint can be either.

## Server settings (names only; values never go in git)

Public service (`impex-public`):

| Name | Meaning |
|-|-|
| `IMPEX_MAIL=on` | turns mailboxes and tools on |
| `IMPEX_MAIL_DOMAIN` | default `impex.dpdns.org` |
| `IMPEX_MAIL_INBOUND_SECRET` | 32 or more random characters; must equal the Worker's `IMPEX_EMAIL_SECRET` |
| `IMPEX_MAIL_INBOUND_SECRET_NEXT` | optional second secret, to rotate without a gap |
| `IMPEX_MAIL_MAX_BYTES`, `IMPEX_MAIL_ACCOUNT_MB` | message size (15 MiB) and per-account storage (50 MB) |
| `IMPEX_MAIL_SEND=broker` | lets accounts send; leave unset for read and draft only |
| `IMPEX_MAIL_SEND_PER_USER_DAY`, `IMPEX_MAIL_SEND_DAY`, `IMPEX_MAIL_SEND_MONTH` | 10, 180, 5,400 |

Broker (`impex-free-broker`, `/etc/impex-broker/broker.env`, root-owned), only to send. It reuses the Brevo key, account id and pin
that sign-up codes already use (`IMPEX_BROKER_BREVO_KEY`, `_ACCOUNT_ID`, `_KEY_SHA256`) unless a separate mail key is given:

| Name | Meaning |
|-|-|
| `IMPEX_BROKER_BREVO_MAIL=on` | turns user mail on in the broker (default off) |
| `IMPEX_BROKER_BREVO_MAIL_DOMAIN` | `impex.dpdns.org`, the domain authenticated in Brevo |
| `IMPEX_BROKER_BREVO_TERMS_REF` | reference to Brevo's written confirmation that this public use is allowed (E-335); **without it nothing is sent** |
| `IMPEX_BROKER_BREVO_MAIL_HEADROOM` | sends of the shared pool kept for sign-up codes, default 100 |
| `IMPEX_BROKER_BREVO_MAIL_KEY`, `_KEY_SHA256` | optional separate key and its pin |

Evidence (root-owned `/etc/impex-broker/free-quota-policies.json`): TWO entries for the same Brevo account id, the same `pool`, `periodStart`,
`resetAt`, `allowance` 300, `safetyBuffer` 20 and `perUserLimit` 10, one with operation `verify-email` (sign-up codes) and one with
`send-email` (user mail), `zeroCost` and `noAutoCharge` true, source on `https://developers.brevo.com` or `https://help.brevo.com`, fresh
within 24 h. One pool is what makes 280 a day cover both; the broker refuses to send when the pools differ or the evidence allows more than 280.

## Giving the Brevo key (owner; never in chat, git or logs)

1. First check whether the key the broker already holds is enough: the key that sends sign-up codes works for mail too if it belongs to the
   Brevo account where `impex.dpdns.org` shows as **authenticated** (Brevo > Senders, domains and dedicated IPs > Domains). If so, no new key is needed.
2. Otherwise create one in that account: Brevo > your name > SMTP & API > API Keys > Generate a new API key; copy it once.
3. Put it in a file on your PC, outside OneDrive: create the folder `C:\Users\Mikej\impex-secrets`, open Notepad, paste only the key, save it as
   `C:\Users\Mikej\impex-secrets\brevo-mail-key.txt`, and tell the deploy thread only that path (never the key). The deploy thread reads the file
   on the PC, writes the key and its SHA-256 pin into the broker's root-owned env file on the server, restricts the file to you, and
   deletes nothing else. Do not paste the key into this chat, an email or a document.
4. Ask Brevo support in writing whether a service may send its users' mail from their own addresses through one account on the Free plan; put the
   ticket id (letters, digits, `.-_:`) in `IMPEX_BROKER_BREVO_TERMS_REF`. If Brevo says no, leave it unset: public sending stays off.
5. Nothing is claimed delivered until one real email reaches an outside inbox and its reply threads back.

## Cloudflare steps (owner)

1. The Worker `impex-email` keeps its two variables `IMPEX_EMAIL_ENDPOINT` and `IMPEX_EMAIL_SECRET`. Paste the reference
   Worker (`docs/cloudflare/impex-email-worker.js`) if the current one differs. The contract: 2xx is done; 422 and 413
   are permanent (`setReject`); everything else must **throw** so the sender retries.
2. Test the route first with one rule for a real address (not the catch-all): in Email Routing, send one address to the Worker.
3. Only after the server is deployed, `IMPEX_MAIL=on`, the secret matches, and the owner's own address receives a test
   mail, switch the catch-all rule to "Send to a Worker: impex-email". Unknown recipients are then rejected at SMTP time
   (422), so a catch-all does not make a spam sink.
4. Sending (optional): `impex.dpdns.org` must show as authenticated in Brevo (its Brevo code, DKIM and DMARC records in Cloudflare DNS as DNS-only
   records); then follow "Giving the Brevo key".

## Limits

Inbound: 15 MiB a message, 200 a mailbox an hour, 40 per sender per 10 minutes, 2,000 an hour in total, 20 bad-secret
tries a minute per source. Mailbox: 50 MB, 4 GB overall, 20,000 messages. Outgoing: 5 recipients, 3 files, 4 MiB, 10 a day
per account, 5 an hour, 180 a day and 5,400 per 30 days for user mail, inside one Brevo pool of 280 a day shared with sign-up codes (Brevo Free: 300 a
day, no paid feature is ever used; the broker checks Brevo's own account call says free plan).

## Not supported, said plainly

- Attachment text extraction from PDF and Office files (needs a dependency; only text-like files are read).
- Sending from Cloudflare (Free plan sends only to verified destinations), sending as another domain, custom display names.
- Guaranteed delivery during a long outage: Cloudflare does not queue for us; the sender's own retry window applies.
- Bounce and complaint webhooks from Brevo (a send is `sent` on the provider's accept, not on delivery); Free-plan mail may carry a "Sent with Brevo" sticker (E-337).
- Forwarded mail takes along only attachments that may be sent (documents, pictures, text; at most 3, 4 MiB); the rest are listed as not forwarded.
- Rich HTML viewing (the web shows sanitized text; images are never loaded).

## Verified / not verified

Verified (mocked tests, `test/unit/mail-*.test.ts`): parsing, sanitizing, quarantine, provisioning, isolation between
accounts, duplicates, auth failures, rate limits, send approval rules, injection cases, quotas, the broker request shape.
Verified live: the production hosts (`public.theimpex.duckdns.org` answers JSON 404 for unknown paths; the owner host
answers an empty 404 for `/api/email/inbound` until the Caddy block is added). **Not verified live**: Cloudflare's retry
behaviour (taken from its documentation), a real inbound message, any Brevo delivery, sender registration, reply threading by Brevo's Message-ID
(E-338). Public sending is gated on Brevo's terms (E-335, ADR-0177).
