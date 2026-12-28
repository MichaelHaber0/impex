import Anthropic from "@anthropic-ai/sdk";
import { fromSdkError } from "./sdk-errors.ts";
import type { Effort } from "../../config/index.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ImagePart, ProviderAdapter, StopReason } from "../types.ts";

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

export interface AnthropicProviderOptions {
  apiKey: string;
  effort: Effort;
  timeoutMs: number;
  fetch?: typeof globalThis.fetch;
  /** Where requests go, whatever ANTHROPIC_BASE_URL says. */
  baseURL?: string;
  /** Read the reply as it is written: a long one outlasts a connection on which nothing moves. It is still returned whole. */
  stream?: boolean;
  /** Default true. False when no later call will begin the same way: what is kept for one costs a quarter more to send. */
  cache?: boolean;
}

const STOP: Record<string, StopReason> = {
  end_turn: "end",
  stop_sequence: "end",
  max_tokens: "max_tokens",
  model_context_window_exceeded: "max_tokens",
  refusal: "refusal",
  tool_use: "tool_use",
};

function assistantParam(m: ChatMessage): BetaMessageParam {
  if (m.native?.provider === "anthropic" && Array.isArray(m.native.content)) {
    // Replay Claude's own content unchanged (thinking blocks must not be edited).
    return { role: "assistant", content: m.native.content as BetaContentBlockParam[] };
  }
  if (!m.toolCalls?.length) return { role: "assistant", content: m.text };
  const content: BetaContentBlockParam[] = m.text ? [{ type: "text", text: m.text }] : [];
  for (const c of m.toolCalls) {
    content.push({ type: "tool_use", id: c.id, name: c.name, input: (typeof c.input === "object" && c.input) || {} });
  }
  return { role: "assistant", content };
}

const imageBlock = (i: ImagePart) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.data } });

/** Map neutral history to Claude messages; consecutive tool results become one user turn. */
function toParams(messages: ChatMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === "assistant") out.push(assistantParam(m));
    else if (m.role === "user") out.push({ role: "user", content: m.images?.length ? [...m.images.map(imageBlock), { type: "text", text: m.text || "(image)" }] : m.text });
    else {
      const block: BetaContentBlockParam = {
        type: "tool_result",
        tool_use_id: m.toolCallId ?? "",
        content: m.images?.length ? [{ type: "text", text: m.text }, ...m.images.map(imageBlock)] : m.text,
        ...(m.isError ? { is_error: true } : {}),
      };
      const prev = out.at(-1);
      if (prev?.role === "user" && Array.isArray(prev.content) && prev.content.every((b) => b.type === "tool_result")) {
        prev.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }
  return out;
}

export class AnthropicProvider implements ProviderAdapter {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly effort: Effort;
  private readonly stream: boolean;
  private readonly cache: boolean;

  constructor(opts: AnthropicProviderOptions) {
    this.effort = opts.effort;
    this.stream = opts.stream ?? false;
    this.cache = opts.cache ?? true;
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      maxRetries: 0, // the router owns retries and fallback
      timeout: opts.timeoutMs,
      logLevel: "off", // ANTHROPIC_LOG=debug would write prompts and replies to the console
      ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    try {
      const params = {
        model: req.model.id,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: toParams(req.messages),
        ...(req.tools?.length
          ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema })) }
          : {}),
        output_config: { effort: req.effort ?? this.effort },
        ...(this.cache ? { cache_control: { type: "ephemeral" as const } } : {}),
        // Server-side refusal fallback: a safety decline is retried on another Claude model in the same call.
        // Not every model has one (Haiku 5.5 doesn't); there a refusal is reported as a refusal.
        ...(req.model.serverFallback === false ? {} : { fallbacks: "default" as const, betas: ["server-side-fallback-2026-07-01"] }),
      };
      const res = this.stream
        ? await this.client.beta.messages.stream(params, { signal: req.signal }).finalMessage()
        : await this.client.beta.messages.create(params, { signal: req.signal });
      const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      const toolCalls = res.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []));
      const stop = res.stop_reason ?? "end_turn";
      return {
        ...(toolCalls.length ? { toolCalls } : {}),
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
