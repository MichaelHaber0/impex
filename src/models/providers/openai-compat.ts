// A third provider slot for any OpenAI-compatible chat API (ADR-0020): Gemini's OpenAI endpoint, OpenRouter,
// Cerebras, Mistral, OpenAI itself, or a local Ollama. Plain fetch, no SDK, so no new dependency.
// Configured entirely from .env (IMPEX_CUSTOM_*); the router treats it like any other provider.
import { parseRetryAfter, ProviderFailure } from "../errors.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId, StopReason, ToolCall } from "../types.ts";
import { fitToBudget } from "./fit.ts";
import { parseToolArgs, toolArguments, toolCallName } from "./tool-args.ts";
import { GATEWAY_WORDS, parseCeiling, parseRateHeaders } from "../limits.ts";

export interface OpenAiCompatOptions {
  /** Everything before /chat/completions, e.g. https://openrouter.ai/api/v1 or http://localhost:11434/v1 */
  baseUrl: string;
  apiKey?: string;
  fetch?: typeof globalThis.fetch;
  /** Send only the newest history that fits. */
  maxHistoryChars?: number;
  /** Which provider slot this endpoint fills (default "custom"). */
  id?: ProviderId;
  /** Disable parallel tool calls (required by some providers like OVHcloud). Default: true. */
  parallelToolCalls?: boolean;
  /** Ask for the answer in pieces, so that a model at work can be told from one that hangs (ADR-0370). Default: false. */
  stream?: boolean;
}

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
interface WireMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | Part[] | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
}

const STOP: Record<string, StopReason> = { stop: "end", length: "max_tokens", content_filter: "refusal", tool_calls: "tool_use", function_call: "tool_use" };
const BAD_TOOL_CALL = /tool_use_failed|failed to (parse|call) (a )?(tool|function)|tool call validation failed|malformed function call|thought_signature/i;
const FREE_LIMIT = /free[_ ]limit|retry after \d/i;
const OUT_OF_CREDIT = /insufficient[_ ]quota|credit balance|billing|payment required/i;

/** Refused for its size with the status of a bad request: a context window, or a stated ceiling of characters or tools (E-1544). */
const tooLong400 = (status: number, message: string) =>
  (status === 400 && /context length|context window|too many tokens|reduce the length|maximum.{0,20}tokens/i.test(message)) || ((status === 400 || status === 422) && parseCeiling(message) !== undefined);

/** The quota facts inside an error's details (Google: quotaId, quotaValue, retryDelay), as `"name": "value"` text. */
function quotaDetails(err: unknown): string {
  if (typeof err !== "object" || err === null) return "";
  const facts: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || facts.length >= 6 || typeof v !== "object" || v === null) return;
    for (const [k, x] of Object.entries(v)) {
      if (["quotaId", "quotaValue", "retryDelay"].includes(k) && (typeof x === "string" || typeof x === "number")) facts.push(`"${k}": "${String(x).slice(0, 120)}"`);
      else walk(x, depth + 1);
    }
  };
  walk((err as { details?: unknown }).details, 0);
  return facts.length ? ` (${facts.join(", ")})` : "";
}

/**
 * What the model's own host said, when a gateway passes only "Provider returned error" on and keeps the reason in
 * `metadata.raw` (OpenRouter and gateways built on it, read live 2026-12-22): without it a request that is too long, a
 * missing feature and a broken history all read the same (E-1288).
 */
function upstreamWords(err: unknown): string {
  const raw = (err as { metadata?: { raw?: unknown } } | null | undefined)?.metadata?.raw;
  if (typeof raw !== "string" || !raw.trim()) return "";
  let said = raw;
  try {
    const inner = JSON.parse(raw) as { error?: { message?: unknown } | string; message?: unknown } | null;
    const m = typeof inner?.error === "string" ? inner.error : inner?.error?.message ?? inner?.message;
    if (typeof m === "string" && m.trim()) said = m;
  } catch { /* plain words */ }
  return `: ${said.replace(/\s+/g, " ").trim().slice(0, 300)}`;
}

const imageParts = (m: ChatMessage): Part[] => (m.images ?? []).map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } }));

/** Neutral history as OpenAI chat messages. A tool result cannot carry a picture there, so its pictures follow in a user turn. */
export function toWire(system: string, messages: ChatMessage[], gemini = false): WireMessage[] {
  const out: WireMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: m.toolCallId ?? "", content: m.text });
      if (m.images?.length) out.push({ role: "user", content: [{ type: "text", text: "(The picture returned by the tool call above.)" }, ...imageParts(m)] });
    } else if (m.role === "assistant") {
      out.push(m.toolCalls?.length
        ? {
            role: "assistant", content: m.text || null,
            tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: toolArguments(c.input) }, ...(gemini ? { extra_content: (c.extra as object | undefined) ?? { google: { thought_signature: "skip_thought_signature_validator" } } } : {}) })),
          }
        : { role: "assistant", content: m.text });
    } else {
      out.push({ role: "user", content: m.images?.length ? [{ type: "text", text: m.text || "(image)" }, ...imageParts(m)] : m.text });
    }
  }
  return out;
}

interface WireResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    error?: { message?: unknown; code?: unknown; type?: unknown };
    message?: { content?: string | Array<{ text?: string }> | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: unknown }; extra_content?: unknown }> };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  error?: { message?: unknown; code?: unknown; type?: unknown } | string;
}

/** Whether this request names a reasoning effort: only models known to think take one, and LLM7 refuses it for its gpt-oss (HTTP 400, seen live, E-1363). */
const sendsEffort = (provider: ProviderId, req: AdapterRequest): boolean => Boolean(req.effort) && provider !== "llm7" && /gpt-oss|gemini-(2\.5|3)|qwen3|deepseek-r|magistral|o\d/i.test(req.model.id) && !/lite|tts|image/i.test(req.model.id);
const NO_EFFORT = /reasoning(?:[_ ]effort)?\b[^.]{0,80}\bnot\b[^.]{0,20}\bsupport|\bnot support\w*\b[^.]{0,40}\breasoning/i;
const NO_STREAM = /\bstream(?:ing|_options)?\b/i;

type WireCall = NonNullable<NonNullable<NonNullable<WireResponse["choices"]>[number]["message"]>["tool_calls"]>[number];
/** One piece of a streamed answer: like an answer, with `delta` where that has `message`. */
interface WirePiece extends Omit<WireResponse, "choices"> {
  choices?: Array<{
    finish_reason?: string | null;
    error?: { message?: unknown; code?: unknown; type?: unknown };
    delta?: { content?: string | null; reasoning?: unknown; reasoning_content?: unknown; reasoning_details?: unknown[]; tool_calls?: Array<WireCall & { index?: number }> };
  }>;
}

const brokeOff = (why: string) => new ProviderFailure(why, { transport: "connection" });

/**
 * A streamed answer (server-sent events) put together into the answer it would have been whole. Each piece the model
 * writes, its thinking too, is a sign of life; a gateway's comment lines ("still processing") are not: they also come from
 * a model that never answers. An answer that ends without saying that it is done broke off, and is a failed connection.
 */
async function readPieces(res: Response, alive: () => void): Promise<{ data: WireResponse; raw: string }> {
  const data: WireResponse = {};
  const calls: Array<{ index: number | undefined; call: WireCall }> = [];
  let choice: NonNullable<WireResponse["choices"]>[number] | undefined;
  let text = "";
  let raw = "";
  let done = false;

  const addCall = (part: WireCall & { index?: number }) => {
    // Which call a piece belongs to: its number; where a gateway gives none, or one number to every call, its id or name.
    const same = (c: (typeof calls)[number]) =>
      c.index === part.index && (!part.id || !c.call.id || c.call.id === part.id) && (!part.function?.name || !c.call.function?.name || c.call.function.name === part.function.name);
    let call = calls.findLast(same)?.call;
    if (!call) calls.push({ index: part.index, call: (call = { function: {} }) });
    if (part.id) call.id ??= part.id;
    if (part.extra_content) call.extra_content = part.extra_content;
    const f = call.function!;
    if (part.function?.name) f.name ??= part.function.name;
    const args = part.function?.arguments;
    if (typeof args === "string") f.arguments = (typeof f.arguments === "string" ? f.arguments : "") + args;
    else if (args !== undefined && args !== null) f.arguments = args;
  };
  const read = (line: string) => {
    if (!line.startsWith("data:")) return; // a comment, an event's name, the blank line between two
    const said = line.slice(5).trim();
    if (!said) return;
    if (said === "[DONE]") { done = true; return; }
    let piece: WirePiece;
    try { piece = JSON.parse(said) as WirePiece; } catch { throw brokeOff("a piece of the answer could not be read"); }
    if (piece.model) data.model = piece.model;
    if (piece.usage) data.usage = piece.usage;
    if (piece.error) data.error = piece.error;
    const c = piece.choices?.[0];
    if (!c) return;
    choice ??= {};
    if (c.finish_reason) choice.finish_reason = c.finish_reason;
    if (c.error) choice.error = c.error;
    const d = c.delta ?? {};
    if (typeof d.content === "string") text += d.content;
    for (const part of d.tool_calls ?? []) addCall(part);
    if (d.content || d.reasoning || d.reasoning_content || d.reasoning_details?.length || d.tool_calls?.length) alive();
  };

  const over = () => done || data.error || choice?.error;
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    const more = decoder.decode(bytes, { stream: true });
    if (raw.length < 1000) raw += more.slice(0, 1000);
    const lines = (rest + more).split("\n");
    rest = lines.pop()!;
    for (const line of lines) read(line);
    if (over()) break; // leaving the loop lets the connection go
  }
  if (!over()) read(rest + decoder.decode());
  if (!over() && !choice?.finish_reason) throw brokeOff("the answer broke off while it was being written");
  if (choice) data.choices = [{ ...choice, message: { content: text, ...(calls.length ? { tool_calls: calls.map((c) => c.call) } : {}) } }];
  return { data, raw };
}

export class OpenAiCompatProvider implements ProviderAdapter {
  readonly id: ProviderId;
  private readonly url: string;
  private readonly apiKey: string | undefined;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly maxHistoryChars: number;
  readonly maxRequestChars: number;
  private readonly tokenParam: "max_tokens" | "max_completion_tokens";
  private readonly parallelToolCalls: boolean;
  readonly streams: boolean;

  constructor(opts: OpenAiCompatOptions) {
    this.id = opts.id ?? "custom";
    const base = opts.baseUrl.replace(/\/+$/, "");
    this.url = `${base}/chat/completions`;
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.maxHistoryChars = opts.maxHistoryChars ?? 200_000;
    this.maxRequestChars = this.maxHistoryChars;
    this.parallelToolCalls = opts.parallelToolCalls ?? true;
    this.streams = opts.stream ?? false;
    // OpenAI's own newer models reject max_tokens; everyone else still expects it.
    this.tokenParam = /(^|\.)openai\.com$/i.test(new URL(base).hostname) ? "max_completion_tokens" : "max_tokens";
  }

  /** Models that refused a request because it named a reasoning effort (E-1283): asked without one from then on. */
  private readonly noEffort = new Set<string>();
  /** Models that refused to answer in pieces: asked for the whole answer from then on. */
  private readonly noStream = new Set<string>();

  /**
   * One request, and when the model refuses it only for something IMPEX added, the same request without that: a
   * reasoning effort (E-1283, seen live on LLM7 and OVH) or an answer in pieces. The model works, and was benched for an
   * hour for an option it does not know.
   */
  async complete(req: AdapterRequest): Promise<AdapterResult> {
    const id = req.model.id;
    for (;;) {
      const asked = (this.noEffort.has(id) ? { ...req, effort: undefined } : req) as AdapterRequest;
      const stream = this.streams && !this.noStream.has(id);
      try {
        return await this.send(asked, stream);
      } catch (e) {
        if (req.signal.aborted || !(e instanceof ProviderFailure) || e.status !== 400) throw e;
        if (sendsEffort(this.id, asked) && NO_EFFORT.test(e.message)) this.noEffort.add(id);
        else if (stream && NO_STREAM.test(e.message)) this.noStream.add(id);
        else throw e;
      }
    }
  }

  private async send(req: AdapterRequest, stream: boolean): Promise<AdapterResult> {
    // Fitted to what this model takes: its provider's ceiling, or less when the ledger learned a smaller allowance (ADR-0028).
    const fitted = fitToBudget(req.system, req.messages, req.tools, Math.min(this.maxHistoryChars, req.budgetChars ?? Infinity));
    const body = {
      model: req.model.id,
      // Thinking models get a reasoning budget: hard tasks think more, quick ones answer fast (ADR-0061).
      ...(sendsEffort(this.id, req) ? { reasoning_effort: req.effort === "low" ? "low" : req.effort === "medium" ? "medium" : "high" } : {}),
      messages: toWire(req.system, fitted.messages, /generativelanguage.googleapis/.test(this.url)),
      [this.tokenParam]: req.maxTokens,
      ...(fitted.tools.length
        ? { tools: fitted.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })), ...(this.parallelToolCalls ? { parallel_tool_calls: true } : {}) }
        : {}),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    };
    let res: Response;
    try {
      res = await this.fetchFn(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal: req.signal,
      });
    } catch (e) {
      const aborted = req.signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"));
      throw new ProviderFailure(e instanceof Error ? e.message : String(e), { transport: aborted ? "abort" : "connection" }, { cause: e });
    }
    // The answer can still break off while its body arrives (a reset connection, a proxy giving up). That is a failed
    // connection like any other, so the next model is asked, instead of an error nobody classifies (E-60).
    let raw: string;
    let data: WireResponse;
    try {
      if (stream && res.ok && res.body && /event-stream/i.test(res.headers.get("content-type") ?? "")) {
        ({ data, raw } = await readPieces(res, () => req.alive?.()));
      } else {
        raw = await res.text();
        try { data = JSON.parse(raw) as WireResponse; } catch { data = {}; }
      }
    } catch (e) {
      if (e instanceof ProviderFailure) throw e;
      const aborted = req.signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"));
      throw new ProviderFailure(e instanceof Error ? e.message : String(e), { transport: aborted ? "abort" : "connection" }, { cause: e });
    }
    const rate = parseRateHeaders(res.headers);
    // Google's OpenAI-compatible endpoint answers an error as a one-element list.
    if (Array.isArray(data)) data = (data[0] ?? {}) as WireResponse;
    if (typeof data !== "object" || data === null) data = {}; // `null`, a bare string or number: no answer
    // A gateway that already answered 200 reports a failure further up inside the body: `error` at the top, or on the
    // choice with finish_reason "error" (OpenRouter and gateways built like it: "Mid-stream errors" in its docs).
    const first = data.choices?.[0];
    const inChoice = first?.error ?? (first?.finish_reason === "error" ? { message: "the provider ended the reply with an error" } : undefined);
    if (!res.ok || data.error || inChoice) {
      const err = data.error ?? inChoice;
      let message = (typeof err === "string" ? err : typeof err?.message === "string" ? err.message : "") || raw.slice(0, 300) || `HTTP ${res.status}`;
      // A refusal's words often say only "quota exceeded"; which allowance and how big it is are in the details
      // (Gemini's QuotaFailure and RetryInfo). They go along so the ledger can read them (E-05).
      const code = typeof err === "object" && err ? `${String(err.code ?? "")} ${String(err.type ?? "")}` : "";
      // Said with a 200: the status is the code in the body (429, 402, 502 ...), so a used-up allowance or a provider
      // that is down is handled as one, not as a bad request (E-62). No usable code: an error on a choice is the
      // upstream's failure (502), anything else stays a refused request.
      const bodyCode = typeof err === "object" && err ? Number(err.code) : NaN;
      const said = Number.isInteger(bodyCode) && bodyCode >= 400 && bodyCode <= 599 ? bodyCode : inChoice && !data.error ? 502 : 400;
      const got = res.ok ? said : res.status;
      if (GATEWAY_WORDS.test(message)) message += upstreamWords(err);
      if (got === 429) message += quotaDetails(err);
      // A free tier that is used up for now is a rate limit, whatever status it comes with (Pollinations answers 402 FREE_LIMIT).
      const status = got === 402 && FREE_LIMIT.test(`${code} ${message}`) ? 429 : tooLong400(got, message) ? 413 : got;
      const retryAfterMs = parseRetryAfter(res.headers, Date.now());
      throw new ProviderFailure(message, {
        status,
        sentChars: fitted.chars,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        ...(rate ? { rate } : {}),
        ...(status === 402 || (status !== 429 && OUT_OF_CREDIT.test(`${code} ${message}`)) ? { billing: true } : {}),
        ...(status === 400 && BAD_TOOL_CALL.test(`${code} ${message}`) ? { badOutput: true } : {}),
      });
    }
    // 200, and no answer in it at all (an HTML page from a proxy, `{}`, an empty list of choices): the endpoint is
    // broken right now. Without this it was handed on as an empty reply from a healthy model (E-62).
    if (!first) throw new ProviderFailure(`no reply in the provider's answer (HTTP ${res.status}): ${raw.slice(0, 120) || "empty body"}`, { status: 502, sentChars: fitted.chars, ...(rate ? { rate } : {}) });
    const choice = first;
    const content = choice?.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p.text ?? "").join("") : "";
    const toolCalls: ToolCall[] = (choice?.message?.tool_calls ?? [])
      .filter((c) => c.function?.name)
      .map((c, i) => ({ id: c.id || `call_${Date.now().toString(36)}_${i}`, name: toolCallName(c.function!.name!), input: parseToolArgs(c.function!.arguments), ...(c.extra_content ? { extra: c.extra_content } : {}) }));
    const finish = String(choice?.finish_reason ?? "stop");
    // Gemini ends a turn with "function_call_filter: MALFORMED_FUNCTION_CALL" and nothing else when it wrote a tool call
    // it could not finish. That is a failed call, not an empty answer: the next model gets the request (audit B-20).
    if (!toolCalls.length && !text.trim() && /MALFORMED_FUNCTION_CALL/i.test(finish)) {
      throw new ProviderFailure(`malformed function call (${finish})`, { status: 400, sentChars: fitted.chars, badOutput: true, ...(rate ? { rate } : {}) });
    }
    const stopReason: StopReason = toolCalls.length ? "tool_use" : STOP[finish] ?? "end";
    const cached = data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return {
      ...(toolCalls.length ? { toolCalls } : {}),
      text,
      model: data.model ?? req.model.id,
      stopReason,
      ...(STOP[finish] || toolCalls.length ? {} : { warnings: [`unmapped finish_reason "${finish}" treated as end`] }),
      tokens: { input: Math.max(0, (data.usage?.prompt_tokens ?? 0) - cached), output: data.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0 },
      native: choice?.message ?? null,
      sentChars: fitted.chars,
      ...(rate ? { rate } : {}),
    };
  }
}




