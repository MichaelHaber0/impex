# ADR-0160: Free model coverage, December 2026: what is really free, and two new providers

Status: accepted (2026-12-09)

## Context

The owner asked for IMPEX to use every free model there is ("I want 100+ models free"), with $0 spend and every
function working. Measured on the PC on 2026-12-09, from the providers' own lists and a live tool-call test (the model
scout, ADR-0089, daily budgets, a throw-away data folder):

| Provider | Listed | Free chat + tools by IMPEX's rules | Passed a live tool call today | Notes |
|-|-|-|-|-|
| Gemini | 68 | 13 (+2 Gemma 4) | 6 (7 more were busy: rate limit or server) | Pro, Gemini 4 Argon/Carbon/Neon and Omni refused on the free tier; 2.5 Flash answers 404 |
| Groq | 11 | 3 | 3 | 8,000 tokens a minute: one ~9K-token IMPEX request does not fit |
| Kilo (keyless) | 476 | 8 | 3 | many of the same models as OpenRouter's free list |
| OpenRouter | 439 | 8 (12 `:free`, 4 of them NVIDIA trial) | 1 | 50 requests a day across all free models |
| Pollinations (keyless) | 1 | 1 | 1 | one request per 45 s |
| OVH (keyless) | 33 | 17 | 0 | one request per model per year from this address |
| LLM7 (keyless) | 92 | 2 | 0 | rate limited |
| Cerebras | 2 | 2 | 0 | free tier now needs a card: 402 |
| NVIDIA | about 80 | 0 | not tested | testing and evaluation only (E-250) |
| Mistral, Hugging Face | | | | free API access ended in November 2026 (third-party nightly test; not re-checked by IMPEX, no key) |

So about 60 distinct free models are listed today and 14 passed a live tool call in one daily-budget run. 100 free
models that IMPEX may use in production does not exist from these providers at $0; the honest numbers are above.

Two free tiers IMPEX did not have, both without a card:

- **Cloudflare Workers AI**: 10,000 Neurons a day on a free account; open models with tool calls (gpt-oss-120b,
  Llama 3.3 70B, Kimi K2.5, Qwen3, Gemma 4, Mistral Small...). Its data-usage page: "Cloudflare does not use Customer
  Content processed by Workers AI to train AI models", and standard inference keeps nothing after the answer. That
  makes it the second free provider, after Groq, that may take private work (E-255: Groq alone cannot take IMPEX's
  request size).
- **Z.ai**: GLM-4.7-Flash and GLM-4.5-Flash free for input and output (its pricing page). What it does with prompts is
  not stated on the pages read, so it is `unknown` (treated as may-train).

Rejected: Cohere (trial keys may not be used for production or commercial work), GitHub Models (retired July 2026),
NVIDIA (evaluation only), Cerebras (card), one-time credits (Alibaba, Fireworks: they end).

## Decision

1. `cloudflare` and `zai` are free providers (`src/models/free-providers.ts`), switched on by `CLOUDFLARE_API_TOKEN`
   plus `CLOUDFLARE_ACCOUNT_ID` (not a secret; the address names the account) and by `ZAI_API_KEY`. Cloudflare's model
   list is read from the account's model search, where each model says whether it takes tool calls; only those are
   used. From Z.ai only the plain `-flash` ids are used. Both are in the default order (Cloudflare after Groq, Z.ai after
   OpenRouter), in the scout's budgets, in the server's egress allowlist, and available to the public broker with its
   own `IMPEX_BROKER_*` key and account.
2. Gemini's rotation takes every free model (count 16, was 6), leaves out the paid and retired ones, takes Gemma 4
   (it passed the tool-call test), and its model before the list is read is `gemini-flash-latest` (E-253, E-257).
3. The private-routing hint names Groq or Cloudflare as the free key that keeps data private (Cerebras needs a card now).
4. `npm run models:count` prints, per provider, how many free models its list has by IMPEX's rules, without calling any.

## Consequences

- Neither new provider is live-verified: that needs the owner's keys. Until then they are code with offline tests.
  Once a key is added, `npm run models:scout` tests every model it lists.
- Cloudflare's 10,000 Neurons a day are a small allowance (roughly 20 to 40 IMPEX requests on a 70B model); the ledger
  learns its real limits from the replies, as for every provider.
