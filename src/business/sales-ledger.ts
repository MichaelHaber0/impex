import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { emailKey, type Consent, type Learning, type Prospect, type Segment } from "./sales-qualification.ts";
import type { Inbound } from "./sales-operations.ts";
import type { SalesHistory } from "./sales-history.ts";

export type Outcome = { id: string; at: string; email: string; revenueCents: number; contributionCents: number; orderReference: string; status: "fulfilled" | "refunded"; campaignId?: number | undefined; sku?: string | undefined; strategy?: string | undefined };
type ActionStatus = "pending" | "done" | "uncertain";
export type FollowUp = { thread: string; message: string; email: string; sent: string; due: number; receivedAt: number };
export type Audit = { at: number; event: string; subject: string; detail?: Record<string, unknown> };

export class SalesLedger {
  private db: DatabaseSync;
  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    if (file !== ":memory:" && process.platform !== "win32") fs.chmodSync(file, 0o600);
    this.db.exec(
      "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;" +
      "CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS leases (lane TEXT PRIMARY KEY, token TEXT NOT NULL, until_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS budget (day TEXT NOT NULL, name TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY(day,name));" +
      "CREATE TABLE IF NOT EXISTS prospect (id TEXT PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL, state TEXT NOT NULL, score INTEGER NOT NULL, payload TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS prospect_day ON prospect(day);" +
      "CREATE TABLE IF NOT EXISTS identity (key TEXT PRIMARY KEY, prospect TEXT REFERENCES prospect(id));" +
      "CREATE TABLE IF NOT EXISTS consent (email TEXT PRIMARY KEY, consent_id TEXT UNIQUE NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS suppressed (email TEXT PRIMARY KEY, reason TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS exposure (email TEXT PRIMARY KEY, campaign INTEGER NOT NULL, prospect TEXT REFERENCES prospect(id), sent_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS orders (reference TEXT PRIMARY KEY, status TEXT NOT NULL, email TEXT NOT NULL, at INTEGER NOT NULL, revenue INTEGER NOT NULL, profit INTEGER NOT NULL, campaign INTEGER, sku TEXT, strategy TEXT);" +
      "CREATE TABLE IF NOT EXISTS relationships (thread TEXT PRIMARY KEY, email TEXT NOT NULL, value TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, thread TEXT NOT NULL, at INTEGER NOT NULL, disposition TEXT NOT NULL, received_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS deferred_inbox (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL, value TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS deferred_inbox_received ON deferred_inbox(received_at);" +
      "CREATE TABLE IF NOT EXISTS follow_up (thread TEXT PRIMARY KEY, due INTEGER NOT NULL, value TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, at INTEGER NOT NULL, status TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT);" +
      "CREATE INDEX IF NOT EXISTS audit_at ON audit(at);",
    );
  }

  close() { this.db.close(); }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get<T>(key: string): T | undefined {
    const found = this.db.prepare("SELECT value FROM metadata WHERE key = ?").get(key);
    return found && JSON.parse(String(found.value)) as T;
  }

  set(key: string, value: unknown) {
    this.db.prepare("INSERT OR REPLACE INTO metadata VALUES (?, ?)").run(key, JSON.stringify(value));
  }

  audit(at: number, event: string, subject: string, detail?: Record<string, unknown>) {
    this.db.prepare("INSERT INTO audit(at,event,subject,detail) VALUES (?, ?, ?, ?)").run(at, event, subject, detail ? JSON.stringify(detail) : null);
  }

  auditSince(at: number): Audit[] {
    return this.db.prepare("SELECT at,event,subject,detail FROM audit WHERE at >= ? ORDER BY seq").all(at)
      .map((row) => ({ at: Number(row.at), event: String(row.event), subject: String(row.subject), ...(row.detail ? { detail: JSON.parse(String(row.detail)) } : {}) }));
  }

  acquire(lane: string, now: number, ttl: number) {
    const token = randomUUID();
    const result = this.db.prepare("INSERT INTO leases VALUES (?, ?, ?) ON CONFLICT(lane) DO UPDATE SET token=excluded.token, until_at=excluded.until_at WHERE until_at <= ?")
      .run(lane, token, now + ttl, now);
    return result.changes ? token : undefined;
  }

  owns(lane: string, token: string, now: number) {
    return Boolean(this.db.prepare("SELECT 1 FROM leases WHERE lane=? AND token=? AND until_at>?").get(lane, token, now));
  }

  release(lane: string, token: string) {
    this.db.prepare("DELETE FROM leases WHERE lane=? AND token=?").run(lane, token);
  }

  reserve(window: string, name: string, max: number, units = 1) {
    return units > 0 && max >= units && Boolean(this.db.prepare(
      "INSERT INTO budget VALUES (?, ?, ?) ON CONFLICT(day,name) DO UPDATE SET used=used+excluded.used WHERE used+excluded.used <= ?",
    ).run(window, name, units, max).changes);
  }

  loadHistory(report: SalesHistory, identities: string[], at: number) {
    this.transaction(() => {
      for (const key of identities) this.db.prepare("INSERT OR IGNORE INTO identity VALUES (?, NULL)").run(key);
      this.set("history", report);
      this.audit(at, "history_imported", "orders and signups", { fulfilledOrders: report.fulfilled, identities: identities.length });
    });
  }

  prospectCount(day?: string) {
    const row = day
      ? this.db.prepare("SELECT COUNT(*) AS n FROM prospect WHERE day=?").get(day)
      : this.db.prepare("SELECT COUNT(*) AS n FROM prospect").get();
    return Number(row?.n ?? 0);
  }

  prospects(day: string) {
    return this.db.prepare("SELECT day,score,payload FROM prospect WHERE day=? ORDER BY score DESC,id").all(day)
      .map((row) => ({ day: String(row.day), score: Number(row.score), ...(JSON.parse(String(row.payload)) as Prospect) }));
  }

  addProspect(day: string, target: number, prospect: Prospect, keys: readonly string[], score: number, now: number) {
    return this.transaction(() => {
      if (this.prospectCount(day) >= target) return "target" as const;
      if (keys.some((key) => this.db.prepare("SELECT 1 FROM identity WHERE key=?").get(key))) {
        this.audit(now, "prospect_duplicate", keys[0]!);
        return "duplicate" as const;
      }
      const id = keys[0]!;
      this.db.prepare("INSERT INTO prospect VALUES (?, ?, ?, ?, ?, ?)").run(id, day, prospect.category, prospect.state, score, JSON.stringify(prospect));
      for (const key of keys) this.db.prepare("INSERT INTO identity VALUES (?, ?)").run(key, id);
      this.audit(now, "prospect_qualified", id, { score, category: prospect.category, state: prospect.state, source: prospect.source });
      return "added" as const;
    });
  }

  putConsent(consent: Consent, now: number) {
    const email = emailKey(consent.email);
    const verifiedAt = Date.parse(consent.verifiedAt);
    this.transaction(() => {
      if (consent.revoked) this.suppress(email, "consent revoked", now);
      const changes = this.db.prepare("INSERT INTO consent VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET consent_id=excluded.consent_id, at=excluded.at, payload=excluded.payload WHERE excluded.at >= consent.at")
        .run(email, consent.consentId, verifiedAt, JSON.stringify(consent)).changes;
      if (changes) this.audit(now, "consent_recorded", email, { revoked: consent.revoked });
    });
  }

  consent(): Consent[] {
    return this.db.prepare("SELECT payload FROM consent ORDER BY at, email").all().map((row) => JSON.parse(String(row.payload)) as Consent);
  }

  blocked(emailHash: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM suppressed WHERE email=?").get(emailHash));
  }

  suppress(emailHash: string, reason: string, at: number) {
    if (this.db.prepare("INSERT OR IGNORE INTO suppressed VALUES (?, ?)").run(emailHash, reason).changes) this.audit(at, "contact_suppressed", emailHash, { reason });
  }

  exposed(emailHash: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM exposure WHERE email=?").get(emailHash));
  }

  registerExposure(emailHashes: string[], campaign: number, sentAt: number) {
    for (const hash of emailHashes) {
      this.db.prepare("INSERT INTO exposure (email,campaign,prospect,sent_at) VALUES (?, ?, (SELECT prospect FROM identity WHERE key=?), ?)").run(hash, campaign, hash, sentAt);
    }
  }

  reconcileAction(id: string, now: number) {
    if (this.db.prepare("UPDATE actions SET status='done' WHERE id=? AND status IN ('pending','uncertain')").run(id).changes) this.audit(now, "action_reconciled", id);
  }

  cancelUnsentAction(id: string, now: number) {
    this.transaction(() => {
      if (this.db.prepare("DELETE FROM actions WHERE id=? AND status='pending'").run(id).changes) this.audit(now, "action_deferred", id);
    });
  }

  actionStatus(id: string): ActionStatus | undefined {
    return this.db.prepare("SELECT status FROM actions WHERE id=?").get(id)?.status as ActionStatus | undefined;
  }

  beginAction(id: string, now: number) {
    if (!this.db.prepare("INSERT OR IGNORE INTO actions VALUES (?, ?, 'pending')").run(id, now).changes) return false;
    this.audit(now, "action_started", id);
    return true;
  }

  finishAction(id: string, status: "done" | "uncertain", now: number) {
    this.transaction(() => {
      this.db.prepare("UPDATE actions SET status=? WHERE id=? AND status='pending'").run(status, id);
      this.audit(now, "action_" + status, id);
    });
  }

  relationship<T>(thread: string, email: string): T | undefined {
    const row = this.db.prepare("SELECT email,value FROM relationships WHERE thread=?").get(thread);
    return row?.email === email ? JSON.parse(String(row.value)) as T : undefined;
  }

  canUseThread(thread: string, email: string) {
    const row = this.db.prepare("SELECT email FROM relationships WHERE thread=?").get(thread);
    return !row || row.email === email;
  }

  newerMessage(thread: string, receivedAt: number) {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE thread=? AND received_at>? LIMIT 1").get(thread, receivedAt));
  }

  scheduleFollowUp(followup: FollowUp) {
    this.db.prepare("INSERT OR REPLACE INTO follow_up VALUES (?, ?, ?)").run(followup.thread, followup.due, JSON.stringify(followup));
  }

  dueFollowUps(now: number) {
    return this.db.prepare("SELECT value FROM follow_up WHERE due<=? ORDER BY due LIMIT 25").all(now).map((f) => JSON.parse(String(f.value)) as FollowUp);
  }

  clearFollowUp(thread: string) { this.db.prepare("DELETE FROM follow_up WHERE thread=?").run(thread); }

  deferMessage(message: Inbound, now: number, reason = "Saturday sending hold") {
    const saved = { ...message, text: message.text.slice(0, 8_000) };
    this.transaction(() => {
      if (this.db.prepare("INSERT OR IGNORE INTO deferred_inbox VALUES (?, ?, ?)").run(message.id, message.receivedAt, JSON.stringify(saved)).changes) {
        this.audit(now, "message_deferred", message.id, { reason });
      }
    });
  }

  deferredMessages() {
    return this.db.prepare("SELECT value FROM deferred_inbox ORDER BY received_at, id LIMIT 25").all()
      .map((entry) => JSON.parse(String(entry.value)) as Inbound);
  }

  messageSeen(id: string) {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE id=?").get(id));
  }

  recordMessage(id: string, thread: string, email: string, value: unknown, at: number, disposition: string, receivedAt: number, reply?: { action: string; followUp?: FollowUp }) {
    this.transaction(() => {
      if (disposition !== "ignore: newer message already handled") this.clearFollowUp(thread);
      this.db.prepare("INSERT OR IGNORE INTO messages VALUES (?, ?, ?, ?, ?)").run(id, thread, at, disposition, receivedAt);
      this.db.prepare("DELETE FROM deferred_inbox WHERE id=?").run(id);
      if (value !== undefined) this.db.prepare("INSERT INTO relationships VALUES (?, ?, ?) ON CONFLICT(thread) DO UPDATE SET value=excluded.value WHERE email=excluded.email").run(thread, email, JSON.stringify(value));
      this.audit(at, "message_processed", id, { disposition });
      if (reply) {
        this.db.prepare("UPDATE actions SET status='done' WHERE id=? AND status='pending'").run(reply.action);
        this.audit(at, "action_done", reply.action);
        this.audit(at, "inbox_reply_confirmed", id);
        if (reply.followUp) this.scheduleFollowUp(reply.followUp);
      }
    });
  }

  recordOutcome(order: Outcome, now: number) {
    const at = Date.parse(order.at);
    const email = emailKey(order.email);
    const result = this.db.prepare(
      "INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(reference) DO UPDATE SET status=excluded.status, at=excluded.at, revenue=excluded.revenue, profit=excluded.profit,campaign=COALESCE(excluded.campaign,campaign),sku=COALESCE(excluded.sku,sku),strategy=COALESCE(excluded.strategy,strategy) " +
      "WHERE email=excluded.email AND excluded.at > at AND (status!='refunded' OR excluded.status='refunded')",
    ).run(order.orderReference, order.status, email, at, order.revenueCents, order.contributionCents, order.campaignId ?? null, order.sku ?? null, order.strategy ?? null);
    if (result.changes) this.audit(now, "order_" + order.status, order.id, { revenueCents: order.revenueCents, contributionCents: order.contributionCents });
  }

  learning(): Learning {
    const rows = this.db.prepare(
      "SELECT p.category,p.state, COUNT(*) AS n,SUM(COALESCE(o.profit,0)) AS profit FROM exposure e JOIN prospect p ON p.id=e.prospect " +
      "LEFT JOIN (SELECT o.email,SUM(o.profit) AS profit FROM orders o JOIN exposure e ON e.email=o.email AND o.at>=e.sent_at AND o.campaign=e.campaign GROUP BY o.email) o ON o.email=e.email JOIN actions a ON a.id='brevo-send:' || e.campaign AND a.status='done' GROUP BY p.category,p.state",
    ).all();
    const result: Learning = {};
    for (const row of rows) {
      for (const key of [String(row.category), String(row.state), row.category + "/" + row.state]) {
        const bucket = result[key] ??= { n: 0, profitCents: 0 };
        bucket.n += Number(row.n);
        bucket.profitCents += Number(row.profit);
      }
    }
    return result;
  }

  dailyPerformance(start: number, end: number) {
    const row = this.db.prepare("SELECT COUNT(*) FILTER(WHERE status='fulfilled') AS orders, SUM(revenue) AS revenue, SUM(profit) AS profit FROM orders WHERE at>=? AND at<?").get(start, end);
    const actions = (event: string) => Number(this.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE event=? AND at>=? AND at<?").get(event, start, end)?.n ?? 0);
    return { fulfilledOrders: Number(row?.orders ?? 0), revenueCents: Number(row?.revenue ?? 0), contributionCents: Number(row?.profit ?? 0),
      replies: actions("inbox_reply_confirmed"), campaignsDispatched: actions("campaign_dispatched"), campaignImports: actions("campaign_contact_enrolled"), retries: actions("lane_retry"),
      escalations: Number(this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE at>=? AND at<? AND disposition LIKE 'escalate:%'").get(start, end)?.n ?? 0) };
  }

  preferredProducts() {
    return this.db.prepare("SELECT sku FROM orders WHERE sku IS NOT NULL GROUP BY sku HAVING COUNT(*)>=5 AND SUM(profit)>0 ORDER BY SUM(profit)*1.0/(COUNT(*)+12) DESC,sku LIMIT 16").all().map((row) => String(row.sku));
  }

  feedback() {
    const by = (column: "campaign" | "sku" | "strategy") => this.db.prepare("SELECT " + column + " AS segment, COUNT(*) FILTER(WHERE status='fulfilled') AS fulfilled, SUM(revenue) AS revenueCents, SUM(profit) AS contributionCents FROM orders WHERE " + column + " IS NOT NULL GROUP BY " + column + " ORDER BY contributionCents DESC LIMIT 30").all();
    return { campaigns: by("campaign"), products: by("sku"), strategies: by("strategy") };
  }

  performance() {
    const row = this.db.prepare("SELECT COUNT(*) FILTER(WHERE status='fulfilled') AS orders, SUM(revenue) AS revenue, SUM(profit) AS profit FROM orders").get();
    return {
      qualifiedLifetime: this.prospectCount(),
      contactsExposed: Number(this.db.prepare("SELECT COUNT(*) AS n FROM exposure").get()?.n ?? 0),
      fulfilledOrders: Number(row?.orders ?? 0),
      revenueCents: Number(row?.revenue ?? 0),
      contributionCents: Number(row?.profit ?? 0),
      escalations: Number(this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE disposition LIKE 'escalate:%'").get()?.n ?? 0),
    };
  }

  suggestedSegment(): Segment | undefined {
    const candidates = this.db.prepare(
      "SELECT p.category, COUNT(DISTINCT e.email) AS n, SUM(COALESCE(o.profit,0))*1.0/(COUNT(DISTINCT e.email)+12) AS adjusted " +
      "FROM exposure e JOIN prospect p ON p.id=e.prospect LEFT JOIN (SELECT o.email,SUM(o.profit) AS profit FROM orders o JOIN exposure e ON e.email=o.email AND o.at>=e.sent_at AND o.campaign=e.campaign GROUP BY o.email) o ON o.email=e.email JOIN actions a ON a.id='brevo-send:' || e.campaign AND a.status='done' " +
      "GROUP BY p.category HAVING n>=10 AND adjusted>0 ORDER BY adjusted DESC, p.category LIMIT 1",
    ).get();
    return candidates?.category as Segment | undefined;
  }
}

