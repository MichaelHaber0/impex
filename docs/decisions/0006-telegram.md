# ADR-0006: Telegram interface

**Date:** 2026-11-09 · **Status:** Accepted

## Context
READ.md wants IMPEX reachable from messaging apps. WhatsApp needs a Meta Business account and a public HTTPS webhook; email needs IMAP/SMTP libraries and credentials. Telegram's Bot API works with plain `fetch` and long polling — no dependency, no public URL — so it is the first phone interface. WhatsApp/email can reuse the same pattern (and the HTTP API) later.

## Decision
- `npm run telegram` (`src/telegram/bot.ts`), same engine as the CLI and HTTP API.
- **Allowlist:** only chat ids in `IMPEX_TELEGRAM_CHAT_IDS` are served. Anyone else gets one line telling them their chat id (so the owner can find theirs) and nothing reaches the model.
- **Token:** `TELEGRAM_BOT_TOKEN` is a secret: redacted from logs and from error messages (it is part of the Bot API URL).
- **Conversations:** one per chat, persisted (`data/telegram.json` maps chat → session); `/new` starts over.
- **Approvals:** consequential actions send "IMPEX wants to run … Reply yes or no." Only a yes-like reply approves; anything else, or 10 minutes of silence, declines.
- Messages in one chat are handled in order; a message that arrives while a task runs is queued (or answers a pending approval).

## Consequences
- Telegram's servers see the conversation (as with any messaging interface).
- Setup: create a bot with @BotFather → token in `.env` → run → message the bot → add the chat id it reports → restart.
