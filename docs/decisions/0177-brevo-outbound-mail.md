# ADR-0177: Outbound mail for public accounts through Brevo instead of Resend

2026-12-10. Status accepted for the code, **not enabled**: public sending waits for the owner's written confirmation from Brevo
(E-335). Replaces the outbound part of ADR-0171 (the Resend choice). Inbound mail, mailboxes, drafts and the approval rule are unchanged.
Tested with mocks only (stub `fetch` that answers like Brevo's documented v3 API); no email has been sent to anyone.

## Decision

The billing broker (`src/billing/mail-broker.ts`) sends user mail with Brevo's transactional API, `POST https://api.brevo.com/v3/smtp/email`
(header `api-key`), from each user's own address `name@impex.dpdns.org`. The public side keeps the provider-independent `MailSender`
interface, the draft and approval rules, `SendGuard` and the iMessage and web wiring from ADR-0171. Resend is removed (never deployed).

## Why Brevo, and what it costs us

The owner chose Brevo and authenticated the domain there. Brevo Free: 300 emails a day, no paid features used. The broker asks Brevo
itself before sending: `GET /v3/account` must say this account id, plan type `free`, not enterprise, and more daily credits than the
safety buffer; `GET /v3/senders/domains/impex.dpdns.org` must say `authenticated`. Anything else sends nothing.

## One pool with the sign-up codes (the 280 cap)

Sign-up and reset codes already use Brevo (service `brevo`, operation `verify-email`). The billing firewall counts a **pool**: every
operation bound to the same pool draws on one counter. User mail is operation `send-email` and **must be in the same pool** as the
codes (the broker refuses when it is not): allowance 300, safety buffer 20, so **280 usable a day for both together**; evidence above that
(allowance over 300, or allowance minus buffer over 280) is refused. User mail stops while the pool has less than `headroom` (default
100) sends left, so codes keep working (sign-ups need more than a third of the pool, E-12). Per user: the evidence's `perUserLimit` (10) and the
public `IMPEX_MAIL_SEND_PER_USER_DAY` (10, configurable). Public caps stay as a second layer: 180 a day and 5,400 per 30 days for all mail.
First-time address registration (below) uses a pool unit but not the user's own cap.

## Sender registration

Brevo says a sender must be verified; whether an address on an authenticated domain needs its own registration is not stated on the pages
read. The broker registers each address once with `POST /v3/senders` (`email`, `name` = local part) before its first mail, remembers it, and
treats a 400 from the send whose message mentions the sender as "pending": nothing is sent, nothing retried for 10 minutes, the user is told
the address is being activated. Brevo's activation mail goes to the user's own IMPEX mailbox, where the assistant can read it. (E-338)

## Anti-spam, anti-impersonation

From is always the account's own address on the one domain (zod regex plus the public service builds it from the account); a role name
(`postmaster`, `noreply`, `admin`, ...) is refused; the broker binds each opaque account id to ONE address and each address to ONE account
(SQLite), so no account can send as another; Reply-To is the same address (replies come back to our inbound route); the display name is the local part;
max 5 recipients, no Cc or Bcc, 3 attachments, 4 MiB total, only document, picture and text types (no archives, scripts, HTML, executables);
subject, ids and file names must be single-line; `In-Reply-To` and `References` are built by code. No open relay: the public side already
accepts only recipients from the user's words or earlier correspondents, and only a draft the user approved in a later turn.
An idempotency key is remembered (SQLite, 14 days): a repeat is answered from the record and a lost send stays `unknown`; Brevo has no
idempotency header, so this is our own guard.

## Failure handling

401, 402, 403 stop the service (billing halt) until the operator looks; 429 pauses without halting; 5xx, an unclear 2xx and a lost answer are
`unknown` and never retried; other 400s are `rejected` with Brevo's message (one line). `sent` only with Brevo's `messageId`; the sent message
takes that id as its own Message-ID so a reply joins its thread.

## Terms (the blocker)

Read 2026-12-10 from brevo.com (stored copies): Terms of Use section 5.1 grants a "limited non-exclusive, revocable, non-transferable,
non-sublicensable right to access and use the Services"; section 5.4 says use is "strictly personal and shall not be leased, distributed,
assigned, rented or transferred to any third party"; the anti-spam appendix requires consent and bans impersonation and says nothing about
sending for others; the Free plan page says Free emails "always include the Sent with Brevo sticker". Nothing grants a public service the
right to send its users' mail through one account, and the multi-tenant product is Enterprise sub-accounts. So the broker sends nothing unless
`IMPEX_BROKER_BREVO_TERMS_REF` is set to a reference of the owner's written confirmation from Brevo support. Without it public sending is off.

## Not changed

Inbound, mailboxes, quotas, the draft and approval rule, Cloudflare's role. Not built: Brevo bounce and complaint webhooks (E-308), HTML mail.
