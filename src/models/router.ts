import fs from "node:fs";
import { FREE_PROVIDERS, freeProvider, isWeakModel, keepsDataPrivate } from "./free-providers.ts";
import { carriesPrivate } from "./private-data.ts";
import { classifyError, cooldownMs, KEPT_FOR_HIM, ModelError, routerAction, TASK_CAP, type ErrorKind } from "./errors.ts";
import { computeCost, type UsageTracker } from "./usage.ts";
import { redactValue, type Logger } from "../shared/logger.ts";
import type { Registry } from "./registry.ts";
import { isFree } from "./catalog.ts";
import { COUNT_SLACK, createLedger, GATEWAY_WORDS, parseCeiling, parseRateMessage, sharedAllowance, type Call, type Ledger } from "./limits.ts";
import { fitToBudget, SLIM_BELOW, slimTools, startsTurn, tinyTools, toolsWithin, wireChars } from "./providers/fit.ts";
import type { Effort } from "../config/index.ts";
import type { Attempt, CatalogEntry, ChatMessage, ModelRequest, ModelResponse, ProviderId, ToolSpec } from "./types.ts";

/** no_credit: a paid provider held as out of credit (audit B-19); the free models keep answering. */
export type ProviderHealth = "ok" | "disabled" | "cooling" | "no_credit";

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
  /** Mostly failing in the last half hour: tried after the others until it answers again. */
  health?: "unreliable";
  /** Past the switching point: passed over while a model with more room can answer. */
  saving: boolean;
  /** The model that answers the next request as things stand. */
  next: boolean;
  /** Its provider's terms rule out training and human review: Michael's private business data may go to it (S-02). */
  keepsPrivate: boolean;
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
  /** The models of the owner's own model server (ADR-0416): the one named, or the ones to ask when nobody else can answer. */
  ownServer?: (model?: string) => CatalogEntry[];
  /** Fallback order. A function is asked before every call (credit-aware choice, ADR-0015). */
  candidates: CatalogEntry[] | (() => CatalogEntry[]);
  /**
   * Asked immediately before every call. False: the model is not called and the next one is tried. A request holds
   * the candidates it started with, through retries and rate-limit waits that can last minutes; in that time a
   * refresh can take a model out of the rotation (its price or terms changed), and it must not be called then.
   */
  mayCall?: (entry: CatalogEntry) => boolean;
  /**
   * How well a model did on past tasks of one kind (-3..3, 0 when unknown), from the strategy ledger (ADR-0252). Only
   * orders the free models among themselves; it never lets a model past a rule about privacy, cost or vision.
   */
  taskScore?: (modelKey: string, category: string) => number;
  /** Reasoning effort for the next call; adapters use their own default when this returns nothing. */
  effort?: () => Effort | undefined;
  /** A reason to leave paid models alone although budget remains (ignored when no free model is enabled). */
  holdPaid?: () => string | undefined;
  /**
   * What the running task is, for every call made inside it: work nobody waits for, and a job that repeats often. `run` (the same
   * object for every call of one run): it begins only with room to finish, because an earlier one broke off in the middle.
   */
  runKind?: () => Pick<ModelRequest, "background" | "recurring"> & { run?: object };
  /**
   * Michael's setting for private business data (S-02): "strict" (the default) sends a request that carries it only to
   * providers whose terms rule out training and human review; "off" lets it go to every model.
   */
  privateRouting?: () => "strict" | "off";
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
  /** Taken out of every text on its way to a model, wherever it stood. */
  hide?: (text: string) => string;
}

/** The request without what no model may read. A message that never held it goes through as it is. */
function withHidden(req: ModelRequest, hide: (text: string) => string): ModelRequest {
  const messages = req.messages.map((m) => {
    const { native, images, ...rest } = m;
    const hits = { n: 0 };
    const clean = redactValue(rest, hide, hits);
    // The provider's own copy of an answer is replayed as it is, so it stays behind when the word stands in it.
    const raw = native && JSON.stringify(native.content);
    return hits.n || (raw && hide(raw) !== raw) ? { ...clean, ...(images ? { images } : {}) } : m;
  });
  return { ...req, system: hide(req.system), messages };
}

/** How much of a request a model is sent (ADR-0282): all of it, short tool descriptions, or the small-window form. */
type Form = "full" | "slim" | "tiny";
/**
 * Below this many characters of room a model is sent the small-window form of a request (ADR-0282): free Groq's 8,000
 * tokens a minute come to about 15,000 characters for one request (the ledger's 70% share at 2.7 characters a token).
 */
export const TINY_BELOW = 24_000;
/** What the small-window form leaves for the conversation before it gives room to loaded tool groups, in characters. */
const SMALL_TALK_ROOM = 4_000;

/** The skip of a model whose whole per-minute allowance is smaller than the request (never waited for). */
const OVER_ALLOWANCE = "the request is larger than this model's allowance";
/** The start of the skip of a model whose provider allows no request this big, whatever is left of its allowance (E-1544). */
const OVER_CEILING = "one request may be ";
/** Tries in a row without an answer after which a resting model is not asked early while another one answers (E-1545). */
const HOPELESS_AFTER = 3;
/** A daily allowance this small is one Michael's own messages need (Gemini's flash models 20, OpenRouter 50, Groq 100). */
const SMALL_DAY = 100;
/** How much of it background work may use before it turns to other models. */
const BACKGROUND_SHARE = 0.5;
/**
 * Where a job that repeats often stops altogether: its next turn comes soon, his next message must find a model (E-2155). A run that
 * begins on the little that came back since the last turn breaks off here in the middle, and so does the next: a job on his private
 * data finished none from the second day on and used its whole share for that. After such a break its runs begin only while a model
 * is under BACKGROUND_SHARE (E-2160).
 */
const RECURRING_SHARE = 0.75;
const RETRYABLE: ReadonlySet<ErrorKind> = new Set(["OVERLOADED", "SERVER", "NETWORK", "BAD_OUTPUT"]);
/**
 * Failures a wait can end (a limit, a busy provider, the connection): a private request waits out their guessed rests
 * (E-109). Not a model that hung on this very request: seen live, a small local model on the server was waited for three
 * minutes and hung again, and the task failed five minutes later instead of at once.
 */
const WAIT_FIXES: ReadonlySet<ErrorKind> = new Set(["RATE_LIMIT", "SERVER", "OVERLOADED", "NETWORK"]);

const providerName = (p: ProviderId): string => freeProvider(p)?.name ?? (p === "groq" ? "Groq" : p === "anthropic" ? "Claude" : "your custom endpoint");
/** "A", "A and B", "A, B and C". */
const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** The free providers that may be sent private business data (S-02), for the message that says why others were not asked. */
/** Whether this model may be sent his private business data: by its provider's terms, or his own word about his own endpoint. */
const privateSafe = (c: CatalogEntry): boolean => c.keepsPrivate === true || keepsDataPrivate(c.provider, c.id);
const PRIVATE_SAFE = listed(["Groq", ...FREE_PROVIDERS.filter((p) => !p.outside && keepsDataPrivate(p.id)).map((p) => p.name)]);

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ModelError("CANCELLED", "Cancelled."));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new ModelError("CANCELLED", "Cancelled."))), { once: true });
  });
}

interface ProviderState {
  disabled?: ErrorKind;
  /** When a disabled provider is asked again (a wrong key or a refused request is retried, never written off for good). */
  disabledUntil?: number;
  /** Refusals (auth, config) in a row: the rest doubles each time. */
  disabledStrikes: number;
  cooldownUntil: number;
  // true when the provider told us when to come back (Retry-After); never cut short.
  hardCooldown: boolean;
  /** Recent server-side failures, one per model: two different models failing together mean the provider is down. */
  faults: Array<{ at: number; model: string }>;
  /** Times the provider was rested as a whole in a row (reset by any answer). */
  trips: number;
  /** Connection failures in a row. */
  netStrikes: number;
}

const MAX_DETAIL = 300;
/** Model families with a good record on software work: dedicated coding models first of all, then the large general ones. */
/** Deep code (2026-11-26): the strongest coding models of all, tried before the other coding families. */
export const STRONGEST_CODERS = /claude|gpt-5|gpt-oss-120b|qwen3-coder|deepseek-(v[3-9]|r1|chat|reasoner)|kimi-k2|glm-4\.[5-9]|glm-[5-9]|devstral|codestral|grok-code/i;
export const CODE_FAMILIES = /coder|codestral|devstral|deepseek|gpt-oss-120b|kimi|glm-|qwen3\.\d+[-:](\d{3}|[3-9]\d)b|claude/i;
const CODING_FALLBACKS = /gpt-oss|qwen3\.[5-9](?:[-:]\d|[-:]flash)|gemma-?4/i;
const HUNG_REST_MS = 180_000;
/** The longest a busy server's own Retry-After is believed. */
const SAID_REST_MAX_MS = 15 * 60_000;
/** Timeouts on this many providers with no answer from anyone in between: the connection is stalled, not the models. */
const STALL_PROVIDERS = 3;
const STALL_WINDOW_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** A model its provider answered 404 for stays out this long, across restarts and rediscoveries. */
const NOT_SERVED_MS = 7 * DAY_MS;
const NOT_SERVED = "CONFIG 404";
const OUT_OF_CREDIT = "out of credit";
/** A paid account out of credit: 6 hours, doubling each time in a row, at most a day. */
const creditRestMs = (n: number) => Math.min(DAY_MS, 6 * 3_600_000 * 2 ** (n - 1));
/** A provider's free models refused for billing (B-18): an hour, doubling each time in a row, at most a day. */
const FREE_REFUSED = "free tier refused (billing)";
const freeRestMs = (n: number) => Math.min(DAY_MS, 3_600_000 * 2 ** (n - 1));
const freeHoldKey = (provider: string) => `${provider}#free`;
/** An allowance shared by all of a provider's free models (OpenRouter's "free-models-per-day"), kept across restarts. */
export const accountHoldKey = (provider: string) => `${provider}#account`;
/** A model benched for failing in a row, kept across restarts. */
export const benchHoldKey = (model: string) => `${model}#bench`;
/** What a bench hold says, so a bench for hanging is known again after a restart. */
const benchWhy = (kind: ErrorKind) => `benched after ${kind.toLowerCase().replace(/_/g, " ")}`;
/** A wrong key is asked again after an hour (doubling, at most a day); a refused request after ten minutes (at most six hours). */
const disabledRestMs = (kind: ErrorKind, n: number) => (kind === "AUTH" ? Math.min(DAY_MS, 3_600_000 * 2 ** (n - 1)) : Math.min(6 * 3_600_000, 600_000 * 2 ** (n - 1)));
/** Two different models of one provider failing server-side within this long: the provider is down, not the models. */
const FAULT_WINDOW_MS = 120_000;
const TRIP_BASE_MS = 60_000;
const TRIP_MAX_MS = 600_000;
/** How long an outcome counts towards a model's record: a model put last for failing gets another go after this. */
const HEALTH_WINDOW_MS = 30 * 60_000;
const HEALTH_KEEP = 20;
/** The kind of work a request is, for a model's record per kind: a model can chat well and slip on tool calls. */
const taskClass = (req: Pick<ModelRequest, "task" | "tools">): string => req.task ?? (req.tools?.length ? "tools" : "chat");
/** The least output a free model is given: reasoning models spend a small cap on thinking and write nothing (seen live). */
const FREE_MIN_OUTPUT = 4_096;
const CUT_OFF = "cut off at max_tokens with no reply";
/** A free model ended its turn with no text and no tool call (seen live on OVHcloud, 2026-12-03, after 11 tool steps). */
const EMPTY_REPLY = "ended with an empty reply";
/** A slip on one turn, not a broken model: the next model is asked, and this one is not asked again at once. */
const slipped = (detail: string | undefined) => detail === CUT_OFF || detail === EMPTY_REPLY;
/** The 413 wording of Groq and others: "... (TPM): Limit 8000, Used 500, Requested 12304". */
const TOO_LARGE_SAID = /Limit:?\s*(\d[\d,]*)\s*,\s*(?:Used:?\s*\d[\d,]*\s*,\s*)?Requested:?\s*(\d[\d,]*)/i;

/** A refusal's words without what differs between models, so two models' refusals of one request compare equal. */
const sameRefusal = (message: string, model: string) =>
  message.split(model).join("").replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:req|chatcmpl)[-_][\w-]+/gi, "").trim();

/** Who made a model, as far as its name says: two models of one maker share a backend and its limits. */
const makerOf = (provider: string, id: string) => `${provider}/${id.includes("/") ? id.split("/")[0]! : id}`;

/**
 * Whether two models refusing with the same words shows that the request is at fault (E-1288). Two models of one maker
 * share what they cannot do, and a gateway's "Provider returned error" is said for any failure behind it: only another
 * provider saying it too counts. Live, one such pair ended a task in three seconds while other models were free.
 */
const provesRequestAtFault = (a: { provider: string; id: string }, b: { provider: string; id: string }, words: string) =>
  GATEWAY_WORDS.test(words) ? a.provider !== b.provider : makerOf(a.provider, a.id) !== makerOf(b.provider, b.id);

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

/**
 * The time one attempt gets (ADR-0370): `first` to say anything, and a model that is writing (`alive`, for every piece of
 * its answer) as long as it goes on, up to `most`, without a silence of more than half of `first`. Real gaps are under a
 * second. An adapter that gets answers whole never says `alive`, so for it `first` is the limit it always was.
 */
function patience(first: number, most: number): { over: AbortSignal; alive: () => void; heard: () => boolean; end: () => void } {
  const ended = new AbortController();
  const after = (ms: number) => {
    const t = setTimeout(() => ended.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms);
    (t as { unref?: () => void }).unref?.(); // like AbortSignal.timeout: never what keeps the process running
    return t;
  };
  const whole = after(most);
  let quiet = after(first);
  let heard = false;
  return {
    over: ended.signal,
    alive: () => { heard = true; clearTimeout(quiet); quiet = after(first / 2); },
    heard: () => heard,
    end: () => { clearTimeout(whole); clearTimeout(quiet); },
  };
}

export function createRouter(opts: RouterOptions): Router {
  const now = opts.now ?? Date.now;
  const { logger, usage } = opts;
  const retry = opts.retry ?? { attempts: 0, delayMs: 0 };
  const sleep = opts.sleep ?? defaultSleep;
  const maxWait = opts.maxRateLimitWaitMs ?? 0;
  const skipCooldowns = opts.maxRateLimitWaitMs === 0;
  const ledger = opts.ledger ?? createLedger({ now });
  const switchAt = Math.min(1, Math.max(0.05, opts.switchAt ?? 1));
  const peak = (u: { minute?: number; day?: number }) => ((u.day ?? 0) >= (u.minute ?? 0) ? { at: u.day ?? 0, window: "daily" } : { at: u.minute ?? 0, window: "minute" });
  const states = new Map<ProviderId, ProviderState>();
  const state = (id: ProviderId) => {
    syncAdapter(id);
    let s = states.get(id);
    if (!s) states.set(id, (s = { cooldownUntil: 0, hardCooldown: false, disabledStrikes: 0, faults: [], trips: 0, netStrikes: 0 }));
    return s;
  };
  // A key added while IMPEX runs replaces the adapter: what was held against the old key (refused, out of credit) is
  // forgotten, instead of the new key being refused until a restart.
  const adapters = new Map<ProviderId, unknown>();
  const syncAdapter = (id: ProviderId): void => {
    if (!opts.registry.has(id)) return;
    const adapter = opts.registry.get(id);
    const known = adapters.get(id);
    adapters.set(id, adapter);
    if (known === undefined || known === adapter) return;
    states.delete(id);
    for (const k of [...modelOff.keys()]) if (k.startsWith(`${id}/`)) modelOff.delete(k);
    safely("ledger", () => { ledger.release(id); ledger.release(freeHoldKey(id)); ledger.release(accountHoldKey(id)); });
  };
  const listCandidates = () => (typeof opts.candidates === "function" ? opts.candidates() : opts.candidates);
  // Rate limits are per model (each free model has its own allowance), so a 429 rests that model only.
  const modelCooldowns = new Map<string, { until: number; hard: boolean }>();
  // A model the provider no longer serves (404) is dropped by itself; the provider's other models go on (ADR-0028).
  const modelOff = new Map<string, ErrorKind>();
  const strikes = new Map<string, number>(); // overloaded answers in a row, per model
  const streaks = new Map<string, { kind: ErrorKind; n: number; reqId?: number }>(); // the same failure in a row, per model
  const misses = new Map<string, number>(); // tries of a model since it last answered, whatever the failure (E-1545)
  const recent = new Map<string, Array<{ ok: boolean; at: number; cls: string }>>(); // the last outcomes per model, with the kind of work and when
  const speed = new Map<string, number>(); // how long each model takes to answer, smoothed over its answers (ms)
  const timeouts = new Map<string, boolean[]>(); // the last 5 tries per model (true = timed out)
  const stalled = new Map<ProviderId, number>(); // providers that timed out since anyone last answered, and when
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
  /** `reqId`: for BAD_REQUEST, the request it was; one request refused again does not lengthen the streak. `cls`: the kind of work (taskClass). */
  function outcome(e: CatalogEntry, ok: boolean, kind?: ErrorKind, reqId?: number, cls = "chat"): void {
    const k = key(e);
    const t = timeouts.get(k) ?? [];
    t.push(kind === "TIMEOUT");
    if (t.length > 5) t.shift();
    timeouts.set(k, t);
    // A 400 is more often the request's fault than the model's, and a rate limit or an empty account says how much
    // allowance is left, not how good the model is: neither makes the model look unreliable.
    if (kind !== "BAD_REQUEST" && kind !== "RATE_LIMIT" && kind !== "BILLING") {
      const r = (recent.get(k) ?? []).filter((x) => now() - x.at < HEALTH_WINDOW_MS);
      r.push({ ok, at: now(), cls });
      if (r.length > HEALTH_KEEP) r.shift();
      recent.set(k, r);
    }
    if (ok || !kind) {
      misses.delete(k);
      streaks.delete(k);
      stalled.clear(); // somebody answered: the connection works
      return;
    }
    const st = streaks.get(k);
    // Models of several providers timing out with no answer from anyone in between is a stalled connection (a dead
    // Wi-Fi, a VPN gone, a machine out of memory), not hung models: nobody goes on the bench for it, or two requests
    // during a short stall would keep every model out for 20 minutes, and the next two for hours (E-65).
    if (kind === "TIMEOUT") stalled.set(e.provider, now());
    const stall = kind === "TIMEOUT" && [...stalled.values()].filter((at) => now() - at < STALL_WINDOW_MS).length >= STALL_PROVIDERS;
    if (stall) {
      safely("log", () => logger.warn("connection_stalled", { provider: e.provider, model: e.id, providers: stalled.size }));
      return;
    }
    // A refused request may be the request's fault, and one that never left this computer says nothing about the model.
    if (kind !== "BAD_REQUEST" && kind !== "NETWORK") misses.set(k, (misses.get(k) ?? 0) + 1);
    const again = kind === "BAD_REQUEST" && st?.kind === kind && reqId !== undefined && st.reqId === reqId;
    const n = st && st.kind === kind ? (again ? st.n : st.n + 1) : 1;
    streaks.set(k, { kind, n, ...(reqId !== undefined ? { reqId } : {}) });
    const steps = BENCH[kind];
    const minutes = steps ? steps[Math.min(n, steps.length) - 1]! : 0;
    if (minutes > 0) {
      const until = now() + minutes * 60_000;
      const cur = modelCooldowns.get(k);
      if (!cur || cur.until < until) modelCooldowns.set(k, { until, hard: true });
      // Kept across restarts (a restart is no reason to ask a model that keeps hanging again at once). A refused
      // request is not kept: it is rolled back when another model refuses it the same way.
      if (kind !== "BAD_REQUEST") safely("ledger", () => void ledger.hold(benchHoldKey(k), benchWhy(kind), minutes * 60_000));
      safely("log", () => logger.warn("model_benched", { provider: e.provider, model: e.id, kind, inRow: n, minutes }));
    }
  }
  /**
   * Mostly failing lately: at least 4 tries in the last half hour with under half answered, counting every kind of
   * work together, or just this kind (a model can chat well and slip on tool calls). Such a model is tried after the
   * others, and after the window with no new tries it is trusted again, so it is never written off for good.
   */
  const unreliable = (e: CatalogEntry, cls?: string) => {
    const t = now();
    const all = (recent.get(key(e)) ?? []).filter((x) => t - x.at < HEALTH_WINDOW_MS);
    const failing = (list: typeof all) => list.length >= 4 && list.filter((x) => x.ok).length / list.length < 0.5;
    return failing(all) || (cls !== undefined && failing(all.filter((x) => x.cls === cls)));
  };
  const key = (e: CatalogEntry) => `${e.provider}/${e.id}`;
  /** A provider that refused (wrong key, refused request) is off while it rests, then asked again: one answer ends it. */
  const providerOff = (id: ProviderId): ErrorKind | undefined => {
    const s = state(id);
    return s.disabled && (s.disabledUntil === undefined || s.disabledUntil > now()) ? s.disabled : undefined;
  };
  const offWhy = (e: CatalogEntry): ErrorKind | undefined =>
    providerOff(e.provider) ?? modelOff.get(key(e)) ?? (ledger.held(key(e))?.why === NOT_SERVED ? "CONFIG" : undefined);
  /**
   * A paid provider whose account is out of credit, or a provider whose free models were refused for billing (both
   * kept across restarts); a request for that provider alone still asks it.
   */
  const broke = (e: CatalogEntry, req?: ModelRequest) =>
    (syncAdapter(e.provider), req?.onlyProvider === e.provider) ? undefined : isFree(e) ? ledger.held(freeHoldKey(e.provider)) : ledger.held(e.provider);
  /** Michael's newest request with what was said to the task since ("continue", IMPEX's own notes), in characters: no fitting shortens these. */
  const newestTurn = (req: ModelRequest): number =>
    req.messages.slice(Math.max(0, req.messages.findLastIndex(startsTurn))).reduce((n, m) => (m.role === "user" ? n + m.text.length + 2 : n), 0);
  /**
   * The prompt and tool list a model with `cap` characters of room is sent in a form: "tiny" is the request's small-window
   * form (ADR-0282), whose loaded tool groups are kept only as far as they fit beside the prompt and the conversation (E-1360).
   */
  const parts = (req: ModelRequest, form: Form, cap: number): { system: string; tools: ToolSpec[] | undefined } => {
    if (form !== "tiny") return { system: req.system, tools: req.tools };
    const system = req.compact?.system ?? req.system;
    if (!req.tools?.length) return { system, tools: req.tools }; // a call made without tools stays without them, whatever its small-window form lists
    const tools = tinyTools(req.compact?.tools ?? req.tools);
    const groups = req.compact?.groups;
    if (!groups?.length || !Number.isFinite(cap)) return { system, tools };
    return { system, tools: toolsWithin(tools, groups, cap - system.length - Math.max(SMALL_TALK_ROOM, newestTurn(req) + SMALL_TALK_ROOM / 2)) };
  };
  const sizes = new WeakMap<object, Map<string, { total: number; fixed: number }>>();
  /**
   * What a request weighs in a form: all of it (`total`), and the part no fitting can shrink (`fixed`): the prompt, the
   * tool list as the model gets it (short descriptions below SLIM_BELOW), and Michael's newest turn.
   */
  const sizeOf = (req: ModelRequest, form: Form, cap: number): { total: number; fixed: number } => {
    let known = sizes.get(req);
    if (!known) sizes.set(req, (known = new Map()));
    const id = form === "tiny" ? `tiny ${cap}` : form;
    let n = known.get(id);
    if (!n) {
      const { system, tools } = parts(req, form, cap);
      const shown = tools?.length ? JSON.stringify(form === "full" ? tools : slimTools(tools)).length : 0;
      n = { total: requestChars({ system, tools, messages: req.messages }), fixed: system.length + shown + Math.max(2_000, newestTurn(req)) };
      known.set(id, n);
    }
    return n;
  };
  /**
   * Which form of a request a model with this much room is sent: whole; with short tool descriptions (below SLIM_BELOW);
   * or, below TINY_BELOW or when even the short form's fixed part leaves the conversation no room, the small-window form.
   */
  const formFor = (req: ModelRequest, cap: number): Form =>
    cap >= SLIM_BELOW ? "full" : cap >= TINY_BELOW && cap >= sizeOf(req, "slim", cap).fixed ? "slim" : "tiny";
  const ceilings = new WeakMap<object, Map<string, { cap: number; form: Form } | undefined>>();
  /**
   * How a request goes under a stated ceiling of characters (E-1544): fitted here as the adapter will fit it, and counted as
   * the JSON the provider counts. Undefined when even its least form is over: such a model is not asked. Asking it anyway
   * was a refusal for every request of a task ("16,000 characters max", 13 times in four coding tasks).
   */
  const underCeiling = (req: ModelRequest, room: number, cap: number): { cap: number; form: Form } | undefined => {
    let known = ceilings.get(req);
    if (!known) ceilings.set(req, (known = new Map()));
    const id = `${room} ${cap}`;
    if (known.has(id)) return known.get(id);
    let found: { cap: number; form: Form } | undefined;
    for (let own = Math.min(cap, room), before = Infinity, tries = 0; tries < 8 && own > 0; tries++) {
      const form = formFor(req, own);
      const { system, tools } = parts(req, form, own);
      const fitted = fitToBudget(system, withoutImages(req.messages), tools, own);
      const wire = wireChars(system, fitted.messages, fitted.tools);
      if (wire <= room) { found = { cap: own, form }; break; }
      if (wire >= before) break; // nothing left to cut
      before = wire;
      own -= Math.max(200, wire - room);
    }
    known.set(id, found);
    return found;
  };
  /**
   * What this request would weigh for this model once fitted to it, in characters and in the model's tokens. Never
   * less than its fixed part (`floor`): a budget smaller than that is not what the model would receive (seen live:
   * Groq was offered turns far over its allowance and refused each one). `over`: the provider's stated ceiling, when no
   * form of the request stays under it.
   */
  function weight(e: CatalogEntry, req: ModelRequest): { chars: number; floor: number; tokens: number; budget: number | undefined; form: Form; cap: number; over?: string } {
    let budget = ledger.budgetChars(key(e));
    let cap = budget ?? opts.registry.get(e.provider).maxRequestChars ?? Infinity;
    let form = formFor(req, cap);
    let over: string | undefined;
    const ceiling = ledger.ceiling(key(e));
    if (ceiling?.room !== undefined) {
      const under = underCeiling(req, ceiling.room, cap);
      if (under) { budget = cap = under.cap; form = under.form; }
      else over = `at most ${ceiling.chars!.toLocaleString("en-US")} characters`;
    }
    if (ceiling?.tools !== undefined && (parts(req, form, cap).tools?.length ?? 0) > ceiling.tools) over = `at most ${ceiling.tools} tools`;
    const { total, fixed } = sizeOf(req, form, cap);
    const floor = Math.min(total, fixed);
    const pictures = e.vision ? Math.min(3, req.messages.reduce((n, m) => n + (m.images?.length ?? 0), 0)) * (opts.registry.get(e.provider).pictureChars ?? 0) : 0;
    const chars = Math.max(Math.min(total + pictures, cap), floor);
    return { chars, floor, tokens: ledger.estimate(key(e), chars), budget, form, cap, ...(over ? { over } : {}) };
  }
  interface PerRequest {
    id: number;
    /** Free models that refused this request as a bad request, and how things stood for them before. */
    refused: Array<{ key: string; provider: string; id: string; why: string; streak: { kind: ErrorKind; n: number; reqId?: number } | undefined; cooldown: { until: number; hard: boolean } | undefined }>;
    /** A reply that was cut off before any text: given back only when no model does better. */
    cutOff?: ModelResponse;
    /** Models that refused this request for its size and cannot be sent it any smaller: not waited for, not asked again. */
    tooBig: Set<string>;
    /** What each model was last sent of this request when it refused it for size, in characters. */
    refusedSize: Map<string, number>;
    /** Models that would have told of every word they write, and told of none before their time was up. */
    mute: Set<string>;
    /** The run this request belongs to, when it may begin only with room to finish. */
    run?: object;
  }
  let requestIds = 0;
  const perRequest = new WeakMap<object, PerRequest>();
  const begun = new WeakSet<object>(); // such runs that a model with a daily allowance has answered
  const forRequest = (req: ModelRequest): PerRequest => {
    let p = perRequest.get(req);
    if (!p) perRequest.set(req, (p = { id: ++requestIds, refused: [], tooBig: new Set(), refusedSize: new Map(), mute: new Set() }));
    return p;
  };
  /**
   * When this candidate may be tried again: the latest of its provider's cooldown, its own, and the moment its
   * allowance has room for `tokens` (the ledger). An allowance is the provider's own word, so that wait is never cut short.
   */
  const cool = (e: CatalogEntry, tokens = 0): { until: number; hard: boolean } => {
    const s = state(e.provider);
    const m = modelCooldowns.get(key(e));
    let own = m && m.until > s.cooldownUntil ? m : { until: s.cooldownUntil, hard: s.hardCooldown };
    // What was held across a restart: a model benched for failing, and an allowance shared by a provider's free models.
    for (const h of [ledger.held(benchHoldKey(key(e))), isFree(e) ? ledger.held(accountHoldKey(e.provider)) : undefined]) {
      if (h && h.untilMs > own.until) own = { until: h.untilMs, hard: true };
    }
    const wait = ledger.waitMs(key(e), tokens, COUNT_SLACK);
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

  /**
   * A server-side failure (overloaded, 5xx, no connection) of one model. When a second model of the same provider fails
   * the same way within two minutes the provider as a whole is down: it rests, a minute at first and longer each time
   * in a row, instead of every one of its models being asked and failing in turn.
   */
  function providerFault(entry: CatalogEntry): void {
    const s = state(entry.provider);
    const t = now();
    s.faults = s.faults.filter((f) => t - f.at < FAULT_WINDOW_MS && f.model !== key(entry));
    s.faults.push({ at: t, model: key(entry) });
    if (s.faults.length < 2) return;
    const ms = Math.min(TRIP_MAX_MS, TRIP_BASE_MS * 2 ** s.trips);
    s.trips += 1;
    s.faults = [];
    if (s.cooldownUntil < t + ms) {
      s.cooldownUntil = t + ms;
      s.hardCooldown = false; // our own guess: the "never sit waiting" rule may still try it early
    }
    safely("log", () => logger.warn("provider_down", { provider: entry.provider, ms, inRow: s.trips }));
  }

  /** Both of its models failed together a moment ago: asking this one again is a wasted call. */
  const providerDown = (id: ProviderId): boolean => {
    const s = state(id);
    return s.trips > 0 && s.cooldownUntil > now();
  };

  /** One attempt. Returns the response, or null when the router should try the next candidate. */
  async function attempt(entry: CatalogEntry, req: ModelRequest, attempts: Attempt[], limitMs?: number | "full"): Promise<ModelResponse | null> {
    const s = state(entry.provider);
    const k = key(entry);
    const base = { provider: entry.provider, model: entry.id } as const;
    if (opts.mayCall && !opts.mayCall(entry)) {
      attempts.push({ ...base, outcome: "skipped", detail: "no longer in the rotation", latencyMs: 0 });
      return null;
    }
    // The same rule as the candidate list (S-02), asked again at the call: no other path may hand private data to such a model.
    if (keepsPrivate(req) && !privateSafe(entry) && carriesPrivate(req)) {
      attempts.push({ ...base, outcome: "skipped", detail: "may train on business data", latencyMs: 0 });
      return null;
    }
    // The task's own cost limit (E-524): a paid model whose worst case for this request is more than what is left for the
    // task is not asked. The worst case is the whole prompt plus the most it may write; a free model costs nothing.
    if (req.taskBudgetUsd !== undefined && !isFree(entry)) {
      const worst = computeCost({ input: weight(entry, req).tokens, output: Math.min(entry.maxOutputTokens, req.maxTokens), cacheRead: 0, cacheWrite: 0 }, entry);
      if (worst > req.taskBudgetUsd) {
        attempts.push({ ...base, outcome: "skipped", detail: `could cost up to $${worst.toFixed(2)}, over the $${Math.max(0, req.taskBudgetUsd).toFixed(2)} ${TASK_CAP}`, latencyMs: 0 });
        return null;
      }
    }
    const adapter = opts.registry.get(entry.provider);
    const most = entry.patientMs ?? (limitMs === "full" ? opts.timeoutMs : Math.min(opts.timeoutMs, entry.timeoutMs ?? Infinity));
    const first = typeof limitMs === "number" ? Math.min(limitMs, most) : most;
    // A spoken answer has no use for a model that writes for half a minute: its short limit is the whole limit.
    const wait = patience(first, req.fast ? first : most);
    const signal = req.signal ? AbortSignal.any([req.signal, wait.over]) : wait.over;
    const start = now();
    // Paid Claude follows the credit policy; the per-request level steers the free models (ADR-0061).
    const effort = isFree(entry) ? (req.effort ?? opts.effort?.()) : (opts.effort?.() ?? req.effort);
    const w = weight(entry, req);
    req.beforeAttempt?.();
    let call: Call | undefined;
    safely("ledger", () => { call = ledger.begin(k, w.tokens); });
    // A free model's output costs nothing, so a small cap only cuts reasoning models off mid-thought. Not where the
    // allowance is a few thousand tokens a minute (Groq), which a big cap would use up by itself.
    const tpm = ledger.limitsOf(k).tpm;
    const least = isFree(entry) && !(tpm !== undefined && tpm < 20_000) ? FREE_MIN_OUTPUT : 0;
    const replyCap = ledger.replyCap(k) ?? Infinity;
    const maxTokens = Math.min(entry.maxOutputTokens, replyCap, Math.max(req.maxTokens, least));
    // A model with a small window gets the request's small-window form (ADR-0282): shorter prompt, least tool list.
    const sent = parts(req, w.form, w.cap);
    const said = maxTokens > req.maxTokens ? req.maxTokens : maxTokens === replyCap ? replyCap : undefined;
    const system = said !== undefined ? `${sent.system}\n\nKeep your reply within about ${said} tokens.` : sent.system;

    let result;
    try {
      result = await adapter.complete({
        model: (req.privateWorkspace || req.freeOnly) && entry.serverFallback !== false ? { ...entry, serverFallback: false } : entry,
        system,
        messages: entry.vision ? req.messages : withoutImages(req.messages),
        maxTokens,
        signal,
        ...(sent.tools ? { tools: sent.tools } : {}),
        ...(effort ? { effort } : {}),
        ...(w.budget !== undefined ? { budgetChars: w.budget } : {}),
        alive: wait.alive,
      });
      wait.end();
    } catch (e) {
      wait.end();
      const err = classifyError(e, entry.provider, req.signal ? { user: req.signal, timeout: wait.over } : { timeout: wait.over });
      if (err.kind === "TIMEOUT" && adapter.streams && !wait.heard()) forRequest(req).mute.add(k);
      err.message = logger.redact(err.message);
      const detail = req.privateWorkspace ? String(err.status ?? err.kind) : `${err.status ?? err.kind}: ${err.message}`.slice(0, MAX_DETAIL);
      attempts.push({ ...base, outcome: "failed", errorKind: err.kind, detail, latencyMs: now() - start });
      safely("log", () =>
        logger.warn("model_attempt_failed", {
          provider: entry.provider, model: entry.id, kind: err.kind, status: err.status,
          ...(!req.privateWorkspace ? { requestId: err.requestId } : {}),
          detail,
        }),
      );
      // Refused only for how long a reply was asked for (Groq's OTPM, E-1361): the same model takes the same request with a
      // smaller cap, so it is asked again at once, and never asked for more from then on.
      const reply = err.kind === "TOO_LARGE" || err.kind === "RATE_LIMIT" ? parseRateMessage(err.message) : {};
      if (reply.output && reply.limit && maxTokens > reply.limit && !req.signal?.aborted) {
        safely("ledger", () => ledger.replyTooLong(k, reply.limit!, call));
        if (ledger.replyCap(k) === reply.limit) return attempt(entry, req, attempts, limitMs);
      }
      const action = routerAction(err.kind);
      // Too big says nothing about the model, and a bad request is counted below, once it is clear whose fault it was.
      if (err.kind !== "CANCELLED" && err.kind !== "TOO_LARGE" && err.kind !== "BAD_REQUEST" && !req.signal?.aborted) safely("health", () => outcome(entry, false, err.kind, undefined, taskClass(req)));
      if (err.kind === "TOO_LARGE") {
        // Too big for this model only: its next request is fitted smaller (never below what cannot shrink), and what
        // the refusal says of its allowance is learned, so a request it can never take is skipped up front.
        const said = reply.output ? null : TOO_LARGE_SAID.exec(err.message);
        const meter = parseRateMessage(err.message).meter;
        const ceiling = parseCeiling(err.message);
        safely("ledger", () => ledger.tooLarge(k, err.sentChars ?? w.chars, {
          floor: w.floor, ...(ceiling ? { ceiling } : {}),
          ...(said ? { limit: Number(said[1]!.replace(/,/g, "")), requested: Number(said[2]!.replace(/,/g, "")), meter: meter === "tpd" ? "tpd" : "tpm" } : {}),
        }, call));
        // Fitted to what was just learned, the request may now be smaller: then it can be sent again at once. If it
        // cannot shrink any further, this model cannot take it at all (E-109), and with nothing learned it pauses, so
        // the same model is not sent the same request again at once. The router's guess of the next size can be below
        // what the provider can really cut it to (it keeps the newest steps whole), so a size sent twice ends it too.
        const mine = forRequest(req);
        const sent = err.sentChars ?? w.chars;
        const before = mine.refusedSize.get(k);
        mine.refusedSize.set(k, sent);
        const next = weight(entry, req);
        const smaller = !next.over && next.chars < sent && (before === undefined || sent < before);
        if (!smaller) mine.tooBig.add(k);
        // With its ceiling known the next request is judged by that: one it can take need not wait.
        if (!said && !ceiling && !smaller) modelCooldowns.set(k, { until: now() + 60_000, hard: false });
        return null;
      }
      if (action === "cooldown") {
        let ms = cooldownMs(err);
        if (err.kind === "RATE_LIMIT") {
          // The ledger reads the refusal (which allowance, how big, back when) and remembers it.
          let rest: { ms: number; hard: boolean; window?: "minute" | "day" } = { ms, hard: err.retryAfterMs !== undefined };
          safely("ledger", () => {
            rest = ledger.limited(k, { ...(call ? { call } : {}), message: err.message, ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}), ...(err.rate ? { rate: err.rate } : {}) });
          });
          ms = rest.ms;
          modelCooldowns.set(k, { until: now() + ms, hard: rest.hard });
          // One allowance for all of a provider's free models (OpenRouter's 50 requests a day): every one of them
          // rests, not just the model that was refused, so the siblings are not each asked and refused in turn.
          if (isFree(entry) && sharedAllowance(err.message)) {
            s.cooldownUntil = Math.max(s.cooldownUntil, now() + ms);
            s.hardCooldown = s.hardCooldown || rest.hard;
            if (rest.hard) safely("ledger", () => void ledger.hold(accountHoldKey(entry.provider), `shared ${rest.window === "day" ? "daily" : "minute"} allowance used up`, ms));
            safely("log", () => logger.warn("provider_allowance_shared", { provider: entry.provider, model: entry.id, ms }));
          }
        } else if (err.kind === "TIMEOUT") {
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
          // "503, Retry-After: 600" is the provider's own word: it is kept (at most SAID_REST_MAX_MS), not asked again
          // every few seconds on a guess (E-63).
          const said = err.retryAfterMs !== undefined && err.retryAfterMs > 0 ? Math.min(err.retryAfterMs, SAID_REST_MAX_MS) : 0;
          if (said > ms) ms = said;
          modelCooldowns.set(k, { until: now() + ms, hard: said >= ms });
          safely("health", () => providerFault(entry));
        } else if (err.kind === "BILLING" && isFree(entry)) {
          // A free model refused for billing (402): the account wants something (a card, a paid plan, a new month),
          // and every free model of that provider would say the same. They all rest, across restarts, from an hour
          // up to a day, instead of each model being asked again every half hour (bug B-18: Cerebras 402s).
          safely("ledger", () => void ledger.hold(freeHoldKey(entry.provider), FREE_REFUSED, freeRestMs));
          modelCooldowns.set(k, { until: now() + ms, hard: true });
        } else if (err.kind === "BILLING" && listCandidates().filter((c) => c.provider === entry.provider).length > 1) {
          safely("ledger", () => void ledger.hold(entry.provider, OUT_OF_CREDIT, creditRestMs));
          modelCooldowns.set(k, { until: now() + ms, hard: true }); // the provider's other (free) models go on
        } else {
          // An empty paid account is kept in the ledger, so a restart does not ask it again at once.
          if (err.kind === "BILLING" && !isFree(entry)) safely("ledger", () => void ledger.hold(entry.provider, OUT_OF_CREDIT, creditRestMs));
          // The connection itself failed: the provider rests as a whole, longer each time in a row.
          if (err.kind === "NETWORK") {
            // The request never reached the provider: it used none of the model's allowance (E-64).
            safely("ledger", () => ledger.unsent(k, call));
            ms = Math.min(300_000, ms * 2 ** s.netStrikes);
            s.netStrikes += 1;
          }
          s.cooldownUntil = now() + ms;
          s.hardCooldown = err.kind === "BILLING"; // an empty account is not worth an early retry
          if (err.kind === "NETWORK") safely("health", () => providerFault(entry));
        }
        safely("log", () => logger.warn("provider_cooldown", { provider: entry.provider, model: entry.id, ms }));
        return null;
      }
      if (action === "next") {
        // Not understood: this model sits out a minute, so the next requests do not each pay for the same failure.
        if (err.kind === "UNKNOWN") {
          const cur = modelCooldowns.get(k);
          if (!cur || cur.until < now() + 60_000) modelCooldowns.set(k, { until: now() + 60_000, hard: false });
        }
        return null;
      }
      if (err.kind === "BAD_REQUEST" && isFree(entry)) {
        const mine = forRequest(req);
        const why = sameRefusal(err.message, entry.id);
        if (mine.refused.some((r) => r.why === why && r.key !== k && provesRequestAtFault(r, entry, why))) {
          // Two models refused this request in the same words: the request is at fault (a broken message in its
          // history), not the models. Nobody is benched for it, and the caller gets the error to repair the request.
          for (const r of mine.refused) {
            if (r.streak) streaks.set(r.key, r.streak);
            else streaks.delete(r.key);
            if (r.cooldown) modelCooldowns.set(r.key, r.cooldown);
            else modelCooldowns.delete(r.key);
          }
          safely("log", () => logger.warn("model_request_rejected", { provider: entry.provider, model: entry.id, models: mine.refused.length + 1, detail }));
          err.attempts = attempts;
          if (req.privateWorkspace) err.message = `The model provider rejected the engineering request (${err.kind}).`;
          throw err;
        }
        mine.refused.push({ key: k, provider: entry.provider, id: entry.id, why, streak: streaks.get(k), cooldown: modelCooldowns.get(k) });
        if (!req.signal?.aborted) safely("health", () => outcome(entry, false, err.kind, mine.id, taskClass(req)));
        const cur = modelCooldowns.get(k);
        if (!cur || cur.until < now() + 60_000) modelCooldowns.set(k, { until: now() + 60_000, hard: false });
        return null;
      }
      if (action === "disable") {
        // A wrong key ends the provider; a model it does not serve (any more) ends that model only, for a week.
        if (err.kind === "CONFIG" && (err.status === 404 || err.status === 410)) {
          modelOff.set(k, err.kind);
          safely("ledger", () => void ledger.hold(k, NOT_SERVED, NOT_SERVED_MS));
        } else {
          // Not for good: a refusal can be a hiccup (a gateway's 403) or a key fixed since. The provider rests,
          // longer each time in a row, is asked once when the rest is over, and any answer ends it.
          s.disabledStrikes += 1;
          s.disabled = err.kind;
          s.disabledUntil = now() + disabledRestMs(err.kind, s.disabledStrikes);
        }
        safely("log", () => logger.warn("provider_disabled", { provider: entry.provider, model: entry.id, reason: err.kind }));
        return null;
      }
      err.attempts = attempts;
      if (req.privateWorkspace) err.message = `The model provider rejected the engineering request (${err.kind}).`;
      throw err;
    }

    // Workspace requests disable provider-side fallback, so keep the selected catalog identity in logs.
    const model = req.privateWorkspace ? entry.id : result.model;
    const cutOff = result.stopReason === "max_tokens" && result.text.trim().length < 20;
    const empty = result.stopReason === "end" && result.text.trim() === "" && Boolean(req.tools?.length);
    if (isFree(entry) && !result.toolCalls?.length && (cutOff || empty)) {
      // It thought until the cap and said nothing, or ended with nothing at all: a slip on this turn, not a broken
      // model. The next model is asked, nobody is benched, and this reply is given back only when nobody does better.
      const latency = now() - start;
      const t = result.tokens;
      const detail = cutOff ? CUT_OFF : EMPTY_REPLY;
      safely("ledger", () => ledger.settled(k, { ...(call ? { call } : {}), tokens: t.input + t.output + t.cacheRead + t.cacheWrite, ...(result.rate ? { rate: result.rate } : {}) }));
      attempts.push({ ...base, outcome: "failed", errorKind: "BAD_OUTPUT", detail, latencyMs: latency });
      safely("log", () => logger.warn("model_attempt_failed", { provider: entry.provider, model: entry.id, kind: "BAD_OUTPUT", detail, output: t.output }));
      forRequest(req).cutOff ??= { ...result, model, provider: entry.provider, costUsd: 0, priceEstimated: false, latencyMs: latency, attempts: [] };
      req.onAttemptUsage?.(t, 0);
      return null;
    }
    s.cooldownUntil = 0;
    s.hardCooldown = false;
    s.faults = [];
    s.trips = 0;
    s.netStrikes = 0;
    s.disabledStrikes = 0;
    delete s.disabled;
    delete s.disabledUntil;
    modelCooldowns.delete(k);
    strikes.delete(k);
    safely("ledger", () => {
      ledger.release(isFree(entry) ? freeHoldKey(entry.provider) : entry.provider);
      ledger.release(benchHoldKey(k));
      if (isFree(entry)) ledger.release(accountHoldKey(entry.provider));
    });
    safely("health", () => outcome(entry, true, undefined, undefined, taskClass(req)));
    safely("speed", () => { const prev = speed.get(k); speed.set(k, prev === undefined ? now() - start : prev * 0.7 + (now() - start) * 0.3); saveSpeed(); });
    const t = result.tokens;
    safely("ledger", () =>
      ledger.settled(k, {
        ...(call ? { call } : {}),
        // Groq does not count what it read from its cache (console.groq.com/docs/prompt-caching, read 2026-12-22).
        tokens: t.input + t.output + (entry.provider === "groq" ? 0 : t.cacheRead) + t.cacheWrite,
        promptTokens: t.input + t.cacheRead + t.cacheWrite,
        ...(result.sentChars !== undefined ? { chars: result.sentChars } : {}),
        ...(result.rate ? { rate: result.rate } : {}),
      }),
    );
    const { run } = forRequest(req);
    if (run && (freeProvider(entry.provider)?.sharedDay || ledger.usage(k).day !== undefined)) begun.add(run);
    const latencyMs = now() - start;
    const price = usage.price(model, entry);
    const response: ModelResponse = {
      ...result,
      model,
      provider: entry.provider,
      costUsd: computeCost(result.tokens, price.entry),
      priceEstimated: price.estimated,
      latencyMs,
      attempts: [...attempts, { ...base, model, outcome: "ok", latencyMs }],
      // What the request weighed by part, before the adapter fitted it (E-419): sizes only, never content.
      sent: { form: w.form, system: sent.system.length, tools: sent.tools?.length ? JSON.stringify(sent.tools).length : 0, messages: requestChars({ system: "", messages: req.messages }) },
    };
    safely("usage record", () => usage.record(response, req.sessionId));
    safely("log", () => {
      if (!req.privateWorkspace) for (const w of result.warnings ?? []) logger.warn("adapter_warning", { provider: entry.provider, detail: w });
      // Only a real failure is a fallback; models passed over (resting, out of credit) are not.
      const failedFirst = attempts.find((a) => a.outcome === "failed");
      if (failedFirst) logger.warn("model_fallback", { from: failedFirst.provider, fromModel: failedFirst.model, to: entry.provider, model });
      logger.info("model_call", {
        provider: entry.provider, model, stopReason: result.stopReason,
        tokens: result.tokens, costUsd: response.costUsd, latencyMs,
      });
    });
    req.onAttemptUsage?.(t, response.costUsd);
    return response;
  }

  /** Private business data (S-02), or what the user was promised stays private whatever the switch says. */
  const keepsPrivate = (req: ModelRequest) => (req.privateAlways || (opts.privateRouting?.() ?? "strict") !== "off");

  /** How much of its day a free model has used, 0 to 1: requests or tokens, whichever is further; 0 where no daily limit is known. */
  function dayUsed(c: CatalogEntry, spent: Map<string, number>): number {
    const shared = freeProvider(c.provider)?.sharedDay;
    if (!shared) return ledger.usage(key(c)).day ?? 0;
    return [...spent].reduce((n, [k, r]) => (k.startsWith(`${c.provider}/`) ? n + r : n), 0) / shared;
  }

  /**
   * The owner's own model server (ADR-0416) stands outside the rotation: two processor cores need minutes where the others need
   * seconds. It is asked for a model by name, or when nobody else can answer, instead of failing the task. Never for a spoken
   * answer, and never when the caller gave no time to wait.
   */
  async function complete(asked: ModelRequest): Promise<ModelResponse> {
    const own = opts.ownServer && opts.registry.has("modelhost") ? opts.ownServer : undefined;
    const prepared = (): ModelRequest => { const { run: _run, ...kind } = opts.runKind?.() ?? {}; const req = { ...kind, ...asked }; return opts.hide ? withHidden(req, opts.hide) : req; };
    if (asked.ownModel !== undefined) {
      const entry = own?.(asked.ownModel)[0];
      if (!entry) throw new ModelError("NO_PROVIDER", `Your own model server has no model named "${asked.ownModel.slice(0, 80)}", or it is not connected.`);
      const attempts: Attempt[] = [];
      const r = await attempt(entry, prepared(), attempts);
      if (r) return r;
      const said = attempts.at(-1);
      throw new ModelError("ALL_PROVIDERS_FAILED", `Your own model server did not answer with ${entry.id}: ${said?.detail ?? "no reason given"}.`, { attempts });
    }
    try {
      return await completeShared(asked);
    } catch (e) {
      const mine = asked.onlyProvider === undefined || asked.onlyProvider === "modelhost";
      if (!own || !mine || !(e instanceof ModelError) || !["ALL_PROVIDERS_FAILED", "NO_PROVIDER", "BUDGET"].includes(e.kind) || asked.fast || asked.maxRateLimitWaitMs === 0 || asked.signal?.aborted) throw e;
      const attempts: Attempt[] = [...(e.attempts ?? [])];
      const entry = own()[0];
      if (!entry || offWhy(entry) || cool(entry).until > now()) throw e; // it said "busy", or failed a moment ago: left to rest
      safely("log", () => logger.info("own_model_server_asked", { model: entry.id }));
      const r = await attempt(entry, prepared(), attempts);
      if (r) return r;
      throw e;
    }
  }

  async function completeShared(asked: ModelRequest): Promise<ModelResponse> {
    // Every call of a run nobody watches counts as such, also its summaries and reviews (E-2155).
    const { run, ...kind } = opts.runKind?.() ?? {};
    let req: ModelRequest = { ...kind, ...asked };
    if (opts.hide) req = withHidden(req, opts.hide);
    if (opts.dailyBudgetUsd === 0 && !req.freeOnly) req = { ...req, freeOnly: true };
    let candidates = listCandidates().filter((c) => opts.registry.has(c.provider));
    if (req.onlyProvider) candidates = candidates.filter((c) => c.provider === req.onlyProvider);
    if (req.privateWorkspace) candidates = candidates.filter((c) => !freeProvider(c.provider)?.keyless);
    // Private business data (S-02): never to a provider whose free terms allow training or human review. The providers
    // held back are named when nothing else can answer, as paid models held back at $0 are.
    let privateHeld: string[] = [];
    // Held to the private-safe models, whether or not one that may train was configured to hold back (E-109).
    const privateOnly = keepsPrivate(req) && carriesPrivate(req);
    if (privateOnly) {
      privateHeld = [...new Set(candidates.filter((c) => !privateSafe(c)).map((c) => providerName(c.provider)))];
      candidates = candidates.filter(privateSafe);
    }
    // The way out, in plain words: a free key that keeps the data private and is not added yet, or else only waiting.
    const keyless = (["groq", "cloudflare"] as const).filter((p) => !opts.registry.has(p)).map(providerName);
    const privateNote = privateOnly
      ? `${privateHeld.length ? ` Your business data was kept off ${listed(privateHeld)}: their free terms allow training on what they are sent or human review, or do not rule it out.` : " This request holds your business data, so only a model that keeps it private may take it."} ${PRIVATE_SAFE} keep it private. ${keyless.length ? `To keep it private and still get answers, add a free ${keyless.join(" or ")} key on the Models page${req.privateAlways ? "" : ", or switch private routing off there"}.` : req.privateAlways ? "Try again later." : "To get an answer now, switch private routing off on the Models page; otherwise try again later."}`
      : "";
    const priced = (c: CatalogEntry) => !isFree(c) || Boolean(c.longPrompt && Object.values(c.longPrompt.priceUsdPerMTok).some((price) => price > 0));
    // Paid models this request may not use, so a failure can say why they were not tried (ADR-0094: never a silent
    // paid fallback, and never a silent refusal of one either).
    const paidHeld = req.freeOnly ? candidates.filter(priced).length : 0;
    if (req.freeOnly) candidates = candidates.filter((c) => !priced(c));
    if (req.mustSee) {
      const seeing = candidates.filter((c) => c.vision);
      if (!seeing.length) throw new ModelError("NO_PROVIDER", `No ${req.freeOnly ? "free " : ""}model that can look at pictures is switched on${privateOnly ? " that may take your private data" : ""}.${privateNote}`);
      candidates = seeing;
    }
    // A request with pictures goes to the models that can see first (the order is otherwise kept).
    if (req.messages.some((m) => m.images?.length)) candidates = [...candidates.filter((c) => c.vision), ...candidates.filter((c) => !c.vision)];

    if (candidates.length === 0 && privateHeld.length) {
      throw new ModelError("NO_PROVIDER", `${paidHeld ? `No free model that keeps business data private is switched on (${paidHeld === 1 ? "a paid one was" : `${paidHeld} paid ones were`} not used).` : "No model that keeps business data private is switched on."}${privateNote}`);
    }

    // Out of budget: paid models rest and the free ones carry on (ADR-0015). With no free model, stop.
    const spent = usage.todaySpentUsd();
    const free = candidates.filter(isFree);
    let hold: string | undefined;
    if (spent >= opts.dailyBudgetUsd) {
      if (free.length === 0) {
        throw new ModelError(
          "BUDGET",
          `Daily budget of $${opts.dailyBudgetUsd.toFixed(2)} reached ($${spent.toFixed(4)} spent today). No eligible model is available.`,
        );
      }
      hold = "daily budget reached";
    } else if (free.length > 0) {
      hold = opts.holdPaid?.();
    }
    if (candidates.length === 0) {
      const which = paidHeld ? `No free model is available, and ${paidHeld === 1 ? "the paid model was" : `${paidHeld} paid models were`} not used: ${opts.dailyBudgetUsd === 0 ? "the budget is $0" : "this request is limited to free models"}.`
        : req.onlyProvider ? `Provider "${req.onlyProvider}" is not enabled.` : "No model provider is enabled.";
      throw new ModelError("NO_PROVIDER", which);
    }
    const daySpent = req.background ? new Map(ledger.snapshot().map((s) => [s.key, s.day.requests])) : new Map<string, number>();
    if (run) forRequest(req).run = run;
    const share = run && !begun.has(run) ? BACKGROUND_SHARE : RECURRING_SHARE;
    const kept = new Set(req.recurring ? free.filter((c) => dayUsed(c, daySpent) >= share) : []);
    const usable = (hold ? free : candidates).filter((c) => !broke(c, req) && !kept.has(c));
    const coolFor = (c: CatalogEntry) => { const w = weight(c, req); return w.over ? { until: Infinity, hard: true } : cool(c, w.tokens); };
    // Usage-based switching (ADR-0031): a model this request would take past the switching point is tried after
    // the ones with more room. It is still there when they cannot answer, so no allowance is ever lost.
    const hot = new Map<string, { at: number; window: string }>();
    if (switchAt < 1) {
      for (const c of candidates) {
        const p = peak(ledger.usage(key(c), weight(c, req).tokens));
        if (p.at >= switchAt) hot.set(key(c), p);
      }
    }
    // Background work (scheduled jobs, goals) leaves the second half of a small daily allowance to what Michael asks for
    // himself (E-1365): it goes after every other model, also after a small one, and is still there when none of them
    // answers. Seen live: 48 half-hourly runs used up every strong model's 20 to 50 requests before he wrote.
    const reserved = new Set<string>();
    if (req.background) {
      for (const c of candidates) {
        if (!isFree(c)) continue;
        const { rpd, tpd } = ledger.limitsOf(key(c));
        const small = freeProvider(c.provider)?.sharedDay ?? rpd;
        // A day of tokens counts as well: Groq's 200,000 are about 20 large requests (E-2155).
        if ((tpd !== undefined || (small !== undefined && small <= SMALL_DAY)) && dayUsed(c, daySpent) >= BACKGROUND_SHARE) reserved.add(key(c));
      }
    }
    const wantsVision = req.messages.some((m) => m.images?.length);
    // Engineering work (ADR-0033): among the free models, the families that are good at code go first. Paid Claude
    // keeps its place at the front, and a model that is being saved or cannot see still gives way as above.
    const coding = req.task === "code" || req.task === "deepcode";
    const deep = req.task === "deepcode";
    // Keep lighter coding-capable models available while preferring the established coding families.
    const coder = (c: CatalogEntry) => {
      if (!coding || !isFree(c) || (deep && STRONGEST_CODERS.test(c.id))) return 0;
      if (CODE_FAMILIES.test(c.id)) return deep ? 1 : 0;
      if (CODING_FALLBACKS.test(c.id)) return deep ? 2 : 1;
      return deep ? 3 : 2;
    };
    // Hard work (high effort, code, or a caller that says so) goes to the stronger free models first (bug B-17): a small model gives way even to a
    // stronger one that is being saved, whose allowance is best spent exactly here. Small models keep easy requests
    // and remain the fallback. Never for a spoken or chit-chat answer (req.fast), where speed is the point. A message a person
    // typed is not easy because it is short (E-1521): `strongFirst` gives it the same order, without the higher effort.
    const hard = !req.fast && (coding || req.effort === "high" || req.strongFirst === true);
    const weak = (c: CatalogEntry) => (hard && isFree(c) && isWeakModel(c.id) ? 1 : 0);
    const anyWeak = hard && candidates.some((c) => weak(c)) && candidates.some((c) => isFree(c) && !weak(c));
    // What past tasks of this kind showed (ADR-0252): a small nudge among the free models, never over the rules above.
    const learned = (c: CatalogEntry) => (req.category && opts.taskScore && isFree(c) ? opts.taskScore(key(c), req.category) : 0);
    const reorder = (hot.size && hot.size < candidates.length) || reserved.size > 0 || coding || anyWeak || Boolean(req.category && opts.taskScore && candidates.some((c) => learned(c) !== 0));
    const score = (c: CatalogEntry) => (coding && isFree(c) ? (opts.codeScore?.(key(c)) ?? 0) : 0);
    const place = (c: CatalogEntry) => (wantsVision && !c.vision ? 64 : 0) + (reserved.has(key(c)) ? 32 : 0) + weak(c) * 16 + (hot.has(key(c)) ? 4 : 0) + coder(c);
    const presorted = reorder ? [...candidates].sort((a, b) => place(a) - place(b) || score(b) - score(a)) : candidates;
    // The learned nudge only moves free models among the places free models already hold (same placing): a paid model
    // never gives way to a free one, and a poor record never pulls a paid model up (review finding, ADR-0252).
    const sorted = (() => {
      if (!(req.category && opts.taskScore)) return presorted;
      const out = [...presorted];
      const groups = new Map<number, number[]>();
      out.forEach((c, i) => { if (isFree(c)) groups.set(place(c), [...(groups.get(place(c)) ?? []), i]); });
      for (const idxs of groups.values()) {
        const items = idxs.map((i) => out[i]!).sort((a, b) => learned(b) - learned(a));
        idxs.forEach((slot, n) => { out[slot] = items[n]!; });
      }
      return out;
    })();
    // A free model that is known to be slow (its answers take longer than the quick limit, or it timed out on 2 of
    // its last 5 tries) goes after the others, for every request: it rarely beats the limit and only burns it.
    const slowModel = (c: CatalogEntry) => {
      if (!isFree(c)) return false;
      const ms = speed.get(key(c));
      return (opts.quickTimeoutMs !== undefined && ms !== undefined && ms > opts.quickTimeoutMs) || (timeouts.get(key(c)) ?? []).filter(Boolean).length >= 2;
    };
    // Deep code wants the strongest answer, not the quickest: a slow model keeps its place (an unreliable one still goes last).
    const cls = taskClass(req);
    const poor = (c: CatalogEntry) => unreliable(c, cls);
    const tier = (c: CatalogEntry) => (poor(c) ? 2 : 0) + (slowModel(c) && !deep ? 1 : 0);
    let order = [...sorted].sort((a, b) => tier(a) - tier(b));
    // A spoken answer: among the free, reliable models, the quickest go first (unknown ones in the middle).
    if (req.fast) {
      const ms = (c: CatalogEntry) => speed.get(key(c)) ?? 3_000;
      const quick = order.filter((c) => isFree(c) && !poor(c)).sort((a, b) => ms(a) - ms(b));
      order = [...order.filter((c) => !isFree(c) && !poor(c)), ...quick, ...order.filter((c) => !quick.includes(c) && (isFree(c) || poor(c)))]; // paid Claude keeps its place
    }
    /** The answer came from a model further down because one before it is being saved: say so, once. */
    const noteSwitch = (r: ModelResponse, entry: CatalogEntry): ModelResponse => {
      if (hot.has(key(entry))) return r;
      const passed = candidates.slice(0, candidates.indexOf(entry)).find((c) => hot.has(key(c)) && !offWhy(c) && !broke(c, req) && !(hold && !isFree(c)) && cool(c).until <= now());
      if (!passed) return r;
      const p = hot.get(key(passed))!;
      safely("log", () => logger.info("model_switch", { from: key(passed), to: key(entry), used: Math.round(p.at * 100), window: p.window }));
      return { ...r, switched: `Switched to ${entry.provider}/${r.model}: this request would take ${passed.provider}/${passed.id} to ${Math.round(p.at * 100)}% of its ${p.window} allowance.` };
    };

    /**
     * The short limit for one attempt. A big prompt legitimately takes longer to read (about 10-15 s for 35k tokens
     * on NVIDIA, seen live), so above 30k tokens it grows by half a second per thousand.
     */
    const quickFor = (c: CatalogEntry): number | undefined => {
      if (!opts.quickTimeoutMs) return undefined;
      const base = req.fast ? Math.min(8_000, opts.quickTimeoutMs) : opts.quickTimeoutMs;
      const tokens = weight(c, req).tokens;
      return tokens > 30_000 ? base + Math.round(tokens / 2) : base;
    };

    const attempts: Attempt[] = [];
    const slow: CatalogEntry[] = [];
    // Bug B-18: one model of a provider timed out, or refused this request as too large, and the provider's other
    // models were asked next with the same request (each NVIDIA timeout a full wait; Groq's 413 three times in a
    // row). They now go to the end of this request's queue: the other providers are asked first, and the
    // provider's siblings still get their turn when nobody else answers.
    const queue = [...order];
    const troubled = new Set<string>();
    const deferred = new Set<CatalogEntry>();
    for (const entry of queue) {
      const base = { provider: entry.provider, model: entry.id } as const;
      if (troubled.has(entry.provider) && !deferred.has(entry) && queue.slice(queue.indexOf(entry) + 1).some((c) => c.provider !== entry.provider)) {
        deferred.add(entry);
        queue.push(entry);
        continue;
      }
      if (hold && !isFree(entry)) {
        attempts.push({ ...base, outcome: "skipped", detail: hold, latencyMs: 0 });
        continue;
      }
      if (kept.has(entry)) {
        attempts.push({ ...base, outcome: "skipped", detail: KEPT_FOR_HIM, latencyMs: 0 });
        continue;
      }
      const credit = broke(entry, req);
      if (credit) {
        attempts.push({ ...base, outcome: "skipped", detail: `${credit.why} (asked again in ${Math.ceil((credit.untilMs - now()) / 60_000)} min)`, latencyMs: 0 });
        continue;
      }
      const off = offWhy(entry);
      if (off) {
        attempts.push({ ...base, outcome: "skipped", detail: `disabled after ${off}`, latencyMs: 0 });
        continue;
      }
      const until = coolFor(entry).until;
      if (until > now()) {
        const over = weight(entry, req).over;
        const detail = over ? `${OVER_CEILING}${over}` : Number.isFinite(until) ? `cooling down for ${Math.ceil((until - now()) / 1000)}s` : OVER_ALLOWANCE;
        attempts.push({ ...base, outcome: "skipped", detail, latencyMs: 0 });
        continue;
      }
      // Another model that could answer right now? Then this one gets the short limit and no second try.
      const others = queue.slice(queue.lastIndexOf(entry) + 1).some((c) => c !== entry && usable.includes(c) && !offWhy(c) && coolFor(c).until <= now());
      const quick = others ? quickFor(entry) : undefined;
      let r = await attempt(entry, req, attempts, quick).catch((e: unknown) => {
        // Two gateways refusing in the same words blame the request, but one held back for his own messages may still answer it.
        const held = queue.slice(queue.lastIndexOf(entry) + 1).some((c) => reserved.has(key(c)) && usable.includes(c) && !offWhy(c) && coolFor(c).until <= now());
        if (held && e instanceof ModelError && e.kind === "BAD_REQUEST") return null;
        throw e;
      });
      const failed = () => attempts.at(-1)?.errorKind ?? "UNKNOWN";
      if (!r && (failed() === "TIMEOUT" || failed() === "TOO_LARGE" || failed() === "SERVER" || failed() === "OVERLOADED" || failed() === "NETWORK")) troubled.add(entry.provider);
      // Asked again below with the full time, unless it had all of its own time and said nothing in it.
      if (!r && failed() === "TIMEOUT" && (quick || (entry.timeoutMs && !forRequest(req).mute.has(key(entry))))) slow.push(entry);
      // A reply cut off before any text goes to the next model, not to the same one again.
      for (let n = 0; !r && n < retry.attempts && RETRYABLE.has(failed()) && (!skipCooldowns || (failed() !== "OVERLOADED" && failed() !== "SERVER")) && !slipped(attempts.at(-1)?.detail) && (!others || !isFree(entry) || failed() === "BAD_OUTPUT" || failed() === "NETWORK") && !providerDown(entry.provider) && !(cool(entry).hard && cool(entry).until > now()); n++) {
        await sleep(retry.delayMs * (n + 1), req.signal);
        r = await attempt(entry, req, attempts, quick);
      }
      if (r) return noteSwitch(r, entry);
    }
    // Every model asked was too slow under the short limit: ask the one that has answered fastest before once more, with the full time.
    if (slow.length && !skipCooldowns && !req.signal?.aborted) {
      const past = (c: CatalogEntry) => speed.get(key(c)) ?? Number.MAX_SAFE_INTEGER;
      const mute = (c: CatalogEntry) => Number(forRequest(req).mute.has(key(c))); // one that was writing goes before one that said nothing
      const r = await attempt([...slow].sort((a, b) => mute(a) - mute(b) || past(a) - past(b))[0]!, req, attempts, "full");
      if (r) return r;
    }

    const tooBig = forRequest(req).tooBig;
    /** 1 for a model that failed in this request: of several free at the same moment, one that did not is asked first. */
    const failedNow = (c: CatalogEntry): number => Number(attempts.some((a) => a.outcome === "failed" && a.provider === c.provider && a.model === c.id));
    const waiting = (hard: boolean, may: (c: CatalogEntry) => boolean = () => true) =>
      usable
        .filter((c) => !offWhy(c) && !broke(c, req) && !tooBig.has(key(c)) && may(c))
        .map((c) => ({ c, cool: coolFor(c) }))
        .filter((x) => x.cool.hard === hard && x.cool.until > now() && Number.isFinite(x.cool.until))
        .sort((a, b) => a.cool.until - b.cool.until || failedNow(a.c) - failedNow(b.c))[0];

    // A model that failed its last tries one after another is no longer one that "might answer" while one that does answer is
    // back within a minute: it keeps its own rest instead of being asked early by every request (E-1545). Seen live: in one hour
    // 73 of a goal's 189 requests went to four models that answered none of them, over a third of what the gateway allows,
    // because the model that answered every time had to pause after each third call.
    const notWorthAsking = (): ((c: CatalogEntry) => boolean) => {
      const failedNow = new Set(attempts.filter((a) => a.outcome === "failed").map((a) => `${a.provider}/${a.model}`));
      const soon = now() + Math.min(60_000, maxWait, req.maxRateLimitWaitMs ?? maxWait);
      const oneAnswers = usable.some((c) => speed.has(key(c)) && !misses.has(key(c)) && !failedNow.has(key(c)) && !offWhy(c) && !broke(c, req) && !tooBig.has(key(c)) && coolFor(c).until <= soon);
      return (c) => oneAnswers && (misses.get(key(c)) ?? 0) >= HOPELESS_AFTER;
    };

    // Everything was skipped for a short, self-imposed cooldown: rather than failing without
    // trying anything, try the model that frees up first. A server-given Retry-After is honored.
    if (!skipCooldowns && attempts.every((a) => a.outcome === "skipped")) {
      const hopeless = notWorthAsking();
      const soonest = waiting(false, (c) => !hopeless(c));
      if (soonest) {
        const r = await attempt(soonest.c, req, attempts);
        if (r) return r;
      }
    }

    // Michael's rule (2026-11-16): never sit waiting while another model might answer. A rest is often an estimate
    // (the ledger's guess, a hung model's pause), and a refusal costs about a second, so before any wait every
    // resting model not yet asked in this request gets one try, the one due back soonest first.
    if (!req.signal?.aborted) {
      const failedHere = attempts.filter((a) => a.outcome === "failed");
      const asked = new Set(failedHere.map((a) => `${a.provider}/${a.model}`));
      // A model refused only for size, that has learned its allowance and can take this request fitted smaller now,
      // gets that smaller request (it has no cooldown that the wait below would turn to): once, or a few times for a
      // private request below.
      const refit = (c: CatalogEntry) =>
        !tooBig.has(key(c)) && failedHere.filter((a) => `${a.provider}/${a.model}` === key(c)).every((a) => a.errorKind === "TOO_LARGE") && coolFor(c).until <= now();
      const hopeless = notWorthAsking();
      const resting = usable
        // A provider's own "come back at" (Retry-After, a used-up allowance) and an empty account are facts, not guesses.
        .filter((c) => !offWhy(c) && !broke(c, req) && !(hold && !isFree(c)) && (!asked.has(key(c)) || refit(c)) && !hopeless(c) && !coolFor(c).hard && state(c.provider).cooldownUntil <= now() && (!skipCooldowns || coolFor(c).until <= now()))
        .sort((a, b) => coolFor(a).until - coolFor(b).until)
        .slice(0, 20);
      for (const c of resting) {
        // A private request (S-02) has only a few models: one that refused it for size is sent it again, smaller each
        // time, while it still shrinks (a small local model, E-109). Any other request has more models to turn to.
        for (let tries = privateOnly ? 4 : 1; tries > 0 && !req.signal?.aborted; tries--) {
          const before = attempts.length;
          const r = await attempt(c, req, attempts, quickFor(c));
          if (r) return noteSwitch(r, c);
          if (attempts[before]?.errorKind !== "TOO_LARGE" || tooBig.has(key(c))) break;
        }
      }
    }

    // Every model is at its limit (e.g. the free tiers' per-minute caps). If one will be free again within the
    // waiting allowance, wait for it rather than failing a task halfway through. A model can be limited again
    // right after its wait, so keep going to whichever frees up next until the allowance is used.
    const waitBudget = Math.min(maxWait, req.maxRateLimitWaitMs ?? maxWait);
    let soonestMs: number | undefined;
    const rested = new Set<string>(); // seen resting while this request waits, and not asked since
    const triedFree = new Set<string>();
    for (let waited = 0; ; ) {
      // A request with private business data (S-02) may go to only a few models, and on a server those are often a
      // keyless endpoint at a few requests a minute and a small local model. When all of them rest, a guessed rest
      // (a 429 without Retry-After, a hung model's pause) is waited out too: no other model can take the request, so
      // failing at once would only fail the task (E-109).
      // Only a rest that waiting can end: not a refused request (a bad or unknown one), whose pause is only a guess too.
      const lastKind = new Map(attempts.filter((a) => a.outcome === "failed").map((a) => [`${a.provider}/${a.model}`, a.errorKind]));
      const waitFixes = (c: CatalogEntry) => { const kind = lastKind.get(key(c)); return kind === undefined || WAIT_FIXES.has(kind); };
      // Nor a model resting because it hung, on this request or an earlier one, its bench kept across a restart too: the
      // rest says when it may be asked again, not that it will answer, and waiting it out asks it to hang once more
      // (OpenCode review of PR #81: a bench is a hard rest, so the server's hung model was still waited for).
      const hung = (c: CatalogEntry) => streaks.get(key(c))?.kind === "TIMEOUT" || ledger.held(benchHoldKey(key(c)))?.why === benchWhy("TIMEOUT");
      // A model whose rest ended while the others were asked or waited for is free now, and is asked before any longer wait. The
      // lists here hold only models that still rest, so it was forgotten and the request failed (E-1431, seen live: the one
      // model that answered was a second from the end of its pace, and a goal then slept 38 minutes for another one).
      const freed = [...order].sort((a, b) => failedNow(a) - failedNow(b)).find((c) => usable.includes(c) && !offWhy(c) && !broke(c, req) && !tooBig.has(key(c)) && !hung(c)
        && coolFor(c).until <= now() && (rested.has(key(c)) || (!lastKind.has(key(c)) && !triedFree.has(key(c)))));
      for (const c of usable) if (coolFor(c).until > now()) rested.add(key(c));
      const hard = waiting(true, (c) => !hung(c));
      // A provider that failed as a whole a moment ago is back in a minute or two, and most of its models were not asked at all: that
      // is waited for too when nothing else is left (E-1709). Not without a connection: then nobody answered, and he is told at once.
      const offline = [...lastKind.values()].every((kind) => kind === "NETWORK");
      const withProvider = (c: CatalogEntry) => !offline && providerDown(c.provider) && coolFor(c).until <= state(c.provider).cooldownUntil;
      const soft = waiting(false, (c) => (privateOnly || withProvider(c)) && waitFixes(c) && !hung(c));
      const next = freed ? { c: freed, cool: coolFor(freed) } : hard && soft ? (soft.cool.until < hard.cool.until ? soft : hard) : hard ?? soft;
      const waitMs = next ? Math.max(0, next.cool.until - now()) : Infinity;
      const named = privateOnly ? next : hard; // the time an error gives: one a provider named. "Back in a minute" is only our guess.
      if (named && !freed) soonestMs = Math.max(0, named.cool.until - now());
      if (!next || waited + waitMs > waitBudget) break;
      const nextFree = next.c;
      rested.delete(key(nextFree));
      if (freed) triedFree.add(key(freed));
      else {
        safely("log", () => logger.warn("rate_limit_wait", { provider: nextFree.provider, model: nextFree.id, ms: waitMs }));
        req.onWait?.(nextFree.provider, waitMs);
        await sleep(waitMs, req.signal);
        waited += Math.max(waitMs, 1); // always advances, so the loop ends (a freed model is asked once for each rest it was seen in)
      }
      const before = attempts.length;
      const r = await attempt(nextFree, req, attempts, req.fast ? quickFor(nextFree) : undefined);
      if (r) return r;
      const kind = attempts[before]?.errorKind;
      if (kind === "BAD_OUTPUT" && !slipped(attempts[before]?.detail)) {
        const again = await attempt(nextFree, req, attempts); // the model slipped: one more go while it is free
        if (again) return again;
      } else if (!freed && kind !== "RATE_LIMIT" && kind !== "TOO_LARGE" && kind !== "TIMEOUT" && kind !== "SERVER" && kind !== "OVERLOADED" && kind !== "NETWORK" && kind !== "BAD_REQUEST") break; // a failure waiting will not fix
    }
    // Nobody did better than a reply cut off before its text: that is still an answer the caller can act on.
    const cutOff = forRequest(req).cutOff;
    if (cutOff) return { ...cutOff, attempts: [...attempts] };
    // The few models a private request may use can be small local ones: say plainly when length was the reason (E-109),
    // first, and then that another model rests (a bench after failures is not a limit; seen live: "1334 minutes").
    const lastFailure = new Map(attempts.filter((a) => a.outcome === "failed").map((a) => [`${a.provider}/${a.model}`, a.errorKind]));
    const lastTry = new Map(attempts.map((a) => [`${a.provider}/${a.model}`, a]));
    const tooLong = candidates.filter((c) => lastFailure.get(key(c)) === "TOO_LARGE");
    // Skipped without a call: the request is more than the model's whole minute (seen live: Groq's free 8,000 tokens a
    // minute against a 13,500-token mail step). Silent until now, so the failure only said "try again".
    // Said for every request (E-255): which limit was hit, in numbers, is the only thing that tells Michael what to change.
    const overAllowance = candidates.filter((c) => lastTry.get(key(c))?.detail === OVER_ALLOWANCE);
    const overCeiling = candidates.filter((c) => lastTry.get(key(c))?.detail?.startsWith(OVER_CEILING));
    /** " (it needs about 9,800 tokens; the limit is 8,000 a minute)": the smallest need against the largest minute among them. */
    const allowanceNumbers = (list: CatalogEntry[]): string => {
      const need = Math.min(...list.map((c) => weight(c, req).tokens));
      const limit = Math.max(...list.map((c) => ledger.limitsOf(key(c)).tpm ?? 0));
      return limit > 0 && Number.isFinite(need) ? ` (it needs about ${need.toLocaleString("en-US")} tokens; the limit is ${limit.toLocaleString("en-US")} a minute)` : "";
    };
    const byProvider = (list: CatalogEntry[]) =>
      listed([...new Set(list.map((c) => c.provider))].map((p) => `${providerName(p)} (${listed(list.filter((c) => c.provider === p).map((c) => c.id))})`));
    // Said as what happened: a model still shrinking when the tries ran out was not shown unable to take it.
    const sizeNote = `${tooLong.length ? ` ${byProvider(tooLong)} refused this request as too long${allowanceNumbers(tooLong)}.` : ""}${overAllowance.length ? ` ${byProvider(overAllowance)} cannot take a request this long within ${overAllowance.length === 1 ? "its" : "their"} free allowance per minute${allowanceNumbers(overAllowance)}.` : ""}${[...new Set(overCeiling.map((c) => weight(c, req).over).filter((o): o is string => o !== undefined))].map((over) => {
      const list = overCeiling.filter((c) => weight(c, req).over === over);
      return ` ${byProvider(list)} take${list.length === 1 ? "s" : ""} ${over} in one request, and this one is larger.`;
    }).join("")}`;
    const span = (ms: number) => (ms < 90_000 ? `${Math.ceil(ms / 1000)} seconds` : ms <= 180 * 60_000 ? `${Math.ceil(ms / 60_000)} minutes` : `${Math.round(ms / 3_600_000)} hours`);
    const back = soonestMs !== undefined && Number.isFinite(soonestMs) && soonestMs > 0
      ? sizeNote ? ` Another model is free again in about ${span(soonestMs)}.` : ` Every model is at its limit; the first is free again in about ${span(soonestMs)}.`
      : "";
    const keptNote = kept.size ? " What is left of today's free allowance is kept for your own messages." : "";
    const overTask = attempts.filter((a) => a.outcome === "skipped" && a.detail?.endsWith(TASK_CAP));
    const taskNote = overTask.length ? ` ${overTask.length === 1 ? "A paid model was" : `${overTask.length} paid models were`} not used: it could have cost more than the budget ${TASK_CAP}.` : "";
    const budgetNote = paidHeld
      ? ` ${paidHeld === 1 ? "A paid model was" : `${paidHeld} paid models were`} not used: ${opts.dailyBudgetUsd === 0 ? "the budget is $0" : "this request is limited to free models"}, and IMPEX never falls back to a paid model without your permission.`
      : "";
    throw new ModelError("ALL_PROVIDERS_FAILED", `All model providers failed.${sizeNote}${back}${keptNote}${budgetNote}${taskNote}${privateNote}`, { attempts, ...(soonestMs !== undefined && Number.isFinite(soonestMs) ? { retryAfterMs: soonestMs } : {}) });
  }

  function providerStatus() {
    const seen: Partial<Record<ProviderId, ProviderHealth[]>> = {};
    for (const c of listCandidates()) {
      if (!opts.registry.has(c.provider)) continue;
      (seen[c.provider] ??= []).push(offWhy(c) ? "disabled" : broke(c) ? "no_credit" : cool(c).until > now() ? "cooling" : "ok");
    }
    // A provider is cooling only while every one of its models is, and off only when all of them are.
    const out: Partial<Record<ProviderId, ProviderHealth>> = {};
    for (const [id, list] of Object.entries(seen) as Array<[ProviderId, ProviderHealth[]]>) {
      out[id] = list.includes("ok") ? "ok" : list.includes("no_credit") ? "no_credit" : list.includes("cooling") ? "cooling" : "disabled";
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
      const credit = broke(c);
      const until = Math.max(cool(c).until, credit?.untilMs ?? 0);
      out.push({
        provider: c.provider, model: c.id, free: isFree(c), vision: Boolean(c.vision),
        state: off ? "off" : until > now() ? "resting" : "ready",
        readyInMs: off || until <= now() ? 0 : until - now(),
        ...(off ? { reason: off === "AUTH" ? "its key was refused" : off === "CONFIG" ? "the provider does not serve it" : off } : credit ? { reason: credit.why } : {}),
        usage: ledger.usage(key(c)),
        ...(unreliable(c) ? { health: "unreliable" as const } : {}),
        saving: switchAt < 1 && peak(ledger.usage(key(c))).at >= switchAt,
        next: false,
        keepsPrivate: privateSafe(c),
      });
    }
    return finish(out);
  }

  return { complete, providerStatus, canSee, models };
}
