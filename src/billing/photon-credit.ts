// The spending gate for Photon email (ADR-0178). Photon Free bills $0.001 for every email IN and every recipient OUT
// (https://photon.codes/docs/beta/plans-and-billing/plans, read 2026-12-10) and pays the first invoices from a one-time $100 welcome
// credit before it touches the card on file (https://photon.codes/docs/beta/plans-and-billing/invoices-and-payments). Photon has no
// documented spending cap, so THIS ledger is the cap: it counts every unit it knows about, takes the larger of its own count and what
// Photon reports, keeps a reserve, and refuses to send once the owner's budget is reached. A refusal is a state of the ledger (the count
// never goes down), so it survives restarts and stays until the owner raises the budget on purpose.
//
// What it cannot do: stop INBOUND mail. Photon bills a message the moment it arrives, before IMPEX sees it. The ledger counts inbound mail
// (reported by the public service and read back from Photon's usage), so the owner sees it and the broker can stop SENDING, and an
// optional kill switch can disconnect the domain at the hard stop.
import type { DatabaseSync } from "node:sqlite";

export const FREE_RATE_MICRO_USD = 1000; // $0.001 per email: the Free plan. A cheaper plan only makes the estimate high.
const MICRO_PER_CENT = 10_000;

export interface CreditConfig {
  /** Lifetime budget in cents for this credit. 0 means nothing is ever sent. Raising it is the owner's decision. */
  budgetCents: number;
  /** Cents kept untouched below the budget (inbound mail that arrives while we are stopping, usage we have not seen yet). */
  reserveCents: number;
  /** Micro-dollars per email; the default is the Free plan's rate. */
  rateMicroUsd: number;
  /** Most recipients all accounts together may be sent to in one UTC day. */
  dayUnits: number;
  /** Most recipients one account may be sent to in one UTC day (the broker keeps its own count; the public side is not trusted). */
  userDayUnits: number;
}
export const DEFAULT_CREDIT: CreditConfig = { budgetCents: 0, reserveCents: 1500, rateMicroUsd: FREE_RATE_MICRO_USD, dayUnits: 300, userDayUnits: 10 };

export type CreditDecision = { allowed: true } | { allowed: false; reason: "budget_unset" | "budget_reached" | "provider_credit_low" | "day_limit" | "user_day_limit" };

export interface CreditSnapshot {
  inUnits: number;
  outUnits: number;
  /** What this ledger counted, in cents (rounded up). */
  localCents: number;
  /** What Photon said this billing period's usage cost, when it could be read. */
  providerUsageCents: number | null;
  /** Photon's reported credit balance in cents, when it could be read (needs an organization-level token). */
  providerCreditCents: number | null;
  observedAt: number | null;
  budgetCents: number;
  reserveCents: number;
  /** Cents of the budget still free for sending (never below 0). */
  remainingCents: number;
  /** True when sending is refused for money reasons right now. */
  stopped: boolean;
  stopReason: string | null;
  day: { date: string; outUnits: number; limit: number; userLimit: number };
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

export class PhotonCreditLedger {
  private readonly db: DatabaseSync;
  readonly config: CreditConfig;
  private readonly now: () => number;

  constructor(db: DatabaseSync, config: Partial<CreditConfig> = {}, now: () => number = Date.now) {
    this.db = db;
    this.config = { ...DEFAULT_CREDIT, ...config };
    this.now = now;
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS photon_mail_units (day TEXT NOT NULL, direction TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY (day, direction));
      CREATE TABLE IF NOT EXISTS photon_mail_users (day TEXT NOT NULL, subject TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY (day, subject));
      CREATE TABLE IF NOT EXISTS photon_mail_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);`);
  }

  private tx<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = work(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  private total(direction: "in" | "out"): number {
    return Number(this.db.prepare("SELECT COALESCE(SUM(units), 0) AS n FROM photon_mail_units WHERE direction = ?").get(direction)?.n ?? 0);
  }
  private meta(key: string): { value: string; at: number } | undefined {
    const row = this.db.prepare("SELECT value, at FROM photon_mail_meta WHERE key = ?").get(key);
    return row ? { value: String(row.value), at: Number(row.at) } : undefined;
  }
  private setMeta(key: string, value: string, at: number) {
    this.db.prepare("INSERT INTO photon_mail_meta VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at").run(key, value, at);
  }
  private add(direction: "in" | "out", units: number, at: number) {
    this.db.prepare("INSERT INTO photon_mail_units VALUES (?, ?, ?) ON CONFLICT(day, direction) DO UPDATE SET units = units + excluded.units").run(dayOf(at), direction, units);
  }

  private cents(units: number): number { return Math.ceil((units * this.config.rateMicroUsd) / MICRO_PER_CENT); }

  /** Everything counted so far in cents: the larger of our own count and Photon's own number. */
  private spentCents(extraUnits = 0): number {
    const local = this.cents(this.total("in") + this.total("out") + extraUnits);
    const provider = this.meta("usage-cents");
    return Math.max(local, provider ? Number(provider.value) + this.cents(extraUnits) : 0);
  }

  private userToday(subject: string): number {
    return Number(this.db.prepare("SELECT COALESCE(units, 0) AS n FROM photon_mail_users WHERE day = ? AND subject = ?").get(dayOf(this.now()), subject)?.n ?? 0);
  }

  /** Decides without counting (used for readiness; `subject` is one account's opaque id when a send for it is being decided). */
  check(units = 1, subject?: string): CreditDecision {
    const c = this.config;
    if (c.budgetCents <= 0) return { allowed: false, reason: "budget_unset" };
    if (this.spentCents(units) + c.reserveCents > c.budgetCents) return { allowed: false, reason: "budget_reached" };
    const credit = this.meta("credit-cents");
    if (credit && Number(credit.value) - this.cents(units) < c.reserveCents) return { allowed: false, reason: "provider_credit_low" };
    const today = dayOf(this.now());
    const used = Number(this.db.prepare("SELECT COALESCE(units, 0) AS n FROM photon_mail_units WHERE day = ? AND direction = 'out'").get(today)?.n ?? 0);
    if (used + units > c.dayUnits) return { allowed: false, reason: "day_limit" };
    if (subject !== undefined && this.userToday(subject) + units > c.userDayUnits) return { allowed: false, reason: "user_day_limit" };
    return { allowed: true };
  }

  /** Counts `units` outgoing recipients now, or refuses. The count is kept even if the send then fails unclearly. */
  reserveOut(units: number, subject: string): CreditDecision {
    return this.tx(() => {
      const d = this.check(units, subject);
      if (d.allowed) {
        const at = this.now();
        this.add("out", units, at);
        this.db.prepare("INSERT INTO photon_mail_users VALUES (?, ?, ?) ON CONFLICT(day, subject) DO UPDATE SET units = units + excluded.units").run(dayOf(at), subject, units);
      }
      return d;
    });
  }

  /** Gives back a reservation when Photon certainly refused before accepting (nothing was billed). */
  releaseOut(units: number, subject: string, at = this.now()) {
    this.db.prepare("UPDATE photon_mail_units SET units = MAX(0, units - ?) WHERE day = ? AND direction = 'out'").run(units, dayOf(at));
    this.db.prepare("UPDATE photon_mail_users SET units = MAX(0, units - ?) WHERE day = ? AND subject = ?").run(units, dayOf(at), subject);
  }

  /** Counts inbound mail (Photon bills it on arrival). Never refuses: it cannot be stopped here. */
  noteInbound(units = 1, at = this.now()) { this.add("in", units, at); }

  /** Remembers what Photon itself reports; only used to be more careful. */
  observe(o: { usageCents?: number | undefined; creditCents?: number | undefined }, at = this.now()) {
    this.tx(() => {
      if (typeof o.usageCents === "number" && Number.isFinite(o.usageCents) && o.usageCents >= 0) this.setMeta("usage-cents", String(Math.ceil(o.usageCents)), at);
      if (typeof o.creditCents === "number" && Number.isFinite(o.creditCents)) this.setMeta("credit-cents", String(Math.floor(o.creditCents)), at);
    });
  }

  /** True once the budget (less nothing) is used: the point where the optional kill switch for inbound mail may act. */
  hardStop(): boolean {
    const c = this.config;
    return c.budgetCents > 0 && this.spentCents() >= c.budgetCents;
  }

  snapshot(): CreditSnapshot {
    const c = this.config;
    const today = dayOf(this.now());
    const usage = this.meta("usage-cents");
    const credit = this.meta("credit-cents");
    const decision = this.check(1);
    const spent = this.spentCents();
    return {
      inUnits: this.total("in"), outUnits: this.total("out"), localCents: this.cents(this.total("in") + this.total("out")),
      providerUsageCents: usage ? Number(usage.value) : null, providerCreditCents: credit ? Number(credit.value) : null,
      observedAt: Math.max(usage?.at ?? 0, credit?.at ?? 0) || null,
      budgetCents: c.budgetCents, reserveCents: c.reserveCents, remainingCents: Math.max(0, c.budgetCents - c.reserveCents - spent),
      stopped: !decision.allowed, stopReason: decision.allowed ? null : decision.reason,
      day: { date: today, outUnits: Number(this.db.prepare("SELECT COALESCE(units, 0) AS n FROM photon_mail_units WHERE day = ? AND direction = 'out'").get(today)?.n ?? 0), limit: c.dayUnits, userLimit: c.userDayUnits },
    };
  }
}
