// The local Ollama through its own chat API (/api/chat), not its OpenAI-compatible one (/v1): only the native API takes
// a context size per request (`options.num_ctx`, docs.ollama.com/api/openai-compatibility: "The OpenAI API does not have a
// way of setting the context size"). Ollama's own default is 4,096 tokens on a computer with under 24 GiB of graphics
// memory, while IMPEX's fixed part (instructions and tool list) is about 51,000 characters, so every step of a task was
// refused as too long (seen on the PC 2026-12-06, E-129). The context asked for is sized to each request, in a few steps
// so the model is not reloaded for every size, and capped by what this computer's memory allows. Plain fetch, no SDK.
import os from "node:os";
import { ProviderFailure } from "../errors.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId, StopReason, ToolCall } from "../types.ts";
import { fitToBudget } from "./fit.ts";
import { parseToolArgs, toolCallName } from "./tool-args.ts";

export interface OllamaOptions {
  /** Ollama's address as configured (OLLAMA_BASE_URL), with or without its OpenAI-compatible `/v1`. */
  baseUrl: string;
  /** The key of an Ollama of the owner's own on another computer, which stands behind a gateway that asks for it (ADR-0416). */
  apiKey?: string;
  fetch?: typeof globalThis.fetch;
  /** Send only the newest history that fits. */
  maxHistoryChars?: number;
  /** The most context, in tokens, IMPEX asks for (IMPEX_OLLAMA_CONTEXT): "auto" decides by this computer's memory; 0 leaves Ollama's own. */
  maxContextTokens?: number | "auto";
  /** This computer's memory in bytes (for tests). */
  totalMemoryBytes?: number;
  id?: ProviderId;
  /**
   * Asked to answer without thinking first (ADR-0416: on two processor cores a small model thinks for minutes before its
   * first word). A model that cannot switch it off thinks all the same.
   */
  noThinking?: boolean;
}

const GIB = 1024 ** 3;
/** The context sizes asked for. Few, so a model loaded at one size takes most requests without a reload. */
const STEPS = [8_192, 16_384, 32_768, 65_536, 131_072, 262_144] as const;
/** Ollama's smallest default: a request that fits in it is left to Ollama's own setting. */
const OLLAMA_DEFAULT = 4_096;
/** Characters per token, on the low side (tool schemas and JSON run short), so a request is not cut by a context that is too small. */
const CHARS_PER_TOKEN = 2.5;
/** What one picture may take in a vision model's context (Ollama counts it in tokens; the text estimate does not see it). */
const IMAGE_TOKENS = 1_600;

/**
 * The most context IMPEX asks for on this computer when IMPEX_OLLAMA_CONTEXT is "auto": 64K tokens from 16 GiB of
 * memory, 32K from 6 GiB (a mail step needs about 21K with room for the reply), and none below that, where Ollama's own
 * setting stays (the 1 GB server: a larger context there would not fit next to IMPEX).
 */
export function autoContextCap(totalMemoryBytes = os.totalmem()): number {
  return totalMemoryBytes >= 16 * GIB ? 65_536 : totalMemoryBytes >= 6 * GIB ? 32_768 : 0;
}

/**
 * The context to ask for: the smallest step that holds the request, its pictures and its reply, at most `cap`; undefined
 * leaves Ollama's own. IMPEX reserves 4,096 tokens for a reply, so in practice a size is always sent (0 turns it off).
 */
export function contextFor(chars: number, maxTokens: number, cap: number, images = 0): number | undefined {
  if (cap <= 0) return undefined;
  const needed = Math.ceil(chars / CHARS_PER_TOKEN) + images * IMAGE_TOKENS + maxTokens + 256;
  if (needed <= OLLAMA_DEFAULT) return undefined;
  return Math.min(STEPS.find((s) => s >= needed) ?? 262_144, cap);
}

/** Ollama on this computer: "auto" can judge only this computer's memory. */
const onThisComputer = (baseUrl: string) => ["127.0.0.1", "localhost", "[::1]"].includes(URL.parse(baseUrl)?.hostname ?? "");

/** `http://127.0.0.1:11434/v1` (or without `/v1`) to its native chat address. */
export function nativeChatUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "")}/api/chat`;
}

interface NativeMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: string[];
  tool_calls?: Array<{ type: "function"; function: { name: string; arguments: Record<string, unknown> } }>;
  tool_name?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** A stored call's arguments as the object Ollama wants; what cannot be read goes as text the model can see. */
function argumentsObject(input: unknown): Record<string, unknown> {
  const parsed = typeof input === "string" ? parseToolArgs(input) : input;
  if (isObject(parsed)) return parsed;
  if (parsed === undefined || parsed === null) return {};
  return { _invalid_arguments: (typeof input === "string" ? input : JSON.stringify(input)).slice(0, 500) };
}

/** Neutral history as Ollama chat messages. A tool result names its tool (Ollama has no call ids); its pictures follow in a user turn. */
export function toNative(system: string, messages: ChatMessage[]): NativeMessage[] {
  const out: NativeMessage[] = [{ role: "system", content: system }];
  const names = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant") {
      for (const c of m.toolCalls ?? []) names.set(c.id, c.name);
      out.push(m.toolCalls?.length
        ? { role: "assistant", content: m.text, tool_calls: m.toolCalls.map((c) => ({ type: "function" as const, function: { name: c.name, arguments: argumentsObject(c.input) } })) }
        : { role: "assistant", content: m.text });
    } else if (m.role === "tool") {
      const name = names.get(m.toolCallId ?? "");
      out.push({ role: "tool", content: m.text, ...(name ? { tool_name: name } : {}) });
      if (m.images?.length) out.push({ role: "user", content: "(The picture returned by the tool call above.)", images: m.images.map((i) => i.data) });
    } else {
      out.push({ role: "user", content: m.text || (m.images?.length ? "(image)" : ""), ...(m.images?.length ? { images: m.images.map((i) => i.data) } : {}) });
    }
  }
  return out;
}

interface NativeResponse {
  model?: string;
  message?: { content?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown } }> };
  done_reason?: string;
  prompt_eval_count?: number;
  prompt_eval_cached_count?: number;
  eval_count?: number;
  error?: unknown;
}

const STOP: Record<string, StopReason> = { stop: "end", length: "max_tokens" };
/** Ollama's words for a request longer than the context it was given. */
const TOO_LONG = /context length|context window|exceeds the context|too many tokens|input length/i;
/** The model cannot be loaded with this context next to what else runs. Said as a size refusal: a smaller request may fit. */
const NO_MEMORY = /requires more system memory|out of memory|insufficient memory|cudaMalloc failed|unable to allocate/i;

export class OllamaProvider implements ProviderAdapter {
  readonly id: ProviderId;
  readonly maxRequestChars: number;
  private readonly url: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly cap: number;
  private readonly noThinking: boolean;
  private readonly headers: Record<string, string>;

  constructor(opts: OllamaOptions) {
    this.id = opts.id ?? "ollama";
    this.url = nativeChatUrl(opts.baseUrl);
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.headers = { "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) };
    this.maxRequestChars = opts.maxHistoryChars ?? 28_000;
    this.noThinking = opts.noThinking ?? false;
    const max = opts.maxContextTokens ?? "auto";
    // "auto" judges this computer's memory, so an Ollama on another computer keeps its own setting unless a size is set.
    this.cap = max !== "auto" ? max : onThisComputer(opts.baseUrl) ? autoContextCap(opts.totalMemoryBytes) : 0;
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    const fitted = fitToBudget(req.system, req.messages, req.tools, Math.min(this.maxRequestChars, req.budgetChars ?? Infinity));
    const numCtx = contextFor(fitted.chars, req.maxTokens, this.cap, fitted.messages.reduce((n, m) => n + (m.images?.length ?? 0), 0));
    // Thinking stays each model's own default (a model that cannot think refuses `think: true`); gpt-oss takes a level.
    const think = req.effort && /gpt-oss/i.test(req.model.id) ? (req.effort === "low" ? "low" : req.effort === "medium" ? "medium" : "high") : this.noThinking ? false : undefined;
    const body = {
      model: req.model.id,
      messages: toNative(req.system, fitted.messages),
      stream: false,
      // A prompt longer than its context is refused (the router then fits it or says so), never cut silently.
      truncate: false,
      ...(fitted.tools.length ? { tools: fitted.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
      ...(think !== undefined ? { think } : {}),
      options: { num_predict: req.maxTokens, ...(numCtx ? { num_ctx: numCtx } : {}) },
    };
    let res: Response;
    let raw: string;
    try {
      res = await this.fetchFn(this.url, { method: "POST", headers: this.headers, body: JSON.stringify(body), signal: req.signal });
      raw = await res.text();
      // White space and nothing after it: the proxy before the owner's own server dropped the line and called that the end
      // (ADR-0416). The question is asked once more; a model call changes nothing, so twice does no harm.
      if (res.ok && !raw.trim() && !req.signal.aborted) {
        res = await this.fetchFn(this.url, { method: "POST", headers: this.headers, body: JSON.stringify(body), signal: req.signal });
        raw = await res.text();
      }
    } catch (e) {
      const aborted = req.signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"));
      throw new ProviderFailure(e instanceof Error ? e.message : String(e), { transport: aborted ? "abort" : "connection" }, { cause: e });
    }
    let data: NativeResponse;
    try {
      const parsed: unknown = JSON.parse(raw);
      data = isObject(parsed) ? (parsed as NativeResponse) : {};
    } catch {
      data = {};
    }
    const said = typeof data.error === "string" ? data.error : isObject(data.error) && typeof data.error.message === "string" ? data.error.message : "";
    if (!res.ok || said) {
      const message = said || raw.slice(0, 300) || `HTTP ${res.status}`;
      // Not enough memory is a size refusal only for the context IMPEX asked for: without one, a shorter request cannot fix
      // it, and it stays the model's failure (independent review of PR #91).
      const noMemory = NO_MEMORY.test(message);
      const status = TOO_LONG.test(message) || (noMemory && numCtx) ? 413 : res.ok ? 500 : res.status;
      const detail = noMemory && numCtx ? `${message} (asked for a context of ${numCtx} tokens)` : message;
      throw new ProviderFailure(detail, { status, sentChars: fitted.chars });
    }
    const msg = data.message;
    if (!msg) throw new ProviderFailure(`no reply in Ollama's answer (HTTP ${res.status}): ${raw.trim().slice(0, 120) || "the answer was cut off before it began"}`, { status: 502, sentChars: fitted.chars });
    const text = typeof msg.content === "string" ? msg.content : "";
    const toolCalls: ToolCall[] = (msg.tool_calls ?? [])
      .filter((c) => c.function?.name)
      .map((c, i) => ({ id: c.id || `call_${Date.now().toString(36)}_${i}`, name: toolCallName(c.function!.name!), input: parseToolArgs(c.function!.arguments) }));
    const finish = String(data.done_reason ?? "stop");
    const cached = data.prompt_eval_cached_count ?? 0;
    return {
      ...(toolCalls.length ? { toolCalls } : {}),
      text,
      model: data.model ?? req.model.id,
      stopReason: toolCalls.length ? "tool_use" : STOP[finish] ?? "end",
      ...(STOP[finish] || toolCalls.length ? {} : { warnings: [`unmapped done_reason "${finish}" treated as end`] }),
      tokens: { input: Math.max(0, (data.prompt_eval_count ?? 0) - cached), output: data.eval_count ?? 0, cacheRead: cached, cacheWrite: 0 },
      native: msg,
      sentChars: fitted.chars,
    };
  }
}
