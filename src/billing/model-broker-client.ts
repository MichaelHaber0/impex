// The public service's side of the model broker (ADR-0100). The service has no network; this posts one completion
// to the broker relay on loopback and turns the broker's refusals into errors the conversation already understands
// (a 4xx other than 429 is the caller's fault and spares the provider's circuit breaker).
import { ProviderFailure } from "../models/errors.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter } from "../models/types.ts";
import type { CompletionReply, CompletionRequest } from "./model-broker.ts";

const BROKER = "http://127.0.0.1:7711";

/** Only the fields the broker accepts: no images, no provider-native content, no flags of IMPEX's own. */
export function toBrokerRequest(req: AdapterRequest): CompletionRequest {
  return {
    provider: req.model.provider, model: req.model.id, system: req.system, maxTokens: req.maxTokens,
    messages: req.messages.map((m) => ({
      role: m.role, text: m.text,
      ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, input: c.input })) } : {}),
      ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
      ...(m.isError ? { isError: true } : {}),
    })),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } : {}),
  };
}

export function brokerModels(o: { url?: string; fetch?: typeof fetch } = {}): (provider: string) => Pick<ProviderAdapter, "complete"> {
  const url = `${o.url ?? BROKER}/v1/model/complete`;
  const fetchFn = o.fetch ?? fetch;
  const adapter: Pick<ProviderAdapter, "complete"> = {
    async complete(req: AdapterRequest): Promise<AdapterResult> {
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(toBrokerRequest(req)),
          redirect: "error", signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure("model broker unreachable", { transport: req.signal.aborted ? "abort" : "connection" }, { cause: e });
      }
      let body: unknown;
      try { body = await res.json(); } catch { body = {}; }
      if (res.status !== 200) {
        const b = body as { error?: string; retryAfterMs?: number };
        throw new ProviderFailure(`model broker: ${String(b.error ?? res.status)}`, { status: res.status, ...(typeof b.retryAfterMs === "number" ? { retryAfterMs: b.retryAfterMs } : {}) });
      }
      const r = body as CompletionReply;
      return { text: String(r.text ?? ""), model: String(r.model ?? req.model.id), stopReason: r.stopReason ?? "end", tokens: r.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, native: null, ...(r.toolCalls?.length ? { toolCalls: r.toolCalls } : {}) };
    },
  };
  return () => adapter;
}
