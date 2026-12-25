import type { Effort } from "../../config/index.ts";
import Groq from "groq-sdk";
import { fromSdkError } from "./sdk-errors.ts";
import { fitHistory, fitToBudget } from "./fit.ts";
import { parseRateHeaders } from "../limits.ts";
import { ProviderFailure } from "../errors.ts";
import { parseToolArgs, toolArguments, toolCallName } from "./tool-args.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, StopReason } from "../types.ts";

type MessageParam = Groq.Chat.Completions.ChatCompletionMessageParam;

export type GroqReasoningEffort = "low" | "medium" | "high";
/** IMPEX's effort levels on Groq's three. */
export const GROQ_EFFORT: Record<Effort, GroqReasoningEffort> = { low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" };

export interface GroqProviderOptions {
  apiKey: string;
  timeoutMs: number;
  reasoningEffort?: GroqReasoningEffort; // sent only to reasoning models (gpt-oss)
  fetch?: typeof globalThis.fetch;
  /** Send only the newest history that fits (Groq's free tier allows ~8k tokens/minute). Default 16000 chars. */
  maxHistoryChars?: number;
  /**
   * The most one request may weigh, prompt and tool list included (default 15000 characters, under 6,000 tokens as these models count them:
   * the free models take 7,000 to 8,000 a minute). Older tool results are shortened to stay under it (ADR-0027).
   */
  maxRequestChars?: number;
}

export { fitHistory };

// Groq's request allowance is per day and its token allowance per minute (console.groq.com/docs/rate-limits).
const rateOf = (headers: Headers | undefined) => parseRateHeaders(headers, { requests: "day" });

const STOP: Record<string, StopReason> = { stop: "end", length: "max_tokens", content_filter: "refusal", tool_calls: "tool_use" };

function toParam(m: ChatMessage): MessageParam {
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId ?? "", content: m.text };
  if (m.role === "assistant" && m.toolCalls?.length) {
    return {
      role: "assistant",
      content: m.text || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: toolArguments(c.input) },
      })),
    };
  }
  return { role: m.role, content: m.text };
}

export class GroqProvider implements ProviderAdapter {
  readonly id = "groq" as const;
  private readonly client: Groq;
  private readonly reasoningEffort: GroqReasoningEffort | undefined;
  private readonly maxHistoryChars: number;
  readonly maxRequestChars: number;

  constructor(opts: GroqProviderOptions) {
    this.reasoningEffort = opts.reasoningEffort;
    this.maxHistoryChars = opts.maxHistoryChars ?? 16_000;
    this.maxRequestChars = opts.maxRequestChars ?? 15_000;
    this.client = new Groq({
      apiKey: opts.apiKey,
      maxRetries: 0, // the router owns retries and fallback
      timeout: opts.timeoutMs,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    // The free models have a small allowance per minute: the request is fitted to it, tool list in its short form
    // (ADR-0027). The budget is the one the ledger worked out from this model's own limit, when it knows one (ADR-0028).
    const fitted = fitToBudget(req.system, req.messages, req.tools, req.budgetChars ?? this.maxRequestChars, this.maxHistoryChars);
    const offered = fitted.tools;
    const messages: MessageParam[] = [{ role: "system", content: req.system }, ...fitted.messages.map(toParam)];
    const effort = req.effort ? GROQ_EFFORT[req.effort] : this.reasoningEffort;
    const reasoning = effort && req.model.id.startsWith("openai/gpt-oss") ? { reasoning_effort: effort } : {};
    const tools = offered.length
      ? { tools: offered.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })) }
      : {};
    try {
      const { data: res, response } = await this.client.chat.completions
        .create({ model: req.model.id, messages, max_completion_tokens: req.maxTokens, ...reasoning, ...tools }, { signal: req.signal })
        .withResponse();
      const rate = rateOf(response.headers);
      const choice = res.choices[0];
      const finish = String(choice?.finish_reason ?? "stop");
      const toolCalls = (choice?.message.tool_calls ?? []).map((c) => ({ id: c.id, name: toolCallName(c.function.name), input: parseToolArgs(c.function.arguments) }));
      const cached = res.usage?.prompt_tokens_details?.cached_tokens ?? 0; // its automatic prompt cache; these do not count towards the limits
      return {
        ...(toolCalls.length ? { toolCalls } : {}),
        text: choice?.message.content ?? "",
        model: res.model,
        stopReason: STOP[finish] ?? "end",
        ...(STOP[finish] ? {} : { warnings: [`unmapped finish_reason "${finish}" treated as end`] }),
        tokens: { input: Math.max(0, (res.usage?.prompt_tokens ?? 0) - cached), output: res.usage?.completion_tokens ?? 0, cacheRead: cached, cacheWrite: 0 },
        native: choice?.message ?? null,
        sentChars: fitted.chars,
        ...(rate ? { rate } : {}),
      };
    } catch (e) {
      const failure = fromSdkError(e, Groq, rateOf);
      // What was sent, so a 413 can be read against it (how this model counts tokens).
      if (failure instanceof ProviderFailure) failure.sentChars = fitted.chars;
      throw failure;
    }
  }
}
