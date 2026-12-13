// Email campaigns for a business (ADR-0091). The owner approves one template campaign in the provider; IMPEX never
// edits it. A dispatch copies it to a new campaign for a new list of today's recipients and sends that. Before
// anything leaves: the policy engine, the deliverability pause, the template's fingerprint against the one the owner
// approved, the provider's remaining credits (which also counts what was sent outside IMPEX) and the daily limit with
// a reserve kept for customer replies, each recipient's consent, the cooldown for this template, the gap since the
// last marketing email, and the provider's own blocklist. The send itself is a once-only action: an unclear answer
// is never replayed, it is reconciled against the provider. Development and tests use MockMarketing only.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ProviderError, retryAfter } from "./errors.ts";
import type { Customer } from "./crm.ts";
import { zoned } from "./budget.ts";
import type { BusinessContext } from "./index.ts";
import type { PolicyEngine } from "./policy.ts";

export interface TemplateCampaign { id: number; name: string; subject: string; sender: { name: string; email: string }; html: string; status: string }
export interface CampaignStats { status: string; sent: number; delivered: number; hardBounces: number; softBounces: number; complaints: number; unsubscribes: number; opens: number; clicks: number }

export interface MarketingProvider {
  name: string;
  /** True for a provider that reaches real people. A dry-run business never uses one. */
  live: boolean;
  /** Sends left in the provider's plan today (what was sent outside IMPEX is already off it); undefined: unknown. */
  account(): Promise<{ remainingCredits?: number; plan: string }>;
  campaign(id: number): Promise<TemplateCampaign>;
  createList(name: string): Promise<number>;
  /** Resolves once the contacts are on the list. A provider that can tell returns the addresses that are. */
  importContacts(listId: number, contacts: Array<{ email: string; name?: string }>): Promise<string[] | void>;
  /** The addresses the provider itself will not send to (blocklisted or unsubscribed there). */
  blocked(emails: string[]): Promise<string[]>;
  /** A new campaign with the template's content for one list. The template is not changed. */
  createCampaign(o: { name: string; template: TemplateCampaign; listId: number }): Promise<number>;
  sendNow(id: number): Promise<void>;
  stats(id: number): Promise<CampaignStats>;
}

/** Past these, an open send is taken to be abandoned rather than still running. */
const PREPARING = 30 * 60_000, SENDING = 15 * 60_000;

/** What the owner approved: the subject, the sender and the content. A changed template is another template. */
export const fingerprint = (t: Pick<TemplateCampaign, "subject" | "sender" | "html">): string =>
  createHash("sha256").update(JSON.stringify([t.subject, t.sender.name, t.sender.email.toLowerCase(), t.html])).digest("hex");

const textOfHtml = (html: string): string => html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

export type DispatchResult =
  | { status: "sent"; campaign: string; providerCampaignId: number; recipients: number; skipped: Record<string, number> }
  | { status: "nothing"; reason: string; skipped: Record<string, number> }
  | { status: "refused"; reason: string }
  | { status: "needs_approval"; reason: string; approvalId: string }
  | { status: "duplicate"; campaign: string }
  | { status: "uncertain"; campaign: string; reason: string };

interface CampaignRecord { key: string; label: string; day: string; listId?: number; providerCampaignId?: number; emails: string[]; at: number; sendAt?: number; status: "pending" | "sent" | "uncertain" | "cancelled"; stats?: CampaignStats }

export interface MarketingDeps {
  provider: MarketingProvider;
  policy: PolicyEngine;
  /** Reaches the owner for what he must know (a pause, an unclear send). */
  notify?: (text: string, critical: boolean) => void;
}

/**
 * Who of `audience` may receive the template, in the caller's order, up to `capacity` (the one rule set both the send and
 * the owner's preview use, so a preview cannot promise what a send would refuse). Reads only: nothing is reserved,
 * recorded or sent here.
 */
export function screenAudience(ctx: BusinessContext, policy: PolicyEngine, audience: Customer[], o: { capacity: number; now: number; templateKey: string; skip: (why: string) => void }): { chosen: Customer[] } {
  const { db, crm } = ctx;
  const m = ctx.profile().marketing;
  const chosen: Customer[] = [];
  const seen = new Set<string>();
  for (const c of audience) {
    if (chosen.length >= o.capacity) { o.skip("over today's capacity"); continue; }
    if (!c.email || seen.has(c.email)) { o.skip(c.email ? "duplicate" : "no email address"); continue; }
    seen.add(c.email);
    if (policy.barred(ctx.id, c.email)) { o.skip("excluded by your rules"); continue; }
    const e = crm.eligibility(c);
    if (!e.eligible) { o.skip(e.reason); continue; }
    const exposed = db.sql.prepare("SELECT MAX(at) AS at FROM exposure WHERE email = ? AND template = ?").get(c.email, o.templateKey)?.at;
    if (exposed && o.now - Number(exposed) < m.cooldownDays * 86_400_000) { o.skip("already received this template recently"); continue; }
    const last = db.sql.prepare("SELECT MAX(at) AS at FROM exposure WHERE email = ?").get(c.email)?.at;
    if (last && o.now - Number(last) < m.minGapDays * 86_400_000) { o.skip("emailed too recently"); continue; }
    chosen.push(c);
  }
  return { chosen };
}

export class Marketing {
  private readonly ctx: BusinessContext;
  private readonly d: MarketingDeps;
  constructor(ctx: BusinessContext, deps: MarketingDeps) { this.ctx = ctx; this.d = deps; }

  paused(): { reason: string; at: number } | undefined { return this.ctx.db.get("marketing_paused"); }
  /** Only the owner lifts a deliverability pause (the dashboard and the CLI call this with his proof). */
  resume(now: number): void { this.ctx.db.set("marketing_paused", undefined); this.ctx.db.audit(now, "marketing_resumed", "owner"); }

  private record(key: string): CampaignRecord | undefined { return this.ctx.db.get(`campaign:${key}`); }
  private save(r: CampaignRecord): void {
    this.ctx.db.set(`campaign:${r.key}`, r);
    const index = this.ctx.db.get<string[]>("campaigns") ?? [];
    if (!index.includes(r.key)) this.ctx.db.set("campaigns", [...index, r.key].slice(-120));
  }
  campaigns(limit = 30): CampaignRecord[] {
    return (this.ctx.db.get<string[]>("campaigns") ?? []).slice(-limit).reverse().map((k) => this.record(k)).filter((r): r is CampaignRecord => Boolean(r));
  }

  /** Marketing emails this business sent today (every campaign of the day counts toward the daily limit). */
  sentToday(day: string): number { return this.ctx.db.used(day, "sends"); }

  /** How many may still go today: the provider's credits and the daily limit, less the reserve for customer replies. */
  async capacity(day: string): Promise<{ capacity: number; remainingCredits?: number; usedToday: number }> {
    const m = this.ctx.profile().marketing;
    const account = await this.d.provider.account();
    const usedToday = this.sentToday(day);
    const byLimit = m.dailyLimit - usedToday;
    const room = Math.min(byLimit, account.remainingCredits ?? byLimit) - m.reserveForCustomers;
    return { capacity: Math.max(0, Math.min(room, m.maxPerRun, 300)), ...(account.remainingCredits !== undefined ? { remainingCredits: account.remainingCredits } : {}), usedToday };
  }

  /** Sends the approved template to the eligible part of `audience`, in the order given, once per day and label. */
  async dispatch(o: { audience: Customer[]; label: string; now: number }): Promise<DispatchResult> {
    const { db, crm } = this.ctx;
    const profile = this.ctx.profile();
    const m = profile.marketing;
    const day = zoned(o.now, profile.timezone);
    const key = `${day}:${o.label}`;
    const actionId = `campaign:${key}`;
    if (profile.dryRun && this.d.provider.live) return { status: "refused", reason: `${profile.name} is in dry run: no real provider is used until the owner activates it.` };

    const prior = db.actionStatus(actionId);
    if (prior === "done") return { status: "duplicate", campaign: key };
    if (prior === "pending" || prior === "uncertain") return { status: "uncertain", campaign: key, reason: "An earlier send of this campaign did not confirm its outcome. It is not sent again; it is reconciled against the provider." };

    const paused = this.paused();
    if (paused) return { status: "refused", reason: `Marketing is paused: ${paused.reason}` };
    if (!m.templateCampaignId || !m.approvedFingerprint) return { status: "refused", reason: "No template campaign has been approved by the owner yet." };

    const verdict = this.d.policy.decide({ business: this.ctx.id, kind: "marketing.send", tool: "campaign_send", input: { label: o.label }, risk: "consequential", origin: "worker" });
    if (verdict.decision === "deny") return { status: "refused", reason: verdict.reason };
    const importing = this.d.policy.decide({ business: this.ctx.id, kind: "marketing.import", tool: "contact_import", input: {}, risk: "consequential", origin: "worker" });
    if (importing.decision === "deny") return { status: "refused", reason: importing.reason };

    const template = await this.d.provider.campaign(m.templateCampaignId);
    if (fingerprint(template) !== m.approvedFingerprint) {
      const reason = "The template campaign is not the one the owner approved (its subject, sender or content changed). Nothing was sent.";
      db.audit(o.now, "template_changed", String(m.templateCampaignId));
      this.d.notify?.(`${profile.name}: ${reason} Approve the new version on the Business page to send it.`, true);
      return { status: "refused", reason };
    }
    const content = `${template.subject}\n${textOfHtml(template.html)}`;
    const contentVerdict = this.d.policy.decide({ business: this.ctx.id, kind: "marketing.send", tool: "campaign_send", input: {}, content, risk: "consequential", origin: "worker" });
    if (contentVerdict.decision === "deny") return { status: "refused", reason: contentVerdict.reason };

    const { capacity } = await this.capacity(day);
    const skipped: Record<string, number> = {};
    const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
    if (capacity <= 0) return { status: "nothing", reason: "No sending capacity is left today.", skipped };

    // Who may receive it. Order is the caller's priority; the first `capacity` eligible people get it.
    const templateKey = m.approvedFingerprint.slice(0, 16);
    const { chosen } = screenAudience(this.ctx, this.d.policy, o.audience, { capacity, now: o.now, templateKey, skip });
    let recipients = chosen;
    if (recipients.length) {
      const blocked = new Set((await this.d.provider.blocked(recipients.map((c) => c.email!))).map((e) => e.toLowerCase()));
      for (const e of blocked) { crm.suppress(e, "unsubscribed", o.now); skip("blocked at the provider"); }
      recipients = recipients.filter((c) => !blocked.has(c.email!));
    }
    if (!recipients.length) return { status: "nothing", reason: "Nobody eligible to receive it today.", skipped };
    let emails = recipients.map((c) => c.email!);
    const policyRecipients = this.d.policy.decide({ business: this.ctx.id, kind: "marketing.send", tool: "campaign_send", input: {}, recipients: emails, risk: "consequential", origin: "worker" });
    if (policyRecipients.decision === "deny") return { status: "refused", reason: policyRecipients.reason };

    const asking = verdict.decision === "ask" ? verdict : importing.decision === "ask" ? importing : undefined;
    if (asking) {
      const approvalId = requestApproval(this.ctx, { key: actionId, kind: "marketing.send", summary: `Send the approved template to ${emails.length} ${o.label === "A" ? "prospective" : "existing"} customers`, payload: { label: o.label, day, count: emails.length }, reason: asking.reason }, o.now);
      if (approvalState(this.ctx, actionId) !== "approved") return { status: "needs_approval", reason: asking.reason, approvalId };
    }

    // Reserve the sends, record who is being exposed and begin the once-only action, all or nothing.
    const token = randomUUID(), started = Date.now();
    const begun = db.transaction(() => {
      if (!db.reserve(day, "sends", m.dailyLimit - m.reserveForCustomers, emails.length)) return false;
      if (!db.beginAction(actionId, o.now, { emails: emails.length, token })) { db.release(day, "sends", emails.length); return false; }
      for (const e of emails) db.sql.prepare("INSERT OR IGNORE INTO exposure VALUES (?, ?, ?, ?)").run(e, templateKey, key, o.now);
      return true;
    });
    if (!begun) return { status: "nothing", reason: "Another run took today's sending capacity first.", skipped };
    const rec: CampaignRecord = { key, label: o.label, day, emails, at: o.now, status: "pending" };
    this.save(rec);
    // This run's claim on the action: gone once a reconciliation has given up on it.
    const ours = () => db.actionStatus(actionId) === "pending" && db.actionDetail<{ token?: string }>(actionId)?.token === token;
    const undo = () => db.transaction(() => {
      if (!ours()) return;
      db.release(day, "sends", emails.length);
      db.sql.prepare("DELETE FROM exposure WHERE campaign = ?").run(key);
      db.clearAction(actionId, o.now);
      this.save({ ...rec, status: "cancelled" });
    });
    try {
      rec.listId = await this.d.provider.createList(`IMPEX ${profile.id} ${key}`);
      this.save(rec);
      const listed = await this.d.provider.importContacts(rec.listId, recipients.map((c) => ({ email: c.email!, ...(c.name ? { name: c.name } : {}) })));
      if (listed) {
        // Only who is on the list is sent to, counted and remembered as having received it.
        const on = new Set(listed.map((e) => e.toLowerCase()));
        const off = recipients.filter((c) => !on.has(c.email!));
        if (off.length === recipients.length) { undo(); return { status: "nothing", reason: "The provider put none of them on the list.", skipped }; }
        if (off.length) {
          recipients = recipients.filter((c) => on.has(c.email!));
          emails = recipients.map((c) => c.email!);
          rec.emails = emails;
          db.transaction(() => {
            if (!ours()) return;
            db.release(day, "sends", off.length);
            for (const c of off) { db.sql.prepare("DELETE FROM exposure WHERE campaign = ? AND email = ?").run(key, c.email!); skip("not put on the list by the provider"); }
            this.save(rec);
          });
        }
      }
      rec.providerCampaignId = await this.d.provider.createCampaign({ name: `IMPEX ${profile.id} ${key}`, template, listId: rec.listId });
      this.save(rec);
    } catch (e) {
      undo(); // nothing was sent: the next attempt may begin again
      throw e;
    }
    const still = db.transaction(() => {
      if (!ours()) return false;
      rec.sendAt = o.now + (Date.now() - started);
      this.save(rec);
      return true;
    });
    if (!still) {
      this.save({ ...rec, status: "cancelled" });
      return { status: "nothing", reason: "This send took so long that it was given up on. Nothing was sent.", skipped };
    }
    try {
      await this.d.provider.sendNow(rec.providerCampaignId);
    } catch (e) {
      // The provider may or may not have accepted it: never sent again blindly.
      db.finishAction(actionId, "uncertain", o.now);
      this.save({ ...rec, status: "uncertain" });
      const reason = `The provider did not confirm the send (${e instanceof Error ? e.message : String(e)}).`;
      this.d.notify?.(`${profile.name}: campaign ${key} to ${emails.length} people has an unclear outcome. It will not be sent again; IMPEX is checking the provider.`, true);
      return { status: "uncertain", campaign: key, reason };
    }
    this.finish(rec, recipients, template.subject, o.now);
    return { status: "sent", campaign: key, providerCampaignId: rec.providerCampaignId, recipients: emails.length, skipped };
  }

  private finish(rec: CampaignRecord, recipients: Array<{ id?: string; email?: string }>, subject: string, now: number): void {
    const { db, crm } = this.ctx;
    db.transaction(() => {
      db.finishAction(`campaign:${rec.key}`, "done", now);
      for (const c of recipients) {
        if (!c.email) continue;
        const customer = c.id ? c : crm.find({ email: c.email });
        crm.recordCommunication({ ...(customer?.id ? { customerId: customer.id } : {}), email: c.email, at: now, channel: "email", direction: "out", kind: "campaign", subject, campaign: rec.key, externalId: `${rec.key}:${c.email}` });
      }
      this.save({ ...rec, status: "sent" });
      db.audit(now, "campaign_sent", rec.key, { recipients: rec.emails.length, ...(rec.providerCampaignId ? { providerCampaignId: rec.providerCampaignId } : {}) });
    });
  }

  /** Settles sends whose outcome was unclear (a crash or a lost answer) by asking the provider what happened. */
  async reconcile(now: number): Promise<Array<{ campaign: string; outcome: "sent" | "not_sent" | "unknown" }>> {
    const out: Array<{ campaign: string; outcome: "sent" | "not_sent" | "unknown" }> = [];
    for (const a of this.ctx.db.openActions().filter((x) => x.id.startsWith("campaign:"))) {
      const key = a.id.slice("campaign:".length);
      const rec = this.record(key);
      if (!rec) continue;
      if (!rec.providerCampaignId) {
        // No campaign at the provider yet. It may still be on its way; much later, the run died and nothing went.
        if (now - rec.at <= PREPARING) { out.push({ campaign: key, outcome: "unknown" }); continue; }
        this.abandon(rec, a.id, now);
        out.push({ campaign: key, outcome: "not_sent" });
        continue;
      }
      let stats: CampaignStats;
      try { stats = await this.d.provider.stats(rec.providerCampaignId); } catch { out.push({ campaign: key, outcome: "unknown" }); continue; }
      if (stats.sent > 0 || /^(sent|in_process|queued)$/i.test(stats.status)) {
        this.finish(rec, rec.emails.map((email) => ({ email })), "(campaign)", now);
        out.push({ campaign: key, outcome: "sent" });
      } else if (/^draft$/i.test(stats.status) && now - (rec.sendAt ?? rec.at) > SENDING) {
        this.abandon(rec, a.id, now);
        out.push({ campaign: key, outcome: "not_sent" });
      } else out.push({ campaign: key, outcome: "unknown" });
    }
    return out;
  }

  /** Takes back a send that is known not to have happened: its capacity, its exposures and its claim. */
  private abandon(rec: CampaignRecord, actionId: string, now: number): void {
    const { db } = this.ctx;
    db.transaction(() => {
      const status = db.actionStatus(actionId);
      if (status !== "pending" && status !== "uncertain") return;
      db.release(rec.day, "sends", rec.emails.length);
      db.sql.prepare("DELETE FROM exposure WHERE campaign = ?").run(rec.key);
      db.clearAction(actionId, now);
      this.save({ ...rec, status: "cancelled" });
    });
  }

  /** Reads the results of recent campaigns; too many bounces or any complaint pauses marketing and tells the owner. */
  async poll(now: number): Promise<{ checked: number; paused?: string }> {
    const m = this.ctx.profile().marketing;
    let checked = 0;
    for (const rec of this.campaigns(10)) {
      if (rec.status !== "sent" || !rec.providerCampaignId || now - rec.at > 14 * 86_400_000) continue;
      let stats: CampaignStats;
      try { stats = await this.d.provider.stats(rec.providerCampaignId); } catch { continue; }
      checked++;
      this.save({ ...rec, stats });
      const bounceRate = stats.sent ? stats.hardBounces / stats.sent : 0;
      const why = stats.complaints >= m.complaintStop ? `${stats.complaints} spam complaint${stats.complaints === 1 ? "" : "s"} on campaign ${rec.key}`
        : stats.sent >= 20 && bounceRate > m.bounceRateStop ? `${(bounceRate * 100).toFixed(1)}% hard bounces on campaign ${rec.key}` : undefined;
      if (why && !this.paused()) {
        this.ctx.db.set("marketing_paused", { reason: why, at: now });
        this.ctx.db.audit(now, "marketing_paused", rec.key, { reason: why });
        this.d.notify?.(`${this.ctx.profile().name}: marketing is paused (${why}). No campaign goes out until you resume it on the Business page.`, true);
        return { checked, paused: why };
      }
    }
    return { checked };
  }
}

// Approvals: what a business in approval mode (or without a standing permission) waits for. The owner decides on the
// dashboard or the CLI; a decision is recorded with who made it.
export function requestApproval(ctx: BusinessContext, o: { key: string; kind: string; summary: string; payload: Record<string, unknown>; reason: string }, now: number): string {
  const found = ctx.db.sql.prepare("SELECT id FROM approvals WHERE key = ?").get(o.key);
  if (found) return String(found.id);
  const id = `apr_${createHash("sha256").update(`${ctx.id}|${o.key}`).digest("hex").slice(0, 12)}`;
  ctx.db.sql.prepare("INSERT INTO approvals (id, key, kind, summary, payload, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?)").run(id, o.key, o.kind, o.summary.slice(0, 300), JSON.stringify(o.payload), o.reason.slice(0, 300), now);
  ctx.db.audit(now, "approval_requested", o.kind, { id });
  return id;
}
export function approvalState(ctx: BusinessContext, key: string): "waiting" | "approved" | "declined" | undefined {
  const r = ctx.db.sql.prepare("SELECT status FROM approvals WHERE key = ?").get(key);
  return r ? (String(r.status) as "waiting" | "approved" | "declined") : undefined;
}
export interface Approval { id: string; key: string; kind: string; summary: string; reason: string; status: string; createdAt: number }
export function listApprovals(ctx: BusinessContext, status = "waiting"): Approval[] {
  return ctx.db.sql.prepare("SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC LIMIT 100").all(status)
    .map((r) => ({ id: String(r.id), key: String(r.key), kind: String(r.kind), summary: String(r.summary), reason: String(r.reason), status: String(r.status), createdAt: Number(r.created_at) }));
}
/** The owner's decision. `by` is how he gave it ("dashboard", "cli"). */
export function decideApproval(ctx: BusinessContext, id: string, approve: boolean, by: string, now: number): boolean {
  const n = ctx.db.sql.prepare("UPDATE approvals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'waiting'").run(approve ? "approved" : "declined", now, by.slice(0, 40), id).changes;
  if (n) ctx.db.audit(now, approve ? "approval_granted" : "approval_declined", id, { by });
  return Boolean(n);
}

/** The provider for development, tests and dry runs: records what it was asked and sends nothing anywhere. */
export class MockMarketing implements MarketingProvider {
  readonly name = "mock";
  readonly live = false;
  credits: number | undefined = 300;
  template: TemplateCampaign = { id: 1, name: "Approved template", subject: "New arrivals for your property", sender: { name: "Acme Linens", email: "sales@acme-linens.example.com" }, html: "<html><body><p>Hello, our new sheet sets are in stock. Reply to order.</p><a href=\"{{ unsubscribe }}\">Unsubscribe</a></body></html>", status: "draft" };
  blocklist = new Set<string>();
  lists = new Map<number, Array<{ email: string; name?: string }>>();
  created = new Map<number, { name: string; listId: number; subject: string; html: string; status: string }>();
  sent: Array<{ campaignId: number; emails: string[] }> = [];
  results = new Map<number, Partial<CampaignStats>>();
  /** Set to make the next call of that kind fail (once), to rehearse provider trouble. */
  failNext: Partial<Record<"account" | "campaign" | "createList" | "importContacts" | "createCampaign" | "sendNow" | "stats", Error>> = {};
  /** sendNow fails after the provider accepted it (the answer was lost). */
  loseSendAnswer = false;
  private n = 100;
  private trip(op: keyof MockMarketing["failNext"]): void {
    const e = this.failNext[op];
    if (e) { delete this.failNext[op]; throw e; }
  }
  async account() { this.trip("account"); return { ...(this.credits !== undefined ? { remainingCredits: this.credits } : {}), plan: "free" }; }
  async campaign(id: number) { this.trip("campaign"); return { ...this.template, id }; }
  async createList(name: string) { this.trip("createList"); const id = ++this.n; this.lists.set(id, []); void name; return id; }
  async importContacts(listId: number, contacts: Array<{ email: string; name?: string }>): Promise<string[] | void> { this.trip("importContacts"); this.lists.set(listId, [...(this.lists.get(listId) ?? []), ...contacts]); }
  async blocked(emails: string[]) { return emails.filter((e) => this.blocklist.has(e.toLowerCase())); }
  async createCampaign(o: { name: string; template: TemplateCampaign; listId: number }) {
    this.trip("createCampaign");
    const id = ++this.n;
    this.created.set(id, { name: o.name, listId: o.listId, subject: o.template.subject, html: o.template.html, status: "draft" });
    return id;
  }
  async sendNow(id: number) {
    this.trip("sendNow");
    const c = this.created.get(id);
    if (!c) throw new ProviderError("mock", 404, 0);
    const emails = (this.lists.get(c.listId) ?? []).map((x) => x.email);
    c.status = "sent";
    this.sent.push({ campaignId: id, emails });
    if (this.credits !== undefined) this.credits = Math.max(0, this.credits - emails.length);
    if (this.loseSendAnswer) { this.loseSendAnswer = false; throw new Error("socket hang up"); }
  }
  async stats(id: number): Promise<CampaignStats> {
    this.trip("stats");
    const c = this.created.get(id);
    const n = this.sent.find((s) => s.campaignId === id)?.emails.length ?? 0;
    return { status: c?.status ?? "draft", sent: n, delivered: n, hardBounces: 0, softBounces: 0, complaints: 0, unsubscribes: 0, opens: 0, clicks: 0, ...(this.results.get(id) ?? {}) };
  }
  /** Everyone this mock "sent" to, across campaigns. */
  get allSent(): string[] { return this.sent.flatMap((s) => s.emails); }
}

// Brevo over its REST API. Exercised only against a stub fetch here; a real key is read from the business's own
// vault entry (biz.<id>.brevo-api-key) at call time and never logged.
const num = z.number().int().nonnegative();
const brevoCampaign = z.object({
  id: z.number().int().positive(), name: z.string(), subject: z.string().default(""), status: z.string(), htmlContent: z.string().default(""),
  sender: z.object({ name: z.string().default(""), email: z.string().default("") }).passthrough(),
  statistics: z.object({ globalStats: z.object({ sent: num.default(0), delivered: num.default(0), hardBounces: num.default(0), softBounces: num.default(0), complaints: num.default(0), unsubscriptions: num.default(0), uniqueViews: num.default(0), uniqueClicks: num.default(0) }).partial().optional() }).partial().optional(),
}).passthrough();

export function brevoProvider(apiKey: () => string, fetcher: typeof fetch = fetch, sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms))): MarketingProvider {
  async function call<T>(route: string, schema: z.ZodType<T>, o: { method?: string; body?: unknown; missingOk?: boolean } = {}): Promise<T | undefined> {
    const res = await fetcher(`https://api.brevo.com/v3${route}`, {
      method: o.method ?? "GET", headers: { accept: "application/json", "api-key": apiKey(), ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}), redirect: "error", signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404 && o.missingOk) return undefined;
    if (!res.ok) throw new ProviderError("Brevo", res.status, retryAfter(res));
    if (res.status === 204 || res.status === 202 && res.headers.get("content-length") === "0") return schema.parse(undefined);
    const text = await res.text();
    return schema.parse(text ? JSON.parse(text) : undefined);
  }
  const idOnly = z.object({ id: z.number().int().positive() });
  return {
    name: "brevo", live: true,
    async account() {
      const a = (await call("/account", z.object({ plan: z.array(z.object({ type: z.string(), credits: z.number().optional(), creditsType: z.string().optional() }).passthrough()).default([]) }).passthrough()))!;
      const send = a.plan.find((p) => p.type !== "sms" && p.creditsType === "sendLimit" && typeof p.credits === "number");
      return { ...(send ? { remainingCredits: Math.max(0, Math.floor(send.credits!)) } : {}), plan: a.plan.map((p) => p.type).join("+") || "unknown" };
    },
    async campaign(id) {
      const c = (await call(`/emailCampaigns/${id}`, brevoCampaign))!;
      return { id: c.id, name: c.name, subject: c.subject, sender: { name: c.sender.name, email: c.sender.email }, html: c.htmlContent, status: c.status };
    },
    async createList(name) {
      const folders = (await call("/contacts/folders?limit=1&offset=0", z.object({ folders: z.array(idOnly.passthrough()).default([]) }).passthrough()))!;
      const folderId = folders.folders[0]?.id ?? (await call("/contacts/folders", idOnly, { method: "POST", body: { name: "IMPEX" } }))!.id;
      return (await call("/contacts/lists", idOnly, { method: "POST", body: { name: name.slice(0, 120), folderId } }))!.id;
    },
    async importContacts(listId, contacts) {
      // Brevo imports in the background: sending before it finishes would reach only part of the list.
      const { processId } = (await call("/contacts/import", z.object({ processId: z.number().int() }).passthrough(), { method: "POST", body: { listIds: [listId], updateExistingContacts: true, emailBlacklist: false, jsonBody: contacts.map((c) => ({ email: c.email, attributes: c.name ? { FIRSTNAME: c.name.split(/\s+/)[0] } : {} })) } }))!;
      for (let tries = 0; ; tries++) {
        const { status } = (await call(`/processes/${processId}`, z.object({ status: z.string() }).passthrough()))!;
        if (status === "completed") break;
        if (tries >= 59 || /fail|cancel/i.test(status)) throw new Error(`Brevo did not finish the contact import (${status.slice(0, 40)}). Nothing was sent.`);
        await sleep(2_000);
      }
      const listed = new Set<string>();
      for (let offset = 0; offset <= contacts.length; offset += 500) {
        const page = (await call(`/contacts/lists/${listId}/contacts?limit=500&offset=${offset}`, z.object({ contacts: z.array(z.object({ email: z.string().default("") }).passthrough()).default([]) }).passthrough()))!.contacts;
        for (const c of page) listed.add(c.email.toLowerCase());
        if (page.length < 500) break;
      }
      return contacts.map((c) => c.email.toLowerCase()).filter((e) => listed.has(e));
    },
    async blocked(emails) {
      const out: string[] = [];
      for (const email of emails) {
        const c = await call(`/contacts/${encodeURIComponent(email)}`, z.object({ emailBlacklisted: z.boolean().default(false) }).passthrough(), { missingOk: true });
        if (c?.emailBlacklisted) out.push(email);
      }
      return out;
    },
    async createCampaign(o) {
      return (await call("/emailCampaigns", idOnly, { method: "POST", body: { name: o.name.slice(0, 120), subject: o.template.subject, sender: o.template.sender, htmlContent: o.template.html, recipients: { listIds: [o.listId] } } }))!.id;
    },
    async sendNow(id) { await call(`/emailCampaigns/${id}/sendNow`, z.unknown(), { method: "POST" }); },
    async stats(id) {
      const c = (await call(`/emailCampaigns/${id}?statistics=globalStats`, brevoCampaign))!;
      const g = c.statistics?.globalStats ?? {};
      return { status: c.status, sent: g.sent ?? 0, delivered: g.delivered ?? 0, hardBounces: g.hardBounces ?? 0, softBounces: g.softBounces ?? 0, complaints: g.complaints ?? 0, unsubscribes: g.unsubscriptions ?? 0, opens: g.uniqueViews ?? 0, clicks: g.uniqueClicks ?? 0 };
    },
  };
}
