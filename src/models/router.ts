import { classifyError, cooldownMs, ModelError, routerAction, type ErrorKind } from "./errors.ts";
import { computeCost, type UsageTracker } from "./usage.ts";
import type { Logger } from "../shared/logger.ts";
import type { Registry } from "./registry.ts";
import type { Attempt, CatalogEntry, ModelRequest, ModelResponse, ProviderId } from "./types.ts";

export type ProviderHealth = "ok" | "disabled" | "cooling";

export interface Router {
  complete(req: ModelRequest): Promise<ModelResponse>;
  providerStatus(): Partial<Record<ProviderId, ProviderHealth>>;
}

export interface RouterOptions {
  candidates: CatalogEntry[]; // fallback order
  registry: Registry;
  usage: UsageTracker;
  logger: Logger;
  timeoutMs: number;
  dailyBudgetUsd: number;
  now?: () => number;
}

interface ProviderState {
  disabled?: ErrorKind;
  cooldownUntil: number;
}

const MAX_DETAIL = 300;

export function createRouter(opts: RouterOptions): Router {
  const now = opts.now ?? Date.now;
  const { logger, usage } = opts;
  const states = new Map<ProviderId, ProviderState>();
  const state = (id: ProviderId) => {
    let s = states.get(id);
    if (!s) states.set(id, (s = { cooldownUntil: 0 }));
    return s;
  };

  async function complete(req: ModelRequest): Promise<ModelResponse> {
    const spent = usage.todaySpentUsd();
    if (spent >= opts.dailyBudgetUsd) {
      throw new ModelError(
        "BUDGET",
        `Daily budget of $${opts.dailyBudgetUsd.toFixed(2)} reached ($${spent.toFixed(4)} spent today). Raise IMPEX_DAILY_BUDGET_USD to continue.`,
      );
    }

    let candidates = opts.candidates.filter((c) => opts.registry.has(c.provider));
    if (req.onlyProvider) candidates = candidates.filter((c) => c.provider === req.onlyProvider);
    if (candidates.length === 0) {
      const which = req.onlyProvider ? `Provider "${req.onlyProvider}" is not enabled.` : "No model provider is enabled.";
      throw new ModelError("NO_PROVIDER", which);
    }

    const attempts: Attempt[] = [];
    for (const entry of candidates) {
      const s = state(entry.provider);
      const base = { provider: entry.provider, model: entry.id } as const;
      if (s.disabled) {
        attempts.push({ ...base, outcome: "skipped", detail: `disabled after ${s.disabled}`, latencyMs: 0 });
        continue;
      }
      if (s.cooldownUntil > now()) {
        const secs = Math.ceil((s.cooldownUntil - now()) / 1000);
        attempts.push({ ...base, outcome: "skipped", detail: `cooling down for ${secs}s`, latencyMs: 0 });
        continue;
      }

      const timeout = AbortSignal.timeout(opts.timeoutMs);
      const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
      const start = now();
      try {
        const result = await opts.registry.get(entry.provider).complete({
          model: entry,
          system: req.system,
          messages: req.messages,
          maxTokens: Math.min(req.maxTokens, entry.maxOutputTokens),
          signal,
        });
        const latencyMs = now() - start;
        const price = usage.price(result.model, entry);
        const response: ModelResponse = {
          ...result,
          provider: entry.provider,
          costUsd: computeCost(result.tokens, price.entry),
          priceEstimated: price.estimated,
          latencyMs,
          attempts: [...attempts, { ...base, model: result.model, outcome: "ok", latencyMs }],
        };
        usage.record(response, req.sessionId);
        for (const w of result.warnings ?? []) logger.warn("adapter_warning", { provider: entry.provider, detail: w });
        if (attempts.length > 0) {
          logger.warn("model_fallback", { from: attempts[0]?.provider, to: entry.provider, model: result.model });
        }
        logger.info("model_call", {
          provider: entry.provider, model: result.model, stopReason: result.stopReason,
          tokens: result.tokens, costUsd: response.costUsd, latencyMs,
        });
        return response;
      } catch (e) {
        const err = classifyError(e, entry.provider, req.signal ? { user: req.signal, timeout } : { timeout });
        err.message = logger.redact(err.message);
        const detail = `${err.status ?? err.kind}: ${err.message}`.slice(0, MAX_DETAIL);
        attempts.push({ ...base, outcome: "failed", errorKind: err.kind, detail, latencyMs: now() - start });
        logger.warn("model_attempt_failed", {
          provider: entry.provider, model: entry.id, kind: err.kind, status: err.status, requestId: err.requestId, detail,
        });

        const action = routerAction(err.kind);
        if (action === "cooldown") {
          const ms = cooldownMs(err);
          s.cooldownUntil = now() + ms;
          logger.warn("provider_cooldown", { provider: entry.provider, ms });
        } else if (action === "disable") {
          s.disabled = err.kind;
          logger.warn("provider_disabled", { provider: entry.provider, reason: err.kind });
        } else {
          err.attempts = attempts;
          throw err;
        }
      }
    }
    throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed.", { attempts });
  }

  function providerStatus() {
    const out: Partial<Record<ProviderId, ProviderHealth>> = {};
    for (const c of opts.candidates) {
      if (!opts.registry.has(c.provider)) continue;
      const s = state(c.provider);
      out[c.provider] = s.disabled ? "disabled" : s.cooldownUntil > now() ? "cooling" : "ok";
    }
    return out;
  }

  return { complete, providerStatus };
}
