# ADR-0012: One process for every interface

**Date:** 2026-11-09 · **Status:** Accepted

## Context
Telegram, email and the HTTP API were separate commands, each with its own app instance. Two of them running at once would both write `data/memory.json`, sessions and the schedule (lost updates), and scheduled tasks ran only inside the Telegram bot.

## Decision
- `npm run agent` (`src/cli/agent.ts`, `src/cli/agent-runner.ts`) starts every interface that is configured, on one app: Telegram (if `TELEGRAM_BOT_TOKEN`), email (if Gmail is connected), HTTP API (if `IMPEX_API_TOKEN`).
- Scheduled tasks run on exactly one channel: Telegram when configured (unchanged); otherwise email (subject `IMPEX: <objective>`; replying continues the task's conversation, approvals arrive as their own "Reply yes or no" email); otherwise WhatsApp, to the first number in `IMPEX_WHATSAPP_NUMBERS` (best effort: Meta refuses free-form messages more than 24 hours after your last message; a refused send is logged). With only the HTTP API there is nowhere to deliver, so schedules do not run and the start-up line says so.
- Start-up is all-or-nothing for listening sockets: they open first, and if one fails the others are closed again before any polling starts. A Gmail sign-in problem only drops email (a warning); the other interfaces start.
- All entry points share `src/cli/boot.ts`.
- An interface that stops with an error is reported; the others keep running.
- The single-interface commands (`npm run telegram`, `npm run email`, `npm run serve`) stay for focused use; run them or `npm run agent`, not both.
