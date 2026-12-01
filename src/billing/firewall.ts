import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const MAX_EVIDENCE_AGE = 24 * 60 * 60_000;
const MAX_UNITS = 1_000_000_000;
const identifier = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);
const units = z.number().int().min(0).max(MAX_UNITS);
const timestamp = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const operation = z.object({ service: identifier, operation: identifier, account: identifier });
const requestSchema = operation.extend({ user: identifier, units: units.min(1).default(1) }).strict();
const policySchema = operation.extend({
  pool: identifier,
  periodStart: timestamp,
  resetAt: timestamp,
  verifiedAt: timestamp,
  expiresAt: timestamp,
  allowance: units,
  safetyBuffer: units,
  perUserLimit: units,
  zeroCost: z.literal(true),
  noAutoCharge: z.literal(true),
  source: z.url({ protocol: /^https$/ }),
}).strict().refine((p) =>
  p.safetyBuffer <= p.allowance &&
  (p.service !== "whatsapp" || p.safetyBuffer >= 1) &&
  p.periodStart <= p.verifiedAt &&
  p.verifiedAt < p.expiresAt &&
  p.expiresAt <= Math.min(p.verifiedAt + MAX_EVIDENCE_AGE, p.resetAt));

export type FreeQuotaPolicy = z.infer<typeof policySchema>;
export type BillingRequest = z.input<typeof requestSchema>;
export type BillingDecision = { allowed: true } | { allowed: false; reason: string };

export function parseFreeQuotaPolicies(input: unknown): FreeQuotaPolicy[] {
  return z.array(policySchema).parse(input);
}

/** Read operator-verified evidence. The firewall revalidates it on every reservation. */
export function readFreeQuotaPolicies(file: string): FreeQuotaPolicy[] {
  return parseFreeQuotaPolicies(JSON.parse(readFileSync(file, "utf8")));
}

export class BillingFirewall {
  private readonly db: DatabaseSync;
  private readonly policies: () => readonly FreeQuotaPolicy[];
  private readonly now: () => number;
  private readonly localStops = new Set<string>();

  constructor(file: string, policies: () => readonly FreeQuotaPolicy[] = () => [], now = Date.now) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.policies = policies;
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA trusted_schema = OFF;
      CREATE TABLE IF NOT EXISTS billing_periods (
        service TEXT NOT NULL, account TEXT NOT NULL, pool TEXT NOT NULL,
        period_start INTEGER NOT NULL, reset_at INTEGER NOT NULL,
        PRIMARY KEY (service, account, pool)
      );
      CREATE TABLE IF NOT EXISTS billing_bindings (
        service TEXT NOT NULL, account TEXT NOT NULL, operation TEXT NOT NULL,
        pool TEXT NOT NULL, reset_at INTEGER NOT NULL,
        PRIMARY KEY (service, account, operation)
      );
      CREATE TABLE IF NOT EXISTS billing_usage (
        service TEXT NOT NULL, account TEXT NOT NULL, pool TEXT NOT NULL, period_start INTEGER NOT NULL,
        operation TEXT NOT NULL, user TEXT NOT NULL, units INTEGER NOT NULL, requests INTEGER NOT NULL,
        PRIMARY KEY (service, account, pool, period_start, operation, user)
      );
      CREATE TABLE IF NOT EXISTS billing_blocks (
        service TEXT NOT NULL, operation TEXT NOT NULL, account TEXT NOT NULL, user TEXT NOT NULL, reason TEXT NOT NULL,
        requests INTEGER NOT NULL, last_at INTEGER NOT NULL,
        PRIMARY KEY (service, operation, account, user, reason)
      );
      CREATE TABLE IF NOT EXISTS billing_stops (service TEXT PRIMARY KEY, reason TEXT NOT NULL, stopped_at INTEGER NOT NULL);
    `);
  }

  close() { this.db.close(); }

  private transaction<T>(callback: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private evidence(now: number) {
    try {
      const policies = z.array(policySchema).parse(this.policies());
      return {
        valid: policies.filter((p) => p.verifiedAt <= now && now < p.expiresAt),
        unavailable: false,
      };
    } catch {
      return { valid: [], unavailable: true };
    }
  }

  private deny(request: BillingRequest, reason: string, now: number): BillingDecision {
    this.db.prepare(`
      INSERT INTO billing_blocks VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT DO UPDATE SET requests = requests + 1, last_at = MAX(last_at, excluded.last_at)
    `).run(request.service, request.operation, request.account, request.user, reason, now);
    return { allowed: false, reason };
  }

  /** Count a rejected operation from a provider-specific check without reserving quota. */
  block(request: BillingRequest, reason: string): BillingDecision {
    const parsed = requestSchema.safeParse(request);
    if (!parsed.success || !identifier.safeParse(reason).success) return { allowed: false, reason: "invalid_request" };
    try {
      return this.deny(parsed.data, reason, this.now());
    } catch {
      return { allowed: false, reason: "usage_unavailable" };
    }
  }

  /** Stop a service or the whole platform. The stop also applies when quota evidence changes. */
  halt(service = "*", reason = "emergency_stop"): void {
    if ((service !== "*" && !identifier.safeParse(service).success) || !identifier.safeParse(reason).success) {
      throw new Error("Invalid billing stop.");
    }
    this.localStops.add(service);
    this.db.prepare("INSERT INTO billing_stops VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(service, reason, this.now());
  }

  private stopped(service: string) {
    return this.localStops.has("*") || this.localStops.has(service) ||
      Boolean(this.db.prepare("SELECT 1 FROM billing_stops WHERE service IN ('*', ?)").get(service));
  }

  private usage(p: FreeQuotaPolicy, user?: string) {
    const args = [p.service, p.account, p.pool, p.periodStart] as const;
    const where = "WHERE service = ? AND account = ? AND pool = ? AND period_start = ?";
    const result = user === undefined
      ? this.db.prepare(`SELECT COALESCE(SUM(units), 0) AS total FROM billing_usage ${where}`).get(...args)
      : this.db.prepare(`SELECT COALESCE(SUM(units), 0) AS total FROM billing_usage ${where} AND user = ?`).get(...args, user);
    return Number(result?.total ?? 0);
  }

  /**
   * Reserve pessimistically before dispatching. A provider timeout or failure can leave the
   * charge outcome unknown, so a reservation stays consumed through the end of its period.
   */
  reserve(input: BillingRequest): BillingDecision {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) return { allowed: false, reason: "invalid_request" };
    const request = parsed.data;
    try {
      return this.transaction(() => {
        const now = this.now();
        const deny = (reason: string) => this.deny(request, reason, now);
        if (this.stopped(request.service)) return deny("service_stopped");
        const evidence = this.evidence(now);
        if (evidence.unavailable) return deny("pricing_unavailable");
        const matching = evidence.valid.filter((p) => p.service === request.service && p.account === request.account);
        const policies = matching.filter((p) => p.operation === request.operation);
        const policy = policies[0];
        if (!policy) return deny("unverified_pricing");
        const samePool = matching.filter((p) => p.pool === policy.pool);
        if (policies.length !== 1 || samePool.some((p) => p.periodStart !== policy.periodStart || p.resetAt !== policy.resetAt ||
          p.allowance !== policy.allowance || p.safetyBuffer !== policy.safetyBuffer || p.perUserLimit !== policy.perUserLimit)) {
          return deny("conflicting_evidence");
        }

        const scope = [policy.service, policy.account, policy.pool] as const;
        const bindingScope = [policy.service, policy.account, policy.operation] as const;
        const binding = this.db.prepare("SELECT pool, reset_at FROM billing_bindings WHERE service = ? AND account = ? AND operation = ?")
          .get(...bindingScope);
        if (binding && binding.pool !== policy.pool && policy.periodStart < Number(binding.reset_at)) return deny("conflicting_pool");
        const previous = this.db.prepare("SELECT period_start, reset_at FROM billing_periods WHERE service = ? AND account = ? AND pool = ?").get(...scope);
        if (previous) {
          const previousStart = Number(previous.period_start);
          const previousReset = Number(previous.reset_at);
          const samePeriod = previousStart === policy.periodStart && previousReset === policy.resetAt;
          const nextPeriod = policy.periodStart >= previousReset;
          if (!samePeriod && !nextPeriod) return deny("conflicting_period");
        }
        if (request.units > policy.allowance - policy.safetyBuffer - this.usage(policy)) return deny("global_quota");
        if (request.units > policy.perUserLimit - this.usage(policy, request.user)) return deny("user_quota");

        this.db.prepare(`
          INSERT INTO billing_periods VALUES (?, ?, ?, ?, ?)
          ON CONFLICT DO UPDATE SET period_start = excluded.period_start, reset_at = excluded.reset_at
        `).run(...scope, policy.periodStart, policy.resetAt);
        this.db.prepare(`
          INSERT INTO billing_bindings VALUES (?, ?, ?, ?, ?)
          ON CONFLICT DO UPDATE SET pool = excluded.pool, reset_at = excluded.reset_at
        `).run(...bindingScope, policy.pool, policy.resetAt);
        this.db.prepare(`
          INSERT INTO billing_usage VALUES (?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT DO UPDATE SET units = units + excluded.units, requests = requests + 1
        `).run(...scope, policy.periodStart, request.operation, request.user, request.units);
        return { allowed: true };
      });
    } catch {
      return { allowed: false, reason: "usage_unavailable" };
    }
  }

  snapshot() {
    const now = this.now();
    const { valid, unavailable } = this.evidence(now);
    return {
      platformBudgetUsd: 0,
      estimatedAuthorizedCostUsd: 0,
      pricingAvailable: !unavailable,
      reservedRequests: Number(this.db.prepare("SELECT COALESCE(SUM(requests), 0) AS total FROM billing_usage").get()?.total ?? 0),
      blockedRequests: Number(this.db.prepare("SELECT COALESCE(SUM(requests), 0) AS total FROM billing_blocks").get()?.total ?? 0),
      allowances: valid.map((p) => {
        const reserved = this.usage(p);
        return {
          service: p.service, operation: p.operation, account: p.account, pool: p.pool,
          allowance: p.allowance, safetyBuffer: p.safetyBuffer, perUserLimit: p.perUserLimit,
          reserved, remaining: Math.max(0, p.allowance - p.safetyBuffer - reserved), resetAt: p.resetAt,
          evidenceExpiresAt: p.expiresAt, stopped: this.stopped(p.service),
        };
      }),
      usage: this.db.prepare("SELECT * FROM billing_usage ORDER BY period_start DESC, service, operation, user LIMIT 1000").all(),
      blocked: this.db.prepare("SELECT * FROM billing_blocks ORDER BY last_at DESC LIMIT 1000").all(),
      stopped: this.db.prepare("SELECT * FROM billing_stops ORDER BY stopped_at DESC").all(),
    };
  }
}
