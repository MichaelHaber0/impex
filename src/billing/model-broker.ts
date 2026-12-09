// The model broker (ADR-0100): the only way the network-less public service reaches an AI provider. The public
// service keeps its $0 gate (src/public/model-gate.ts) and asks for one completion over the broker socket; the broker
// holds the provider keys and checks the request again on its own: the model must be priced at exactly $0 in the
// broker's own root-owned provider file, the provider's terms must be reviewed as allowing end users, the provider
// account's daily pool (kept below the provider's own allowance) must have room, and a provider that reports a billing
// problem is stopped for the rest of the day. Nothing in a request can choose a URL, a key or a price.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { FREE_PROVIDERS, GROQ_BASE_URL, resolveBaseUrl } from "../models/free-providers.ts";
import { ProviderFailure } from "../models/errors.ts";
import { OpenAiCompatProvider } from "../models/providers/openai-compat.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId } from "../models/types.ts";
import { ModelGate, type Candidate, type ProviderPolicy } from "../public/model-gate.ts";

const DAY = 86_400_000;
/** Kept below the provider account's own allowance, like the gate's pool. */
export const BROKER_SAFETY = 0.9;
export const MAX_OUTPUT = 2048;
export const MAX_BODY = 256 * 1024;

const text = (max: number) => z.string().max(max);
const toolCall = z.object({ id: text(200), name: text(100), input: z.unknown() }).strict();
const message = z.object({
  role: z.enum(["user", "assistant", "tool"]),
  text: text(20_000),
  toolCalls: z.array(toolCall).max(8).optional(),
  toolCallId: text(200).optional(),
  isError: z.boolean().optional(),
}).strict();
export const completionRequest = z.object({
  provider: text(40).min(1),
  model: text(160).min(1),
  system: text(12_000),
  messages: z.array(message).min(1).max(48),
  maxTokens: z.number().int().min(1).max(MAX_OUTPUT),
  tools: z.array(z.object({ name: text(100), description: text(2000), inputSchema: z.record(z.string(), z.unknown()) }).strict()).max(16).optional(),
}).strict();
export type CompletionRequest = z.infer<typeof completionRequest>;

/** What the broker sends back: the reply only, never the provider's raw answer or headers. */
export interface CompletionReply {
  text: string;
  model: string;
  stopReason: AdapterResult["stopReason"];
  tokens: AdapterResult["tokens"];
  toolCalls?: AdapterResult["toolCalls"];
}

export type BrokerAnswer =
  | { status: 200; body: CompletionReply }
  | { status: 400 | 403 | 429 | 502 | 503; body: { error: "invalid" | "refused" | "not-connected" | "pool-limit" | "busy" | "stopped" | "provider"; reason?: string; retryAfterMs?: number } };

/** Daily request and token counts per provider account, in the broker's own SQLite file (survives restarts). */
export class ModelPool {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS model_pool (provider TEXT NOT NULL, day INTEGER NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL, stopped TEXT, PRIMARY KEY (provider, day));
      CREATE TABLE IF NOT EXISTS model_stops (provider TEXT PRIMARY KEY, reason TEXT NOT NULL, stopped_at INTEGER NOT NULL);`);
  }

  /** A stop that outlives the day (the owner's emergency stop): only the owner lifts it, by removing the row. */
  private halted(provider: string): string | undefined {
    const r = this.db.prepare("SELECT reason FROM model_stops WHERE provider IN ('*', ?) LIMIT 1").get(provider) as { reason: string } | undefined;
    return r?.reason;
  }

  private row(provider: string, day: number) {
    this.db.prepare("INSERT OR IGNORE INTO model_pool VALUES (?, ?, 0, 0, NULL)").run(provider, day);
    return this.db.prepare("SELECT requests, tokens, stopped FROM model_pool WHERE provider = ? AND day = ?").get(provider, day) as { requests: number; tokens: number; stopped: string | null };
  }

  /** Takes one request and `tokens` from today's pool, all or nothing. */
  take(provider: string, tokens: number, pool: ProviderPolicy["pool"], now: number): "ok" | "pool-limit" | "stopped" {
    const day = Math.floor(now / DAY);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = this.row(provider, day);
      if (r.stopped || this.halted(provider)) { this.db.exec("COMMIT"); return "stopped"; }
      if (r.requests + 1 > Math.floor(pool.requestsPerDay * BROKER_SAFETY) || r.tokens + tokens > Math.floor(pool.tokensPerDay * BROKER_SAFETY)) {
        this.db.exec("COMMIT");
        return "pool-limit";
      }
      this.db.prepare("UPDATE model_pool SET requests = requests + 1, tokens = tokens + ? WHERE provider = ? AND day = ?").run(tokens, provider, day);
      this.db.exec("COMMIT");
      return "ok";
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  /** Corrects the reserved tokens to what the provider reported (never below zero). */
  adjust(provider: string, diff: number, now: number) {
    this.db.prepare("UPDATE model_pool SET tokens = MAX(0, tokens + ?) WHERE provider = ? AND day = ?").run(diff, provider, Math.floor(now / DAY));
  }

  /** Stops a provider until the next UTC day (a billing complaint the provider reported). */
  stop(provider: string, reason: string, now: number) {
    const day = Math.floor(now / DAY);
    this.row(provider, day);
    this.db.prepare("UPDATE model_pool SET stopped = ? WHERE provider = ? AND day = ?").run(reason.slice(0, 80), provider, day);
  }

  /**
   * Stops a provider ("*": every provider, also ones whose key is added later) until the owner lifts it. The owner's
   * emergency stop must not lift itself at 00:00 UTC, like the billing firewall's own stop (billing_stops).
   */
  halt(provider: string, reason: string, now: number) {
    this.db.prepare("INSERT INTO model_stops VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(provider, reason.slice(0, 80), now);
  }

  usage(now: number): { provider: string; requests: number; tokens: number; stopped: string | null }[] {
    const rows = this.db.prepare("SELECT provider, requests, tokens, stopped FROM model_pool WHERE day = ? ORDER BY provider").all(Math.floor(now / DAY)) as { provider: string; requests: number; tokens: number; stopped: string | null }[];
    return rows.map((r) => ({ ...r, stopped: r.stopped ?? this.halted(r.provider) ?? null }));
  }
}

/**
 * One transport per provider whose key the broker was given (IMPEX_BROKER_<KEY NAME>, e.g. IMPEX_BROKER_GROQ_API_KEY).
 * Base URLs are fixed in code; keyless endpoints are never used (no account, so no known allowance or terms).
 */
export function modelTransports(env: Record<string, string | undefined>, fetchFn?: typeof fetch): Map<string, Pick<ProviderAdapter, "complete">> {
  const out = new Map<string, Pick<ProviderAdapter, "complete">>();
  const add = (id: string, baseUrl: string, keyEnv: string) => {
    const apiKey = env[`IMPEX_BROKER_${keyEnv}`]?.trim();
    // Cloudflare's address names the account: the broker's own one (ADR-0160). Without it the key is not used.
    const url = apiKey ? resolveBaseUrl(baseUrl, env.IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID) : undefined;
    if (apiKey && url) out.set(id, new OpenAiCompatProvider({ baseUrl: url, apiKey, id: id as ProviderId, maxHistoryChars: 120_000, ...(fetchFn ? { fetch: fetchFn } : {}) }));
  };
  add("groq", GROQ_BASE_URL, "GROQ_API_KEY");
  for (const p of FREE_PROVIDERS) if (p.keyEnv && !p.keyless && p.id !== "ollama") add(p.id, p.baseUrl, p.keyEnv);
  return out;
}

export interface ModelBrokerOptions {
  /** Re-read on every request: the broker's own root-owned copy of the reviewed provider file. */
  policies: () => { policies: ProviderPolicy[]; candidates: Candidate[] };
  transports: Map<string, Pick<ProviderAdapter, "complete">>;
  pool: ModelPool;
  now?: () => number;
  /** Calls in flight per provider (the free tiers limit requests per minute too). */
  maxInFlight?: number;
  timeoutMs?: number;
}

export function modelBroker(o: ModelBrokerOptions) {
  const now = o.now ?? Date.now;
  const inFlight = new Map<string, number>();
  const maxInFlight = o.maxInFlight ?? 4;

  async function complete(raw: unknown): Promise<BrokerAnswer> {
    const parsed = completionRequest.safeParse(raw);
    if (!parsed.success) return { status: 400, body: { error: "invalid" } };
    const req = parsed.data;
    let loaded;
    try { loaded = o.policies(); } catch { return { status: 503, body: { error: "refused", reason: "provider file unreadable" } }; }
    const candidate = loaded.candidates.find((c) => c.provider === req.provider && c.model === req.model);
    const policy = loaded.policies.find((p) => p.provider === req.provider);
    const refusal = candidate ? ModelGate.refusal(candidate, policy, false) : "model not listed";
    if (refusal || !policy || !candidate) return { status: 403, body: { error: "refused", reason: refusal ?? "model not listed" } };
    if (req.tools?.length && !candidate.tools) return { status: 403, body: { error: "refused", reason: "model has no tool calls" } };
    const transport = o.transports.get(req.provider);
    if (!transport) return { status: 503, body: { error: "not-connected" } };
    const chars = req.system.length + req.messages.reduce((n, m) => n + m.text.length + (m.toolCalls ? JSON.stringify(m.toolCalls).length : 0), 0) + (req.tools ? JSON.stringify(req.tools).length : 0);
    const reserved = Math.ceil(chars / 3.5) + req.maxTokens;
    if (reserved > candidate.context) return { status: 400, body: { error: "invalid", reason: "too large for this model" } };
    if ((inFlight.get(req.provider) ?? 0) >= maxInFlight) return { status: 429, body: { error: "busy", retryAfterMs: 2000 } };
    const t = now();
    const taken = o.pool.take(req.provider, reserved, policy.pool, t);
    if (taken === "stopped") return { status: 503, body: { error: "stopped" } };
    if (taken === "pool-limit") return { status: 429, body: { error: "pool-limit", retryAfterMs: (Math.floor(t / DAY) + 1) * DAY - t } };
    inFlight.set(req.provider, (inFlight.get(req.provider) ?? 0) + 1);
    try {
      const adapterReq: AdapterRequest = {
        model: { provider: req.provider as ProviderId, id: req.model, maxOutputTokens: req.maxTokens, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "broker" },
        system: req.system, messages: req.messages as ChatMessage[], maxTokens: req.maxTokens,
        ...(req.tools?.length ? { tools: req.tools } : {}),
        signal: AbortSignal.timeout(o.timeoutMs ?? 25_000),
      };
      const res = await transport.complete(adapterReq);
      const used = res.tokens.input + res.tokens.output + res.tokens.cacheRead;
      if (used > 0) o.pool.adjust(req.provider, used - reserved, t);
      return { status: 200, body: { text: res.text, model: res.model, stopReason: res.stopReason, tokens: res.tokens, ...(res.toolCalls?.length ? { toolCalls: res.toolCalls } : {}) } };
    } catch (e) {
      // A failed call is charged the whole reservation: it may still have used the provider's allowance.
      const f = e instanceof ProviderFailure ? e : undefined;
      if (f?.billing) o.pool.stop(req.provider, "provider-reported-billing", t);
      if (f?.status === 429) return { status: 429, body: { error: "provider", ...(f.retryAfterMs !== undefined ? { retryAfterMs: f.retryAfterMs } : {}) } };
      // The provider refused what was sent (not the model's own output): the caller's fault, so its breaker is spared.
      if (f?.status && f.status >= 400 && f.status < 500 && !f.badOutput && !f.billing && f.status !== 401 && f.status !== 403) return { status: 400, body: { error: "invalid", reason: "provider refused the request" } };
      return { status: 502, body: { error: "provider" } };
    } finally {
      inFlight.set(req.provider, (inFlight.get(req.provider) ?? 1) - 1);
    }
  }

  return {
    complete,
    usage: () => o.pool.usage(now()),
    stopAll: () => o.pool.halt("*", "owner-emergency-stop", now()),
  };
}
export type ModelBroker = ReturnType<typeof modelBroker>;
