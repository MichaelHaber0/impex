# ADR-0002: Model provider registry and fallback

**Date:** 2026-11-09 · **Status:** Accepted

## Context
IMPEX must never depend on one model provider (READ.md §4). It needs to survive rate limits, outages and bad keys, track cost, and keep provider code out of the core engine.

## Decision
- **Own thin adapters over the official SDKs**, behind one `ProviderAdapter` interface (`src/models/types.ts`). We chose this over a multi-provider library because those hide the error classes and token data the router needs, and over the Claude Agent SDK because it ties the core to one provider.
- **Catalog** (`src/models/catalog.ts`): one entry per model with max output and USD prices. Adding a model means adding one entry.
- **Router** (`src/models/router.ts`) owns every retry and fallback decision. SDK clients are created with `maxRetries: 0`. Order: Claude, then Groq.
- **Error taxonomy** (`src/models/errors.ts`): classify by abort signals, SDK error class, and HTTP status, never message text.
  - Cool down, then try the next provider: `RATE_LIMIT` (honors Retry-After, max 300 s), `OVERLOADED`, `SERVER`, `TIMEOUT`, `NETWORK`.
  - Disable for the process, then try the next provider: `AUTH`, `CONFIG`.
  - Stop and surface: `BAD_REQUEST` (our bug; a fallback would hide it), `CANCELLED`, `UNKNOWN`.
- **Refusals are not outages.** Claude uses Anthropic's server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). A refusal is never re-routed to Groq.
- **Claude:** `claude-opus-5-5`, effort `low` by default, automatic prompt caching. Claude's own past turns are replayed unchanged (thinking blocks intact); history is append-only.
- **Groq:** `openai/gpt-oss-120b`, chosen on 2026-11-09 from Groq's live model list. It was the most capable general chat model offered (131k context, 65,536 max output). The other candidates were `openai/gpt-oss-20b` and `qwen/qwen3.8-27b`. Free tier is recorded as $0. Reasoning effort follows the Claude effort (xhigh/max map to high).
- **Budget:** no new calls once today's estimated spend reaches `IMPEX_DAILY_BUDGET_USD` (default $5).

## Consequences
- An overloaded Claude switches to Groq immediately; same-provider retry with backoff is deferred to Phase 5 (error recovery).
- Non-streaming only: very long generations may hit `IMPEX_TIMEOUT_MS` (120 s). Streaming is the fix when needed.
- Groq prices are $0 only on the free tier; update the catalog if the account is upgraded.
