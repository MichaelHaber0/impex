// The daily report of a business (ADR-0091): counted from the business database, never from a model. Verified
// revenue (paid, shipped, delivered orders) is kept apart from unpaid orders and from estimates. The text carries no
// customer data, so it is safe in a phone notification.
import { VERIFIED } from "./crm.ts";
import { Improver } from "./improve.ts";
import { BusinessMemory } from "./memory.ts";
import { listApprovals } from "./marketing.ts";
import type { BusinessContext, BusinessOs } from "./index.ts";
import type { BusinessProfile } from "./registry.ts";

export interface DailyReport {
  business: string; name: string; at: number; since: number; mode: string; dryRun: boolean;
  newOrders: number; newVerifiedCents: number; totalVerifiedCents: number; pendingCents: number; profitCents?: number;
  customers: number; buyers: number; newSignups: number; newProspects: number;
  emailsSent: number; campaignsSent: number; hardBounces: number; complaints: number; replies: number; escalations: number;
  followUpsDue: number; approvalsWaiting: number; budgetCents: number; spentMonthCents: number;
  deadJobs: number; uncertain: number; refusals: number;
  stopped?: string; paused?: string; blockers: string[];
  opportunities: Array<{ title: string; estimateCents: number; status: string }>;
}

/** What still keeps a business from running by itself: each one is the owner's to do. */
export function readiness(p: BusinessProfile, serviceOn = true, unsafe?: string): string[] {
  const out: string[] = [];
  if (!serviceOn) out.push("the Business OS service is off on this computer (IMPEX_BUSINESS_OS=on starts it)");
  if (unsafe) out.push(unsafe);
  if (!p.enabled) out.push("not switched on");
  if (p.dryRun) out.push("in dry run: no real provider is used");
  if (p.mode !== "autonomous") out.push(`in ${p.mode} mode`);
  if (p.mode === "autonomous" && !Object.values(p.permissions).some(Boolean)) out.push("no standing permissions granted");
  if (p.marketing.provider === "none") out.push("no email marketing provider connected");
  else if (!p.marketing.approvedFingerprint) out.push("campaign template not approved");
  if (!p.data.historicalAuthorized) out.push("historical customers not confirmed for marketing");
  if (!p.knowledge.facts.length) out.push("no business facts yet, so customer questions go to you");
  return out;
}

export function buildReport(ctx: BusinessContext, os: BusinessOs, now: number, since = now - 86_400_000): DailyReport {
  const p = ctx.profile();
  const { db, crm, queue } = ctx;
  const count = (sql: string, ...args: Array<string | number>) => Number(db.sql.prepare(sql).get(...args)?.n ?? 0);
  const marks = [...VERIFIED].map(() => "?").join(",");
  const orders = db.sql.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS r FROM orders WHERE at > ? AND at <= ? AND status IN (${marks})`).get(since, now, ...VERIFIED);
  const audit = (event: string) => count("SELECT COUNT(*) AS n FROM audit WHERE event = ? AND at > ? AND at <= ?", event, since, now);
  const campaignKeys = (db.get<string[]>("campaigns") ?? []);
  const recent = campaignKeys.map((k) => db.get<{ status: string; at: number; stats?: { hardBounces: number; complaints: number } }>(`campaign:${k}`)).filter((c) => c && c.status === "sent" && c.at > since && c.at <= now);
  const stats = crm.stats();
  const limits = ctx.limits();
  const spend = ctx.budget.summary(limits, now);
  const stopped = os.stop.stopped(ctx.id);
  const paused = db.get<{ reason: string }>("marketing_paused");
  const improver = new Improver(ctx, { policy: os.policy, memory: new BusinessMemory(db) });
  return {
    business: ctx.id, name: p.name, at: now, since, mode: p.mode, dryRun: p.dryRun,
    newOrders: Number(orders?.n ?? 0), newVerifiedCents: Number(orders?.r ?? 0), totalVerifiedCents: stats.verifiedRevenueCents, pendingCents: stats.pendingCents,
    ...(stats.profitCents !== undefined ? { profitCents: stats.profitCents } : {}),
    customers: stats.customers, buyers: stats.buyers,
    newSignups: count("SELECT COUNT(*) AS n FROM signups WHERE at > ? AND at <= ?", since, now),
    newProspects: count("SELECT COUNT(*) AS n FROM prospects WHERE status = 'new' AND created_at > ? AND created_at <= ?", since, now),
    emailsSent: count("SELECT COUNT(*) AS n FROM communications WHERE direction = 'out' AND kind = 'campaign' AND at > ? AND at <= ?", since, now),
    campaignsSent: recent.length,
    hardBounces: recent.reduce((n, c) => n + (c!.stats?.hardBounces ?? 0), 0), complaints: recent.reduce((n, c) => n + (c!.stats?.complaints ?? 0), 0),
    replies: count("SELECT COUNT(*) AS n FROM communications WHERE direction = 'out' AND kind = 'reply' AND at > ? AND at <= ?", since, now),
    escalations: audit("support_escalated"), followUpsDue: crm.dueFollowUps(now, 10_000).length,
    approvalsWaiting: listApprovals(ctx).length, budgetCents: limits.month, spentMonthCents: spend.spentMonthCents,
    deadJobs: queue.list({ status: ["dead", "failed"], limit: 500 }).filter((j) => j.updatedAt > since).length,
    uncertain: db.openActions().filter((a) => a.status === "uncertain").length, refusals: audit("policy_deny"),
    ...(stopped ? { stopped: stopped.reason } : {}), ...(paused ? { paused: paused.reason } : {}), blockers: readiness(p, os.serviceOn(), os.unsafe()),
    opportunities: improver.list(undefined, 8).map((o) => ({ title: o.title, estimateCents: o.expectedValueCents, status: o.status })),
  };
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function reportText(r: DailyReport): string {
  return [
    `Daily report: ${r.name} (${r.mode}${r.dryRun ? ", dry run" : ""})`,
    r.stopped ? `EMERGENCY STOP is on: ${r.stopped}` : "",
    r.paused ? `Marketing is PAUSED: ${r.paused}` : "",
    `Verified revenue since the last report: ${usd(r.newVerifiedCents)} from ${r.newOrders} orders (all time ${usd(r.totalVerifiedCents)}).`,
    r.pendingCents ? `Unpaid orders: ${usd(r.pendingCents)} (not revenue).` : "",
    r.profitCents !== undefined ? `Gross profit all time: ${usd(r.profitCents)}.` : "Profit: unknown (orders carry no cost).",
    `Customers ${r.customers} (${r.buyers} buyers). New signups ${r.newSignups}, new researched prospects ${r.newProspects}.`,
    `Sent: ${r.emailsSent} campaign emails, ${r.replies} replies. Waiting for you: ${r.escalations} customer messages, ${r.approvalsWaiting} approvals.`,
    `Spending this month: ${usd(r.spentMonthCents)} of ${usd(r.budgetCents)}.`,
    r.deadJobs || r.uncertain ? `Problems: ${r.deadJobs} failed jobs, ${r.uncertain} sends with an unclear outcome.` : "",
    r.blockers.length ? `Not running fully: ${r.blockers.join("; ")}.` : "",
    ...r.opportunities.slice(0, 5).map((o) => `- ${o.title}${o.estimateCents ? ` (estimate ${usd(o.estimateCents)})` : ""} [${o.status.replace("_", " ")}]`),
  ].filter(Boolean).join("\n");
}


