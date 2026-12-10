// What the mail broker remembers (ADR-0177), in the broker's own SQLite file: which address belongs to which account (nobody
// sends as another account), which send keys were taken (a repeat never sends twice, even after a restart) and which sender
// addresses were registered with Brevo. Keys and addresses only; no message text.
import type { DatabaseSync } from "node:sqlite";
import type { MailAnswer, MailBrokerStore } from "./mail-broker.ts";

const KEEP = 14 * 24 * 60 * 60_000;

export class SqliteMailStore implements MailBrokerStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.db = db; this.now = now;
    db.exec(`
      CREATE TABLE IF NOT EXISTS mail_identity (user TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS mail_send_keys (key TEXT PRIMARY KEY, at INTEGER NOT NULL, answer TEXT);
      CREATE TABLE IF NOT EXISTS mail_senders (address TEXT PRIMARY KEY, state TEXT NOT NULL, at INTEGER NOT NULL);
    `);
  }
  bind(user: string, from: string): boolean {
    this.db.prepare("INSERT OR IGNORE INTO mail_identity VALUES (?, ?)").run(user, from);
    const row = this.db.prepare("SELECT address FROM mail_identity WHERE user = ?").get(user);
    return row?.address === from;
  }
  claim(key: string) {
    this.db.prepare("DELETE FROM mail_send_keys WHERE at < ?").run(this.now() - KEEP);
    const inserted = this.db.prepare("INSERT OR IGNORE INTO mail_send_keys VALUES (?, ?, NULL)").run(key, this.now()).changes === 1;
    if (inserted) return { state: "new" as const };
    const row = this.db.prepare("SELECT answer FROM mail_send_keys WHERE key = ?").get(key);
    const answer = typeof row?.answer === "string" ? (JSON.parse(row.answer) as MailAnswer) : undefined;
    return answer ? { state: "seen" as const, answer } : { state: "seen" as const };
  }
  finish(key: string, answer: MailAnswer) { this.db.prepare("UPDATE mail_send_keys SET answer = ? WHERE key = ?").run(JSON.stringify(answer), key); }
  release(key: string) { this.db.prepare("DELETE FROM mail_send_keys WHERE key = ?").run(key); }
  sender(from: string) {
    const row = this.db.prepare("SELECT state, at FROM mail_senders WHERE address = ?").get(from);
    if (row?.state === "registered") return { state: "registered" as const, at: Number(row.at) };
    if (row?.state === "pending") return { state: "pending" as const, at: Number(row.at) };
    return undefined;
  }
  setSender(from: string, state: "registered" | "pending", at: number) {
    this.db.prepare("INSERT INTO mail_senders VALUES (?, ?, ?) ON CONFLICT(address) DO UPDATE SET state = excluded.state, at = excluded.at").run(from, state, at);
  }
}
