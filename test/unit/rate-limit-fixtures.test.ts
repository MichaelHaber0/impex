// E-05: rate-limit refusals as the providers themselves write them, fed through the same path a real refusal takes
// (the OpenAI-compatible adapter, then the usage ledger), instead of strings typed for the test.
//
// Each fixture says where its text comes from:
// - "documented": the provider's own documentation shows this body (URL given), retrieved 2026-12-03.
// - "reported": a real body a user posted in the provider's own forum or issue tracker (URL given).
// - "captured": recorded from IMPEX's own traffic. None yet: capturing needs the owner's keys (see ISSUES E-05).
// No body is invented here. Groq documents no body (its wording is tested from development notes in limits.test.ts,
// not a recorded capture); where a provider documents no body (Cerebras: "the 429 message will indicate whether your
// uncached or total token limit was exceeded", wording not shown), there is no fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderFailure } from "../../src/models/errors.ts";
import { createLedger } from "../../src/models/limits.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import type { CatalogEntry } from "../../src/models/types.ts";

// The adapter reads reset times against the real clock, so the test clock is the real one, taken once.
const NOW = Date.now();
const entry = (provider: CatalogEntry["provider"], id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 4096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });

interface Fixture {
  name: string;
  provider: CatalogEntry["provider"];
  origin: "documented" | "reported" | "captured";
  source: string;
  status: number;
  body: string;
  headers?: Record<string, string>;
  /** What IMPEX must make of it: which allowance, its size, and how long the model rests. */
  want: { meter?: string; limit?: number; window: "minute" | "day"; restMs?: number; minRestMs?: number };
}

const geminiDaily = {
  error: {
    code: 429,
    message: "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.",
    status: "RESOURCE_EXHAUSTED",
    details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaDimensions: { model: "gemini-2.5-flash", location: "global" }, quotaValue: "250" }] },
      { "@type": "type.googleapis.com/google.rpc.Help", links: [{ description: "Learn more about Gemini API quotas", url: "https://ai.google.dev/gemini-api/docs/rate-limits" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1s" },
    ],
  },
};

const FIXTURES: Fixture[] = [
  {
    name: "Gemini: free-tier daily request quota (the body's retryDelay of 1s is not the real wait)",
    provider: "gemini", origin: "reported",
    source: "https://discuss.ai.google.dev/t/429-errors-despite-waiting-after-retrydelay/96899 (post 4, 2025-08-06)",
    status: 429, body: JSON.stringify(geminiDaily),
    want: { meter: "rpd", limit: 250, window: "day" },
  },
  {
    // Google's OpenAI-compatible endpoint (the one IMPEX calls) wraps the same error in a one-element array.
    name: "Gemini: the same quota error wrapped in an array",
    provider: "gemini", origin: "reported",
    source: "same body as above, in the list form of the OpenAI-compatible endpoint",
    status: 429, body: JSON.stringify([geminiDaily]),
    want: { meter: "rpd", limit: 250, window: "day" },
  },
  {
    name: "OpenRouter: free-model daily cap; the words say little, the X-RateLimit headers say which and until when",
    provider: "openrouter", origin: "documented",
    source: "https://openrouter.ai/docs/api-reference/limits (Handling 429 errors; X-RateLimit-Reset in ms since the epoch)",
    status: 429, body: JSON.stringify({ error: { code: 429, message: "Rate limit exceeded", metadata: { error_type: "rate_limit_exceeded" } } }),
    headers: { "X-RateLimit-Limit": "50", "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(NOW + 6 * 3_600_000) },
    want: { meter: "rpd", limit: 50, window: "day", restMs: 6 * 3_600_000 },
  },
  {
    // Mistral's error is a top-level object (no `error` key); Retry-After and x-ratelimit-*-req-minute say the rest.
    name: "Mistral: code 1300 rate_limited, per-minute requests",
    provider: "mistral", origin: "documented",
    source: "https://docs.mistral.ai/resources/error-glossary (Error response format; 429 resolution: Retry-After, x-ratelimit-limit-req-minute)",
    status: 429, body: JSON.stringify({ object: "error", message: "Rate limit exceeded", type: "rate_limited", param: null, code: "1300", raw_status_code: 429 }),
    headers: { "retry-after": "20", "x-ratelimit-limit-req-minute": "2", "x-ratelimit-remaining-req-minute": "0" },
    want: { limit: 2, window: "minute", restMs: 20_000 },
  },
];

async function refusal(f: Fixture): Promise<ProviderFailure> {
  const provider = new OpenAiCompatProvider({
    id: f.provider, baseUrl: "https://example.test/v1",
    fetch: (async () => new Response(f.body, { status: f.status, headers: { "content-type": "application/json", ...f.headers } })) as typeof fetch,
  });
  try {
    await provider.complete({ model: entry(f.provider, "m"), system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, signal: new AbortController().signal, budgetChars: 8_000 });
  } catch (e) {
    if (e instanceof ProviderFailure) return e;
    throw e;
  }
  throw new Error("the refusal was not raised");
}

for (const f of FIXTURES) {
  test(`${f.origin} refusal, ${f.name}`, async () => {
    const failure = await refusal(f);
    assert.equal(failure.status, 429, "a rate limit, not a billing or request error");
    assert.equal(failure.billing, false);
    const ledger = createLedger({ now: () => NOW });
    const key = `${f.provider}/m`;
    const rest = ledger.limited(key, { message: failure.message, ...(failure.retryAfterMs !== undefined ? { retryAfterMs: failure.retryAfterMs } : {}), ...(failure.rate ? { rate: failure.rate } : {}) });
    assert.equal(rest.window, f.want.window, "which window ran out");
    if (f.want.restMs !== undefined) assert.ok(Math.abs(rest.ms - f.want.restMs) < 60_000, `rest ${rest.ms} ms, want about ${f.want.restMs}`);
    if (f.want.window === "day") assert.ok(rest.ms >= 30 * 60_000, `a spent day is not retried in ${rest.ms} ms`);
    const learned = ledger.snapshot().find((m) => m.key === key)!.limits;
    if (f.want.meter) assert.equal(learned[f.want.meter as keyof typeof learned], f.want.limit, "the allowance size is learned");
    else if (f.want.limit !== undefined) assert.ok(Object.values(learned).includes(f.want.limit), "the allowance size is learned");
  });
}

