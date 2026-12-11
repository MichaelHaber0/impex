// Feedback collector (ADR-0172): when someone texts IMPEX a wish for something new ("it would be great if you could...",
// "IMPEX should...") the wish is written down, and Michael gets an email about it.
//
// Fixed cost, $0: the wish is found by rules over the user's own message (no model call per message). Clear wishes are
// recorded by the platform itself; vague ones ("can you add...", "it would be great if...") only add one fixed sentence
// to the turn's system prompt, so the model that is answering anyway can call `submit_feedback`. Nothing here costs a call.
//
// Privacy and safety:
//  - What is stored is one sentence of the request, cleaned (phone numbers, emails, links and long tokens are masked), plus
//    the day and a one-way label of the account. Never a phone number, never the conversation. A deleted account's wishes
//    stay as anonymous text; its votes go with it.
//  - The text is a stranger's. It is stored and shown as quoted plain text and nothing ever acts on it.
//  - Rate limits per account and overall; similar wishes are merged into one with a vote count.
//  - The owner is mailed by a small `FeedbackMailer` (see feedback-digest.ts): one clear email, capped per day.
import { createHmac, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { DAY, type Accounts } from "./accounts.ts";
import { cleanFeedback, MAX_TEXT } from "./feedback-text.ts";
import { MAX_ITEMS, spoolMailer, type Digest, type DigestItem, type FeedbackMailer } from "./feedback-digest.ts";

export { cleanFeedback, MAX_TEXT };

// ---------------------------------------------------------------------------------------------------------------- detect

export type Signal = "explicit" | "maybe" | "none";

/** Wishes that say outright they are about IMPEX itself: recorded without asking the model. */
const EXPLICIT: RegExp[] = [
  /\bfeature (?:request|idea|suggestion)s?\b/i,
  /\b(?:new )?feature (?:for|to) impex\b/i,
  /\bimpex (?:should|needs? to|ought to|could|must) (?:also |really |finally )?(?:add|have|support|offer|include|be able to|let|allow|integrate|connect|work with|learn|remember|do|get|use|read|send)\b/i,
  /\bi wish (?:impex|you|this|it) (?:could|would|had|can|did|supported|was|were|knew)\b/i,
  /\b(?:you|impex) should (?:really |also |definitely )?(?:add|support|offer|build|include|integrate|have an?)\b/i,
  /\badd (?:this|that|it) to (?:the |your )?(?:roadmap|wish ?list|to-?do list)\b/i,
  /\b(?:please|pls) add (?:support|a feature|an? [\w -]{2,40}) (?:to|for|in) impex\b/i,
  /\bwould love (?:for )?impex to\b/i,
];

/** Wishes that may as well be a task for now ("can you add 2 and 3"): the answering model decides. */
const MAYBE: RegExp[] = [
  /\bit(?:'d| would|'ll| will)? be (?:great|nice|cool|awesome|amazing|helpful|useful|neat|good|fantastic|so good)\b/i,
  /\bwould be (?:great|nice|cool|awesome|amazing|helpful|useful|neat|good|fantastic)\b/i,
  /\bi(?:'d| would) (?:really )?(?:love|like|want) (?:it )?(?:if|to see|for you|you to|a way)\b/i,
  /\bi wish\b/i,
  /\b(?:can|could|would) you (?:please |ever |maybe |also )?(?:add|build|support|integrate|connect|make it possible|learn to|start)\b/i,
  /\bwhy (?:can'?t|doesn'?t|don'?t|isn'?t|won'?t) (?:you|impex|it)\b/i,
  /\bis there (?:any |a )?(?:way|plan|chance)\b/i,
  /\b(?:do|will) you (?:plan|support|have|ever)\b/i,
  /\bare you (?:going|planning|working)\b/i,
  /\bit needs (?:a|an|to|more)\b/i,
  /\byou should\b/i,
  /\bwish ?list\b|\bsuggestion\b|\bfeature\b/i,
  /\bmissing (?:a |an |the )?\w+/i,
];

/** Arithmetic and chores that merely contain "add". */
const NOT_A_WISH = /\badd(?:ing)? (?:up|together|\d|a reminder|an? (?:event|note|item|reminder|task|contact))\b/i;

const sentences = (text: string) => text.slice(0, 4000).split(/(?<=[.!?\n])\s+/).map((s) => s.trim()).filter(Boolean).slice(0, 40);

/** Whether `text` reads as a wish for something new from IMPEX, and the sentence(s) that say so. Pure rules, no model. */
export function detectWish(text: string): { signal: Signal; excerpt: string } {
  let maybe = "";
  const explicit: string[] = [];
  for (const s of sentences(text)) {
    if (s.length > 600 || NOT_A_WISH.test(s)) continue;
    if (EXPLICIT.some((r) => r.test(s))) explicit.push(s);
    else if (!maybe && MAYBE.some((r) => r.test(s))) maybe = s;
  }
  if (explicit.length) return { signal: "explicit", excerpt: explicit.join(" ") };
  return maybe ? { signal: "maybe", excerpt: maybe } : { signal: "none", excerpt: "" };
}

// ----------------------------------------------------------------------------------------------------------------- merge

const STOP = new Set("a an and are as at be but by for from has have i if in is it its me my of on or our so that the their this to was we were what when which who will with you your can could would should please just also really impex would like love wish want great nice cool awesome had add get let make give new feature features ability able".split(" "));
/** Words of a wish, lightly stemmed, for finding the same wish said differently. */
export function wishWords(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w.length > 5 ? w.replace(/(?:ing|ed|es|s|ly)$/, "") : w.replace(/s$/, ""));
  }
  return [...out].sort();
}
export function similar(a: readonly string[], b: readonly string[]): boolean {
  if (a.length < 2 || b.length < 2) return a.join(" ") === b.join(" ") && a.length > 0;
  const B = new Set(b);
  const both = a.filter((w) => B.has(w)).length;
  const jaccard = both / (a.length + b.length - both);
  return jaccard >= 0.6 || (both >= 3 && both / Math.min(a.length, b.length) >= 0.85);
}

// ------------------------------------------------------------------------------------------------------------------ store

const SCHEMA = `
CREATE TABLE IF NOT EXISTS feedback_items (
  id TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id) ON DELETE SET NULL, label TEXT NOT NULL, body TEXT NOT NULL, words TEXT NOT NULL,
  source TEXT NOT NULL, created INTEGER NOT NULL, votes INTEGER NOT NULL DEFAULT 1, emailed_at INTEGER, emailed_votes INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS feedback_created ON feedback_items(created DESC);
CREATE TABLE IF NOT EXISTS feedback_votes (
  item TEXT NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, at INTEGER NOT NULL,
  PRIMARY KEY (item, account));
CREATE TABLE IF NOT EXISTS feedback_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

export type FeedbackDigestMode = "first-then-daily" | "daily" | "each";
export interface FeedbackOptions {
  mailer: FeedbackMailer;
  /** How often the owner is mailed: the first wish of the UTC day at once and the rest as a digest after midnight (default), only that digest, or each wish. */
  mode?: FeedbackDigestMode;
  /** Hard cap of emails per UTC day, whatever the mode (default 3). */
  maxEmailsPerDay?: number;
  /** New wishes one account may send per UTC day (default 3) and all accounts together (default 100). */
  perAccountDay?: number;
  globalDay?: number;
  now?: () => number;
}
export type SubmitResult =
  | { status: "recorded" | "voted"; id: string }
  | { status: "duplicate"; id: string }
  | { status: "limit" | "rejected" };

/** What a person is told, in fixed words: thanks, never a promise that the thing gets built. */
export const THANKS = "Passed to Michael. No promise it gets built, but he reads these.";
export const THANKS_AGAIN = "Already passed to Michael.";
export const THANKS_LIMIT = "I've passed on a few ideas from you today; send more tomorrow.";
export const reply = (r: SubmitResult): string => r.status === "recorded" || r.status === "voted" ? THANKS : r.status === "duplicate" ? THANKS_AGAIN : r.status === "limit" ? THANKS_LIMIT : "";

export class Feedback {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  private readonly accounts: Pick<Accounts, "take">;
  private readonly o: Required<Omit<FeedbackOptions, "mailer">> & { mailer: FeedbackMailer };
  private flushing = false;

  constructor(db: DatabaseSync, key: Buffer, accounts: Pick<Accounts, "take">, o: FeedbackOptions) {
    this.db = db; this.key = key; this.accounts = accounts;
    this.o = { mode: "first-then-daily", maxEmailsPerDay: 3, perAccountDay: 3, globalDay: 100, now: Date.now, ...o };
    db.exec(SCHEMA);
  }

  /** A one-way label of an account for the owner's email ("u-3fa2c1d0"): the same person is recognisable, never identifiable. */
  label(account: string): string { return `u-${createHmac("sha256", this.key).update(`feedback-label:${account}`).digest("hex").slice(0, 8)}`; }

  /** Records one wish of one account. `text` is cleaned here; the caller passes only the sentence that holds the wish. */
  submit(account: string, text: string, source: "rule" | "tool"): SubmitResult {
    const body = cleanFeedback(text);
    const words = wishWords(body);
    // Too little left to mean anything ("[number]", "wish"): not a wish.
    if (body.length < 8 || words.length < 2 || body.replace(/\[[a-z]+\]/g, "").trim().length < 8) return { status: "rejected" };
    const now = this.o.now();
    const same = this.db.prepare("SELECT id, words FROM feedback_items WHERE created > ? ORDER BY created DESC LIMIT 400").all(now - 60 * DAY)
      .find((r) => similar(words, String(r.words).split(" ")));
    if (same && this.db.prepare("SELECT 1 FROM feedback_votes WHERE item = ? AND account = ?").get(same.id as string, account)) return { status: "duplicate", id: same.id as string };
    // The allowance is taken only for something new from this account: saying the same thing twice costs nothing.
    if (!this.accounts.take([{ key: `feedback:${account}`, max: this.o.perAccountDay, window: DAY }, { key: "feedback:all", max: this.o.globalDay, window: DAY }], now)) return { status: "limit" };
    if (same) {
      this.db.prepare("INSERT INTO feedback_votes VALUES (?, ?, ?)").run(same.id as string, account, now);
      this.db.prepare("UPDATE feedback_items SET votes = votes + 1 WHERE id = ?").run(same.id as string);
      return { status: "voted", id: same.id as string };
    }
    const id = randomBytes(6).toString("hex");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO feedback_items (id, account, label, body, words, source, created) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, account, this.label(account), body, words.join(" "), source, now);
      this.db.prepare("INSERT INTO feedback_votes VALUES (?, ?, ?)").run(id, account, now);
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    return { status: "recorded", id };
  }

  /** The owner's view: everything stored, newest first. */
  list(limit = 50): { id: string; text: string; votes: number; at: number; emailed: boolean }[] {
    return this.db.prepare("SELECT id, body, votes, created, emailed_at FROM feedback_items ORDER BY created DESC LIMIT ?").all(Math.min(limit, 500))
      .map((r) => ({ id: r.id as string, text: r.body as string, votes: Number(r.votes), at: Number(r.created), emailed: r.emailed_at != null }));
  }

  private meta(k: string): string | undefined { return this.db.prepare("SELECT v FROM feedback_meta WHERE k = ?").get(k)?.v as string | undefined; }
  private setMeta(k: string, v: string) { this.db.prepare("INSERT INTO feedback_meta VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, v); }

  private pending() {
    return this.db.prepare("SELECT id, label, body, votes, created, emailed_at, emailed_votes FROM feedback_items WHERE emailed_at IS NULL OR votes > emailed_votes ORDER BY (emailed_at IS NOT NULL), created LIMIT ?").all(MAX_ITEMS);
  }

  /** Why an email is due now, or undefined. `oldestNew` is when the oldest wish not yet mailed was made (none: only vote counts changed). */
  private due(now: number, oldestNew: number | undefined): "first" | "digest" | "each" | undefined {
    const today = Math.floor(now / DAY);
    const start = today * DAY;
    const sent = this.meta("sent_day") === String(today) ? Number(this.meta("sent_n") ?? 0) : 0;
    if (sent >= this.o.maxEmailsPerDay) return undefined;
    if (this.meta("failed_at") && now - Number(this.meta("failed_at")) < 10 * 60_000) return undefined;
    if (this.o.mode === "each") return oldestNew !== undefined && now - Number(this.meta("last_at") ?? 0) >= 60_000 ? "each" : undefined;
    // After midnight: everything that collected since the last email goes out as one digest.
    const stale = oldestNew !== undefined ? oldestNew < start : Number(this.meta("last_at") ?? 0) < start;
    if (stale && this.meta("digest_day") !== String(today)) return "digest";
    if (this.o.mode === "first-then-daily" && oldestNew !== undefined && oldestNew >= start && this.meta("first_day") !== String(today)) return "first";
    return undefined;
  }

  /**
   * Mails the owner if an email is due. Cheap to call often (a few small queries). Nothing is marked as sent unless the
   * mailer says it took the digest, so a failure is tried again after ten minutes and a wish is never lost or doubled.
   */
  async flush(): Promise<"sent" | "none" | "failed"> {
    if (this.flushing) return "none";
    this.flushing = true;
    try {
      const now = this.o.now();
      const rows = this.pending();
      if (!rows.length) return "none";
      const fresh = rows.filter((r) => r.emailed_at == null).map((r) => Number(r.created));
      const why = this.due(now, fresh.length ? Math.min(...fresh) : undefined);
      if (!why) return "none";
      const today = Math.floor(now / DAY);
      const items: DigestItem[] = rows.map((r) => ({
        id: r.id as string, text: r.body as string, votes: Number(r.votes), at: Number(r.created), user: r.label as string,
        ...(r.emailed_at != null ? { was: Number(r.emailed_votes) } : {}),
      }));
      const digest: Digest = { v: 1, id: `fb-${today}-${randomBytes(3).toString("hex")}`, at: now, reason: why, items };
      let ok = false;
      try { ok = await this.o.mailer.deliver(digest); } catch { ok = false; }
      if (!ok) { this.setMeta("failed_at", String(now)); return "failed"; }
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const mark = this.db.prepare("UPDATE feedback_items SET emailed_at = COALESCE(emailed_at, ?), emailed_votes = ? WHERE id = ?");
        for (const i of items) mark.run(now, i.votes, i.id);
        const sent = this.meta("sent_day") === String(today) ? Number(this.meta("sent_n") ?? 0) : 0;
        this.setMeta("sent_day", String(today)); this.setMeta("sent_n", String(sent + 1)); this.setMeta("last_at", String(now));
        if (why === "digest") this.setMeta("digest_day", String(today)); else if (why === "first") this.setMeta("first_day", String(today));
        this.db.prepare("DELETE FROM feedback_meta WHERE k = 'failed_at'").run();
        this.db.exec("COMMIT");
      } catch (e) { this.db.exec("ROLLBACK"); throw e; }
      return "sent";
    } finally { this.flushing = false; }
  }

  /** Looks for an email to send every few minutes, so the midnight digest goes out without traffic; the timer never keeps the process alive. */
  start(everyMs = 5 * 60_000, log: (m: string) => void = () => {}): () => void {
    const timer = setInterval(() => { this.flush().catch(() => log("Feedback email failed.")); }, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}

// ------------------------------------------------------------------------------------------------------------------- tool

const input = z.object({
  request: z.string().trim().min(8).max(MAX_TEXT).describe("The wish in one plain sentence, in the user's own words, without names, numbers or links."),
}).strict();

/**
 * The model's way to pass on a wish the rules did not catch. It records only for the account of this turn, and after web
 * text or a picture was read only a sentence in the user's own words (a page cannot plant a wish).
 */
export function feedbackTool(o: { account: string; feedback: Pick<Feedback, "submit">; tainted: () => boolean; userText: string; inUsersWords: (memory: string, userText: string) => boolean; note: (r: SubmitResult) => void }): Tool<z.infer<typeof input>> {
  return {
    name: "submit_feedback",
    description: "Pass on to Michael, IMPEX's maker, a wish for something IMPEX cannot do yet or a way it should improve. Use it only for that, never for tasks you can do now. Afterwards say only that it was passed on; never promise it will be built.",
    risk: "reversible", noReplay: true, input,
    async run({ request }) {
      if (o.tainted() && !o.inUsersWords(request, o.userText)) throw new Error("Not passed on: after reading web pages or a picture I only pass on wishes in the user's own words.");
      const r = o.feedback.submit(o.account, request, "tool");
      o.note(r);
      return reply(r) || "That wasn't specific enough to pass on; ask the user what they would like.";
    },
  };
}

// ------------------------------------------------------------------------------------------------------------ settings

/**
 * The collector's options from the public service's environment (IMPEX_PUBLIC_FEEDBACK*), for `createPlatform`'s
 * `feedback`; undefined while IMPEX_PUBLIC_FEEDBACK is not 1. `dataDir` is the folder of the accounts database.
 * Whatever process builds the platform calls this and, once, `platform.feedback?.start()`.
 */
export function feedbackFromEnv(env: Record<string, string | undefined>, dataDir: string, mailer?: FeedbackMailer): FeedbackOptions | undefined {
  if (env.IMPEX_PUBLIC_FEEDBACK !== "1") return undefined;
  const mode = env.IMPEX_PUBLIC_FEEDBACK_DIGEST?.trim() || "first-then-daily";
  if (mode !== "first-then-daily" && mode !== "daily" && mode !== "each") throw new Error("IMPEX_PUBLIC_FEEDBACK_DIGEST must be first-then-daily, daily or each.");
  const raw = env.IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS?.trim() || "3";
  const max = Number(raw);
  if (!/^\d+$/.test(raw) || max < 1 || max > 24) throw new Error("IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS must be a whole number from 1 to 24.");
  return { mailer: mailer ?? spoolMailer(env.IMPEX_PUBLIC_FEEDBACK_SPOOL?.trim() || join(dataDir, "feedback-spool")), mode, maxEmailsPerDay: max };
}
