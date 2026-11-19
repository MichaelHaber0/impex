import fs from "node:fs";
import { classifyError, cooldownMs, ModelError, routerAction, type ErrorKind } from "./errors.ts";
import { computeCost, type UsageTracker } from "./usage.ts";
import type { Logger } from "../shared/logger.ts";
import type { Registry } from "./registry.ts";
import { isFree } from "./catalog.ts";
import { createLedger, type Ledger } from "./limits.ts";
import type { Effort } from "../config/index.ts";
import type { Attempt, CatalogEntry, ChatMessage, ModelRequest, ModelResponse, ProviderId } from "./types.ts";

export type ProviderHealth = "ok" | "disabled" | "cooling";

/** One model of the rotation, as it stands right now. */
export interface ModelState {
  provider: ProviderId;
  model: string;
  free: boolean;
  vision: boolean;
  state: "ready" | "resting" | "off";
  /** ms until it is tried again (0 when ready or off). */
  readyInMs: number;
  /** Why it is off. */
  reason?: string;
  /** How much of its allowance is used, 0..1 (a window with no known limit is left out). */
  usage: { minute?: number; day?: number };
  /** Past the switching point: passed over while a model with more room can answer. */
  saving: boolean;
  /** The model that answers the next request as things stand. */
  next: boolean;
}

export interface Router {
  complete(req: ModelRequest): Promise<ModelResponse>;
  providerStatus(): Partial<Record<ProviderId, ProviderHealth>>;
  /** Whether a model that can look at images is available right now. */
  canSee(): boolean;
  /** Every model in the rotation, in the order they are tried. */
  models(): ModelState[];
}

export interface RouterOptions {
  /** Where the per-model answer speed is kept between restarts. */
  speedFile?: string;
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
  /** When every model is resting, wait up to this long for the first one to free up. */
  maxRateLimitWaitMs?: number;
  /**
   * Switch before the limit (ADR-0031): a model that has used this share (0..1) of its minute or its day is passed
   * over for the next one with more room, and used again when nothing cooler can answer. 1 (default) waits for the limit itself.
   */
  switchAt?: number;
  /**
   * While another model could answer, one attempt gets only this long (ADR-0032): a slow or overloaded model is
   * left for a few minutes and the next one is asked. If the models were all too slow, the first is asked once
   * more with the full time. Unset: every attempt gets the full time.
   */
  quickTimeoutMs?: number;
  /** How each model did on coding tasks (ADR-0036): among equals, the better record goes first. */
  codeScore?: (key: string) => number;
  /** What is known about each model's allowance (ADR-0028). Without one the router keeps its own, in memory. */
  ledger?: Ledger;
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
/** Model families with a good record on software work: dedicated coding models first of all, then the large general ones. */
export const CODE_FAMILIES = /coder|codestral|devstral|deepseek|gpt-oss-120b|kimi|glm-|qwen3\.\d+-(\d{3}|[3-9]\d)b|claude/i;
const HUNG_REST_MS = 180_000;

export const IMAGE_OMITTED = "[A picture was attached here, but the model answering cannot see images.]";

/** For a model that cannot see: drop the pictures and say so in the text, so it never pretends to have looked. */
export function withoutImages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    if (!m.images?.length) return m;
    const { images: _dropped, ...rest } = m;
    return { ...rest, text: m.text ? `${m.text}\n${IMAGE_OMITTED}` : IMAGE_OMITTED };
  });
}

/** What a request weighs in characters: prompt, tool list and conversation. */
export function requestChars(req: Pick<ModelRequest, "system" | "messages" | "tools">): number {
  return req.system.length + (req.tools?.length ? JSON.stringify(req.tools).length : 0) + req.messages.reduce((n, m) => n + m.text.length + JSON.stringify(m.toolCalls ?? "").length, 0);
}

export function createRouter(opts: RouterOptions): Router {
  const now = opts.now ?? Date.now;
  const { logger, usage } = opts;
  const retry = opts.retry ?? { attempts: 0, delayMs: 0 };
  const sleep = opts.sleep ?? defaultSleep;
  const maxWait = opts.maxRateLimitWaitMs ?? 0;
  const ledger = opts.ledger ?? createLedger({ now });
  const switchAt = Math.min(1, Math.max(0.05, opts.switchAt ?? 1));
  const peak = (u: { minute?: number; day?: number }) => ((u.day ?? 0) >= (u.minute ?? 0) ? { at: u.day ?? 0, window: "daily" } : { at: u.minute ?? 0, window: "minute" });
  const states = new Map<ProviderId, ProviderState>();
  const state = (id: ProviderId) => {
    let s = states.get(id);
    if (!s) states.set(id, (s = { cooldownUntil: 0, hardCooldown: false }));
    return s;
  };
  const listCandidates = () => (typeof opts.candidates === "function" ? opts.candidates() : opts.candidates);
  // Rate limits are per model (each free model has its own allowance), so a 429 rests that model only.
  const modelCooldowns = new Map<string, { until: number; hard: boolean }>();
  // A model the provider no longer serves (404) is dropped by itself; the provider's other models go on (ADR-0028).
  const modelOff = new Map<string, ErrorKind>();
  const strikes = new Map<string, number>(); // overloaded answers in a row, per model
  const streaks = new Map<string, { kind: ErrorKind; n: number }>(); // the same failure in a row, per model
  const recent = new Map<string, boolean[]>(); // the last outcomes per model (true = answered)
  const speed = new Map<string, number>(); // how long each model takes to answer, smoothed (ms)
  if (opts.speedFile) {
    try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(opts.speedFile, "utf8")) as Record<string, number>)) speed.set(k, v); } catch { /* first run */ }
  }
  let speedSaved = 0;
  const saveSpeed = () => {
    if (!opts.speedFile || Date.now() - speedSaved < 30_000) return;
    speedSaved = Date.now();
    try { fs.writeFileSync(opts.speedFile, JSON.stringify(Object.fromEntries(speed))); } catch { /* next time */ }
  };
  const BENCH: Partial<Record<ErrorKind, number[]>> = {
    // failures in a row -> minutes on the bench (the last value repeats)
    TIMEOUT: [0, 20, 120, 360],
    CONFIG: [30, 360, 1440],
    BAD_REQUEST: [0, 60, 360],
    BAD_OUTPUT: [0, 30, 120],
    BILLING: [0, 120, 360], // the first time: the usual half hour; then longer
  };
  function outcome(e: CatalogEntry, ok: boolean, kind?: ErrorKind): void {
    const k = key(e);
    const r = recent.get(k) ?? [];
    r.push(ok);
    if (r.length > 10) r.shift();
    recent.set(k, r);
    if (ok || !kind) return void streaks.delete(k);
    const st = streaks.get(k);
    const n = st && st.kind === kind ? st.n + 1 : 1;
    streaks.set(k, { kind, n });
    const steps = BENCH[kind];
    const minutes = steps ? steps[Math.min(n, steps.length) - 1]! : 0;
    if (minutes > 0) {
      const until = now() + minutes * 60_000;
      const cur = modelCooldowns.get(k);
      if (!cur || cur.until < until) modelCooldowns.set(k, { until, hard: true });
      safely("log", () => logger.warn("model_benched", { provider: e.provider, model: e.id, kind, inRow: n, minutes }));
    }
  }
  /** Mostly failing lately (at least 4 tries, under half answered): tried after the others. */
  const unreliable = (e: CatalogEntry) => {
    const r = recent.get(key(e));
    return Boolean(r && r.length >= 4 && r.filter(Boolean).length / r.length < 0.5);
  };
  const key = (e: CatalogEntry) => `${e.provider}/${e.id}`;
  const offWhy = (e: CatalogEntry): ErrorKind | undefined => state(e.provider).disabled ?? modelOff.get(key(e));
  const sizes = new WeakMap<object, number>();
  const sizeOf = (req: ModelRequest): number => {
    let n = sizes.get(req);
    if (n === undefined) sizes.set(req, (n = requestChars(req)));
    return n;
  };
  /** What this request would weigh for this model once fitted to it, in characters and in the model's tokens. */
  function weight(e: CatalogEntry, req: ModelRequest): { chars: number; tokens: number; budget: number | undefined } {
    const budget = ledger.budgetChars(key(e));
    const chars = Math.min(sizeOf(req), budget ?? opts.registry.get(e.provider).maxRequestChars ?? Infinity);
    return { chars, tokens: ledger.estimate(key(e), chars), budget };
  }
  /**
   * When this candidate may be tried again: the latest of its provider's cooldown, its own, and the moment its
   * allowance has room for `tokens` (the ledger). An allowance is the provider's own word, so that wait is never cut short.
   */
  const cool = (e: CatalogEntry, tokens = 0): { until: number; hard: boolean } => {
    const s = state(e.provider);
    const m = modelCooldowns.get(key(e));
    const own = m && m.until > s.cooldownUntil ? m : { until: s.cooldownUntil, hard: s.hardCooldown };
    const wait = ledger.waitMs(key(e), tokens);
    return wait > 0 && now() + wait > own.until ? { until: now() + wait, hard: true } : own;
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
  async function attempt(entry: CatalogEntry, req: ModelRequest, attempts: Attempt[], limitMs?: number | "full"): Promise<ModelResponse | null> {
    const s = state(entry.provider);
    const k = key(entry);
    const base = { provider: entry.provider, model: entry.id } as const;
    const timeout = AbortSignal.timeout(limitMs === "full" ? opts.timeoutMs : Math.min(opts.timeoutMs, entry.timeoutMs ?? Infinity, limitMs ?? Infinity));
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    const start = now();
    // Paid Claude follows the credit policy; the per-request level steers the free models (ADR-0061).
    const effort = isFree(entry) ? (req.effort ?? opts.effort?.()) : (opts.effort?.() ?? req.effort);
    const w = weight(entry, req);
    safely("ledger", () => ledger.begin(k, w.tokens));

    let result;
    try {
      result = await opts.registry.get(entry.provider).complete({
        model: entry,
        system: req.system,
        messages: entry.vision ? req.messages : withoutImages(req.messages),
        maxTokens: Math.min(req.maxTokens, entry.maxOutputTokens),
        signal,
        ...(req.tools ? { tools: req.tools } : {}),
        ...(effort ? { effort } : {}),
        ...(w.budget !== undefined ? { budgetChars: w.budget } : {}),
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
      if (err.kind !== "CANCELLED" && !req.signal?.aborted) safely("health", () => outcome(entry, false, err.kind));
      if (err.kind === "TOO_LARGE") {
        // Too big for this model only: it sits out a minute so the wait below turns to the models that can take it,
        // and its next request is fitted smaller.
        safely("ledger", () => ledger.tooLarge(k, w.chars));
        modelCooldowns.set(k, { until: now() + 60_000, hard: true });
        return null;
      }
      if (action === "cooldown") {
        let ms = cooldownMs(err);
        if (err.kind === "RATE_LIMIT") {
          // The ledger reads the refusal (which allowance, how big, back when) and remembers it.
          let rest = { ms, hard: err.retryAfterMs !== undefined };
          safely("ledger", () => {
            rest = ledger.limited(k, { message: err.message, ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}), ...(err.rate ? { rate: err.rate } : {}) });
          });
          ms = rest.ms;
          modelCooldowns.set(k, { until: now() + ms, hard: rest.hard });
        } else if (err.kind === "TIMEOUT") {
          safely("speed", () => { speed.set(k, Math.max(speed.get(k) ?? 0, 30_000)); saveSpeed(); });
          // A model that hung is left alone for a few minutes; its provider's other models are fine and are
          // tried next (seen live on an open endpoint, ADR-0028).
          ms = HUNG_REST_MS;
          modelCooldowns.set(k, { until: now() + ms, hard: false });
        } else if (err.kind === "SERVER" || err.kind === "OVERLOADED") {
          // "Experiencing high demand" is about this model: it rests, longer each time in a row, and the provider's
          // other models are tried (seen live with a new Gemini model, ADR-0032).
          const n = (strikes.get(k) ?? 0) + 1;
          strikes.set(k, n);
          ms = Math.min(ms * 2 ** (n - 1), 300_000);
          modelCooldowns.set(k, { until: now() + ms, hard: false });
        } else if (err.kind === "BILLING" && listCandidates().filter((c) => c.provider === entry.provider).length > 1) {
          modelCooldowns.set(k, { until: now() + ms, hard: true }); // the provider's other (free) models go on
        } else {
          s.cooldownUntil = now() + ms;
          s.hardCooldown = err.kind === "BILLING"; // an empty account is not worth an early retry
        }
        safely("log", () => logger.warn("provider_cooldown", { provider: entry.provider, model: entry.id, ms }));
        return null;
      }
      if (action === "next") return null;
      if (err.kind === "BAD_REQUEST" && isFree(entry)) {
        modelCooldowns.set(k, { until: now() + 60_000, hard: false });
        return null;
      }
      if (action === "disable") {
        // A wrong key ends the provider; a model it does not serve (any more) ends that model only.
        if (err.kind === "CONFIG" && err.status === 404) modelOff.set(k, err.kind);
        else s.disabled = err.kind;
        safely("log", () => logger.warn("provider_disabled", { provider: entry.provider, model: entry.id, reason: err.kind }));
        return null;
      }
      err.attempts = attempts;
      throw err;
    }

    s.cooldownUntil = 0;
    s.hardCooldown = false;
    modelCooldowns.delete(k);
    strikes.delete(k);
    safely("health", () => outcome(entry, true));
    safely("speed", () => { const prev = speed.get(k); speed.set(k, prev === undefined ? now() - start : prev * 0.7 + (now() - start) * 0.3); saveSpeed(); });
    const t = result.tokens;
    safely("ledger", () =>
      ledger.settled(k, {
        tokens: t.input + t.output + t.cacheRead + t.cacheWrite,
        promptTokens: t.input + t.cacheRead + t.cacheWrite,
        ...(result.sentChars !== undefined ? { chars: result.sentChars } : {}),
        ...(result.rate ? { rate: result.rate } : {}),
      }),
    );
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
    // A request with pictures goes to the models that can see first (the order is otherwise kept).
    if (req.messages.some((m) => m.images?.length)) candidates = [...candidates.filter((c) => c.vision), ...candidates.filter((c) => !c.vision)];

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
    const coolFor = (c: CatalogEntry) => cool(c, weight(c, req).tokens);
    // Usage-based switching (ADR-0031): a model this request would take past the switching point is tried after
    // the ones with more room. It is still there when they cannot answer, so no allowance is ever lost.
    const hot = new Map<string, { at: number; window: string }>();
    if (switchAt < 1) {
      for (const c of candidates) {
        const p = peak(ledger.usage(key(c), weight(c, req).tokens));
        if (p.at >= switchAt) hot.set(key(c), p);
      }
    }
    const wantsVision = req.messages.some((m) => m.images?.length);
    const rank = (c: CatalogEntry) => (wantsVision && !c.vision ? 2 : 0) + (hot.has(key(c)) ? 1 : 0);
    // Engineering work (ADR-0033): among the free models, the families that are good at code go first. Paid Claude
    // keeps its place at the front, and a model that is being saved or cannot see still gives way as above.
    const coder = (c: CatalogEntry) => (req.task === "code" && isFree(c) && !CODE_FAMILIES.test(c.id) ? 1 : 0);
    const reorder = (hot.size && hot.size < candidates.length) || req.task === "code";
    const score = (c: CatalogEntry) => (req.task === "code" && isFree(c) ? (opts.codeScore?.(key(c)) ?? 0) : 0);
    const sorted = reorder ? [...candidates].sort((a, b) => rank(a) * 2 + coder(a) - (rank(b) * 2 + coder(b)) || score(b) - score(a)) : candidates;
    let order = [...sorted.filter((c) => !unreliable(c)), ...sorted.filter((c) => unreliable(c))];
    // A spoken answer: among the free, reliable models, the quickest go first (unknown ones in the middle).
    if (req.fast) {
      const ms = (c: CatalogEntry) => speed.get(key(c)) ?? 3_000;
      const quick = order.filter((c) => isFree(c) && !unreliable(c)).sort((a, b) => ms(a) - ms(b));
      order = [...order.filter((c) => !isFree(c) && !unreliable(c)), ...quick, ...order.filter((c) => !quick.includes(c) && (isFree(c) || unreliable(c)))]; // paid Claude keeps its place
    }
    /** The answer came from a model further down because one before it is being saved: say so, once. */
    const noteSwitch = (r: ModelResponse, entry: CatalogEntry): ModelResponse => {
      if (hot.has(key(entry))) return r;
      const passed = candidates.slice(0, candidates.indexOf(entry)).find((c) => hot.has(key(c)) && !offWhy(c) && !(hold && !isFree(c)) && cool(c).until <= now());
      if (!passed) return r;
      const p = hot.get(key(passed))!;
      safely("log", () => logger.info("model_switch", { from: key(passed), to: key(entry), used: Math.round(p.at * 100), window: p.window }));
      return { ...r, switched: `Switched to ${entry.provider}/${r.model}: this request would take ${passed.provider}/${passed.id} to ${Math.round(p.at * 100)}% of its ${p.window} allowance.` };
    };

    const attempts: Attempt[] = [];
    const slow: CatalogEntry[] = [];
    for (const entry of order) {
      const base = { provider: entry.provider, model: entry.id } as const;
      if (hold && !isFree(entry)) {
        attempts.push({ ...base, outcome: "skipped", detail: hold, latencyMs: 0 });
        continue;
      }
      const off = offWhy(entry);
      if (off) {
        attempts.push({ ...base, outcome: "skipped", detail: `disabled after ${off}`, latencyMs: 0 });
        continue;
      }
      const until = coolFor(entry).until;
      if (until > now()) {
        const detail = Number.isFinite(until) ? `cooling down for ${Math.ceil((until - now()) / 1000)}s` : "the request is larger than this model's allowance";
        attempts.push({ ...base, outcome: "skipped", detail, latencyMs: 0 });
        continue;
      }
      // Another model that could answer right now? Then this one gets the short limit and no second try.
      const others = order.slice(order.indexOf(entry) + 1).some((c) => usable.includes(c) && !offWhy(c) && coolFor(c).until <= now());
      const quick = opts.quickTimeoutMs && others ? (req.fast ? Math.min(8_000, opts.quickTimeoutMs) : opts.quickTimeoutMs) : undefined;
      let r = await attempt(entry, req, attempts, quick);
      const failed = () => attempts.at(-1)?.errorKind ?? "UNKNOWN";
      if (!r && failed() === "TIMEOUT" && (quick || entry.timeoutMs)) slow.push(entry);
      for (let n = 0; !r && n < retry.attempts && RETRYABLE.has(failed()) && (!others || !isFree(entry) || failed() === "BAD_OUTPUT" || failed() === "NETWORK"); n++) {
        await sleep(retry.delayMs * (n + 1), req.signal);
        r = await attempt(entry, req, attempts, quick);
      }
      if (r) return noteSwitch(r, entry);
      if (slow.length >= 2) break; // two models too slow in a row: more likely a long answer than two broken models
    }
    // Every model asked was too slow under the short limit: ask the first once more with the full time.
    if (slow.length && !req.signal?.aborted) {
      const r = await attempt(slow[0]!, req, attempts, "full");
      if (r) return r;
    }

    const waiting = (hard: boolean) =>
      usable
        .filter((c) => !offWhy(c))
        .map((c) => ({ c, cool: coolFor(c) }))
        .filter((x) => x.cool.hard === hard && x.cool.until > now() && Number.isFinite(x.cool.until))
        .sort((a, b) => a.cool.until - b.cool.until)[0];

    // Everything was skipped for a short, self-imposed cooldown: rather than failing without
    // trying anything, try the model that frees up first. A server-given Retry-After is honored.
    if (attempts.every((a) => a.outcome === "skipped")) {
      const soonest = waiting(false);
      if (soonest) {
        const r = await attempt(soonest.c, req, attempts);
        if (r) return r;
      }
    }

    // Michael's rule (2026-11-16): never sit waiting while another model might answer. A rest is often an estimate
    // (the ledger's guess, a hung model's pause), and a refusal costs about a second, so before any wait every
    // resting model not yet asked in this request gets one try, the one due back soonest first.
    if (!req.signal?.aborted) {
      const asked = new Set(attempts.filter((a) => a.outcome === "failed").map((a) => `${a.provider}/${a.model}`));
      const resting = usable
        // A provider's own "come back at" (Retry-After, a used-up allowance) and an empty account are facts, not guesses.
        .filter((c) => !offWhy(c) && !(hold && !isFree(c)) && !asked.has(key(c)) && !coolFor(c).hard && state(c.provider).cooldownUntil <= now())
        .sort((a, b) => coolFor(a).until - coolFor(b).until)
        .slice(0, 20);
      for (const c of resting) {
        if (req.signal?.aborted) break;
        const r = await attempt(c, req, attempts, opts.quickTimeoutMs);
        if (r) return noteSwitch(r, c);
      }
    }

    // Every model is at its limit (e.g. the free tiers' per-minute caps). If one will be free again within the
    // waiting allowance, wait for it rather than failing a task halfway through. A model can be limited again
    // right after its wait, so keep going to whichever frees up next until the allowance is used.
    let soonestMs: number | undefined;
    for (let waited = 0; ; ) {
      const next = waiting(true);
      const waitMs = next ? Math.max(0, next.cool.until - now()) : Infinity;
      if (next) soonestMs = waitMs;
      if (!next || waited + waitMs > maxWait) break;
      const nextFree = next.c;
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
      } else if (kind !== "RATE_LIMIT" && kind !== "TOO_LARGE" && kind !== "TIMEOUT" && kind !== "SERVER" && kind !== "OVERLOADED" && kind !== "NETWORK" && kind !== "BAD_REQUEST") break; // a failure waiting will not fix
    }
    const back = soonestMs !== undefined && Number.isFinite(soonestMs) && soonestMs > 0
      ? ` Every model is at its limit; the first is free again in about ${soonestMs < 90_000 ? `${Math.ceil(soonestMs / 1000)} seconds` : `${Math.ceil(soonestMs / 60_000)} minutes`}.`
      : "";
    throw new ModelError("ALL_PROVIDERS_FAILED", `All model providers failed.${back}`, { attempts, ...(soonestMs !== undefined && Number.isFinite(soonestMs) ? { retryAfterMs: soonestMs } : {}) });
  }

  function providerStatus() {
    const seen: Partial<Record<ProviderId, ProviderHealth[]>> = {};
    for (const c of listCandidates()) {
      if (!opts.registry.has(c.provider)) continue;
      (seen[c.provider] ??= []).push(offWhy(c) ? "disabled" : cool(c).until > now() ? "cooling" : "ok");
    }
    // A provider is cooling only while every one of its models is, and off only when all of them are.
    const out: Partial<Record<ProviderId, ProviderHealth>> = {};
    for (const [id, list] of Object.entries(seen) as Array<[ProviderId, ProviderHealth[]]>) {
      out[id] = list.includes("ok") ? "ok" : list.includes("cooling") ? "cooling" : "disabled";
    }
    return out;
  }

  /** A model that accepts images is enabled and not resting (out of credit, bad key). */
  function canSee(): boolean {
    return listCandidates().some((c) => c.vision && opts.registry.has(c.provider) && !offWhy(c) && !(cool(c).hard && cool(c).until > now()));
  }

  function models(): ModelState[] {
    const seen = new Set<string>();
    const out: ModelState[] = [];
    const finish = (list: ModelState[]): ModelState[] => {
      const next = list.find((m) => m.state === "ready" && !m.saving) ?? list.find((m) => m.state === "ready");
      if (next) next.next = true;
      return list;
    };
    for (const c of listCandidates()) {
      if (!opts.registry.has(c.provider) || seen.has(key(c))) continue;
      seen.add(key(c));
      const off = offWhy(c);
      const until = cool(c).until;
      out.push({
        provider: c.provider, model: c.id, free: isFree(c), vision: Boolean(c.vision),
        state: off ? "off" : until > now() ? "resting" : "ready",
        readyInMs: off || until <= now() ? 0 : until - now(),
        ...(off ? { reason: off === "AUTH" ? "its key was refused" : off === "CONFIG" ? "the provider does not serve it" : off } : {}),
        usage: ledger.usage(key(c)),
        saving: switchAt < 1 && peak(ledger.usage(key(c))).at >= switchAt,
        next: false,
      });
    }
    return finish(out);
  }

  return { complete, providerStatus, canSee, models };
}
