// Durable background jobs for public accounts (ADR-0096), in the accounts database so a deleted account's jobs go
// with it. No process per user: workers claim jobs only when there is work.
// - Fair: among accounts with due work, the one served longest ago goes first (after priority).
// - Limits: at most `global` running jobs, at most `perAccount` per account.
// - Leases: a claimed job carries a lease token and expiry; heartbeats extend it; only the holder can finish it.
//   A lease that runs out (worker crash, server restart) puts the job back, or into the dead letters after
//   maxAttempts. Finishing twice is harmless.
// - Idempotency: (account, key) is unique; enqueueing the same key returns the existing job.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { seal, subkey, unseal } from "./seal.ts";
import { immediate } from "./sqlite-tx.ts";

export type JobStatus = "queued" | "running" | "done" | "dead" | "cancelled";
export interface Job<P = unknown> { id: string; account: string; kind: string; payload: P; attempts: number; lease: string; leaseUntil: number }
export interface JobView { id: string; kind: string; status: JobStatus; attempts: number; created: number; updated: number; error?: string }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL, key TEXT,
  payload TEXT NOT NULL, result TEXT, priority INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL, run_at INTEGER NOT NULL, lease TEXT, lease_until INTEGER, error TEXT,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (account, key));
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, run_at);
CREATE INDEX IF NOT EXISTS jobs_account ON jobs(account, status);
CREATE TABLE IF NOT EXISTS job_fairness (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, served INTEGER NOT NULL);
`;

export class JobQueue {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly now: () => number;
  readonly limits: { global: number; perAccount: number; leaseMs: number; queuedPerAccount: number };

  constructor(db: DatabaseSync, key: Buffer, o: { global?: number; perAccount?: number; leaseMs?: number; queuedPerAccount?: number; now?: () => number } = {}) {
    this.db = db;
    this.key = subkey(key, "jobs");
    this.now = o.now ?? Date.now;
    this.limits = { global: o.global ?? 4, perAccount: o.perAccount ?? 1, leaseMs: o.leaseMs ?? 60_000, queuedPerAccount: o.queuedPerAccount ?? 20 };
    db.exec(SCHEMA);
  }

  private tx<T>(work: () => T): T { return immediate(this.db, work); }

  enqueue(account: string, kind: string, payload: unknown, o: { key?: string; priority?: number; runAt?: number; maxAttempts?: number } = {}): string {
    return this.tx(() => {
      if (o.key) {
        const prior = this.db.prepare("SELECT id FROM jobs WHERE account = ? AND key = ?").get(account, o.key);
        if (prior) return String(prior.id);
      }
      // Counted per kind: a year of reminders must not block background tasks, nor the reverse (review of PR 103).
      const waiting = Number(this.db.prepare("SELECT COUNT(*) n FROM jobs WHERE account = ? AND kind = ? AND status IN ('queued','running')").get(account, kind)!.n);
      if (waiting >= this.limits.queuedPerAccount) throw new Error(`You have ${waiting} ${kind === "reminder" ? "reminders" : "tasks"} waiting, the limit. Wait for some to finish or cancel one.`);
      const id = randomUUID();
      const now = this.now();
      this.db.prepare(`INSERT INTO jobs (id, account, kind, key, payload, priority, status, max_attempts, run_at, created, updated)
        VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`).run(id, account, kind, o.key ?? null, seal(this.key, payload, `job:${account}:${id}`),
        Math.max(-10, Math.min(10, o.priority ?? 0)), Math.max(1, o.maxAttempts ?? 3), o.runAt ?? now, now, now);
      return id;
    });
  }

  /** Expired leases go back to the queue, or to the dead letters when attempts are used up. */
  recover(): number {
    const now = this.now();
    return this.tx(() => {
      const dead = this.db.prepare("UPDATE jobs SET status = 'dead', lease = NULL, error = 'lease expired too often', updated = ? WHERE status = 'running' AND lease_until <= ? AND attempts >= max_attempts").run(now, now).changes;
      const back = this.db.prepare("UPDATE jobs SET status = 'queued', lease = NULL, updated = ? WHERE status = 'running' AND lease_until <= ?").run(now, now).changes;
      return Number(dead) + Number(back);
    });
  }

  /**
   * The next job by priority and fairness, within the running limits; undefined when there is none or no room.
   * `kinds` keeps a worker to the jobs it knows how to finish (the web worker and the iMessage worker share the queue
   * and its limits, but a reply must go back the way its message came). `beside`: running jobs of these kinds do not hold
   * back the account's next one, so a due reminder does not wait minutes for a step of a longer job (ADR-0345).
   */
  claim<P = unknown>(kinds?: readonly string[], beside: readonly string[] = []): Job<P> | undefined {
    this.recover();
    const now = this.now();
    return this.tx(() => {
      const running = Number(this.db.prepare("SELECT COUNT(*) n FROM jobs WHERE status = 'running'").get()!.n);
      if (running >= this.limits.global) return undefined;
      if (kinds && !kinds.length) return undefined;
      const only = kinds ? ` AND j.kind IN (${kinds.map(() => "?").join(", ")})` : "";
      const aside = beside.length ? ` AND r.kind NOT IN (${beside.map(() => "?").join(", ")})` : "";
      const row = this.db.prepare(`SELECT j.* FROM jobs j LEFT JOIN job_fairness f ON f.account = j.account
        WHERE j.status = 'queued' AND j.run_at <= ?${only}
          AND (SELECT COUNT(*) FROM jobs r WHERE r.account = j.account AND r.status = 'running'${aside}) < ?
        ORDER BY j.priority DESC, COALESCE(f.served, 0) ASC, j.run_at ASC LIMIT 1`).get(now, ...(kinds ?? []), ...beside, this.limits.perAccount);
      if (!row) return undefined;
      const lease = randomUUID();
      const leaseUntil = now + this.limits.leaseMs;
      this.db.prepare("UPDATE jobs SET status = 'running', lease = ?, lease_until = ?, attempts = attempts + 1, updated = ? WHERE id = ?").run(lease, leaseUntil, now, row.id as string);
      this.db.prepare("INSERT INTO job_fairness VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET served = excluded.served").run(row.account as string, now);
      const account = String(row.account), id = String(row.id);
      return { id, account, kind: String(row.kind), payload: unseal<P>(this.key, String(row.payload), `job:${account}:${id}`), attempts: Number(row.attempts) + 1, lease, leaseUntil };
    });
  }

  /** A job's state without its content (the iMessage outbox waits on it); undefined once it is gone. */
  status(account: string, id: string): JobStatus | undefined {
    const r = this.db.prepare("SELECT status FROM jobs WHERE id = ? AND account = ?").get(id, account);
    return r ? String(r.status) as JobStatus : undefined;
  }

  heartbeat(job: Job): boolean {
    const until = this.now() + this.limits.leaseMs;
    const ok = this.db.prepare("UPDATE jobs SET lease_until = ?, updated = ? WHERE id = ? AND lease = ? AND status = 'running'").run(until, this.now(), job.id, job.lease).changes === 1;
    if (ok) job.leaseUntil = until;
    return ok;
  }

  complete(job: Job, result?: unknown): boolean {
    return this.db.prepare("UPDATE jobs SET status = 'done', lease = NULL, result = ?, updated = ? WHERE id = ? AND lease = ? AND status = 'running'")
      .run(result === undefined ? null : seal(this.key, result, `job-result:${job.account}:${job.id}`), this.now(), job.id, job.lease).changes === 1;
  }

  /** A failure: retried later with backoff, or dead after maxAttempts. The error text is stored without user content. */
  fail(job: Job, error: string, retryInMs?: number): boolean {
    const now = this.now();
    return this.db.prepare(`UPDATE jobs SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END,
      run_at = ?, lease = NULL, error = ?, updated = ? WHERE id = ? AND lease = ? AND status = 'running'`)
      .run(now + (retryInMs ?? 2_000 * 2 ** Math.min(job.attempts, 8)), error.slice(0, 300), now, job.id, job.lease).changes === 1;
  }

  /** The account's own cancel; a running job is told through isCancelled(). */
  cancel(account: string, id: string): boolean {
    return this.db.prepare("UPDATE jobs SET status = 'cancelled', lease = NULL, updated = ? WHERE id = ? AND account = ? AND status IN ('queued','running')").run(this.now(), id, account).changes === 1;
  }

  /** The account's own waiting job gets another time (a reminder that is moved); it stays the same job. */
  move(account: string, id: string, runAt: number): boolean {
    return this.db.prepare("UPDATE jobs SET run_at = ?, attempts = 0, updated = ? WHERE id = ? AND account = ? AND status = 'queued'").run(runAt, this.now(), id, account).changes === 1;
  }

  /** Jobs of one kind that were done since then, with when that was, newest first (reminders that came). */
  recent<P = unknown>(account: string, kind: string, since: number, limit = 40): { id: string; at: number; payload: P }[] {
    return this.db.prepare("SELECT id, updated, payload FROM jobs WHERE account = ? AND kind = ? AND status = 'done' AND updated >= ? ORDER BY updated DESC LIMIT ?").all(account, kind, since, Math.min(limit, 200))
      .map((r) => ({ id: String(r.id), at: Number(r.updated), payload: unseal<P>(this.key, String(r.payload), `job:${account}:${String(r.id)}`) }));
  }

  isCancelled(job: Job): boolean {
    return this.db.prepare("SELECT status FROM jobs WHERE id = ?").get(job.id)?.status === "cancelled";
  }

  /** The operator's stop for a runaway job: no content is read. */
  stop(id: string): boolean {
    return this.db.prepare("UPDATE jobs SET status = 'cancelled', lease = NULL, error = 'stopped by operator', updated = ? WHERE id = ? AND status IN ('queued','running')").run(this.now(), id).changes === 1;
  }

  /** The user's retry of a dead job: within the waiting limit, and at most three times. */
  retryDead(account: string, id: string): boolean {
    return this.tx(() => {
      const waiting = Number(this.db.prepare("SELECT COUNT(*) n FROM jobs WHERE account = ? AND status IN ('queued','running')").get(account)!.n);
      if (waiting >= this.limits.queuedPerAccount) return false;
      return this.db.prepare(`UPDATE jobs SET status = 'queued', attempts = 0, max_attempts = max_attempts + 1, run_at = ?, updated = ?
        WHERE id = ? AND account = ? AND status = 'dead' AND max_attempts < 6`).run(this.now(), this.now(), id, account).changes === 1;
    });
  }

  list(account: string, limit = 50): JobView[] {
    return this.db.prepare("SELECT id, kind, status, attempts, created, updated, error FROM jobs WHERE account = ? ORDER BY created DESC LIMIT ?").all(account, Math.min(limit, 200))
      .map((r) => ({ id: String(r.id), kind: String(r.kind), status: String(r.status) as JobStatus, attempts: Number(r.attempts), created: Number(r.created), updated: Number(r.updated), ...(r.error ? { error: String(r.error) } : {}) }));
  }

  /** The account's own waiting jobs of one kind, with their payloads (its reminders), soonest first. */
  waiting<P = unknown>(account: string, kind: string, limit = 50): { id: string; runAt: number; payload: P }[] {
    return this.db.prepare("SELECT id, run_at, payload FROM jobs WHERE account = ? AND kind = ? AND status = 'queued' ORDER BY run_at LIMIT ?").all(account, kind, Math.min(limit, 200))
      .map((r) => ({ id: String(r.id), runAt: Number(r.run_at), payload: unseal<P>(this.key, String(r.payload), `job:${account}:${String(r.id)}`) }));
  }

  result<R = unknown>(account: string, id: string): R | undefined {
    const r = this.db.prepare("SELECT result FROM jobs WHERE id = ? AND account = ? AND status = 'done'").get(id, account);
    return r?.result ? unseal<R>(this.key, String(r.result), `job-result:${account}:${id}`) : undefined;
  }

  counts(): Record<JobStatus, number> {
    const out: Record<JobStatus, number> = { queued: 0, running: 0, done: 0, dead: 0, cancelled: 0 };
    for (const r of this.db.prepare("SELECT status, COUNT(*) n FROM jobs GROUP BY status").all()) out[String(r.status) as JobStatus] = Number(r.n);
    return out;
  }

  /** Finished jobs older than the retention are removed (their results with them). */
  prune(retentionMs = 30 * 86_400_000): number {
    return Number(this.db.prepare("DELETE FROM jobs WHERE status IN ('done','cancelled','dead') AND updated < ?").run(this.now() - retentionMs).changes);
  }
}
