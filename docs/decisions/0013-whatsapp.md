# ADR-0013: WhatsApp interface

**Status: Retired on November 27, 2026.** IMPEX removed the WhatsApp Business webhook, messages, media, calls, scheduled results, approvals, and notifications for its general-purpose assistant. Use Telegram, email, or the IMPEX window.

[WhatsApp Terms for WhatsApp Business Platform](https://www.whatsapp.com/legal/WhatsApp-Terms-for-WhatsApp-Business-Platform?lang=en) · [WhatsApp Business Solution Terms](https://www.whatsapp.com/legal/business-solution-terms/)

## Historical decision

**Date:** 2026-11-09 · **Status:** Accepted

## Context
READ.md names WhatsApp first among messaging platforms. The official route is Meta's WhatsApp Cloud API: outbound messages over the Graph API, inbound messages as webhooks to a public HTTPS URL. Unofficial WhatsApp Web automation would need a headless browser dependency and breaks WhatsApp's terms.

## Decision
- `src/whatsapp/whatsapp.ts`, no dependency: a local webhook server (`127.0.0.1:IMPEX_WHATSAPP_PORT`, default 7701, path `/whatsapp/webhook`) that a tunnel (e.g. `cloudflared tunnel --url http://127.0.0.1:7701`) exposes over HTTPS. It is a separate port from the HTTP API, so the tunnel exposes only the webhook.
- **Authenticity:** every POST must carry a valid `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with `WHATSAPP_APP_SECRET`, timing-safe compare); otherwise 401 and nothing is read. The subscription check (GET) answers only with the right `WHATSAPP_VERIFY_TOKEN`.
- **Who is served:** only messages for our `WHATSAPP_PHONE_NUMBER_ID` from numbers in `IMPEX_WHATSAPP_NUMBERS`; strangers are logged and get no reply. Message ids are de-duplicated (Meta redelivers).
- Conversation handling is the shared chat hub (`src/chat/hub.ts`, extracted from the Telegram bot): one session per number, `/new`, messages in order, approvals by "Reply yes or no".
- Outbound: `POST graph.facebook.com/<WHATSAPP_API_VERSION, default v24.0>/<phone number id>/messages`; the token is scrubbed from errors and all WhatsApp secrets are redacted from logs.
- Runs alone (`npm run whatsapp`) or inside `npm run agent`. Scheduled results go over WhatsApp only when neither Telegram nor email is set up, and only best effort (outside the 24-hour customer-service window Meta only allows template messages; see ADR-0012).

## Consequences
- Setup is heavier than Telegram: a Meta developer app with the WhatsApp product, a permanent access token, the app secret, and a tunnel that stays up.
- Not live-verified during the build (no Meta app); covered by offline tests with signed requests and a stub API.
