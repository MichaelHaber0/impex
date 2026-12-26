# Zero-cost policy for the public platform

The platform's operating budget is **$0.00**. It is not a setting: no code path in `src/public/` can choose a model with a price above zero, and the owner has no override. (The owner agent's own budget, `IMPEX_DAILY_BUDGET_USD`, is separate.)

## What a public model call must pass (`src/public/model-gate.ts`)

1. The model's price is known and is exactly 0 for input and output. Unknown price → refused.
2. The provider has an entry in the owner's reviewed file with `endUsers: "allowed"`. "unreviewed" (the default for every provider) or "forbidden" → refused.
3. For a private request: `trainsOnPrompts: false`. `"unknown"` counts as yes → refused.
4. The operator has not switched AI off or disabled that provider, and the provider's circuit breaker is closed.
5. Atomic reservation, all or nothing: the user's daily requests and tokens, and the provider ACCOUNT's daily requests and tokens (kept at 90% of what the file says). Many models on one account share one pool.

If nothing passes, the user gets a plain answer ("You've used up today's free allowance. It resets in 3 hours.", "My AI is paused right now."), the message stays saved, and a background task is retried later. Nothing falls back to a paid model.

## The reviewed provider file (`IMPEX_PUBLIC_PROVIDERS`)

Root-owned JSON, outside the app folder:

```json
{
  "providers": [
    { "provider": "groq", "endUsers": "allowed", "reviewedOn": "YYYY-MM-DD", "source": "https://console.groq.com/docs/legal/services-agreement",
      "trainsOnPrompts": "unknown", "pool": { "requestsPerDay": 1000, "tokensPerDay": 200000 } }
  ],
  "models": []
}
```

Fill it only after reading the provider's current terms for free-tier use by end users of a multi-user app. As of 2026-12-02 no provider has been reviewed for this: the scout's `TERMS` table (src/models/scout.ts) covers Michael's own use, not serving the public. Known notes: Gemini's unpaid quota and Mistral's Experiment plan may use prompts for training; OpenRouter's and Kilo's free hosts may log prompts; NVIDIA's API trial is evaluation-only (never allowed).

## Other costs

- Verification email goes through the billing broker (Brevo free plan, provider-side spending stop) — unchanged, see public-impex.md.
- No SMS, voice, WhatsApp sending, paid storage or paid compute exist in the platform.
- Oracle: Always Free only. Never upgrade the account; check the console for any paid resource before each deployment.
