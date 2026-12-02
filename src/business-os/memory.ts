// What a business has learned (ADR-0091), kept in its own database. Verified facts are kept apart from hypotheses:
// a hypothesis carries its evidence and a confidence, and becomes a fact only when a measured result confirms it.
// Mistakes are kept by signature and checked before the same thing is tried again. Tools keep a success record.
// Procedures that worked several times are offered as skills (the owner accepts those in the chat window).
import type { BusinessDb } from "./db.ts";

export type MemoryKind = "fact" | "hypothesis" | "mistake" | "procedure" | "tool";
export interface MemoryItem { key: string; kind: MemoryKind; text: string; evidence: string[]; confidence: number; verified: boolean; uses: number; createdAt: number; updatedAt: number }

const toItem = (r: Record<string, unknown>): MemoryItem => ({
  key: String(r.key), kind: String(r.kind) as MemoryKind, text: String(r.text), evidence: r.evidence ? JSON.parse(String(r.evidence)) as string[] : [],
  confidence: Number(r.confidence), verified: Boolean(r.verified), uses: Number(r.uses), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
});
const clip = (s: string, n = 500) => s.replace(/\s+/g, " ").trim().slice(0, n);

export class BusinessMemory {
  private readonly db: BusinessDb;
  constructor(db: BusinessDb) { this.db = db; }

  get(key: string): MemoryItem | undefined {
    const r = this.db.sql.prepare("SELECT * FROM memory WHERE key = ?").get(key);
    return r ? toItem(r) : undefined;
  }

  private put(key: string, kind: MemoryKind, text: string, evidence: string[], confidence: number, verified: boolean, now: number): MemoryItem {
    const old = this.get(key);
    const all = [...new Set([...(old?.evidence ?? []), ...evidence.map((e) => clip(e, 200))])].slice(-10);
    this.db.sql.prepare("INSERT INTO memory (key, kind, text, evidence, confidence, verified, uses, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, text = excluded.text, evidence = excluded.evidence, confidence = excluded.confidence, verified = excluded.verified, updated_at = excluded.updated_at")
      .run(key.slice(0, 120), kind, clip(text), JSON.stringify(all), Math.max(0, Math.min(1, confidence)), verified ? 1 : 0, now, now);
    return this.get(key)!;
  }

  /** Something measured or told by the owner. */
  fact(key: string, text: string, evidence: string[], now: number): MemoryItem { return this.put(key, "fact", text, evidence, 1, true, now); }

  /** A belief with its reasons. Never overwrites a verified fact. */
  hypothesis(key: string, text: string, evidence: string[], confidence: number, now: number): MemoryItem {
    const old = this.get(key);
    if (old?.verified) return old;
    return this.put(key, "hypothesis", text, evidence, Math.min(0.9, confidence), false, now);
  }

  /** A measured result that supports the hypothesis makes it a fact. */
  confirm(key: string, evidence: string, now: number): MemoryItem | undefined {
    const old = this.get(key);
    if (!old) return undefined;
    return this.put(key, "fact", old.text, [evidence], 1, true, now);
  }

  /** A measured result against it: the hypothesis is dropped, and remembered as a mistake not to repeat. */
  refute(key: string, evidence: string, now: number): void {
    const old = this.get(key);
    if (!old || old.verified) return;
    this.db.sql.prepare("DELETE FROM memory WHERE key = ?").run(key);
    this.mistake(`refuted:${key}`, `Believed "${old.text}", but: ${evidence}`, now);
  }

  mistake(signature: string, text: string, now: number): MemoryItem {
    const m = this.put(`mistake:${signature}`, "mistake", text, [], 1, true, now);
    this.db.sql.prepare("UPDATE memory SET uses = uses + 1 WHERE key = ?").run(m.key);
    return this.get(m.key)!;
  }

  /** Checked before retrying something that failed before: the lesson, if this was a known mistake. */
  knownMistake(signature: string): string | undefined { return this.get(`mistake:${signature}`)?.text; }

  /** A tool's record: every call is counted, so an unreliable one shows. */
  tool(name: string, ok: boolean, now: number): { ok: number; failed: number; reliability: number } {
    const key = `tool:${name}`;
    const old = this.get(key);
    const prev = old ? JSON.parse(old.text) as { ok: number; failed: number } : { ok: 0, failed: 0 };
    const next = { ok: prev.ok + (ok ? 1 : 0), failed: prev.failed + (ok ? 0 : 1) };
    const reliability = next.ok / (next.ok + next.failed);
    this.put(key, "tool", JSON.stringify(next), [], reliability, true, now);
    return { ...next, reliability };
  }

  reliability(name: string): number | undefined { return this.get(`tool:${name}`)?.confidence; }

  /** A way of doing something that worked. Counted each time it works again. */
  procedure(key: string, steps: string, now: number): MemoryItem {
    const k = `procedure:${key}`;
    const old = this.get(k);
    this.put(k, "procedure", steps, [], 1, true, now);
    this.db.sql.prepare("UPDATE memory SET uses = ? WHERE key = ?").run((old?.uses ?? 0) + 1, k);
    return this.get(k)!;
  }

  /** Procedures that worked at least three times: candidates for a reusable skill. */
  skillProposals(): MemoryItem[] {
    return this.db.sql.prepare("SELECT * FROM memory WHERE kind = 'procedure' AND uses >= 3 ORDER BY uses DESC LIMIT 20").all().map(toItem);
  }

  recall(kind?: MemoryKind, limit = 50): MemoryItem[] {
    return (kind ? this.db.sql.prepare("SELECT * FROM memory WHERE kind = ? ORDER BY updated_at DESC LIMIT ?").all(kind, limit)
      : this.db.sql.prepare("SELECT * FROM memory ORDER BY updated_at DESC LIMIT ?").all(limit)).map(toItem);
  }

  /** For a model: what is known, with facts and beliefs told apart. */
  promptBlock(limit = 12): string {
    const facts = this.recall("fact", limit).map((f) => `- (verified) ${f.text}`);
    const hyp = this.recall("hypothesis", limit).map((h) => `- (unverified, confidence ${h.confidence.toFixed(1)}) ${h.text}`);
    const mistakes = this.recall("mistake", 6).map((m) => `- (do not repeat) ${m.text}`);
    return [...facts, ...hyp, ...mistakes].join("\n");
  }
}
