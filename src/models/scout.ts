// The model scout (ADR-0089): once a day, read every free provider's model list, keep what is free, allowed by the
// provider's terms and fit for an agent (chat, tool calls, room for a task), and give each new model a small live
// test: one tool call and one answer. Models that pass join the rotation; models that disappear or keep failing
// leave it. The test is budgeted per provider, because some free allowances are per account (OpenRouter: 50
// requests a day for all its free models together) and every probe spends from them.
import { AGGREGATORS, NOT_CHAT, eligibleModel, freePricing as allZero, gatewayRefusal, isClaudeModel, modelVision, saysTrialOnly, strength } from "./free-providers.ts";
import type { Limits, RateInfo } from "./limits.ts";
import type { ErrorKind } from "./errors.ts";
import type { ChatMessage, ToolCall, ToolSpec } from "./types.ts";

export type ScoutStatus =
  | "verified" // passed the live test: in the rotation
  | "unchecked" // listed and suitable, not tested yet
  | "busy" // the test hit a rate limit, a timeout or a server error: tried again next run
  | "failed" // answered, but could not do the test (no tool call, wrong arguments, no answer)
  | "not-free" // the provider refused it on this account's free tier (paid only, no quota, out of credit)
  | "unavailable" // the provider no longer serves it to this account
  | "terms" // the provider's terms do not allow this use (trial / evaluation only)
  | "unsuitable"; // not a chat model, too small a context, no tool calls, or a price on its list

export interface ScoutModel {
  provider: string;
  model: string;
  status: ScoutStatus;
  reason?: string;
  firstSeen: string;
  lastSeen: string;
  lastChecked?: string;
  verifiedAt?: string;
  latencyMs?: number;
  context?: number;
  vision?: boolean;
  /** What the replies' headers said about this model's allowance. */
  limits?: Limits;
  /** Scans in a row it was missing from its provider's list (two and it is forgotten). */
  misses: number;
  /** Failed tests in a row while verified (two and it leaves the rotation). */
  fails: number;
}

export interface Terms {
  verdict: "ok" | "trial" | "no";
  note: string;
  url: string;
  checked: string;
}

export interface ProviderScan {
  listed: number;
  candidates: number;
  verified: number;
  probes: number;
  terms: Terms;
  listError?: string;
  at: string;
}

export interface ScoutState {
  version: 1;
  lastRunAt?: string;
  models: Record<string, ScoutModel>;
  providers: Record<string, ProviderScan>;
}

/**
 * Each provider's terms for its free use, as read on the date given. "trial" means the provider allows free use
 * for testing and evaluation only, not for an assistant that does real work; those are left out unless the owner
 * keeps them (IMPEX_SCOUT_TRIAL=keep).
 */
export const TERMS: Readonly<Record<string, Terms>> = {
  groq: { verdict: "ok", note: "free plan: limits per model (about 30 requests a minute, 1,000 a day)", url: "https://console.groq.com/docs/rate-limits", checked: "2026-12-02" },
  gemini: { verdict: "ok", note: "unpaid quota: Google may use prompts to improve its products and asks that sensitive data is not sent; limits per model", url: "https://ai.google.dev/gemini-api/terms", checked: "2026-12-02" },
  cerebras: { verdict: "ok", note: "free tier: about 1M tokens a day", url: "https://inference-docs.cerebras.ai/support/rate-limits", checked: "2026-12-02" },
  mistral: { verdict: "ok", note: "Experiment plan: free, prompts may train models unless switched off in the console", url: "https://mistral.ai/terms", checked: "2026-12-02" },
  openrouter: { verdict: "ok", note: "free models: 20 requests a minute and 50 a day for all free models together (1,000 a day after a one-time $10 purchase); free hosts may log prompts", url: "https://openrouter.ai/docs/api-reference/limits", checked: "2026-12-02" },
  nvidia: { verdict: "trial", note: "API Trial Terms 1.4: internal testing and evaluation only, not production", url: "https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf", checked: "2026-12-02" },
  ovh: { verdict: "ok", note: "anonymous free tier: 2 requests a minute per IP and model", url: "https://www.ovhcloud.com/en/public-cloud/ai-endpoints/", checked: "2026-12-02" },
  llm7: { verdict: "ok", note: "keyless turbo models answer; the free tier is no longer documented and may end", url: "https://llm7.io", checked: "2026-12-02" },
  pollinations: { verdict: "ok", note: "open anonymous tier: about one request every 45 seconds", url: "https://pollinations.ai", checked: "2026-12-02" },
  kilo: { verdict: "ok", note: "free models without an account: 200 requests an hour per IP; free hosts may log prompts", url: "https://kilo.ai/docs/gateway/authentication", checked: "2026-12-02" },
};
const UNKNOWN_TERMS: Terms = { verdict: "no", note: "terms not reviewed", url: "", checked: "" };

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

export function modelId(record: Record<string, unknown>): string | undefined {
  const raw = typeof record.id === "string" ? record.id : typeof record.name === "string" ? record.name : undefined;
  return raw?.replace(/^models\//, "");
}

function contextOf(r: Record<string, unknown>): number | undefined {
  const top = r.top_provider as { context_length?: unknown } | undefined;
  return num(r.context_length) ?? num(r.context_window) ?? num(r.inputTokenLimit) ?? num(top?.context_length);
}

/** What the provider's own list says about one model: a candidate for the test, or why not. */
export function judge(provider: string, r: Record<string, unknown>, trial: "skip" | "keep"): { model: string; context?: number; vision: boolean; status?: ScoutStatus; reason?: string } | undefined {
  const model = modelId(r);
  if (!model) return undefined;
  const context = contextOf(r);
  const out = { model, ...(context !== undefined ? { context } : {}), vision: modelVision(model, r) };
  const no = (status: ScoutStatus, reason: string) => ({ ...out, status, reason });
  if (isClaudeModel(model)) return no("unsuitable", "Claude is never used through a free provider");
  if (NOT_CHAT.test(model) || r.active === false) return no("unsuitable", "not a chat model");
  if (provider === "groq" && /safeguard|allam|compound|orpheus|playai|prompt-guard/i.test(model)) return no("unsuitable", "not a chat model");
  if (provider === "gemini" && /deep-research|antigravity|decision|gemma-3n/i.test(model)) return no("unsuitable", "an agent product, not a chat model");
  if (provider === "llm7" && (r.model_type !== "chat" || r.tier !== "turbo")) return no("unsuitable", "not served without a key");
  if (context !== undefined && context < 32_000) return no("unsuitable", `context ${context} tokens`);
  if (Array.isArray(r.supported_parameters) && !r.supported_parameters.includes("tools")) return no("unsuitable", "no tool calls");
  if (r.tools_calling === false) return no("unsuitable", "no tool calls");
  // A gateway's router is not a model: it picks one per request and can answer from a trial-only endpoint (E-43).
  const refusal = gatewayRefusal(provider, model);
  if (refusal === "router") return no("unsuitable", "a router that picks the model per request");
  if (provider === "openrouter" && !model.endsWith(":free")) return no("not-free", "not a free model");
  if (provider === "openrouter" && !allZero(r.pricing)) return no("not-free", "its listed price is not zero");
  if (provider === "kilo" && !(r.isFree === true && allZero(r.pricing))) return no("not-free", "not a free model");
  if (provider === "llm7" && r.usage_based_only === true) return no("not-free", "usage-based only");
  const trialOnly = (TERMS[provider] ?? UNKNOWN_TERMS).verdict === "trial" || saysTrialOnly(r);
  if ((TERMS[provider] ?? UNKNOWN_TERMS).verdict === "no") return no("terms", "terms not reviewed");
  // A trial endpoint resold by a gateway (an nvidia/ id, or an entry marked "Trial use only") never serves production
  // there, so it is not tested either, whatever IMPEX_SCOUT_TRIAL says: that setting speaks for NVIDIA's own provider.
  const gatewayTrial = refusal === "trial" || (AGGREGATORS.has(provider) && saysTrialOnly(r));
  if (gatewayTrial || (trialOnly && trial === "skip")) return no("terms", "trial / evaluation use only");
  return out;
}

// --- The live test ----------------------------------------------------------------------------------------------

export const PROBE_TOOL: ToolSpec = {
  name: "add",
  description: "Adds two numbers and returns the sum.",
  inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
};
export const PROBE_SYSTEM = "You are being checked by an automated test. Follow the instructions exactly.";
export const PROBE_ASK = "Use the add tool to add 17 and 25. After the tool answers, reply with the result as a number only.";

export interface ProbeRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  maxTokens: number;
}
export type ProbeReply =
  | { ok: true; text: string; toolCalls?: ToolCall[]; native?: unknown; rate?: RateInfo; ms: number }
  | { ok: false; kind: ErrorKind; status?: number; message: string; rate?: RateInfo; ms: number };
/** One call to exactly this model (no fallback to another). */
export type ProbeCall = (provider: string, model: string, req: ProbeRequest) => Promise<ProbeReply>;

function addedRight(call: ToolCall | undefined): boolean {
  if (!call || call.name !== PROBE_TOOL.name) return false;
  let input = call.input;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input) as unknown;
    } catch {
      return false;
    }
  }
  const { a, b } = (input ?? {}) as { a?: unknown; b?: unknown };
  return [Number(a), Number(b)].sort((x, y) => x - y).join() === "17,25";
}

/** A refusal that means "not on this account's free tier", from its kind and the provider's own words. */
function notFree(r: Extract<ProbeReply, { ok: false }>): boolean {
  if (r.kind === "BILLING" || r.status === 402) return true;
  return r.kind === "RATE_LIMIT" && /limit:?\s*0\b|free[_ -]?tier.*(not|unavailable)|not available (on|in) (the )?free|requires? (a )?(paid|billing)|insufficient (credit|balance|quota)|no (free )?quota/i.test(r.message);
}

type Verdict = { status: ScoutStatus; reason?: string; latencyMs?: number; rate?: RateInfo; calls: number };

/** The test: one tool call with the right arguments, then (for a model not tested before) the answer after the tool's result. */
export async function testModel(call: ProbeCall, provider: string, model: string, full: boolean): Promise<Verdict> {
  const ask: ChatMessage = { role: "user", text: PROBE_ASK };
  const req = { system: PROBE_SYSTEM, tools: [PROBE_TOOL], maxTokens: 2048 };
  const refused = (r: Extract<ProbeReply, { ok: false }>, calls: number): Verdict => {
    const base = { calls, ...(r.rate ? { rate: r.rate } : {}) };
    if (notFree(r)) return { ...base, status: "not-free", reason: "refused on the free tier" };
    if (r.kind === "AUTH" || r.kind === "CONFIG") return { ...base, status: "unavailable", reason: `refused (${r.status ?? r.kind})` };
    if (r.kind === "BAD_REQUEST" || r.kind === "BAD_OUTPUT" || r.kind === "TOO_LARGE") return { ...base, status: "failed", reason: `request refused (${r.status ?? r.kind})` };
    return { ...base, status: "busy", reason: r.kind.toLowerCase().replace(/_/g, " ") };
  };
  const first = await call(provider, model, { ...req, messages: [ask] });
  if (!first.ok) return refused(first, 1);
  const toolCall = first.toolCalls?.[0];
  if (!toolCall) return { status: "failed", reason: "did not call the tool", calls: 1, latencyMs: first.ms, ...(first.rate ? { rate: first.rate } : {}) };
  if (!addedRight(toolCall)) return { status: "failed", reason: "called the tool with the wrong arguments", calls: 1, latencyMs: first.ms };
  if (!full) return { status: "verified", calls: 1, latencyMs: first.ms, ...(first.rate ? { rate: first.rate } : {}) };
  const second = await call(provider, model, {
    ...req,
    messages: [
      ask,
      { role: "assistant", text: first.text, toolCalls: [toolCall], ...(first.native !== undefined ? { native: { provider: provider as never, content: first.native } } : {}) },
      { role: "tool", text: "42", toolCallId: toolCall.id },
    ],
  });
  if (!second.ok) return refused(second, 2);
  if (!/\b42\b/.test(second.text)) return { status: "failed", reason: "did not give the answer after the tool", calls: 2, latencyMs: first.ms };
  return { status: "verified", calls: 2, latencyMs: Math.round((first.ms + second.ms) / 2), ...(second.rate ?? first.rate ? { rate: (second.rate ?? first.rate)! } : {}) };
}

// --- One scan -----------------------------------------------------------------------------------------------------

export interface ScoutSource {
  id: string;
  /** The provider's model list, as it sends it. */
  list: () => Promise<Array<Record<string, unknown>>>;
  /** The most test calls one run may spend on it. */
  budget: number;
  /** Pause between two test calls. */
  gapMs: number;
}

export interface ScoutReport {
  at: string;
  added: string[];
  gone: string[];
  verified: number;
  providers: Record<string, ProviderScan & { models: string[] }>;
}

const DAY = 86_400_000;
const RECHECK_MS = 7 * DAY;

export interface ScoutOptions {
  sources: ScoutSource[];
  call: ProbeCall;
  state?: ScoutState;
  trial?: "skip" | "keep";
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Test again, once, what a rate limit or timeout stopped (the one-time sweep). */
  retryBusy?: boolean;
}

export function emptyState(): ScoutState {
  return { version: 1, models: {}, providers: {} };
}

function mergeLimits(old: Limits | undefined, rate: RateInfo | undefined): Limits | undefined {
  if (!rate?.limits) return old;
  return { ...old, ...rate.limits };
}

export async function runScout(opts: ScoutOptions): Promise<{ state: ScoutState; report: ScoutReport }> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const trial = opts.trial ?? "skip";
  const state: ScoutState = structuredClone(opts.state ?? emptyState());
  const at = new Date(now()).toISOString();
  const before = new Set(Object.entries(state.models).filter(([, m]) => m.status === "verified" && m.misses === 0).map(([k]) => k));

  await Promise.all(opts.sources.map(async (source) => {
    const terms = TERMS[source.id] ?? UNKNOWN_TERMS;
    const scan: ProviderScan = { listed: 0, candidates: 0, verified: 0, probes: 0, terms, at };
    state.providers[source.id] = scan;
    let records: Array<Record<string, unknown>>;
    try {
      records = await source.list();
    } catch (e) {
      // A list that cannot be read changes nothing: its models stay as they were.
      scan.listError = (e instanceof Error ? e.message : String(e)).slice(0, 120);
      scan.verified = verifiedModels(state, source.id).length;
      return;
    }
    const seen = new Set<string>();
    // Only what the list itself shows to be free, allowed and suitable is ever tested (never a model it prices).
    const testable = new Set<string>();
    // A list can name one model twice with different prices or terms: the entry that rules it out decides, so a
    // free entry beside a priced one never makes the model a candidate (E-43 audit, conflicting price records).
    const judged = new Map<string, NonNullable<ReturnType<typeof judge>>>();
    for (const r of records) {
      const j = judge(source.id, r, trial);
      if (!j) continue;
      const had = judged.get(j.model);
      if (!had || (!had.status && j.status)) judged.set(j.model, j);
    }
    for (const j of judged.values()) {
      seen.add(j.model);
      scan.listed++;
      const key = `${source.id}/${j.model}`;
      const old = state.models[key];
      const m: ScoutModel = old ?? { provider: source.id, model: j.model, status: "unchecked", firstSeen: at, lastSeen: at, misses: 0, fails: 0 };
      m.lastSeen = at;
      m.misses = 0;
      m.vision = j.vision;
      if (j.context !== undefined) m.context = j.context;
      if (j.status) {
        m.status = j.status;
        m.reason = j.reason!;
      } else {
        scan.candidates++;
        testable.add(j.model);
        // Left out before for its list entry or terms, suitable now: test it.
        if (m.status === "unsuitable" || m.status === "terms") {
          m.status = "unchecked";
          delete m.reason;
        }
      }
      state.models[key] = m;
    }
    for (const [key, m] of Object.entries(state.models)) {
      if (m.provider !== source.id || seen.has(m.model)) continue;
      m.misses++;
      if (m.misses >= 2) delete state.models[key];
    }

    // What to test this run: new models (strongest first), those a rate limit stopped, then week-old results.
    const mine = Object.values(state.models).filter((m) => m.provider === source.id && m.misses === 0 && testable.has(m.model));
    // A model refused for billing is asked again daily, so a free tier that comes back is noticed the next day.
    const stale = (m: ScoutModel) => !m.lastChecked || now() - Date.parse(m.lastChecked) >= (m.status === "not-free" ? DAY - 3_600_000 : RECHECK_MS);
    const rank = (m: ScoutModel) => (m.status === "unchecked" ? 0 : m.status === "busy" ? 1 : m.status === "verified" ? 2 : 3);
    const due = mine
      .filter((m) => m.status === "unchecked" || m.status === "busy" || (["verified", "failed", "not-free", "unavailable"].includes(m.status) && stale(m)))
      .sort((a, b) => rank(a) - rank(b) || strength(b.model) - strength(a.model));
    let spent = 0;
    // The sweep gives what a rate limit stopped one more try after a minute's rest.
    const again: ScoutModel[] = [];
    for (let i = 0; i < due.length + again.length; i++) {
      const retry = i >= due.length;
      const m = retry ? again[i - due.length]! : due[i]!;
      const full = m.status !== "verified";
      if (spent + (full ? 2 : 1) > source.budget) break;
      if (retry && i === due.length) await sleep(60_000);
      else if (spent > 0) await sleep(source.gapMs);
      const v = await testModel(opts.call, source.id, m.model, full);
      if (opts.retryBusy && !retry && v.status === "busy") again.push(m);
      spent += v.calls;
      m.lastChecked = new Date(now()).toISOString();
      const limits = mergeLimits(m.limits, v.rate);
      if (limits) m.limits = limits;
      if (v.status === "verified") {
        m.status = "verified";
        delete m.reason;
        m.verifiedAt = m.lastChecked;
        m.fails = 0;
        if (v.latencyMs !== undefined) m.latencyMs = v.latencyMs;
      } else if (m.status === "verified" && (v.status === "busy" || ++m.fails < 2)) {
        // One bad day is not the end: a verified model leaves after two failed tests in a row, never for a rate limit.
        m.reason = `last test: ${v.reason}`;
      } else {
        m.status = v.status;
        m.reason = v.reason!;
      }
    }
    scan.probes = spent;
    scan.verified = Object.values(state.models).filter((m) => m.provider === source.id && m.status === "verified" && m.misses === 0).length;
  }));

  state.lastRunAt = at;
  const after = new Set(Object.entries(state.models).filter(([, m]) => m.status === "verified" && m.misses === 0).map(([k]) => k));
  // A provider whose list could not be read did not change: its models are neither new nor gone.
  const providers: ScoutReport["providers"] = {};
  for (const [id, scan] of Object.entries(state.providers)) {
    if (!opts.sources.some((s) => s.id === id)) continue;
    providers[id] = { ...scan, models: verifiedModels(state, id) };
  }
  return {
    state,
    report: {
      at,
      added: [...after].filter((k) => !before.has(k)),
      gone: [...before].filter((k) => !after.has(k)),
      verified: after.size,
      providers,
    },
  };
}

/** The models of `provider` that passed the test and are on its list today, fastest first. */
export function verifiedModels(state: ScoutState | undefined, provider: string): string[] {
  if (!state) return [];
  return Object.values(state.models)
    // A file from before E-43 can call a gateway's router or an nvidia/ endpoint verified: those never count.
    .filter((m) => m.provider === provider && m.status === "verified" && m.misses === 0 && eligibleModel(provider, m.model))
    .sort((a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity))
    .map((m) => m.model);
}

/**
 * What the scout says a provider's rotation should be: its verified models; none when its terms rule it out;
 * undefined when the scout has nothing to say (never scanned, or nothing verified yet), so the old choice stands.
 */
export function scoutChoice(state: ScoutState | undefined, provider: string, trial: "skip" | "keep"): string[] | undefined {
  const scan = state?.providers[provider];
  if (!scan) return undefined;
  if (trial === "skip" && scan.terms.verdict === "trial") return [];
  if (scan.terms.verdict === "no") return [];
  const ids = verifiedModels(state, provider);
  if (ids.length) return ids;
  // Every model it has was refused for billing (Cerebras on 2026-12-02: 402 "payment required"): the provider is held
  // out until a daily test passes again.
  const tested = Object.values(state!.models).filter((m) => m.provider === provider && m.misses === 0 && m.lastChecked);
  if (tested.length && tested.every((m) => m.status === "not-free")) return [];
  return undefined;
}

const NAMES: Record<string, string> = { groq: "Groq", gemini: "Gemini", cerebras: "Cerebras", mistral: "Mistral", openrouter: "OpenRouter", nvidia: "NVIDIA", ovh: "OVHcloud", llm7: "LLM7", pollinations: "Pollinations", kilo: "Kilo" };

/** One short paragraph for Michael: how many models are usable, and what changed. */
export function summarize(report: ScoutReport): string {
  const per = Object.entries(report.providers).filter(([, p]) => p.models.length).sort((a, b) => b[1].models.length - a[1].models.length)
    .map(([id, p]) => `${NAMES[id] ?? id} ${p.models.length}`).join(", ");
  const name = (key: string) => key.replace("/", ": ");
  const parts = [`Model scout: ${report.verified} free models pass the test${per ? ` (${per})` : ""}.`];
  if (report.added.length) parts.push(`New: ${report.added.slice(0, 8).map(name).join(", ")}${report.added.length > 8 ? ` and ${report.added.length - 8} more` : ""}.`);
  if (report.gone.length) parts.push(`Gone: ${report.gone.slice(0, 8).map(name).join(", ")}${report.gone.length > 8 ? ` and ${report.gone.length - 8} more` : ""}.`);
  return parts.join(" ");
}

/** Test budgets: calls per run, and the pause between calls. OpenRouter's 50 a day are shared with real work. */
export const BUDGETS: Readonly<Record<string, { daily: number; sweep: number; gapMs: number }>> = {
  groq: { daily: 30, sweep: 40, gapMs: 2_500 },
  gemini: { daily: 40, sweep: 120, gapMs: 4_000 },
  cerebras: { daily: 10, sweep: 10, gapMs: 2_500 },
  mistral: { daily: 30, sweep: 80, gapMs: 1_500 },
  openrouter: { daily: 6, sweep: 24, gapMs: 3_500 },
  nvidia: { daily: 30, sweep: 80, gapMs: 1_600 },
  ovh: { daily: 30, sweep: 60, gapMs: 1_000 },
  llm7: { daily: 8, sweep: 12, gapMs: 2_000 },
  pollinations: { daily: 2, sweep: 4, gapMs: 46_000 },
  kilo: { daily: 20, sweep: 40, gapMs: 1_500 },
};
