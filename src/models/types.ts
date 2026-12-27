import type { Effort } from "../config/index.ts";
import type { ErrorKind } from "./errors.ts";

import type { RateInfo } from "./limits.ts";

export type ProviderId =
  | "anthropic" | "groq" | "custom" | "gemini" | "cerebras" | "mistral" | "openrouter" | "nvidia" | "ollama"
  // Open endpoints that need no key (ADR-0028): the last resort when every keyed model is resting.
  | "ovh" | "llm7" | "pollinations" | "kilo"
  // Keyed free tiers added 2026-12-09 (ADR-0160).
  | "cloudflare" | "zai"
  // Added 2026-12-09 (ADR-0175): OpenCode Zen (keyless, its -free models), MegaNova and Requesty (free-quota keys), AI Horde (anonymous, text only).
  | "zen" | "meganova" | "requesty" | "horde"
  // Keyed free tiers without a card, added 2026-12-26 (ADR-0415).
  | "vaaya" | "orcarouter" | "zro"
  // The owner's own model server: open models on a free Oracle Arm machine (ADR-0416).
  | "modelhost";

/** A picture the model can look at (a screenshot, something Michael attached). `data` is base64. */
export interface ImagePart {
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  data: string;
}
export type StopReason = "end" | "max_tokens" | "refusal" | "tool_use";

/** A tool the model may call. `inputSchema` is JSON Schema (object). */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The tool's own form for a small window (ADR-0384); a function, so what counts a request's characters passes it by. */
  brief?: () => ToolSpec;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown; // parsed JSON; a raw string when the model produced invalid JSON
  /** Provider data that must go back with the call next turn (Gemini's thought signature). */
  extra?: unknown;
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
  actionAttempted?: boolean; // tool: a non-replayable action was sent to its executor, or any action was cut short while it ran
  untrusted?: boolean; // tool: external output that affected this task's approval rules; a compaction summary: it condensed such output (audit E-31); a user message: not Michael's, but a text handed over after outside text was read (ADR-0377)
  /** tool: Michael's private business data (mail, contacts, customer records); a compaction summary: it condensed
   *  such data. Every model request that carries it goes only to providers that do not train on it (S-02). */
  privateData?: boolean;
  continuation?: boolean; // user: this turn carries on the preceding task
  rehearsal?: boolean; // user: he wanted to see first what would be done (ADR-0438); what goes on with this task does nothing either
  internal?: boolean; // user: written by IMPEX itself (e.g. the verifier), not by Michael
  /** user: IMPEX wrote this message to start a run nobody watches (a goal's session with its notes): the request in it, which alone is his (E-1497). */
  request?: string;
  /**
   * The email addresses a compaction summary's part could trace, carried on whole (E-256, ADR-0280); on a tool result those
   * his yes to that call covered, so that he is asked about one only once in a conversation (E-1487).
   */
  addresses?: string[];
  /** When it was said (ISO), for the times shown in the chat. Older messages have none. */
  at?: string;
  /** user / tool: pictures for models that can see. Never saved with the session (ADR-0020). */
  images?: ImagePart[];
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
  /** The model accepts images. Default false. */
  vision?: boolean;
  /** How long one call to this model may take before the next model is tried (default: IMPEX_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Runs on slow hardware of the owner's own (ADR-0416): one call may take this long. Asked last, or by name, never under a short limit. */
  patientMs?: number;
  /** Found in the provider's own model list at start-up, not in the catalog. */
  discovered?: boolean;
  /** His own endpoint, which he says keeps what it is sent private (IMPEX_CUSTOM_PRIVATE, E-93): may take his business data. */
  keepsPrivate?: true;
  pricesCheckedOn: string; // ISO date
}

export interface ModelRequest {
  /** How hard to think for this request (ADR-0061); falls back to the global policy. */
  effort?: import("../config/index.ts").Effort;
  /** Michael is waiting on a spoken answer, or only said hello: the fastest free models first (2026-11-19). */
  fast?: boolean;
  /**
   * The small free models last, as for hard work, without asking for more reasoning: who answers, not how long it thinks. For
   * the rest of a task that has already worked (E-950), and for a message a person typed and waits for (E-1521): small models
   * misread a mistyped or half-said message, and made up an answer to a question they did not know.
   */
  strongFirst?: boolean;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  sessionId: string;
  signal?: AbortSignal; // user cancellation
  onlyProvider?: ProviderId; // CLI /use override
  /** Ask this one model of the owner's own model server and no other (ADR-0416): he, or a tool for him, named it. */
  ownModel?: string;
  /** Keep workspace requests off open endpoints and their raw provider diagnostics out of logs. */
  privateWorkspace?: boolean;
  /**
   * Carries Michael's private business data (S-02): only providers whose terms rule out training and human review
   * (`keepsDataPrivate`) are asked. The router also sets it for a request whose messages carry the mark, and for every
   * request made inside a task that has read such data (`private-data.ts`).
   */
  privateData?: boolean;
  /** With `privateData`: also while private routing is switched off, because the user was promised it for this (Dive's "Private", ADR-0393). */
  privateAlways?: boolean;
  /** Work nobody is waiting for (a scheduled job, a goal): half of each small daily allowance is left to Michael's own messages (E-1365). */
  background?: boolean;
  /** With `background`: a scheduled job that repeats often. It stops at three quarters of a free model's day (E-2155). */
  recurring?: boolean;
  /** Use only models whose configured pricing is zero for every token category. */
  freeOnly?: boolean;
  /** The answer is what stands on the picture (E-2226): a model that cannot see would make it up, so none is asked. */
  mustSee?: boolean;
  /** Upper bound on how long this request may wait for provider quotas to reset. */
  maxRateLimitWaitMs?: number;
  /** Called outside adapter error handling, immediately before each attempt, including retries and fallback. */
  beforeAttempt?: () => void;
  /** Report provider usage even if the router discards the response and retries. */
  onAttemptUsage?: (tokens: TokenCounts, costUsd: number) => void;
  /** What the call is for. "code": the free models known to be strong at software work are tried first (ADR-0033).
   * "deepcode" (Deep code, 2026-11-26): the strongest coding models first, strength before speed. */
  task?: "code" | "deepcode";
  /** The kind of task this call belongs to (ADR-0252): lets the router prefer the free models that finished such tasks before. */
  category?: string;
  /** For "code": how well each model did on past coding tasks (provider/model -> score), higher first. */
  codeScore?: (key: string) => number;
  tools?: ToolSpec[];
  /**
   * The same request in its small-window form (ADR-0282): a shorter prompt and the least tool list (the tools of the loaded
   * groups, a few basics and load_tools, which can load the rest). The router sends it, with each tool's notes left out,
   * to a model whose allowance per minute cannot hold the request's fixed part (free Groq: 8,000 tokens a minute). It
   * must say the same rules as the full form; only what to leave out is the caller's choice.
   */
  compact?: {
    system?: string;
    tools?: ToolSpec[];
    /**
     * Which of `tools` belong to a loaded group, by name, the group used last first (E-1360). When they do not all fit the
     * model, the router sends the newest groups and leaves out the older ones, which load_tools can bring back; `tools`
     * that are in no group are always sent.
     */
    groups?: string[][];
  };
  /**
   * What is left of the task's cost limit, in USD (E-524). A paid model whose worst case for this request (the whole prompt
   * plus the most it may write) is more than this is not asked; free models are never held back by it. Absent: no limit.
   * How hard a request is goes through `effort` and `task`; there is no separate complexity field (it was never read).
   */
  taskBudgetUsd?: number;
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
  /** The most this request should weigh for this model, from what the ledger learned about its allowance (ADR-0028). */
  budgetChars?: number;
  /** Nobody is waiting for this answer (a step of a background job): the model broker lets the model take longer (E-1617). */
  patient?: true;
  /** To be called for every piece of the answer as the model writes it (ADR-0370), so that one at work is not taken for hung. */
  alive?: () => void;
}

export interface AdapterResult {
  text: string;
  model: string; // model that served; may differ after server-side refusal fallback
  stopReason: StopReason;
  tokens: TokenCounts;
  native: unknown;
  warnings?: string[]; // non-fatal oddities; the router logs each at warn
  toolCalls?: ToolCall[];
  /** What the reply's headers said about the model's allowance. */
  rate?: RateInfo;
  /** How many characters the request weighed as sent (prompt, tools and conversation). */
  sentChars?: number;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  /** The most one request to this provider is made to weigh when nothing better is known. */
  readonly maxRequestChars?: number;
  /** What a picture counts against this provider's allowance, in characters of text. */
  readonly pictureChars?: number;
  /** Its answers come in pieces, each told to `alive`: a silence is the model's own, not the wait for a whole answer. */
  readonly streams?: boolean;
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
  /** Set when a model was passed over because of how much of its allowance it has used (ADR-0031): one sentence for Michael. */
  switched?: string;
  /**
   * What the request weighed by part, in characters, before the adapter fitted it (E-419), and which form went out
   * (ADR-0282: "full", "slim" tool descriptions, or the "tiny" small-window form). Sizes only: never content.
   */
  sent?: { form: "full" | "slim" | "tiny"; system: number; tools: number; messages: number };
}
