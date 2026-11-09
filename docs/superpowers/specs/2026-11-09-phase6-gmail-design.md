# IMPEX Core — Gmail (Phase 6, email) Design

**Date:** 2026-11-09
**Status:** Decided autonomously (Michael: "keep working on IMPEX"); see ADR-0009
**Scope:** READ.md §8/§10 Phase 6 "Email integration". Two increments:
1. **Gmail tools** — IMPEX can search, read, draft and (with approval) send Michael's email.
2. **Email interface** — Michael can email IMPEX and get the answer by reply (same engine as CLI/Telegram).

## 1. Choices

| Option | Verdict |
|---|---|
| IMAP + SMTP with an app password | Rejected for now: needs an IMAP client and full MIME parsing written from scratch; works with any provider, but Michael uses Gmail |
| Third-party Gmail MCP server | Rejected: a third-party package holding Michael's mail credentials (supply chain), risk labels not under our control |
| **Gmail REST API over `fetch`, OAuth 2 with a refresh token** | **Chosen**: no dependency, structured MIME, one scope, testable with a stub `fetch` |

Scope: `https://www.googleapis.com/auth/gmail.modify` (read, label, draft, send; cannot delete permanently).

## 2. Setup (one time)
1. Google Cloud console: create a project, enable the Gmail API, OAuth consent screen (External, add
   Michael as test user, then **publish to "In production"** — in "Testing" Google expires refresh
   tokens after 7 days), create an OAuth client of type **Desktop app**.
2. `.env`: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`.
3. `npm run gmail:auth`: prints a consent URL (PKCE S256 + random state), listens once on
   `127.0.0.1:<random port>` for Google's redirect, exchanges the code, prints
   `GMAIL_REFRESH_TOKEN=…` to add to `.env`. It never writes `.env` itself.

## 3. Gmail client (`src/email/gmail.ts`)
- Access token from the refresh token (`oauth2.googleapis.com/token`), cached until 60 s before
  expiry; one retry after a 401 with a fresh token. Client secret, refresh token and access tokens are
  never logged (secrets list + no headers in error text).
- `search(query, max)` → id, threadId, date, from, subject, snippet, unread.
- `read(id)` → headers (from, to, cc, date, subject, message-id), text body, attachment names.
  Body: first `text/plain` part that is not an attachment; else `text/html` reduced to text.
  Bytes decoded with the part's charset (`TextDecoder`, UTF-8 fallback).
- `send(mail)` / `createDraft(mail)`: RFC 5322 message built here: UTF-8 base64 body, encoded-word
  subject, `In-Reply-To`/`References` + `threadId` for replies. CR/LF in any header value is rejected
  (header injection); addresses must look like `name@domain`.
- `markRead(id)` (for increment 2).

## 4. Tools (`src/email/tools.ts`), registered only when all three Gmail settings are present
| Tool | Risk | Notes |
|---|---|---|
| `email_search` | read_only, untrustedOutput | Gmail search syntax, max 1–20 (default 10) |
| `email_read` | read_only, untrustedOutput | by id from search |
| `email_draft` | reversible, granted | creates a draft in Gmail; nothing is sent. Grants are suspended once the task read untrusted text, so after reading mail it asks |
| `email_send` | consequential | always asks, showing to/subject/body. `replyTo: <id>` threads the reply |

System prompt: the email tools exist only when Gmail is connected; sending always needs Michael's yes;
prefer a draft when Michael didn't clearly ask to send.

## 5. Email interface (increment 2, ADR-0010)
- `npm run email`: every 60 s, search `to:<IMPEX_EMAIL_ADDRESS> after:<last poll - 10 min>` (default
  address `<account>+impex@gmail.com`, plus-addressing into the same inbox); handled ids are remembered.
- Sender must be in `IMPEX_EMAIL_ALLOW` (default: the account) **and** authentic: Gmail's `SENT` label
  (sent by the account itself) or `dmarc=pass` in the topmost `Authentication-Results` (added by Gmail;
  lower ones can be forged). Others are ignored (logged, left unread).
- One session per thread (`data/email.json`), reply in-thread from `IMPEX <account>` with Reply-To set
  to IMPEX's address, mark read after replying. Email tools refuse IMPEX's own address as a recipient.
- Approvals: no interactive channel in email v1 → consequential actions are denied (like the HTTP
  API); IMPEX says what it would have done.
- Scheduled jobs keep running from the Telegram bot only.

## 6. Testing
All offline with a stub `fetch`: token refresh and caching, 401 retry, URL/query encoding, MIME
extraction (plain, html-only, nested multipart, charsets, attachments), message composition (encoded
subject, reply headers, injection rejected), tool risks and outputs, auth URL (PKCE, state) and code
exchange, interface sender checks and threading.
