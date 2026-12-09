# Native IMPEX email (ADR-0171)

Every public account gets a permanent private address `name@impex.dpdns.org`, a mailbox, and mail tools in the assistant
(web, iMessage). Inbound arrives from one Cloudflare Email Worker; outgoing goes through the billing broker to Resend Free.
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
| Broker route to Resend | `src/billing/mail-broker.ts` |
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
| `IMPEX_MAIL_SEND_PER_USER_DAY`, `IMPEX_MAIL_SEND_DAY`, `IMPEX_MAIL_SEND_MONTH` | 10, 80, 2,400 |

Broker (`impex-free-broker`), only to send: `IMPEX_BROKER_RESEND_KEY`, `IMPEX_BROKER_RESEND_KEY_SHA256`,
`IMPEX_BROKER_RESEND_ACCOUNT_ID`, `IMPEX_BROKER_RESEND_DOMAIN`, plus an entry for service `resend`, operation `send-email`
in the root-owned `/etc/impex-broker/free-quota-policies.json` (source on `https://resend.com`, allowance at most 100 a day,
`zeroCost` and `noAutoCharge` true, fresh within 24 h). Without that entry nothing is sent.

## Cloudflare steps (owner)

1. The Worker `impex-email` keeps its two variables `IMPEX_EMAIL_ENDPOINT` and `IMPEX_EMAIL_SECRET`. Paste the reference
   Worker (`docs/cloudflare/impex-email-worker.js`) if the current one differs. The contract: 2xx is done; 422 and 413
   are permanent (`setReject`); everything else must **throw** so the sender retries.
2. Test the route first with one rule for a real address (not the catch-all): in Email Routing, send one address to the Worker.
3. Only after the server is deployed, `IMPEX_MAIL=on`, the secret matches, and the owner's own address receives a test
   mail, switch the catch-all rule to "Send to a Worker: impex-email". Unknown recipients are then rejected at SMTP time
   (422), so a catch-all does not make a spam sink.
4. Sending (optional): create a Resend Free account, add `impex.dpdns.org` as a sending domain, put the SPF and DKIM
   records Resend shows into Cloudflare DNS (DNS-only records), wait for "verified", create a send-only API key.

## Limits

Inbound: 15 MiB a message, 200 a mailbox an hour, 40 per sender per 10 minutes, 2,000 an hour in total, 20 bad-secret
tries a minute per source. Mailbox: 50 MB, 4 GB overall, 20,000 messages. Outgoing: 5 recipients, 3 files, 5 MB, 10 a day
per account, 80 a day and 2,400 per 30 days overall (Resend Free: 100 a day, 3,000 a month, no overage billing).

## Not supported, said plainly

- Attachment text extraction from PDF and Office files (needs a dependency; only text-like files are read).
- Sending from Cloudflare (Free plan sends only to verified destinations), sending as another domain, custom display names.
- Guaranteed delivery during a long outage: Cloudflare does not queue for us; the sender's own retry window applies.
- Bounce and complaint webhooks from Resend (a send is `sent` on the provider's accept, not on delivery).
- Rich HTML viewing (the web shows sanitized text; images are never loaded).

## Verified / not verified

Verified (mocked tests, `test/unit/mail-*.test.ts`): parsing, sanitizing, quarantine, provisioning, isolation between
accounts, duplicates, auth failures, rate limits, send approval rules, injection cases, quotas, the broker request shape.
Verified live: the production hosts (`public.theimpex.duckdns.org` answers JSON 404 for unknown paths; the owner host
answers an empty 404 for `/api/email/inbound` until the Caddy block is added). **Not verified live**: Cloudflare's retry
behaviour (taken from its documentation), a real inbound message, Resend delivery.
