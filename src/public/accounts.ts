import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ChatMessage, ToolCall } from "../models/types.ts";

export type Access = "full" | "ask";
export interface Account {
  id: string;
  mode: Access;
  messages: ChatMessage[];
  notes: Record<string, string>;
  pending?: { id: string; expires: number; call: ToolCall };
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const opaque = () => randomBytes(32).toString("base64url");
export const DAY = 86_400_000;
export const SESSION_TTL = 7 * DAY;
export const CHALLENGE_TTL = 600_000;
export class AccountConflict extends Error {}

export interface WhatsAppJob {
  id: string;
  sender: string;
  text: string;
  claimedUntil: number;
  receivedAt?: number;
  attempts: number;
}

export class Accounts {
  private db: DatabaseSync;
  private key: Buffer;
  private snapshots = new WeakMap<Account, string>();

  constructor(file: string, key: Buffer) {
    if (key.length !== 32) throw new Error("Public IMPEX needs a 32-byte account encryption key.");
    this.key = key;
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, phone TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_receipts (
        account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        request TEXT NOT NULL, digest TEXT NOT NULL, reply TEXT NOT NULL, expires INTEGER NOT NULL,
        PRIMARY KEY (account, request)
      );
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS whatsapp_sessions (phone TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS whatsapp_signup (browser TEXT PRIMARY KEY, link TEXT UNIQUE NOT NULL, phone TEXT NOT NULL, code TEXT, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS account_emails (
        account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        email TEXT UNIQUE NOT NULL
      );
      CREATE TABLE IF NOT EXISTS registrations (
        browser TEXT PRIMARY KEY, email TEXT NOT NULL, phone TEXT NOT NULL,
        code TEXT, link TEXT UNIQUE, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        account TEXT REFERENCES accounts(id) ON DELETE CASCADE, legacy_account TEXT REFERENCES accounts(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS whatsapp_jobs (id TEXT PRIMARY KEY, payload TEXT, reply TEXT, created INTEGER NOT NULL, ready INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    `);
  }

  close() { this.db.close(); }

  blind(value: string) { return createHmac("sha256", this.key).update(`index:${value}`).digest("hex"); }

  private seal(value: unknown, binding: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce).setAAD(Buffer.from(binding));
    const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url");
  }

  private open<T>(value: string, binding: string): T {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12)).setAAD(Buffer.from(binding));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8")) as T;
  }

  private readAccount(id: string, data: string): Account {
    const account = this.open<Account>(data, `account:${id}`);
    this.snapshots.set(account, data);
    return account;
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Reserve every applicable quota, or reserve none. Buckets expire independently. */
  take(limits: readonly { key: string; max: number; window: number }[], now: number): boolean {
    return this.transaction(() => {
      const buckets = limits.map(({ key, max, window }) => ({ id: `${key}:${Math.floor(now / window)}`, max, expires: (Math.floor(now / window) + 1) * window }));
      const read = this.db.prepare("SELECT count FROM limits WHERE bucket = ?");
      if (buckets.some(({ id, max }) => Number(read.get(id)?.count ?? 0) >= max)) return false;
      const write = this.db.prepare("INSERT INTO limits VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1");
      for (const { id, expires } of buckets) write.run(id, expires);
      return true;
    });
  }

  beginSignup(email: string, phone: string, now: number, existingSession?: string) {
    const browser = opaque();
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const browserHash = digest(browser);
    const phoneHash = this.blind(phone);
    const legacy = existingSession && this.db.prepare(`SELECT account FROM sessions JOIN accounts ON id = account
      WHERE token = ? AND phone = ? AND expires > ?`).get(digest(existingSession), phoneHash, now);
    this.db.prepare("INSERT INTO registrations (browser, email, phone, code, expires, legacy_account) VALUES (?, ?, ?, ?, ?, ?)")
      .run(browserHash, this.blind(`email:${email}`), phoneHash, this.blind(`email-code:${browserHash}:${code}`), now + CHALLENGE_TTL, legacy ? String(legacy.account) : null);
    return { browser, code };
  }

  cancelSignup(browser: string) { this.db.prepare("DELETE FROM registrations WHERE browser = ?").run(digest(browser)); }

  verifyEmail(browser: string, code: string, now: number): string | undefined {
    return this.transaction(() => {
      const browserHash = digest(browser);
      const used = this.db.prepare(`UPDATE registrations SET attempts = attempts + 1
        WHERE browser = ? AND expires > ? AND attempts < 5 AND code IS NOT NULL RETURNING code`).get(browserHash, now);
      const candidate = this.blind(`email-code:${browserHash}:${code}`);
      if (!used || !timingSafeEqual(Buffer.from(String(used.code)), Buffer.from(candidate))) return undefined;
      const link = opaque();
      this.db.prepare("UPDATE registrations SET code = NULL, link = ?, expires = ? WHERE browser = ?")
        .run(digest(link), now + CHALLENGE_TTL, browserHash);
      return link;
    });
  }

  linkWhatsApp(phoneNumber: string, link: string, now: number): boolean {
    return this.transaction(() => {
      const phone = this.blind(phoneNumber);
      const used = this.db.prepare(`SELECT browser, email, legacy_account FROM registrations
        WHERE phone = ? AND link = ? AND expires > ? AND code IS NULL AND account IS NULL`).get(phone, digest(link), now);
      if (!used) return false;
      const email = String(used.email);
      const existing = this.db.prepare(`SELECT id, email FROM accounts LEFT JOIN account_emails ON account = id WHERE phone = ?`).get(phone);
      const owner = this.db.prepare("SELECT account FROM account_emails WHERE email = ?").get(email);
      if ((owner && owner.account !== existing?.id) ||
        (existing && existing.email !== email && !(existing.email === null && existing.id === used.legacy_account))) return false;
      const accountId = existing ? String(existing.id) : randomUUID();
      if (!existing) {
        const account: Account = { id: accountId, mode: "full", messages: [], notes: {} };
        const data = this.seal(account, `account:${account.id}`);
        this.db.prepare("INSERT INTO accounts (id, phone, data) VALUES (?, ?, ?)").run(accountId, phone, data);
      }
      if (!owner) this.db.prepare("INSERT INTO account_emails VALUES (?, ?)").run(accountId, email);
      this.db.prepare("INSERT OR REPLACE INTO whatsapp_sessions VALUES (?, ?, ?)").run(phone, accountId, now + SESSION_TTL);
      this.db.prepare("UPDATE registrations SET link = NULL, account = ?, expires = ? WHERE browser = ?")
        .run(accountId, now + CHALLENGE_TTL, String(used.browser));
      return true;
    });
  }

  finishSignup(browser: string, now: number): { token: string; account: Account } | undefined {
    return this.transaction(() => {
      const used = this.db.prepare(`DELETE FROM registrations
        WHERE browser = ? AND account IS NOT NULL AND expires > ? RETURNING account`).get(digest(browser), now);
      if (!used) return undefined;
      const account = this.account(String(used.account))!;
      const token = opaque();
      this.db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(digest(token), account.id, now + SESSION_TTL);
      return { token, account };
    });
  }

  hasVerifiedEmail(id: string): boolean { return Boolean(this.db.prepare("SELECT 1 FROM account_emails WHERE account = ?").get(id)); }

  signedIn(token: string, now: number): Account | undefined {
    const row = this.db.prepare("SELECT accounts.id, data FROM sessions JOIN accounts ON accounts.id = account WHERE token = ? AND expires > ?").get(digest(token), now);
    return row && this.readAccount(String(row.id), String(row.data));
  }

  whatsappAccount(phone: string, now: number): Account | undefined {
    const row = this.db.prepare(`SELECT accounts.id, data FROM whatsapp_sessions JOIN accounts ON accounts.id = whatsapp_sessions.account
      JOIN account_emails ON account_emails.account = accounts.id WHERE whatsapp_sessions.phone = ? AND expires > ?`).get(this.blind(phone), now);
    return row && this.readAccount(String(row.id), String(row.data));
  }

  logout(token: string) { this.db.prepare("DELETE FROM sessions WHERE token = ?").run(digest(token)); }
  whatsappLogout(phone: string) {
    this.transaction(() => {
      const hash = this.blind(phone);
      this.db.prepare("DELETE FROM whatsapp_sessions WHERE phone = ?").run(hash);
      this.db.prepare("DELETE FROM registrations WHERE phone = ?").run(hash);
    });
  }

  disconnectWhatsApp(accountId: string) {
    this.transaction(() => {
      this.db.prepare("DELETE FROM whatsapp_sessions WHERE account = ?").run(accountId);
      this.db.prepare("DELETE FROM registrations WHERE phone = (SELECT phone FROM accounts WHERE id = ?)").run(accountId);
    });
  }

  account(id: string): Account | undefined {
    const row = this.db.prepare("SELECT data FROM accounts WHERE id = ?").get(id);
    return row && this.readAccount(id, String(row.data));
  }

  private writeAccount(account: Account) {
    const previous = this.snapshots.get(account);
    if (previous === undefined) throw new Error("The account was not loaded from this store.");
    const data = this.seal(account, `account:${account.id}`);
    const result = this.db.prepare("UPDATE accounts SET data = ? WHERE id = ? AND data = ?").run(data, account.id, previous);
    if (result.changes !== 1) throw new AccountConflict("The account changed while this message was processed. Retry the request.");
    return data;
  }

  save(account: Account) {
    this.snapshots.set(account, this.writeAccount(account));
  }

  chatReceipt(accountId: string, requestId: string, text: string, now: number) {
    const row = this.db.prepare("SELECT digest, reply FROM chat_receipts WHERE account = ? AND request = ? AND expires > ?")
      .get(accountId, requestId, now);
    if (!row) return undefined;
    if (row.digest !== this.blind(text)) return { conflict: true } as const;
    return { conflict: false, reply: this.open<string>(String(row.reply), `chat:${accountId}:${requestId}`) } as const;
  }

  commitChat(account: Account, requestId: string, text: string, reply: string, now: number) {
    const data = this.transaction(() => {
      this.db.prepare("DELETE FROM chat_receipts WHERE account = ? AND request = ? AND expires <= ?").run(account.id, requestId, now);
      const next = this.writeAccount(account);
      this.db.prepare("INSERT INTO chat_receipts VALUES (?, ?, ?, ?, ?)").run(account.id, requestId, this.blind(text),
        this.seal(reply, `chat:${account.id}:${requestId}`), now + DAY);
      return next;
    });
    this.snapshots.set(account, data);
  }

  delete(id: string) {
    this.transaction(() => {
      this.db.prepare("DELETE FROM registrations WHERE phone = (SELECT phone FROM accounts WHERE id = ?)").run(id);
      this.db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
    });
  }

  queue(id: string, sender: string, text: string, now: number, receivedAt?: number) {
    this.db.prepare("INSERT OR IGNORE INTO whatsapp_jobs (id, payload, created, ready) VALUES (?, ?, ?, ?)")
      .run(id, this.seal({ sender, text, receivedAt }, `whatsapp:${id}`), now, now);
  }

  next(now: number): WhatsAppJob | undefined {
    const row = this.db.prepare(`UPDATE whatsapp_jobs SET ready = ? WHERE rowid = (
      SELECT rowid FROM whatsapp_jobs WHERE payload IS NOT NULL AND ready <= ? AND created > ? ORDER BY rowid LIMIT 1
    ) RETURNING *`).get(now + 60_000, now, now - CHALLENGE_TTL);
    if (!row) return undefined;
    const id = String(row.id);
    const payload = this.open<Pick<WhatsAppJob, "sender" | "text" | "receivedAt">>(String(row.payload), `whatsapp:${id}`);
    return { id, ...payload, claimedUntil: Number(row.ready), attempts: Number(row.attempts) };
  }

  finish(job: WhatsAppJob): boolean {
    const result = this.db.prepare("UPDATE whatsapp_jobs SET payload = NULL, reply = NULL WHERE id = ? AND ready = ? AND payload IS NOT NULL")
      .run(job.id, job.claimedUntil);
    return result.changes === 1;
  }

  retry(job: WhatsAppJob, ready: number) {
    this.db.prepare("UPDATE whatsapp_jobs SET attempts = attempts + 1, ready = ? WHERE id = ? AND ready = ? AND payload IS NOT NULL")
      .run(ready, job.id, job.claimedUntil);
  }

  prune(now: number) {
    for (const table of ["sessions", "whatsapp_sessions", "whatsapp_signup", "registrations", "limits", "chat_receipts"]) this.db.prepare(`DELETE FROM ${table} WHERE expires <= ?`).run(now);
    this.db.prepare("UPDATE whatsapp_jobs SET payload = NULL, reply = NULL WHERE payload IS NOT NULL AND created <= ?").run(now - CHALLENGE_TTL);
    this.db.prepare("DELETE FROM whatsapp_jobs WHERE created <= ?").run(now - 8 * DAY);
  }
}
