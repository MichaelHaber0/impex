import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const RETENTION_MS = 30 * 24 * 60 * 60_000;
export const receiptDigest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export interface PhotonWork {
  chat: string;
  messageId: string;
  content: { type: "text"; text: string } | { type: "attachment" | "voice"; attachmentId: string } | { type: "message.read" } | { type: "unsupported"; kind: string };
  /** The earlier message this one answers or, for a read receipt, the message that was read. */
  parentMessageId?: string;
  /** The text was about his safeword (ADR-0404), which is already taken out; what to tell him is held in memory. */
  safeword?: true;
}

/** The tables of a line's receipts and inbox: the owner's line below, the public line in src/public/imessage-inbox.ts. */
export const RECEIPT_TABLES = `
        CREATE TABLE IF NOT EXISTS photon_receipts (
          event TEXT PRIMARY KEY,
          message TEXT NOT NULL UNIQUE,
          received_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS photon_receipts_received_at ON photon_receipts(received_at);
        CREATE TABLE IF NOT EXISTS photon_inbox (id INTEGER PRIMARY KEY, chat TEXT NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS photon_inbox_chat ON photon_inbox(chat, id);
`;

export type RecordPhotonReceipt = (scope: string, eventId: string, messageId: string, now: number, work?: PhotonWork) => boolean;


/** Only verified owner events reach this ledger. It stores hashed identifiers and no message content. */
export function photonReceipts(file: string): RecordPhotonReceipt {
  return (scope, eventId, messageId, now, work) => {
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout = 1000;" + RECEIPT_TABLES);
      db.prepare("DELETE FROM photon_receipts WHERE received_at < ?").run(now - RETENTION_MS);
      db.exec("BEGIN IMMEDIATE");
      db.prepare("DELETE FROM photon_inbox WHERE received_at < ?").run(now - RETENTION_MS);
      const accepted = db.prepare("INSERT OR IGNORE INTO photon_receipts VALUES (?, ?, ?)")
        .run(receiptDigest([scope, eventId]), receiptDigest([scope, messageId]), now).changes === 1;
      if (accepted && work) db.prepare("INSERT INTO photon_inbox (chat, payload, received_at) VALUES (?, ?, ?)").run(work.chat, JSON.stringify(work), now);
      db.exec("COMMIT");
      return accepted;
    } finally { db.close(); }
  };
}

/** When the last verified owner message arrived (epoch ms), or undefined when none did (or the ledger does not exist yet). */
export function lastPhotonReceivedAt(file: string): number | undefined {
  let db: DatabaseSync;
  try { db = new DatabaseSync(file, { readOnly: true }); } catch { return; }
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'photon_receipts'").get()) return;
    const row = db.prepare("SELECT MAX(received_at) AS at FROM photon_receipts").get() as { at?: number | null } | undefined;
    return typeof row?.at === "number" ? row.at : undefined;
  } finally { db.close(); }
}

/** Claim before dispatch. An interrupted claimed command cannot be replayed. */
export function takePhotonWork(file: string, chat: string): PhotonWork | undefined {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'photon_inbox'").get()) return;
    const row = db.prepare(
      "DELETE FROM photon_inbox WHERE id = (SELECT id FROM photon_inbox WHERE chat = ? ORDER BY id LIMIT 1) RETURNING payload",
    ).get(chat);
    if (row) return JSON.parse(String(row.payload)) as PhotonWork;
  } finally { db.close(); }
}

// Claim, hand over, acknowledge (ADR-0145). A claimed row stays until the ChatHub has kept the message in its own queue
// file; only then is it deleted. A row still claimed at the next start was picked up but may or may not have reached
// the hub, so it is never run again: it is returned once by takeInterruptedPhotonWork so the owner can be told.
function withInbox<T>(file: string, fn: (db: DatabaseSync) => T): T | undefined {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'photon_inbox'").get()) return;
    const columns = db.prepare("PRAGMA table_info(photon_inbox)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "claimed_at")) db.exec("ALTER TABLE photon_inbox ADD COLUMN claimed_at INTEGER");
    return fn(db);
  } finally { db.close(); }
}

/** The oldest unclaimed message of a chat, marked claimed (not deleted). */
export function claimPhotonWork(file: string, chat: string, now = Date.now()): { id: number; work: PhotonWork } | undefined {
  return withInbox(file, (db) => {
    const row = db.prepare(
      "UPDATE photon_inbox SET claimed_at = ? WHERE id = (SELECT id FROM photon_inbox WHERE chat = ? AND claimed_at IS NULL ORDER BY id LIMIT 1) RETURNING id, payload",
    ).get(now, chat) as { id: number; payload: string } | undefined;
    return row ? { id: Number(row.id), work: JSON.parse(String(row.payload)) as PhotonWork } : undefined;
  });
}

/** The hub has kept these messages: delete them from the inbox. */
export function ackPhotonWork(file: string, ids: readonly number[]): void {
  if (!ids.length) return;
  withInbox(file, (db) => {
    const remove = db.prepare("DELETE FROM photon_inbox WHERE id = ?");
    db.exec("BEGIN IMMEDIATE");
    for (const id of ids) remove.run(id);
    db.exec("COMMIT");
  });
}

/** Messages claimed by a run that ended before handing them over. Deleted as they are returned: reported once, never run. */
export function takeInterruptedPhotonWork(file: string, chat: string): PhotonWork[] {
  return withInbox(file, (db) => (db.prepare("DELETE FROM photon_inbox WHERE chat = ? AND claimed_at IS NOT NULL RETURNING payload")
    .all(chat) as { payload: string }[]).map((r) => JSON.parse(String(r.payload)) as PhotonWork)) ?? [];
}
