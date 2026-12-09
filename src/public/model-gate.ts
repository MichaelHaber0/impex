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
}

/** "ok" and "provider" feed the circuit breaker; "caller" (an abort, a request the provider refused as invalid) does not. */
export type Outcome = "ok" | "provider" | "caller";

export interface UserAllowance { requestsPerDay: number; tokensPerDay: number }
export interface GateSettings { inferenceOff: boolean; disabledProviders: ReadonlySet<string> }

export type Choice =
  | { ok: true; candidate: Candidate; settle(used: { tokens: number; outcome: Outcome }): void }
  | { ok: false; reason: "off" | "no-free-model" | "user-limit" | "pool-limit"; message: string; retryAt?: number };

const policyFile = z.object({
  providers: z.array(z.object({
    provider: z.string().min(1).max(40), endUsers: z.enum(["allowed", "unreviewed", "forbidden"]), reviewedOn: z.string().optional(), source: z.string().url().optional(),
    trainsOnPrompts: z.union([z.boolean(), z.literal("unknown")]), pool: z.object({ requestsPerDay: z.number().int().positive(), tokensPerDay: z.number().int().positive() }),
  }).strict()),
  models: z.array(z.object({
    provider: z.string(), model: z.string(), price: z.object({ input: z.number(), output: z.number() }).optional(),
    tier: z.enum(["strong", "efficient"]), context: z.number().int().positive(), tools: z.boolean(), vision: z.boolean().optional(),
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

/** How hard a request looks, from the text alone (no model call). */
export function complexity(text: string): "simple" | "complex" {
  if (text.length > 600) return "complex";
  return /\b(plan|analy[sz]e|compare|strategy|write (?:a|an) (?:report|essay|plan)|debug|code|step[- ]by[- ]step|research|explain why)\b/i.test(text) ? "complex" : "simple";
}

const SAFETY = 0.9;

export class ModelGate {
  private readonly accounts: Pick<Accounts, "take" | "refund" | "used" | "charge">;
  private readonly policies: Map<string, ProviderPolicy>;
  private readonly candidates: Candidate[];
  private readonly user: UserAllowance;
  private readonly settings: () => GateSettings;
  private readonly now: () => number;
  private readonly breaker = new Map<string, { fails: number; openUntil: number }>();

  constructor(o: { accounts: Pick<Accounts, "take" | "refund" | "used" | "charge">; policies: ProviderPolicy[]; candidates: Candidate[]; user: UserAllowance; settings: () => GateSettings; now?: () => number }) {
    this.accounts = o.accounts;
    this.policies = new Map(o.policies.map((p) => [p.provider, p]));
    this.candidates = o.candidates;
    this.user = o.user;
    this.settings = o.settings;
    this.now = o.now ?? Date.now;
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

  choose(req: { account: string; text: string; estTokens: number; needsTools: boolean; private: boolean; needsVision?: boolean; exclude?: ReadonlySet<string> }): Choice {
    const s = this.settings();
    if (s.inferenceOff) return { ok: false, reason: "off", message: "IMPEX's AI is paused by the operator. Your messages are saved; try again later." };
    const now = this.now();
    const want = complexity(req.text);
    const usable = this.eligible(req.private).filter((c) => !s.disabledProviders.has(c.provider) && (!req.needsTools || c.tools) && (!req.needsVision || c.vision === true) && c.context >= req.estTokens * 1.2
      && (this.breaker.get(c.provider)?.openUntil ?? 0) <= now && !req.exclude?.has(c.provider));
    if (!usable.length) return { ok: false, reason: "no-free-model", message: "No verified free AI model is available right now. Your message is saved; try again later." };
    usable.sort((a, b) => Number(b.tier === (want === "complex" ? "strong" : "efficient")) - Number(a.tier === (want === "complex" ? "strong" : "efficient")));
    const tokens = Math.max(1, Math.ceil(req.estTokens));
    const userLimits = [
      { key: `user:${req.account}:requests`, max: this.user.requestsPerDay, window: DAY },
      { key: `user:${req.account}:tokens`, max: this.user.tokensPerDay, window: DAY, units: tokens },
    ];
    const tomorrow = (Math.floor(now / DAY) + 1) * DAY;
    if (this.accounts.used(userLimits[0]!.key, DAY, now) >= this.user.requestsPerDay || this.accounts.used(userLimits[1]!.key, DAY, now) + tokens > this.user.tokensPerDay) {
      return { ok: false, reason: "user-limit", message: "You have used today's free AI allowance. It resets at 00:00 UTC.", retryAt: tomorrow };
    }
    for (const c of usable) {
      const p = this.policies.get(c.provider)!;
      const pool = [
        { key: `pool:${c.provider}:requests`, max: Math.floor(p.pool.requestsPerDay * SAFETY), window: DAY },
        { key: `pool:${c.provider}:tokens`, max: Math.floor(p.pool.tokensPerDay * SAFETY), window: DAY, units: tokens },
      ];
      if (!this.accounts.take([...userLimits, ...pool], now)) continue; // all or nothing: two requests cannot both take the last unit
      let settled = false;
      return {
        ok: true, candidate: c,
        settle: ({ tokens: used, outcome }) => {
          if (settled) return;
          settled = true;
          if (outcome !== "caller") this.record(c.provider, outcome === "ok");
          // A turn that failed on the provider's side gives the user's own allowance back (a fresh account ran out after
          // three failed turns); the provider pool stays charged, because the call may still have used it.
          if (outcome === "provider") {
            this.accounts.refund([{ key: userLimits[0]!.key, window: DAY, units: 1 }, { key: userLimits[1]!.key, window: DAY, units: tokens }], now);
            const poolDiff = Math.ceil(Math.max(0, used)) - tokens;
            if (poolDiff > 0) this.accounts.charge([{ key: pool[1]!.key, window: DAY, units: poolDiff }], now);
            return;
          }
          const diff = Math.ceil(Math.max(0, used)) - tokens;
          const keys = [{ key: userLimits[1]!.key, window: DAY, units: Math.abs(diff) }, { key: pool[1]!.key, window: DAY, units: Math.abs(diff) }];
          if (diff < 0) this.accounts.refund(keys, now);
          else if (diff > 0) this.accounts.charge(keys, now); // what was used beyond the reservation still counts
        },
      };
    }
    return { ok: false, reason: "pool-limit", message: "IMPEX's free AI capacity for today is used up. Your message is saved; it resets at 00:00 UTC.", retryAt: tomorrow };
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
