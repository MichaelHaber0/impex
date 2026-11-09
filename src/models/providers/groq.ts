import Groq from "groq-sdk";
import { fromSdkError } from "./sdk-errors.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter, StopReason } from "../types.ts";

type MessageParam = Groq.Chat.Completions.ChatCompletionMessageParam;

export type GroqReasoningEffort = "low" | "medium" | "high";

export interface GroqProviderOptions {
  apiKey: string;
  timeoutMs: number;
  reasoningEffort?: GroqReasoningEffort; // sent only to reasoning models (gpt-oss)
  fetch?: typeof globalThis.fetch;
}

const STOP: Record<string, StopReason> = { stop: "end", length: "max_tokens", content_filter: "refusal" };

export class GroqProvider implements ProviderAdapter {
  readonly id = "groq" as const;
  private readonly client: Groq;
  private readonly reasoningEffort: GroqReasoningEffort | undefined;

  constructor(opts: GroqProviderOptions) {
    this.reasoningEffort = opts.reasoningEffort;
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
      ...req.messages.map((m): MessageParam => ({ role: m.role, content: m.text })),
    ];
    const reasoning = this.reasoningEffort && req.model.id.startsWith("openai/gpt-oss") ? { reasoning_effort: this.reasoningEffort } : {};
    try {
      const res = await this.client.chat.completions.create(
        { model: req.model.id, messages, max_completion_tokens: req.maxTokens, ...reasoning },
        { signal: req.signal },
      );
      const choice = res.choices[0];
      const finish = String(choice?.finish_reason ?? "stop");
      return {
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
