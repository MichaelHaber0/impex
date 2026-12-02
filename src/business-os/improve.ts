// The growth loop of a business (ADR-0091): observe → find an opportunity with plain-code detectors → score it →
// act when the action is internal, free, low-risk and permitted → measure later → remember what worked. It never
// sends, spends or changes anything outside the business's own database: what needs that is listed for the owner or
// left to the scheduled cycle, which has its own checks. Money figures here are estimates and are labelled so.
import { newId } from "./db.ts";
import { VERIFIED, type Customer } from "./crm.ts";
import type { BusinessContext } from "./index.ts";
import type { BusinessMemory } from "./memory.ts";
import type { PolicyEngine } from "./policy.ts";

export type OpportunityStatus = "needs_owner" | "running" | "succeeded" | "failed";
export interface Opportunity {
  id: string; key: string; title: string; principle: string; action: string; expectedValueCents: number; costCents: number;
  risk: "low" | "medium" | "high"; confidence: number; daysToResult: number; score: number; status: OpportunityStatus; result?: string; createdAt: number;
}
interface Finding {
  key: string; title: string; principle: string; action: string; expectedValueCents: number; confidence: number; daysToResult: number;
  /** Set when IMPEX may do it itself: a follow-up of this kind is scheduled for these customers. */
  followUp?: { kind: "abandoned" | "reactivate"; customers: Customer[] };
}
interface Detail { kind?: string; customers?: string[] }

const DAY = 86_400_000;
/** Expected value per day to wait, discounted by confidence. Free actions only, so cost does not enter yet. */
export const scoreOf = (f: Pick<Finding, "expectedValueCents" | "confidence" | "daysToResult">): number =>
  Math.round((f.expectedValueCents * f.confidence) / Math.max(1, f.daysToResult));

const toOpportunity = (r: Record<string, unknown>): Opportunity => ({
  id: String(r.id), key: String(r.key), title: String(r.title), principle: String(r.principle), action: String(r.action),
  expectedValueCents: Number(r.expected_profit_cents), costCents: Number(r.cost_cents), risk: String(r.risk) as Opportunity["risk"],
  confidence: Number(r.confidence), daysToResult: Number(r.days_to_result), score: Number(r.score), status: String(r.status) as OpportunityStatus,
  ...(r.result ? { result: String(r.result) } : {}), createdAt: Number(r.created_at),
});

export class Improver {
  private readonly ctx: BusinessContext;
  private readonly d: { policy: PolicyEngine; memory: BusinessMemory };
  constructor(ctx: BusinessContext, deps: { policy: PolicyEngine; memory: BusinessMemory }) { this.ctx = ctx; this.d = deps; }

  list(status?: OpportunityStatus, limit = 30): Opportunity[] {
    const rows = status ? this.ctx.db.sql.prepare("SELECT * FROM opportunities WHERE status = ? ORDER BY score DESC LIMIT ?").all(status, limit)
      : this.ctx.db.sql.prepare("SELECT * FROM opportunities ORDER BY score DESC LIMIT ?").all(limit);
    return rows.map(toOpportunity);
  }

  observe(now: number): Finding[] {
    const { crm, db, queue } = this.ctx;
    const p = this.ctx.profile();
    const segments = crm.segments(now);
    const stats = crm.stats();
    const verifiedOrders = Number(db.sql.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status IN (${[...VERIFIED].map(() => "?").join(",")})`).get(...VERIFIED)?.n ?? 0);
    const average = verifiedOrders ? Math.round(stats.verifiedRevenueCents / verifiedOrders) : 0;
    const open = (kind: string) => new Set(db.sql.prepare("SELECT customer_id FROM follow_ups WHERE kind = ? AND status = 'open'").all(kind).map((r) => String(r.customer_id)));
    const reachable = (list: Customer[], kind: string) => { const has = open(kind); return list.filter((c) => c.email && !has.has(c.id) && crm.eligibility(c).eligible).slice(0, 300); };
    const out: Finding[] = [];

    const abandoned = reachable(segments.abandoned, "abandoned");
    if (abandoned.length) out.push({
      key: "followup-abandoned", title: `Follow up ${abandoned.length} customers with an unpaid order`,
      principle: "Someone with an unpaid order already chose products: asking again is the cheapest sale there is. Assumed 10% finish (estimate).",
      action: "schedule a follow-up for each; the next customer day includes them", expectedValueCents: Math.round(abandoned.length * average * 0.1),
      confidence: 0.4, daysToResult: 14, followUp: { kind: "abandoned", customers: abandoned },
    });
    const inactive = reachable(segments.inactive, "reactivate");
    if (inactive.length) out.push({
      key: "reactivate-inactive", title: `Win back ${inactive.length} customers who stopped reordering`,
      principle: "A past buyer is far likelier to buy than a stranger. Assumed 5% return (estimate).",
      action: "schedule a follow-up for each; the next customer day includes them", expectedValueCents: Math.round(inactive.length * average * 0.05),
      confidence: 0.3, daysToResult: 21, followUp: { kind: "reactivate", customers: inactive },
    });

    const owner = (key: string, title: string, principle: string, action: string, value = 0) =>
      out.push({ key, title, principle, action, expectedValueCents: value, confidence: 0.5, daysToResult: 14 });
    if (segments.abandoned.length && p.mode !== "autonomous") owner("owner-unpaid", `${segments.abandoned.length} customers have an unpaid order`, "Unpaid orders are the closest sales.", "allow autonomous follow-up, or write to them yourself", Math.round(segments.abandoned.length * average * 0.1));
    if (!p.marketing.approvedFingerprint) owner("owner-template", "Approve the campaign template", "No campaign can go out without a template you approved.", "approve the template on the Business page");
    if (!p.data.historicalAuthorized && stats.customers) owner("owner-consent", "Confirm which historical contacts may be emailed", "Past customers and signups are not emailed until you confirm you may.", "confirm historical data on the Business page");
    const prospects = Number(db.sql.prepare("SELECT COUNT(*) AS n FROM prospects WHERE status = 'new'").get()?.n ?? 0);
    if (prospects) owner("owner-prospects", `${prospects} researched businesses need an opt-in before any campaign`, "Found addresses are not consent.", "invite them through the signup form, a call, or a partner introduction");
    const dead = queue.list({ status: ["dead"], limit: 100 }).length + db.openActions().filter((a) => a.status === "uncertain").length;
    if (dead) owner("owner-failures", `${dead} jobs or sends need attention`, "Work that keeps failing earns nothing.", "look at the errors on the Business page");
    return out;
  }

  /** One round: measure what was tried, then find and start what can be started. */
  run(now: number): { found: number; executed: number; verified: number } {
    const verified = this.verify(now);
    const { db, crm } = this.ctx;
    const findings = this.observe(now);
    let executed = 0;
    for (const f of findings) {
      const running = db.sql.prepare("SELECT id FROM opportunities WHERE key LIKE ? AND status = 'running'").get(`${f.key}%`);
      if (f.followUp && !running) {
        const verdict = this.d.policy.decide({ business: this.ctx.id, kind: "crm.write", tool: "schedule_followups", input: {}, risk: "reversible", origin: "worker" });
        if (verdict.decision === "allow" && !this.d.memory.knownMistake(`growth:${f.key}`)) {
          db.transaction(() => {
            for (const c of f.followUp!.customers) crm.scheduleFollowUp(c.id, f.followUp!.kind, now, f.title, now);
            this.save(`${f.key}:${now}`, f, "running", { kind: f.followUp!.kind, customers: f.followUp!.customers.map((c) => c.id) }, now);
          });
          executed++;
        }
      } else if (!f.followUp) this.save(f.key, f, "needs_owner", {}, now);
    }
    // What the owner has dealt with disappears from his list.
    const still = new Set(findings.filter((f) => !f.followUp).map((f) => f.key));
    for (const o of this.list("needs_owner", 100)) if (!still.has(o.key)) db.sql.prepare("DELETE FROM opportunities WHERE id = ?").run(o.id);
    db.audit(now, "improve_run", "growth", { found: findings.length, executed, verified });
    return { found: findings.length, executed, verified };
  }

  private save(key: string, f: Finding, status: OpportunityStatus, detail: Detail, now: number): void {
    this.ctx.db.sql.prepare(
      "INSERT INTO opportunities (id, key, title, principle, action, expected_profit_cents, cost_cents, risk, confidence, days_to_result, score, status, detail, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 'low', ?, ?, ?, ?, ?, NULL, ?, ?) ON CONFLICT(key) DO UPDATE SET title = excluded.title, expected_profit_cents = excluded.expected_profit_cents, score = excluded.score, updated_at = excluded.updated_at",
    ).run(newId("opp"), key, f.title, f.principle, f.action, f.expectedValueCents, f.confidence, f.daysToResult, scoreOf(f), status, JSON.stringify(detail), now, now);
  }

  /** What was started long enough ago is measured against the orders: the result goes to memory either way. */
  private verify(now: number): number {
    const { db } = this.ctx;
    let n = 0;
    for (const o of this.list("running", 100)) {
      if (now - o.createdAt < o.daysToResult * DAY) continue;
      const row = db.sql.prepare("SELECT detail FROM opportunities WHERE id = ?").get(o.id);
      const detail = JSON.parse(String(row?.detail ?? "{}")) as Detail;
      const marks = [...VERIFIED].map(() => "?").join(",");
      const bought = (detail.customers ?? []).filter((id) => db.sql.prepare(`SELECT 1 FROM orders WHERE customer_id = ? AND at > ? AND status IN (${marks}) LIMIT 1`).get(id, o.createdAt, ...VERIFIED)).length;
      const base = o.key.split(":")[0]!;
      const what = detail.kind === "abandoned" ? "following up an unpaid order" : "writing to customers who stopped reordering";
      const result = `${bought} of ${detail.customers?.length ?? 0} bought within ${o.daysToResult} days`;
      db.sql.prepare("UPDATE opportunities SET status = ?, result = ?, updated_at = ? WHERE id = ?").run(bought ? "succeeded" : "failed", result, now, o.id);
      if (bought) this.d.memory.fact(`growth:${base}`, `Followed by sales: ${what} (${result}).`, [result], now);
      // One empty round is not proof: it is a hypothesis against, and the next round may try again.
      else this.d.memory.hypothesis(`growth:${base}`, `${what} may not be worth it here`, [result], 0.4, now);
      n++;
    }
    return n;
  }
}
