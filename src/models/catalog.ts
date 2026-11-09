import type { CatalogEntry, ProviderId } from "./types.ts";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

// Adding a model = adding one entry. Prices are USD per million tokens.
export const CATALOG: readonly CatalogEntry[] = Object.freeze([
  {
    provider: "anthropic",
    id: "claude-opus-5-5",
    maxOutputTokens: 128_000,
    priceUsdPerMTok: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    pricesCheckedOn: "2026-11-09",
  },
  {
    // Chosen from Groq's live model list on 2026-11-09 (see docs/decisions/0002).
    // Free tier: recorded as $0; rate limits apply.
    provider: "groq",
    id: "openai/gpt-oss-120b",
    maxOutputTokens: 65_536,
    priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricesCheckedOn: "2026-11-09",
  },
]);

export function findModel(provider: ProviderId, id: string): CatalogEntry | undefined {
  return CATALOG.find((m) => m.provider === provider && m.id === id);
}

export function modelIds(provider: ProviderId): string[] {
  return CATALOG.filter((m) => m.provider === provider).map((m) => m.id);
}
