import type { Effort } from "../../config/index.ts";
import Groq from "groq-sdk";
import { fromSdkError } from "./sdk-errors.ts";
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
}

const size = (m: ChatMessage) => m.text.length + JSON.stringify(m.toolCalls ?? "").length;

/** A turn Michael wrote (not one IMPEX inserted, like the verifier's nudge, which needs the turns before it). */
const isTurnStart = (m: ChatMessage) => m.role === "user" && !m.internal;

/** Newest messages within budget, starting at a user message (so no tool result loses its call). */
export function fitHistory(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  let start = messages.length;
  let total = 0;
  while (start > 0 && total + size(messages[start - 1]!) <= maxChars) total += size(messages[--start]!);
  while (start < messages.length && !isTurnStart(messages[start]!)) start++;
  if (start >= messages.length) {
    // Even the last turn doesn't fit: keep from the newest user message anyway.
    const lastUser = messages.findLastIndex(isTurnStart);
    return lastUser >= 0 ? messages.slice(lastUser) : messages;
  }
  return messages.slice(start);
}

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
        function: { name: c.name, arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input ?? {}) },
      })),
    };
  }
  return { role: m.role, content: m.text };
}

function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw; // invalid JSON: the tool layer rejects it and tells the model
  }
}

export class GroqProvider implements ProviderAdapter {
  readonly id = "groq" as const;
  private readonly client: Groq;
  private readonly reasoningEffort: GroqReasoningEffort | undefined;
  private readonly maxHistoryChars: number;

  constructor(opts: GroqProviderOptions) {
    this.reasoningEffort = opts.reasoningEffort;
    this.maxHistoryChars = opts.maxHistoryChars ?? 16_000;
    this.client = new Groq({
      apiKey: opts.apiKey,
      maxRetries: 0, // the router owns retries and fallback
      timeout: opts.timeoutMs,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    const messages: MessageParam[] = [
      { role: "system", content: req.system },
      ...fitHistory(req.messages, this.maxHistoryChars).map(toParam),
    ];
    const effort = req.effort ? GROQ_EFFORT[req.effort] : this.reasoningEffort;
    const reasoning = effort && req.model.id.startsWith("openai/gpt-oss") ? { reasoning_effort: effort } : {};
    const tools = req.tools?.length
      ? { tools: req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })) }
      : {};
    try {
      const res = await this.client.chat.completions.create(
        { model: req.model.id, messages, max_completion_tokens: req.maxTokens, ...reasoning, ...tools },
        { signal: req.signal },
      );
      const choice = res.choices[0];
      const finish = String(choice?.finish_reason ?? "stop");
      const toolCalls = (choice?.message.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, input: parseArgs(c.function.arguments) }));
      return {
        ...(toolCalls.length ? { toolCalls } : {}),
        text: choice?.message.content ?? "",
        model: res.model,
        stopReason: STOP[finish] ?? "end",
        ...(STOP[finish] ? {} : { warnings: [`unmapped finish_reason "${finish}" treated as end`] }),
        tokens: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0, cacheRead: 0, cacheWrite: 0 },
        native: choice?.message ?? null,
      };
    } catch (e) {
      throw fromSdkError(e, Groq);
    }
  }
}
