import Anthropic from "@anthropic-ai/sdk";
import { fromSdkError } from "./sdk-errors.ts";
import type { Effort } from "../../config/index.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, StopReason } from "../types.ts";

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

export interface AnthropicProviderOptions {
  apiKey: string;
  effort: Effort;
  timeoutMs: number;
  fetch?: typeof globalThis.fetch;
}

const STOP: Record<string, StopReason> = {
  end_turn: "end",
  stop_sequence: "end",
  max_tokens: "max_tokens",
  model_context_window_exceeded: "max_tokens",
  refusal: "refusal",
};

function toParam(m: ChatMessage): BetaMessageParam {
  if (m.role === "assistant" && m.native?.provider === "anthropic" && Array.isArray(m.native.content)) {
    // Replay Claude's own content unchanged (thinking blocks must not be edited).
    return { role: "assistant", content: m.native.content as BetaContentBlockParam[] };
  }
  return { role: m.role, content: m.text };
}

export class AnthropicProvider implements ProviderAdapter {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly effort: Effort;

  constructor(opts: AnthropicProviderOptions) {
    this.effort = opts.effort;
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      maxRetries: 0, // the router owns retries and fallback
      timeout: opts.timeoutMs,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    try {
      const res = await this.client.beta.messages.create(
        {
          model: req.model.id,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: req.messages.map(toParam),
          output_config: { effort: this.effort },
          cache_control: { type: "ephemeral" },
          // Server-side refusal fallback: a safety decline is retried on another Claude model in the same call.
          fallbacks: "default",
          betas: ["server-side-fallback-2026-07-01"],
        },
        { signal: req.signal },
      );
      const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      const stop = res.stop_reason ?? "end_turn";
      return {
        text,
        model: res.model,
        stopReason: STOP[stop] ?? "end",
        ...(STOP[stop] ? {} : { warnings: [`unmapped stop_reason "${stop}" treated as end`] }),
        tokens: {
          input: res.usage.input_tokens ?? 0,
          output: res.usage.output_tokens ?? 0,
          cacheRead: res.usage.cache_read_input_tokens ?? 0,
          cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
        },
        native: res.content,
      };
    } catch (e) {
      throw fromSdkError(e, Anthropic);
    }
  }
}
