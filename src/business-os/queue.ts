// The durable job queue of a business (ADR-0091). Jobs live in the business database, so a restart loses nothing:
// a job a crashed process held comes back when its lease runs out. A job key makes enqueueing idempotent (the
// day's cycle is enqueued once however often the scheduler ticks). Failures retry with exponential backoff up to
// a limit, then the job is dead and shows on the dashboard. External effects inside a job go through the once-only
// actions of BusinessDb, so a retried job never repeats an email that already went out.
import { randomUUID } from "node:crypto";
import { newId, type BusinessDb } from "./db.ts";

export type JobStatus = "queued" | "running" | "done" | "failed" | "dead" | "cancelled";
export interface Job {
  id: string;
  kind: string;
  key?: string;
  payload: Record<string, unknown>;
  runAt: number;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  result?: unknown;
  createdAt: number;
  updatedAt: number;
  leaseToken?: string;
}

/** The job could not run now for a reason that is not a failure (a hold, a stop, outside hours): try again later. */
export class Deferred extends Error {
  readonly untilMs: number;
  constructor(reason: string, untilMs: number) { super(reason); this.untilMs = untilMs; }
}

/** The job must not be retried (a policy refusal, invalid input): it ends as failed at once. */
export class Permanent extends Error {}

const BASE_MS = 30_000;
const MAX_MS = 6 * 3_600_000;
export const backoffMs = (attempts: number): number => Math.min(MAX_MS, BASE_MS * 2 ** Math.max(0, attempts - 1));

const toJob = (r: Record<string, unknown>): Job => ({
  id: String(r.id), kind: String(r.kind), ...(r.key ? { key: String(r.key) } : {}), payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
  runAt: Number(r.run_at), status: String(r.status) as JobStatus, attempts: Number(r.attempts), maxAttempts: Number(r.max_attempts),
  ...(r.last_error ? { lastError: String(r.last_error) } : {}), ...(r.result ? { result: JSON.parse(String(r.result)) as unknown } : {}),
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at), ...(r.lease_token ? { leaseToken: String(r.lease_token) } : {}),
});

export class JobQueue {
  private readonly db: BusinessDb;
  constructor(db: BusinessDb) { this.db = db; }

  /** Adds a job. With a key, a second enqueue of the same key returns the existing job (idempotent), unless a stop
   *  cancelled that one: then it is due again. */
  enqueue(kind: string, payload: Record<string, unknown>, o: { now: number; runAt?: number; key?: string; maxAttempts?: number }): { job: Job; created: boolean } {
    return this.db.transaction(() => {
      if (o.key) {
        const found = this.db.sql.prepare("SELECT * FROM jobs WHERE key = ?").get(o.key);
        if (found && String(found.status) !== "cancelled") return { job: toJob(found), created: false };
        if (found) {
          // Cancelled by a stop that is over now: due again. Anything it already sent is a once-only action.
          this.db.sql.prepare("UPDATE jobs SET status = 'queued', run_at = ?, attempts = 0, last_error = NULL, updated_at = ? WHERE id = ?").run(o.runAt ?? o.now, o.now, String(found.id));
          this.db.audit(o.now, "job_requeued", kind, { id: String(found.id), key: o.key });
          return { job: this.get(String(found.id))!, created: true };
        }
      }
      const id = newId("job");
      this.db.sql.prepare("INSERT INTO jobs (id, kind, key, payload, run_at, status, attempts, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)")
        .run(id, kind, o.key ?? null, JSON.stringify(payload), o.runAt ?? o.now, o.maxAttempts ?? 5, o.now, o.now);
      this.db.audit(o.now, "job_queued", kind, { id, ...(o.key ? { key: o.key } : {}) });
      return { job: this.get(id)!, created: true };
    });
  }

  get(id: string): Job | undefined {
    const r = this.db.sql.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return r ? toJob(r) : undefined;
  }

  byKey(key: string): Job | undefined {
    const r = this.db.sql.prepare("SELECT * FROM jobs WHERE key = ?").get(key);
    return r ? toJob(r) : undefined;
  }

  /** Takes the next due job (or one whose holder's lease ran out, e.g. after a crash) for `leaseMs`. */
  claim(now: number, leaseMs = 10 * 60_000): Job | undefined {
    return this.db.transaction(() => {
      const r = this.db.sql.prepare(
        "SELECT * FROM jobs WHERE (status = 'queued' AND run_at <= ?) OR (status = 'running' AND lease_until <= ?) ORDER BY run_at, created_at LIMIT 1",
      ).get(now, now);
      if (!r) return undefined;
      const token = randomUUID();
      const recovered = String(r.status) === "running";
      this.db.sql.prepare("UPDATE jobs SET status = 'running', lease_token = ?, lease_until = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?")
        .run(token, now + leaseMs, now, String(r.id));
      if (recovered) this.db.audit(now, "job_recovered", String(r.kind), { id: String(r.id) });
      return this.get(String(r.id));
    });
  }

  /** Still the holder of this job's lease (a long job checks before each external step). */
  owns(job: Job, now: number): boolean {
    return Boolean(this.db.sql.prepare("SELECT 1 FROM jobs WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_until > ?").get(job.id, job.leaseToken ?? "", now));
  }

  /** Finishes the job. False when this holder lost the lease (another holder owns it now): nothing changes. */
  complete(job: Job, now: number, result?: unknown): boolean {
    const n = this.db.sql.prepare("UPDATE jobs SET status = 'done', result = ?, lease_token = NULL, lease_until = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND status = 'running' AND lease_token = ?")
      .run(result === undefined ? null : JSON.stringify(result), now, job.id, job.leaseToken ?? "").changes;
    if (n) this.db.audit(now, "job_done", job.kind, { id: job.id });
    return Boolean(n);
  }

  /** A failed attempt: retried after the backoff, or dead after maxAttempts (or at once for a permanent error).
   *  A holder that lost the lease changes nothing and gets undefined. */
  fail(job: Job, now: number, error: unknown): JobStatus | undefined {
    const held = this.db.sql.prepare("SELECT status FROM jobs WHERE id = ? AND status = 'running' AND lease_token = ?").get(job.id, job.leaseToken ?? "");
    if (!held) return undefined;
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    if (error instanceof Deferred) {
      // Not an attempt: the attempt count goes back down.
      this.db.sql.prepare("UPDATE jobs SET status = 'queued', run_at = ?, attempts = MAX(0, attempts - 1), lease_token = NULL, lease_until = NULL, last_error = ?, updated_at = ? WHERE id = ? AND lease_token = ?")
        .run(error.untilMs, message, now, job.id, job.leaseToken ?? "");
      return "queued";
    }
    const permanent = error instanceof Permanent;
    const dead = permanent || job.attempts >= job.maxAttempts;
    const status: JobStatus = dead ? (permanent ? "failed" : "dead") : "queued";
    this.db.sql.prepare("UPDATE jobs SET status = ?, run_at = ?, lease_token = NULL, lease_until = NULL, last_error = ?, updated_at = ? WHERE id = ? AND lease_token = ?")
      .run(status, dead ? job.runAt : now + backoffMs(job.attempts), message, now, job.id, job.leaseToken ?? "");
    this.db.audit(now, dead ? "job_dead" : "job_retry", job.kind, { id: job.id, attempts: job.attempts, error: message.slice(0, 200) });
    return status;
  }

  /** The emergency stop: every job not yet finished is cancelled. Returns how many. */
  cancelPending(now: number, reason: string): number {
    const n = this.db.sql.prepare("UPDATE jobs SET status = 'cancelled', last_error = ?, lease_token = NULL, lease_until = NULL, updated_at = ? WHERE status IN ('queued', 'running')")
      .run(reason.slice(0, 200), now).changes;
    if (n) this.db.audit(now, "jobs_cancelled", reason.slice(0, 100), { count: Number(n) });
    return Number(n);
  }

  list(o: { status?: JobStatus[]; limit?: number } = {}): Job[] {
    const statuses = o.status ?? ["queued", "running", "done", "failed", "dead", "cancelled"];
    const marks = statuses.map(() => "?").join(",");
    return this.db.sql.prepare(`SELECT * FROM jobs WHERE status IN (${marks}) ORDER BY updated_at DESC LIMIT ?`).all(...statuses, o.limit ?? 50).map(toJob);
  }

  upcoming(now: number, limit = 20): Job[] {
    return this.db.sql.prepare("SELECT * FROM jobs WHERE status = 'queued' AND run_at > ? ORDER BY run_at LIMIT ?").all(now, limit).map(toJob);
  }
}
