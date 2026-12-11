// The customer database of a business (ADR-0091): customers and companies, contact details, orders, signups,
// communications, marketing eligibility, preferences, follow-ups, revenue and lifetime value. Orders arrive from
// CSV exports, a commerce system's feed or a signed webhook; every path ends in recordOrder, which is idempotent on
// the order reference, matches the customer (email, then phone), updates revenue and schedules the reorder follow-up.
// Marketing eligibility is kept apart from order status: buying is not consent, and a researched prospect is never
// a marketing recipient.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";
import { readCsv } from "./csv.ts";
import { newId, type BusinessDb } from "./db.ts";
import type { BusinessProfile } from "./registry.ts";

export type CustomerStatus = "signup" | "customer" | "repeat" | "inactive" | "excluded" | "lead";
export type Marketing = "unknown" | "eligible" | "unsubscribed" | "bounced" | "complained" | "excluded";
export type ConsentBasis = "none" | "opt_in" | "customer" | "signup";
export interface Customer {
  id: string; email?: string; phone?: string; name?: string; company?: string; domain?: string; state?: string; status: CustomerStatus; source: string;
  firstSeen: number; lastOrderAt?: number; ordersCount: number; revenueCents: number; marketing: Marketing; consentBasis: ConsentBasis;
  consentSource?: string; nextFollowUp?: number; lastContactedAt?: number; preferences: Record<string, unknown>;
}
export interface OrderItem { sku?: string; name: string; qty: number }
export interface OrderInput {
  ref: string; at: number; status: string; totalCents: number; costCents?: number; items: OrderItem[];
  email?: string; phone?: string; name?: string; company?: string; state?: string;
}
export interface Order extends OrderInput { customerId?: string; source: string }

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
/** Statuses that are real, paid business. pending_payment is an opportunity, not revenue. */
export const VERIFIED = new Set(["paid", "processing", "shipped", "delivered", "completed", "complete", "fulfilled"]);
const DEAD = new Set(["cancelled", "canceled", "refunded", "failed", "voided"]);
const DAY = 86_400_000;

/** The key the retired Saunders sales ledger used for an address (sha256 of "email:<address>"), kept as `legacy:<hash>` (E-79). */
export const legacyEmailKey = (email: string): string => "legacy:" + createHash("sha256").update("email:" + email.trim().toLowerCase()).digest("hex");

export const normEmail = (v: string | undefined): string | undefined => {
  const e = v?.trim().toLowerCase();
  return e && EMAIL.test(e) ? e : undefined;
};
export const normPhone = (v: string | undefined): string | undefined => {
  const d = (v ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? d : undefined;
};
export const domainOf = (email: string | undefined): string | undefined => email?.split("@")[1];
const cents = (v: string | undefined) => /^\$?-?\d[\d,]*(?:\.\d{1,2})?$/.test((v ?? "").trim()) ? Math.round(Number(v!.replace(/[$,]/g, "")) * 100) : undefined;
const dateMs = (v: string | undefined): number | undefined => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((v ?? "").trim());
  const t = m ? Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 12) : Date.parse(v ?? "");
  return Number.isFinite(t) ? t : undefined;
};
const STATE = /\b([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/;

/** "15x Bamboo Sheet Set — Queen; 2x Pillowcase" → items. */
export function parseItems(text: string): OrderItem[] {
  return text.split(/;\s*/).map((part) => part.trim()).filter(Boolean).map((part) => {
    const m = /^(\d{1,5})\s*x\s+(.+)$/i.exec(part);
    return m ? { qty: Number(m[1]), name: m[2]!.slice(0, 200) } : { qty: 1, name: part.slice(0, 200) };
  });
}

const toCustomer = (r: Record<string, unknown>): Customer => ({
  id: String(r.id), ...(r.email ? { email: String(r.email) } : {}), ...(r.phone ? { phone: String(r.phone) } : {}), ...(r.name ? { name: String(r.name) } : {}),
  ...(r.company ? { company: String(r.company) } : {}), ...(r.domain ? { domain: String(r.domain) } : {}), ...(r.state ? { state: String(r.state) } : {}),
  status: String(r.status) as CustomerStatus, source: String(r.source), firstSeen: Number(r.first_seen), ...(r.last_order_at ? { lastOrderAt: Number(r.last_order_at) } : {}),
  ordersCount: Number(r.orders_count), revenueCents: Number(r.revenue_cents), marketing: String(r.marketing) as Marketing, consentBasis: String(r.consent_basis) as ConsentBasis,
  ...(r.consent_source ? { consentSource: String(r.consent_source) } : {}), ...(r.next_follow_up ? { nextFollowUp: Number(r.next_follow_up) } : {}),
  ...(r.last_contacted_at ? { lastContactedAt: Number(r.last_contacted_at) } : {}), preferences: r.preferences ? JSON.parse(String(r.preferences)) as Record<string, unknown> : {},
});

export class Crm {
  readonly db: BusinessDb;
  private readonly profile: () => BusinessProfile;
  constructor(db: BusinessDb, profile: () => BusinessProfile) { this.db = db; this.profile = profile; }

  private excluded(email: string | undefined): boolean {
    const d = domainOf(email);
    return Boolean(d && this.profile().data.excludeDomains.some((x) => d === x || d.endsWith(`.${x}`)));
  }

  get(id: string): Customer | undefined {
    const r = this.db.sql.prepare("SELECT * FROM customers WHERE id = ?").get(id);
    return r ? toCustomer(r) : undefined;
  }

  find(o: { email?: string; phone?: string }): Customer | undefined {
    const email = normEmail(o.email);
    const phone = normPhone(o.phone);
    const r = (email && this.db.sql.prepare("SELECT * FROM customers WHERE email = ?").get(email)) || (phone && this.db.sql.prepare("SELECT * FROM customers WHERE phone = ? ORDER BY first_seen LIMIT 1").get(phone));
    return r ? toCustomer(r) : undefined;
  }

  /** Finds or creates the customer. Never merges two different email addresses into one record. */
  upsert(o: { email?: string; phone?: string; name?: string; company?: string; state?: string; source: string; consent?: ConsentBasis; consentSource?: string }, now: number): Customer | undefined {
    const email = normEmail(o.email);
    const phone = normPhone(o.phone);
    if (!email && !phone) return undefined;
    const found = this.find({ ...(email ? { email } : {}), ...(phone ? { phone } : {}) });
    const sameIdentity = found && (!email || !found.email || found.email === email);
    if (found && sameIdentity) {
      this.db.sql.prepare("UPDATE customers SET email = COALESCE(email, ?), phone = COALESCE(phone, ?), name = COALESCE(name, ?), company = COALESCE(company, ?), state = COALESCE(state, ?), domain = COALESCE(domain, ?), updated_at = ? WHERE id = ?")
        .run(email ?? null, phone ?? null, o.name?.trim() || null, o.company?.trim() || null, o.state ?? null, domainOf(email) ?? null, now, found.id);
      if (o.consent && rank(o.consent) > rank(found.consentBasis)) this.setConsent(found.id, o.consent, o.consentSource ?? o.source, now);
      return this.get(found.id);
    }
    const excluded = this.excluded(email);
    const id = newId("cus");
    this.db.sql.prepare("INSERT INTO customers (id, email, phone, name, company, domain, state, status, source, first_seen, marketing, consent_basis, consent_source, consent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, email ?? null, email ? null : phone ?? null, o.name?.trim() || null, o.company?.trim() || null, domainOf(email) ?? null, o.state ?? null,
        excluded ? "excluded" : "lead", o.source, now, excluded ? "excluded" : "unknown", excluded ? "none" : o.consent ?? "none", o.consentSource ?? null, o.consent ? now : null, now, now);
    if (email && phone && !this.db.sql.prepare("SELECT 1 FROM customers WHERE phone = ? AND id != ?").get(phone, id)) {
      this.db.sql.prepare("UPDATE customers SET phone = ? WHERE id = ?").run(phone, id);
    }
    return this.get(id);
  }

  setConsent(id: string, basis: ConsentBasis, source: string, now: number): void {
    this.db.sql.prepare("UPDATE customers SET consent_basis = ?, consent_source = ?, consent_at = ?, updated_at = ? WHERE id = ? AND marketing NOT IN ('excluded')").run(basis, source, now, now, id);
  }

  /** An opt-out, bounce or complaint: the address (and for a complaint, never again) leaves marketing for good. */
  suppress(key: string, reason: "unsubscribed" | "bounced" | "complained" | "owner", now: number): void {
    const email = normEmail(key);
    const k = email ?? (key.startsWith("domain:") ? key.toLowerCase() : undefined);
    if (!k) return;
    this.db.transaction(() => {
      // A complaint is never softened: a later unsubscribe, bounce or an old import row leaves the complaint as it is.
      const kept = reason !== "complained" && (this.db.sql.prepare("SELECT reason FROM suppression WHERE key = ?").get(k) as { reason?: string } | undefined)?.reason === "complained";
      if (!kept) this.db.sql.prepare("INSERT OR REPLACE INTO suppression VALUES (?, ?, ?)").run(k, reason, now);
      if (email) this.db.sql.prepare("UPDATE customers SET marketing = ?, updated_at = ? WHERE email = ? AND marketing IS NOT 'complained'").run(reason === "owner" ? "unsubscribed" : reason, now, email);
      this.db.audit(now, "suppressed", k.startsWith("domain:") ? k : createHash("sha256").update(k).digest("hex").slice(0, 16), { reason });
    });
  }

  /**
   * An opt-out the retired outreach ledger kept only as a hash (E-79). It blocks that address wherever it shows up, now or
   * later, and marks the customers already known. Returns how many existing customers it matched.
   */
  suppressLegacyHash(hash: string, reason: "unsubscribed" | "bounced" | "complained", now: number): number {
    if (!/^[a-f0-9]{64}$/.test(hash)) return 0;
    const key = `legacy:${hash}`;
    let matched = 0;
    this.db.transaction(() => {
      this.db.sql.prepare("INSERT OR IGNORE INTO suppression VALUES (?, ?, ?)").run(key, reason, now);
      for (const row of this.db.sql.prepare("SELECT id, email FROM customers WHERE email IS NOT NULL").all()) {
        if (legacyEmailKey(String(row.email)) !== key) continue;
        // An address already marked as a complaint stays one: an old "unsubscribed" row must not soften it.
        this.db.sql.prepare("UPDATE customers SET marketing = ?, updated_at = ? WHERE id = ? AND marketing IS NOT 'complained'").run(reason, now, String(row.id));
        matched += 1;
      }
      this.db.audit(now, "suppressed", hash.slice(0, 16), { reason, legacy: true });
    });
    return matched;
  }

  isSuppressed(email: string | undefined): boolean {
    const e = normEmail(email);
    if (!e) return false;
    return Boolean(this.db.sql.prepare("SELECT 1 FROM suppression WHERE key = ? OR key = ? OR key = ?").get(e, `domain:${domainOf(e)}`, legacyEmailKey(e)));
  }

  /** May this person receive this business's marketing? Order status never decides it. */
  eligibility(c: Customer): { eligible: boolean; reason: string } {
    if (!c.email) return { eligible: false, reason: "no email address" };
    if (c.status === "excluded" || this.excluded(c.email)) return { eligible: false, reason: "excluded domain" };
    if (this.isSuppressed(c.email)) return { eligible: false, reason: "suppressed (opt-out, bounce or complaint)" };
    if (c.marketing !== "unknown" && c.marketing !== "eligible") return { eligible: false, reason: c.marketing };
    if (c.consentBasis === "opt_in") return { eligible: true, reason: "opted in" };
    if (c.consentBasis === "customer" || c.consentBasis === "signup") {
      return this.profile().data.historicalAuthorized ? { eligible: true, reason: `${c.consentBasis} relationship, authorized by the owner` }
        : { eligible: false, reason: "historical contact: the owner has not confirmed marketing use of this data" };
    }
    return { eligible: false, reason: "no consent (researched contact)" };
  }

  order(ref: string): Order | undefined {
    const r = this.db.sql.prepare("SELECT * FROM orders WHERE ref = ?").get(ref);
    if (!r) return undefined;
    return { ref: String(r.ref), at: Number(r.at), status: String(r.status), totalCents: Number(r.total_cents), ...(r.cost_cents !== null ? { costCents: Number(r.cost_cents) } : {}),
      items: JSON.parse(String(r.items)) as OrderItem[], source: String(r.source), ...(r.customer_id ? { customerId: String(r.customer_id) } : {}) };
  }

  /** Imports or updates one order. Idempotent: the same order twice is a duplicate, a new status updates it. */
  recordOrder(o: OrderInput, source: string, now: number): { result: "created" | "updated" | "duplicate" | "excluded" | "invalid"; customerId?: string } {
    if (!o.ref || !Number.isFinite(o.at) || !Number.isSafeInteger(o.totalCents)) return { result: "invalid" };
    const status = o.status.trim().toLowerCase().replace(/\s+/g, "_");
    if (this.excluded(o.email)) return { result: "excluded" };
    return this.db.transaction(() => {
      const existing = this.order(o.ref);
      if (existing && existing.status === status && existing.totalCents === o.totalCents) return { result: "duplicate" as const, ...(existing.customerId ? { customerId: existing.customerId } : {}) };
      const customer = this.upsert({ ...(o.email ? { email: o.email } : {}), ...(o.phone ? { phone: o.phone } : {}), ...(o.name ? { name: o.name } : {}), ...(o.company ? { company: o.company } : {}), ...(o.state ? { state: o.state } : {}), source, consent: "customer", consentSource: `order:${source}` }, now);
      if (existing) {
        this.db.sql.prepare("UPDATE orders SET status = ?, total_cents = ?, cost_cents = COALESCE(?, cost_cents), updated_at = ? WHERE ref = ?").run(status, o.totalCents, o.costCents ?? null, now, o.ref);
      } else {
        this.db.sql.prepare("INSERT INTO orders (ref, customer_id, at, status, total_cents, cost_cents, items, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(o.ref, customer?.id ?? null, o.at, status, o.totalCents, o.costCents ?? null, JSON.stringify(o.items), source, now, now);
      }
      if (customer) this.refresh(customer.id, now);
      this.db.audit(now, existing ? "order_updated" : "order_imported", o.ref.slice(0, 40), { status, cents: o.totalCents, source });
      return { result: existing ? "updated" as const : "created" as const, ...(customer ? { customerId: customer.id } : {}) };
    });
  }

  /** Recomputes a customer's totals, status and next reorder follow-up from their orders. */
  refresh(id: string, now: number): void {
    const orders = this.db.sql.prepare("SELECT at, status, total_cents FROM orders WHERE customer_id = ? ORDER BY at").all(id).map((r) => ({ at: Number(r.at), status: String(r.status), cents: Number(r.total_cents) }));
    const counted = orders.filter((o) => VERIFIED.has(o.status));
    const revenue = counted.reduce((s, o) => s + o.cents, 0);
    const last = counted.at(-1)?.at;
    const c = this.get(id);
    if (!c) return;
    const interval = this.reorderDays(id);
    const status: CustomerStatus = c.status === "excluded" ? "excluded" : counted.length >= 2 ? "repeat" : counted.length === 1 ? "customer"
      : c.status === "signup" ? "signup" : "lead";
    const inactive = last !== undefined && now - last > 2 * interval * DAY && status !== "excluded";
    this.db.sql.prepare("UPDATE customers SET orders_count = ?, revenue_cents = ?, last_order_at = ?, status = ?, updated_at = ? WHERE id = ?")
      .run(counted.length, revenue, last ?? null, inactive ? "inactive" : status, now, id);
    if (last !== undefined && status !== "excluded") {
      // Ask for the reorder a week before this customer usually runs out.
      const due = Math.max(now, last + (interval - 7) * DAY);
      this.scheduleFollowUp(id, "reorder", due, `usual reorder interval ~${interval} days`, now);
    } else {
      // No paid order left (refunded, cancelled): nothing to reorder, so the open reorder follow-up goes too.
      this.db.sql.prepare("UPDATE follow_ups SET status = 'cancelled', updated_at = ? WHERE customer_id = ? AND kind = 'reorder' AND status = 'open'").run(now, id);
      this.db.sql.prepare("UPDATE customers SET next_follow_up = (SELECT MIN(due_at) FROM follow_ups WHERE customer_id = ? AND status = 'open') WHERE id = ?").run(id, id);
    }
  }

  /** The days between this customer's orders (median), else the business's repeat buyers' median, else the default. */
  reorderDays(id?: string): number {
    const gaps = (rows: Array<{ customer: string; at: number }>) => {
      const by = new Map<string, number[]>();
      for (const r of rows) by.set(r.customer, [...(by.get(r.customer) ?? []), r.at]);
      const out: number[] = [];
      for (const list of by.values()) for (let i = 1; i < list.length; i++) out.push((list[i]! - list[i - 1]!) / DAY);
      return out.filter((g) => g >= 3);
    };
    const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : undefined; };
    const counted = [...VERIFIED].map(() => "?").join(",");
    if (id) {
      const own = gaps(this.db.sql.prepare(`SELECT customer_id AS customer, at FROM orders WHERE customer_id = ? AND status IN (${counted}) ORDER BY at`).all(id, ...VERIFIED).map((r) => ({ customer: String(r.customer), at: Number(r.at) })));
      const m = median(own);
      if (m !== undefined) return Math.max(14, Math.round(m));
    }
    const all = gaps(this.db.sql.prepare(`SELECT customer_id AS customer, at FROM orders WHERE customer_id IS NOT NULL AND status IN (${counted}) ORDER BY customer_id, at`).all(...VERIFIED).map((r) => ({ customer: String(r.customer), at: Number(r.at) })));
    const m = median(all);
    return m !== undefined ? Math.max(14, Math.round(m)) : this.profile().data.defaultReorderDays;
  }

  /** One open follow-up per customer and kind: a new date replaces the old one. */
  scheduleFollowUp(customerId: string, kind: string, dueAt: number, reason: string, now: number): void {
    const open = this.db.sql.prepare("SELECT id FROM follow_ups WHERE customer_id = ? AND kind = ? AND status = 'open'").get(customerId, kind);
    if (open) this.db.sql.prepare("UPDATE follow_ups SET due_at = ?, reason = ?, updated_at = ? WHERE id = ?").run(dueAt, reason, now, String(open.id));
    else this.db.sql.prepare("INSERT INTO follow_ups VALUES (?, ?, ?, ?, ?, 'open', ?, ?)").run(newId("fu"), customerId, dueAt, kind, reason, now, now);
    this.db.sql.prepare("UPDATE customers SET next_follow_up = (SELECT MIN(due_at) FROM follow_ups WHERE customer_id = ? AND status = 'open') WHERE id = ?").run(customerId, customerId);
  }

  dueFollowUps(now: number, limit = 300): Array<{ id: string; customerId: string; dueAt: number; kind: string; reason: string }> {
    return this.db.sql.prepare("SELECT * FROM follow_ups WHERE status = 'open' AND due_at <= ? ORDER BY due_at LIMIT ?").all(now, limit)
      .map((r) => ({ id: String(r.id), customerId: String(r.customer_id), dueAt: Number(r.due_at), kind: String(r.kind), reason: String(r.reason) }));
  }

  closeFollowUp(id: string, status: "done" | "cancelled", now: number): void {
    this.db.sql.prepare("UPDATE follow_ups SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
  }

  addSignup(o: { email?: string; phone?: string; name?: string; at: number; source: string; optIn?: boolean }, now: number): "created" | "duplicate" | "excluded" | "invalid" {
    const email = normEmail(o.email);
    const phone = normPhone(o.phone);
    const id = email ?? phone;
    if (!id) return "invalid";
    if (this.excluded(email)) return "excluded";
    const key = createHash("sha256").update(`${id}|${new Date(o.at).toISOString().slice(0, 10)}`).digest("hex");
    if (this.db.sql.prepare("SELECT 1 FROM signups WHERE key = ?").get(key)) return "duplicate";
    const c = this.upsert({ ...(email ? { email } : {}), ...(phone ? { phone } : {}), ...(o.name ? { name: o.name } : {}), source: o.source, consent: o.optIn ? "opt_in" : "signup", consentSource: `signup:${o.source}` }, now);
    if (!c) return "invalid";
    this.db.sql.prepare("INSERT INTO signups VALUES (?, ?, ?, ?)").run(key, c.id, o.at, o.source);
    if (c.status === "lead") this.db.sql.prepare("UPDATE customers SET status = 'signup' WHERE id = ?").run(c.id);
    return "created";
  }

  /** The store's order export (Date, Name, Email, Phone, Status, Items, Total, ...). No order id: the reference is a hash. */
  importOrdersCsv(text: string, source: string, now: number): Record<"created" | "updated" | "duplicate" | "excluded" | "invalid", number> {
    const rows = readCsv(text, ["Date", "Email", "Status", "Items", "Total"]);
    const out = { created: 0, updated: 0, duplicate: 0, excluded: 0, invalid: 0 };
    for (const r of rows) {
      const at = dateMs(r.Date);
      const total = cents(r.Total);
      if (at === undefined || total === undefined) { out.invalid++; continue; }
      const email = normEmail(r.Email);
      const ref = `${source}:${createHash("sha256").update([r.Date, email ?? normPhone(r.Phone) ?? "", r.Total, r.Items].join("|")).digest("hex").slice(0, 24)}`;
      const state = STATE.exec(r["Ship To"] ?? "")?.[1];
      const res = this.recordOrder({ ref, at, status: r.Status || "unknown", totalCents: total, items: parseItems(r.Items ?? ""),
        ...(email ? { email } : {}), ...(r.Phone ? { phone: r.Phone } : {}), ...(r.Name ? { name: r.Name } : {}), ...(state ? { state } : {}) }, source, now);
      out[res.result]++;
    }
    return out;
  }

  importSignupsCsv(text: string, source: string, now: number): Record<"created" | "duplicate" | "excluded" | "invalid", number> {
    const rows = readCsv(text, ["Date", "Email"]);
    const out = { created: 0, duplicate: 0, excluded: 0, invalid: 0 };
    for (const r of rows) {
      const at = dateMs(r.Date);
      if (at === undefined) { out.invalid++; continue; }
      out[this.addSignup({ ...(r.Email ? { email: r.Email } : {}), ...(r.Phone ? { phone: r.Phone } : {}), ...(r.Name ? { name: r.Name } : {}), at, source }, now)]++;
    }
    return out;
  }

  recordCommunication(o: { customerId?: string; email?: string; at: number; channel: string; direction: "in" | "out"; kind: string; subject?: string; summary?: string; campaign?: string; externalId?: string }): boolean {
    const r = this.db.sql.prepare("INSERT OR IGNORE INTO communications VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(newId("msg"), o.customerId ?? null, normEmail(o.email) ?? null, o.at, o.channel, o.direction, o.kind, o.subject?.slice(0, 200) ?? null, o.summary?.slice(0, 500) ?? null, o.campaign ?? null, o.externalId ?? null);
    if (r.changes && o.direction === "out" && o.customerId) this.db.sql.prepare("UPDATE customers SET last_contacted_at = ? WHERE id = ?").run(o.at, o.customerId);
    return Boolean(r.changes);
  }

  history(customerId: string, limit = 20): { orders: Order[]; communications: Array<{ at: number; direction: string; kind: string; subject?: string; summary?: string }> } {
    const orders = this.db.sql.prepare("SELECT ref FROM orders WHERE customer_id = ? ORDER BY at DESC LIMIT ?").all(customerId, limit).map((r) => this.order(String(r.ref))!);
    const communications = this.db.sql.prepare("SELECT at, direction, kind, subject, summary FROM communications WHERE customer_id = ? ORDER BY at DESC LIMIT ?").all(customerId, limit)
      .map((r) => ({ at: Number(r.at), direction: String(r.direction), kind: String(r.kind), ...(r.subject ? { subject: String(r.subject) } : {}), ...(r.summary ? { summary: String(r.summary) } : {}) }));
    return { orders, communications };
  }

  customers(where = "1 = 1", ...args: Array<string | number>): Customer[] {
    return this.db.sql.prepare(`SELECT * FROM customers WHERE ${where}`).all(...args).map(toCustomer);
  }

  /** Buyers, repeat buyers, prospective buyers (signed up, never bought), inactive and abandoned (only unpaid orders). */
  segments(now: number): Record<"buyers" | "repeat" | "prospective" | "inactive" | "abandoned", Customer[]> {
    const all = this.customers("status != 'excluded'");
    const unpaidOnly = new Set(this.db.sql.prepare(`SELECT customer_id FROM orders WHERE customer_id IS NOT NULL GROUP BY customer_id HAVING SUM(CASE WHEN status IN (${[...VERIFIED].map(() => "?").join(",")}) THEN 1 ELSE 0 END) = 0`).all(...VERIFIED).map((r) => String(r.customer_id)));
    return {
      buyers: all.filter((c) => c.ordersCount >= 1),
      repeat: all.filter((c) => c.ordersCount >= 2),
      prospective: all.filter((c) => c.ordersCount === 0 && !unpaidOnly.has(c.id) && (c.status === "signup" || c.consentBasis === "signup" || c.consentBasis === "opt_in")),
      inactive: all.filter((c) => c.lastOrderAt !== undefined && now - c.lastOrderAt > 2 * this.reorderDays(c.id) * DAY),
      abandoned: all.filter((c) => unpaidOnly.has(c.id)),
    };
  }

  stats(): { customers: number; buyers: number; orders: number; verifiedRevenueCents: number; pendingCents: number; profitCents?: number } {
    const verified = [...VERIFIED];
    const marks = verified.map(() => "?").join(",");
    const rev = this.db.sql.prepare(`SELECT COALESCE(SUM(total_cents),0) AS r, COUNT(*) AS n, SUM(CASE WHEN cost_cents IS NULL THEN 1 ELSE 0 END) AS nocost, COALESCE(SUM(total_cents - COALESCE(cost_cents, 0)),0) AS p FROM orders WHERE status IN (${marks})`).get(...verified);
    const pending = this.db.sql.prepare(`SELECT COALESCE(SUM(total_cents),0) AS r FROM orders WHERE status NOT IN (${marks}) AND status NOT IN (${[...DEAD].map(() => "?").join(",")})`).get(...verified, ...DEAD);
    return {
      customers: Number(this.db.sql.prepare("SELECT COUNT(*) AS n FROM customers WHERE status != 'excluded'").get()?.n ?? 0),
      buyers: Number(this.db.sql.prepare("SELECT COUNT(*) AS n FROM customers WHERE orders_count > 0").get()?.n ?? 0),
      orders: Number(this.db.sql.prepare("SELECT COUNT(*) AS n FROM orders").get()?.n ?? 0),
      verifiedRevenueCents: Number(rev?.r ?? 0), pendingCents: Number(pending?.r ?? 0),
      // Gross profit only when every counted order has its cost.
      ...(Number(rev?.n ?? 0) > 0 && Number(rev?.nocost ?? 1) === 0 ? { profitCents: Number(rev?.p ?? 0) } : {}),
    };
  }

  /** The canonical orders list, rewritten from the database (the sheet becomes a maintained record, not a static file). */
  exportOrdersCsv(file: string): number {
    const rows = this.db.sql.prepare("SELECT o.ref, o.at, o.status, o.total_cents, o.items, c.email, c.name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id ORDER BY o.at").all();
    // A cell a customer wrote that starts with = + - @ would run as a formula in a spreadsheet: written as text.
    const q = (v: unknown) => { const t = String(v ?? "").trimStart(); return `"${(/^[-=+@]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
    const lines = ["Reference,Date,Name,Email,Status,Items,Total", ...rows.map((r) => [r.ref, new Date(Number(r.at)).toISOString().slice(0, 10), r.name, r.email, r.status,
      (JSON.parse(String(r.items)) as OrderItem[]).map((i) => `${i.qty}x ${i.name}`).join("; "), (Number(r.total_cents) / 100).toFixed(2)].map(q).join(","))];
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file}.tmp`, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
    renameRetry(`${file}.tmp`, file);
    return rows.length;
  }
}

const rank = (b: ConsentBasis): number => ({ none: 0, signup: 1, customer: 2, opt_in: 3 })[b];
