import { classifyError, cooldownMs, ModelError, routerAction, type ErrorKind } from "./errors.ts";
import { computeCost, type UsageTracker } from "./usage.ts";
import type { Logger } from "../shared/logger.ts";
import type { Registry } from "./registry.ts";
import { isFree } from "./catalog.ts";
import type { Effort } from "../config/index.ts";
import type { Attempt, CatalogEntry, ModelRequest, ModelResponse, ProviderId } from "./types.ts";

export type ProviderHealth = "ok" | "disabled" | "cooling";

export interface Router {
  complete(req: ModelRequest): Promise<ModelResponse>;
  providerStatus(): Partial<Record<ProviderId, ProviderHealth>>;
}

export interface RouterOptions {
  /** Fallback order. A function is asked before every call (credit-aware choice, ADR-0015). */
  candidates: CatalogEntry[] | (() => CatalogEntry[]);
  /** Reasoning effort for the next call; adapters use their own default when this returns nothing. */
  effort?: () => Effort | undefined;
  /** A reason to leave paid models alone although budget remains (ignored when no free model is enabled). */
  holdPaid?: () => string | undefined;
  registry: Registry;
  usage: UsageTracker;
  logger: Logger;
  timeoutMs: number;
  dailyBudgetUsd: number;
  now?: () => number;
  /** Same-provider retries for transient errors (overloaded, server, network) before falling back. */
  retry?: { attempts: number; delayMs: number };
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** When every provider is cooling down, wait up to this long for the first one to free up. */
  maxRateLimitWaitMs?: number;
}

const RETRYABLE: ReadonlySet<ErrorKind> = new Set(["OVERLOADED", "SERVER", "NETWORK", "BAD_OUTPUT"]);

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ModelError("CANCELLED", "Cancelled."));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new ModelError("CANCELLED", "Cancelled."))), { once: true });
  });
}

interface ProviderState {
  disabled?: ErrorKind;
  cooldownUntil: number;
  // true when the provider told us when to come back (Retry-After); never cut short.
  hardCooldown: boolean;
}

const MAX_DETAIL = 300;

export function createRouter(opts: RouterOptions): Router {
  const now = opts.now ?? Date.now;
  const { logger, usage } = opts;
  const retry = opts.retry ?? { attempts: 0, delayMs: 0 };
  const sleep = opts.sleep ?? defaultSleep;
  const maxWait = opts.maxRateLimitWaitMs ?? 0;
  const states = new Map<ProviderId, ProviderState>();
  const state = (id: ProviderId) => {
    let s = states.get(id);
    if (!s) states.set(id, (s = { cooldownUntil: 0, hardCooldown: false }));
    return s;
  };
  const listCandidates = () => (typeof opts.candidates === "function" ? opts.candidates() : opts.candidates);
  // Rate limits are per model (each free Groq model has its own allowance), so a 429 rests that model only.
  const modelCooldowns = new Map<string, { until: number; hard: boolean }>();
  const key = (e: CatalogEntry) => `${e.provider}/${e.id}`;
  /** When this candidate may be tried again: the later of its provider's and its own cooldown. */
  const cool = (e: CatalogEntry): { until: number; hard: boolean } => {
    const s = state(e.provider);
    const m = modelCooldowns.get(key(e));
    return m && m.until > s.cooldownUntil ? m : { until: s.cooldownUntil, hard: s.hardCooldown };
  };

  /** Bookkeeping must never discard a reply that was already paid for. */
  function safely(what: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      try {
        logger.error("bookkeeping_failed", { what, detail });
      } catch {
        process.stderr.write(logger.redact(`IMPEX: ${what} failed: ${detail}`) + "\n");
      }
    }
  }

  /** One attempt. Returns the response, or null when the router should try the next candidate. */
  async function attempt(entry: CatalogEntry, req: ModelRequest, attempts: Attempt[]): Promise<ModelResponse | null> {
    const s = state(entry.provider);
    const base = { provider: entry.provider, model: entry.id } as const;
    const timeout = AbortSignal.timeout(opts.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    const start = now();
    const effort = opts.effort?.();

    let result;
    try {
      result = await opts.registry.get(entry.provider).complete({
        model: entry,
        system: req.system,
        messages: req.messages,
        maxTokens: Math.min(req.maxTokens, entry.maxOutputTokens),
        signal,
        ...(req.tools ? { tools: req.tools } : {}),
        ...(effort ? { effort } : {}),
      });
    } catch (e) {
      const err = classifyError(e, entry.provider, req.signal ? { user: req.signal, timeout } : { timeout });
      err.message = logger.redact(err.message);
      const detail = `${err.status ?? err.kind}: ${err.message}`.slice(0, MAX_DETAIL);
      attempts.push({ ...base, outcome: "failed", errorKind: err.kind, detail, latencyMs: now() - start });
      safely("log", () =>
        logger.warn("model_attempt_failed", {
          provider: entry.provider, model: entry.id, kind: err.kind, status: err.status, requestId: err.requestId, detail,
        }),
      );
      const action = routerAction(err.kind);
      if (action === "cooldown") {
        const ms = cooldownMs(err);
        if (err.kind === "RATE_LIMIT") {
          modelCooldowns.set(key(entry), { until: now() + ms, hard: err.retryAfterMs !== undefined });
        } else {
          s.cooldownUntil = now() + ms;
          s.hardCooldown = err.kind === "BILLING"; // an empty account is not worth an early retry
        }
        safely("log", () => logger.warn("provider_cooldown", { provider: entry.provider, model: entry.id, ms }));
        return null;
      }
      if (action === "next") return null;
      if (action === "disable") {
        s.disabled = err.kind;
        safely("log", () => logger.warn("provider_disabled", { provider: entry.provider, reason: err.kind }));
        return null;
      }
      err.attempts = attempts;
      throw err;
    }

    s.cooldownUntil = 0;
    s.hardCooldown = false;
    modelCooldowns.delete(key(entry));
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
    safely("usage record", () => usage.record(response, req.sessionId));
    safely("log", () => {
      for (const w of result.warnings ?? []) logger.warn("adapter_warning", { provider: entry.provider, detail: w });
      if (attempts.length > 0) logger.warn("model_fallback", { from: attempts[0]?.provider, to: entry.provider, model: result.model });
      logger.info("model_call", {
        provider: entry.provider, model: result.model, stopReason: result.stopReason,
        tokens: result.tokens, costUsd: response.costUsd, latencyMs,
      });
    });
    return response;
  }

  async function complete(req: ModelRequest): Promise<ModelResponse> {
    let candidates = listCandidates().filter((c) => opts.registry.has(c.provider));
    if (req.onlyProvider) candidates = candidates.filter((c) => c.provider === req.onlyProvider);

    // Out of budget: paid models rest and the free ones carry on (ADR-0015). With no free model, stop.
    const spent = usage.todaySpentUsd();
    const free = candidates.filter(isFree);
    let hold: string | undefined;
    if (spent >= opts.dailyBudgetUsd) {
      if (free.length === 0) {
        throw new ModelError(
          "BUDGET",
          `Daily budget of $${opts.dailyBudgetUsd.toFixed(2)} reached ($${spent.toFixed(4)} spent today). Raise IMPEX_DAILY_BUDGET_USD to continue.`,
        );
      }
      hold = "daily budget reached";
    } else if (free.length > 0) {
      hold = opts.holdPaid?.();
    }
    if (candidates.length === 0) {
      const which = req.onlyProvider ? `Provider "${req.onlyProvider}" is not enabled.` : "No model provider is enabled.";
      throw new ModelError("NO_PROVIDER", which);
    }
    const usable = hold ? free : candidates;

    const attempts: Attempt[] = [];
    for (const entry of candidates) {
      const s = state(entry.provider);
      const base = { provider: entry.provider, model: entry.id } as const;
      if (hold && !isFree(entry)) {
        attempts.push({ ...base, outcome: "skipped", detail: hold, latencyMs: 0 });
        continue;
      }
      if (s.disabled) {
        attempts.push({ ...base, outcome: "skipped", detail: `disabled after ${s.disabled}`, latencyMs: 0 });
        continue;
      }
      const until = cool(entry).until;
      if (until > now()) {
        const secs = Math.ceil((until - now()) / 1000);
        attempts.push({ ...base, outcome: "skipped", detail: `cooling down for ${secs}s`, latencyMs: 0 });
        continue;
      }
      let r = await attempt(entry, req, attempts);
      for (let n = 0; !r && n < retry.attempts && RETRYABLE.has(attempts.at(-1)?.errorKind ?? "UNKNOWN"); n++) {
        await sleep(retry.delayMs * (n + 1), req.signal);
        r = await attempt(entry, req, attempts);
      }
      if (r) return r;
    }

    const waiting = (hard: boolean) =>
      usable
        .filter((c) => !state(c.provider).disabled && cool(c).hard === hard && cool(c).until > now())
        .sort((a, b) => cool(a).until - cool(b).until)[0];

    // Everything was skipped for a short, self-imposed cooldown: rather than failing without
    // trying anything, try the model that frees up first. A server-given Retry-After is honored.
    if (attempts.every((a) => a.outcome === "skipped")) {
      const soonest = waiting(false);
      if (soonest) {
        const r = await attempt(soonest, req, attempts);
        if (r) return r;
      }
    }

    // Every provider is rate-limited (e.g. Groq's free tier per-minute cap). If one will be
    // free again soon, wait for it rather than failing a task halfway through.
    // A model can be limited again right after its wait (the free allowance is per minute), so keep
    // going to whichever frees up next until the total waiting allowance is used.
    for (let waited = 0; ; ) {
      const nextFree = waiting(true);
      const waitMs = nextFree ? Math.max(0, cool(nextFree).until - now()) : Infinity;
      if (!nextFree || waited + waitMs > maxWait) break;
      safely("log", () => logger.warn("rate_limit_wait", { provider: nextFree.provider, model: nextFree.id, ms: waitMs }));
      req.onWait?.(nextFree.provider, waitMs);
      await sleep(waitMs, req.signal);
      waited += Math.max(waitMs, 1); // always advances, so the loop ends
      const before = attempts.length;
      const r = await attempt(nextFree, req, attempts);
      if (r) return r;
      const kind = attempts[before]?.errorKind;
      if (kind === "BAD_OUTPUT") {
        const again = await attempt(nextFree, req, attempts); // the model slipped: one more go while it is free
        if (again) return again;
      } else if (kind !== "RATE_LIMIT") break; // a different failure: waiting will not fix it
    }
    throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed.", { attempts });
  }

  function providerStatus() {
    const out: Partial<Record<ProviderId, ProviderHealth>> = {};
    for (const c of listCandidates()) {
      if (!opts.registry.has(c.provider)) continue;
      // A provider is cooling only while every one of its models is.
      const health: ProviderHealth = state(c.provider).disabled ? "disabled" : cool(c).until > now() ? "cooling" : "ok";
      if (out[c.provider] === undefined || health !== "cooling") out[c.provider] = health;
    }
    return out;
  }

  return { complete, providerStatus };
}
