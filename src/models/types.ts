import type { ErrorKind } from "./errors.ts";

export type ProviderId = "anthropic" | "groq";
export type StopReason = "end" | "max_tokens" | "refusal";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  // Raw provider content, replayed unchanged to the same provider (keeps Claude's
  // thinking blocks intact; history is append-only).
  native?: { provider: ProviderId; content: unknown };
}

export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CatalogEntry {
  provider: ProviderId;
  id: string;
  maxOutputTokens: number;
  priceUsdPerMTok: { input: number; output: number; cacheRead: number; cacheWrite: number };
  pricesCheckedOn: string; // ISO date
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  sessionId: string;
  signal?: AbortSignal; // user cancellation
  onlyProvider?: ProviderId; // CLI /use override
}

export interface AdapterRequest {
  model: CatalogEntry;
  system: string;
  messages: ChatMessage[];
  maxTokens: number; // already clamped to model.maxOutputTokens
  signal: AbortSignal; // user signal combined with the timeout
}

export interface AdapterResult {
  text: string;
  model: string; // model that served; may differ after server-side refusal fallback
  stopReason: StopReason;
  tokens: TokenCounts;
  native: unknown;
  warnings?: string[]; // non-fatal oddities; the router logs each at warn
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  complete(req: AdapterRequest): Promise<AdapterResult>;
}

export interface Attempt {
  provider: ProviderId;
  model: string;
  outcome: "ok" | "failed" | "skipped";
  errorKind?: ErrorKind;
  detail?: string; // redacted, human-readable
  latencyMs: number;
}

export interface ModelResponse extends AdapterResult {
  provider: ProviderId;
  costUsd: number;
  priceEstimated: boolean;
  latencyMs: number;
  attempts: Attempt[]; // every attempt in order, including the successful one
}
