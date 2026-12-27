// What IMPEX has learned about each model's allowance, and how much of it is used (ADR-0028).
// Free tiers differ (requests or tokens, per minute or per day) and change without notice, so nothing here
// is a table of promises: the ledger reads what each provider says in its reply headers and in its
// "rate limit" refusals, counts what IMPEX itself sent, and remembers it across restarts
// (data/model-limits.json). The router asks it before every call: "can this model take this request now,
// and if not, when?" - so a model that is out of allowance is skipped instead of being asked and refused.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";

/** Requests or tokens, per minute or per day. */
export type Meter = "rpm" | "rpd" | "tpm" | "tpd";
export const METERS: readonly Meter[] = ["rpm", "tpm", "rpd", "tpd"];
export type Limits = Partial<Record<Meter, number>>;

/** What is left of one allowance, and in how many ms it is full again. */
export interface Gauge {
  remaining: number;
  resetMs?: number;
}

/** What one reply (or refusal) said about the allowance. */
export interface RateInfo {
  limits?: Limits;
  left?: Partial<Record<Meter, Gauge>>;
}

const WINDOW_MS: Record<Meter, number> = { rpm: 60_000, tpm: 60_000, rpd: 86_400_000, tpd: 86_400_000 };
const DAY_MS = 86_400_000;

/** "1m26.4s", "735ms", "6s", "2h", a number of seconds, or a point in time (epoch seconds or ms). */
export function parseDuration(raw: string, nowMs: number = Date.now()): number | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 1e11) return Math.max(0, n - nowMs); // epoch ms
    if (n > 1e9) return Math.max(0, n * 1000 - nowMs); // epoch seconds
    return n * 1000;
  }
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(ms|h|m|s)/g)) {
    matched = true;
    total += Number(m[1]) * (m[2] === "ms" ? 1 : m[2] === "s" ? 1000 : m[2] === "m" ? 60_000 : 3_600_000);
  }
  return matched ? total : undefined;
}

type HeaderSource = Headers | Record<string, string | null | undefined> | undefined | null;

function eachHeader(h: HeaderSource, fn: (name: string, value: string) => void): void {
  if (!h) return;
  if (typeof (h as Headers).forEach === "function") (h as Headers).forEach((v, k) => fn(k.toLowerCase(), v));
  else for (const [k, v] of Object.entries(h as Record<string, string | null | undefined>)) if (typeof v === "string") fn(k.toLowerCase(), v);
}

/**
 * The rate-limit headers of a reply, whatever dialect: OpenAI/Groq (`x-ratelimit-remaining-tokens`),
 * Cerebras (`...-requests-day`, `...-tokens-minute`), OVH (`x-ratelimit-remaining-minute`), the IETF draft
 * (`ratelimit-remaining`, `ratelimit-reset`) and OpenRouter (`x-ratelimit-reset` as a time).
 * `requests`: what an unlabelled request allowance counts (Groq's is per day).
 */
export function parseRateHeaders(headers: HeaderSource, opts: { requests?: "minute" | "day"; now?: number } = {}): RateInfo | undefined {
  const now = opts.now ?? Date.now();
  const found = new Map<string, { limit?: number; remaining?: number; resetMs?: number }>();
  eachHeader(headers, (name, value) => {
    const m = /^(?:x-)?ratelimit-(limit|remaining|reset)(?:-(.+))?$/.exec(name);
    if (!m) return;
    const rest = m[2] ?? "";
    if (/hour|month|week/.test(rest)) return;
    const unit = /token/.test(rest) ? "t" : "r";
    const window = /day|daily/.test(rest) ? "d" : /min/.test(rest) ? "m" : "?";
    const slot = found.get(unit + window) ?? {};
    if (m[1] === "reset") {
      const ms = parseDuration(value, now);
      if (ms !== undefined) slot.resetMs = ms;
    } else {
      const n = Number.parseFloat(value);
      if (Number.isFinite(n) && n >= 0) slot[m[1] as "limit" | "remaining"] = n;
    }
    found.set(unit + window, slot);
  });
  if (found.size === 0) return undefined;
  const info: RateInfo = {};
  for (const [key, slot] of found) {
    const unit = key[0] as "r" | "t";
    let window = key[1] as "m" | "d" | "?";
    if (window === "?") {
      // An unlabelled allowance beside a labelled one of the same unit is the same thing said twice (OVH).
      const labelled = (["m", "d"] as const).filter((w) => found.has(unit + w));
      if (labelled.length === 1) {
        const twin = found.get(unit + labelled[0]!)!;
        twin.limit ??= slot.limit;
        twin.remaining ??= slot.remaining;
        twin.resetMs ??= slot.resetMs;
        continue;
      }
      const hint = unit === "r" ? opts.requests : undefined;
      window = hint ? (hint === "day" ? "d" : "m") : (slot.resetMs ?? 0) > 120_000 ? "d" : "m";
    }
    found.set(unit + window, { ...found.get(unit + window), ...slot });
  }
  for (const [key, slot] of found) {
    if (key[1] === "?") continue;
    const meter = `${key[0]}p${key[1]}` as Meter;
    if (slot.limit !== undefined) (info.limits ??= {})[meter] = slot.limit;
    if (slot.remaining !== undefined) (info.left ??= {})[meter] = { remaining: slot.remaining, ...(slot.resetMs !== undefined ? { resetMs: slot.resetMs } : {}) };
  }
  return info.limits || info.left ? info : undefined;
}

/**
 * What a "rate limit" refusal says in words: which allowance ran out, how big it is, when to come back.
 * Groq: "... on tokens per minute (TPM): Limit 8000, Used 7405, Requested 1890. Please try again in 9.71s."
 * Gemini: quota ids like GenerateRequestsPerDayPerProjectPerModel-FreeTier and "Please retry in 34.5s".
 * OpenRouter: "Rate limit exceeded: free-models-per-day".
 */
export function parseRateMessage(text: string): { meter?: Meter; limit?: number; retryAfterMs?: number; output?: true } {
  const out: { meter?: Meter; limit?: number; retryAfterMs?: number; output?: true } = {};
  // "on output tokens per minute (OTPM): Limit 1000, Requested 2121 ... reduce max_tokens" (Groq, seen live 2026-12-22): how
  // long a reply may be, not how much the request may weigh. Read as the latter it shut the model out for good (E-1361).
  if (/\boutput tokens? per minute\b|\bOTPM\b/i.test(text)) out.output = true;
  const worded = /\b(requests?|tokens?)\s+per\s+(minute|day)\b/i.exec(text);
  const short = /\b([RT])P([MD])\b/.exec(text);
  const quotaId = /(Requests?|Tokens?)(?:Per[A-Z][a-z]+)*?Per(Day|Minute)/.exec(text);
  const loose = /per[- ]?(day|min)|(daily)/i.exec(text);
  if (out.output) { /* its own allowance, kept apart from the four meters */ }
  else if (worded) out.meter = `${worded[1]![0]!.toLowerCase()}p${worded[2]![0]!.toLowerCase()}` as Meter;
  else if (short) out.meter = `${short[1]!.toLowerCase()}p${short[2]!.toLowerCase()}` as Meter;
  else if (quotaId) out.meter = `${quotaId[1]![0]!.toLowerCase()}p${quotaId[2]![0]!.toLowerCase()}` as Meter;
  else if (loose) out.meter = loose[2] || loose[1]!.toLowerCase() === "day" ? "rpd" : "rpm";
  const limit = /\blimit:?\s*(\d[\d,]*)/i.exec(text) ?? /"quotaValue":\s*"(\d+)"/.exec(text);
  if (limit) out.limit = Number(limit[1]!.replace(/,/g, ""));
  const again =
    /try again in\s+((?:\d+(?:\.\d+)?\s*(?:ms|h|m|s))+)/i.exec(text) ??
    /retry(?:ing)? in\s+((?:\d+(?:\.\d+)?\s*(?:ms|h|m|s))+)/i.exec(text) ??
    /"retryDelay":\s*"(\d+(?:\.\d+)?s)"/.exec(text) ??
    /retry after\s+((?:\d+(?:\.\d+)?\s*(?:ms|h|m|s)\b)+)/i.exec(text) ??
    /retry after\s+(\d+(?:\.\d+)?)\s*seconds?/i.exec(text);
  const ms = again ? parseDuration(again[1]!) : undefined;
  // Google attaches a RetryInfo of a second or so even to a spent daily quota (its staff confirmed it does not apply:
  // discuss.ai.google.dev/t/96899), so for a per-day quota id the wait is not believed and the ledger's own day rule
  // decides (E-05: the reported body made IMPEX ask again every second for the rest of the day).
  if (ms !== undefined && !(quotaId && quotaId[2] === "Day")) out.retryAfterMs = ms;
  return out;
}

/**
 * Whether a "rate limit" refusal is about an allowance that all of a provider's free models share, not one model's own
 * (OpenRouter: "free-models-per-day"; OpenCode Zen: "Free usage limit reached", one per address; LLM7: "Your free token
 * allowance has been reached"; Gemini quota ids that name the project but not the model). Then every free model of that
 * provider is out, and asking the others is a refusal each.
 */
export function sharedAllowance(text: string): boolean {
  return /free-models-per-(?:day|min)|^(?:\d{3}: )?(?:free usage limit reached|your free (?:token |request |usage )?allowance has been reached)\b|\b(?:for|across) all (?:the )?(?:free )?models\b|\bper (?:account|organi[sz]ation)\b|PerProject(?!PerModel)/i.test(text);
}

/** The most one request may be for a model, whatever is left of its allowance: no wait makes room for more (E-1544). */
export interface Ceiling {
  /** Characters of the request as the provider counts them: the JSON of its messages and tools. */
  chars?: number;
  /** How many tools it may offer. */
  tools?: number;
}

/** A character ceiling below this is the length of a field (a name, an id), not of a request. */
const LEAST_CEILING_CHARS = 500;
/**
 * The ceiling a refusal states, or undefined (E-1544). Read live 2026-12-22: "Prompt too long ...: 16,000 characters max ...,
 * counting messages and tools" (Pollinations), "Prompt too long, max size allowed for unauthenticated users is 1000 characters"
 * (OVHcloud), "At most 64 tools are supported per request." (a model behind Kilo). Characters only where the words are about the
 * prompt or the request being too long. A limit in tokens is an allowance or a context window: `parseRateMessage` and the 413 path read those.
 */
export function parseCeiling(text: string): Ceiling | undefined {
  const num = (raw: string | undefined) => (raw === undefined ? 0 : Number(raw.replace(/,/g, "")));
  const out: Ceiling = {};
  const long = /\b(?:prompt|request|messages?|input|context|conversation)\b[^.\n]{0,60}\btoo (?:long|large|big)\b[^.\n]{0,160}/i.exec(text)?.[0];
  if (long) {
    const chars = num((/(\d[\d,]*)\s*characters?\s*max(?:imum)?\b/i.exec(long) ?? /\b(?:max(?:imum)?|at most|up to|limit(?:ed)?(?: to)?)\b[^\d\n]{0,60}(\d[\d,]*)\s*characters?\b/i.exec(long))?.[1]);
    if (chars >= LEAST_CEILING_CHARS) out.chars = chars;
  }
  const tools = num((/\b(?:at most|a maximum of|maximum of|up to|no more than)\s+(\d[\d,]*)\s+(?:tools|functions)\b/i.exec(text) ?? /'?\btools'?: array too long\b[^\n]{0,60}?\bmaximum length (\d+)/i.exec(text))?.[1]);
  if (tools > 0) out.tools = tools;
  return out.chars !== undefined || out.tools !== undefined ? out : undefined;
}

/** What a gateway says for any failure behind it: true of every refusal, so it says nothing about this one. */
export const GATEWAY_WORDS = /^\s*provider returned error\.?\s*$/i;

/** One model as the ledger knows it, for the Models page and the model_status tool. */
export interface ModelUsage {
  key: string;
  limits: Limits;
  /** How many characters of a request make one token for this model, learned from its replies. */
  charsPerToken: number;
  minute: { requests: number; tokens: number };
  day: { requests: number; tokens: number };
  /** ms until the model may be asked again (0: now). */
  restMs: number;
  why?: string;
  calls: number;
  refusals: number;
  lastOkAt?: number;
}

export interface Rest {
  ms: number;
  /** The provider (or its own daily allowance) set the time: never cut short. */
  hard: boolean;
  window: "minute" | "day";
}

/** An attempt as it was counted. What comes back is given with it: another to the same model may have begun since (E-923). */
export interface Call { at: number; tokens: number }

export interface Ledger {
  /**
   * ms until `key` can take a request of about `tokens` tokens: 0 now, Infinity never (bigger than its whole allowance).
   * `slack`: the share by which the request may turn out heavier than counted, which has to fit as well.
   */
  waitMs(key: string, tokens: number, slack?: number): number;
  /** An attempt is about to be sent. Below, no `call` means the one begun last. */
  begin(key: string, tokens: number): Call;
  /** The attempt never reached the provider (no connection): it used nothing of the allowance. */
  unsent(key: string, call?: Call): void;
  /** The attempt was answered. */
  settled(key: string, r: { call?: Call; tokens: number; promptTokens?: number; chars?: number; rate?: RateInfo }): void;
  /** The attempt was refused for its rate limit: how long the model rests. */
  limited(key: string, r: { call?: Call; retryAfterMs?: number; message?: string; rate?: RateInfo }): Rest;
  /**
   * The request was too big for the model (413): fit the next one smaller, but never below `floor` (the part of a
   * request that cannot shrink). What the refusal said ("Limit 8000, Requested 12304") is learned as that allowance,
   * and `requested` against `chars` as how this model counts tokens. A `ceiling` it states for any one request is kept by
   * itself (E-1544): refused again although IMPEX counted the request below it, the model gets a tenth less from then on.
   */
  tooLarge(key: string, chars: number, said?: { floor?: number; limit?: number; meter?: Meter; requested?: number; ceiling?: Ceiling }, call?: Call): void;
  /** The most one request may be for this model: what it said within the last day, or what is known of its provider. `room`: how many of `chars` to fill. */
  ceiling(key: string): (Ceiling & { room?: number }) | undefined;
  /**
   * How much of this model's allowance is used, 0..1, for its minute and its day, counting a request of
   * `tokens` tokens that is about to be sent. A window with no known limit is left out.
   */
  usage(key: string, tokens?: number): { minute?: number; day?: number };
  /** About how many tokens `chars` characters are for this model. */
  estimate(key: string, chars: number): number;
  /** The most a request to this model should weigh, when anything is known about it. */
  budgetChars(key: string): number | undefined;
  /** What is known of this model's allowance. */
  limitsOf(key: string): Limits;
  /** The refusal was about the length of the reply asked for (`limit` tokens a minute), not the request: kept, and nothing was used. */
  replyTooLong(key: string, limit: number, call?: Call): void;
  /** The most tokens of reply this model may be asked for, when it said so. */
  replyCap(key: string): number | undefined;
  /**
   * Keep `key` (a model, or a provider's name) out until a time, across restarts: out of credit, no longer served.
   * `ms` may depend on how many times in a row it was held. Returns that count.
   */
  hold(key: string, why: string, ms: number | ((n: number) => number)): number;
  /** The hold on `key` while it lasts. */
  held(key: string): { why: string; untilMs: number; n: number } | undefined;
  release(key: string): void;
  snapshot(): ModelUsage[];
}

interface State {
  limits: Limits;
  charsPerToken: number;
  maxChars?: number;
  /** When it was last seen refusing although the arithmetic said it had room: its allowance comes back all at once, not gradually. Believed for a day. */
  strictAt?: number;
  /** Reply tokens a minute, where the provider limits those apart (Groq's OTPM). */
  replyTpm?: number;
  /** What it said one request may be at most, and when (E-1544). `cut`: refused below that count, so its own is heavier. */
  ceiling?: Ceiling & { at: number; cut?: number };
  /** Refusals in a row without one answer, and when the first of them was; `spells`: those that came apart (a burst is one), `last` the latest of these. */
  barren?: { n: number; since: number; spells?: number; last?: number };
  day: { start: number; requests: number; tokens: number };
  /** Tokens of the day still in use at `at`: they come back steadily, limit/24 an hour (Groq's own sum, see `limited`). */
  spent: { tokens: number; at: number };
  restUntil: number;
  why?: string;
  calls: number;
  refusals: number;
  lastOkAt?: number;
  // Not saved: gone within a minute or refreshed by the next reply.
  events: Call[];
  gauges: Partial<Record<Meter, { remaining: number; at: number; resetMs: number }>>;
  streak: number;
}

export interface LedgerOptions {
  /** Where what was learned is kept. Without it the ledger lives in memory only. */
  file?: string;
  now?: () => number;
  /** A starting guess for a model never seen before (e.g. how its provider counts tokens). */
  defaults?: (key: string) => { charsPerToken?: number; limits?: Limits; ceiling?: Ceiling } | undefined;
}

const MAX_REST_MS = DAY_MS;
const MINUTE_BACKOFF_MS = 30_000;
const DAY_PROBE_MS = 3_600_000; // out for the day and nobody said until when: look again in an hour
// Refused this often in a row, over at least this long, without one answer: its allowance is not coming back within the
// hour. Seen live: OpenCode Zen's six models refused all of about 109 tries in four days, and were asked again every hour.
// A model that answered within the last day is only out for today, and is wanted right after its reset.
const BARREN_AFTER = 8;
const BARREN_SPAN_MS = 6 * 3_600_000;
// A model that has not answered once since IMPEX knows it rests four times as long after each refusal, up to an hour: half a
// minute, two, eight, thirty-two (E-1545). Seen live: two models refused 37 calls of four coding tasks and answered none.
const STRANGER_GROWTH = 4;
// A ceiling is believed for a day, then the model is asked once more: a key was added, a plan changed.
const CEILING_MS = DAY_MS;
const CEILING_FILL = 0.98; // of its characters: the line that asks for a short reply is added after a request is fitted
/** The refusal gives the figures its wait was worked out from. */
const COUNTED = /\blimit:?\s*\d[\d,]*\s*,\s*used:?\s*\d/i;
/** By how much the router lets a request turn out heavier than counted (measured: up to 2.4 % within one job, E-923). */
export const COUNT_SLACK = 0.05;
const SHARE = 0.7; // of a model's tokens per minute one request may take, so the next step need not wait a full minute
// A smaller stored maxChars came from the old 413 ratchet, which went down to 4,000 for good (seen live on Groq): ignored at load.
const MIN_STORED_MAX_CHARS = 12_000;

export function createLedger(opts: LedgerOptions = {}): Ledger {
  const now = opts.now ?? Date.now;
  const states = new Map<string, State>();
  const holds = new Map<string, { why: string; untilMs: number; n: number }>();

  if (opts.file) {
    try {
      const data = JSON.parse(fs.readFileSync(opts.file, "utf8")) as { models?: Record<string, Partial<State>>; holds?: Record<string, { why?: unknown; untilMs?: unknown; n?: unknown }> };
      for (const [key, h] of Object.entries(data.holds ?? {})) {
        if (typeof h?.why === "string" && Number(h.untilMs) > 0) holds.set(key, { why: h.why, untilMs: Number(h.untilMs), n: Number(h.n) || 1 });
      }
      for (const [key, s] of Object.entries(data.models ?? {})) {
        states.set(key, {
          limits: { ...(opts.defaults?.(key)?.limits ?? {}), ...(s.limits ?? {}) },
          charsPerToken: Number(s.charsPerToken) > 0 ? Number(s.charsPerToken) : 3.5,
          ...(typeof s.maxChars === "number" && s.maxChars >= MIN_STORED_MAX_CHARS ? { maxChars: s.maxChars } : {}),
          ...(Number(s.strictAt) > 0 ? { strictAt: Number(s.strictAt) } : {}),
          ...(Number(s.replyTpm) > 0 ? { replyTpm: Number(s.replyTpm) } : {}),
          ...(Number(s.ceiling?.at) > 0 ? { ceiling: { at: Number(s.ceiling!.at), ...(Number(s.ceiling!.chars) > 0 ? { chars: Number(s.ceiling!.chars) } : {}), ...(Number(s.ceiling!.tools) > 0 ? { tools: Number(s.ceiling!.tools) } : {}), ...(Number(s.ceiling!.cut) > 0 ? { cut: Number(s.ceiling!.cut) } : {}) } } : {}),
          ...(Number(s.barren?.n) > 0 && Number(s.barren?.since) > 0 ? { barren: { n: Number(s.barren!.n), since: Number(s.barren!.since), ...(Number(s.barren!.spells) > 0 ? { spells: Number(s.barren!.spells), last: Number(s.barren!.last) || 0 } : {}) } } : {}),
          day: { start: Number(s.day?.start) || 0, requests: Number(s.day?.requests) || 0, tokens: Number(s.day?.tokens) || 0 },
          spent: { tokens: Number(s.spent?.tokens ?? s.day?.tokens) || 0, at: Number(s.spent?.at ?? s.day?.start) || 0 },
          restUntil: Number(s.restUntil) || 0,
          ...(typeof s.why === "string" ? { why: s.why } : {}),
          calls: Number(s.calls) || 0,
          refusals: Number(s.refusals) || 0,
          ...(typeof s.lastOkAt === "number" ? { lastOkAt: s.lastOkAt } : {}),
          events: [], gauges: {}, streak: 0,
        });
      }
    } catch {
      // No file yet, or an unreadable one: start from nothing and learn again.
    }
  }

  function save(): void {
    if (!opts.file) return;
    const models: Record<string, unknown> = {};
    for (const [key, s] of states) {
      const { events: _e, gauges: _g, streak: _s, ...keep } = s;
      models[key] = keep;
    }
    try {
      fs.mkdirSync(path.dirname(opts.file), { recursive: true });
      const tmp = `${opts.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, models, ...(holds.size ? { holds: Object.fromEntries(holds) } : {}) }, null, 1), "utf8");
      renameRetry(tmp, opts.file);
    } catch {
      // Bookkeeping must never stop a model call.
    }
  }

  function get(key: string): State {
    let s = states.get(key);
    if (!s) {
      const d = opts.defaults?.(key);
      s = { limits: { ...(d?.limits ?? {}) }, charsPerToken: d?.charsPerToken ?? 3.5, day: { start: now(), requests: 0, tokens: 0 }, spent: { tokens: 0, at: now() }, restUntil: 0, calls: 0, refusals: 0, events: [], gauges: {}, streak: 0 };
      states.set(key, s);
    }
    const t = now();
    if (t - s.day.start >= DAY_MS) s.day = { start: t, requests: 0, tokens: 0 };
    // Without a known limit nothing can be drained: the count of the day is kept, or weeks of it would be waited for once a
    // refusal names one. A clock that was set back gives nothing back and takes nothing.
    if (s.limits.tpd) s.spent.tokens = Math.max(0, s.spent.tokens - (Math.max(0, t - s.spent.at) * s.limits.tpd) / DAY_MS);
    else s.spent.tokens = s.day.tokens;
    s.spent.at = t;
    while (s.events.length && t - s.events[0]!.at >= 60_000) s.events.shift();
    return s;
  }

  const need = (m: Meter, tokens: number) => (m[0] === "r" ? 1 : tokens);
  const strict = (s: State) => s.strictAt !== undefined && now() - s.strictAt < DAY_MS;

  function waitMs(key: string, tokens: number, slack = 0): number {
    const s = get(key);
    const t = now();
    let wait = Math.max(0, s.restUntil - t);
    for (const m of METERS) {
      const limit = s.limits[m];
      if (m === "tpm" && limit !== undefined && tokens > limit) return Infinity; // more than a whole minute of this model
      const want = m[0] === "r" ? 1 : Math.min(tokens * (1 + slack), Math.max(tokens, limit ?? Infinity));
      const g = s.gauges[m];
      if (g) {
        const age = t - g.at;
        if (age >= g.resetMs) continue; // full again
        const span = (limit ?? Infinity) - g.remaining;
        // (A daily allowance is always taken as gradual: waiting a whole day on a wrong guess costs far more than one refused call.)
        const gradual = (!strict(s) || m.endsWith("d")) && Number.isFinite(span) && span > 0 && g.resetMs > 0;
        // A token bucket refills steadily until it is full at at+resetMs.
        const have = gradual ? g.remaining + span * (age / g.resetMs) : g.remaining;
        if (have >= want) continue;
        const at = gradual ? g.at + g.resetMs * Math.min(1, (want - g.remaining) / span) : g.at + g.resetMs;
        wait = Math.max(wait, at - t);
      } else if (limit !== undefined) {
        // The provider sends no gauge for this allowance: go by IMPEX's own count.
        if (m === "rpm" || m === "tpm") {
          let used = s.events.reduce((n, e) => n + (m === "rpm" ? 1 : e.tokens), 0);
          for (const e of s.events) {
            if (used + want <= limit) break;
            used -= m === "rpm" ? 1 : e.tokens;
            wait = Math.max(wait, e.at + 60_000 - t);
          }
        } else if (m === "tpd") {
          if (s.spent.tokens + want > limit) wait = Math.max(wait, ((s.spent.tokens + want - limit) / limit) * DAY_MS);
        } else if (s.day.requests + want > limit) {
          wait = Math.max(wait, s.day.start + DAY_MS - t);
        }
      }
    }
    return wait;
  }

  /** What an attempt really used, in place of what was counted for it. */
  function weigh(s: State, call: Call | undefined, tokens: number): void {
    const it = call ?? s.events.at(-1);
    if (!it) return;
    s.day.tokens = Math.max(0, s.day.tokens + tokens - it.tokens);
    s.spent.tokens = Math.max(0, s.spent.tokens + tokens - it.tokens);
    it.tokens = tokens;
  }

  function learn(s: State, rate: RateInfo | undefined): void {
    if (!rate) return;
    for (const m of METERS) {
      const limit = rate.limits?.[m];
      if (limit !== undefined && limit > 0) s.limits[m] = limit;
      const g = rate.left?.[m];
      if (g) s.gauges[m] = { remaining: g.remaining, at: now(), resetMs: g.resetMs ?? WINDOW_MS[m] };
    }
  }

  function ceilingOf(key: string): (Ceiling & { room?: number }) | undefined {
    const own = get(key).ceiling;
    const c = own && now() - own.at < CEILING_MS ? { ...opts.defaults?.(key)?.ceiling, ...own } : opts.defaults?.(key)?.ceiling;
    if (!c || (c.chars === undefined && c.tools === undefined)) return undefined;
    const cut = "cut" in c && typeof c.cut === "number" ? c.cut : 1;
    return { ...(c.chars !== undefined ? { chars: c.chars, room: Math.floor(c.chars * cut * CEILING_FILL) } : {}), ...(c.tools !== undefined ? { tools: c.tools } : {}) };
  }

  function usage(key: string, tokens = 0): { minute?: number; day?: number } {
    const s = get(key);
    const t = now();
    const out: { minute?: number; day?: number } = {};
    for (const m of METERS) {
      const limit = s.limits[m];
      if (!limit) continue;
      const day = m.endsWith("d");
      const own = m === "rpm" ? s.events.length : m === "tpm" ? s.events.reduce((n, e) => n + e.tokens, 0) : m === "rpd" ? s.day.requests : s.spent.tokens;
      let used = own / limit;
      const g = s.gauges[m];
      if (g) {
        const age = t - g.at;
        if (age < g.resetMs) {
          const span = limit - g.remaining;
          const have = span > 0 && g.resetMs > 0 && (!strict(s) || day) ? g.remaining + span * (age / g.resetMs) : g.remaining;
          // The provider's gauge is the truth for the minute. For the day its gauge may cover less than IMPEX counted, so the larger stands.
          used = day ? Math.max(used, 1 - have / limit) : 1 - have / limit;
        } else if (!day) used = 0; // the provider said it is full again
      }
      const after = Math.min(1, Math.max(0, used + (tokens > 0 ? need(m, tokens) / limit : 0)));
      const slot = day ? "day" : "minute";
      out[slot] = Math.max(out[slot] ?? 0, after);
    }
    return out;
  }

  return {
    waitMs,
    usage,
    begin(key, tokens) {
      const s = get(key), call = { at: now(), tokens };
      s.events.push(call);
      s.day.requests += 1;
      s.day.tokens += tokens;
      s.spent.tokens += tokens;
      for (const m of METERS) {
        const g = s.gauges[m];
        if (g) g.remaining = Math.max(0, g.remaining - need(m, tokens));
      }
      return call;
    },
    unsent(key, call) {
      const s = get(key), it = call ?? s.events.at(-1);
      if (!it) return;
      s.events = s.events.filter((e) => e !== it);
      s.day.requests = Math.max(0, s.day.requests - 1);
      s.day.tokens = Math.max(0, s.day.tokens - it.tokens);
      s.spent.tokens = Math.max(0, s.spent.tokens - it.tokens);
      for (const m of METERS) {
        const g = s.gauges[m];
        if (g) g.remaining += need(m, it.tokens);
      }
    },
    settled(key, r) {
      const s = get(key);
      weigh(s, r.call, r.tokens);
      learn(s, r.rate);
      if (r.chars && r.promptTokens && r.promptTokens >= 200) {
        const ratio = Math.min(6, Math.max(1.5, r.chars / r.promptTokens));
        s.charsPerToken = s.calls === 0 ? ratio : s.charsPerToken * 0.7 + ratio * 0.3;
      }
      // A bigger request than the 413 ceiling went through: the ceiling was wrong (or the allowance grew).
      if (r.chars && s.maxChars !== undefined && r.chars > s.maxChars) delete s.maxChars;
      s.calls += 1;
      s.streak = 0;
      delete s.barren;
      s.restUntil = 0;
      delete s.why;
      s.lastOkAt = now();
      save();
    },
    limited(key, r) {
      const s = get(key);
      const t = now();
      const said = r.message ? parseRateMessage(r.message) : {};
      const counted = (r.call ?? s.events.at(-1))?.tokens ?? 0;
      const weighed = said.meter?.[0] === "t" ? Number(/\brequested:?\s*(\d[\d,]*)/i.exec(r.message!)?.[1]?.replace(/,/g, "") ?? 0) : 0;
      if (counted >= 200 && weighed > counted * (1 + COUNT_SLACK)) {
        // The request weighed more than was counted: the count was short, not the refill. Counted right from now on (E-923).
        s.charsPerToken = Math.min(6, Math.max(1.5, (s.charsPerToken * counted) / weighed));
      } else if ((["rpm", "tpm"] as const).some((m) => s.gauges[m] && t - s.gauges[m]!.at < s.gauges[m]!.resetMs) && s.restUntil <= t) {
        s.strictAt = t; // it refused although the arithmetic said it had room: from now on wait for its full reset
      }
      if (said.meter && said.limit) s.limits[said.meter] = said.limit;
      learn(s, r.rate);
      // "tokens per day (TPD): Limit 200000, Used 193487, Requested 7464. Please try again in 6m50.832s": the wait is exactly what is
      // over the limit at limit/24 an hour, and "Used" counts everybody on the same key, where IMPEX's own count sees its own share.
      const spent = said.meter === "tpd" && said.limit ? Number(/\bused:?\s*(\d[\d,]*)/i.exec(r.message!)?.[1]?.replace(/,/g, "")) : NaN;
      if (spent > 0) s.spent = { tokens: spent, at: t };
      const empty = METERS.find((m) => r.rate?.left?.[m]?.remaining === 0);
      // "Retry-After: 0" (or a date already past) says nothing about when: taken as no word at all, so the model
      // backs off on IMPEX's own count instead of being asked, and refused, by every request (E-61).
      const word = (ms: number | undefined) => (ms !== undefined && ms > 0 ? ms : undefined);
      const retry = word(r.retryAfterMs) ?? word(said.retryAfterMs) ?? (empty ? word(r.rate?.left?.[empty]?.resetMs) : undefined);
      const meter = said.meter ?? empty;
      const window: "minute" | "day" = meter ? (meter.endsWith("d") ? "day" : "minute") : retry !== undefined && retry > 600_000 ? "day" : "minute";
      let ms: number;
      let hard = true;
      if (retry !== undefined) {
        ms = Math.min(retry, MAX_REST_MS);
        // "Out for the day, come back in a minute" said again and again (seen live): believe the day, not the minute.
        if (window === "day" && s.streak > 0) ms = Math.max(ms, Math.min(DAY_PROBE_MS, 300_000 * 2 ** (s.streak - 1)));
        // "Come back in a second", and refused again after that second (seen live on a busy free model: 13 refusals to one
        // answer, E-1282): the word is not worth more tries than IMPEX's own count. A second request refused while the
        // first word still holds says nothing new. The longer wait is IMPEX's guess, so it is not held as the provider's word.
        // A refusal that shows its sum ("Limit 8000, Used 7405, Requested 1890", Groq) is believed every time.
        const own = Math.min(MINUTE_BACKOFF_MS * 2 ** (s.streak - 1), 300_000);
        if (window === "minute" && !COUNTED.test(r.message ?? "") && s.streak > 0 && s.restUntil > 0 && s.restUntil <= t && own > ms) { ms = own; hard = false; }
      }
      else if (window === "day") ms = DAY_PROBE_MS;
      else {
        ms = Math.min(MINUTE_BACKOFF_MS * 2 ** s.streak, 300_000);
        hard = false;
      }
      s.streak += 1;
      s.refusals += 1;
      const apart = t - (s.barren?.last ?? 0) >= MINUTE_BACKOFF_MS / 2;
      s.barren = { n: (s.barren?.n ?? 0) + 1, since: s.barren?.since ?? t, spells: (s.barren?.spells ?? 0) + (apart ? 1 : 0), last: apart ? t : s.barren?.last ?? t };
      // Not one answer since IMPEX knows it: each refusal makes the next try rarer (E-1545). That wait is IMPEX's own guess, so
      // the router may still ask it early when nothing else can answer: a model that was only busy is not lost for an hour.
      const own = MINUTE_BACKOFF_MS * STRANGER_GROWTH ** Math.min(8, s.barren.spells! - 1);
      const stranger = s.calls === 0 && s.barren.spells! > 1 && !COUNTED.test(r.message ?? "") && Math.min(DAY_PROBE_MS, own) > ms;
      if (stranger) {
        ms = Math.min(DAY_PROBE_MS, own);
        hard = false;
      }
      let dead = false;
      if (s.barren.n >= BARREN_AFTER && t - s.barren.since >= BARREN_SPAN_MS && t - (s.lastOkAt ?? 0) >= DAY_MS) {
        ms = Math.max(ms, Math.min(MAX_REST_MS, DAY_PROBE_MS * 2 ** Math.min(5, s.barren.n - BARREN_AFTER)));
        hard = dead = true;
      }
      // A wait IMPEX chose itself is the router's to keep (it may try again early); the provider's word is kept here.
      if (hard) {
        s.restUntil = t + ms;
        s.why = dead ? `refused ${s.barren.n} times in a row` : window === "day" ? "daily allowance used up" : "minute allowance used up";
      }
      save();
      return { ms, hard, window };
    },
    tooLarge(key, chars, said = {}, call) {
      const s = get(key);
      weigh(s, call, 0); // a request refused for its size used none of the allowance
      if (said.ceiling) {
        // It stated what one request may be: nothing to guess. Refused although that was known, its own count of the
        // request is heavier than IMPEX's, so a tenth less is sent from then on (E-1544).
        const known = ceilingOf(key);
        const again = said.ceiling.chars !== undefined && known?.chars === said.ceiling.chars;
        const fresh = s.ceiling && now() - s.ceiling.at < CEILING_MS ? s.ceiling : undefined;
        s.ceiling = { ...(fresh ?? {}), ...said.ceiling, at: now(), ...(again ? { cut: Math.max(0.5, (fresh?.cut ?? 1) * 0.9) } : {}) };
        save();
        return;
      }
      if (said.limit && said.limit > 0) s.limits[said.meter ?? "tpm"] = said.limit;
      if (said.requested && said.requested >= 200 && chars > 0) {
        const ratio = Math.min(6, Math.max(1.5, chars / said.requested));
        s.charsPerToken = s.calls === 0 ? ratio : (s.charsPerToken + ratio) / 2;
      }
      s.maxChars = Math.max(4_000, Math.ceil(said.floor ?? 0), Math.floor(Math.min(s.maxChars ?? Infinity, chars) * 0.8));
      save();
    },
    ceiling: ceilingOf,
    limitsOf: (key) => ({ ...get(key).limits }),
    replyTooLong(key, limit, call) {
      const s = get(key);
      weigh(s, call, 0);
      if (limit > 0) s.replyTpm = limit;
      save();
    },
    replyCap: (key) => get(key).replyTpm,
    hold(key, why, ms) {
      const prev = holds.get(key);
      const n = (prev?.n ?? 0) + 1;
      holds.set(key, { why, untilMs: now() + (typeof ms === "function" ? ms(n) : ms), n });
      save();
      return n;
    },
    held(key) {
      const h = holds.get(key);
      return h && h.untilMs > now() ? { ...h } : undefined;
    },
    release(key) {
      if (holds.delete(key)) save();
    },
    estimate: (key, chars) => Math.ceil(chars / get(key).charsPerToken),
    budgetChars(key) {
      const s = get(key);
      const byMinute = s.limits.tpm ? Math.floor(s.limits.tpm * s.charsPerToken * SHARE) : undefined;
      const b = Math.min(byMinute ?? Infinity, s.maxChars ?? Infinity);
      return Number.isFinite(b) ? Math.max(4_000, b) : undefined;
    },
    snapshot() {
      const t = now();
      return [...states.keys()].map((key) => {
        const s = get(key);
        return {
          key, limits: { ...s.limits }, charsPerToken: Math.round(s.charsPerToken * 100) / 100,
          minute: { requests: s.events.length, tokens: s.events.reduce((n, e) => n + e.tokens, 0) },
          day: { requests: s.day.requests, tokens: s.day.tokens },
          restMs: Math.max(0, s.restUntil - t),
          ...(s.why && s.restUntil > t ? { why: s.why } : {}),
          calls: s.calls, refusals: s.refusals,
          ...(s.lastOkAt !== undefined ? { lastOkAt: s.lastOkAt } : {}),
        };
      });
    },
  };
}
