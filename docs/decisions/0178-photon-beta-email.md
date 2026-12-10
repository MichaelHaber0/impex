# ADR-0178: Native email over Photon Beta, with a credit hard stop

2026-12-10. Status proposed (draft PR, mocked tests only). Builds on ADR-0171 (native email), ADR-0100 (provider broker),
ADR-0145 (Photon iMessage), ADR-0177 (Brevo outbound plan, superseded for user mail). Operator procedure: `docs/native-email.md`.

## Context

ADR-0171's outbound plan went from Resend to Brevo (whose terms forbid reselling to users) and the owner then asked to use
Photon Beta, already connected for iMessage, for both inbound and outbound on `impex.dpdns.org`, paid only from the promotional
credit and never from a card. Photon bills **$0.001 per email in and out** on the Free plan, requires a card to connect an
email domain, documents no spend cap, and bills inbound mail on arrival.

## Decisions

1. **The broker owns all money and every Photon call.** The public service stays without network and keys (ADR-0100). It
   receives signed webhooks and asks the broker for attachments, delivery status and counts. A `PhotonCreditLedger` in the
   broker counts every unit in and out, takes the larger of its own count and Photon's reported usage, keeps a reserve,
   refuses sending without a lifetime budget (default 0), and enforces per-day and per-account limits itself. Sending is off
   unless two settings say otherwise. Rejected: limits only in the public service (a compromised public process could lift them).
2. **Inbound billing cannot be refused, so it is counted, limited and optionally cut off.** Every `message.received` is counted
   once; floods are dropped with 200 (never 429: Photon delivers in order, a retry loop would stall everyone); an optional kill
   switch disconnects the Photon domain at the hard stop. The residual risk (junk billed before IMPEX sees it, a card on file,
   no Photon cap) is stated in the docs and the report, not hidden.
3. **Hybrid front door recommended.** Cloudflare keeps the apex, Photon takes a subdomain and sends; replies return through
   Cloudflare via Reply-To. Moving the apex to Photon is supported by the same code and is the owner's DNS decision.
4. **Truth rules.** "sent" only with a Photon id; a timeout is "unknown" and never retried by IMPEX; delivery is a separate
   state fed by events with a polling fallback; a final result never moves back.
5. **Threading from our own database.** The Photon conversation of a reply comes from a link table written when mail arrived or
   was sent, never from message content. Dedupe by the webhook event id (claimed first, given back on failure).
6. **No Photon SPF/DKIM results exist**: a From on our own domain is spam, Photon's spam verdict is honoured, the rest is
   untrusted data as in ADR-0171.
7. **Additive migration.** Four tables and two columns added; nothing dropped or rewritten; the Cloudflare route is unchanged and
   is the rollback. The Resend broker route remains only when no Photon key is configured.

## Consequences

Not live: no Photon call was ever made. The key's permissions, the real credit, the receiving MX, webhook delivery and the kill
switch are unverified (`docs/native-email.md`, checklist). Photon SDK 0.10.0 is pinned; a usage read uses a plain `fetch` because
the SDK has no such call.
