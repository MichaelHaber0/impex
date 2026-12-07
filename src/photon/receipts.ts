import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const RETENTION_MS = 30 * 24 * 60 * 60_000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export interface PhotonWork {
  chat: string;
  messageId: string;
  content: { type: "text"; text: string } | { type: "attachment" | "voice"; attachmentId: string };
}

export type RecordPhotonReceipt = (scope: string, eventId: string, messageId: string, now: number, work?: PhotonWork) => boolean;


/** Only verified owner events reach this ledger. It stores hashed identifiers and no message content. */
export function photonReceipts(file: string): RecordPhotonReceipt {
  return (scope, eventId, messageId, now, work) => {
    const db = new DatabaseSync(file);
    try {
      db.exec(`
        PRAGMA busy_timeout = 1000;
        CREATE TABLE IF NOT EXISTS photon_receipts (
          event TEXT PRIMARY KEY,
          message TEXT NOT NULL UNIQUE,
          received_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS photon_receipts_received_at ON photon_receipts(received_at);
        CREATE TABLE IF NOT EXISTS photon_inbox (id INTEGER PRIMARY KEY, chat TEXT NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS photon_inbox_chat ON photon_inbox(chat, id);
      `);
      db.prepare("DELETE FROM photon_receipts WHERE received_at < ?").run(now - RETENTION_MS);
      db.exec("BEGIN IMMEDIATE");
      db.prepare("DELETE FROM photon_inbox WHERE received_at < ?").run(now - RETENTION_MS);
      const accepted = db.prepare("INSERT OR IGNORE INTO photon_receipts VALUES (?, ?, ?)")
        .run(digest([scope, eventId]), digest([scope, messageId]), now).changes === 1;
      if (accepted && work) db.prepare("INSERT INTO photon_inbox (chat, payload, received_at) VALUES (?, ?, ?)").run(work.chat, JSON.stringify(work), now);
      db.exec("COMMIT");
      return accepted;
    } finally { db.close(); }
  };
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
