export type ProviderId = "anthropic" | "groq";

export interface CatalogEntry {
  provider: ProviderId;
  id: string;
  maxOutputTokens: number;
  priceUsdPerMTok: { input: number; output: number; cacheRead: number; cacheWrite: number };
  pricesCheckedOn: string; // ISO date
}
