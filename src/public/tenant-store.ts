// Per-account data of the public platform (ADR-0096): conversations, messages and layered memory in the accounts
// database, so deleting an account cascades through everything it owns.
//
// Isolation, three ways:
// 1. A Tenant object is made for one account id, taken from the session by the server; no method takes an account.
//    Every statement has `account = ?` bound to that id.
// 2. Every stored text is sealed with its account and row in the AES-GCM associated data (seal.ts), so a row that
//    reaches the wrong account does not open.
// 3. Search terms are HMACs under a per-account key: one account's index tokens never match another's query.
//
// Memory layers: active context and recent messages (messages), long-term facts and decisions, preferences and
// instructions, rules (always recalled), project and business memory (scoped). Text the assistant proposes is stored
// unconfirmed and is never recalled as a fact until the user confirms it. An update supersedes, never overwrites.
import { createHmac, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { seal, subkey, unseal } from "./seal.ts";
import { asksAboutThem, OPENS_SOMETHING } from "../shared/lasting.ts";
import { containsCredential } from "../shared/logger.ts";
import { doubts, topicOf } from "../shared/memory-topics.ts";
import { notesFor } from "../shared/notes.ts";
import { quotesMessage } from "../shared/quoted.ts";
import { byTime, earlier, mostOf, readAsk, WHOLE_DAY, without, type Earlier, type Found } from "../shared/recall.ts";
import { wordsOf } from "../shared/words.ts";
import { KEPT_FILES } from "./kept-files.ts";
import { immediate } from "./sqlite-tx.ts";
import { KeptMeanings, TALK_SCHEMA, TalkIndex, type StoredTalk } from "./talk-index.ts";

export type Layer = "fact" | "preference" | "instruction" | "rule" | "decision" | "project" | "business";
const ALWAYS: readonly Layer[] = ["rule", "instruction", "preference"];
export type Role = "user" | "assistant";

export interface Memory {
  id: string; layer: Layer; scope: string; text: string; source: "user" | "assistant";
  confirmed: boolean; disabled: boolean; supersededBy?: string; created: number; updated: number;
  /** ADR-0255: only true until this time; from then on it is not recalled (the user still sees it, to correct or delete). */
  expires?: number;
  /** When the user last confirmed it (or wrote it): the date its freshness counts from. */
  verified: number;
  /** Set by `memories()`: its time has passed. */
  expired?: boolean;
}

/**
 * Why this memory should be doubted, in words ("assumption", "not confirmed since 2026-03-01, may be outdated"), empty for
 * a sound one. A suggestion IMPEX wrote and the user has not confirmed is an assumption; a project, business or similar
 * memory nobody has confirmed for longer than its topic allows is stale (src/memory/topics.ts).
 */
export function tenantDoubt(m: Memory, now: number): string {
  const kind = m.layer === "instruction" || m.layer === "rule" ? "instruction" : m.layer === "preference" ? "preference" : "fact";
  const topic = m.layer === "project" || m.layer === "business" || m.layer === "decision" ? m.layer : undefined;
  const verifiedIso = new Date(m.verified).toISOString();
  return doubts({ text: m.text, kind, ...(topic ? { topic } : { topic: topicOf(m.text, kind) }), createdAt: new Date(m.created).toISOString(), updatedAt: verifiedIso, ...(m.confirmed ? { confirmedAt: verifiedIso } : {}), source: m.source === "assistant" ? "model" : "owner", ...(m.confirmed ? { confidence: "confirmed" as const } : { confidence: "tentative" as const }) }, now, { assumption: true });
}
export interface Conversation { id: string; title: string; created: number; updated: number; archived: boolean }
export interface StoredMessage { id: number; role: Role; text: string; at: number }
/** A document sent in a conversation, without its text (kept-files.ts). */
export interface KeptFile { id: string; name: string; at: number; chars: number }

export interface TenantLimits {
  /** Bytes one account may store (sealed size). */
  tenantBytes: number;
  /** Bytes all accounts together may store: protects the disk the server needs for itself. */
  globalBytes: number;
  conversations: number;
  memories: number;
  /** Share of tenantBytes at which the user is warned. */
  warnAt: number;
}
export const DEFAULT_LIMITS: TenantLimits = { tenantBytes: 25 * 1024 * 1024, globalBytes: 8 * 1024 ** 3, conversations: 2_000, memories: 5_000, warnAt: 0.8 };

export class QuotaError extends Error {}
export class NotFound extends Error {}

const STOP = new Set("a an and are as at be but by for from has have i in is it its me my of on or our so that the their this to was we were what when where which who will with you your".split(" "));

/** Normalised words of a text as index tokens under one account's key (deduplicated, at most 200). */
export function terms(key: Buffer, text: string): string[] {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = new Set<string>();
  for (const w of words) {
    if (w.length < 2 || STOP.has(w)) continue;
    out.add(`t${createHmac("sha256", key).update(w).digest("hex").slice(0, 20)}`);
    if (out.size >= 200) break;
  }
  return [...out];
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS storage (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, bytes INTEGER NOT NULL DEFAULT 0, provisioned INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS storage_total (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL);
INSERT OR IGNORE INTO storage_total VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS storage_total_add AFTER UPDATE OF bytes ON storage BEGIN UPDATE storage_total SET bytes = MAX(0, bytes + new.bytes - old.bytes); END;
CREATE TRIGGER IF NOT EXISTS storage_total_drop AFTER DELETE ON storage BEGIN UPDATE storage_total SET bytes = MAX(0, bytes - old.bytes); END;
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, title TEXT NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS conversations_account ON conversations(account, updated DESC);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, role TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, bytes INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation, id);
CREATE INDEX IF NOT EXISTS messages_account ON messages(account);
CREATE TABLE IF NOT EXISTS kept_files (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, name TEXT NOT NULL, body TEXT NOT NULL,
  at INTEGER NOT NULL, chars INTEGER NOT NULL, bytes INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS kept_files_conversation ON kept_files(conversation, at);
CREATE INDEX IF NOT EXISTS kept_files_account ON kept_files(account);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, layer TEXT NOT NULL, scope TEXT NOT NULL,
  body TEXT NOT NULL, source TEXT NOT NULL, confirmed INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, superseded_by TEXT,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, bytes INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS memories_account ON memories(account, layer);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_terms USING fts5(terms, tokenize = 'ascii');
CREATE TABLE IF NOT EXISTS term_refs (id INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, ref TEXT NOT NULL UNIQUE);
CREATE TRIGGER IF NOT EXISTS term_refs_gone AFTER DELETE ON term_refs BEGIN DELETE FROM memory_terms WHERE rowid = old.id; END;
CREATE TRIGGER IF NOT EXISTS memories_gone AFTER DELETE ON memories BEGIN DELETE FROM term_refs WHERE ref = 'k' || old.id; END;
CREATE TRIGGER IF NOT EXISTS messages_gone AFTER DELETE ON messages BEGIN DELETE FROM term_refs WHERE ref = 'm' || old.id; END;
`;

export class TenantStore {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly indexKey: Buffer;
  /** What the messages of those who wrote last mean, in memory only. */
  readonly meanings = new KeptMeanings();
  readonly limits: TenantLimits;

  constructor(db: DatabaseSync, key: Buffer, limits: Partial<TenantLimits> = {}) {
    this.db = db;
    this.key = subkey(key, "tenant-data");
    this.indexKey = subkey(key, "tenant-index");
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    db.exec(SCHEMA + TALK_SCHEMA);
    // Added after launch: an account that ever asked for privacy (Tenant.markPrivate).
    if (!(db.prepare("PRAGMA table_info(storage)").all() as { name: string }[]).some((c) => c.name === "private")) {
      db.exec("ALTER TABLE storage ADD COLUMN private INTEGER NOT NULL DEFAULT 0");
    }
    // ADR-0255: a memory can end, and says when it was last confirmed. Older rows read as confirmed when they were written.
    const memoryColumns = (db.prepare("PRAGMA table_info(memories)").all() as { name: string }[]).map((c) => c.name);
    if (!memoryColumns.includes("expires")) db.exec("ALTER TABLE memories ADD COLUMN expires INTEGER");
    if (!memoryColumns.includes("verified")) db.exec("ALTER TABLE memories ADD COLUMN verified INTEGER");
  }

  /** Everything a new account needs, made once: storage accounting and a first conversation. */
  provision(account: string, now = Date.now()) {
    const made = this.db.prepare("INSERT OR IGNORE INTO storage (account, bytes, provisioned) VALUES (?, 0, ?)").run(account, now);
    if (made.changes) this.tenant(account).createConversation("New conversation", now);
  }

  /** The only way to reach an account's data; the id must come from an authenticated session. */
  tenant(account: string): Tenant {
    if (!account) throw new Error("No account.");
    return new Tenant(this.db, this.key, createHmac("sha256", this.indexKey).update(account).digest(), account, this.limits, this.meanings);
  }

  /** Documents past their time go, with the storage they used. Run at the start and once a day. */
  pruneFiles(now = Date.now()) {
    const before = now - KEPT_FILES.days * 86_400_000;
    immediate(this.db, () => {
      this.db.prepare(`UPDATE storage SET bytes = MAX(0, bytes - (SELECT SUM(k.bytes) FROM kept_files k WHERE k.account = storage.account AND k.at < ?))
        WHERE account IN (SELECT account FROM kept_files WHERE at < ?)`).run(before, before);
      this.db.prepare("DELETE FROM kept_files WHERE at < ?").run(before);
    });
  }

  /** Counts for the operator: never any content. */
  totals(): { accounts: number; bytes: number; conversations: number; memories: number } {
    const n = (sql: string) => Number(this.db.prepare(sql).get()!.n ?? 0);
    return {
      accounts: n("SELECT COUNT(*) n FROM storage"), bytes: n("SELECT COALESCE(SUM(bytes), 0) n FROM storage"),
      conversations: n("SELECT COUNT(*) n FROM conversations"), memories: n("SELECT COUNT(*) n FROM memories"),
    };
  }
}

interface Recall extends Pick<Earlier, "missing" | "then"> {
  /** Rules, instructions and preferences: always. */
  rules: Memory[];
  /** Notes that belong to the request, the best first. */
  relevant: Memory[];
  /** Earlier exchanges that belong to it, oldest first. */
  messages: Found<StoredTalk>[];
}
export interface RecallOptions {
  scope?: string;
  /** Notes at most; for a search, exchanges too. */
  limit?: number;
  maxRules?: number;
  now?: number;
  /** The person's time zone: "yesterday" is a day of theirs. */
  zone?: string;
  /** What they wrote just before, oldest first. */
  before?: readonly string[];
  /** What IMPEX wrote just before, oldest first. */
  answers?: readonly string[];
  /** Messages the asker has in front of them. */
  seen?: ReadonlySet<number>;
  /** The message that is being answered, as it is stored. */
  mine?: number;
  /** These are words somebody looks things up with, not a message. */
  searching?: boolean;
}
/** Newest notes that are read to find those that belong to a request; older ones are found by exact words. */
const NOTES_READ = 500;

export class Tenant {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly index: Buffer;
  readonly account: string;
  private readonly limits: TenantLimits;
  private readonly meanings: KeptMeanings;

  constructor(db: DatabaseSync, key: Buffer, index: Buffer, account: string, limits: TenantLimits, meanings: KeptMeanings) {
    this.db = db; this.key = key; this.index = index; this.account = account; this.limits = limits; this.meanings = meanings;
  }

  private tx<T>(work: () => T): T { return immediate(this.db, work); }
  private talk(mine?: number): TalkIndex {
    return new TalkIndex({ db: this.db, account: this.account, key: this.index, open: (r) => this.readMessage(r), meanings: this.meanings, ...(mine === undefined ? {} : { mine }) });
  }

  /** Inside a transaction: reserve bytes for this account, or throw. */
  private charge(bytes: number) {
    if (bytes <= 0) { this.db.prepare("UPDATE storage SET bytes = MAX(0, bytes + ?) WHERE account = ?").run(bytes, this.account); return; }
    const row = this.db.prepare("SELECT bytes FROM storage WHERE account = ?").get(this.account);
    if (!row) throw new NotFound("This account is not set up.");
    if (Number(row.bytes) + bytes > this.limits.tenantBytes) throw new QuotaError("Your storage is full. Delete old conversations or memories to make room.");
    const all = Number(this.db.prepare("SELECT bytes n FROM storage_total WHERE id = 1").get()!.n); // kept by triggers: no scan of every account
    if (all + bytes > this.limits.globalBytes) throw new QuotaError("IMPEX's storage is full right now; new data cannot be saved. Your existing data is safe.");
    this.db.prepare("UPDATE storage SET bytes = bytes + ? WHERE account = ?").run(bytes, this.account);
  }

  private indexText(ref: string, text: string) {
    const t = terms(this.index, text);
    if (!t.length) return;
    // The index row's rowid is the ref's id, so deleting a memory or message removes its terms by key, never by scan.
    const id = Number(this.db.prepare("INSERT INTO term_refs (account, ref) VALUES (?, ?) RETURNING id").get(this.account, ref)!.id);
    this.db.prepare("INSERT INTO memory_terms (rowid, terms) VALUES (?, ?)").run(id, t.join(" "));
  }

  /**
   * Privacy is kept for the whole account once asked for: a private message is later sent again as history, as
   * recalled earlier text and through memory, so every later model call of the account goes only to providers that do
   * not keep or train on prompts.
   */
  markPrivate() { this.db.prepare("UPDATE storage SET private = 1 WHERE account = ?").run(this.account); }
  isPrivate(): boolean { return Number(this.db.prepare("SELECT private FROM storage WHERE account = ?").get(this.account)?.private ?? 0) === 1; }

  usage(): { bytes: number; limit: number; warn: boolean } {
    const bytes = Number(this.db.prepare("SELECT bytes FROM storage WHERE account = ?").get(this.account)?.bytes ?? 0);
    return { bytes, limit: this.limits.tenantBytes, warn: bytes >= this.limits.tenantBytes * this.limits.warnAt };
  }

  // ---- Conversations ----

  createConversation(title: string, now = Date.now()): Conversation {
    const id = randomUUID();
    const sealed = seal(this.key, title.slice(0, 200), `conversation:${this.account}:${id}`);
    return this.tx(() => {
      const count = Number(this.db.prepare("SELECT COUNT(*) n FROM conversations WHERE account = ?").get(this.account)!.n);
      if (count >= this.limits.conversations) throw new QuotaError(`You have ${count} conversations, the limit. Delete some first.`);
      this.charge(sealed.length);
      this.db.prepare("INSERT INTO conversations VALUES (?, ?, ?, ?, ?, 0, ?)").run(id, this.account, sealed, now, now, sealed.length);
      return { id, title: title.slice(0, 200), created: now, updated: now, archived: false };
    });
  }

  private readConversation(r: Record<string, unknown>): Conversation {
    const id = String(r.id);
    return { id, title: unseal<string>(this.key, String(r.title), `conversation:${this.account}:${id}`), created: Number(r.created), updated: Number(r.updated), archived: Boolean(r.archived) };
  }

  conversation(id: string): Conversation | undefined {
    const r = this.db.prepare("SELECT * FROM conversations WHERE id = ? AND account = ?").get(id, this.account);
    return r ? this.readConversation(r) : undefined;
  }

  /** Newest first, a page at a time (keyset on the update time). */
  conversations(o: { limit?: number; before?: number; archived?: boolean } = {}): Conversation[] {
    const rows = this.db.prepare(`SELECT * FROM conversations WHERE account = ? AND archived = ? AND updated < ? ORDER BY updated DESC LIMIT ?`)
      .all(this.account, o.archived ? 1 : 0, o.before ?? Number.MAX_SAFE_INTEGER, Math.min(o.limit ?? 50, 200));
    return rows.map((r) => this.readConversation(r));
  }

  renameConversation(id: string, title: string): boolean {
    const sealed = seal(this.key, title.slice(0, 200), `conversation:${this.account}:${id}`);
    return this.tx(() => {
      const r = this.db.prepare("SELECT bytes FROM conversations WHERE id = ? AND account = ?").get(id, this.account);
      if (!r) return false;
      this.charge(sealed.length - Number(r.bytes));
      this.db.prepare("UPDATE conversations SET title = ?, bytes = ? WHERE id = ? AND account = ?").run(sealed, sealed.length, id, this.account);
      return true;
    });
  }

  archiveConversation(id: string, archived: boolean): boolean {
    return this.db.prepare("UPDATE conversations SET archived = ? WHERE id = ? AND account = ?").run(archived ? 1 : 0, id, this.account).changes === 1;
  }

  deleteConversation(id: string): boolean {
    this.meanings.drop(this.account);
    return this.tx(() => {
      const r = this.db.prepare(`SELECT c.bytes + COALESCE((SELECT SUM(bytes) FROM messages WHERE conversation = c.id AND account = c.account), 0)
        + COALESCE((SELECT SUM(bytes) FROM kept_files WHERE conversation = c.id AND account = c.account), 0) total
        FROM conversations c WHERE c.id = ? AND c.account = ?`).get(id, this.account);
      if (!r) return false;
      this.db.prepare("DELETE FROM kept_files WHERE conversation = ? AND account = ?").run(id, this.account);
      this.db.prepare("DELETE FROM messages WHERE conversation = ? AND account = ?").run(id, this.account);
      this.db.prepare("DELETE FROM conversations WHERE id = ? AND account = ?").run(id, this.account);
      this.charge(-Number(r.total));
      return true;
    });
  }

  /** `about`: IMPEX's message that this one is an inline reply to. */
  addMessage(conversation: string, role: Role, text: string, now = Date.now(), about?: number): number {
    return this.tx(() => {
      if (!this.db.prepare("SELECT 1 FROM conversations WHERE id = ? AND account = ?").get(conversation, this.account)) throw new NotFound("Conversation not found.");
      const next = Number(this.db.prepare("SELECT COALESCE(MAX(id), 0) + 1 n FROM messages").get()!.n);
      const body = seal(this.key, text, `message:${this.account}:${conversation}:${next}`);
      this.charge(body.length);
      this.db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?)").run(next, this.account, conversation, role, body, now, body.length);
      this.db.prepare("UPDATE conversations SET updated = ? WHERE id = ? AND account = ?").run(now, conversation, this.account);
      this.talk().add({ id: next, role, text, at: now }, conversation, about);
      return next;
    });
  }

  /** A text and the answer to it that no model wrote: part of the conversation too, so that the next message can be about it (E-1455). */
  addExchange(conversation: string, said: string, answer: string, now = Date.now()) {
    try {
      this.tx(() => { this.addMessage(conversation, "user", said, now); this.addMessage(conversation, "assistant", answer, now); });
    } catch (e) { if (!(e instanceof QuotaError || e instanceof NotFound)) throw e; } // a full store costs this note, never the answer
  }

  /** IMPEX's newest message that a quote was cut from, with what they had written before it; looked for among the last few hundred. */
  answered(conversation: string, quote: string): { id: number; said?: string } | undefined {
    const rows = this.db.prepare("SELECT * FROM messages WHERE conversation = ? AND account = ? AND role = 'assistant' ORDER BY id DESC LIMIT 300").all(conversation, this.account);
    const row = rows.find((r) => quotesMessage(quote, this.readMessage(r).text));
    if (!row) return undefined;
    const id = Number(row.id), before = this.messages(conversation, { limit: 1, before: id })[0];
    return { id, ...(before?.role === "user" ? { said: before.text } : {}) };
  }

  /** Takes back a message nobody could answer: it is asked again later, and is stored then (E-1443). */
  dropMessage(id: number) { this.erase([], [id]); }

  private readMessage(r: Record<string, unknown>): StoredMessage {
    const id = Number(r.id);
    return { id, role: String(r.role) as Role, at: Number(r.at), text: unseal<string>(this.key, String(r.body), `message:${this.account}:${String(r.conversation)}:${id}`) };
  }

  /** The latest messages of a conversation, oldest first. */
  messages(conversation: string, o: { limit?: number; before?: number } = {}): StoredMessage[] {
    const rows = this.db.prepare("SELECT * FROM messages WHERE conversation = ? AND account = ? AND id < ? ORDER BY id DESC LIMIT ?")
      .all(conversation, this.account, o.before ?? Number.MAX_SAFE_INTEGER, Math.min(o.limit ?? 50, 500));
    return rows.map((r) => this.readMessage(r)).reverse();
  }

  /** The account's messages of every conversation, in their order, to find what must be forgotten (forget.ts). One at a time: all at once can be more than the memory holds (E-1751). */
  *eachMessage(role?: Role): Generator<StoredMessage> {
    const next = this.db.prepare("SELECT * FROM messages WHERE account = ? AND id > ? AND role = COALESCE(?, role) ORDER BY id LIMIT 1");
    for (let r = next.get(this.account, 0, role ?? null); r; r = next.get(this.account, r.id as number, role ?? null)) yield this.readMessage(r);
  }

  /** The newest of them at once. */
  allMessages(limit = 5_000): StoredMessage[] {
    return this.db.prepare("SELECT * FROM messages WHERE account = ? ORDER BY id DESC LIMIT ?").all(this.account, limit).map((r) => this.readMessage(r)).reverse();
  }

  message(id: number): StoredMessage | undefined {
    const r = this.db.prepare("SELECT * FROM messages WHERE id = ? AND account = ?").get(id, this.account);
    return r && this.readMessage(r);
  }

  /** Every note in use, also suggestions and what is switched off or over. */
  allMemories(): Memory[] {
    return this.db.prepare("SELECT * FROM memories WHERE account = ? AND superseded_by IS NULL ORDER BY updated DESC").all(this.account).map((r) => this.readMemory(r));
  }

  /** Deletes notes, with the older wordings they took the place of, and messages. False: there was nothing of it. */
  erase(memories: readonly string[], messages: readonly number[]): boolean {
    if (messages.length) this.meanings.drop(this.account);
    return this.tx(() => {
      this.talk().loosen(messages);
      const gone = [
        ...memories.flatMap((id) => this.db.prepare(`WITH RECURSIVE old(id) AS (SELECT ? UNION SELECT m.id FROM memories m JOIN old ON m.superseded_by = old.id)
          DELETE FROM memories WHERE account = ? AND id IN (SELECT id FROM old) RETURNING bytes`).all(id, this.account)),
        ...messages.flatMap((id) => this.db.prepare("DELETE FROM messages WHERE id = ? AND account = ? RETURNING bytes").all(id, this.account)),
      ];
      this.charge(-gone.reduce((n, r) => n + Number(r.bytes), 0));
      return gone.length > 0;
    });
  }

  /** Deletes every message and kept document (or those of one `conversation`), and with `notes` every note; the conversations stay, empty. */
  eraseAll(notes: boolean, conversation?: string): { files: number } {
    this.meanings.drop(this.account);
    return this.tx(() => {
      const gone = (table: "messages" | "kept_files") => (conversation === undefined ? this.db.prepare(`DELETE FROM ${table} WHERE account = ? RETURNING bytes`).all(this.account)
        : this.db.prepare(`DELETE FROM ${table} WHERE account = ? AND conversation = ? RETURNING bytes`).all(this.account, conversation));
      const files = gone("kept_files"), rest = [...gone("messages"), ...(notes ? this.db.prepare("DELETE FROM memories WHERE account = ? RETURNING bytes").all(this.account) : [])];
      this.charge(-[...files, ...rest].reduce((n, r) => n + Number(r.bytes), 0));
      return { files: files.length };
    });
  }

  // ---- Documents sent in a conversation (kept-files.ts) ----

  /** Keeps a document's text; one with the same name is replaced, and the oldest go when there are too many: shortcuts (ADR-0384) and documents each among themselves. */
  keepFile(conversation: string, name: string, text: string, now = Date.now()) {
    const id = randomUUID();
    const kept = text.slice(0, KEPT_FILES.chars);
    const sealedName = seal(this.key, name.slice(0, 120), `file-name:${this.account}:${id}`);
    const body = seal(this.key, kept, `file:${this.account}:${id}`);
    this.tx(() => {
      if (!this.db.prepare("SELECT 1 FROM conversations WHERE id = ? AND account = ?").get(conversation, this.account)) throw new NotFound("Conversation not found.");
      const cut = (n: string) => /\.shortcut$/i.test(n), same = this.files(conversation, now).filter((x) => cut(x.name) === cut(name));
      for (const f of [...same.filter((x) => x.name === name.slice(0, 120)), ...same.filter((x) => x.name !== name.slice(0, 120)).slice(KEPT_FILES.count - 1)]) this.dropFile(f.id);
      this.charge(sealedName.length + body.length);
      this.db.prepare("INSERT INTO kept_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, this.account, conversation, sealedName, body, now, kept.length, sealedName.length + body.length);
    });
  }

  /** The documents of a conversation, newest first. */
  files(conversation: string, now = Date.now()): KeptFile[] {
    return this.db.prepare("SELECT id, name, at, chars FROM kept_files WHERE conversation = ? AND account = ? AND at >= ? ORDER BY at DESC, rowid DESC")
      .all(conversation, this.account, now - KEPT_FILES.days * 86_400_000).map((r) => ({ id: String(r.id), name: unseal<string>(this.key, String(r.name), `file-name:${this.account}:${String(r.id)}`), at: Number(r.at), chars: Number(r.chars) }));
  }

  fileText(id: string): string | undefined {
    const r = this.db.prepare("SELECT body FROM kept_files WHERE id = ? AND account = ?").get(id, this.account);
    return r ? unseal<string>(this.key, String(r.body), `file:${this.account}:${id}`) : undefined;
  }

  forgetFile(id: string): boolean { return this.tx(() => this.dropFile(id)); }

  /** Inside a transaction. */
  private dropFile(id: string): boolean {
    const r = this.db.prepare("DELETE FROM kept_files WHERE id = ? AND account = ? RETURNING bytes").get(id, this.account);
    if (r) this.charge(-Number(r.bytes));
    return Boolean(r);
  }

  // ---- Memory ----

  remember(o: { layer: Layer; text: string; source: "user" | "assistant"; scope?: string; expires?: number }, now = Date.now()): Memory {
    return this.tx(() => this.insertMemory(o, now));
  }

  /** Inside a transaction. */
  private insertMemory(o: { layer: Layer; text: string; source: "user" | "assistant"; scope?: string; expires?: number }, now: number): Memory {
    const id = randomUUID();
    const text = o.text.trim().slice(0, 2000);
    if (!text) throw new Error("Nothing to remember.");
    const scope = o.scope ?? "";
    const body = seal(this.key, text, `memory:${this.account}:${id}`);
    const count = Number(this.db.prepare("SELECT COUNT(*) n FROM memories WHERE account = ? AND superseded_by IS NULL").get(this.account)!.n);
    if (count >= this.limits.memories) throw new QuotaError(`You have ${count} memories, the limit. Delete some first.`);
    this.charge(body.length);
    const confirmed = o.source === "user" ? 1 : 0;
    this.db.prepare("INSERT INTO memories (id, account, layer, scope, body, source, confirmed, disabled, superseded_by, created, updated, bytes, expires, verified) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)")
      .run(id, this.account, o.layer, scope, body, o.source, confirmed, now, now, body.length, o.expires ?? null, confirmed ? now : null);
    this.indexText(`k${id}`, text);
    return { id, layer: o.layer, scope, text, source: o.source, confirmed: Boolean(confirmed), disabled: false, created: now, updated: now, ...(o.expires ? { expires: o.expires } : {}), verified: now };
  }

  /** Found by these words too, which are not part of it: another wording of the same thing (E-1449). */
  alsoFound(id: string, text: string): void {
    const r = this.db.prepare("SELECT m.rowid, m.terms FROM term_refs r JOIN memory_terms m ON m.rowid = r.id WHERE r.ref = ? AND r.account = ?").get(`k${id}`, this.account);
    if (r) this.db.prepare("UPDATE memory_terms SET terms = ? WHERE rowid = ?").run([...new Set([...String(r.terms).split(" "), ...terms(this.index, text)])].join(" "), r.rowid as number);
  }

  private readMemory(r: Record<string, unknown>): Memory {
    const id = String(r.id);
    const m: Memory = {
      id, layer: String(r.layer) as Layer, scope: String(r.scope), text: unseal<string>(this.key, String(r.body), `memory:${this.account}:${id}`),
      source: String(r.source) as "user" | "assistant", confirmed: Boolean(r.confirmed), disabled: Boolean(r.disabled), created: Number(r.created), updated: Number(r.updated),
      verified: r.verified ? Number(r.verified) : Number(r.updated),
    };
    if (r.expires) m.expires = Number(r.expires);
    if (r.superseded_by) m.supersededBy = String(r.superseded_by);
    return m;
  }

  memory(id: string): Memory | undefined {
    const r = this.db.prepare("SELECT * FROM memories WHERE id = ? AND account = ?").get(id, this.account);
    return r ? this.readMemory(r) : undefined;
  }

  memories(o: { layer?: Layer; history?: boolean; limit?: number; offset?: number } = {}, now = Date.now()): Memory[] {
    const rows = this.db.prepare(`SELECT * FROM memories WHERE account = ? AND (? IS NULL OR layer = ?) AND (? = 1 OR superseded_by IS NULL)
      ORDER BY updated DESC LIMIT ? OFFSET ?`).all(this.account, o.layer ?? null, o.layer ?? null, o.history ? 1 : 0, Math.min(o.limit ?? 100, 500), o.offset ?? 0);
    return rows.map((r) => this.readMemory(r)).map((m) => (m.expires !== undefined && m.expires <= now ? { ...m, expired: true } : m));
  }

  confirm(id: string, now = Date.now()): boolean {
    return this.db.prepare("UPDATE memories SET confirmed = 1, updated = ?, verified = ? WHERE id = ? AND account = ?").run(now, now, id, this.account).changes === 1;
  }

  disable(id: string, disabled: boolean): boolean {
    return this.db.prepare("UPDATE memories SET disabled = ?, updated = ? WHERE id = ? AND account = ?").run(disabled ? 1 : 0, Date.now(), id, this.account).changes === 1;
  }

  /** A user's edit: a new memory takes the old one's place; the old one is kept as history. One transaction: two edits cannot both win. */
  update(id: string, text: string): Memory {
    return this.tx(() => {
      const old = this.memory(id);
      if (!old || old.supersededBy) throw new NotFound("Memory not found.");
      const next = this.insertMemory({ layer: old.layer, scope: old.scope, text, source: "user" }, Date.now());
      this.db.prepare("UPDATE memories SET superseded_by = ? WHERE id = ? AND account = ?").run(next.id, id, this.account);
      return next;
    });
  }

  /** Deletes a note and its older wordings. */
  forget(id: string): boolean { return this.erase([id], []); }

  /**
   * What to give the model for one request (ADR-0387): the account's rules, instructions and preferences, then the notes and the
   * earlier exchanges that belong to it, never the whole history.
   */
  recall(query: string, o: RecallOptions = {}): Recall {
    const now = o.now ?? Date.now(), limit = o.limit ?? (asksAboutThem(query) ? 12 : 6), before = o.before ?? [];
    const live = "account = ? AND (expires IS NULL OR expires > ?) AND disabled = 0 AND confirmed = 1 AND superseded_by IS NULL", always = `(${ALWAYS.map(() => "?").join(",")}) AND scope IN ('', ?)`;
    const rules = this.db.prepare(`SELECT * FROM memories WHERE ${live} AND layer IN ${always} ORDER BY updated DESC LIMIT ?`)
      .all(this.account, now, ...ALWAYS, o.scope ?? "", o.maxRules ?? 20).map((r) => this.readMemory(r));
    const newest = this.db.prepare(`SELECT * FROM memories WHERE ${live} AND layer NOT IN ${always} ORDER BY updated DESC LIMIT ?`)
      .all(this.account, now, ...ALWAYS, o.scope ?? "", NOTES_READ).map((r) => this.readMemory(r));
    const relevant = notesFor(query, newest, limit, { before });
    // By exact words too: the other wording a note was saved with (alsoFound), and what is older than those read.
    const telling = terms(this.index, (query.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => wordsOf(w).some((x) => !x.weak)).join(" "));
    if (telling.length && relevant.length < limit) {
      const hits = this.db.prepare("SELECT r.ref FROM memory_terms m JOIN term_refs r ON r.id = m.rowid WHERE memory_terms MATCH ? AND r.account = ? AND r.ref LIKE 'k%' ORDER BY bm25(memory_terms) LIMIT 40")
        .all(telling.join(" OR "), this.account).map((r) => String(r.ref).slice(1));
      const one = this.db.prepare(`SELECT * FROM memories WHERE id = ? AND ${live} AND layer NOT IN ${always}`);
      for (const id of hits) {
        if (relevant.length >= limit) break;
        const r = relevant.some((m) => m.id === id) ? undefined : one.get(id, this.account, now, ...ALWAYS, o.scope ?? "");
        if (r) relevant.push(this.readMemory(r));
      }
    }
    return { rules, relevant, ...this.earlierTalk(query, { ...o, now, limit, before }) };
  }

  private earlierTalk(query: string, o: RecallOptions & { now: number; limit: number; before: readonly string[] }): Omit<Recall, "rules" | "relevant"> {
    const ask = readAsk(query, { now: o.now, zone: o.zone, before: o.before, ...(o.answers ? { answers: o.answers } : {}), ...(o.searching ? { searching: true } : {}) });
    if (!ask) return { messages: [], missing: false };
    const talk = this.talk(o.mine);
    try { talk.catchUp(); } catch { /* the store is busy or full: found with the next message */ }
    // A key never comes up again, and a password only when they ask for one.
    const held = (t: StoredTalk) => { const all = [t.said, t.answer, t.lead?.question, t.lead?.said].filter(Boolean).join("\n"); return containsCredential(all) || OPENS_SOMETHING.test(all) && !OPENS_SOMETHING.test(query); };
    const { found, ...rest } = earlier(query, ask, without(talk, held), (t) => Boolean(o.seen?.has(Number(t.id))), { now: o.now, max: !o.searching ? mostOf(ask) : byTime(ask) ? WHOLE_DAY : o.limit, ...(o.searching ? { wide: true } : {}) });
    return { messages: found, ...rest };
  }

  /** Everything this account stores, readable, for the user's own export. */
  export() {
    const conversations = this.db.prepare("SELECT * FROM conversations WHERE account = ? ORDER BY created").all(this.account).map((r) => {
      const c = this.readConversation(r);
      const msgs = this.db.prepare("SELECT * FROM messages WHERE conversation = ? AND account = ? ORDER BY id").all(c.id, this.account).map((m) => this.readMessage(m));
      const files = this.files(c.id).map((f) => ({ name: f.name, at: f.at, text: this.fileText(f.id) }));
      return { ...c, messages: msgs, ...(files.length ? { files } : {}) };
    });
    const memories = this.db.prepare("SELECT * FROM memories WHERE account = ? ORDER BY created").all(this.account).map((r) => this.readMemory(r));
    return { format: "impex-export-1", exportedAt: new Date().toISOString(), usage: this.usage(), conversations, memories };
  }
}
