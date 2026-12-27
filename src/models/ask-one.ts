// One call to exactly this model, outside the router: no other model answers in its place. It is counted in the allowance
// ledger like any other call, and what a refusal says about a limit is learned from it. For the model scout (ADR-0089)
// and the stress test (ADR-0398).
import { classifyError } from "./errors.ts";
import { eligibleModel, isClaudeModel } from "./free-providers.ts";
import { parseRateMessage, type Ledger } from "./limits.ts";
import type { Registry } from "./registry.ts";
import { requestChars } from "./router.ts";
import type { StressCall } from "./stress.ts";
import type { ProviderId } from "./types.ts";

const FREE_PRICE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export function askOne(o: { registry: Registry; ledger: Ledger; now: () => number; timeoutMs: number }): StressCall {
  return async function ask(provider, model, req, stop) {
    const { ledger, now } = o;
    const key = `${provider}/${model}`;
    // A second lock on the door: OpenRouter bills its other models to the account (Kilo is used without one), and
    // neither gateway's routers or nvidia/ endpoints are ever called (E-43). Claude is the paid account.
    if (!eligibleModel(provider, model) || provider === "anthropic" || isClaudeModel(model)) {
      return { ok: false, kind: "CONFIG", message: provider === "openrouter" && !model.endsWith(":free") ? "not a free model" : "not a model IMPEX may use there", ms: 0 };
    }
    const timeout = AbortSignal.timeout(o.timeoutMs);
    const maxTokens = Math.min(req.maxTokens, ledger.replyCap(key) ?? Infinity);
    const started = now();
    const begun = ledger.begin(key, Math.max(400, ledger.estimate(key, requestChars(req))));
    try {
      const r = await o.registry.get(provider as ProviderId).complete({
        model: { provider: provider as ProviderId, id: model, maxOutputTokens: maxTokens, priceUsdPerMTok: FREE_PRICE, pricesCheckedOn: "free tier" },
        system: req.system, messages: req.messages, maxTokens, signal: stop ? AbortSignal.any([stop, timeout]) : timeout, ...(req.tools.length ? { tools: req.tools } : {}), effort: "low",
      });
      ledger.settled(key, { call: begun, tokens: r.tokens.input + r.tokens.output, promptTokens: r.tokens.input, ...(r.sentChars !== undefined ? { chars: r.sentChars } : {}), ...(r.rate ? { rate: r.rate } : {}) });
      return { ok: true, text: r.text, ms: now() - started, native: r.native, ...(r.toolCalls ? { toolCalls: r.toolCalls } : {}), ...(r.rate ? { rate: r.rate } : {}) };
    } catch (e) {
      const me = classifyError(e, provider as ProviderId, stop ? { user: stop, timeout } : { timeout });
      const reply = me.kind === "RATE_LIMIT" || me.kind === "TOO_LARGE" ? parseRateMessage(me.message) : {};
      // Refused only for how long a reply was asked for (E-1361): the same model takes the question with a smaller cap.
      if (reply.output && reply.limit && maxTokens > reply.limit && !stop?.aborted) {
        ledger.replyTooLong(key, reply.limit, begun);
        return ask(provider, model, req, stop);
      }
      if (me.kind === "RATE_LIMIT") ledger.limited(key, { call: begun, message: me.message, ...(me.retryAfterMs !== undefined ? { retryAfterMs: me.retryAfterMs } : {}), ...(me.rate ? { rate: me.rate } : {}) });
      else if (me.kind === "TOO_LARGE") ledger.tooLarge(key, me.sentChars ?? requestChars(req), undefined, begun);
      else if (me.kind === "NETWORK") ledger.unsent(key, begun);
      return {
        ok: false, kind: me.kind, message: me.message, ms: now() - started, ...(me.status !== undefined ? { status: me.status } : {}),
        ...(me.retryAfterMs !== undefined ? { retryAfterMs: me.retryAfterMs } : {}), ...(me.rate ? { rate: me.rate } : {}),
      };
    }
  };
}
