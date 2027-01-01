// The public iMessage line's inbox (ADR-0305): the same tables as the owner's line (src/photon/receipts.ts), on the one
// connection the conversation layer keeps open, with one difference: a message stays in the inbox until its answer is
// written to the outbound ledger, and is marked started only when a turn really begins. So a run that was killed is
// exact about what it leaves behind: messages it had not started are answered by the next run, and only the ones a turn
// had begun with are reported to the person, never run twice (E-1164). A message no free model could answer goes back in,
// held until a time (E-1443). What the person wrote is sealed from the moment it is recorded (E-1783).
import type { DatabaseSync } from "node:sqlite";
import { RECEIPT_TABLES, RETENTION_MS, receiptDigest, type PhotonWork } from "../photon/receipts.ts";
import type { Waited } from "./limits.ts";
import { seal, unseal } from "./seal.ts";

/** `waited`: it was held before. */
export interface InboxRow { id: number; work: PhotonWork; waited?: Waited }
/** A message that stays in the inbox after its turn: held `until` then, or (absent) as it was. `failed`: every model failed on it. `vision`: only a model that sees pictures can answer it (false: it needs none; absent: as it was). */
export interface Kept { until?: number; failed?: boolean; vision?: boolean }

const PRUNE_EVERY_MS = 10 * 60_000;
/** What stands in the row beside the sealed message, in the person's place: for a version that cannot open it (one from before, after a move back). */
const UNREADABLE = "(My last message was lost in an update of IMPEX. Ask me to send it again.)";

export function createPublicInbox(db: DatabaseSync, key: Buffer, now: () => number = Date.now) {
  db.exec(RECEIPT_TABLES);
  const columns = (db.prepare("PRAGMA table_info(photon_inbox)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("claimed_at")) db.exec("ALTER TABLE photon_inbox ADD COLUMN claimed_at INTEGER");
  // How often a run began to fetch this message's file: a file that keeps killing the process is given up (E-1163).
  if (!columns.includes("tries")) db.exec("ALTER TABLE photon_inbox ADD COLUMN tries INTEGER NOT NULL DEFAULT 0");
  // Held until then (0: it was, and may be answered now), and how often every model failed on it.
  if (!columns.includes("held_until")) db.exec("ALTER TABLE photon_inbox ADD COLUMN held_until INTEGER; ALTER TABLE photon_inbox ADD COLUMN fails INTEGER NOT NULL DEFAULT 0");
  if (!columns.includes("vision")) db.exec("ALTER TABLE photon_inbox ADD COLUMN vision INTEGER NOT NULL DEFAULT 0");
  const OPEN = "claimed_at IS NULL AND COALESCE(held_until, 0) = 0", HELD = "claimed_at IS NULL AND held_until > 0";
  let pruned = -Infinity;

  function together<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try { const out = fn(); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  const place = (work: { chat: string; messageId: string }) => `inbox:${work.chat}:${work.messageId}`;
  const close = (work: PhotonWork) => JSON.stringify({ chat: work.chat, messageId: work.messageId, content: { type: "text", text: UNREADABLE }, sealed: seal(key, work, place(work)) });
  const open = (payload: string): PhotonWork => {
    const { sealed, ...work } = JSON.parse(payload) as PhotonWork & { sealed?: string };
    if (sealed === undefined) return work; // written by an older version
    try { return unseal<PhotonWork>(key, sealed, place(work)); } catch { return work; } // the person is asked for it: a row nobody can read would hold up the chat
  };
  const parse = (r: Record<string, unknown>): InboxRow => ({ id: Number(r.id), work: open(String(r.payload)),
    ...(r.held_until === null ? {} : { waited: { since: Number(r.received_at), times: Number(r.fails) } }) });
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
        if (fresh) db.prepare("INSERT INTO photon_inbox (chat, payload, received_at) VALUES (?, ?, ?)").run(work.chat, close(work), at);
        return fresh;
      });
    },
    /** Chats with messages nobody has started, the longest waiting first. */
    chats(): string[] {
      return (db.prepare(`SELECT chat FROM photon_inbox WHERE ${OPEN} GROUP BY chat ORDER BY MIN(id)`).all() as { chat: string }[]).map((r) => r.chat);
    },
    /** A chat's messages that no turn has started, oldest first. */
    waiting(chat: string): InboxRow[] {
      return (db.prepare(`SELECT id, payload, received_at, held_until, fails FROM photon_inbox WHERE chat = ? AND ${OPEN} ORDER BY id`).all(chat) as Record<string, unknown>[]).map(parse);
    },
    /** A turn begins with these messages: from here on a killed run does not run them again. */
    start(chat: string, ids: readonly number[]): void {
      const at = now();
      together(() => each(`UPDATE photon_inbox SET claimed_at = ${Math.trunc(at)} WHERE id = ? AND chat = ?`, ids, chat));
    },
    /** These messages are settled (answered, refused or dropped). Call it inside the transaction that writes the answer, where there is one. */
    done(chat: string, ids: readonly number[]): void { each("DELETE FROM photon_inbox WHERE id = ? AND chat = ?", ids, chat); },
    /** These messages stay: nobody could answer them, or they are to be read together with the ones held before them. Their files were read and the process lives, so that is no try against them (E-1781). */
    keep(chat: string, ids: readonly number[], k: Kept): void {
      const s = db.prepare("UPDATE photon_inbox SET claimed_at = NULL, tries = 0, held_until = COALESCE(?, held_until), fails = fails + ?, vision = COALESCE(?, vision) WHERE id = ? AND chat = ?");
      for (const id of ids) s.run(k.until === undefined ? null : Math.ceil(k.until), k.failed ? 1 : 0, k.vision === undefined ? null : Number(k.vision), id, chat);
    },
    /** How many messages are held, of one chat or in all. `vision`: only those that wait for a model that sees pictures, or only the others. */
    held(chat?: string, vision?: boolean): number {
      return Number(db.prepare(`SELECT COUNT(*) n FROM photon_inbox WHERE ${HELD} AND chat = COALESCE(?, chat) AND vision = COALESCE(?, vision)`).get(chat ?? null, vision === undefined ? null : Number(vision))!.n);
    },
    /** Whether one of a chat's held messages waits for a model that sees pictures. */
    needsVision(chat: string): boolean { return db.prepare(`SELECT 1 FROM photon_inbox WHERE ${HELD} AND chat = ? AND vision = 1`).get(chat) !== undefined; },
    /**
     * Chats whose held messages are to be looked at now, the longest waiting first, with the time of their oldest one. A chat's
     * pictures and its other messages wait apart (E-2976): a text that needs no eyes does not wait for a model that sees.
     */
    due(limit: number): { chat: string; since: number; vision: boolean }[] {
      return db.prepare(`SELECT chat, vision, MIN(received_at) since FROM photon_inbox WHERE ${HELD} GROUP BY chat, vision HAVING MIN(held_until) <= ? ORDER BY since LIMIT ?`).all(now(), limit)
        .map((r) => ({ chat: String(r.chat), since: Number(r.since), vision: Number(r.vision) === 1 }));
    },
    /** A chat's held messages are to be answered now (no time given), or looked at again then. `vision`: only its pictures, or only the rest. */
    wake(chat: string, again = 0, vision?: boolean): void {
      db.prepare(`UPDATE photon_inbox SET held_until = ? WHERE chat = ? AND ${HELD} AND vision = COALESCE(?, vision)`).run(Math.ceil(again), chat, vision === undefined ? null : Number(vision));
    },
    dropHeld(chat: string): number { return Number(db.prepare(`DELETE FROM photon_inbox WHERE chat = ? AND ${HELD}`).run(chat).changes); },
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
