# ADR-0171: Native IMPEX email for every public account

2026-12-09. Status proposed. **Outbound provider changed from Resend to Brevo by ADR-0177** (read that for sending; the Resend text below is history). Builds on ADR-0096 (multi-tenant platform), ADR-0100 (provider broker), ADR-0145 (public iMessage
line), ADR-0170 (public abilities). Tested with mocks only (stub `fetch`, in-memory SQLite, scripted model); nothing here is
live until the owner finishes the Cloudflare steps in `docs/native-email.md` and the deploy thread ships it.

## Context

Every public account gets a private mailbox at `<name>@impex.dpdns.org`. Cloudflare Email Routing (Free) with the existing Worker
`impex-email` hands each message to IMPEX; IMPEX stores it, lets the assistant read, search and draft, and (within hard caps)
send. The owner's own Gmail tools (`src/email/*`, owner agent) are a different system and stay as they are.

## Plan and dependencies (each step finished and tested before the next)

1. Addresses (`mail/address.ts`): derived, permanent, unique, reserved names; backfill for existing accounts. No Cloudflare rule per user.
2. Parsing (`mime.ts`, `sanitize.ts`, `attach.ts`): own MIME parser (no new dependency), HTML sanitizer, attachment sniffing.
3. Store (`mail/store.ts`): sealed bodies in the accounts database, blinded search index, folders, threads, quotas, cascade on delete.
4. Inbound (`mail/inbound.ts`, route `POST /api/email/inbound` in `src/public/server.ts`).
5. Outbound (`mail/outbound.ts` + broker `src/billing/mail-broker.ts`): provider-independent sender with hard caps, fail closed.
6. Assistant tools + iMessage (`mail/tools.ts`, wired into `PlatformChat`): read, search, summarize inputs, draft, send with approval, organize, notify, follow-up.
7. Docs, deploy snippets, settings rows, full check.

## Decisions

**Where the inbound route lives: the public service (`src/public/`, port 7710), not the owner agent.** The mailboxes belong
to public accounts, whose data, keys, quotas and cascade deletes live in the public accounts database; the owner agent is
single-user and must not hold other people's mail. Verified 2026-12-09 from the cloud container: `https://theimpex.duckdns.org/*`
answers an empty `404` from Caddy for every path (that host's block serves the landing page and `respond 404`, see
`deploy/impex-messages-landing.caddy`), and `https://public.theimpex.duckdns.org/*` reaches the public service (JSON `404`
for unknown paths). So `/api/email/inbound` does not exist anywhere yet; the Caddy block of `theimpex.duckdns.org` needs one
`handle` that sends exactly `POST /api/email/inbound` to `127.0.0.1:7710` (`deploy/impex-email-inbound.caddy`). The server
route is deliberately not same-origin-checked (a Worker has no browser origin) and is guarded by a bearer secret instead.
The pilot (off git) is not involved. Server deploy work stays with the deploy thread.

**Auth.** `Authorization: Bearer <IMPEX_MAIL_INBOUND_SECRET>` (the Worker's `IMPEX_EMAIL_SECRET`), compared as SHA-256
digests with `timingSafeEqual`; a second secret (`IMPEX_MAIL_INBOUND_SECRET_NEXT`) allows rotation. Failures are counted per
source and throttled; the route is absent (404) when no secret is configured.

**Result codes** (header `X-IMPEX-Result` on every answer): `stored` 201; `duplicate` 200 (already stored, nothing new);
`unknown-recipient` 422; `mailbox-full` 422 (permanent: the Worker should `setReject`); `too-large` 413; `bad-message` 422;
`rate-limited` 429 and `unavailable` 503 (temporary: the Worker must throw, not reject). 2xx is returned only after the
message and its search index are committed in one SQLite transaction.

**Cloudflare's behaviour (official docs, retrieved 2026-12-09 through a stored copy, not tested live):** a Worker handler
that throws makes Email Routing answer a *temporary* `4xx` SMTP error, so the sending server retries on its own policy;
`setReject(reason)` answers a permanent `5xx`. The docs do not state how many retries or for how long, and Cloudflare does
not queue the message for us. So delivery is **at-least-once only while the sender keeps retrying, never guaranteed**: IMPEX
dedupes (Message-ID, else a hash of the raw bytes), the Worker must propagate any non-2xx other than 422/413 as an exception,
and an outage longer than the sender's retry window loses mail. Inbound size limit at Cloudflare: 25 MiB. Email Routing Free
has 200 rules per domain, 200 destination addresses; we use one catch-all-style Worker route (not enabled yet).

**Outbound (researched; $0 only).**

| Option | Verdict |
|-|-|
| Cloudflare Email Service / `send_email` binding | Free plan sends **only to verified destination addresses** (`E_RECIPIENT_PLAN_RESTRICTED`); any recipient needs Workers Paid. Not usable for general sending. |
| Cloudflare `message.reply()` in the Worker | Free of plan limits, but only answers the *incoming* sender, once per event, from our own domain, needs a Message-ID and a valid DMARC result. A possible later channel for "auto-replies to inbound mail"; not for composing new mail. Not built. |
| Resend Free | 100 emails/day and 3,000/month, 3 domains, no overage billing on Free; needs a verified sending domain (SPF/DKIM DNS records, can be added in Cloudflare DNS). **Chosen first provider.** |
| Brevo (already the sign-up code sender) | 300/day free, but that allowance already carries sign-up codes (E-12); sharing it would let outbound user mail starve sign-ups. Not used for user mail. |

The sender is an interface (`MailSender`); the public process has no network and no keys (ADR-0100), so the one wired
implementation is `brokerMailSender` → broker `POST /v1/mail/send` → Resend. The broker reserves each send in the billing
firewall (service `resend`, operation `send-email`; allowance, buffer and per-user limit come from the root-owned evidence
file, so without evidence nothing is sent), and the public side keeps its own hard caps (per account per day, global per
day and per month). IMPEX reports `sent` only with the provider's 2xx and message id; a timeout is `unknown` and is never
retried automatically. `From` is always the account's own address on our domain; display names and `Reply-To` are fixed by
code. Recipients per message ≤ 5. Anything the provider or the caps refuse is reported as not sent.

**Sending rule (prompt injection).** The model never sends on its own. `email_compose` stores an immutable draft and
shows it; `email_send` works only when (a) the draft was made in an earlier turn, (b) it is the newest draft, (c) the user's
current message is a plain approval of it ("send", "yes send it"), (d) nothing from a mailbox was read in this turn, and
(e) the caps allow it. Recipients must be in the user's own words, an earlier correspondent in the mailbox, or a
mailbox contact (E-256: no invented addresses).

**Untrusted mail.** Everything from the mailbox is wrapped as data with a per-turn random marker, like web text; reading
mail taints the turn (no memory writes, reminders, drafts or sends from model-chosen text, only user-worded ones).
Follow-up reminder texts are written by code, never by the model. HTML is sanitized to an allow-list (no scripts, styles,
forms, images, event handlers; links http/https/mailto only); the assistant gets text. Attachments are sniffed by bytes;
executables, scripts, shortcuts and mismatched types are quarantined (stored sealed, never opened or extracted; download
refused). The assistant reads plain-text-like attachments (txt, csv, md, json, tsv, ics) and, since 2026-12-23 (E-307), PDF,
Word, Excel and PowerPoint files with the reader the iMessage line already uses for files sent in a message (ADR-0345: Office
files unpacked in memory up to a fixed size, PDF through `pdftotext` with limits; no new dependency). A long file comes in parts,
and the assistant is told how many there are. Pictures, archives and the old .doc, .xls and .ppt are not read.

**Spoofing.** The envelope sender (`X-Email-From`) is compared to the `From:` header; a mismatch, a DMARC/SPF/DKIM `fail` in an
`Authentication-Results` header (if present), or a `From:` claiming our own domain from outside goes to Spam with a visible
reason. Cloudflare does not tell us its own verdict beyond headers in the raw message; we say so rather than assume.

**Logs and privacy.** Never the address, subject, body, attachment name or secret; counts and result codes only.

## Consequences

- Public accounts get mail at `$0`; the owner's mail system is untouched.
- Sending needs three owner actions (Resend account + domain DNS, a broker key, the evidence file); until then `email_send` says outbound is not set up.
- Storage: sealed bodies count against a separate per-account mail quota (default 50 MB) and the global cap.
- Issue IDs E-306..E-31x and `docs/native-email.md` (operator steps, env names, Cloudflare Worker contract).
