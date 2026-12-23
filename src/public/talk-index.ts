// Where src/shared/recall.ts looks up earlier talk on the public line (ADR-0387), over the sealed store. No word of a message
// stands in it: a message has a row that says which exchange it belongs to, and a mark for each of its words, made with the
// account's own key, so the same word of two people has two different marks. A message is opened only when its marks fit what
// is asked for, and only out of its own account. Rows and marks go with their message by triggers in the database, so also
// when an older version of IMPEX deletes it; what such a version stored without them is caught up with bit by bit.
// What a message means (shared/meaning.ts) is never written down: that is worked out in memory and goes when anything is deleted.
import { createHmac } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Span } from "../shared/days.ts";
import { Meanings } from "../shared/meaning.ts";
import { aboutOf, keysOf, leadOf, type Index, type Talk } from "../shared/recall.ts";
import { ASKED } from "./forget.ts";
import { immediate } from "./sqlite-tx.ts";
import type { StoredMessage } from "./tenant-store.ts";

export const TALK_SCHEMA = `
CREATE TABLE IF NOT EXISTS talk (
  message INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, exchange INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS talk_account ON talk(account, at, exchange);
CREATE VIRTUAL TABLE IF NOT EXISTS talk_terms USING fts5(terms, content = '', contentless_delete = 1, detail = none, tokenize = 'ascii');
CREATE TRIGGER IF NOT EXISTS talk_gone AFTER DELETE ON talk BEGIN DELETE FROM talk_terms WHERE rowid = old.message; END;
CREATE TRIGGER IF NOT EXISTS messages_talk_gone AFTER DELETE ON messages BEGIN DELETE FROM talk WHERE message = old.id; END;
`;

export interface StoredTalk extends Talk { conversation: string }

/** Exchanges opened for one question at most; the likeliest are first (measured: more finds nothing more, ADR-0387). */
const OPENED = 60;
/** Marks of one message at most. */
const MARKS = 250;
/** Messages without an index row that are caught up with before one answer. */
const CATCH_UP = 200;

/** Their words, without the note that they were spoken. */
const words = (text: string) => text.replace(/\[Voice note\]\s*/g, "").trim();
/** How the first exchange of a text chat is kept: the start phrase without its one-time code, then the welcome (E-1455). */
export const START_WORDS = "Start IMPEX";
/** Texts nobody means later: that, and what is kept in the place of words that were deleted. */
const NOTHING = new Set([ASKED, START_WORDS]);
/** How far back is looked for what a message is about. */
const BACK = 8;

/** What the messages of one account mean. Read are those from number `from` to number `to`; `at`: the time of each, by which it is known again. */
interface Known { meanings: Meanings; at: Map<number, number>; from: number; to: number; used: number }
/** Messages whose meaning is read before one answer, besides the new ones: some 30 milliseconds. */
const PART = 2_000;
/** The meanings of those who wrote last, so that a talk is not read anew for every message: 250 bytes for an exchange. */
export class KeptMeanings {
  private readonly accounts = new Map<string, Known>();
  readonly most: number;
  constructor(most = 10_000) { this.most = most; }

  of(account: string, now = Date.now()): Known {
    const known = this.accounts.get(account) ?? { meanings: new Meanings(), at: new Map(), from: Infinity, to: 0, used: now };
    this.accounts.delete(account);
    // Those who asked longest ago stand first. They make room, and an hour later they go anyway.
    let all = known.meanings.size + [...this.accounts.values()].reduce((n, k) => n + k.meanings.size, 0);
    for (const [id, k] of this.accounts) if (all > this.most || now - k.used > 3_600_000) { this.accounts.delete(id); all -= k.meanings.size; }
    if (now - known.used > 3_600_000) return this.of(account, now);
    this.accounts.set(account, known);
    known.used = now;
    return known;
  }
  holds(account: string): boolean { return this.accounts.has(account); }
  drop(account: string) { this.accounts.delete(account); }
}

type Before = Pick<Talk, "said" | "answer" | "lead">;
/** The exchange a message belongs to, after the one before it. */
function goesOn(before: Before | undefined, m: StoredMessage): Before {
  if (m.role === "assistant") return before && before.answer === undefined ? { ...before, answer: m.text } : { said: "", answer: m.text };
  const said = NOTHING.has(m.text) ? "" : words(m.text), lead = said ? leadOf(said, before) : undefined;
  return { said, ...(lead ? { lead } : {}) };
}

export class TalkIndex implements Index<StoredTalk> {
  private readonly db: DatabaseSync;
  private readonly account: string;
  private readonly key: Buffer;
  private readonly open: (row: Record<string, unknown>) => StoredMessage;
  private readonly mine: number | undefined;
  private readonly meanings: KeptMeanings;
  private readonly lists = new Map<string, number[]>();
  private readonly loaded = new Map<number, StoredTalk | undefined>();
  private readonly statements = new Map<string, StatementSync>();

  /** `key`: the account's own index key. `mine`: the message that is being answered: neither it nor what came after it is earlier talk. */
  constructor(o: { db: DatabaseSync; account: string; key: Buffer; open: (row: Record<string, unknown>) => StoredMessage; meanings: KeptMeanings; mine?: number }) {
    this.db = o.db; this.account = o.account; this.key = o.key; this.open = o.open; this.meanings = o.meanings; this.mine = o.mine;
  }

  private sql(text: string): StatementSync {
    let s = this.statements.get(text);
    if (!s) this.statements.set(text, s = this.db.prepare(text));
    return s;
  }
  private mark(key: string): string { return `w${createHmac("sha256", this.key).update(`talk:${key}`).digest("hex").slice(0, 12)}`; }

  /** The messages of a conversation before one, oldest first, or right after it. */
  private around(conversation: string, id: number, where: "before" | "after", most: number): StoredMessage[] {
    const rows = this.sql(`SELECT * FROM messages WHERE conversation = ? AND account = ? AND id ${where === "before" ? "<" : ">"} ? ORDER BY id ${where === "before" ? "DESC" : "ASC"} LIMIT ?`)
      .all(conversation, this.account, id, most).map((r) => this.open(r));
    return where === "before" ? rows.reverse() : rows;
  }

  /** What a message was said in reply to, out of the few before it. */
  private lead(conversation: string, id: number, said: string): Talk["lead"] {
    return leadOf(said, this.around(conversation, id, "before", BACK).reduce(goesOn, undefined as Before | undefined));
  }

  /** Takes a message in. Inside the transaction that stores it. */
  add(m: StoredMessage, conversation: string) {
    const before = m.role === "assistant" ? this.around(conversation, m.id, "before", 1)[0] : undefined;
    // An answer belongs to the message right before it. Anything else IMPEX wrote, a reminder or a result, stands for itself.
    const exchange = before?.role === "user" ? before.id : m.id;
    this.sql("INSERT INTO talk (message, account, exchange, at) VALUES (?, ?, ?, ?)").run(m.id, this.account, exchange, m.at);
    if (NOTHING.has(m.text) || before && NOTHING.has(before.text)) return;
    const said = words(m.text), lead = m.role === "user" ? this.lead(conversation, m.id, said) : undefined;
    const marks = keysOf(m.role === "user" ? { said, ...(lead ? { lead } : {}) } : { said: "", answer: m.text }).slice(0, MARKS).map((k) => this.mark(k));
    if (marks.length) this.sql("INSERT INTO talk_terms (rowid, terms) VALUES (?, ?)").run(m.id, marks.join(" "));
  }

  /** Takes out the messages after some that are about to be deleted, since they may have been about them. `catchUp` reads them anew. */
  loosen(ids: readonly number[]) {
    for (const id of ids) this.sql(`DELETE FROM talk WHERE message IN (SELECT m.id FROM messages m JOIN messages g ON g.id = ?1 AND g.account = ?2
      WHERE m.account = ?2 AND m.conversation = g.conversation AND m.id > ?1 ORDER BY m.id LIMIT ${BACK})`).run(id, this.account);
  }

  /** Messages not in it: stored before it existed, by an older version since, or loosened. Some at a time, the newest first. */
  catchUp() {
    const n = (table: "messages" | "talk") => Number(this.sql(`SELECT COUNT(*) n FROM ${table} WHERE account = ?`).get(this.account)!.n);
    if (n("messages") === n("talk")) return;
    const rows = this.sql("SELECT * FROM messages m WHERE account = ? AND NOT EXISTS (SELECT 1 FROM talk t WHERE t.message = m.id) ORDER BY id DESC LIMIT ?").all(this.account, CATCH_UP);
    immediate(this.db, () => { for (const r of rows) this.add(this.open(r), String(r.conversation)); });
  }

  // ---- the index as the engine asks for it ----

  get total(): number { return Number(this.sql("SELECT COUNT(*) n FROM talk WHERE account = ? AND exchange = message").get(this.account)!.n); }

  /** The exchanges that hold a word. */
  private list(key: string): number[] {
    let l = this.lists.get(key);
    if (!l) this.lists.set(key, l = this.sql("SELECT DISTINCT t.exchange e FROM talk_terms CROSS JOIN talk t ON t.message = talk_terms.rowid WHERE talk_terms MATCH ? AND t.account = ?")
      .all(this.mark(key), this.account).map((r) => Number(r.e)).filter((e) => this.mine === undefined || e < this.mine));
    return l;
  }

  count(keys: readonly string[]): ReadonlyMap<string, number> {
    const found = new Map<string, number>();
    for (let i = 0; i < keys.length; i += 100) {
      const some = keys.slice(i, i + 100);
      // The hundreds of slips one word may be are first asked for in one go: mostly there is none.
      if (some.length > 20 && !this.sql("SELECT 1 FROM talk_terms WHERE talk_terms MATCH ? LIMIT 1").get(some.map((k) => this.mark(k)).join(" OR "))) continue;
      for (const k of some) { const n = this.list(k).length; if (n) found.set(k, n); }
    }
    return found;
  }

  holding(keys: readonly string[], most: number): StoredTalk[] {
    const sum = new Map<number, number>();
    for (const k of keys) { const l = this.list(k); for (const e of l) sum.set(e, (sum.get(e) ?? 0) + 1 / Math.sqrt(l.length)); }
    return [...sum].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, Math.min(most, OPENED)).flatMap(([e]) => this.load(e) ?? []);
  }

  during(span: Span, most: number): StoredTalk[] {
    return this.sql("SELECT message FROM talk WHERE account = ? AND at >= ? AND at < ? AND exchange = message ORDER BY at DESC LIMIT ?")
      .all(this.account, span.from, span.to, Math.min(most, OPENED)).flatMap((r) => (this.mine !== undefined && Number(r.message) >= this.mine ? [] : this.load(Number(r.message)) ?? []));
  }

  like(text: string, most: number, again = false): { talk: StoredTalk; near: number }[] {
    const known = this.meanings.of(this.account), found: { talk: StoredTalk; near: number }[] = [];
    this.learn(known);
    for (const { key, near } of known.meanings.nearest(text, most + 5)) {
      if (this.mine !== undefined && key >= this.mine) continue;
      const talk = this.load(key);
      if (talk?.at === known.at.get(key)) { found.push({ talk: talk!, near }); continue; }
      // Something was deleted behind its back, and the number may be another message's by now.
      this.meanings.drop(this.account);
      return again ? [] : this.like(text, most, true);
    }
    return found.slice(0, most);
  }

  /** Reads the meaning of what was stored since the last time, and of a part of what is older. */
  private learn(known: Known) {
    const fresh = known.from < Infinity ? Number(this.sql("SELECT COUNT(*) n FROM messages WHERE account = ? AND id > ?").get(this.account, known.to)!.n) : 0;
    if (fresh) this.readBefore(known, Number.MAX_SAFE_INTEGER, fresh);
    if (known.from > 0 && known.meanings.size < this.meanings.most) known.from = this.readBefore(known, Math.min(known.from, Number.MAX_SAFE_INTEGER), PART);
  }
  /** Reads the last messages before a number; gives the number of the oldest one, 0 when there are no more. */
  private readBefore(known: Known, id: number, most: number): number {
    const rows = this.sql("SELECT * FROM messages WHERE account = ? AND id < ? ORDER BY id DESC LIMIT ?").all(this.account, id, most + BACK).reverse(), last = new Map<string, Before>();
    // The first few only say what the next ones are about.
    const skip = rows.length < most + BACK ? 0 : BACK;
    for (const [i, r] of rows.entries()) {
      let m: StoredMessage;
      try { m = this.open(r); } catch { continue; } // nobody's earlier talk
      const conversation = String(r.conversation), before = last.get(conversation), now = goesOn(before, m);
      last.set(conversation, now);
      if (i < skip || m.role === "assistant" && before && before.answer === undefined) continue;
      known.meanings.put(m.id, aboutOf(now));
      known.at.set(m.id, m.at);
      known.to = Math.max(known.to, m.id);
    }
    return skip ? Number(rows[skip]!.id) : 0;
  }

  private load(id: number): StoredTalk | undefined {
    if (!this.loaded.has(id)) this.loaded.set(id, this.read(id));
    return this.loaded.get(id);
  }
  private read(id: number): StoredTalk | undefined {
    try {
      const r = this.sql("SELECT * FROM messages WHERE id = ? AND account = ?").get(id, this.account);
      if (!r) return undefined;
      const m = this.open(r), conversation = String(r.conversation), base = { id: String(id), at: m.at, conversation };
      if (NOTHING.has(m.text)) return undefined;
      if (m.role === "assistant") return { ...base, said: "", answer: m.text };
      const said = words(m.text), next = this.around(conversation, id, "after", 1)[0], lead = this.lead(conversation, id, said);
      return { ...base, said, ...(next?.role === "assistant" ? { answer: next.text } : {}), ...(lead ? { lead } : {}) };
    } catch { return undefined; } // a row that does not open here is nobody's earlier talk
  }
}
