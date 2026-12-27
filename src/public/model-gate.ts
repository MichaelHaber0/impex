// The $0 gate for public inference (ADR-0096). Every model call for a public user passes through choose(): it picks
// the best model that is (1) priced at exactly zero, (2) from a provider whose terms the owner has reviewed and found
// to allow end users of a multi-user app, (3) not switched off, not failing, and (4) has room in the provider
// ACCOUNT's daily pool and in the user's own allowance, reserved atomically before the call. Anything unknown is
// refused: an unknown price, unreviewed terms, an unknown training policy for a private request. There is no owner
// override; the platform budget is $0 and nothing here can spend.
import { z } from "zod";
import { CATALOG, isFree } from "../models/catalog.ts";
import type { Accounts } from "./accounts.ts";
import { DAY } from "./accounts.ts";
import { limitText } from "./limits.ts";
import { isBanter } from "../shared/small-talk.ts";

export interface ProviderPolicy {
  provider: string;
  /** Do the provider's terms allow serving end users of a multi-user app on the free tier? Only "allowed" is used. */
  endUsers: "allowed" | "unreviewed" | "forbidden";
  reviewedOn?: string;
  source?: string;
  /** May the provider use prompts to train or keep them? "unknown" counts as yes. */
  trainsOnPrompts: boolean | "unknown";
  /** The provider account's own daily allowance, shared by all its models (a safety margin is kept below it). */
  pool: { requestsPerDay: number; tokensPerDay: number };
  /**
   * Used only when no other provider can answer (open endpoints without an account: Kilo, OpenCode Zen, AI Horde). Such a
   * provider must also say `trainsOnPrompts` other than false, so a private request never reaches it, and a turn sends it
   * nothing from the user's saved memory, mail or tool results, and no tools (ADR-0175, owner's choice 2026-12-09).
   */
  lastResort?: boolean;
}

export interface Candidate {
  provider: string;
  model: string;
  /** USD per million tokens; undefined = unknown, which is refused. */
  price?: { input: number; output: number };
  tier: "strong" | "efficient";
  context: number;
  tools: boolean;
  /** The model can look at pictures (ADR-0170). Default false. */
  vision?: boolean;
  /**
   * This model's own daily allowance, when the provider gives each model one (Gemini, Groq, MegaNova...). It is taken
   * from in addition to the provider's pool, so one busy model rests while its siblings keep serving (ADR-0175).
   */
  pool?: { requestsPerDay: number; tokensPerDay: number };
}

/**
 * "ok" and "provider" feed the circuit breaker; "caller" (an abort, a request the provider refused as invalid) does not.
 * "rested" is one model's own rate limit (a 429 that is not the provider's pool): the provider counted a request but made no
 * token, so a request is all it costs the pool (E-1503). The model rests on its own (coolDown) and its siblings stay in play, so
 * it never opens the provider's breaker (E-214).
 * "unsent": the broker turned the call away before it asked the provider (all its places were taken, the model is resting), or
 * the call was never made ("caller" with 0 tokens): nothing was used, so the user's allowance and the pool come back whole (E-1160).
 */
export type Outcome = "ok" | "provider" | "caller" | "rested" | "unsent";

export interface UserAllowance { requestsPerDay: number; tokensPerDay: number }
export interface GateSettings {
  inferenceOff: boolean;
  disabledProviders: ReadonlySet<string>;
  /** Accounts the operator exempted from the per-user daily allowance (the provider pools still apply). */
  unlimitedAccounts?: ReadonlySet<string>;
}

/** A day's allowance and what is used of it. */
export interface DayUse { requestsPerDay: number; tokensPerDay: number; requests: number; tokens: number }
/** One model as the stress test sees it (ADR-0398). */
export interface Standing { candidate: Candidate; off: boolean; restUntil: number; provider: DayUse; own?: DayUse }

export type Choice =
  | { ok: true; candidate: Candidate; settle(used: { tokens: number; outcome: Outcome }): void }
  /** `part`: the day's pool is not empty, but the rest is for people who have had less of it (E-1504). */
  | { ok: false; reason: "off" | "no-free-model" | "user-limit" | "pool-limit"; message: string; retryAt?: number; part?: true };

const policyFile = z.object({
  providers: z.array(z.object({
    provider: z.string().min(1).max(40), endUsers: z.enum(["allowed", "unreviewed", "forbidden"]), reviewedOn: z.string().optional(), source: z.string().url().optional(),
    trainsOnPrompts: z.union([z.boolean(), z.literal("unknown")]), pool: z.object({ requestsPerDay: z.number().int().positive(), tokensPerDay: z.number().int().positive() }),
    lastResort: z.boolean().optional(),
  }).strict().refine((p) => !p.lastResort || p.trainsOnPrompts !== false, { message: "a lastResort provider is treated as one that may train: set trainsOnPrompts to true or \"unknown\"" })),
  models: z.array(z.object({
    provider: z.string(), model: z.string(), price: z.object({ input: z.number(), output: z.number() }).optional(),
    tier: z.enum(["strong", "efficient"]), context: z.number().int().positive(), tools: z.boolean(), vision: z.boolean().optional(),
    pool: z.object({ requestsPerDay: z.number().int().positive(), tokensPerDay: z.number().int().positive() }).strict().optional(),
  }).strict()).default([]),
}).strict();

/**
 * The owner's reviewed provider file, parsed (the same format for the public service and the model broker). Without a
 * file every provider is "unreviewed" and nothing is eligible. Candidates are the catalog's free models plus any the
 * file lists; a model the file lists replaces the catalog's entry, and one without a price is refused by the gate.
 */
export function providerPolicies(raw?: unknown): { policies: ProviderPolicy[]; candidates: Candidate[] } {
  const builtIn: Candidate[] = CATALOG.filter(isFree).map((m) => ({
    provider: m.provider, model: m.id, price: { input: 0, output: 0 }, tier: /120b|70b|large|pro/i.test(m.id) ? "strong" : "efficient", context: 128_000, tools: true, ...(m.vision ? { vision: true } : {}),
  }));
  if (raw === undefined) return { policies: [], candidates: builtIn };
  const parsed = policyFile.parse(raw);
  // The owner's file wins over the catalog: a model it lists with a price (or none) is never also offered as the
  // catalog's free entry, which callers would otherwise find first.
  const listed = new Set(parsed.models.map((m) => `${m.provider}\u0000${m.model}`));
  return { policies: parsed.providers as ProviderPolicy[], candidates: [...builtIn.filter((c) => !listed.has(`${c.provider}\u0000${c.model}`)), ...parsed.models as Candidate[]] };
}

/**
 * How hard a request looks, from the text alone (no model call). Short is not simple: "no", "finish the lyrics" and "who wrote
 * sapiens" need the whole conversation or real knowledge, and the smallest models misread them (E-1521). Only small talk is simple.
 */
export function complexity(text: string): "simple" | "normal" | "complex" {
  if (text.length > 600) return "complex";
  if (/\b(plan|analy[sz]e|compare|strategy|write (?:a|an) (?:report|essay|plan)|debug|code|step[- ]by[- ]step|research|explain why)\b/i.test(text)) return "complex";
  return isBanter(text) ? "simple" : "normal";
}

/** An ordinary message goes to a strong model until that much of its allowance is used; the rest is kept for the hard ones. */
const STRONG_FOR_ALL = 0.7;

const SAFETY = 0.9;
/** A day's pool is first come, first served up to OPEN_PART of it. The rest is for people who have had less than SHARE of it: one busy person must not leave the others without an answer (E-1504). */
const OPEN_PART = 0.75, SHARE = 0.1;
/** What Groq writes down a day for a free account with each Whisper model: 100 recordings, together two hours (console.groq.com/docs/rate-limits, read 2026-12-22). */
export const HEARS_A_DAY = 100;
/** So every 72 seconds weigh as much as one recording. */
const HEAR_SECONDS = 72;

export class ModelGate {
  private readonly accounts: Pick<Accounts, "take" | "refund" | "used" | "charge">;
  private readonly policies: Map<string, ProviderPolicy>;
  private readonly candidates: Candidate[];
  private readonly user: UserAllowance;
  private readonly settings: () => GateSettings;
  private readonly now: () => number;
  private readonly hears: number;
  private readonly breaker = new Map<string, { fails: number; openUntil: number }>();
  private readonly cool = new Map<string, number>();
  /** Models that hung or failed, how often in a row, and until when the others go first (E-1451). */
  private readonly ill = new Map<string, { fails: number; until: number }>();
  /** Requests handed to each model today (this process), the tie-break that makes equal models take turns. */
  private readonly served = new Map<string, { day: number; count: number }>();

  constructor(o: { accounts: Pick<Accounts, "take" | "refund" | "used" | "charge">; policies: ProviderPolicy[]; candidates: Candidate[]; user: UserAllowance; settings: () => GateSettings; now?: () => number; /** Recordings written down a day for everybody together. */ hearsADay?: number }) {
    this.accounts = o.accounts;
    this.policies = new Map(o.policies.map((p) => [p.provider, p]));
    this.candidates = o.candidates;
    this.user = o.user;
    this.settings = o.settings;
    this.now = o.now ?? Date.now;
    this.hears = Math.floor((o.hearsADay ?? HEARS_A_DAY) * SAFETY);
  }

  /** Why a candidate may never be used for public users, or undefined when it may. */
  static refusal(c: Candidate, p: ProviderPolicy | undefined, privateRequest: boolean): string | undefined {
    if (!c.price) return "price unknown";
    if (c.price.input !== 0 || c.price.output !== 0) return "not free";
    if (!p || p.endUsers !== "allowed") return "terms not reviewed for end users";
    if (privateRequest && p.trainsOnPrompts !== false) return "provider may keep or train on prompts";
    return undefined;
  }

  /** Candidates that pass the fixed rules, for the operator's view. */
  eligible(privateRequest = false): Candidate[] {
    return this.candidates.filter((c) => !ModelGate.refusal(c, this.policies.get(c.provider), privateRequest));
  }

  /** May data go to this provider for a public user at all (terms reviewed for end users; for a private request, it
   *  does not train on or keep it)? For services other than chat, such as speech-to-text (ADR-0170). */
  providerAllowed(provider: string, privateRequest: boolean): boolean {
    const p = this.policies.get(provider);
    return Boolean(p && p.endUsers === "allowed" && (!privateRequest || p.trainsOnPrompts === false) && !this.settings().disabledProviders.has(provider) && !this.settings().inferenceOff);
  }

  /** All this account may have of each pool: what its calls cost it, also those that failed and that its own allowance got back (E-1504). */
  private part<K extends { key: string; max: number; units: number }>(pool: readonly K[], account: string, now: number): K[] {
    return pool.map((k) => ({ ...k, key: `${k.key}:${account}`, max: this.accounts.used(k.key, DAY, now) + k.units > k.max * OPEN_PART ? Math.max(k.units, Math.floor(k.max * SHARE)) : k.max }));
  }

  private hearing(account: string, provider: string, seconds: number, now: number) {
    const day = { key: `pool:${provider}/hearing`, max: this.hears, window: DAY, units: Math.max(1, Math.ceil(seconds / HEAR_SECONDS)) };
    return [day, ...(this.settings().unlimitedAccounts?.has(account) ? [] : this.part([day], account, now))];
  }

  /**
   * Takes `seconds` of speech to write down from the day everybody shares, and from this account's part of it, by the same rule as
   * the chat's: a person who talks all day must not leave the others unheard (E-1512). Returns how to give it back, or why not.
   */
  hear(account: string, provider: string, seconds: number): (() => void) | string {
    if (provider === "local") return () => {}; // a server on this machine
    const now = this.now(), keys = this.hearing(account, provider, seconds, now);
    if (!this.accounts.take(keys, now)) return this.mayHear(account, provider, seconds) ?? "Please type for now.";
    return () => this.accounts.refund(keys.map(({ key, window, units }) => ({ key, window, units })), now);
  }

  /** Why nothing this account says can be written down any more today, in words for them; undefined when it can. */
  mayHear(account: string, provider: string, seconds = 1): string | undefined {
    if (provider === "local") return undefined;
    const now = this.now(), full = this.hearing(account, provider, seconds, now).findIndex((k) => this.accounts.used(k.key, DAY, now) + k.units > k.max);
    return full < 0 ? undefined : `${full ? "You have had your part of today's free listening; what is left is kept for the others." : "Today's free listening is used up."} Please type for now; tomorrow I can listen again.`;
  }

  /** Is this provider only a last resort (no saved memory, mail, tool results or tools are sent to it)? */
  lastResort(provider: string): boolean {
    return this.policies.get(provider)?.lastResort === true;
  }

  /**
   * `exclude` holds providers and `provider/model` pairs not to try again in this turn. Candidates of the same tier are
   * tried least-used first (rotation, ADR-0175), so no single model or provider pool is emptied while others sit idle.
   * `hard`: the strong tier goes first however short the text is (a shortcut is planned in one call, ADR-0384).
   * `quick`: the person is waiting on a live call, so an ordinary message goes to the fast models first.
   */
  choose(req: { account: string; text: string; estTokens: number; needsTools: boolean; private: boolean; needsVision?: boolean; exclude?: ReadonlySet<string>; countsRequest?: boolean; quick?: boolean; hard?: boolean }): Choice {
    const s = this.settings();
    if (s.inferenceOff) return { ok: false, reason: "off", message: limitText("off", { now: this.now() }) };
    const now = this.now();
    const hard = req.hard ? "complex" : complexity(req.text);
    const want = req.quick && hard === "normal" ? "simple" : hard;
    const usable = this.eligible(req.private).filter((c) => !s.disabledProviders.has(c.provider) && (!req.needsTools || c.tools) && (!req.needsVision || c.vision === true) && c.context >= req.estTokens * 1.2
      && (this.breaker.get(c.provider)?.openUntil ?? 0) <= now && !req.exclude?.has(c.provider) && !req.exclude?.has(`${c.provider}/${c.model}`)
      && (this.cool.get(`${c.provider}/${c.model}`) ?? 0) <= now);
    if (!usable.length) {
      // Only resting (a rate limit, a full provider, an open breaker)? Then say when the first one is back, for a caller that can wait.
      const back = this.eligible(req.private).filter((c) => !s.disabledProviders.has(c.provider) && (!req.needsTools || c.tools) && (!req.needsVision || c.vision === true) && c.context >= req.estTokens * 1.2)
        .map((c) => Math.max(this.breaker.get(c.provider)?.openUntil ?? 0, this.cool.get(`${c.provider}/${c.model}`) ?? 0)).filter((t) => t > now);
      return { ok: false, reason: "no-free-model", message: limitText("no-free-model", { now }), ...(back.length ? { retryAt: Math.min(...back) } : {}) };
    }
    // Same tier: the candidate with the most of its own allowance left goes first (the model's pool when it has one, else the provider's).
    const load = new Map(usable.map((c) => [c, this.load(c, now)]));
    const turns = (c: Candidate) => { const e = this.served.get(`${c.provider}/${c.model}`); return e && e.day === Math.floor(now / DAY) ? e.count : 0; };
    // Equal load (nothing has a pool of its own yet): the one asked least today goes first, so the models take turns.
    // A last-resort provider comes after every other one, whatever its tier or load.
    const last = (c: Candidate) => Number(this.lastResort(c.provider));
    // A model that hung a moment ago is asked when the others have no answer: each try is most of a minute for whoever is waiting.
    const ill = (c: Candidate) => Number((this.ill.get(`${c.provider}/${c.model}`)?.until ?? 0) > now);
    const place = (c: Candidate) => want === "simple" ? Number(c.tier === "strong") : want === "complex" ? Number(c.tier !== "strong")
      : c.tier !== "strong" ? 1 : load.get(c)! < STRONG_FOR_ALL ? 0 : 2;
    usable.sort((a, b) => last(a) - last(b) || ill(a) - ill(b) || place(a) - place(b) || load.get(a)! - load.get(b)! || turns(a) - turns(b));
    const tokens = Math.max(1, Math.ceil(req.estTokens));
    // The user's allowance counts messages, not model calls: a turn's tool rounds, retries and planning call pass
    // countsRequest: false, so one message with two tool steps costs one request, not three. Tokens always count.
    const unlimited = s.unlimitedAccounts?.has(req.account) === true;
    const requestKey: { key: string; max: number; window: number; units?: number } = { key: `user:${req.account}:requests`, max: this.user.requestsPerDay, window: DAY };
    const tokenKey = { key: `user:${req.account}:tokens`, max: this.user.tokensPerDay, window: DAY, units: tokens };
    const userLimits = unlimited ? [] : [...(req.countsRequest === false ? [] : [requestKey]), tokenKey];
    const tomorrow = (Math.floor(now / DAY) + 1) * DAY;
    if (!unlimited && ((req.countsRequest !== false && this.accounts.used(requestKey.key, DAY, now) >= this.user.requestsPerDay) || this.accounts.used(tokenKey.key, DAY, now) + tokens > this.user.tokensPerDay)) {
      return { ok: false, reason: "user-limit", message: limitText("user-limit", { now, retryAt: tomorrow }), retryAt: tomorrow };
    }
    let shared = false;
    for (const c of usable) {
      const { pool, own } = this.pools(c, tokens);
      const part = unlimited ? [] : this.part(pool, req.account, now);
      if (!this.accounts.take([...userLimits, ...pool, ...own, ...part], now)) { // all or nothing: two requests cannot both take the last unit
        shared ||= part.some((k) => this.accounts.used(k.key, DAY, now) + k.units > k.max);
        continue;
      }
      let settled = false;
      const day = Math.floor(now / DAY);
      const served = this.served.get(`${c.provider}/${c.model}`);
      this.served.set(`${c.provider}/${c.model}`, { day, count: (served?.day === day ? served.count : 0) + 1 });
      return {
        ok: true, candidate: c,
        settle: ({ tokens: used, outcome }) => {
          if (settled) return;
          settled = true;
          if (outcome === "ok" || outcome === "provider") {
            this.record(c.provider, outcome === "ok");
            const id = `${c.provider}/${c.model}`, fails = (this.ill.get(id)?.fails ?? 0) + 1;
            if (outcome === "ok") this.ill.delete(id); else this.ill.set(id, { fails, until: this.now() + Math.min(60, 10 * fails) * 60_000 });
          }
          const taken = [...pool, ...own, ...part], tokenKeys = [pool[1]!, ...own.slice(1), ...part.slice(1)];
          const giveBack = (keys: readonly { key: string; units?: number }[]) => this.accounts.refund(keys.map((k) => ({ key: k.key, window: DAY, units: k.units ?? 1 })), now);
          if (outcome === "unsent" || (outcome === "caller" && used <= 0)) { giveBack([...userLimits, ...taken]); return; }
          if (outcome === "rested") { giveBack([...userLimits, ...tokenKeys]); return; }
          // A turn that failed on the provider's side gives the user's own allowance back (a fresh account ran out after
          // three failed turns); the provider pool stays charged, because the call may still have used it.
          if (outcome === "provider") giveBack(userLimits);
          const diff = Math.ceil(Math.max(0, used)) - tokens;
          const keys = [...(outcome === "provider" ? [] : userLimits.filter((k) => k === tokenKey)), ...tokenKeys].map((k) => ({ key: k.key, window: DAY, units: Math.abs(diff) }));
          if (diff < 0 && outcome !== "provider") this.accounts.refund(keys, now);
          else if (diff > 0) this.accounts.charge(keys, now); // what was used beyond the reservation still counts
        },
      };
    }
    return { ok: false, reason: "pool-limit", message: limitText("pool-limit", { now, retryAt: tomorrow, part: shared }), retryAt: tomorrow, ...(shared ? { part: true as const } : {}) };
  }

  /** The day's counters one call takes from in one all-or-nothing step: its provider's, and the model's own when the file gives it one. */
  private pools(c: Candidate, tokens: number, share = SAFETY) {
    const day = (key: string, p: ProviderPolicy["pool"]) => [
      { key: `pool:${key}:requests`, max: Math.floor(p.requestsPerDay * share), window: DAY, units: 1 },
      { key: `pool:${key}:tokens`, max: Math.floor(p.tokensPerDay * share), window: DAY, units: tokens },
    ];
    return { pool: day(c.provider, this.policies.get(c.provider)!.pool), own: c.pool ? day(`${c.provider}/${c.model}`, c.pool) : [] };
  }

  /** For the stress test (ADR-0398): every model that may serve public users, what is used of its day and until when it rests. */
  standing(): Standing[] {
    const now = this.now(), s = this.settings();
    const day = (key: string, p: ProviderPolicy["pool"]): DayUse => ({ ...p, requests: this.accounts.used(`pool:${key}:requests`, DAY, now), tokens: this.accounts.used(`pool:${key}:tokens`, DAY, now) });
    return this.eligible().map((c) => ({
      candidate: c, off: s.inferenceOff || s.disabledProviders.has(c.provider),
      restUntil: Math.max(this.breaker.get(c.provider)?.openUntil ?? 0, this.cool.get(`${c.provider}/${c.model}`) ?? 0),
      provider: day(c.provider, this.policies.get(c.provider)!.pool), ...(c.pool ? { own: day(`${c.provider}/${c.model}`, c.pool) } : {}),
    }));
  }

  /**
   * One call of the stress test to exactly this model: counted in the day's pools like any other call, in nobody's own
   * allowance, and never past `share` of a pool, because the rest is for chats. Undefined: no room. What comes back is told
   * the tokens really used, or nothing when the call was never sent; a failed call stays charged in full.
   */
  reserve(c: Candidate, estTokens: number, share: number): ((used?: number) => void) | undefined {
    const now = this.now(), tokens = Math.max(1, Math.ceil(estTokens));
    const { pool, own } = this.pools(c, tokens, share), keys = [...pool, ...own];
    if (ModelGate.refusal(c, this.policies.get(c.provider), false) || !this.accounts.take(keys, now)) return undefined;
    return (used) => {
      if (used === undefined) return this.accounts.refund(keys.map((k) => ({ key: k.key, window: DAY, units: "units" in k ? k.units! : 1 })), now);
      const diff = Math.ceil(Math.max(0, used)) - tokens;
      const units = [pool[1]!, ...own.slice(1)].map((k) => ({ key: k.key, window: DAY, units: Math.abs(diff) }));
      if (diff < 0) this.accounts.refund(units, now);
      else if (diff > 0) this.accounts.charge(units, now);
    };
  }

  /** The fraction of its allowance a candidate has used today (0 to 1; no known allowance counts as untouched, so unknowns are tried too). */
  private load(c: Candidate, now: number): number {
    const p = this.policies.get(c.provider);
    const frac = (key: string, max: number) => (max > 0 ? this.accounts.used(key, DAY, now) / max : 1);
    const own = c.pool ? Math.max(frac(`pool:${c.provider}/${c.model}:requests`, c.pool.requestsPerDay), frac(`pool:${c.provider}/${c.model}:tokens`, c.pool.tokensPerDay)) : 0;
    const shared = p ? Math.max(frac(`pool:${c.provider}:requests`, p.pool.requestsPerDay), frac(`pool:${c.provider}:tokens`, p.pool.tokensPerDay)) : 1;
    return Math.max(own, shared);
  }

  /** One model answered 429 (or its own limit): leave it alone until `until`, while its siblings keep serving. */
  coolDown(provider: string, model: string, until: number) {
    this.cool.set(`${provider}/${model}`, Math.min(until, this.now() + DAY));
  }

  /** Every place at a provider was taken (the broker's in-flight limit): all its models rest for that moment only (E-1160). */
  crowded(provider: string, until: number) {
    for (const c of this.candidates) if (c.provider === provider) this.cool.set(`${provider}/${c.model}`, Math.max(this.cool.get(`${provider}/${c.model}`) ?? 0, until));
  }

  /** Models resting now (for the operator's view). */
  resting(): { model: string; until: number }[] {
    const now = this.now();
    return [...this.cool].filter(([, until]) => until > now).map(([model, until]) => ({ model, until }));
  }

  /** A provider said its own daily pool is used up (the broker's pool-limit): leave it alone until the pool resets. */
  exhausted(provider: string, until: number) {
    this.breaker.set(provider, { fails: 3, openUntil: Math.max(until, this.now() + 60_000) });
  }

  /** Circuit breaker per provider: three failures in a row stop it for a minute, then one try decides. */
  record(provider: string, ok: boolean) {
    if (ok) { this.breaker.delete(provider); return; }
    const b = this.breaker.get(provider) ?? { fails: 0, openUntil: 0 };
    b.fails++;
    if (b.fails >= 3) b.openUntil = this.now() + 60_000;
    this.breaker.set(provider, b);
  }

  health(): { provider: string; open: boolean; fails: number }[] {
    const now = this.now();
    return [...this.policies.keys()].map((provider) => { const b = this.breaker.get(provider); return { provider, open: (b?.openUntil ?? 0) > now, fails: b?.fails ?? 0 }; });
  }
}
