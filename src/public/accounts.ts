import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ChatMessage, ToolCall } from "../models/types.ts";
import { seal, unseal } from "./seal.ts";
import { immediate } from "./sqlite-tx.ts";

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

/**
 * When a counter bucket may be deleted. A calendar window is finished at its own end. A `sliding` limit still weighs the
 * bucket during the whole next window (see `counted`), so it must live one window longer: clean-up that ran at the edge
 * dropped it at once and the limit became a calendar window again.
 */
const bucketExpiry = (at: number, window: number, sliding?: boolean) => (Math.floor(at / window) + (sliding ? 2 : 1)) * window;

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
  private readonly deleted: ((account: string) => void)[] = [];

  constructor(file: string, key: Buffer) {
    if (key.length !== 32) throw new Error("Public IMPEX needs a 32-byte account encryption key.");
    this.key = key;
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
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
      CREATE TABLE IF NOT EXISTS passwords (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, hash TEXT NOT NULL, changed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS email_codes (purpose TEXT NOT NULL, email TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, payload TEXT, browser TEXT NOT NULL, PRIMARY KEY (purpose, email, browser));
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account);
      CREATE TABLE IF NOT EXISTS whatsapp_jobs (id TEXT PRIMARY KEY, payload TEXT, reply TEXT, created INTEGER NOT NULL, ready INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    `);
    // Before E-12 an email had one code slot (PRIMARY KEY purpose, email), so a stranger's unexpired code blocked the
    // owner's. Codes live ten minutes: an old table is replaced, not migrated (anyone mid-signup asks again).
    const keyColumns = this.db.prepare("SELECT name FROM pragma_table_info('email_codes') WHERE pk > 0").all().map((r) => String(r.name));
    if (!keyColumns.includes("browser")) {
      this.db.exec(`DROP TABLE email_codes;
        CREATE TABLE email_codes (purpose TEXT NOT NULL, email TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, payload TEXT, browser TEXT NOT NULL, PRIMARY KEY (purpose, email, browser));`);
    }
  }

  close() { this.db.close(); }

  blind(value: string) { return createHmac("sha256", this.key).update(`index:${value}`).digest("hex"); }

  private seal(value: unknown, binding: string) { return seal(this.key, value, binding); }

  private open<T>(value: string, binding: string): T { return unseal<T>(this.key, value, binding); }

  /** The database and key, for the tenant store and job queue that share this file (account deletion cascades). */
  attach<T>(make: (db: DatabaseSync, key: Buffer) => T): T { return make(this.db, this.key); }

  private readAccount(id: string, data: string): Account {
    const account = this.open<Account>(data, `account:${id}`);
    this.snapshots.set(account, data);
    return account;
  }

  private transaction<T>(work: () => T): T { return immediate(this.db, work); }

  /** What a limit counts at `now`: this window, plus (for `sliding`) the part of the previous one still inside the last `window`. */
  private counted(key: string, window: number, now: number, sliding: boolean | undefined): number {
    const n = Math.floor(now / window);
    const read = (i: number) => Number(this.db.prepare("SELECT count FROM limits WHERE bucket = ?").get(`${key}:${i}`)?.count ?? 0);
    const cur = read(n);
    if (!sliding) return cur;
    // A fixed window forgets everything at its edge, so guesses made just before and just after it are counted in two
    // buckets and an attacker gets about twice the ceiling in a few seconds. This weights the previous bucket by how much of
    // it is still within one window of now (never more than the ceiling plus one).
    return cur + Math.floor(read(n - 1) * (1 - (now - n * window) / window));
  }

  /**
   * Reserve every applicable quota, or reserve none. Buckets expire independently. A `sliding` limit (rate limits against
   * guessing and abuse) counts the last `window` ending now; the others are calendar windows (daily quotas that reset at 00:00 UTC).
   */
  take(limits: readonly { key: string; max: number; window: number; units?: number; sliding?: boolean }[], now: number): boolean {
    return this.transaction(() => {
      const buckets = limits.map(({ key, max, window, units, sliding }) => ({ key, window, sliding, id: `${key}:${Math.floor(now / window)}`, max, units: Math.max(1, Math.ceil(units ?? 1)), expires: bucketExpiry(now, window, sliding) }));
      if (buckets.some(({ key, window, sliding, max, units }) => this.counted(key, window, now, sliding) + units > max)) return false;
      const write = this.db.prepare("INSERT INTO limits VALUES (?, ?, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + excluded.count");
      for (const { id, units, expires } of buckets) write.run(id, units, expires);
      return true;
    });
  }

  /** Gives back units a reservation did not use (never below zero). */
  refund(limits: readonly { key: string; window: number; units: number }[], at: number) {
    const write = this.db.prepare("UPDATE limits SET count = MAX(0, count - ?) WHERE bucket = ?");
    for (const { key, window, units } of limits) if (units > 0) write.run(Math.floor(units), `${key}:${Math.floor(at / window)}`);
  }

  /** How much of a limit is used now (this window, or with `sliding` the last `window`). */
  used(key: string, window: number, now: number, sliding?: boolean): number {
    return this.counted(key, window, now, sliding);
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

  // ---- Email and password accounts (ADR-0096): no phone needed. The email is stored only blinded (HMAC). ----

  /** A new account for a verified email, or undefined when the email already has one. */
  createPasswordAccount(email: string, hash: string, now: number): string | undefined {
    return this.transaction(() => {
      const blinded = this.blind(`email:${email.trim().toLowerCase()}`);
      if (this.db.prepare("SELECT 1 FROM account_emails WHERE email = ?").get(blinded)) return undefined;
      const id = randomUUID();
      const account: Account = { id, mode: "full", messages: [], notes: {} };
      this.db.prepare("INSERT INTO accounts (id, phone, data) VALUES (?, ?, ?)").run(id, this.blind(`no-phone:${id}`), this.seal(account, `account:${id}`));
      this.db.prepare("INSERT INTO account_emails VALUES (?, ?)").run(id, blinded);
      this.db.prepare("INSERT INTO passwords VALUES (?, ?, ?)").run(id, hash, now);
      return id;
    });
  }

  /** The account and password hash for an email; both undefined when there is none (the caller still hashes). */
  /**
   * An account reached only through one verified messaging conversation (the iMessage line, ADR-0112/0283). It has no
   * email, password, session or phone index: knowing a phone number never opens it, and it never joins a web account.
   */
  createChannelAccount(): string {
    const id = randomUUID();
    const account: Account = { id, mode: "ask", messages: [], notes: {} };
    this.db.prepare("INSERT INTO accounts (id, phone, data) VALUES (?, ?, ?)").run(id, this.blind(`channel-only:${id}`), this.seal(account, `account:${id}`));
    return id;
  }

  passwordFor(email: string): { account?: string; hash?: string } {
    const row = this.db.prepare(`SELECT account_emails.account AS account, hash FROM account_emails JOIN passwords ON passwords.account = account_emails.account
      WHERE account_emails.email = ?`).get(this.blind(`email:${email.trim().toLowerCase()}`));
    return row ? { account: String(row.account), hash: String(row.hash) } : {};
  }

  accountForEmail(email: string): string | undefined {
    const row = this.db.prepare("SELECT account FROM account_emails WHERE email = ?").get(this.blind(`email:${email.trim().toLowerCase()}`));
    return row ? String(row.account) : undefined;
  }

  /** A new password ends every session of the account. */
  setPassword(account: string, hash: string, now: number) {
    this.transaction(() => {
      this.db.prepare("INSERT INTO passwords VALUES (?, ?, ?) ON CONFLICT(account) DO UPDATE SET hash = excluded.hash, changed = excluded.changed").run(account, hash, now);
      this.db.prepare("DELETE FROM sessions WHERE account = ?").run(account);
    });
  }

  startSession(account: string, now: number): string {
    const token = opaque();
    this.db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(digest(token), account, now + SESSION_TTL);
    return token;
  }

  /** Signs the account out everywhere. */
  endSessions(account: string) { this.db.prepare("DELETE FROM sessions WHERE account = ?").run(account); }

  /**
   * A one-time six-digit code for an email (signup or password reset), bound to the browser that asked for it: the code
   * works only together with that browser's secret, so a code requested by someone else cannot finish this browser's
   * signup. Each browser has its own code (E-12: one slot per email let a stranger's code hold it); how many codes an
   * email gets, and so how many guesses, is bounded by the per-email limits of the callers.
   */
  issueCode(purpose: "signup" | "reset", email: string, payload: unknown, now: number, browser: string): string | undefined {
    return this.transaction(() => {
      const who = this.blind(`email:${email.trim().toLowerCase()}`);
      const mine = digest(browser);
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      this.db.prepare("INSERT OR REPLACE INTO email_codes VALUES (?, ?, ?, ?, 0, ?, ?)")
        .run(purpose, who, this.blind(`code:${purpose}:${who}:${mine}:${code}`), now + CHALLENGE_TTL, this.seal(payload, `code:${purpose}:${who}:${mine}`), mine);
      return code;
    });
  }

  /** The payload when the code and browser are right; five wrong tries end the code. A code works once. */
  useCode<T>(purpose: "signup" | "reset", email: string, code: string, now: number, browser: string): T | undefined {
    return this.transaction(() => {
      const who = this.blind(`email:${email.trim().toLowerCase()}`);
      const mine = digest(browser);
      const row = this.db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE purpose = ? AND email = ? AND browser = ? AND expires > ? AND attempts < 5 RETURNING code, payload")
        .get(purpose, who, mine, now);
      const candidate = this.blind(`code:${purpose}:${who}:${mine}:${code}`);
      if (!row || !timingSafeEqual(Buffer.from(String(row.code)), Buffer.from(candidate))) return undefined;
      // Used: every code of this email for this purpose ends (other browsers' too).
      this.db.prepare("DELETE FROM email_codes WHERE purpose = ? AND email = ?").run(purpose, who);
      return this.open<T>(String(row.payload), `code:${purpose}:${who}:${mine}`);
    });
  }

  hasPassword(account: string): boolean { return Boolean(this.db.prepare("SELECT 1 FROM passwords WHERE account = ?").get(account)); }

  /** Adds units to buckets without a limit check: usage that went past what was reserved is still counted. */
  charge(limits: readonly { key: string; window: number; units: number; sliding?: boolean }[], at: number) {
    const write = this.db.prepare("INSERT INTO limits VALUES (?, ?, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + excluded.count");
    for (const { key, window, units, sliding } of limits) if (units > 0) write.run(`${key}:${Math.floor(at / window)}`, Math.ceil(units), bucketExpiry(at, window, sliding));
  }

  /**
   * Remembers `key` until `until` (a rolling expiry from the moment it was earned, not a rate-limit window: a fixed
   * window would forget a device seconds after it signed in near the window's edge). Never shortens an earlier one.
   */
  remember(key: string, until: number) {
    this.db.prepare("INSERT INTO limits VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET expires = MAX(expires, excluded.expires)").run(`${key}:until`, until);
  }

  remembered(key: string, now: number): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM limits WHERE bucket = ? AND expires > ?").get(`${key}:until`, now));
  }

  /** Signed-in account id for a session token (no decryption of the account). */
  sessionAccount(token: string, now: number): string | undefined {
    const row = this.db.prepare("SELECT account FROM sessions WHERE token = ? AND expires > ?").get(digest(token), now);
    return row ? String(row.account) : undefined;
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
    for (const f of this.deleted) f(id);
  }
  /** Is told of every account that was deleted, to let go what is held in memory about it. */
  whenDeleted(f: (account: string) => void) { this.deleted.push(f); }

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
    for (const table of ["sessions", "whatsapp_sessions", "whatsapp_signup", "registrations", "limits", "chat_receipts", "email_codes"]) this.db.prepare(`DELETE FROM ${table} WHERE expires <= ?`).run(now);
    this.db.prepare("UPDATE whatsapp_jobs SET payload = NULL, reply = NULL WHERE payload IS NOT NULL AND created <= ?").run(now - CHALLENGE_TTL);
    this.db.prepare("DELETE FROM whatsapp_jobs WHERE created <= ?").run(now - 8 * DAY);
  }
}
