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
  /** Stopped by the owner before it was handed to Photon, or taken back and sent once more (failure "sent_again"). */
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
  /** A short code, never text: why it failed, or why Photon cannot say whether it arrived (E-1305). */
  failure?: string;
  createdAt: number;
  updatedAt: number;
  content?: OutboundContent;
  /** A text that may be sent once more if it gets lost ("may"), that Photon was asked to take back ("asked"), or the second copy itself. */
  again?: "may" | "asked" | "second";
}

/** What Photon says about one message, reduced to what the ledger needs. */
export type SubmitResult = { status: string; id?: string; failureCode?: string; acceptanceCode?: string; /** It was taken back. */ deleted?: true };
export type Submit = (content: OutboundContent, idempotencyKey: string) => Promise<SubmitResult>;
/** Seals a note for the row `key`; `open` gives nothing for one it cannot open. */
export interface NoteSeal { seal(note: string, key: string): string; open(sealed: string, key: string): string | undefined }

/**
 * Photon's answer to a send or a look-up as a `SubmitResult`. Codes in lower case: the API writes failures in capitals and
 * acceptance reasons in small letters. The SDK's types (0.10.0) do not know `acceptance` yet.
 */
export function photonResult(message: unknown): SubmitResult {
  const m = (message ?? {}) as { status?: unknown; id?: unknown; failure?: { code?: unknown } | null; acceptance?: { code?: unknown } | null; deletedAt?: unknown };
  const code = (value: unknown) => typeof value === "string" && /^\w{1,80}$/.test(value) ? value.toLowerCase() : undefined;
  const failureCode = code(m.failure?.code), acceptanceCode = code(m.acceptance?.code);
  return { status: String(m.status ?? "unknown"), ...(typeof m.id === "string" ? { id: m.id } : {}), ...(failureCode ? { failureCode } : {}), ...(acceptanceCode ? { acceptanceCode } : {}), ...(m.deletedAt ? { deleted: true } : {}) };
}

const SETTLED = new Set<DeliveryState>(["dispatched", "accepted", "delivered", "read", "failed", "cancelled"]);
const RANK: Record<DeliveryState, number> = { queued: 0, submitted: 1, unknown: 1, dispatched: 2, accepted: 3, delivered: 4, read: 5, failed: 4, cancelled: 4 };
/** Photon keeps a key's outcome for at least 24 hours; stop resending well before that. */
export const REPLAY_WINDOW_MS = 12 * 60 * 60_000;
export const MAX_ATTEMPTS = 5;
const RETENTION_MS = 30 * 24 * 60 * 60_000;
/** Taken by Photon, not known to have arrived, and Photon may still say more: it does not when it cannot confirm this one at all. */
const OPEN = `provider_id IS NOT NULL AND (state = 'dispatched'
  OR (state = 'accepted' AND COALESCE(failure, '') NOT IN ('delivery_confirmation_unavailable', 'delivery_confirmation_not_applicable')))`;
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

/** The ledger's state for what Photon says; "unknown" also when Photon itself does not know whether it was sent. */
export function stateFor(result: SubmitResult): DeliveryState {
  if (result.failureCode === "message_submission_unknown") return "unknown";
  if (result.status === "dispatched" || result.status === "accepted" || result.status === "delivered" || result.status === "failed") return result.status;
  return "unknown";
}

/**
 * `source` is the ledger's file, opened for each call (the owner's line: other processes read it too), or a connection the
 * caller keeps open and closes itself (the public line, where opening the file for each step cost more than the work:
 * E-1169). `maxAttempts`: how often one part may be handed to Photon before it is left as unknown. `notes`: seals the notes of
 * what was sent, which stay for a month; without it they are plain (the owner's own machine).
 */
export function createPhotonOutbox(source: string | DatabaseSync, now: () => number = Date.now, options: { maxAttempts?: number; notes?: NoteSeal } = {}) {
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS, { notes } = options;
  // A version from before `note` reads `preview` only: it finds no note there, not a sealed one.
  const NOTE = notes ? "note" : "preview";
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
    // E-356: when the owner was told that this part may not have arrived (told once, never again); 0 = not told, 1 = told by an
    // older version that kept no time.
    if (!columns.some((c) => c.name === "told")) db.exec("ALTER TABLE photon_outbox ADD COLUMN told INTEGER NOT NULL DEFAULT 0");
    if (!columns.some((c) => c.name === "again")) db.exec("ALTER TABLE photon_outbox ADD COLUMN again TEXT");
    if (notes) {
      if (!columns.some((c) => c.name === "note")) db.exec("ALTER TABLE photon_outbox ADD COLUMN note TEXT");
      const plain = db.prepare("SELECT key, preview FROM photon_outbox WHERE preview IS NOT NULL").all() as { key: string; preview: string }[]; // an older version's
      if (plain.length) {
        const s = db.prepare("UPDATE photon_outbox SET note = ?, preview = NULL WHERE key = ?");
        db.exec("BEGIN IMMEDIATE");
        try { for (const r of plain) s.run(notes.seal(r.preview, r.key), r.key); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
      }
    }
    return db;
  }
  const sealed = (note: string, key: string) => (note && notes ? notes.seal(note, key) : note || null);
  const noteOf = (r: Record<string, unknown>): string => (r[NOTE] ? (notes ? notes.open(String(r[NOTE]), String(r.key)) ?? "" : String(r[NOTE])) : "");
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
      ...(r.again ? { again: r.again as OutboxRow["again"] } : {}),
    };
  }
  const get = (key: string) => use((db) => toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined));

  /** What IMPEX sent as message `providerId` (a short note, kept after the send settles) and when, for a person's reply to it. */
  function quoteOf(chat: string, providerId: string): { said: string; at: number } | undefined {
    const row = use((db) => db.prepare(`SELECT key, created_at, ${NOTE} FROM photon_outbox WHERE chat = ? AND provider_id = ?`).get(chat, providerId)), said = row && noteOf(row);
    return said ? { said, at: Number(row!.created_at) } : undefined;
  }

  /**
   * Moves a row forward. A state never goes back (a late "accepted" cannot undo "delivered"). Content is dropped once settled, or
   * for a text that may be sent once more, as soon as that is no longer possible.
   */
  function mark(key: string, state: DeliveryState, extra: { providerId?: string; failure?: string; attempt?: boolean } = {}): OutboxRow | undefined {
    return use((db) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const row = toRow(db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined);
        if (!row) { db.exec("COMMIT"); return; }
        const forward = RANK[state] > RANK[row.state] || (RANK[state] === RANK[row.state] && !SETTLED.has(row.state));
        const next = forward ? state : row.state;
        const keepContent = !SETTLED.has(next) || row.again === "asked" || (row.again === "may" && (next === "dispatched" || next === "accepted"));
        const failure = extra.failure ?? (forward ? undefined : row.failure); // a reason belongs to the state it came with
        db.prepare(`UPDATE photon_outbox SET state = ?, attempts = attempts + ?, provider_id = COALESCE(?, provider_id),
          failure = ?, updated_at = ?, content = CASE WHEN ? THEN content ELSE NULL END WHERE key = ?`)
          .run(next, extra.attempt ? 1 : 0, extra.providerId ?? null, failure ?? null, now(), keepContent ? 1 : 0, key);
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

    /**
     * Writes one reply part before any send. The same origin, part and content always give the same row. `label` false: no note of what
     * it says is kept. `again`: it may be sent once more.
     */
    enqueue(chat: string, origin: string, part: number, content: OutboundContent, label?: string | false, again = false): OutboxRow {
      const key = outboxKey(origin, part, content);
      const note = label === false ? "" : content.type === "text" ? hideCode(content.text.replace(/\s+/g, " ")).trim().slice(0, 300) // shown to the model when he replies to it
        : `[${content.type === "voice" ? "a voice note" : label ? `the file ${label.slice(0, 80)}` : "a file"} IMPEX sent]`;
      return use((db) => {
        const at = now();
        // Old rows go now and then, not on every message: this reads the whole ledger (E-1169).
        if (at - pruned > PRUNE_EVERY_MS || at < pruned) {
          pruned = at;
          db.prepare("DELETE FROM photon_outbox WHERE updated_at < ?").run(at - RETENTION_MS);
          db.prepare("UPDATE photon_outbox SET content = NULL WHERE content IS NOT NULL AND created_at < ?").run(at - REPLAY_WINDOW_MS); // never sent again
        }
        db.prepare(`INSERT OR IGNORE INTO photon_outbox (key, chat, origin, part, content, state, created_at, updated_at, ${NOTE}, again)
          VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`).run(key, chat, origin, part, JSON.stringify(content), at, at, sealed(note, key), again ? "may" : null);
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
      const failure = result.failureCode ?? result.acceptanceCode;
      return mark(key, stateFor(result), { ...(result.id ? { providerId: result.id } : {}), ...(failure ? { failure } : {}) })!.state;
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

    /** Parts Photon took and may still have news about (also whether one is taken back), newest first. However old: the phone may have been off for days (E-1305). */
    unconfirmed(): OutboxRow[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE (${OPEN}) OR again = 'asked' ORDER BY created_at DESC, part DESC LIMIT 1000`)
        .all() as Record<string, unknown>[]).map((r) => toRow(r)!));
    },

    /**
     * Texts written at least `minAgeMs` ago that nobody confirmed and that may be sent once more, oldest first. None from a chat in
     * which a second copy is not confirmed either and nothing after it: that phone is off, or never confirms anything. And none while
     * a first trial is open: before Photon has shown even once that a text is gone, nobody knows whether it really takes one back.
     */
    lost(minAgeMs: number): OutboxRow[] {
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox AS o WHERE again = 'may' AND content IS NOT NULL AND (${OPEN})
          AND created_at <= ? AND (NOT EXISTS (SELECT 1 FROM photon_outbox WHERE again = 'asked') OR EXISTS (SELECT 1 FROM photon_outbox WHERE failure = 'sent_again'))
          AND NOT EXISTS (SELECT 1 FROM photon_outbox AS c WHERE c.chat = o.chat AND c.again = 'second'
            AND c.state NOT IN ('delivered', 'read', 'failed', 'cancelled') AND c.created_at > COALESCE(
              (SELECT MAX(a.created_at) FROM photon_outbox AS a WHERE a.chat = o.chat AND a.state IN ('delivered', 'read')), 0))
          ORDER BY created_at, part LIMIT 10`).all(now() - minAgeMs) as Record<string, unknown>[]).map((r) => toRow(r)!));
    },

    /** Notes that Photon is now asked (also a second time) to take this text back; false when it was confirmed or is gone. Written first, so a crash in between is noticed. */
    takeBack(key: string): boolean {
      return use((db) => Number(db.prepare(`UPDATE photon_outbox SET again = 'asked', updated_at = ? WHERE key = ? AND again IN ('may', 'asked') AND (${OPEN})`).run(now(), key).changes) === 1);
    },

    /** Photon refused to take this text back: it stays, is never sent again, and its words go. */
    keepFirst(key: string): void {
      use((db) => { db.prepare("UPDATE photon_outbox SET again = NULL, content = NULL WHERE key = ? AND again = 'asked'").run(key); });
    },

    /** The same for texts that are too old to be taken back, and for those that are still there 12 hours after Photon was asked. */
    keepOld(maxAgeMs: number): void {
      use((db) => {
        db.prepare(`UPDATE photon_outbox SET again = NULL, content = NULL WHERE (again = 'may' AND state IN ('dispatched', 'accepted') AND created_at <= ?)
          OR (again = 'asked' AND created_at <= ?)`).run(now() - maxAgeMs, now() - REPLAY_WINDOW_MS);
      });
    },

    /** Photon has taken this text back: that copy is over and a second one is written, both or neither. */
    secondCopy(key: string): OutboxRow | undefined {
      return use((db) => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const found = db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(key) as Record<string, unknown> | undefined, row = toRow(found);
          let second: Record<string, unknown> | undefined;
          if (row?.again === "asked" && row.content) {
            const origin = row.origin + "#2", next = outboxKey(origin, row.part, row.content), at = now();
            db.prepare(`INSERT OR IGNORE INTO photon_outbox (key, chat, origin, part, content, state, created_at, updated_at, ${NOTE}, again)
              SELECT ?, chat, ?, part, content, 'queued', ?, ?, ?, 'second' FROM photon_outbox WHERE key = ?`).run(next, origin, at, at, sealed(noteOf(found!), next), key);
            db.prepare("UPDATE photon_outbox SET state = 'cancelled', failure = 'sent_again', again = NULL, content = NULL, updated_at = ? WHERE key = ?").run(at, key);
            second = db.prepare("SELECT * FROM photon_outbox WHERE key = ?").get(next) as Record<string, unknown> | undefined;
          }
          db.exec("COMMIT");
          return toRow(second);
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      });
    },

    /**
     * Parts that may not have reached the phone and the owner was not told about, oldest first. Failed: after Photon took it, or
     * refused on a later try or as a second copy (a refusal at once is thrown to the sender). Not confirmed: `afterMs` after Photon's last word, or
     * after the last try of a part that is no longer sent again.
     */
    undelivered(afterMs: number, maxAgeMs: number): (OutboxRow & { preview: string })[] {
      const at = now();
      return use((db) => (db.prepare(`SELECT * FROM photon_outbox WHERE told = 0 AND created_at >= ? AND (
          (state = 'failed' AND (provider_id IS NOT NULL OR attempts > 1 OR again = 'second')) OR (updated_at <= ? AND ((${OPEN})
            OR (state IN ('queued', 'submitted', 'unknown') AND (attempts >= ? OR created_at < ?))))
        ) ORDER BY created_at, part`)
        .all(at - maxAgeMs, at - afterMs, maxAttempts, at - REPLAY_WINDOW_MS) as Record<string, unknown>[]).map((r) => ({ ...toRow(r)!, preview: noteOf(r) })));
    },

    /** The owner was told about this part; it is never listed by `undelivered` again. */
    markTold(key: string): void { use((db) => { db.prepare("UPDATE photon_outbox SET told = ? WHERE key = ?").run(now(), key); }); },

    /** When the owner was last told about an undelivered part, and when the newest part known to have arrived was written (never: -Infinity). */
    marks(): { told: number; arrived: number } {
      return use((db) => {
        const r = db.prepare("SELECT MAX(told) AS told, MAX(CASE WHEN state IN ('delivered', 'read') THEN created_at END) AS arrived FROM photon_outbox").get() as { told: number | null; arrived: number | null };
        return { told: r.told || -Infinity, arrived: r.arrived ?? -Infinity };
      });
    },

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

    quoteOf,
    previewOf: (chat: string, providerId: string): string | undefined => quoteOf(chat, providerId)?.said,

    /** The person had something deleted: the notes that say it go too (E-1784). */
    forget(chat: string, says: (note: string) => boolean): void {
      use((db) => {
        for (const r of db.prepare(`SELECT key, ${NOTE} FROM photon_outbox WHERE chat = ? AND ${NOTE} IS NOT NULL`).all(chat)) {
          if (says(noteOf(r))) db.prepare(`UPDATE photon_outbox SET ${NOTE} = NULL WHERE key = ?`).run(String(r.key));
        }
      });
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

    /** The codes of the parts that did not end as delivered, with how many have each, the most frequent first (no content). */
    reasons(): { code: string; n: number }[] {
      return use((db) => (db.prepare(`SELECT failure AS code, COUNT(*) AS n FROM photon_outbox WHERE failure IS NOT NULL AND state NOT IN ('delivered', 'read')
          GROUP BY failure ORDER BY n DESC, code`).all() as { code: string; n: number }[]).map((r) => ({ code: String(r.code), n: Number(r.n) })));
    },
  };
}

export type PhotonOutbox = ReturnType<typeof createPhotonOutbox>;
