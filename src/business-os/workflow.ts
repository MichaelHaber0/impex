// The daily cycle of a business (ADR-0091). Two kinds of day alternate, durably: Day A grows the audience (find and
// qualify new leads, then write to the people who asked to hear from the business and have not bought yet), Day B
// works the customers the business has (bring orders and signups up to date, then write to those due for a reorder,
// then the recent, frequent and valuable ones). One cycle a day at most; a missed day is not made up with two. The
// kind of the day is fixed when the day's cycle starts, so a retry after a crash continues the same day, and the
// campaign inside is a once-only action, so a retry never sends twice.
import type { Customer } from "./crm.ts";
import { zoned } from "./budget.ts";
import type { BusinessContext } from "./index.ts";
import type { Leads, LeadSource, DiscoverResult } from "./leads.ts";
import type { Marketing, DispatchResult } from "./marketing.ts";

export type DayKind = "A" | "B";
export interface OrderFeed {
  /** New and changed orders and signups since the cursor (a CSV drop folder, a store API). */
  pull(cursor: string | undefined): Promise<{ orders: Array<import("./crm.ts").OrderInput>; signups: Array<{ email?: string; phone?: string; name?: string; at: number; optIn?: boolean }>; cursor?: string; source: string }>;
}
export interface CycleResult { day: string; kind: DayKind; leads?: DiscoverResult; synced?: { orders: number; signups: number }; campaign: DispatchResult; followUps?: number }

interface Last { kind: DayKind; day: string }
/** Follow-ups a campaign answers (a support check is a conversation, not a campaign). */
const SALES = (f: { kind: string }): boolean => f.kind === "reorder" || f.kind === "abandoned" || f.kind === "reactivate";

export class Cycle {
  private readonly ctx: BusinessContext;
  private readonly d: { leads: Leads; marketing: Marketing; sources: LeadSource[]; orders?: OrderFeed };
  constructor(ctx: BusinessContext, deps: { leads: Leads; marketing: Marketing; sources: LeadSource[]; orders?: OrderFeed }) { this.ctx = ctx; this.d = deps; }

  last(): Last | undefined { return this.ctx.db.get<Last>("cycle_last"); }

  /** What today's cycle is, or undefined when today's has already finished. */
  next(now: number): DayKind | undefined {
    const day = zoned(now, this.ctx.profile().timezone);
    const current = this.ctx.db.get<Last>("cycle_current");
    if (current?.day === day) return current.kind; // started today and not finished: the same kind again
    const last = this.last();
    if (last?.day === day) return undefined;
    return last?.kind === "A" ? "B" : "A";
  }

  async syncOrders(now: number): Promise<{ orders: number; signups: number }> {
    if (!this.d.orders) return { orders: 0, signups: 0 };
    const { crm, db } = this.ctx;
    const page = await this.d.orders.pull(db.get<string>("orders_cursor"));
    let orders = 0;
    let signups = 0;
    for (const o of page.orders) { const r = crm.recordOrder(o, page.source, now).result; if (r === "created" || r === "updated") orders++; }
    for (const s of page.signups) if (crm.addSignup({ ...s, source: page.source }, now) === "created") signups++;
    if (page.cursor !== undefined) db.set("orders_cursor", page.cursor);
    this.d.leads.markConverted(now);
    if (orders || signups) db.audit(now, "orders_synced", page.source, { orders, signups });
    return { orders, signups };
  }

  /** Day A's audience: people who asked to hear from the business and have not bought, newest first. */
  audienceA(now: number): Customer[] {
    return this.ctx.crm.segments(now).prospective.sort((a, b) => b.firstSeen - a.firstSeen);
  }

  /** Day B's audience: reorder due first, then by recency, frequency and value. */
  audienceB(now: number): Customer[] {
    const { crm } = this.ctx;
    const due = new Set(crm.dueFollowUps(now, 1000).filter(SALES).map((f) => f.customerId));
    // Buyers, and whoever else has a follow-up due (an unpaid order, a lapsed customer).
    const buyers = [...new Map([...crm.segments(now).buyers, ...[...due].map((id) => crm.get(id)).filter((c): c is Customer => Boolean(c))].map((c) => [c.id, c])).values()];
    const maxRevenue = Math.max(1, ...buyers.map((c) => c.revenueCents));
    const score = (c: Customer): number => {
      const days = c.lastOrderAt ? (now - c.lastOrderAt) / 86_400_000 : 9999;
      const recency = Math.max(0, 1 - days / 365);
      const frequency = Math.min(1, c.ordersCount / 5);
      const value = c.revenueCents / maxRevenue;
      return (due.has(c.id) ? 10 : 0) + 3 * recency + 2 * frequency + 2 * value;
    };
    return buyers.sort((a, b) => score(b) - score(a));
  }

  /** Runs today's cycle. Returns undefined when today's is already done. */
  async run(now: number): Promise<CycleResult | undefined> {
    const { db, crm } = this.ctx;
    const day = zoned(now, this.ctx.profile().timezone);
    // A cycle whose send had an unclear outcome is settled first: if the provider did send it, that day is done.
    await this.d.marketing.reconcile(now);
    const open = db.get<Last>("cycle_current");
    if (open && db.actionStatus(`campaign:${open.day}:${open.kind}`) === "done") {
      db.transaction(() => { db.set("cycle_last", open); db.set("cycle_current", undefined); });
    }
    const kind = this.next(now);
    if (!kind) return undefined;
    db.set("cycle_current", { kind, day } satisfies Last);
    let result: CycleResult;
    if (kind === "A") {
      const leads = await this.d.leads.discover(this.d.sources, now);
      const campaign = await this.d.marketing.dispatch({ audience: this.audienceA(now), label: "A", now });
      result = { day, kind, leads, campaign };
    } else {
      const synced = await this.syncOrders(now);
      const dueBefore = crm.dueFollowUps(now, 1000).filter(SALES);
      const campaign = await this.d.marketing.dispatch({ audience: this.audienceB(now), label: "B", now });
      let followUps = 0;
      if (campaign.status === "sent") {
        // The campaign went out to them: that follow-up is done.
        const sent = new Set(this.ctx.db.sql.prepare("SELECT email FROM exposure WHERE campaign = ?").all(campaign.campaign).map((r) => String(r.email)));
        for (const f of dueBefore) {
          const c = crm.get(f.customerId);
          if (c?.email && sent.has(c.email)) { crm.closeFollowUp(f.id, "done", now); followUps++; }
        }
      }
      result = { day, kind, synced, campaign, followUps };
    }
    // An unclear send keeps the day open (it is reconciled, not repeated), and so does a send that waits for the
    // owner's yes; everything else finishes the day.
    if (result.campaign.status !== "uncertain" && result.campaign.status !== "needs_approval") {
      db.transaction(() => { db.set("cycle_last", { kind, day } satisfies Last); db.set("cycle_current", undefined); });
    }
    db.audit(now, "cycle_run", `${day}:${kind}`, { campaign: result.campaign.status, ...(result.campaign.status === "sent" ? { recipients: result.campaign.recipients } : {}) });
    return result;
  }
}
