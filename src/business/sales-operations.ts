import { z } from "zod";
import { nyTime, hashKey, inSendWindow, isSalesSendDay } from "./sales.ts";
import { consentSchema, eligible, emailKey, qualify, segments, type Segment, type Consent } from "./sales-qualification.ts";
import { decideSalesMessage, isSalesOptOut, type Ordering, type Relationship, type SalesPolicy } from "./sales-dialog.ts";
import { SalesLedger, type Outcome } from "./sales-ledger.ts";
import type { SalesHistory } from "./sales-history.ts";

export type Query = { category: Segment; market: string; term: string };
export interface Discovery {
  search(query: Query): Promise<unknown[]>;
  verify(candidate: unknown, query: Query): Promise<unknown>;
}
export type Campaign = {
  id: number; status: string; fingerprint: string; lists: number[]; segmented: boolean;
  sent: number; delivered: number; hardBounces: number; softBounces: number; complaints: number; unsubscribes: number;
};
export type Member = { email: string; eligible: boolean };
export interface Marketing {
  campaign(id: number): Promise<Campaign>;
  members(list: number, cap: number): Promise<Member[]>;
  priorSend(email: string): Promise<boolean>;
  enroll(email: string, list: number): Promise<"enrolled" | "blocked">;
  send(id: number): Promise<void>;
  pause(id: number): Promise<void>;
}
type Page<T> = { next: string | undefined; records: T[] };
export interface Consents { pull(cursor: string | undefined): Promise<Page<Consent> & { caughtUp: boolean }>; }
export type Inbound = { id: string; thread: string; email: string; text: string; authenticated: boolean; receivedAt: number };
export interface Inbox {
  pull(cursor: string | undefined): Promise<Page<Inbound>>;
  reply(message: Inbound, text: string, expectedLatest?: string): Promise<string>;
  isLatest?: (thread: string, messageId: string) => Promise<boolean>;
}
export type OperationsConfig = SalesPolicy & {
  target: number; minScore: number; searchPerDay: number; searchPerMonth: number; markets: string[];
  concurrency: number; replyPerDay: number; marketingRecipientsPerDay?: number; consentOrigin?: string; 
  campaigns: Array<{ id: number; list: number; cap: number; fingerprint: string; sendOn?: string | undefined }>;
  allowCampaignSend: boolean; allowInboxReplies: boolean; allowCheckout: boolean; allowFollowUp?: boolean;
};

export const outcomeSchema = z.object({
  id: z.string().min(1).max(160), at: z.iso.datetime({ offset: true }), email: z.email().max(254),
  revenueCents: z.number().int().safe().nonnegative(), contributionCents: z.number().int().safe(),
  orderReference: z.string().min(1).max(160), status: z.enum(["fulfilled", "refunded"]),
  campaignId: z.number().int().positive().optional(), sku: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/).optional(),
  strategy: z.enum(["regular_quote", "approved_volume_discount", "catalog_recommendation", "campaign_checkout"]).optional(),
}).refine((record) => record.contributionCents <= record.revenueCents && (record.status === "fulfilled" || record.revenueCents === 0));

export class SalesScheduleHold extends Error {}
/** The message to answer cannot be identified with certainty. Thrown before anything is sent. */
export class SalesUnidentified extends Error {}

export class ProviderError extends Error {
  readonly provider: string;
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(provider: string, status: number, retryAfterMs = 0) {
    super(provider + " returned HTTP " + status);
    this.provider = provider;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

type Dependencies = { discovery?: Discovery; consent?: Consents; marketing?: Marketing; inbox?: Inbox; ordering?: Ordering; clock?: () => number;
  /** Whether the owner's rules hold answering, or campaigns, right now. Opt-outs and pausing are never held. */
  held?: (what: "answer" | "campaign") => boolean };
const ttl = 10 * 60_000;
const active = new Set(["queued", "inProcess", "in_process", "inprocess", "scheduled", "running"]);
const segmentOrder = Object.keys(segments) as Segment[];
const unsafe = (campaign: Campaign) => campaign.complaints > 0 || campaign.hardBounces >= 3 ||
  (campaign.sent >= 25 && campaign.hardBounces / campaign.sent >= 0.02) ||
  (campaign.sent >= 50 && (campaign.hardBounces + campaign.softBounces) / campaign.sent >= 0.08);

export function createSalesOperations(db: SalesLedger, config: OperationsConfig, services: Dependencies) {
  const clock = services.clock ?? Date.now;
  const dayAt = (time: number) => nyTime(time).date;
  function day() { return dayAt(clock()); }
  async function lane<T>(name: string, work: (owns: () => boolean) => Promise<T>) {
    const now = clock();
    if ((db.get<number>("retry:" + name) ?? 0) > now) return;
    const token = db.acquire(name, now, ttl);
    if (!token) return;
    const owns = () => db.owns(name, token, clock());
    try {
      const result = await work(owns);
      if (owns()) db.set("failures:" + name, 0);
      return result;
    } catch (error) {
      if (!owns()) return;
      const failures = (db.get<number>("failures:" + name) ?? 0) + 1;
      const delay = Math.min(3_600_000, 15_000 * 2 ** Math.min(failures - 1, 8));
      const retryAt = clock() + Math.max(delay, error instanceof ProviderError ? error.retryAfterMs : 0);
      db.set("failures:" + name, failures);
      db.set("retry:" + name, retryAt);
      db.audit(clock(), "lane_retry", name, { failures, retryAt, ...(error instanceof ProviderError ? { provider: error.provider, status: error.status } : { error: error instanceof Error ? error.name : "unknown" }) });
    } finally {
      db.release(name, token);
    }
  }

  async function discover() {
    const provider = services.discovery;
    if (!provider || !config.markets.length) return;
    return lane("discovery", async (owns) => {
      const today = day();
      const history = db.get<SalesHistory>("history");
      const learning = db.learning();
      if (db.prospectCount(today) >= config.target) return;
      const cursor = db.get<number>("discovery_cursor") ?? 0;
      // Keep a deterministic exploration rotation alongside profitable acquisition segments.
      const cycle = cursor % (config.markets.length * segmentOrder.length);
      const market = config.markets[cycle % config.markets.length]!;
      const learned = cursor % 3 === 0 ? db.suggestedSegment() : undefined;
      const category = learned ?? segmentOrder[Math.floor(cycle / config.markets.length)]!;
      const query = { category, market, term: segments[category].term + " " + market };
      const reserved = db.transaction(() => {
        if (db.prospectCount(today) >= config.target) return false;
        const usedToday = db.get<number>("search-used:" + today) ?? 0;
        const month = today.slice(0, 7);
        if (usedToday >= config.searchPerDay || !db.reserve(month, "search", config.searchPerMonth)) return false;
        db.set("search-used:" + today, usedToday + 1);
        db.audit(clock(), "discovery_query", category, { market, cursor });
        return true;
      });
      if (!reserved) return;
      const candidates = (await provider.search(query)).slice(0, 100);
      if (!owns()) return;
      let added = 0;
      for (let offset = 0; offset < candidates.length && db.prospectCount(today) < config.target; offset += config.concurrency) {
        const chunk = candidates.slice(offset, offset + config.concurrency);
        const verified = await Promise.allSettled(chunk.map((candidate) => provider.verify(candidate, query)));
        if (!owns()) return;
        let retry: unknown;
        for (const entry of verified) {
          if (entry.status === "rejected") {
            db.audit(clock(), "prospect_verification_failed", category);
            if (entry.reason instanceof ProviderError) retry = entry.reason;
            continue;
          }
          const result = qualify(entry.value, history, learning);
          if (result.prospect && result.score >= config.minScore) {
            if (db.addProspect(today, config.target, result.prospect, result.keys, result.score, clock()) === "added") added++;
          } else db.audit(clock(), "prospect_rejected", category, { score: result.score, reason: "reason" in result ? result.reason : "below threshold" });
        }
        if (retry) throw retry;
      }
      db.set("discovery_cursor", cursor + 1);
      db.audit(clock(), "discovery_complete", today, { cursor, examined: candidates.length, added });
    });
  }

  async function syncConsent(owns: () => boolean) {
    const source = services.consent;
    if (!source || !config.consentOrigin) return false;
    const current = db.get<string>("consent_cursor");
    const page = await source.pull(current);
    if (!owns()) return false;
    for (const item of page.records) {
      const consent = consentSchema.parse(item);
      if (new URL(consent.source).origin !== config.consentOrigin) throw new Error("Consent issuer mismatch");
      db.putConsent(consent, clock());
    }
    if (page.next !== undefined) db.set("consent_cursor", page.next);
    return page.caughtUp;
  }

  async function marketing() {
    const provider = services.marketing;
    if (!provider || !config.campaigns.length) return;
    return lane("marketing", async (owns) => {
      const approved: Campaign[] = [];
      for (const plan of config.campaigns) {
        const campaign = await provider.campaign(plan.id);
        if (!owns()) return;
        if (campaign.id !== plan.id) throw new Error("Campaign returned unexpected ID");
        approved.push(campaign);
        if (active.has(campaign.status) || campaign.status === "sent") db.reconcileAction("brevo-send:" + plan.id, clock());
        if (campaign.status === "suspended") db.reconcileAction("brevo-pause:" + plan.id, clock());
        const metrics = { ...campaign, fingerprint: undefined, lists: undefined };
        const last = db.get<typeof metrics>("campaign:" + plan.id);
        if (JSON.stringify(last) !== JSON.stringify(metrics)) {
          db.set("campaign:" + plan.id, metrics);
          db.audit(clock(), "campaign_metrics", String(plan.id), metrics);
        }
        if (unsafe(campaign)) {
          if (!db.get("marketing_pause")) db.audit(clock(), "deliverability_pause", String(plan.id), metrics);
          db.set("marketing_pause", { campaign: plan.id, at: clock() });
        }
      }
      const saturday = !isSalesSendDay(clock());
      if (db.get("marketing_pause") || saturday) {
        if (config.allowCampaignSend) {
          for (const campaign of approved.filter((p) => active.has(p.status))) {
            const action = "brevo-pause:" + campaign.id;
            if (!owns() || !db.beginAction(action, clock())) continue;
            try {
              await provider.pause(campaign.id);
              db.finishAction(action, "done", clock());
              if (saturday) db.audit(clock(), "campaign_saturday_suspended", String(campaign.id));
            }
            catch (error) { db.finishAction(action, "uncertain", clock()); throw error; }
          }
        }
        if (saturday) await syncConsent(owns);
        return;
      }
      // A review of an ambiguous send is mandatory before other campaigns start.
      if (approved.some((p) => active.has(p.status) || ["pending", "uncertain"].includes(db.actionStatus("brevo-send:" + p.id) ?? ""))) return;
      if (!await syncConsent(owns) || !owns() || !config.allowCampaignSend || !config.consentOrigin || !inSendWindow(clock())) return;
      if (services.held?.("campaign")) return;
      const sendDate = day();
      const daySlot = "campaign-dispatch:" + sendDate;
      if (db.get(daySlot)) return;
      const consent = new Map(db.consent().filter((c) => eligible(c, clock(), config.consentOrigin!) && !db.blocked(emailKey(c.email)) && !db.exposed(emailKey(c.email))).map((c) => [c.email, c]));
      const due = config.campaigns.filter((plan) => !plan.sendOn || plan.sendOn === sendDate)
        .sort((a, b) => Number(Boolean(b.sendOn)) - Number(Boolean(a.sendOn)));
      for (const plan of due) {
        const campaign = approved.find((p) => p.id === plan.id)!;
        if (campaign.status !== "draft" || db.actionStatus("brevo-send:" + plan.id)) continue;
        const allowedCampaign = (p: Campaign) => p.id === plan.id && p.status === "draft" && p.fingerprint === plan.fingerprint && !p.segmented && p.lists.length === 1 && p.lists[0] === plan.list;
        if (!allowedCampaign(campaign)) { db.audit(clock(), "campaign_approval_mismatch", String(plan.id)); continue; }
        const existing = await provider.members(plan.list, plan.cap);
        const unique = new Set(existing.map((m) => m.email.toLowerCase()));
        if (existing.length > plan.cap || unique.size !== existing.length || existing.some((m) => !m.eligible || !consent.has(m.email.toLowerCase()))) {
          db.audit(clock(), "campaign_audience_blocked", String(plan.id), { size: existing.length });
          continue;
        }
        const allowed = new Set<string>();
        for (const email of unique) if (!await provider.priorSend(email)) allowed.add(email);
        if (allowed.size !== unique.size) { db.audit(clock(), "previous_campaign_audience_blocked", String(plan.id)); continue; }
        for (const email of consent.keys()) {
          if (!owns() || day() !== sendDate || !inSendWindow(clock()) || allowed.size >= plan.cap) break;
          if (unique.has(email) || await provider.priorSend(email) || !owns() || !inSendWindow(clock()) || db.blocked(emailKey(email))) continue;
          if (await provider.enroll(email, plan.list) === "enrolled") {
            allowed.add(email);
            db.audit(clock(), "campaign_contact_enrolled", emailKey(email), { campaign: plan.id });
          }
        }
        const final = await provider.members(plan.list, plan.cap);
        if (!final.length || final.length > plan.cap || final.length !== allowed.size || new Set(final.map((m) => m.email.toLowerCase())).size !== final.length ||
          final.some((m) => !m.eligible || !allowed.has(m.email.toLowerCase()) || db.blocked(emailKey(m.email)))) continue;
        if (!await syncConsent(owns) || !allowedCampaign(await provider.campaign(plan.id)) || !owns() || db.get("marketing_pause")) continue;
        const action = "brevo-send:" + plan.id;
        const hashes = final.map((m) => emailKey(m.email));
        const acquired = db.transaction(() => {
          if (!owns() || day() !== sendDate || !inSendWindow(clock()) || db.get(daySlot) || db.get("marketing_pause") || services.held?.("campaign") ||
            hashes.some((hash) => db.blocked(hash) || db.exposed(hash))) return false;
          if (db.actionStatus(action) || !db.reserve(sendDate, "campaign-recipients", config.marketingRecipientsPerDay ?? 100, hashes.length)) return false;
          if (!db.beginAction(action, clock())) return false;
          db.registerExposure(hashes, plan.id, clock());
          db.set(daySlot, plan.id);
          return true;
        });
        if (!acquired) return;
        try {
          await provider.send(plan.id);
          db.finishAction(action, "done", clock());
          db.audit(clock(), "campaign_dispatched", String(plan.id), { date: sendDate, recipients: hashes.length });
        }
        catch (error) { db.finishAction(action, "uncertain", clock()); throw error; }
        return;
      }
    });
  }

  async function inbox() {
    const mailbox = services.inbox;
    if (!mailbox) return;
    return lane("inbox", async (owns) => {
      const cursor = db.get<string>("inbox_cursor");
      const page = await mailbox.pull(cursor);
      const deferred = isSalesSendDay(clock()) ? db.deferredMessages() : [];
      const messages = [...new Map([...deferred, ...page.records].map((message) => [message.id, message])).values()];
      // Process opt-outs before any reply to an earlier message from the same customer.
      messages.sort((a, b) => Number(isSalesOptOut(b.text)) - Number(isSalesOptOut(a.text)) || a.receivedAt - b.receivedAt);
      for (const message of messages) {
        if (!owns()) return;
        if (db.messageSeen(message.id)) continue;
        const email = emailKey(message.email);
        const record = (disposition: string, memory?: Relationship) => db.recordMessage(message.id, message.thread, email, memory, clock(), disposition, message.receivedAt);
        if (!db.canUseThread(message.thread, email) || !message.authenticated) { record("escalate: unverified or changed sender"); continue; }
        const memory = db.relationship<Relationship>(message.thread, email) ?? {};
        // An opt-out counts however old it is.
        if (isSalesOptOut(message.text)) {
          db.suppress(email, "customer opt-out", clock());
          record("unsubscribe", memory);
          continue;
        }
        if (!Number.isFinite(message.receivedAt) || message.receivedAt < Date.parse("2020-01-01") || message.receivedAt > clock() || clock() - message.receivedAt > 7 * 86_400_000) { record("escalate: message requires age review"); continue; }
        if (db.blocked(email)) { record("ignore: suppressed contact"); continue; }
        if (!isSalesSendDay(clock())) { db.deferMessage(message, clock()); continue; }
        if (services.held?.("answer")) { db.deferMessage(message, clock(), "held by the owner's rules"); continue; }
        if (db.newerMessage(message.thread, message.receivedAt)) { record("ignore: newer message already handled"); continue; }
        if (!services.ordering) { record("escalate: ordering source unavailable"); continue; }
        const decision = await decideSalesMessage(message.text, memory, services.ordering, config, clock(), db.preferredProducts());
        if (!owns()) return;
        if (decision.type === "unsubscribe") {
          db.suppress(email, decision.reason, clock());
          record("unsubscribe", decision.memory);
          continue;
        }
        if (db.blocked(email)) { record("ignore: suppressed contact"); continue; }
        const replyAction = "inbox-reply:" + message.id;
        if (["pending", "uncertain"].includes(db.actionStatus(replyAction) ?? "")) { record("escalate: reconcile prior reply"); continue; }
        if (decision.type === "ignore" || decision.type === "escalate") { record(decision.type + ": " + decision.reason, decision.memory); continue; }
        if (!isSalesSendDay(clock())) { db.deferMessage(message, clock()); continue; }
        if (!config.allowInboxReplies || db.get("inbox_pause")) { record("shadow: " + decision.reason, decision.memory); continue; }
        if (db.actionStatus(replyAction) !== "done" && !db.reserve(day(), "inbox-replies", config.replyPerDay)) { record("escalate: reply limit reached", decision.memory); continue; }
        let body = decision.body;
        if (decision.type === "checkout") {
          if (mailbox.isLatest && !await mailbox.isLatest(message.thread, message.id)) { record("escalate: newer thread activity before checkout"); continue; }
          if (!owns()) return;
          if (!isSalesSendDay(clock())) { db.deferMessage(message, clock()); continue; }
          if (!config.allowCheckout) { record("escalate: checkout permission missing"); continue; }
          const action = "checkout:" + message.thread + ":" + decision.quoteId;
          const saved = db.get<Relationship["checkout"]>(action);
          if (saved) decision.memory.checkout = saved;
          else if (!db.beginAction(action, clock())) { record("escalate: reconcile prior checkout"); continue; }
          else {
            try {
              const checkout = await services.ordering.checkout({ quoteId: decision.quoteId!, email: message.email, idempotencyKey: hashKey(action) });
              const url = new URL(checkout.url);
              if (url.origin !== config.checkoutOrigin || url.username || url.password || !checkout.reference) throw new Error("Unexpected checkout");
              db.set(action, checkout);
              db.finishAction(action, "done", clock());
              decision.memory.checkout = checkout;
            } catch (error) {
              db.finishAction(action, "uncertain", clock());
              throw error;
            }
          }
          body = "Here is your secure checkout link: " + decision.memory.checkout!.url + ". Your order is placed when checkout is completed.";
        }
        if (!isSalesSendDay(clock())) { db.deferMessage(message, clock()); continue; }
        if (!body || !owns() || db.get("inbox_pause") || db.blocked(email)) continue;
        if (db.actionStatus(replyAction) === "done") { record("replied: " + decision.reason, decision.memory); continue; }
        if (!db.beginAction(replyAction, clock())) continue;
        try {
          const sent = await mailbox.reply(message, body);
          const requestedFollowUp = config.allowFollowUp && mailbox.isLatest && decision.reason === "verified quote" && /\b(?:follow up|check back|remind me)\b/i.test(message.text.split(/\r?\n/)[0] ?? "");
          db.recordMessage(message.id, message.thread, email, decision.memory, clock(), "replied: " + decision.reason, message.receivedAt, {
            action: replyAction, ...(requestedFollowUp ? { followUp: { thread: message.thread, message: message.id, email: message.email, sent, due: clock() + 2 * 86_400_000, receivedAt: message.receivedAt } } : {}),
          });
        } catch (error) {
          if (error instanceof SalesScheduleHold) {
            db.cancelUnsentAction(replyAction, clock());
            db.deferMessage(message, clock());
            continue;
          }
          db.finishAction(replyAction, "uncertain", clock());
          throw error;
        }
      }
      if (page.next !== undefined) db.set("inbox_cursor", page.next);
      if (!config.allowInboxReplies || !config.allowFollowUp || !mailbox.isLatest || !inSendWindow(clock()) || db.get("inbox_pause") || services.held?.("answer")) return;
      for (const reminder of db.dueFollowUps(clock())) {
        const key = emailKey(reminder.email);
        if (db.blocked(key) || db.newerMessage(reminder.thread, reminder.receivedAt) || !await mailbox.isLatest(reminder.thread, reminder.sent)) {
          db.clearFollowUp(reminder.thread);
          continue;
        }
        if (!owns() || !inSendWindow(clock()) || db.get("inbox_pause")) return;
        const action = "quote-follow-up:" + reminder.message;
        if (db.actionStatus(action)) { db.clearFollowUp(reminder.thread); continue; }
        if (!db.reserve(day(), "inbox-replies", config.replyPerDay)) return;
        if (!db.beginAction(action, clock())) continue;
        try {
          await mailbox.reply({ id: reminder.message, thread: reminder.thread, email: reminder.email, authenticated: true, receivedAt: reminder.receivedAt, text: "" },
            "You asked me to follow up on your quote. Are you still interested? I can check current pricing, inventory and shipping for you.", reminder.sent);
          db.finishAction(action, "done", clock());
          db.audit(clock(), "inbox_reply_confirmed", action);
          db.clearFollowUp(reminder.thread);
        } catch (error) {
          if (error instanceof SalesScheduleHold) { db.cancelUnsentAction(action, clock()); return; }
          db.finishAction(action, "uncertain", clock());
          throw error;
        }
      }
    });
  }

  async function outcomes() {
    const provider = services.ordering;
    if (!provider?.outcomes) return;
    return lane("outcomes", async (owns) => {
      const cursor = db.get<string>("order_cursor");
      const page = await provider.outcomes!(cursor);
      if (!owns()) return;
      for (const item of page.records) {
        const order: Outcome = outcomeSchema.parse(item);
        if (Date.parse(order.at) > clock()) throw new Error("Future-date outcome");
        db.recordOutcome(order, clock());
      }
      if (page.next !== undefined) db.set("order_cursor", page.next);
    });
  }

  function report(date = day()) {
    const counts = db.performance();
    const dayStart = Date.parse(date + "T00:00:00Z");
    // NY may be UTC−04 or UTC−05. Resolve each midnight independently across DST changes.
    const midnight = (utc: number) => [4, 5].map((hours) => utc + hours * 3_600_000).find((ms) => dayAt(ms) !== dayAt(ms - 1)) ?? utc;
    const daily = db.dailyPerformance(midnight(dayStart), midnight(dayStart + 86_400_000));
    return { date, target: config.target, qualified: db.prospectCount(date), ...counts, daily, feedback: db.feedback(), marketingPaused: Boolean(db.get("marketing_pause")), recommendedSegment: db.suggestedSegment() ?? null };
  }

  async function dailyReport() {
    return lane("report", async () => {
      const today = day();
      const dayMs = 86_400_000;
      const end = Date.parse(today);
      const last = db.get<string>("last_report");
      let result: ReturnType<typeof report> | undefined;
      const first = last ? Math.max(Date.parse(last) + dayMs, end - 7 * dayMs) : end - dayMs;
      for (let at = first; at < end; at += dayMs) {
        const date = new Date(at).toISOString().slice(0, 10);
        const row = report(date);
        db.transaction(() => {
          db.set("last_report", date);
          db.set("report:" + date, row);
          db.audit(clock(), "daily_report", date, row);
        });
        result = row;
      }
      return result;
    });
  }

  return { discover, marketing, inbox, outcomes, report, dailyReport };
}

