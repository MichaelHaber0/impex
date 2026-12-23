// The iMessage outbound ledger (ADR-0145). Every reply part is written here before Photon is called, with a key derived
// from what it answers, so a retry after a crash, a timeout or an unknown outcome resends the SAME request (Photon
// returns the first send for a repeated Idempotency-Key for at least 24 hours) and never runs the task again.
// States follow only what Photon reports; nothing is called "delivered" unless Photon said so.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { hideCode } from "../iphone/jobs.ts";

export type DeliveryState =
  /** Written, not yet handed to Photon. */
  | "queued"
  /** Handed to Photon; no answer recorded yet (a crash here is retried with the same key). */
  | "submitted"
  /** Photon's own states for a send. "dispatched" and "accepted" do not confirm delivery. */
  | "dispatched" | "accepted" | "delivered"
  /** The person's phone reported it read (a read receipt; only when they have read receipts on). */
  | "read"
  | "failed"
  /** Photon's answer could not be learned; retried with the same key while that is safe, then left as unknown. */
  | "unknown"
  /** Stopped by the owner before it was handed to Photon. */
  | "cancelled";

/** `replyTo` is not content: it becomes the send's parentMessageId (a native inline reply), and is part of the key. */
export type OutboundContent =
  | { type: "text"; format: "plain"; text: string; replyTo?: string }
  | { type: "attachment" | "voice"; attachmentId: string; replyTo?: string };

export interface OutboxRow {
  key: string;
  chat: string;
  origin: string;
  part: number;
  state: DeliveryState;
  attempts: number;
  providerId?: string;
  failure?: string;
  createdAt: number;
  updatedAt: number;
  content?: OutboundContent;
}

/** What one Photon send attempt returned, reduced to what the ledger needs. */
export type SubmitResult = { status: string; id?: string; failureCode?: string };
export type Submit = (content: OutboundContent, idempotencyKey: string) => Promise<SubmitResult>;

const SETTLED = new Set<DeliveryState>(["dispatched", "accepted", "delivered", "read", "failed", "cancelled"]);
const RANK: Record<DeliveryState, number> = { queued: 0, submitted: 1, unknown: 1, dispatched: 2, accepted: 3, delivered: 4, read: 5, failed: 4, cancelled: 4 };
/** Photon keeps a key's outcome for at least 24 hours; stop resending well before that. */
export const REPLAY_WINDOW_MS = 12 * 60 * 60_000;
export const MAX_ATTEMPTS = 5;
const RETENTION_MS = 30 * 24 * 60 * 60_000;
const PRUNE_EVERY_MS = 10 * 60_000;

/**
 * A stable key for one reply part: what it answers (`origin`: an inbound message, a scheduled job, a notice), which
 * part, and a hash of the content. Printable ASCII, 70 characters, as Photon requires (1..255, no whitespace).
 */
export function outboxKey(origin: string, part: number, content: OutboundContent): string {
  return "impex-" + createHash("sha256").update(JSON.stringify([origin, part, content])).digest("hex");
}

/** HTTP answers after which Photon did not run the operation and will not on a retry with the same request. */
function definitelyRejected(status: number): boolean {
  return status === 400 || status === 401 || status === 402 || status === 403 || status === 404 || status === 413 || status === 422;
}

/** Classifies a thrown send error: "failed" when Photon refused before running it, otherwise "unknown". */
export function classifySendError(error: unknown): "failed" | "unknown" {
  if ((error as { refused?: unknown } | null)?.refused === true) return "failed"; // IMPEX's own gate: nothing was sent
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== "number" || status < 400) return "unknown"; // network, timeout, undecodable 2xx
  return definitelyRejected(status) ? "failed" : "unknown"; // 408, 409 in progress, 429, 5xx: same key later
}

function stateFor(result: SubmitResult): DeliveryState {
  if (result.failureCode === "message_submission_unknown") return "unknown";
  if (result.status === "dispatched" || result.status === "accepted" || result.status === "delivered" || result.status === "failed") return result.status;
  return "unknown";
}

/**
 * `source` is the ledger's file, opened for each call (the owner's line: other processes read it too), or a connection the
 * caller keeps open and closes itself (the public line, where opening the file for each step cost more than the work:
 * E-1169). `maxAttempts`: how often one part may be handed to Photon before it is left as unknown.
 */
export function createPhotonOutbox(source: string | DatabaseSync, now: () => number = Date.now, limits: { maxAttempts?: number } = {}) {
  const maxAttempts = limits.maxAttempts ?? MAX_ATTEMPTS;
  let pruned = -Infinity;
  function prepare(db: DatabaseSync) {
    db.exec(`
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS photon_outbox (
        key TEXT PRIMARY KEY, chat TEXT NOT NULL, origin TEXT NOT NULL, part INTEGER NOT NULL,
        content TEXT, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        provider_id TEXT, failure TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS photon_outbox_chat ON photon_outbox(chat, state);
      CREATE INDEX IF NOT EXISTS photon_outbox_state ON photon_outbox(state, created_at);
      CREATE INDEX IF NOT EXISTS photon_outbox_provider ON photon_outbox(provider_id);
    `);
    // Older files have no preview column (it keeps a short note of what was sent, so a reply to it can be understood).
    const columns = db.prepare("PRAGMA table_info(photon_outbox)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "preview")) db.exec("ALTER TABLE photon_outbox ADD COLUMN preview TEXT");
    // E-356: 1 once the owner was told that Photon took this part but never delivered it (told once, never again).
    if (!columns.some((c) => c.name === "told")) db.exec("ALTER TABLE photon_outbox ADD COLUMN told INTEGER NOT NULL DEFAULT 0");
    return db;
  }
  const kept = typeof source === "string" ? undefined : prepare(source);
  function use<T>(fn: (db: DatabaseSync) => T): T {
    if (kept) return fn(kept);
    const db = prepare(new DatabaseSync(source as string));
    try { return fn(db); } finally { db.close(); }
  }
  function toRow(r: Record<string, unknown> | undefined): OutboxRow | undefined {
    if (!r) return;
    return {
      key: String(r.key), chat: String(r.chat), origin: String(r.origin), part: Number(r.part),
      state: r.state as DeliveryState, attempts: Number(r.attempts),
      ...(r.provider_id ? { providerId: String(r.provider_id) } : {}),
      ...(r.failure ? { failure: String(r.failure) } : {}),
      createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
      ...(r.content ? { content: JSON.parse(String(r.content)) as OutboundContent } : {}),
    };
  }
  const get = (key: string) => use((db) => toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined));

  /** Moves a row forward. A state never goes back (a late "accepted" cannot undo "delivered"). Content is dropped once settled. */
  function mark(key: string, state: DeliveryState, extra: { providerId?: string; failure?: string; attempt?: boolean } = {}): OutboxRow | undefined {
    return use((db) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const row = toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined);
        if (!row) { db.exec("COMMIT"); return; }
        const forward = RANK[state] > RANK[row.state] || (RANK[state] === RANK[row.state] && !SETTLED.has(row.state));
        const next = forward ? state : row.state;
        const keepContent = !SETTLED.has(next);
        db.prepare(`UPDATE photon_outbox SET state = ?, attempts = attempts + ?, provider_id = COALESCE(?, provider_id),
          failure = COALESCE(?, failure), updated_at = ?, content = CASE WHEN ? THEN content ELSE NULL END WHERE key = ?`)
          .run(next, extra.attempt ? 1 : 0, extra.providerId ?? null, extra.failure ?? null, now(), keepContent ? 1 : 0, key);
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
      return toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined);
    });
  }

  return {
    get,
    mark,
    now,

    /** Runs several writes as one transaction on a kept connection (all or none); on a file, one after the other. */
    together<T>(fn: () => T): T {
      if (!kept) return fn();
      kept.exec("BEGIN IMMEDIATE");
      try { const out = fn(); kept.exec("COMMIT"); return out; } catch (e) { kept.exec("ROLLBACK"); throw e; }
    },

    /** Writes one reply part before any send. The same origin, part and content always give the same row. */
    enqueue(chat: string, origin: string, part: number, content: OutboundContent, label?: string): OutboxRow {
      const key = outboxKey(origin, part, content);
      const preview = content.type === "text" ? hideCode(content.text.replace(/\s+/g, " ")).trim().slice(0, 300) // shown to the model when he replies to it
        : `[${content.type === "voice" ? "a voice note" : label ? `the file ${label.slice(0, 80)}` : "a file"} IMPEX sent]`;
      return use((db) => {
        const at = now();
        // Old rows go now and then, not on every message: this reads the whole ledger (E-1169).
        if (at - pruned > PRUNE_EVERY_MS || at < pruned) { pruned = at; db.prepare("DELETE FROM photon_outbox WHERE updated_at < ?").run(at - RETENTION_MS); }
        db.prepare(`INSERT OR IGNORE INTO photon_outbox (key, chat, origin, part, content, state, created_at, updated_at, preview)
          VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`).run(key, chat, origin, part, JSON.stringify(content), at, at, preview);
        return toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown>)!;
      });
    },

    /**
     * Sends a row once. A settled row is never sent again. An unknown or interrupted one is resent with the same key
     * while Photon still replays it; after that it stays unknown and is never resent.
     */
    async deliver(key: string, submit: Submit): Promise<DeliveryState> {
      const row = get(key);
      if (!row) throw new Error("No such outbound message.");
      if (SETTLED.has(row.state)) return row.state;
      if (!row.content) return mark(key, "unknown")!.state;
      if (row.attempts >= maxAttempts || now() - row.createdAt > REPLAY_WINDOW_MS) {
        return mark(key, "unknown", { failure: "retry_window_closed" })!.state;
      }
      mark(key, "submitted", { attempt: true });
      let result: SubmitResult;
      try {
        result = await submit(row.content, row.key);
      } catch (error) {
        const state = classifySendError(error);
        const status = (error as { status?: unknown } | null)?.status;
        return mark(key, state, { failure: typeof status === "number" ? "http_" + status : "no_answer" })!.state;
      }
      const state = stateFor(result);
      return mark(key, state, {
        ...(result.id ? { providerId: result.id } : {}),
        ...(result.failureCode ? { failure: result.failureCode } : {}),
      })!.state;
    },

    /** Rows to retry after a restart or an unknown answer: never settled, still inside the replay window, untouched for `minAgeMs` (not mid-send). */
    retryable(minAgeMs = 0): OutboxRow[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE state IN ('queued', 'submitted', 'unknown')
          AND content IS NOT NULL AND attempts < ? AND created_at >= ? AND updated_at <= ? ORDER BY created_at, part`)
        .all(maxAttempts, now() - REPLAY_WINDOW_MS, now() - minAgeMs) as Record<string, unknown>[]).map((r) => toRow(r)!));
    },

    /** One chat's parts that still have to go out, oldest first (the order they were written in). */
    pending(chat: string): OutboxRow[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE chat = ? AND state IN ('queued', 'submitted', 'unknown')
          AND content IS NOT NULL AND attempts < ? AND created_at >= ? ORDER BY rowid`)
        .all(chat, maxAttempts, now() - REPLAY_WINDOW_MS) as Record<string, unknown>[]).map((r) => toRow(r)!));
    },

    /** Rows Photon accepted but has not confirmed, recent enough to look up once more (`limit`: only the newest ones). */
    unconfirmed(maxAgeMs = 10 * 60_000, limit?: number): OutboxRow[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE state IN ('dispatched', 'accepted')
          AND provider_id IS NOT NULL AND created_at >= ? ORDER BY created_at ${limit === undefined ? "" : "DESC"} LIMIT ?`)
        .all(now() - maxAgeMs, limit ?? -1) as Record<string, unknown>[]).map((r) => toRow(r)!));
    },

    /**
     * E-356: parts Photon took (it gave an id) that never reached the phone and the owner has not been told about: still
     * "dispatched"/"accepted" after `afterMs` (the confirm window), or reported "failed" later. Photon's 202 is not delivery.
     */
    undelivered(afterMs = 10 * 60_000, maxAgeMs = 24 * 60 * 60_000): (OutboxRow & { preview: string })[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE told = 0 AND provider_id IS NOT NULL AND created_at >= ?
          AND ((state IN ('dispatched', 'accepted') AND updated_at <= ?) OR state = 'failed') ORDER BY created_at`)
        .all(now() - maxAgeMs, now() - afterMs) as Record<string, unknown>[]).map((r) => ({ ...toRow(r)!, preview: String(r.preview ?? "") })));
    },

    /** The owner was told about this part; it is never listed by `undelivered` again. */
    markTold(key: string): void { use((db) => { db.prepare("UPDATE photon_outbox SET told = 1 WHERE key = ?").run(key); }); },

    /** /stop: parts not yet handed to Photon are cancelled. Anything already submitted cannot be called back. */
    cancelQueued(chat: string): number {
      return use((db) => Number(db.prepare("UPDATE photon_outbox SET state = 'cancelled', content = NULL, updated_at = ? WHERE chat = ? AND state = 'queued'")
        .run(now(), chat).changes));
    },

    /** A read receipt for a message IMPEX sent: that part is read. With `chat`, only when it was sent to that chat. */
    markRead(providerId: string, chat?: string): boolean {
      const row = use((db) => toRow(db.prepare("SELECT * FROM photon_outbox WHERE provider_id = ?").get(providerId) as Record<string, unknown> | undefined));
      if (!row || (chat !== undefined && row.chat !== chat) || row.state === "failed" || row.state === "cancelled") return false;
      return mark(row.key, "read")?.state === "read";
    },

    /** What IMPEX sent as message `providerId` (a short note, kept after the send settles), for a person's reply to it. */
    previewOf(chat: string, providerId: string): string | undefined {
      const row = use((db) => db.prepare("SELECT preview FROM photon_outbox WHERE chat = ? AND provider_id = ?").get(chat, providerId) as { preview?: string | null } | undefined);
      return row?.preview || undefined;
    },

    /** The newest outbound part's state and time, or undefined when nothing was ever sent (E-357). */
    last(): { state: DeliveryState; at: number } | undefined {
      return use((db) => {
        const r = db.prepare("SELECT state, updated_at FROM photon_outbox ORDER BY created_at DESC, part DESC LIMIT 1").get() as { state: string; updated_at: number } | undefined;
        return r ? { state: r.state as DeliveryState, at: Number(r.updated_at) } : undefined;
      });
    },

    /** Counts by state, for status pages and benchmarks (no content). */
    counts(): Record<string, number> {
      return use((db) => Object.fromEntries((db.prepare("SELECT state, COUNT(*) AS n FROM photon_outbox GROUP BY state").all() as { state: string; n: number }[])
        .map((r) => [r.state, Number(r.n)])));
    },
  };
}

export type PhotonOutbox = ReturnType<typeof createPhotonOutbox>;
