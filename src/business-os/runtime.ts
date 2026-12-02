// What keeps the businesses going (ADR-0091). A timer tick queues each enabled business's due work under a key per
// day or time slot (so ticking twice, or two copies of IMPEX on the same folder, queue it once), then claims and runs
// it under a lease. The queue is in the business database: after a restart the work is still there, and anything that
// reaches outside is a once-only action, so a retried job never sends twice. A stop holds everything.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { zoned } from "./budget.ts";
import { Deferred, Permanent, type Job } from "./queue.ts";
import { Leads, type LeadSource } from "./leads.ts";
import { Marketing, type MarketingProvider } from "./marketing.ts";
import { Support, type Composer, type InboxProvider } from "./support.ts";
import { Cycle } from "./workflow.ts";
import { Improver } from "./improve.ts";
import { BusinessMemory } from "./memory.ts";
import { buildReport, reportText } from "./report.ts";
import type { BusinessContext, BusinessOs } from "./index.ts";

export interface Providers { marketing?: MarketingProvider; inbox?: InboxProvider; compose?: Composer; sources: LeadSource[] }
export interface RuntimeDeps {
  providers(ctx: BusinessContext): Providers;
  notify(text: string, critical: boolean, business: string): void;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

const HOUR = 3_600_000;
const LEASE = 30 * 60_000;
const hours = new Map<string, Intl.DateTimeFormat>();
const zonedHour = (at: number, timeZone: string): number => {
  let f = hours.get(timeZone);
  if (!f) hours.set(timeZone, f = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }));
  return Number(f.format(at));
};

const unconnected = (): never => { throw new Error("No email marketing provider is connected"); };
const NO_MARKETING: MarketingProvider = { name: "none", live: false, account: async () => unconnected(), campaign: async () => unconnected(), createList: async () => unconnected(), importContacts: async () => unconnected(), blocked: async () => unconnected(), createCampaign: async () => unconnected(), sendNow: async () => unconnected(), stats: async () => unconnected() };

/** Reads the order and signup exports the owner (or a sync job) put in data/businesses/<id>/import/. Each version of a
 *  file is read once; importing is idempotent anyway. */
export function importDrop(ctx: BusinessContext, now: number): { orders: number; signups: number; failed: number } {
  const out = { orders: 0, signups: 0, failed: 0 };
  const dir = path.join(ctx.dir, "import");
  let names: string[];
  try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".csv")).sort(); } catch { return out; }
  for (const name of names) {
    let key = "";
    try {
      const file = path.join(dir, name);
      if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error("the file is over 20 MB");
      const text = fs.readFileSync(file, "utf8");
      key = `imported:${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;
      if (ctx.db.get(key)) continue;
      const header = text.split(/\r?\n/, 1)[0]!.replace(/^\uFEFF/, "").split(",").map((h) => h.replace(/"/g, "").trim());
      if (header.includes("Status") && header.includes("Total")) {
        const r = ctx.crm.importOrdersCsv(text, "store", now);
        out.orders += r.created + r.updated;
      } else out.signups += ctx.crm.importSignupsCsv(text, "form", now).created;
      ctx.db.set(key, { at: now });
    } catch (e) {
      out.failed++;
      if (key) ctx.db.set(key, { at: now, failed: true });
      ctx.db.audit(now, "import_failed", name.slice(0, 80), { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
  }
  if (out.orders || out.signups) ctx.db.audit(now, "orders_synced", "import", { orders: out.orders, signups: out.signups });
  return out;
}

export class BusinessRuntime {
  private readonly os: BusinessOs;
  private readonly d: RuntimeDeps;
  private busy = false;
  private warned = false;
  constructor(os: BusinessOs, deps: RuntimeDeps) { this.os = os; this.d = deps; }

  /** Queues what is due for every enabled business that is not stopped. Returns how many jobs were new. */
  schedule(now: number): number {
    let n = 0;
    for (const p of this.os.registry.list()) {
      if (!p.enabled || this.os.stop.stopped(p.id)) continue;
      const ctx = this.os.open(p.id);
      const day = zoned(now, p.timezone);
      const hour = zonedHour(now, p.timezone);
      const s = p.schedules;
      const add = (kind: string, key: string) => { if (ctx.queue.enqueue(kind, {}, { now, key }).created) n++; };
      const slot = (minutes: number) => Math.floor(now / (minutes * 60_000));
      if (s.orderSync) add("orders", `orders:${slot(s.orderSyncMinutes)}`);
      if (s.inbox) add("inbox", `inbox:${slot(s.inboxMinutes)}`);
      if (s.cycle && hour >= s.cycleHour) add("cycle", `cycle:${day}`);
      if (s.improve && hour >= s.improveHour) add("improve", `improve:${day}`);
      if (s.report && hour >= s.reportHour) add("report", `report:${day}`);
    }
    return n;
  }

  private marketing(ctx: BusinessContext, p: Providers): Marketing {
    return new Marketing(ctx, { provider: p.marketing ?? NO_MARKETING, policy: this.os.policy, notify: (text, critical) => this.d.notify(text, critical, ctx.id) });
  }

  private mayResearch(ctx: BusinessContext): boolean {
    const d = this.os.policy.decide({ business: ctx.id, kind: "leads.discover", tool: "lead_research", input: {}, risk: "reversible", origin: "worker" });
    return d.decision === "allow" || (d.decision === "ask" && Boolean(ctx.profile().permissions["leads.discover"]));
  }

  private async run(ctx: BusinessContext, job: Job, now: number): Promise<unknown> {
    const providers = this.d.providers(ctx);
    const notify = (text: string, critical: boolean) => this.d.notify(text, critical, ctx.id);
    const memory = new BusinessMemory(ctx.db);
    switch (job.kind) {
      case "orders": {
        const imported = importDrop(ctx, now);
        const leads = new Leads(ctx);
        leads.markConverted(now);
        const marketing = this.marketing(ctx, providers);
        if (providers.marketing && !(ctx.profile().dryRun && providers.marketing.live)) {
          await marketing.reconcile(now);
          await marketing.poll(now);
        }
        return imported;
      }
      case "inbox": {
        if (!providers.inbox || !providers.compose || (ctx.profile().dryRun && providers.inbox.live)) return { skipped: "no inbox in use" };
        return new Support(ctx, { inbox: providers.inbox, policy: this.os.policy, compose: providers.compose, notify }).poll(now);
      }
      case "cycle": {
        importDrop(ctx, now);
        const cycle = new Cycle(ctx, { leads: new Leads(ctx), marketing: this.marketing(ctx, providers), sources: this.mayResearch(ctx) ? providers.sources : [] });
        const result = await cycle.run(now);
        if (!result) return { skipped: "today's cycle is done" };
        const c = result.campaign;
        // Still open: look again in an hour (an unclear send is reconciled; an approval may have arrived).
        if ((c.status === "uncertain" || c.status === "needs_approval") && zoned(now + HOUR, ctx.profile().timezone) === result.day) throw new Deferred(c.reason, now + HOUR);
        return { kind: result.kind, campaign: c.status, ...("reason" in c ? { reason: c.reason } : {}), ...(result.leads ? { leads: result.leads.stored } : {}) };
      }
      case "improve":
        return new Improver(ctx, { policy: this.os.policy, memory }).run(now);
      case "report": {
        const last = ctx.db.get<number>("report_at");
        const report = buildReport(ctx, this.os, now, last ?? now - 24 * HOUR);
        ctx.db.set("report_at", now);
        ctx.db.set("report_last", report);
        notify(reportText(report), false);
        return { sent: true };
      }
      default:
        throw new Permanent(`Unknown job "${job.kind}"`);
    }
  }

  /** One round: queue what is due, then run what is ready. Overlapping calls in one process do nothing. */
  async tick(now: number = this.os.now(), max = 25): Promise<{ ran: number; failed: number }> {
    const out = { ran: 0, failed: 0 };
    if (this.busy) return out;
    const unsafe = this.os.unsafe();
    const waiting = unsafe ? this.os.registry.list().find((p) => p.enabled) : undefined;
    if (waiting && !this.warned) this.d.notify(`No business work is running: ${unsafe}.`, true, waiting.id);
    this.warned = Boolean(waiting);
    if (unsafe) return out;
    this.busy = true;
    const began = this.os.now();
    try {
      this.schedule(now);
      for (const p of this.os.registry.list()) {
        if (!p.enabled) continue;
        const ctx = this.os.open(p.id);
        for (let i = 0; i < max; i++) {
          if (this.os.stop.stopped(p.id)) break;
          // Each job is timed when it runs, not when the round began.
          const clock = () => now + Math.max(0, this.os.now() - began);
          const at = clock();
          const job = ctx.queue.claim(at, LEASE);
          if (!job) break;
          const memory = new BusinessMemory(ctx.db);
          try {
            const result = await this.run(ctx, job, at);
            ctx.queue.complete(job, clock(), result);
            memory.tool(`job:${job.kind}`, true, clock());
            out.ran++;
          } catch (e) {
            const status = ctx.queue.fail(job, clock(), e);
            if (e instanceof Deferred) continue;
            out.failed++;
            memory.tool(`job:${job.kind}`, false, clock());
            this.d.log?.("business_job_failed", { business: p.id, kind: job.kind, error: e instanceof Error ? e.name : "unknown" });
            if (status === "dead") this.d.notify(`${p.name}: the ${job.kind} job failed ${job.attempts} times and was given up: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`, true, p.id);
          }
        }
      }
    } finally {
      this.busy = false;
    }
    return out;
  }

  /** Ticks every minute until the returned function is called. */
  start(intervalMs = 60_000): () => void {
    const run = () => void this.tick().catch((e: unknown) => this.d.log?.("business_tick_failed", { error: e instanceof Error ? e.name : "unknown" }));
    const timer = setInterval(run, intervalMs);
    timer.unref();
    run();
    return () => clearInterval(timer);
  }
}
