import type { Effort } from "../config/index.ts";
import type { ErrorKind } from "./errors.ts";

export type ProviderId = "anthropic" | "groq";
export type StopReason = "end" | "max_tokens" | "refusal" | "tool_use";

/** A tool the model may call. `inputSchema` is JSON Schema (object). */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown; // parsed JSON; a raw string when the model produced invalid JSON
}

export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  text: string;
  // Raw provider content, replayed unchanged to the same provider (keeps Claude's
  // thinking blocks intact; history is append-only).
  native?: { provider: ProviderId; content: unknown };
  toolCalls?: ToolCall[]; // assistant: tools it asked to run
  toolCallId?: string; // tool: which call this result answers
  isError?: boolean; // tool: the call failed
  internal?: boolean; // user: written by IMPEX itself (e.g. the verifier), not by Michael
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
  /** Prices for prompts (input + cache read + cache write) above `aboveTokens`, e.g. Haiku 5.5 over 100K. */
  longPrompt?: { aboveTokens: number; priceUsdPerMTok: { input: number; output: number; cacheRead: number; cacheWrite: number } };
  /** Claude: whether the model accepts the server-side refusal fallback (`fallbacks: "default"`). Default true. */
  serverFallback?: boolean;
  pricesCheckedOn: string; // ISO date
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  sessionId: string;
  signal?: AbortSignal; // user cancellation
  onlyProvider?: ProviderId; // CLI /use override
  tools?: ToolSpec[];
  /** Told when the router pauses for a provider's rate limit. */
  onWait?: (provider: ProviderId, ms: number) => void;
}

export interface AdapterRequest {
  model: CatalogEntry;
  system: string;
  messages: ChatMessage[];
  maxTokens: number; // already clamped to model.maxOutputTokens
  signal: AbortSignal; // user signal combined with the timeout
  tools?: ToolSpec[];
  /** Reasoning effort for this call (credit-aware policy); adapters fall back to their configured default. */
  effort?: Effort;
}

export interface AdapterResult {
  text: string;
  model: string; // model that served; may differ after server-side refusal fallback
  stopReason: StopReason;
  tokens: TokenCounts;
  native: unknown;
  warnings?: string[]; // non-fatal oddities; the router logs each at warn
  toolCalls?: ToolCall[];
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
