// Private mailboxes of public accounts (ADR-0171), in the accounts database so deleting an account deletes its mail.
//
// Isolation, as for the tenant store: a `Mailbox` is made for one account id taken from the session (or, for inbound
// mail, from the recipient lookup); every statement binds `account = ?`; every stored text is sealed with its account
// and row in the AES-GCM associated data, so a row copied to another account does not open; search terms are HMACs
// under a per-account key. Bodies, subjects and addresses of messages are never in clear text on disk.
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { candidates, DEFAULT_MAIL_DOMAIN, parseAddress } from "./address.ts";
import { inspect } from "./attach.ts";
import type { Addr, ParsedMail } from "./mime.ts";
import { plainText, sanitizeHtml } from "./sanitize.ts";
import { seal, subkey, unseal } from "../seal.ts";
import { terms } from "../tenant-store.ts";

export type Folder = "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive";
export const FOLDERS: readonly Folder[] = ["inbox", "sent", "drafts", "trash", "spam", "archive"];
export type NotifyMode = "off" | "important" | "all";

export interface MailLimits { accountBytes: number; globalBytes: number; messages: number; attachmentBytes: number }
export const DEFAULT_MAIL_LIMITS: MailLimits = { accountBytes: 50 * 1024 * 1024, globalBytes: 4 * 1024 ** 3, messages: 20_000, attachmentBytes: 10 * 1024 * 1024 };

export class MailQuotaError extends Error {}

/** A subject with every leading "Re:" / "Fwd:" removed, lower case, white space folded: the words two messages of one conversation share. */
const normalizeSubject = (s: string): string => s.replace(/^(?:\s*(?:re|aw|sv|antw|fwd?|wg)\s*:)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();

export interface AttachmentMeta { id: string; name: string; type: string; kind: string; size: number; quarantine?: string }
export interface MailHead { from: Addr | undefined; to: Addr[]; subject: string; snippet: string; attachments: number; flag?: string; suspect?: string }
export interface MailBody {
  text: string; html: string; cc: Addr[]; replyTo?: Addr; messageId?: string; inReplyTo?: string; references: string[];
  attachments: AttachmentMeta[]; envelope?: { from: string; to: string }; notes: string[];
}
export interface MailMessage extends MailHead {
  id: string; thread: string; folder: Folder; direction: "in" | "out"; at: number; read: boolean; bytes: number;
}
export interface FullMessage extends MailMessage { body: MailBody }

/** What the envelope and headers of one inbound message say (the Worker's X-Email-* headers and the raw message). */
export interface Inbound {
  envelopeFrom: string; envelopeTo: string; raw: Buffer; parsed: ParsedMail; now: number;
  /** A provider that checked the sender itself (Photon sends no SPF/DKIM results): its verdict replaces the header-based one. */
  verdict?: { folder: Folder; flag?: string; suspect?: string };
  /** The provider's own ids for this message, saved in the same transaction so a reply can be threaded and answered in its conversation. */
  link?: { photonId: string; space: string };
}
export type DeliverResult =
  | { result: "stored"; id: string; folder: Folder; account: string }
  | { result: "duplicate" }
  | { result: "mailbox-full" };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mail_addresses (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, local TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mail_retired (local TEXT PRIMARY KEY, retired INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS mail_addresses_retire BEFORE DELETE ON mail_addresses BEGIN INSERT OR IGNORE INTO mail_retired VALUES (old.local, CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TABLE IF NOT EXISTS mail_usage (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, bytes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mail_threads (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_threads_account ON mail_threads(account, updated DESC);
CREATE TABLE IF NOT EXISTS mail_messages (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, thread TEXT NOT NULL REFERENCES mail_threads(id) ON DELETE CASCADE,
  folder TEXT NOT NULL, direction TEXT NOT NULL, mid TEXT NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0,
  head TEXT NOT NULL, body TEXT NOT NULL, bytes INTEGER NOT NULL, UNIQUE (account, mid));
CREATE INDEX IF NOT EXISTS mail_messages_folder ON mail_messages(account, folder, at DESC);
CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages(account, thread, at);
CREATE TABLE IF NOT EXISTS mail_attachments (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message TEXT NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  data TEXT NOT NULL, bytes INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_attachments_message ON mail_attachments(message);
CREATE VIRTUAL TABLE IF NOT EXISTS mail_terms USING fts5(terms, tokenize = 'ascii');
CREATE TABLE IF NOT EXISTS mail_term_refs (id INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, ref TEXT NOT NULL UNIQUE);
CREATE TRIGGER IF NOT EXISTS mail_term_refs_gone AFTER DELETE ON mail_term_refs BEGIN DELETE FROM mail_terms WHERE rowid = old.id; END;
CREATE TRIGGER IF NOT EXISTS mail_messages_gone AFTER DELETE ON mail_messages BEGIN DELETE FROM mail_term_refs WHERE ref = old.id; END;
CREATE TABLE IF NOT EXISTS mail_contacts (account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, key TEXT NOT NULL, addr TEXT NOT NULL, received INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL, PRIMARY KEY (account, key));
CREATE TABLE IF NOT EXISTS mail_settings (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, notify TEXT NOT NULL DEFAULT 'off', digest_hour INTEGER, digest_day INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mail_notices (account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (account, message));
CREATE TABLE IF NOT EXISTS mail_sends (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message TEXT NOT NULL, state TEXT NOT NULL,
  provider TEXT, provider_id TEXT, detail TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_sends_account ON mail_sends(account, at DESC);
CREATE INDEX IF NOT EXISTS mail_sends_provider ON mail_sends(provider_id);
CREATE TABLE IF NOT EXISTS mail_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mail_photon (photon_id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message TEXT NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE, space TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mail_photon_message ON mail_photon(account, message);
CREATE TABLE IF NOT EXISTS mail_delivery (provider_id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message TEXT NOT NULL, state TEXT NOT NULL, detail TEXT, confirmed INTEGER, told INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mail_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);
`;

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const normSubject = (s: string) => s.replace(/^\s*((re|fwd?|aw|sv)\s*:\s*)+/i, "").trim().toLowerCase();
export { normSubject };

export class MailStore {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly indexKey: Buffer;
  readonly limits: MailLimits;
  readonly domain: string;
  private lastBackfill = 0;

  constructor(db: DatabaseSync, key: Buffer, o: { limits?: Partial<MailLimits>; domain?: string } = {}) {
    this.db = db;
    this.key = subkey(key, "mail-data");
    this.indexKey = subkey(key, "mail-index");
    this.limits = { ...DEFAULT_MAIL_LIMITS, ...o.limits };
    this.domain = (o.domain ?? DEFAULT_MAIL_DOMAIN).toLowerCase();
    db.exec(SCHEMA);
  }

  tx<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = work(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  // ---- Addresses ----

  /**
   * Gives every account without a mail address one (permanent, unique, never a reserved or retired name). Emails are stored
   * blinded, so an account that already exists gets a neutral name (`user4821`); a new account gets one made from its own
   * email (`ensureAddress` with a seed, called at sign-up). Returns how many were made.
   */
  backfill(now = Date.now(), random: () => string = () => String(randomBytes(2).readUInt16BE() % 9000 + 1000)): number {
    this.lastBackfill = now;
    const rows = this.db.prepare("SELECT id FROM accounts WHERE id NOT IN (SELECT account FROM mail_addresses) LIMIT 500").all() as { id: string }[];
    let made = 0;
    for (const r of rows) if (this.assign(r.id, "", now, random)) made++;
    return made;
  }

  /** The account's address, made on the spot if it has none yet. `seed` (the part of the user's email before the @) only matters the first time. */
  ensureAddress(account: string, now = Date.now(), seed = ""): string {
    const have = this.db.prepare("SELECT local FROM mail_addresses WHERE account = ?").get(account)?.local;
    if (have) return `${String(have)}@${this.domain}`;
    const local = this.assign(account, seed, now);
    if (!local) throw new Error("This account has no mail address.");
    return `${local}@${this.domain}`;
  }

  private assign(account: string, seed: string, now: number, random: () => string = () => String(randomBytes(2).readUInt16BE() % 9000 + 1000)): string | undefined {
    if (!this.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(account)) return undefined;
    for (const local of candidates(seed, random)) {
      try {
        return this.tx(() => {
          const existing = this.db.prepare("SELECT local FROM mail_addresses WHERE account = ?").get(account)?.local;
          if (existing) return String(existing);
          if (this.db.prepare("SELECT 1 FROM mail_retired WHERE local = ?").get(local)) throw new Error("retired");
          this.db.prepare("INSERT INTO mail_addresses VALUES (?, ?, ?)").run(account, local, now);
          this.db.prepare("INSERT OR IGNORE INTO mail_usage (account, bytes) VALUES (?, 0)").run(account);
          return local;
        });
      } catch { /* taken or retired: the next candidate */ }
    }
    return undefined;
  }

  /** Who owns a recipient address. A name nobody has yet is looked for once (throttled) among accounts that were made since the last sweep. */
  accountFor(address: string, now = Date.now()): string | undefined {
    const a = parseAddress(address);
    if (!a || a.domain !== this.domain) return undefined;
    const find = () => this.db.prepare("SELECT account FROM mail_addresses WHERE local = ?").get(a.local)?.account as string | undefined;
    const found = find();
    if (found) return found;
    if (now - this.lastBackfill < 5000) return undefined;
    this.backfill(now);
    return find();
  }

  addressOf(account: string): string | undefined {
    const l = this.db.prepare("SELECT local FROM mail_addresses WHERE account = ?").get(account)?.local;
    return l ? `${String(l)}@${this.domain}` : undefined;
  }

  counts(): { addresses: number; messages: number; bytes: number } {
    const n = (sql: string) => Number(this.db.prepare(sql).get()!.n ?? 0);
    return { addresses: n("SELECT COUNT(*) n FROM mail_addresses"), messages: n("SELECT COUNT(*) n FROM mail_messages"), bytes: n("SELECT COALESCE(SUM(bytes),0) n FROM mail_usage") };
  }

  // ---- Inbound delivery (the account comes from the recipient lookup, never from the message) ----

  private blindFor(account: string, value: string) { return createHmac("sha256", this.indexKey).update(`${account}:${value}`).digest("hex"); }
  private accountIndex(account: string) { return createHmac("sha256", this.indexKey).update(account).digest(); }

  /** Classifies the message: spam folder with a reason, or a warning for the reader. Deterministic, reads headers only. */
  classify(i: Inbound): { folder: Folder; flag?: string; suspect?: string } {
    const m = i.parsed;
    // Only the topmost Authentication-Results counts (E-434): each receiving server adds its own above the others, so a
    // header the sender wrote sits below ours. Joining them all let a sender claim "dmarc=pass" for any From address.
    const auth = (m.headers.get("authentication-results") ?? [])[0]?.toLowerCase() ?? "";
    const fromDomain = m.from?.address.split("@")[1];
    const envDomain = i.envelopeFrom.split("@")[1]?.toLowerCase();
    if (/\bdmarc=fail\b/.test(auth)) return { folder: "spam", flag: "failed the sender's DMARC check" };
    if (fromDomain === this.domain && !/\bdmarc=pass\b/.test(auth)) return { folder: "spam", flag: `claims to be from ${this.domain} but was not verified` };
    if (/\bspf=fail\b/.test(auth) && !/\bdkim=pass\b/.test(auth)) return { folder: "spam", flag: "failed SPF and has no valid DKIM signature" };
    if (!m.from) return { folder: "spam", flag: "has no usable From address" };
    const unverified = !/\b(dmarc|dkim)=pass\b/.test(auth);
    if (fromDomain && envDomain && fromDomain !== envDomain && !envDomain.endsWith(`.${fromDomain}`) && unverified) {
      return { folder: "inbox", suspect: `the From address (${m.from.address}) does not match the sending server's address (${i.envelopeFrom}) and could not be verified` };
    }
    if (unverified && !auth) return { folder: "inbox", suspect: "the sender could not be verified" };
    return { folder: "inbox" };
  }

  deliver(account: string, i: Inbound): DeliverResult {
    const m = i.parsed;
    const mid = m.messageId ? `m:${this.blindFor(account, m.messageId.toLowerCase())}` : `h:${hash(i.raw.toString("latin1"))}`;
    const cls = i.verdict ?? this.classify(i);
    const id = randomUUID();
    // Bodies: the assistant and the search read text; the HTML is kept sanitized for display.
    const html = m.html ? sanitizeHtml(m.html) : "";
    const text = (m.text.trim() ? m.text : m.html ? plainText(m.html) : "").replace(/\r\n/g, "\n").slice(0, 200_000);
    const metas: AttachmentMeta[] = [];
    const blobs: { id: string; sealed: string }[] = [];
    const notes: string[] = [...m.problems.map((p) => `Part of the message was skipped (${p}).`)];
    if (m.truncated) notes.push("The message was cut at IMPEX's size limits.");
    for (const a of m.attachments) {
      const v = inspect(a.name, a.type, a.bytes);
      const attId = randomUUID();
      metas.push({ id: attId, name: v.name, type: v.type, kind: v.kind, size: a.bytes.length, ...(v.quarantine ? { quarantine: v.quarantine } : {}) });
      blobs.push({ id: attId, sealed: seal(this.key, a.bytes.toString("base64"), `attachment:${account}:${attId}`) });
      if (v.quarantine) notes.push(`Attachment “${v.name}” is quarantined (${v.quarantine}) and will not be opened.`);
    }
    const head: MailHead = {
      from: m.from, to: m.to.slice(0, 20), subject: m.subject, snippet: text.replace(/\s+/g, " ").trim().slice(0, 200), attachments: metas.length,
      ...(cls.flag ? { flag: cls.flag } : {}), ...(cls.suspect ? { suspect: cls.suspect } : {}),
    };
    const body: MailBody = {
      text, html, cc: m.cc.slice(0, 20), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(m.messageId ? { messageId: m.messageId } : {}),
      ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), references: m.references, attachments: metas,
      envelope: { from: i.envelopeFrom, to: i.envelopeTo }, notes,
    };
    const sealedHead = seal(this.key, head, `mail-head:${account}:${id}`);
    const sealedBody = seal(this.key, body, `mail-body:${account}:${id}`);
    const bytes = sealedHead.length + sealedBody.length + blobs.reduce((n, b) => n + b.sealed.length, 0);
    return this.tx(() => {
      if (this.db.prepare("SELECT 1 FROM mail_messages WHERE account = ? AND mid = ?").get(account, mid)) return { result: "duplicate" } as const;
      const used = Number(this.db.prepare("SELECT bytes FROM mail_usage WHERE account = ?").get(account)?.bytes ?? 0);
      const all = Number(this.db.prepare("SELECT COALESCE(SUM(bytes),0) n FROM mail_usage").get()!.n);
      const count = Number(this.db.prepare("SELECT COUNT(*) n FROM mail_messages WHERE account = ?").get(account)!.n);
      if (used + bytes > this.limits.accountBytes || all + bytes > this.limits.globalBytes || count >= this.limits.messages) return { result: "mailbox-full" } as const;
      const thread = this.threadFor(account, m, i.now, this.answeredThread(account, m.from?.address, m.subject, i.now));
      this.db.prepare("INSERT INTO mail_messages (id, account, thread, folder, direction, mid, at, read, head, body, bytes) VALUES (?, ?, ?, ?, 'in', ?, ?, 0, ?, ?, ?)")
        .run(id, account, thread, cls.folder, mid, i.now, sealedHead, sealedBody, bytes);
      for (const b of blobs) this.db.prepare("INSERT INTO mail_attachments VALUES (?, ?, ?, ?, ?)").run(b.id, account, id, b.sealed, b.sealed.length);
      if (i.link) this.photonLink(account, i.link.photonId, id, i.link.space, i.now);
      this.db.prepare("UPDATE mail_threads SET updated = ? WHERE id = ?").run(i.now, thread);
      this.db.prepare("UPDATE mail_usage SET bytes = bytes + ? WHERE account = ?").run(bytes, account);
      this.index(account, id, [m.subject, m.from?.address ?? "", m.from?.name ?? "", text.slice(0, 20_000), ...metas.map((a) => a.name)].join(" "));
      if (m.from && cls.folder !== "spam") this.touchContact(account, m.from.address, "received", i.now);
      return { result: "stored", id, folder: cls.folder, account } as const;
    });
  }

  /** Threads follow In-Reply-To / References to a message already in THIS mailbox; the subject alone never joins a thread. */
  private threadFor(account: string, m: { inReplyTo?: string | undefined; references: string[]; messageId?: string | undefined }, now: number, fallback?: string): string {
    const ids = [...(m.inReplyTo ? [m.inReplyTo] : []), ...[...m.references].reverse()];
    for (const ref of ids.slice(0, 20)) {
      const row = this.db.prepare("SELECT thread FROM mail_messages WHERE account = ? AND mid = ?").get(account, `m:${this.blindFor(account, ref.toLowerCase())}`);
      if (row) return String(row.thread);
    }
    if (fallback) return fallback;
    const id = randomUUID();
    this.db.prepare("INSERT INTO mail_threads VALUES (?, ?, ?)").run(id, account, now);
    return id;
  }

  /**
   * E-346: an answer to mail Photon sent arrives with a Message-ID of Photon's own, so no header names a message we hold.
   * It still joins the sent mail's conversation when ALL of these hold: the subject is "Re:" (or Aw:, Sv:, Fwd-free) of the
   * subject of a message this account sent in the last 30 days, and the sender is one of that message's recipients. The
   * subject alone never joins (anyone can write "Re: ..."); it only groups, never gives the sender any extra permission.
   */
  private answeredThread(account: string, from: string | undefined, subject: string, now: number): string | undefined {
    const m = /^\s*(?:re|aw|sv|antw)\s*:\s*(.+)$/i.exec(subject);
    if (!from || !m) return undefined;
    const want = normalizeSubject(m[1]!);
    if (!want) return undefined;
    const rows = this.db.prepare("SELECT id, thread, head FROM mail_messages WHERE account = ? AND direction = 'out' AND folder = 'sent' AND at > ? ORDER BY at DESC LIMIT 100").all(account, now - 30 * 86_400_000) as Record<string, unknown>[];
    for (const r of rows) {
      let head: MailHead;
      try { head = unseal<MailHead>(this.key, String(r.head), `mail-head:${account}:${String(r.id)}`); } catch { continue; }
      if (normalizeSubject(head.subject) === want && head.to.some((a) => a.address.toLowerCase() === from.toLowerCase())) return String(r.thread);
    }
    return undefined;
  }

  private index(account: string, ref: string, text: string) {
    const t = terms(this.accountIndex(account), text);
    if (!t.length) return;
    const id = Number(this.db.prepare("INSERT INTO mail_term_refs (account, ref) VALUES (?, ?) RETURNING id").get(account, ref)!.id);
    this.db.prepare("INSERT INTO mail_terms (rowid, terms) VALUES (?, ?)").run(id, t.join(" "));
  }

  private touchContact(account: string, address: string, kind: "received" | "sent", now: number) {
    const key = this.blindFor(account, address.toLowerCase());
    const sealed = seal(this.key, address.toLowerCase(), `contact:${account}:${key}`);
    this.db.prepare(`INSERT INTO mail_contacts (account, key, addr, received, sent, last) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account, key) DO UPDATE SET ${kind} = ${kind} + 1, last = excluded.last`).run(account, key, sealed, kind === "received" ? 1 : 0, kind === "sent" ? 1 : 0, now);
  }

  /** Whole-day deletion of old trash and spam (30 days). Returns how many messages went. */
  purge(now: number, olderThanMs = 30 * 86_400_000): number {
    this.db.prepare("DELETE FROM mail_events WHERE at < ?").run(now - 7 * 86_400_000);
    return this.tx(() => {
      const rows = this.db.prepare("SELECT id, account, bytes FROM mail_messages WHERE folder IN ('trash','spam') AND at < ?").all(now - olderThanMs) as { id: string; account: string; bytes: number }[];
      for (const r of rows) this.drop(r.account, r.id, r.bytes);
      return rows.length;
    });
  }

  private drop(account: string, id: string, bytes: number) {
    this.db.prepare("DELETE FROM mail_messages WHERE id = ? AND account = ?").run(id, account);
    this.db.prepare("UPDATE mail_usage SET bytes = MAX(0, bytes - ?) WHERE account = ?").run(bytes, account);
  }

  // ---- Notices (important-mail notifications, one per message, claimed before sending) ----

  /** Messages waiting to be announced, oldest first, across accounts; at most 3 tries each. */
  pendingNotices(limit = 20): { account: string; message: string }[] {
    return this.db.prepare("SELECT account, message FROM mail_notices WHERE state = 0 AND tries < 3 ORDER BY at LIMIT ?").all(limit) as { account: string; message: string }[];
  }

  /** Takes the notice for sending; false when someone else has it or it is done (no duplicate notifications). */
  claimNotice(account: string, message: string): boolean {
    return this.db.prepare("UPDATE mail_notices SET state = 2, tries = tries + 1 WHERE account = ? AND message = ? AND state = 0 AND tries < 3").run(account, message).changes === 1;
  }

  finishNotice(account: string, message: string, delivered: boolean) {
    this.db.prepare("UPDATE mail_notices SET state = ? WHERE account = ? AND message = ? AND state = 2").run(delivered ? 1 : 0, account, message);
  }

  /** Puts claims abandoned by a crash back (state 2 for over 5 minutes). */
  releaseStaleNotices(now: number) { this.db.prepare("UPDATE mail_notices SET state = 0 WHERE state = 2 AND at < ?").run(now - 5 * 60_000); }

  notify(account: string, message: string, now: number) {
    this.db.prepare("INSERT OR IGNORE INTO mail_notices (account, message, state, tries, at) VALUES (?, ?, 0, 0, ?)").run(account, message, now);
  }

  /** Accounts whose daily digest is due at `now` (their hour, UTC, not yet sent today). */
  digestsDue(now: number): string[] {
    const day = Math.floor(now / 86_400_000);
    const hour = new Date(now).getUTCHours();
    return (this.db.prepare("SELECT account FROM mail_settings WHERE digest_hour IS NOT NULL AND digest_hour <= ? AND digest_day < ?").all(hour, day) as { account: string }[]).map((r) => r.account);
  }

  claimDigest(account: string, now: number): boolean {
    return this.db.prepare("UPDATE mail_settings SET digest_day = ? WHERE account = ? AND digest_day < ?").run(Math.floor(now / 86_400_000), account, Math.floor(now / 86_400_000)).changes === 1;
  }

  // ---- Provider events (Photon, ADR-0178): duplicates, links between provider ids and stored messages, delivery results ----

  /** Takes a webhook event for processing; false when it was taken before (a retry of the same event). Old claims are dropped after a week. */
  claimEvent(id: string, now: number): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO mail_events VALUES (?, ?)").run(id, now).changes === 1;
  }

  /** Forgets a claim whose work failed, so the provider's retry of the same event is processed. */
  releaseEvent(id: string) { this.db.prepare("DELETE FROM mail_events WHERE id = ?").run(id); }

  /** Remembers that provider message `photonId` is stored message `message` of `account` (and which provider conversation it is in). */
  photonLink(account: string, photonId: string, message: string, space: string | undefined, now: number) {
    this.db.prepare("INSERT OR IGNORE INTO mail_photon VALUES (?, ?, ?, ?, ?)").run(photonId, account, message, space ?? null, now);
  }

  /** The stored message and conversation behind a provider message id, only when it belongs to `account`. */
  photonParent(account: string, photonId: string): { message: string; space: string | undefined; messageId: string | undefined } | undefined {
    const r = this.db.prepare("SELECT message, space FROM mail_photon WHERE photon_id = ? AND account = ?").get(photonId, account);
    if (!r) return undefined;
    return { message: String(r.message), space: r.space ? String(r.space) : undefined, messageId: this.box(account).get(String(r.message))?.body.messageId };
  }

  /** The provider ids of the stored message of `account` whose Message-ID is `messageId` (no angle brackets). */
  photonByMessageId(account: string, messageId: string): { photonId: string; space: string | undefined } | undefined {
    const row = this.db.prepare("SELECT id FROM mail_messages WHERE account = ? AND mid = ?").get(account, `m:${this.blindFor(account, messageId.toLowerCase())}`);
    return row ? this.photonOf(account, String(row.id)) : undefined;
  }

  /** The provider ids of a stored message of `account`. */
  photonOf(account: string, message: string): { photonId: string; space: string | undefined } | undefined {
    const r = this.db.prepare("SELECT photon_id, space FROM mail_photon WHERE account = ? AND message = ?").get(account, message);
    return r ? { photonId: String(r.photon_id), space: r.space ? String(r.space) : undefined } : undefined;
  }

  /** The send that produced provider message `providerId`. */
  sendOf(providerId: string): { send: string; account: string; message: string } | undefined {
    const r = this.db.prepare("SELECT id, account, message FROM mail_sends WHERE provider_id = ? AND state = 'sent'").get(providerId);
    return r ? { send: String(r.id), account: String(r.account), message: String(r.message) } : undefined;
  }

  /**
   * Records what the provider says happened to a sent message. A result is final: delivered, failed or partial never change back
   * to "dispatched" if an old event arrives late. Returns the owner of the message, or undefined for an id we never sent.
   */
  recordDelivery(providerId: string, state: "dispatched" | "delivered" | "failed" | "partial", detail: string, confirmed: number | undefined, now: number): { account: string; message: string; changed: boolean } | undefined {
    const send = this.sendOf(providerId);
    if (!send) return undefined;
    const prior = this.db.prepare("SELECT state FROM mail_delivery WHERE provider_id = ?").get(providerId)?.state as string | undefined;
    if (prior && prior !== "dispatched" && state === "dispatched") return { account: send.account, message: send.message, changed: false };
    if (prior === state) return { account: send.account, message: send.message, changed: false };
    this.db.prepare(`INSERT INTO mail_delivery (provider_id, account, message, state, detail, confirmed, told, at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(provider_id) DO UPDATE SET state = excluded.state, detail = excluded.detail, confirmed = excluded.confirmed, at = excluded.at,
        told = CASE WHEN excluded.state = mail_delivery.state THEN mail_delivery.told ELSE 0 END`).run(providerId, send.account, send.message, state, detail.slice(0, 120), confirmed ?? null, now);
    return { account: send.account, message: send.message, changed: true };
  }

  /** Delivery results not yet handled by the notifier (failures and partial deliveries are told; successes only to accounts that asked for every notice). */
  deliveryNotices(limit = 20): { providerId: string; account: string; message: string; state: string; confirmed: number | null }[] {
    return (this.db.prepare("SELECT provider_id, account, message, state, confirmed FROM mail_delivery WHERE told = 0 AND state IN ('failed','partial','delivered') ORDER BY at LIMIT ?").all(limit) as Record<string, unknown>[])
      .map((r) => ({ providerId: String(r.provider_id), account: String(r.account), message: String(r.message), state: String(r.state), confirmed: r.confirmed === null ? null : Number(r.confirmed) }));
  }

  /** Marks a delivery notice told; false when someone else did (no duplicate notice). */
  claimDeliveryNotice(providerId: string): boolean {
    return this.db.prepare("UPDATE mail_delivery SET told = 1 WHERE provider_id = ? AND told = 0").run(providerId).changes === 1;
  }

  /** Sent through the provider more than `olderThan` ago and still without a delivery result: asked about again, in case an event was lost. */
  unsettledSends(olderThan: number, limit = 10): { providerId: string; account: string }[] {
    return (this.db.prepare(`SELECT s.provider_id AS pid, s.account AS account FROM mail_sends s LEFT JOIN mail_delivery d ON d.provider_id = s.provider_id
      WHERE s.state = 'sent' AND s.provider = 'photon' AND s.provider_id IS NOT NULL AND s.at < ? AND s.at > ? AND (d.state IS NULL OR d.state = 'dispatched') ORDER BY s.at LIMIT ?`)
      .all(olderThan, olderThan - 3 * 86_400_000, limit) as Record<string, unknown>[]).map((r) => ({ providerId: String(r.pid), account: String(r.account) }));
  }

  setMeta(key: string, value: string, now: number) {
    this.db.prepare("INSERT INTO mail_meta VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at").run(key, value, now);
  }
  getMeta(key: string): { value: string; at: number } | undefined {
    const r = this.db.prepare("SELECT value, at FROM mail_meta WHERE key = ?").get(key);
    return r ? { value: String(r.value), at: Number(r.at) } : undefined;
  }

  /** The only way to reach one account's mail; the id must come from an authenticated session. */
  box(account: string): Mailbox {
    if (!account) throw new Error("No account.");
    const hooks: Hooks = { index: this.index.bind(this), thread: this.threadFor.bind(this), drop: this.drop.bind(this) };
    return new Mailbox(this, this.db, this.key, this.accountIndex(account), account, (v) => this.blindFor(account, v), (a, kind, now) => this.touchContact(account, a, kind, now), hooks);
  }
}

interface Hooks { index(account: string, ref: string, text: string): void; thread(account: string, m: { inReplyTo?: string | undefined; references: string[] }, now: number): string; drop(account: string, id: string, bytes: number): void }

export interface ListOptions { folder?: Folder; unread?: boolean; limit?: number; before?: number; since?: number }

export class Mailbox {
  readonly account: string;
  private readonly store: MailStore;
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly index: Buffer;
  private readonly blind: (v: string) => string;
  private readonly touch: (address: string, kind: "received" | "sent", now: number) => void;
  private readonly hooks: Hooks;

  constructor(store: MailStore, db: DatabaseSync, key: Buffer, index: Buffer, account: string, blind: (v: string) => string,
    touch: (address: string, kind: "received" | "sent", now: number) => void, hooks: Hooks) {
    this.store = store; this.db = db; this.key = key; this.index = index; this.account = account; this.blind = blind; this.touch = touch; this.hooks = hooks;
  }

  address(): string { return this.store.ensureAddress(this.account); }

  private head(r: Record<string, unknown>): MailMessage {
    const id = String(r.id);
    const head = unseal<MailHead>(this.key, String(r.head), `mail-head:${this.account}:${id}`);
    return { ...head, id, thread: String(r.thread), folder: String(r.folder) as Folder, direction: String(r.direction) as "in" | "out", at: Number(r.at), read: Boolean(r.read), bytes: Number(r.bytes) };
  }

  list(o: ListOptions = {}): MailMessage[] {
    const limit = Math.min(Math.max(o.limit ?? 20, 1), 100);
    const rows = this.db.prepare(`SELECT id, thread, folder, direction, at, read, head, bytes FROM mail_messages WHERE account = ?
      AND folder = ? ${o.unread ? "AND read = 0" : ""} ${o.before ? "AND at < ?" : ""} ${o.since ? "AND at >= ?" : ""}
      ORDER BY at DESC LIMIT ?`).all(...[this.account, o.folder ?? "inbox", ...(o.before ? [o.before] : []), ...(o.since ? [o.since] : []), limit]) as Record<string, unknown>[];
    return rows.map((r) => this.head(r));
  }

  counts(): Record<Folder, { total: number; unread: number }> {
    const out = Object.fromEntries(FOLDERS.map((f) => [f, { total: 0, unread: 0 }])) as Record<Folder, { total: number; unread: number }>;
    for (const r of this.db.prepare("SELECT folder, COUNT(*) n, SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END) u FROM mail_messages WHERE account = ? GROUP BY folder").all(this.account)) {
      out[String(r.folder) as Folder] = { total: Number(r.n), unread: Number(r.u ?? 0) };
    }
    return out;
  }

  get(id: string): FullMessage | undefined {
    const r = this.db.prepare("SELECT id, thread, folder, direction, at, read, head, body, bytes FROM mail_messages WHERE id = ? AND account = ?").get(id, this.account);
    if (!r) return undefined;
    return { ...this.head(r), body: unseal<MailBody>(this.key, String(r.body), `mail-body:${this.account}:${String(r.id)}`) };
  }

  /** The newest message first-first order of a conversation, oldest first. */
  thread(threadId: string, limit = 30): MailMessage[] {
    const rows = this.db.prepare("SELECT id, thread, folder, direction, at, read, head, bytes FROM mail_messages WHERE account = ? AND thread = ? AND folder != 'trash' ORDER BY at LIMIT ?").all(this.account, threadId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.head(r));
  }

  /** Words of the query against sealed-index terms of this account; folder defaults to everything except trash and spam. */
  search(query: string, o: { folder?: Folder; limit?: number } = {}): MailMessage[] {
    const t = terms(this.index, query);
    if (!t.length) return [];
    const refs = this.db.prepare(`SELECT r.ref AS ref FROM mail_terms f JOIN mail_term_refs r ON r.id = f.rowid
      WHERE mail_terms MATCH ? AND r.account = ? LIMIT 400`).all(t.map((x) => `"${x}"`).join(" AND "), this.account) as { ref: string }[];
    const out: MailMessage[] = [];
    for (const { ref } of refs) {
      const r = this.db.prepare(`SELECT id, thread, folder, direction, at, read, head, bytes FROM mail_messages WHERE id = ? AND account = ?
        ${o.folder ? "AND folder = ?" : "AND folder NOT IN ('trash','spam')"}`).get(...[ref, this.account, ...(o.folder ? [o.folder] : [])]);
      if (r) out.push(this.head(r));
    }
    return out.sort((a, b) => b.at - a.at).slice(0, Math.min(o.limit ?? 10, 50));
  }

  setRead(id: string, read: boolean): boolean {
    return this.db.prepare("UPDATE mail_messages SET read = ? WHERE id = ? AND account = ?").run(read ? 1 : 0, id, this.account).changes === 1;
  }

  move(id: string, folder: Folder): boolean {
    if (!FOLDERS.includes(folder)) throw new Error("Unknown folder.");
    const row = this.db.prepare("SELECT folder, direction FROM mail_messages WHERE id = ? AND account = ?").get(id, this.account);
    if (!row) return false;
    if (row.folder === "drafts" && folder !== "trash") throw new Error("A draft can only be deleted; edit it by making a new one.");
    // Mail we sent stays in "sent" or "trash"/"archive"; it never lands in the inbox.
    if (row.direction === "out" && (folder === "inbox" || folder === "spam")) throw new Error("A sent message cannot go there.");
    return this.db.prepare("UPDATE mail_messages SET folder = ? WHERE id = ? AND account = ?").run(folder, id, this.account).changes === 1;
  }

  /** From the trash for good; anything else goes to the trash first. */
  remove(id: string): "trashed" | "deleted" | "missing" {
    const row = this.db.prepare("SELECT folder, bytes FROM mail_messages WHERE id = ? AND account = ?").get(id, this.account);
    if (!row) return "missing";
    if (row.folder !== "trash") { this.db.prepare("UPDATE mail_messages SET folder = 'trash' WHERE id = ? AND account = ?").run(id, this.account); return "trashed"; }
    this.store.tx(() => this.hooks.drop(this.account, id, Number(row.bytes)));
    return "deleted";
  }

  /** One attachment's bytes, only when it is not quarantined and belongs to a message of this mailbox. */
  attachment(messageId: string, attachmentId: string): { meta: AttachmentMeta; bytes: Buffer } | undefined {
    const msg = this.get(messageId);
    const meta = msg?.body.attachments.find((a) => a.id === attachmentId);
    if (!msg || !meta || meta.quarantine) return undefined;
    const row = this.db.prepare("SELECT data FROM mail_attachments WHERE id = ? AND account = ? AND message = ?").get(attachmentId, this.account, messageId);
    if (!row) return undefined;
    return { meta, bytes: Buffer.from(unseal<string>(this.key, String(row.data), `attachment:${this.account}:${attachmentId}`), "base64") };
  }

  // ---- Drafts and sent mail ----

  /** Stores a draft (immutable: a change is a new draft). Files are checked like inbound attachments; quarantined ones are refused. */
  saveDraft(d: { to: string[]; cc?: string[]; subject: string; text: string; inReplyTo?: string; references?: string[]; files?: { name: string; type: string; bytes: Buffer }[] }, now: number): MailMessage {
    const id = randomUUID();
    const metas: AttachmentMeta[] = [];
    const blobs: { id: string; sealed: string }[] = [];
    for (const f of d.files ?? []) {
      if (f.bytes.length > this.store.limits.attachmentBytes) throw new MailQuotaError(`“${f.name}” is too large to attach.`);
      const v = inspect(f.name, f.type, f.bytes);
      if (v.quarantine) throw new Error(`“${v.name}” cannot be attached (${v.quarantine}).`);
      const attId = randomUUID();
      metas.push({ id: attId, name: v.name, type: f.type.slice(0, 100) || v.type, kind: v.kind, size: f.bytes.length });
      blobs.push({ id: attId, sealed: seal(this.key, f.bytes.toString("base64"), `attachment:${this.account}:${attId}`) });
    }
    const to = d.to.map((a) => ({ address: a.toLowerCase(), name: "" }));
    const head: MailHead = { from: { address: this.address(), name: "" }, to, subject: d.subject, snippet: d.text.replace(/\s+/g, " ").trim().slice(0, 200), attachments: metas.length };
    const body: MailBody = { text: d.text, html: "", cc: (d.cc ?? []).map((a) => ({ address: a.toLowerCase(), name: "" })), messageId: `${id}@${this.store.domain}`, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo } : {}), references: d.references ?? [], attachments: metas, notes: [] };
    const sealedHead = seal(this.key, head, `mail-head:${this.account}:${id}`);
    const sealedBody = seal(this.key, body, `mail-body:${this.account}:${id}`);
    const bytes = sealedHead.length + sealedBody.length + blobs.reduce((n, b) => n + b.sealed.length, 0);
    return this.store.tx(() => {
      const used = Number(this.db.prepare("SELECT bytes FROM mail_usage WHERE account = ?").get(this.account)?.bytes ?? 0);
      if (used + bytes > this.store.limits.accountBytes) throw new MailQuotaError("Your mailbox is full. Delete old mail to make room.");
      // One live draft at a time: a new one replaces the older ones (they go to the trash), so "send" can only mean the one just shown.
      this.db.prepare("UPDATE mail_messages SET folder = 'trash' WHERE account = ? AND folder = 'drafts'").run(this.account);
      const thread = this.hooks.thread(this.account, { references: body.references, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo } : {}) }, now);
      this.db.prepare("INSERT INTO mail_messages (id, account, thread, folder, direction, mid, at, read, head, body, bytes) VALUES (?, ?, ?, 'drafts', 'out', ?, ?, 1, ?, ?, ?)")
        .run(id, this.account, thread, `m:${this.blind(`${id}@${this.store.domain}`)}`, now, sealedHead, sealedBody, bytes);
      for (const b of blobs) this.db.prepare("INSERT INTO mail_attachments VALUES (?, ?, ?, ?, ?)").run(b.id, this.account, id, b.sealed, b.sealed.length);
      this.db.prepare("UPDATE mail_usage SET bytes = bytes + ? WHERE account = ?").run(bytes, this.account);
      this.hooks.index(this.account, id, `${d.subject} ${d.to.join(" ")} ${d.text.slice(0, 20_000)}`);
      return this.head(this.db.prepare("SELECT id, thread, folder, direction, at, read, head, bytes FROM mail_messages WHERE id = ?").get(id)!);
    });
  }

  /** The one message of this mailbox whose id starts with `prefix` (at least 6 characters), or undefined when none or several do. */
  find(prefix: string): string | undefined {
    if (!/^[0-9a-f-]{6,36}$/i.test(prefix)) return undefined;
    const rows = this.db.prepare("SELECT id FROM mail_messages WHERE account = ? AND id LIKE ? LIMIT 2").all(this.account, `${prefix.toLowerCase()}%`) as { id: string }[];
    return rows.length === 1 ? rows[0]!.id : undefined;
  }

  /** The newest draft that is still a draft (the only one `email_send` may send). */
  newestDraft(): MailMessage | undefined {
    const r = this.db.prepare("SELECT id, thread, folder, direction, at, read, head, bytes FROM mail_messages WHERE account = ? AND folder = 'drafts' ORDER BY at DESC, rowid DESC LIMIT 1").get(this.account);
    return r ? this.head(r) : undefined;
  }

  /** Names and bytes of a draft's attachments, for the sender. */
  draftFiles(id: string): { name: string; type: string; bytes: Buffer }[] {
    const msg = this.get(id);
    if (!msg) return [];
    return msg.body.attachments.flatMap((m) => {
      const row = this.db.prepare("SELECT data FROM mail_attachments WHERE id = ? AND account = ? AND message = ?").get(m.id, this.account, id);
      return row ? [{ name: m.name, type: m.type, bytes: Buffer.from(unseal<string>(this.key, String(row.data), `attachment:${this.account}:${m.id}`), "base64") }] : [];
    });
  }

  /** Records a send attempt before the provider is called (so a crash leaves a trace, never a silent send). */
  startSend(message: string, now: number): string {
    const id = randomUUID();
    this.db.prepare("INSERT INTO mail_sends VALUES (?, ?, ?, 'sending', NULL, NULL, NULL, ?)").run(id, this.account, message, now);
    return id;
  }

  /** Sent and delivered to the provider: the draft becomes sent mail, with the provider's own message id as evidence. */
  finishSend(send: string, message: string, provider: string, providerId: string, to: string[], now: number) {
    this.store.tx(() => {
      this.db.prepare("UPDATE mail_sends SET state = 'sent', provider = ?, provider_id = ?, at = ? WHERE id = ? AND account = ?").run(provider, providerId, now, send, this.account);
      this.db.prepare("UPDATE mail_messages SET folder = 'sent', at = ? WHERE id = ? AND account = ? AND folder = 'drafts'").run(now, message, this.account);
      // A provider that assigns its own Message-ID (Brevo does) would otherwise leave replies without a thread: the sent message
      // answers to that id from now on. Another message that already holds it keeps it.
      if (/^[^@\s<>]{1,200}@[^@\s<>]{1,200}$/.test(providerId)) {
        this.db.prepare("UPDATE OR IGNORE mail_messages SET mid = ? WHERE id = ? AND account = ?").run(`m:${this.blind(providerId.toLowerCase())}`, message, this.account);
      }
      for (const a of to) this.touch(a, "sent", now);
    });
  }

  failSend(send: string, state: "rejected" | "unavailable" | "unknown", detail: string, now: number) {
    this.db.prepare("UPDATE mail_sends SET state = ?, detail = ?, at = ? WHERE id = ? AND account = ?").run(state, detail.slice(0, 200), now, send, this.account);
  }

  /** What the provider reported for a sent message of this mailbox (delivered, failed, partial or still dispatched), if anything. */
  deliveryOf(message: string): { state: string; detail: string; confirmed: number | null; at: number } | undefined {
    const r = this.db.prepare("SELECT state, detail, confirmed, at FROM mail_delivery WHERE account = ? AND message = ?").get(this.account, message);
    return r ? { state: String(r.state), detail: String(r.detail ?? ""), confirmed: r.confirmed === null ? null : Number(r.confirmed), at: Number(r.at) } : undefined;
  }

  /** The latest recorded send state of a draft, or undefined when it was never tried. */
  sendState(message: string): string | undefined {
    const r = this.db.prepare("SELECT state FROM mail_sends WHERE account = ? AND message = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(this.account, message);
    return r ? String(r.state) : undefined;
  }

  sends(limit = 10): { id: string; message: string; state: string; provider?: string; providerId?: string; at: number }[] {
    return (this.db.prepare("SELECT id, message, state, provider, provider_id, at FROM mail_sends WHERE account = ? ORDER BY at DESC LIMIT ?").all(this.account, limit) as Record<string, unknown>[])
      .map((r) => ({ id: String(r.id), message: String(r.message), state: String(r.state), ...(r.provider ? { provider: String(r.provider) } : {}), ...(r.provider_id ? { providerId: String(r.provider_id) } : {}), at: Number(r.at) }));
  }

  /** True when the user has mailed this address before (an earlier send, which they approved) or it is theirs. */
  hasMailed(address: string): boolean {
    const r = this.db.prepare("SELECT sent FROM mail_contacts WHERE account = ? AND key = ?").get(this.account, this.blind(address.toLowerCase()));
    return Number(r?.sent ?? 0) > 0;
  }

  /** True when this address has written to the user (not spam), for "reply" and "forward" context only. */
  hasWrittenToMe(address: string): boolean {
    const r = this.db.prepare("SELECT received FROM mail_contacts WHERE account = ? AND key = ?").get(this.account, this.blind(address.toLowerCase()));
    return Number(r?.received ?? 0) > 0;
  }

  /** Whether an address belongs to one of this user's earlier correspondents; used to rank importance. */
  known(address: string): boolean { return this.hasMailed(address); }

  // ---- Settings ----

  settings(): { notify: NotifyMode; digestHour: number | null } {
    const r = this.db.prepare("SELECT notify, digest_hour FROM mail_settings WHERE account = ?").get(this.account);
    return { notify: (r ? String(r.notify) : "off") as NotifyMode, digestHour: r && r.digest_hour !== null ? Number(r.digest_hour) : null };
  }

  setSettings(s: { notify?: NotifyMode; digestHour?: number | null }) {
    this.db.prepare("INSERT OR IGNORE INTO mail_settings (account) VALUES (?)").run(this.account);
    if (s.notify) this.db.prepare("UPDATE mail_settings SET notify = ? WHERE account = ?").run(s.notify, this.account);
    if (s.digestHour !== undefined) this.db.prepare("UPDATE mail_settings SET digest_hour = ? WHERE account = ?").run(s.digestHour, this.account);
  }

  usage(): { bytes: number; limit: number } {
    return { bytes: Number(this.db.prepare("SELECT bytes FROM mail_usage WHERE account = ?").get(this.account)?.bytes ?? 0), limit: this.store.limits.accountBytes };
  }
}
