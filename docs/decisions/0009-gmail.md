# ADR-0009: Gmail over its REST API

**Date:** 2026-11-09 · **Status:** Accepted

## Context
READ.md Phase 6 wants email. IMAP/SMTP would need a hand-written IMAP client and MIME parser; a third-party Gmail MCP server would hold Michael's mail credentials in someone else's package. Michael uses Gmail, whose REST API works with plain `fetch` and returns parsed MIME.

## Decision
- `src/email/gmail.ts`: Gmail REST client over `fetch` (no dependency). OAuth 2 refresh token → cached access tokens (one retry after a 401). Scope `gmail.modify` (read, label, draft, send; no permanent delete).
- `npm run gmail:auth` (`src/email/oauth.ts`): installed-app flow with PKCE (S256), random state, loopback redirect on `127.0.0.1:<random port>`. It prints `GMAIL_REFRESH_TOKEN=…` for `.env`; it never edits `.env`.
- Tools (only when `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` are all set): `email_search`, `email_read` (read-only, untrusted output → taint), `email_draft` and `email_send` (consequential: both change the mailbox, so both always ask; a draft only differs in that nothing leaves the account).
- Outgoing mail is built here (RFC 5322, UTF-8 base64 body, RFC 2047 subjects/names). Line breaks in header values are rejected; reply ids taken from the original message are kept only when well-formed.
- Client secret and refresh token are redacted from logs; error texts are scrubbed of secrets and access tokens.
- `htmlToText` moved to `src/shared/html.ts` (one implementation for web pages and email; out-of-range entities no longer throw).

## Consequences
- Michael must create a Google Cloud OAuth client (Desktop app) and publish the consent screen to "In production" (in "Testing", Google expires refresh tokens after 7 days).
- Not live-verified during the build (no credentials); covered by offline tests with a stub `fetch`.
- Spec: `docs/superpowers/specs/2026-11-09-phase6-gmail-design.md`.
