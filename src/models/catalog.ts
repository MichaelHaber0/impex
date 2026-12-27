import { CLAUDE_HELPERS, CLAUDE_PRICES_CHECKED } from "../config/paid.ts";
import type { CatalogEntry, ProviderId } from "./types.ts";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

/** Task complexity tier for model selection. Simple = factual/lookup, Normal = planning/coding, Complex = multi-step reasoning/architecting. */
export type TaskComplexity = "simple" | "normal" | "complex";

/**
 * Credit-aware choice with task-complexity awareness (ADR-0015 + ADR-XXXX).
 * `left` is the share of today's budget still unspent (1 = untouched).
 * `complexity` shifts the tier up/down: simple prefers cheaper, complex prefers better.
 * Returns the Claude model and effort to use, or undefined when free models only.
 */
export function autoTier(left: number, complexity: TaskComplexity = "normal"): { model: string; effort: "low" | "medium" } | undefined {
  // Shift the threshold based on complexity: simple drops one tier, complex holds higher tier longer
  const adjustedLeft = complexity === "simple" ? left - 0.2 : complexity === "complex" ? left + 0.2 : left;
  const clamped = Math.min(1, Math.max(0, adjustedLeft));
  
  if (clamped >= 0.6) return { model: "claude-opus-5-5", effort: "medium" };
  if (clamped >= 0.3) return { model: "claude-sonnet-5-5", effort: "medium" };
  if (clamped >= 0.1) return { model: "claude-haiku-5-5", effort: "low" };
  return undefined;
}
// Adding a model = adding one entry. Prices are USD per million tokens.
export const CATALOG: readonly CatalogEntry[] = Object.freeze([
  {
    provider: "anthropic",
    id: "claude-opus-5-5",
    vision: true,
    maxOutputTokens: 128_000,
    priceUsdPerMTok: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    pricesCheckedOn: "2026-11-09",
  },
  {
    // Cheaper Claude tiers, selectable with IMPEX_CLAUDE_MODEL (Opus 5.5 stays the default).
    // Cache writes are 1.25x input (5-minute TTL), cache reads 0.1x input.
    provider: "anthropic",
    id: "claude-sonnet-5-5",
    vision: true,
    maxOutputTokens: 128_000,
    priceUsdPerMTok: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
    pricesCheckedOn: "2026-11-09",
  },
  {
    provider: "anthropic",
    id: "claude-haiku-5-5",
    vision: true,
    maxOutputTokens: 128_000,
    priceUsdPerMTok: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    longPrompt: { aboveTokens: 100_000, priceUsdPerMTok: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } },
    serverFallback: false, // Haiku 5.5 has no server-side refusal fallback
    pricesCheckedOn: "2026-11-09",
  },
  // The two paid models Michael allowed (ADR-0401). They are never in the router's rotation: only the paid lane
  // (models/paid/) calls them, through its gate. No server-side fallback: it would bill a second model for one call.
  ...Object.values(CLAUDE_HELPERS).map((h): CatalogEntry => ({
    provider: "anthropic", id: h.id, vision: true, maxOutputTokens: 128_000, priceUsdPerMTok: h.price, serverFallback: false, pricesCheckedOn: CLAUDE_PRICES_CHECKED,
  })),
  {
    // Groq's free chat models (console.groq.com/docs/rate-limits and the live /models list, 2026-11-09).
    // Each has its own free allowance: 30 requests/min, 1,000 requests/day, 8,000 tokens/min, 200,000 tokens/day.
    // Recorded as $0. When one is rate-limited the router moves to the next (ADR-0015).
    provider: "groq",
    id: "openai/gpt-oss-120b",
    maxOutputTokens: 65_536,
    priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricesCheckedOn: "2026-11-09",
  },
  {
    provider: "groq",
    id: "qwen/qwen3.8-27b",
    vision: true, // console.groq.com/docs/vision, read 2026-12-27
    maxOutputTokens: 16_384,
    priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricesCheckedOn: "2026-11-09",
  },
  {
    provider: "groq",
    id: "openai/gpt-oss-20b",
    maxOutputTokens: 65_536,
    priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricesCheckedOn: "2026-11-09",
  },
]);

/** A model that costs nothing per token (Groq's free tier). */
export function isFree(entry: CatalogEntry): boolean {
  const p = entry.priceUsdPerMTok;
  return p.input === 0 && p.output === 0 && p.cacheRead === 0 && p.cacheWrite === 0;
}

export function freeModels(provider: ProviderId): CatalogEntry[] {
  return CATALOG.filter((m) => m.provider === provider && isFree(m));
}

/** IMPEX_CLAUDE_MODEL / IMPEX_CLAUDE_EFFORT value that lets IMPEX choose by remaining credit. */
export const AUTO = "auto";

export function findModel(provider: ProviderId, id: string): CatalogEntry | undefined {
  return CATALOG.find((m) => m.provider === provider && m.id === id);
}

export function modelIds(provider: ProviderId): string[] {
  return CATALOG.filter((m) => m.provider === provider).map((m) => m.id);
}
