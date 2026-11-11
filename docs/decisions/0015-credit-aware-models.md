# ADR-0015: Credit-aware model choice

**Date:** 2026-11-11 · **Status:** Accepted

## Context
One fixed Claude model meant the daily budget either went fast (Opus) or the best model was never used. Running out of budget or API credit stopped IMPEX entirely, although Groq's free models were still available, and one rate-limited Groq model ended the fallback chain.

## Decision
- `IMPEX_CLAUDE_MODEL` and `IMPEX_CLAUDE_EFFORT` default to `auto`. `autoTier` (`src/models/catalog.ts`) picks by the share of today's budget still unspent: 60%+ Opus 5.5 / medium, 30%+ Sonnet 5.5 / medium, 10%+ Haiku 5.5 / low, below that the free models only. A model or effort set explicitly is used exactly as given; the two settings are independent.
- The router asks for its candidates and effort before every call (`RouterOptions.candidates` may be a function; `effort`, `holdPaid`). `App.modelPlan()` reports the current choice; `/usage`, `/status` and the start-up line show it.
- Daily budget spent: paid models are skipped (`daily budget reached`) and free models answer. `BUDGET` is raised only when no free model is enabled.
- Out of API credit is its own error kind, `BILLING` (HTTP 402, type `billing_error`, or Anthropic's 400 "credit balance is too low"). It rests the provider for 30 minutes instead of disabling it, so a top-up is picked up without a restart.
- Groq's fallback is a chain of its free models (the configured one first). Rate limits rest one model, not the provider; other failures still rest the whole provider.

## Consequences
- Answers get cheaper, and somewhat weaker, as the day's budget runs down; the reply footer always names the model that answered.
- The "last 10%" hold needs a free model: with only an Anthropic key, Haiku keeps answering until the budget is spent.
- Free Groq models have small per-minute token allowances, so long tasks on them can still stop on rate limits.
