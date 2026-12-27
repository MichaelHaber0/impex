// The free-model probe (ADR-0175): lists what each switched-on free provider offers, calls each model once with a tiny
// request (and once more with a tool, to measure whether it takes tool calls), and says which really answered. Nothing
// here spends money: only providers and models IMPEX already treats as free (`FREE_PROVIDERS`, `eligibleModel`), a few
// dozen tokens a call, paced by each provider's own rate, and a provider that keeps answering 429 is left alone for the
// rest of the run. `scripts/probe-free-models.ts` is the command line; the public broker's reviewed file is built from
// its JSON (`src/billing/policy-builder.ts`). Tests give it a stub `fetch`.
import { ProviderFailure } from "./errors.ts";
import {
  BROKER_PROVIDERS, GROQ_BASE_URL, NOT_CHAT, PROVIDER_TERMS, eligibleModel, groqChatModels, isClaudeModel, keepsDataPrivate, listModelRecords, modelVision,
  pickModels, resolveBaseUrl, secondNames, type FreeProvider,
} from "./free-providers.ts";
import { OpenAiCompatProvider } from "./providers/openai-compat.ts";
import type { AdapterRequest, ProviderId, ToolSpec } from "./types.ts";

export interface ProbeTarget {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey?: string;
  /** Needs a key the owner holds (false: open to everyone, or the service's own anonymous key). */
  keyed: boolean;
  /** Judged by its own list entry or name; the live test only checks it does not break on a picture when asked to. */
  vision: boolean;
  /** Only found through `probeAlso` (a model that may lack tool calls). */
  extra?: boolean;
  /** The context window in tokens, when the provider's own list gives one. */
  context?: number;
  /** Where the number "outputTokens" can be capped for this provider. */
  maxOutputTokens: number;
  timeoutMs: number;
  /** Requests a minute the provider is known to allow (the probe paces itself by it). */
  rpm: number;
}

export type ProbeStatus = "answered" | "rate-limited" | "refused" | "failed" | "skipped";
export interface ProbeResult {
  provider: string;
  model: string;
  status: ProbeStatus;
  /** Whether the model made a tool call when asked (null: not tested because the plain call failed). */
  tools: boolean | null;
  vision: boolean;
  keyed: boolean;
  /** What the provider's own terms say it does with prompts (PROVIDER_TERMS), and whether private data may go there. */
  dataUse: string;
  privateOk: boolean;
  /** The listed context window in tokens (the broker's file must not claim a bigger one). */
  context?: number;
  ms: number;
  httpStatus?: number;
  detail?: string;
  at: string;
}

export interface ProbeOptions {
  /** Providers and keys, as `loadConfig(env).freeProviders` gives them. */
  providers: Array<{ id: string; baseUrl: string; apiKey?: string }>;
  groqKey?: string;
  cloudflareAccountId?: string;
  fetch?: typeof fetch;
  /** Most models tried per provider (default 40) and in all (default 200). */
  perProvider?: number;
  maxCalls?: number;
  /** Only these providers. */
  only?: readonly string[];
  /** Also try a picture on models that claim vision. */
  vision?: boolean;
  /** Skip the tool test (halves the calls). */
  noTools?: boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onResult?: (r: ProbeResult) => void;
}

const PING: ToolSpec = { name: "ping", description: "Reports a number back. Call it when asked.", inputSchema: { type: "object", properties: { value: { type: "number" } }, required: ["value"] } };
/** A 1x1 white PNG. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const DEFAULT_RPM = 20;

/** The context window a list entry states, in tokens: OpenAI-style `context_length`, Groq's number, LLM7's `{tokens}`, Cloudflare's `context`. */
function listedContext(m: Record<string, unknown>): number | undefined {
  const w = m.context_length ?? m.context_window ?? m.context ?? (m.top_provider as { context_length?: unknown } | undefined)?.context_length;
  const n = Number(typeof w === "object" && w !== null ? (w as { tokens?: unknown }).tokens : w);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** The ids a provider's list gives that IMPEX may call: free, a chat model, not a router, not Claude. */
function listedIds(p: FreeProvider, records: Array<Record<string, unknown>>): { ids: string[]; extra: Set<string>; vision: Map<string, boolean>; context: Map<string, number> } {
  const usable = p.usable ?? ((m: Record<string, unknown>) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"));
  const vision = new Map<string, boolean>();
  const context = new Map<string, number>();
  const named = (m: Record<string, unknown>) => String(m.id ?? m.name ?? "").replace(/^models\//, "");
  const chat: string[] = [];
  const extra = new Set<string>();
  const again = secondNames(records.filter(usable));
  for (const m of records) {
    const id = named(m);
    if (!id || isClaudeModel(id) || !eligibleModel(p.id, id)) continue;
    vision.set(id, modelVision(id, m));
    const window = listedContext(m);
    if (window) context.set(id, window);
    if (p.probeAlso?.test(id) && !NOT_CHAT.test(id) && !/guard|embed|tts|speech|audio|image|live/i.test(id)) { extra.add(id); continue; }
    if (usable(m) && !p.avoid.test(id) && !again.has(id)) chat.push(id);
  }
  return { ids: [...new Set(chat)], extra, vision, context };
}

/** Every model the probe would call, per provider, best first (the order the rotation would take them). */
export async function enumerateTargets(o: ProbeOptions): Promise<{ targets: ProbeTarget[]; listed: Record<string, number | string>; speech: Array<{ provider: string; model: string }> }> {
  const fetchFn = o.fetch ?? fetch;
  const targets: ProbeTarget[] = [];
  const listed: Record<string, number | string> = {};
  const speech: Array<{ provider: string; model: string }> = [];
  const perProvider = o.perProvider ?? 40;
  const want = (id: string) => !o.only?.length || o.only.includes(id);

  const sources: Array<{ p: FreeProvider; baseUrl: string; apiKey?: string; keyed: boolean }> = [];
  for (const on of o.providers) {
    const p = BROKER_PROVIDERS.find((f) => f.id === on.id);
    if (p && p.id !== "ollama" && p.id !== "modelhost" && want(p.id)) sources.push({ p, baseUrl: on.baseUrl, ...(on.apiKey ? { apiKey: on.apiKey } : {}), keyed: Boolean(on.apiKey) && !p.keyless });
  }
  // Text-only endpoints are not in the owner's provider list; the probe tries them with their own anonymous key.
  for (const p of BROKER_PROVIDERS) {
    if (p.anonymousKey && want(p.id) && !sources.some((s) => s.p.id === p.id)) sources.push({ p, baseUrl: p.baseUrl, apiKey: p.anonymousKey, keyed: false });
  }

  await Promise.all(sources.map(async ({ p, baseUrl, apiKey, keyed }) => {
    const resolved = resolveBaseUrl(baseUrl, o.cloudflareAccountId);
    if (!resolved) { listed[p.id] = "no account id"; return; }
    try {
      const records = await listModelRecords(resolved, apiKey, fetchFn);
      const { ids, extra, vision, context } = listedIds(p, records);
      listed[p.id] = records.length;
      const picked = pickModels(p, ids, perProvider);
      for (const model of picked) targets.push(target(p, resolved, apiKey, keyed, model, vision.get(model) ?? p.vision, false, context.get(model)));
      for (const model of [...extra].slice(0, Math.max(0, perProvider - picked.length))) targets.push(target(p, resolved, apiKey, keyed, model, vision.get(model) ?? false, true, context.get(model)));
    } catch (e) { listed[p.id] = `list failed: ${e instanceof Error ? e.message : String(e)}`; }
  }));

  if (o.groqKey && want("groq")) {
    try {
      const records = await listModelRecords(GROQ_BASE_URL, o.groqKey, fetchFn);
      listed.groq = records.length;
      for (const m of groqChatModels(records)) {
        const context = listedContext(records.find((r) => r.id === m.id) ?? {});
        targets.push({ provider: "groq", model: m.id, baseUrl: GROQ_BASE_URL, apiKey: o.groqKey, keyed: true, vision: modelVision(m.id), ...(context ? { context } : {}), maxOutputTokens: m.maxOutputTokens, timeoutMs: 45_000, rpm: 20 });
      }
      for (const m of records) if (typeof m.id === "string" && /whisper/i.test(m.id)) speech.push({ provider: "groq", model: m.id });
    } catch (e) { listed.groq = `list failed: ${e instanceof Error ? e.message : String(e)}`; }
  }
  for (const t of targets) if (/whisper/i.test(t.model)) speech.push({ provider: t.provider, model: t.model });
  return { targets, listed, speech };
}

function target(p: FreeProvider, baseUrl: string, apiKey: string | undefined, keyed: boolean, model: string, vision: boolean, extra: boolean, context?: number): ProbeTarget {
  return { provider: p.id, model, baseUrl, ...(apiKey ? { apiKey } : {}), keyed, vision: vision && (p.vision || modelVision(model)), ...(extra ? { extra: true } : {}), ...(context ? { context } : {}), maxOutputTokens: Math.min(p.maxOutputTokens, 1024), timeoutMs: Math.min(p.timeoutMs ?? 45_000, 90_000), rpm: p.limits?.rpm ?? DEFAULT_RPM };
}

const FREE_PRICE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function request(t: ProbeTarget, text: string, o: { tools?: boolean; image?: boolean }): AdapterRequest {
  return {
    model: { provider: t.provider as ProviderId, id: t.model, maxOutputTokens: t.maxOutputTokens, priceUsdPerMTok: FREE_PRICE, pricesCheckedOn: "probe" },
    system: "You are a terse test assistant.",
    messages: [{ role: "user", text, ...(o.image ? { images: [{ mediaType: "image/png" as const, data: PIXEL }] } : {}) }],
    maxTokens: Math.min(t.maxOutputTokens, o.tools ? 400 : 200),
    signal: AbortSignal.timeout(t.timeoutMs),
    ...(o.tools ? { tools: [PING] } : {}),
  };
}

function classify(e: unknown): { status: ProbeStatus; httpStatus?: number; detail: string } {
  const f = e instanceof ProviderFailure ? e : undefined;
  const httpStatus = f?.status ?? (typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : undefined);
  const detail = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 160);
  if (httpStatus === 429 || /rate.?limit|too many|free usage limit|allowance/i.test(detail)) return { status: "rate-limited", ...(httpStatus ? { httpStatus } : {}), detail };
  if (httpStatus === 401 || httpStatus === 402 || httpStatus === 403 || httpStatus === 404 || /payment|billing|not.?found|forbidden|unauthori[sz]ed/i.test(detail)) return { status: "refused", ...(httpStatus ? { httpStatus } : {}), detail };
  return { status: "failed", ...(httpStatus ? { httpStatus } : {}), detail };
}

/** One model: a plain call, then a tool call (and a picture when asked). Never throws. */
export async function probeModel(t: ProbeTarget, o: Pick<ProbeOptions, "fetch" | "now" | "vision" | "noTools">): Promise<ProbeResult> {
  const now = o.now ?? Date.now;
  const adapter = new OpenAiCompatProvider({ baseUrl: t.baseUrl, ...(t.apiKey ? { apiKey: t.apiKey } : {}), id: t.provider as ProviderId, maxHistoryChars: 8_000, ...(o.fetch ? { fetch: o.fetch } : {}) });
  const terms = PROVIDER_TERMS[t.provider as ProviderId];
  const base = { provider: t.provider, model: t.model, vision: t.vision, keyed: t.keyed, dataUse: terms?.dataUse ?? "unknown", privateOk: keepsDataPrivate(t.provider, t.model), ...(t.context ? { context: t.context } : {}), at: new Date(now()).toISOString() };
  const started = now();
  try {
    const res = await adapter.complete(request(t, "Reply with the single word OK.", {}));
    if (!res.text.trim() && !res.toolCalls?.length) return { ...base, status: "failed", tools: null, ms: now() - started, detail: "empty answer" };
    let tools: boolean | null = null;
    if (!o.noTools) {
      try {
        const r = await adapter.complete(request(t, "Call the ping tool with value 7. Do not answer in words.", { tools: true }));
        tools = Boolean(r.toolCalls?.some((c) => c.name === "ping"));
      } catch (e) {
        // The provider refusing a request that carries tools (400, 404, 422) means it has none; a 429, a timeout or a dropped
        // connection says nothing about tools, so the result stays unmeasured (null) and the builder leaves the file's value.
        const { httpStatus } = classify(e);
        tools = httpStatus === 400 || httpStatus === 404 || httpStatus === 422 ? false : null;
      }
    }
    let seesPictures = t.vision;
    if (o.vision && t.vision) {
      try { await adapter.complete(request(t, "Reply with the single word OK.", { image: true })); } catch { seesPictures = false; }
    }
    return { ...base, vision: seesPictures, status: "answered", tools, ms: now() - started };
  } catch (e) {
    return { ...base, ...classify(e), tools: null, ms: now() - started };
  }
}

/** Runs the whole probe. Each provider's models go one after another at the provider's own pace; providers run side by side. */
export async function runProbe(o: ProbeOptions): Promise<{ results: ProbeResult[]; listed: Record<string, number | string>; speech: Array<{ provider: string; model: string }> }> {
  const { targets, listed, speech } = await enumerateTargets(o);
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const results: ProbeResult[] = [];
  let calls = 0;
  const maxCalls = o.maxCalls ?? 200;
  const byProvider = new Map<string, ProbeTarget[]>();
  for (const t of targets) byProvider.set(t.provider, [...(byProvider.get(t.provider) ?? []), t]);
  await Promise.all([...byProvider.values()].map(async (list) => {
    let resting = 0;
    for (const [i, t] of list.entries()) {
      const skipped = (detail: string): ProbeResult => ({ provider: t.provider, model: t.model, status: "skipped", tools: null, vision: t.vision, keyed: t.keyed, dataUse: PROVIDER_TERMS[t.provider as ProviderId]?.dataUse ?? "unknown", privateOk: keepsDataPrivate(t.provider, t.model), ms: 0, detail, at: new Date((o.now ?? Date.now)()).toISOString() });
      let r: ProbeResult;
      if (resting >= 3) r = skipped("provider kept answering 429; left alone for this run");
      else if (calls >= maxCalls) r = skipped("call budget used");
      else {
        const used = (o.noTools ? 1 : 2) + (o.vision && t.vision ? 1 : 0); // calls probeModel makes for this target
        calls += used;
        r = await probeModel(t, o);
        resting = r.status === "rate-limited" ? resting + 1 : 0;
        if (i < list.length - 1) await sleep(Math.max(500, Math.ceil(60_000 / t.rpm)) * used);
      }
      results.push(r);
      o.onResult?.(r);
    }
  }));
  return { results, listed, speech };
}

export interface ProbeSummary {
  /** Distinct provider/model pairs that answered a plain call. */
  verified: number;
  withTools: number;
  textOnly: number;
  withVision: number;
  /** Of the verified ones: kept off training by their provider's own terms. */
  privateOk: number;
  keyless: number;
  byProvider: Record<string, { tried: number; answered: number; tools: number; rateLimited: number; refused: number; failed: number }>;
}

export function summarizeProbe(results: readonly ProbeResult[]): ProbeSummary {
  const s: ProbeSummary = { verified: 0, withTools: 0, textOnly: 0, withVision: 0, privateOk: 0, keyless: 0, byProvider: {} };
  const seen = new Set<string>();
  for (const r of results) {
    const p = (s.byProvider[r.provider] ??= { tried: 0, answered: 0, tools: 0, rateLimited: 0, refused: 0, failed: 0 });
    if (r.status === "skipped") continue;
    p.tried++;
    if (r.status === "rate-limited") p.rateLimited++;
    else if (r.status === "refused") p.refused++;
    else if (r.status === "failed") p.failed++;
    if (r.status !== "answered") continue;
    p.answered++;
    if (r.tools) p.tools++;
    const key = `${r.provider}/${r.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    s.verified++;
    if (r.tools) s.withTools++; else if (r.tools === false) s.textOnly++;
    if (r.vision) s.withVision++;
    if (r.privateOk) s.privateOk++;
    if (!r.keyed) s.keyless++;
  }
  return s;
}
