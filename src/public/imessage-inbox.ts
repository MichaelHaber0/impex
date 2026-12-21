// The public iMessage line's inbox (ADR-0305): the same tables as the owner's line (src/photon/receipts.ts), on the one
// connection the conversation layer keeps open, with one difference: a message stays in the inbox until its answer is
// written to the outbound ledger, and is marked started only when a turn really begins. So a run that was killed is
// exact about what it leaves behind: messages it had not started are answered by the next run, and only the ones a turn
// had begun with are reported to the person, never run twice (E-1164).
import type { DatabaseSync } from "node:sqlite";
import { RECEIPT_TABLES, RETENTION_MS, receiptDigest, type PhotonWork } from "../photon/receipts.ts";

export interface InboxRow { id: number; work: PhotonWork }

const PRUNE_EVERY_MS = 10 * 60_000;

export function createPublicInbox(db: DatabaseSync, now: () => number = Date.now) {
  db.exec(RECEIPT_TABLES);
  const columns = (db.prepare("PRAGMA table_info(photon_inbox)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("claimed_at")) db.exec("ALTER TABLE photon_inbox ADD COLUMN claimed_at INTEGER");
  // How often a run began to fetch this message's file: a file that keeps killing the process is given up (E-1163).
  if (!columns.includes("tries")) db.exec("ALTER TABLE photon_inbox ADD COLUMN tries INTEGER NOT NULL DEFAULT 0");
  let pruned = -Infinity;

  function together<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try { const out = fn(); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  const parse = (r: Record<string, unknown>): InboxRow => ({ id: Number(r.id), work: JSON.parse(String(r.payload)) as PhotonWork });
  const each = (sql: string, ids: readonly number[], chat: string) => { const s = db.prepare(sql); for (const id of ids) s.run(id, chat); };

  return {
    /** True when this event or message was recorded before (Photon delivers at least once). */
    seen(scope: string, eventId: string, messageId: string): boolean {
      return db.prepare("SELECT 1 FROM photon_receipts WHERE event = ? OR message = ?")
        .get(receiptDigest([scope, eventId]), receiptDigest([scope, messageId])) !== undefined;
    },
    /** Records a message once, with `also` in the same transaction (the route it came by). False for a repeat. */
    record(scope: string, eventId: string, messageId: string, work: PhotonWork, also: () => void): boolean {
      return together(() => {
        const at = now();
        if (at - pruned > PRUNE_EVERY_MS || at < pruned) {
          pruned = at;
          for (const table of ["photon_receipts", "photon_inbox"]) db.prepare(`DELETE FROM ${table} WHERE received_at < ?`).run(at - RETENTION_MS);
        }
        also();
        const fresh = db.prepare("INSERT OR IGNORE INTO photon_receipts VALUES (?, ?, ?)")
          .run(receiptDigest([scope, eventId]), receiptDigest([scope, messageId]), at).changes === 1;
        if (fresh) db.prepare("INSERT INTO photon_inbox (chat, payload, received_at) VALUES (?, ?, ?)").run(work.chat, JSON.stringify(work), at);
        return fresh;
      });
    },
    /** Chats with messages nobody has started, the longest waiting first. */
    chats(): string[] {
      return (db.prepare("SELECT chat FROM photon_inbox WHERE claimed_at IS NULL GROUP BY chat ORDER BY MIN(id)").all() as { chat: string }[]).map((r) => r.chat);
    },
    /** A chat's messages that no turn has started, oldest first. */
    waiting(chat: string): InboxRow[] {
      return (db.prepare("SELECT id, payload FROM photon_inbox WHERE chat = ? AND claimed_at IS NULL ORDER BY id").all(chat) as Record<string, unknown>[]).map(parse);
    },
    /** A turn begins with these messages: from here on a killed run does not run them again. */
    start(chat: string, ids: readonly number[]): void {
      const at = now();
      together(() => each(`UPDATE photon_inbox SET claimed_at = ${Math.trunc(at)} WHERE id = ? AND chat = ?`, ids, chat));
    },
    /** These messages are settled (answered, refused or dropped). Call it inside the transaction that writes the answer, where there is one. */
    done(chat: string, ids: readonly number[]): void { each("DELETE FROM photon_inbox WHERE id = ? AND chat = ?", ids, chat); },
    /** Counts one more try at fetching this message's file, and returns how many there were before. */
    tried(chat: string, id: number): number {
      const row = db.prepare("UPDATE photon_inbox SET tries = tries + 1 WHERE id = ? AND chat = ? RETURNING tries").get(id, chat) as { tries: number } | undefined;
      return Number(row?.tries ?? 1) - 1;
    },
    /** Chats where a turn was running when the last run ended. Call once, before the first turn of this run. */
    interrupted(): string[] {
      return (db.prepare("SELECT DISTINCT chat FROM photon_inbox WHERE claimed_at IS NOT NULL").all() as { chat: string }[]).map((r) => r.chat);
    },
    /** Drops the messages such a turn had begun with (its answer, if it got that far, is in the outbound ledger). */
    dropStarted(chat: string): void { db.prepare("DELETE FROM photon_inbox WHERE chat = ? AND claimed_at IS NOT NULL").run(chat); },
  };
}

export type PublicInbox = ReturnType<typeof createPublicInbox>;

/**
 * A shared amount handed out first come first served: places for turns (1 each), bytes of files in memory. `take` resolves
 * to the function that gives it back, or to nothing when `signal` ended the wait.
 */
export function createBudget(total: number) {
  let free = total;
  const queue: { need: number; go: () => void }[] = [];
  const next = () => { while (queue[0] && queue[0].need <= free) queue.shift()!.go(); };
  const given = (need: number) => {
    free -= need;
    let back = false;
    return () => { if (!back) { back = true; free += need; next(); } };
  };
  return {
    /** Now or not at all: for a caller that already holds a part and must not wait for more (two such would wait for each other). */
    now(amount: number): (() => void) | undefined {
      const need = Math.min(amount, total);
      return !queue.length && need <= free ? given(need) : undefined;
    },
    take(amount: number, signal?: AbortSignal): Promise<(() => void) | undefined> {
      const need = Math.min(amount, total);
      if (signal?.aborted) return Promise.resolve(undefined);
      if (!queue.length && need <= free) return Promise.resolve(given(need));
      return new Promise((resolve) => {
        const mine = { need, go: () => { signal?.removeEventListener("abort", gone); resolve(given(need)); } };
        const gone = () => { const i = queue.indexOf(mine); if (i >= 0) queue.splice(i, 1); resolve(undefined); next(); };
        queue.push(mine);
        signal?.addEventListener("abort", gone, { once: true });
      });
    },
    waiting: () => queue.length,
  };
}
