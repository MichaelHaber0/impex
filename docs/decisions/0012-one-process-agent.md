# ADR-0012: One process for every interface

**Date:** 2026-11-09 · **Status:** Accepted

## Context
Telegram, email and the HTTP API were separate commands, each with its own app instance. Two of them running at once would both write `data/memory.json`, sessions and the schedule (lost updates), and scheduled tasks ran only inside the Telegram bot.

## Decision
- `npm run agent` (`src/cli/agent.ts`, `src/cli/agent-runner.ts`) starts every interface that is configured, on one app: Telegram (if `TELEGRAM_BOT_TOKEN`), email (if Gmail is connected), HTTP API (if `IMPEX_API_TOKEN`).
- Scheduled tasks: the Telegram bot runs them when Telegram is configured (unchanged). Otherwise the agent runs the scheduler itself and delivers results by email to the account (subject `IMPEX: <objective>`); replying to that email continues the task's conversation, and approvals arrive as their own "Reply yes or no" email.
- An interface that stops with an error is reported; the others keep running.
- The single-interface commands (`npm run telegram`, `npm run email`, `npm run serve`) stay for focused use; run them or `npm run agent`, not both.
