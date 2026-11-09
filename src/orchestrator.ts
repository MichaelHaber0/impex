import { randomUUID } from "node:crypto";
import type { Router } from "./models/router.ts";
import type { Attempt, ChatMessage, ModelResponse, ProviderId, StopReason, TokenCounts } from "./models/types.ts";

// The orchestrator is the public surface for interfaces (CLI, later WhatsApp/email):
// they import model-layer types from here, never from models/ directly.
export { ModelError } from "./models/errors.ts";
export type { ProviderId } from "./models/types.ts";

// Static on purpose: no timestamps or per-session data, so the prompt cache stays valid.
export const SYSTEM_PROMPT = `You are IMPEX (Intelligent Model for Process EXecution), the personal AI agent of Michael Haber. Motto: "You dream. IMPEX builds."

This is an early build. Right now you can only converse. You have no tools, cannot browse the web, cannot send messages or emails, cannot run code, cannot remember anything after this session ends, and cannot take any action outside this conversation. Never claim or imply that you did something outside this conversation. When a request needs an action you can't take yet, say so plainly, and if useful, describe how you would approach it once that capability exists.

Be direct and concise. Lead with the answer.`;

export interface Session {
  id: string;
  messages: ChatMessage[];
}

export interface Reply {
  text: string;
  provider: ProviderId;
  model: string;
  stopReason: StopReason;
  tokens: TokenCounts;
  costUsd: number;
  latencyMs: number;
  notices: string[];
}

export interface HandleOptions {
  signal?: AbortSignal;
  onlyProvider?: ProviderId;
}

export interface Orchestrator {
  createSession(): Session;
  handle(session: Session, text: string, opts?: HandleOptions): Promise<Reply>;
}

export const PROVIDER_NAMES: Record<ProviderId, string> = { anthropic: "Claude", groq: "Groq" };

function why(a: Attempt): string {
  return a.outcome === "skipped" ? (a.detail ?? "skipped") : (a.errorKind ?? "failed");
}

function noticesFor(r: ModelResponse): string[] {
  const notices = r.attempts
    .filter((a) => a.outcome !== "ok")
    .map((a) => `${PROVIDER_NAMES[a.provider]} unavailable (${why(a)}) - answered by ${r.provider}/${r.model}`);
  if (r.stopReason === "max_tokens") notices.push("Reply cut off at the token limit (IMPEX_MAX_TOKENS).");
  if (r.stopReason === "refusal") notices.push(`${PROVIDER_NAMES[r.provider]} declined this request.`);
  else if (isEmpty(r)) notices.push(`${PROVIDER_NAMES[r.provider]} returned an empty reply.`);
  return notices;
}

const isEmpty = (r: ModelResponse) => r.text.trim() === "";

export function createOrchestrator(opts: { router: Router; maxTokens: number; systemPrompt?: string }): Orchestrator {
  const system = opts.systemPrompt ?? SYSTEM_PROMPT;
  return {
    createSession: () => ({ id: randomUUID(), messages: [] }),

    async handle(session, text, handleOpts = {}) {
      const user: ChatMessage = { role: "user", text };
      const r = await opts.router.complete({
        system,
        messages: [...session.messages, user],
        maxTokens: opts.maxTokens,
        sessionId: session.id,
        ...(handleOpts.signal ? { signal: handleOpts.signal } : {}),
        ...(handleOpts.onlyProvider ? { onlyProvider: handleOpts.onlyProvider } : {}),
      });
      // Append-only history. Refused and empty turns are left out: the user can rephrase, and
      // Claude rejects empty assistant messages, which would break the rest of the session.
      if (r.stopReason !== "refusal" && !isEmpty(r)) {
        session.messages.push(user, { role: "assistant", text: r.text, native: { provider: r.provider, content: r.native } });
      }
      return {
        text: r.text,
        provider: r.provider,
        model: r.model,
        stopReason: r.stopReason,
        tokens: r.tokens,
        costUsd: r.costUsd,
        latencyMs: r.latencyMs,
        notices: noticesFor(r),
      };
    },
  };
}
