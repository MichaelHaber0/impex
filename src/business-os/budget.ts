// The spending ledger of a business (ADR-0091). Money is only ever spent through a reservation made here: one
// BEGIN IMMEDIATE transaction checks every limit against everything already reserved or spent and records the
// reservation, so two tasks (or two processes) at once cannot pass a limit together. The default budget is $0, so
// nothing can be reserved until the owner sets a budget and the spend permission.
// Limits: monthly (0 = no spending at all), daily and per transaction (0 = no separate cap), the owner's approved
// categories (none listed = nothing approved) and merchants (none listed = any merchant in an approved category),
// recurring subscriptions only when allowed, and the constitution's spend limits on top (the tightest wins).
// Card numbers never come here: a transaction names a merchant and a tokenized payment reference at most.
import type { BusinessDb } from "./db.ts";
import { newId } from "./db.ts";
import type { BusinessProfile } from "./registry.ts";
import type { Period } from "./constitution.ts";

export interface SpendRequest {
  amountCents: number;
  feesCents?: number;
  taxCents?: number;
  category: string;
  merchant: string;
  recurring: boolean;
  /** Idempotency: the same key never reserves twice. */
  key: string;
  justification: { benefitCents: number; alternatives: string[]; freeAlternative: boolean; risk: "low" | "medium" | "high"; why: string };
}
export type SpendDecision = { ok: true; id: string; remainingMonthCents: number } | { ok: false; reason: string };
export type TxStatus = "reserved" | "committed" | "released" | "refunded";
export interface Transaction { id: string; key: string; at: number; amountCents: number; feesCents: number; taxCents: number; category: string; merchant: string; recurring: boolean; status: TxStatus; note?: string }

const DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();
/** YYYY-MM-DD of a moment in a time zone. */
export const zoned = (time: number, timeZone: string): string => {
  let f = formats.get(timeZone);
  if (!f) formats.set(timeZone, f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }));
  return f.format(time);
};

/** The first moment of a calendar day (YYYY-MM-DD) in a time zone, exact across clock changes. */
export const zonedDayStart = (day: string, timeZone: string): number => {
  // Every zone's offset is a multiple of 15 minutes and within 14 hours of UTC.
  let t = Date.parse(`${day}T00:00:00Z`) - 14 * 3_600_000;
  for (let i = 0; i < 4 * 29 && zoned(t, timeZone) !== day; i++) t += 15 * 60_000;
  return t;
};

export interface Limits { month: number; day?: number; week?: number; transaction?: number; categories: string[]; merchants: string[]; recurringAllowed: boolean }

/** The tightest of the profile's budget and the constitution's spend limits. */
export function effectiveLimits(profile: BusinessProfile, constitution: Partial<Record<Period, number>>, forbidsRecurring: boolean): Limits {
  const b = profile.budget;
  const min = (...v: Array<number | undefined>) => { const x = v.filter((n): n is number => n !== undefined); return x.length ? Math.min(...x) : undefined; };
  return {
    month: min(b.monthlyCents, constitution.month) ?? 0,
    ...(min(b.dailyCents || undefined, constitution.day) !== undefined ? { day: min(b.dailyCents || undefined, constitution.day)! } : {}),
    ...(constitution.week !== undefined ? { week: constitution.week } : {}),
    ...(min(b.perTransactionCents || undefined, constitution.transaction) !== undefined ? { transaction: min(b.perTransactionCents || undefined, constitution.transaction)! } : {}),
    categories: b.categories.map((c) => c.toLowerCase()), merchants: b.merchants.map((m) => m.toLowerCase()),
    recurringAllowed: b.recurringAllowed && !forbidsRecurring,
  };
}

const toTx = (r: Record<string, unknown>): Transaction => ({
  id: String(r.id), key: String(r.key), at: Number(r.at), amountCents: Number(r.amount_cents), feesCents: Number(r.fees_cents), taxCents: Number(r.tax_cents),
  category: String(r.category), merchant: String(r.merchant), recurring: Boolean(r.recurring), status: String(r.status) as TxStatus, ...(r.note ? { note: String(r.note) } : {}),
});

export class Budget {
  private readonly db: BusinessDb;
  private readonly timeZone: string;
  constructor(db: BusinessDb, timeZone = "America/New_York") { this.db = db; this.timeZone = timeZone; }

  /** Money held or spent (reserved + committed − refunds) in a window. */
  private spentBetween(from: number, to: number): number {
    const r = this.db.sql.prepare(
      "SELECT COALESCE(SUM(CASE WHEN status IN ('reserved','committed') THEN amount_cents + fees_cents + tax_cents ELSE 0 END), 0) AS n FROM transactions WHERE at >= ? AND at < ?",
    ).get(from, to);
    return Number(r?.n ?? 0);
  }

  private windows(now: number): Record<Exclude<Period, "transaction">, [number, number]> {
    const today = zoned(now, this.timeZone);
    const dayStart = zonedDayStart(today, this.timeZone);
    const monthStart = zonedDayStart(`${today.slice(0, 7)}-01`, this.timeZone);
    return { day: [dayStart, now + 1], week: [now - 7 * DAY, now + 1], month: [monthStart, now + 1] };
  }

  /** Checks every limit and reserves the money, atomically. */
  reserve(req: SpendRequest, limits: Limits, now: number): SpendDecision {
    const total = req.amountCents + (req.feesCents ?? 0) + (req.taxCents ?? 0);
    if (!Number.isSafeInteger(total) || total <= 0) return { ok: false, reason: "The amount must be a positive number of cents." };
    if (!req.key || req.key.length > 200) return { ok: false, reason: "A spend needs an idempotency key." };
    const category = req.category.toLowerCase();
    const merchant = req.merchant.toLowerCase();
    if (!limits.categories.includes(category)) return { ok: false, reason: `"${req.category}" is not an approved spending category.` };
    if (limits.merchants.length && !limits.merchants.includes(merchant)) return { ok: false, reason: `"${req.merchant}" is not an approved merchant.` };
    if (req.recurring && !limits.recurringAllowed) return { ok: false, reason: "Recurring subscriptions are not authorized." };
    if (limits.transaction !== undefined && total > limits.transaction) return { ok: false, reason: `$${(total / 100).toFixed(2)} is above the per-transaction limit of $${(limits.transaction / 100).toFixed(2)}.` };
    const j = req.justification;
    if (j.freeAlternative) return { ok: false, reason: "A free alternative gives enough value: use it instead of paying." };
    if (j.risk === "high") return { ok: false, reason: "High-risk spending needs the owner's decision." };
    if (!(j.benefitCents > total) || !j.why.trim() || !j.alternatives.length) return { ok: false, reason: "No business case: the expected benefit must exceed the cost, with the alternatives considered." };
    return this.db.transaction((): SpendDecision => {
      const existing = this.db.sql.prepare("SELECT * FROM transactions WHERE key = ?").get(req.key);
      if (existing) {
        const tx = toTx(existing);
        return tx.status === "reserved" || tx.status === "committed" ? { ok: true, id: tx.id, remainingMonthCents: this.remaining(limits, now) } : { ok: false, reason: `That spend was already ${tx.status}.` };
      }
      const w = this.windows(now);
      const month = this.spentBetween(...w.month);
      if (month + total > limits.month) return { ok: false, reason: limits.month === 0 ? "The budget is $0: no spending is authorized." : `Over the monthly budget: $${(month / 100).toFixed(2)} of $${(limits.month / 100).toFixed(2)} is already used or held.` };
      if (limits.day !== undefined && this.spentBetween(...w.day) + total > limits.day) return { ok: false, reason: "Over today's spending limit." };
      if (limits.week !== undefined && this.spentBetween(...w.week) + total > limits.week) return { ok: false, reason: "Over this week's spending limit." };
      const id = newId("tx");
      this.db.sql.prepare("INSERT INTO transactions (id, key, at, amount_cents, fees_cents, tax_cents, category, merchant, recurring, status, justification, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?)")
        .run(id, req.key, now, req.amountCents, req.feesCents ?? 0, req.taxCents ?? 0, category, merchant, req.recurring ? 1 : 0, JSON.stringify(j), now);
      this.db.audit(now, "spend_reserved", id, { cents: total, category, merchant });
      return { ok: true, id, remainingMonthCents: limits.month - month - total };
    });
  }

  /** The provider charged: the actual amounts replace the estimate (never above it without a new reservation). */
  commit(id: string, now: number, actual?: { amountCents: number; feesCents?: number; taxCents?: number; note?: string }): void {
    this.db.transaction(() => {
      const r = this.db.sql.prepare("SELECT * FROM transactions WHERE id = ?").get(id);
      if (!r || String(r.status) !== "reserved") throw new Error(`Transaction ${id} is not reserved.`);
      const tx = toTx(r);
      if (actual && actual.amountCents + (actual.feesCents ?? 0) + (actual.taxCents ?? 0) > tx.amountCents + tx.feesCents + tx.taxCents) {
        throw new Error("The charge is above what was reserved: it needs a new reservation.");
      }
      this.db.sql.prepare("UPDATE transactions SET status = 'committed', amount_cents = ?, fees_cents = ?, tax_cents = ?, note = ?, updated_at = ? WHERE id = ?")
        .run(actual?.amountCents ?? tx.amountCents, actual?.feesCents ?? tx.feesCents, actual?.taxCents ?? tx.taxCents, actual?.note ?? null, now, id);
      this.db.audit(now, "spend_committed", id);
    });
  }

  release(id: string, now: number): void {
    this.db.sql.prepare("UPDATE transactions SET status = 'released', updated_at = ? WHERE id = ? AND status = 'reserved'").run(now, id);
    this.db.audit(now, "spend_released", id);
  }

  refund(id: string, now: number): void {
    this.db.sql.prepare("UPDATE transactions SET status = 'refunded', updated_at = ? WHERE id = ? AND status = 'committed'").run(now, id);
    this.db.audit(now, "spend_refunded", id);
  }

  remaining(limits: Limits, now: number): number {
    return Math.max(0, limits.month - this.spentBetween(...this.windows(now).month));
  }

  summary(limits: Limits, now: number): { monthCents: number; spentMonthCents: number; pendingCents: number; remainingCents: number; recent: Transaction[] } {
    const w = this.windows(now);
    const pending = Number(this.db.sql.prepare("SELECT COALESCE(SUM(amount_cents + fees_cents + tax_cents), 0) AS n FROM transactions WHERE status = 'reserved'").get()?.n ?? 0);
    const spent = Number(this.db.sql.prepare("SELECT COALESCE(SUM(amount_cents + fees_cents + tax_cents), 0) AS n FROM transactions WHERE status = 'committed' AND at >= ?").get(w.month[0])?.n ?? 0);
    const recent = this.db.sql.prepare("SELECT * FROM transactions ORDER BY at DESC LIMIT 20").all().map(toTx);
    return { monthCents: limits.month, spentMonthCents: spent, pendingCents: pending, remainingCents: this.remaining(limits, now), recent };
  }
}
