import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import type { EngineeringJob, EngineeringStatus, EngineeringUsage, NewEngineeringJob } from "./types.ts";

export interface EngineeringClaim {
  job: EngineeringJob;
  token: string;
}

export type EngineeringSummary = Pick<EngineeringJob, "id" | "status" | "stage" | "attempts" | "calls" | "error">;

export interface EngineeringStore {
  add(input: NewEngineeringJob): EngineeringJob;
  get(id: string): EngineeringJob | undefined;
  list(): EngineeringSummary[];
  lessons(projectKey: string, excludeId: string): NonNullable<EngineeringJob["lesson"]>[];
  claim(leaseMs: number, id?: string): EngineeringClaim | undefined;
  renew(id: string, token: string, leaseMs: number): boolean;
  /** A reservation consumes one call before the request. Responses add the reported usage to that reservation. */
  charge(id: string, token: string, usage?: EngineeringUsage): EngineeringJob | undefined;
  checkpoint(id: string, token: string, job: EngineeringJob): boolean;
  release(id: string, token: string): boolean;
  control(id: string, action: "pause" | "resume" | "cancel"): EngineeringJob | undefined;
  close(): void;
}

type Row = Record<string, SQLOutputValue>;

function decode(row: Row): EngineeringJob {
  return JSON.parse(row.payload as string) as EngineeringJob;
}

const HELD = "id = :id AND lease_token = :token AND lease_expires > engineering_now() AND lease_revoked = 0 AND status = 'queued'";

export function createEngineeringStore(file: string, now: () => number = Date.now): EngineeringStore {
  let connection: DatabaseSync | undefined;
  let closed = false;

  function db(): DatabaseSync {
    if (closed) throw new Error("Engineering store is closed.");
    if (connection) return connection;
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const opened = new DatabaseSync(file);
    try {
      // Evaluate lease deadlines after acquiring the write lock, including when SQLite had to wait for it.
      opened.function("engineering_now", () => now());
      opened.exec(`
        PRAGMA busy_timeout = 3000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS engineering_jobs (
          id TEXT PRIMARY KEY,
          payload TEXT NOT NULL CHECK (json_valid(payload)),
          status TEXT GENERATED ALWAYS AS (json_extract(payload, '$.status')) STORED NOT NULL,
          next_run_at INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.nextRunAt')) STORED NOT NULL,
          created_at INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.createdAt')) STORED NOT NULL,
          lease_token TEXT,
          lease_expires INTEGER,
          lease_revoked INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE INDEX IF NOT EXISTS engineering_jobs_due ON engineering_jobs (status, next_run_at, created_at, id);
      `);
    } catch (error) {
      opened.close();
      throw error;
    }
    connection = opened;
    return opened;
  }

  return {
    add(input) {
      const at = now();
      const job: EngineeringJob = {
        ...structuredClone(input),
        id: `eng_${randomUUID()}`,
        status: "queued",
        stage: "understand",
        createdAt: at,
        updatedAt: at,
        nextRunAt: at,
        attempts: 0,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        requirements: [],
        assumptions: [],
        risks: [],
        research: [],
        planRevisions: 0,
        planFeedback: [],
        completedMilestones: [],
        modifiedFiles: [],
        notes: [],
        checksRun: [],
        findings: [],
        repairs: 0,
        failures: 0,
      };
      db().prepare("INSERT INTO engineering_jobs (id, payload) VALUES (?, ?)").run(job.id, JSON.stringify(job));
      return job;
    },

    get(id) {
      const row = db().prepare("SELECT payload FROM engineering_jobs WHERE id = ?").get(id);
      return row && decode(row);
    },

    list() {
      return db().prepare(`
        SELECT id, status,
          json_extract(payload, '$.stage') AS stage, json_extract(payload, '$.attempts') AS attempts,
          json_extract(payload, '$.calls') AS calls, json_extract(payload, '$.error') AS error
        FROM engineering_jobs ORDER BY created_at DESC, id
      `).all().map((row) => ({
        id: row.id as string,
        status: row.status as EngineeringSummary["status"],
        stage: row.stage as EngineeringSummary["stage"],
        attempts: row.attempts as number,
        calls: row.calls as number,
        ...(typeof row.error === "string" ? { error: row.error } : {}),
      }));
    },

    lessons(projectKey, excludeId) {
      return db().prepare(`
        SELECT json_extract(payload, '$.lesson') AS lesson FROM engineering_jobs
        WHERE status = 'done' AND id <> ? AND json_extract(payload, '$.projectKey') = ?
          AND json_type(payload, '$.lesson') = 'object' AND json_type(payload, '$.verifiedSnapshot') = 'text'
        ORDER BY json_extract(payload, '$.updatedAt') DESC, id LIMIT 3
      `).all(excludeId, projectKey).map(({ lesson }) => JSON.parse(lesson as string) as NonNullable<EngineeringJob["lesson"]>);
    },

    claim(leaseMs, id) {
      const token = randomUUID();
      const row = db().prepare(`
        UPDATE engineering_jobs
        SET lease_token = :token, lease_expires = engineering_now() + :duration, lease_revoked = 0,
            payload = json_set(payload, '$.attempts', json_extract(payload, '$.attempts') + 1, '$.updatedAt', engineering_now())
        WHERE id = (
          SELECT id FROM engineering_jobs
          WHERE status = 'queued' AND next_run_at <= engineering_now() AND (lease_token IS NULL OR lease_expires <= engineering_now())
            AND (:id IS NULL OR id = :id)
          ORDER BY next_run_at, created_at, id LIMIT 1
        )
        RETURNING payload
      `).get({ token, duration: leaseMs, id: id ?? null });
      return row && { job: decode(row), token };
    },

    renew(id, token, leaseMs) {
      const result = db().prepare(`UPDATE engineering_jobs SET lease_expires = engineering_now() + :duration WHERE ${HELD}`)
        .run({ id, token, duration: leaseMs });
      return result.changes === 1;
    },

    charge(id, token, usage) {
      if (usage && (!Number.isSafeInteger(usage.inputTokens) || usage.inputTokens < 0 ||
          !Number.isSafeInteger(usage.outputTokens) || usage.outputTokens < 0 ||
          !Number.isFinite(usage.costUsd ?? 0) || (usage.costUsd ?? 0) < 0)) {
        throw new RangeError("Engineering usage must contain nonnegative token counts and cost.");
      }
      const row = usage
        ? db().prepare(`
            UPDATE engineering_jobs SET payload = json_set(payload,
              '$.inputTokens', json_extract(payload, '$.inputTokens') + :input,
              '$.outputTokens', json_extract(payload, '$.outputTokens') + :output,
              '$.costUsd', json_extract(payload, '$.costUsd') + :cost)
            WHERE ${HELD} RETURNING payload
          `).get({ id, token, input: usage.inputTokens, output: usage.outputTokens, cost: usage.costUsd ?? 0 })
        : db().prepare(`
            UPDATE engineering_jobs SET payload = json_set(payload, '$.calls', json_extract(payload, '$.calls') + 1)
            WHERE ${HELD}
              AND json_extract(payload, '$.deadlineAt') > engineering_now()
              AND json_extract(payload, '$.calls') < json_extract(payload, '$.maxCalls')
              AND json_extract(payload, '$.inputTokens') + json_extract(payload, '$.outputTokens') < json_extract(payload, '$.maxTokens')
              AND (json_extract(payload, '$.costUsd') < json_extract(payload, '$.maxCostUsd') OR
                   (json_extract(payload, '$.costUsd') = 0 AND json_extract(payload, '$.maxCostUsd') = 0))
            RETURNING payload
          `).get({ id, token });
      return row && decode(row);
    },

    checkpoint(id, token, job) {
      if (job.id !== id) return false;
      const result = db().prepare(`
        UPDATE engineering_jobs
        SET lease_token = NULL, lease_expires = NULL, lease_revoked = 0,
            payload = json_set(:checkpoint, '$.updatedAt', engineering_now(),
              '$.attempts', json_extract(payload, '$.attempts'),
              '$.calls', json_extract(payload, '$.calls'),
              '$.inputTokens', json_extract(payload, '$.inputTokens'),
              '$.outputTokens', json_extract(payload, '$.outputTokens'),
              '$.costUsd', json_extract(payload, '$.costUsd'))
        WHERE ${HELD}
      `).run({ id, token, checkpoint: JSON.stringify(job) });
      return result.changes === 1;
    },

    release(id, token) {
      const result = db().prepare(`
        UPDATE engineering_jobs SET lease_token = NULL, lease_expires = NULL, lease_revoked = 0
        WHERE id = ? AND lease_token = ?
      `).run(id, token);
      return result.changes === 1;
    },

    control(id, action) {
      const at = now();
      const status: EngineeringStatus = action === "pause" ? "paused" : action === "cancel" ? "cancelled" : "queued";
      // A paused or cancelled worker cannot commit or renew. Keep its lease until it exits or times out.
      const row = db().prepare(`
        UPDATE engineering_jobs
        SET lease_revoked = 1, payload = json_set(payload, '$.status', :status, '$.updatedAt', :at, '$.nextRunAt', :at)
        WHERE id = :id AND (
          (:status = 'paused' AND status = 'queued') OR
          (:status = 'queued' AND status IN ('paused', 'blocked')) OR
          (:status = 'cancelled' AND status IN ('queued', 'paused', 'blocked'))
        )
        RETURNING payload
      `).get({ id, status, at });
      return row && decode(row);
    },

    close() {
      connection?.close();
      closed = true;
      connection = undefined;
    },
  };
}
