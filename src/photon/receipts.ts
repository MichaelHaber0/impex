import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const RETENTION_MS = 30 * 24 * 60 * 60_000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export type RecordPhotonReceipt = (scope: string, eventId: string, messageId: string, now: number) => boolean;

/** Only verified owner events reach this ledger. It stores hashed identifiers and no message content. */
export function photonReceipts(file: string): RecordPhotonReceipt {
  return (scope, eventId, messageId, now) => {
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
      `);
      db.prepare("DELETE FROM photon_receipts WHERE received_at < ?").run(now - RETENTION_MS);
      return db.prepare("INSERT OR IGNORE INTO photon_receipts VALUES (?, ?, ?)")
        .run(digest([scope, eventId]), digest([scope, messageId]), now).changes === 1;
    } finally { db.close(); }
  };
}
