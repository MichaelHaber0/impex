# ADR-0085: Several Gmail accounts without mix-ups

Date 2026-12-01. Status accepted.

## Context

Michael uses more than one Gmail account (his own, the Saunders Wholesale mailbox, others). IMPEX had one Gmail client: `GMAIL_*` in `.env`, or the Google connection in the vault (`account.google`). The Saunders outreach engine has its own sign-in (`data/business/settings.json` / `sales-gmail-refresh-token`), which is a separate system with its own rules (ADR-0064).

## Decision

- **Registry** (`src/email/accounts.ts`). The account IMPEX already had is the main account (label `main`, renamable). Each extra account is a vault entry `gmail.account.<label>` holding its OAuth client, refresh token, scopes and address; `gmail.accounts` holds the default and the main account's label. Nothing secret is in `data/`, prompts, logs, memory or tool output. While the vault is locked only the main account exists, and errors say so.
- **One account per call.** `email_search`, `email_read`, `email_draft` and `email_send` take `account` (label or address). Reads without it use the default account (the main one unless changed). `email_search` also takes `all`, with each account's results under its own heading. **Sends and drafts never use a default.** With several accounts they must name the account, or be a reply. A reply goes from the account that received the mail. Otherwise the call is refused and the accounts are listed. Before sending, IMPEX asks Gmail which mailbox the token opens and refuses if it is not the stored address.
- **Isolation.** With several accounts, ids are `label:gmailId`. An id is only ever read or answered through its own account. Naming another account with it is refused, and so is an id whose account is not connected. Every result starts with `Account: label <address>`. Two labels can never hold the same mailbox.
- **Adding one** (`email_accounts add`, in the `connections` group). It uses the existing Desktop OAuth client (`GMAIL_CLIENT_ID`/`SECRET`) and the loopback listener from `npm run gmail:auth`. It asks for Gmail only, with Google's account chooser (`prompt=select_account consent`) so the browser's current account is not taken silently. When the vault is locked, the tool returns a `/connect/setup` link instead. That page unlocks the vault and then continues to Google (the existing setup page, with a `gmailAccount` draft). Only Michael can complete the sign-in. The outcome reaches him through the notifier.
- **Unchanged.** The email command channel, the important-mail watch, Drive and Calendar stay on the main account. The sales engine keeps its own sign-in. Adding the Saunders mailbox here gives IMPEX's general email tools a separate token and does not touch the outreach.
- **Email watches** (`schedule_task` trigger `email`) take `account`. Fired results show ids the email tools resolve to that account.

## Consequences

- With one account nothing changes: plain ids, and sending without naming the account. The only difference is an `Account:` line and "Sent from main <address>".
- Extra accounts are usable only while the vault is unlocked, as with the Google connection. After a restart they come back once the vault is unlocked: by itself with "remember this device" (ADR-0084), otherwise with Telegram `/vault unlock` or any setup page.
- One extra Gmail profile call per send (the mailbox check). It is cached for reads.
- Not live-verified: a real second-account sign-in. That needs Michael's click, and the Google Cloud consent screen must allow the other account (published, or listed as a test user).

## Addendum (2026-12-02): the `.env` OAuth client was deleted

The Desktop-type client behind `GMAIL_CLIENT_*` was deleted in Google Cloud, so every token it issued fails with `deleted_client`.

- **Root cause on the PC.** With "remember this device" (ADR-0084), the vault opens while the app starts. The tools still used the `.env` client, because the switch to the Google connection's sign-in only ran after an unlock or a new sign-in. It now also runs at start-up.
- **One client.** IMPEX signs in with `IMPEX_GOOGLE_CLIENT_*` or the client saved with the Google connection (a Web client). Extra accounts go through IMPEX's own callback page (`/oauth/google/callback`, the redirect already registered for that client). They still ask for Gmail only and still show the account chooser. The loopback sign-in remains only for an old Desktop client.
- **Email watch** reads the main account's current sign-in at each check (`app.gmail`), not a token function fixed at start, and no longer needs the Calendar permission.
- **Saunders outreach.** Both sales workers first use the registry account signed in to the sales address (`gmailAddress`, or the operations inbox address). That account carries its own client. The old saved token is used only when there is no such account. The main account is never used. Existing settings migrate by address: no file changes are needed.
- **Server: not changed yet.** It cannot open the vault, so its sales mailbox will need the new client and a token issued by it. That migration is separate.
