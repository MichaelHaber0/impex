// One SQLite database per business (ADR-0091): data/businesses/<id>/business.db. A business never opens another's file,
// which is the base of the data isolation; credentials are namespaced the same way (registry.ts). The patterns are the
// ones the Saunders sales ledger proved (src/business/sales-ledger.ts): BEGIN IMMEDIATE transactions, counters that
// reserve atomically across processes, once-only external actions, and an append-only audit.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type ActionStatus = "pending" | "done" | "uncertain" | "cancelled";
export interface AuditRow { seq: number; at: number; event: string; subject: string; detail?: Record<string, unknown> }

const SCHEMA = `
PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
CREATE TABLE IF NOT EXISTS counters (win TEXT NOT NULL, name TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (win, name));
CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, at INTEGER NOT NULL, status TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT UNIQUE, payload TEXT NOT NULL, run_at INTEGER NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL, lease_token TEXT, lease_until INTEGER, last_error TEXT,
  result TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, run_at);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY, email TEXT UNIQUE, phone TEXT, name TEXT, company TEXT, domain TEXT, state TEXT, status TEXT NOT NULL, source TEXT NOT NULL,
  first_seen INTEGER NOT NULL, last_order_at INTEGER, orders_count INTEGER NOT NULL DEFAULT 0, revenue_cents INTEGER NOT NULL DEFAULT 0,
  marketing TEXT NOT NULL, consent_basis TEXT NOT NULL DEFAULT 'none', consent_source TEXT, consent_at INTEGER, preferences TEXT,
  next_follow_up INTEGER, last_contacted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS customers_phone ON customers(phone);
CREATE TABLE IF NOT EXISTS orders (
  ref TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id), at INTEGER NOT NULL, status TEXT NOT NULL, total_cents INTEGER NOT NULL,
  cost_cents INTEGER, items TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id, at);
CREATE TABLE IF NOT EXISTS signups (key TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id), at INTEGER NOT NULL, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS communications (
  id TEXT PRIMARY KEY, customer_id TEXT, email TEXT, at INTEGER NOT NULL, channel TEXT NOT NULL, direction TEXT NOT NULL, kind TEXT NOT NULL,
  subject TEXT, summary TEXT, campaign TEXT, external_id TEXT UNIQUE);
CREATE INDEX IF NOT EXISTS comms_customer ON communications(customer_id, at);
CREATE TABLE IF NOT EXISTS follow_ups (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, due_at INTEGER NOT NULL, kind TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS follow_due ON follow_ups(status, due_at);
CREATE TABLE IF NOT EXISTS prospects (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, name TEXT NOT NULL, website TEXT, domain TEXT, email TEXT, phone TEXT, city TEXT, state TEXT,
  segment TEXT, score INTEGER NOT NULL, source TEXT NOT NULL, verification TEXT NOT NULL, status TEXT NOT NULL, evidence TEXT NOT NULL,
  reason TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS prospects_day ON prospects(day);
CREATE TABLE IF NOT EXISTS identities (key TEXT PRIMARY KEY, owner TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS suppression (key TEXT PRIMARY KEY, reason TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS exposure (email TEXT NOT NULL, template TEXT NOT NULL, campaign TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (email, campaign));
CREATE INDEX IF NOT EXISTS exposure_email ON exposure(email, at);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY, key TEXT UNIQUE, at INTEGER NOT NULL, amount_cents INTEGER NOT NULL, fees_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL, merchant TEXT NOT NULL, recurring INTEGER NOT NULL, status TEXT NOT NULL,
  justification TEXT, note TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memory (
  key TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, evidence TEXT, confidence REAL NOT NULL, verified INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, key TEXT UNIQUE, kind TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL,
  created_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT);
CREATE TABLE IF NOT EXISTS opportunities (
  id TEXT PRIMARY KEY, key TEXT UNIQUE, title TEXT NOT NULL, principle TEXT NOT NULL, action TEXT NOT NULL, expected_profit_cents INTEGER NOT NULL,
  cost_cents INTEGER NOT NULL, risk TEXT NOT NULL, confidence REAL NOT NULL, days_to_result INTEGER NOT NULL, score REAL NOT NULL,
  status TEXT NOT NULL, detail TEXT, result TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
`;

export class BusinessDb {
  readonly sql: DatabaseSync;
  readonly file: string;
  private depth = 0;
  constructor(file: string) {
    this.file = file;
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.sql = new DatabaseSync(file);
    if (file !== ":memory:" && process.platform !== "win32") fs.chmodSync(file, 0o600);
    this.sql.exec(SCHEMA);
  }

  close(): void { try { this.sql.close(); } catch { /* already closed */ } }

  /** All-or-nothing, and serialized against every other connection to the same file (BEGIN IMMEDIATE).
   *  A transaction inside a transaction is part of the outer one: its failure undoes the whole. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try { return fn(); } finally { this.depth--; }
    }
    this.sql.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    try {
      const value = fn();
      this.sql.exec("COMMIT");
      return value;
    } catch (error) {
      try { this.sql.exec("ROLLBACK"); } catch { /* the error that matters is the first one */ }
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  get<T>(key: string): T | undefined {
    const row = this.sql.prepare("SELECT value FROM metadata WHERE key = ?").get(key);
    return row ? (JSON.parse(String(row.value)) as T) : undefined;
  }

  set(key: string, value: unknown): void {
    if (value === undefined) this.sql.prepare("DELETE FROM metadata WHERE key = ?").run(key);
    else this.sql.prepare("INSERT OR REPLACE INTO metadata VALUES (?, ?)").run(key, JSON.stringify(value));
  }

  audit(at: number, event: string, subject: string, detail?: Record<string, unknown>): void {
    this.sql.prepare("INSERT INTO audit(at, event, subject, detail) VALUES (?, ?, ?, ?)").run(at, event, subject.slice(0, 300), detail ? JSON.stringify(detail) : null);
  }

  auditSince(at: number, limit = 500): AuditRow[] {
    return this.sql.prepare("SELECT seq, at, event, subject, detail FROM audit WHERE at >= ? ORDER BY seq DESC LIMIT ?").all(at, limit).map((r) => ({
      seq: Number(r.seq), at: Number(r.at), event: String(r.event), subject: String(r.subject), ...(r.detail ? { detail: JSON.parse(String(r.detail)) as Record<string, unknown> } : {}),
    }));
  }

  /** Adds `units` to a windowed counter only if the total stays within `max`. Atomic across processes. */
  reserve(win: string, name: string, max: number, units = 1): boolean {
    if (units <= 0 || max < units) return false;
    return Boolean(this.sql.prepare(
      "INSERT INTO counters VALUES (?, ?, ?) ON CONFLICT(win, name) DO UPDATE SET used = used + excluded.used WHERE used + excluded.used <= ?",
    ).run(win, name, units, max).changes);
  }

  used(win: string, name: string): number {
    return Number(this.sql.prepare("SELECT used FROM counters WHERE win = ? AND name = ?").get(win, name)?.used ?? 0);
  }

  release(win: string, name: string, units: number): void {
    this.sql.prepare("UPDATE counters SET used = MAX(0, used - ?) WHERE win = ? AND name = ?").run(units, win, name);
  }

  // Once-only external actions. An action is begun (pending) before the provider is called and finished after. A
  // crash or an unclear answer leaves it pending/uncertain, and it is never repeated blindly: it needs reconciling.
  actionStatus(id: string): ActionStatus | undefined {
    const row = this.sql.prepare("SELECT status FROM actions WHERE id = ?").get(id);
    return row ? (String(row.status) as ActionStatus) : undefined;
  }

  beginAction(id: string, now: number, detail?: Record<string, unknown>): boolean {
    return Boolean(this.sql.prepare("INSERT OR IGNORE INTO actions VALUES (?, ?, 'pending', ?)").run(id, now, detail ? JSON.stringify(detail) : null).changes);
  }

  finishAction(id: string, status: Exclude<ActionStatus, "pending">, now: number): void {
    this.sql.prepare("UPDATE actions SET status = ?, at = ? WHERE id = ?").run(status, now, id);
    this.audit(now, `action_${status}`, id);
  }

  /** An action that is known not to have reached anyone (never sent, or the provider says so) may be begun again. */
  clearAction(id: string, now: number): void {
    const n = this.sql.prepare("DELETE FROM actions WHERE id = ? AND status <> 'done'").run(id).changes;
    if (n) this.audit(now, "action_cleared", id);
  }

  actionDetail<T>(id: string): T | undefined {
    const row = this.sql.prepare("SELECT detail FROM actions WHERE id = ?").get(id);
    return row?.detail ? (JSON.parse(String(row.detail)) as T) : undefined;
  }

  setActionDetail(id: string, detail: Record<string, unknown>): void {
    this.sql.prepare("UPDATE actions SET detail = ? WHERE id = ?").run(JSON.stringify(detail), id);
  }

  openActions(): Array<{ id: string; at: number; status: ActionStatus }> {
    return this.sql.prepare("SELECT id, at, status FROM actions WHERE status IN ('pending', 'uncertain') ORDER BY at").all()
      .map((r) => ({ id: String(r.id), at: Number(r.at), status: String(r.status) as ActionStatus }));
  }

  /** A consistent copy of the database (WAL included) for backups. */
  backup(to: string): void {
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    if (fs.existsSync(to)) fs.rmSync(to);
    this.sql.prepare("VACUUM INTO ?").run(to);
  }
}

export const newId = (prefix: string): string => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
