// What IMPEX holds about the owner, in one file they can read, keep or take elsewhere (ADR-0212, directive 16: users can
// inspect, correct, delete and export what is stored). Every note is there with where it came from, how sure IMPEX is,
// and whether it is current, outdated (a newer note replaced it) or expired. Nothing is left out for being old, and
// nothing is added: credentials never enter memory, so none can appear here.
import { isAssumption, isStale, topicOfItem, verifiedAt, type MemoryTopic } from "./topics.ts";
import type { MemoryConfidence, MemoryItem, MemoryKind, MemorySource, MemoryStore } from "./store.ts";

export interface MemoryExportNote {
  id: string;
  text: string;
  kind: MemoryKind;
  /** current: shown to the model. outdated: replaced by a newer note. expired: only true for a while, and that while is over. */
  status: "current" | "outdated" | "expired";
  source?: MemorySource;
  confidence?: MemoryConfidence;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  expiresAt?: string;
  supersededBy?: string;
  /** Written while a task held private business data. */
  private?: boolean;
  /** What the note is about (ADR-0255). */
  topic: MemoryTopic;
  /** When it was last written or confirmed: the date its freshness counts from. */
  verifiedAt: string;
  /** Nobody has confirmed it for longer than its topic allows: may be outdated. */
  stale: boolean;
  /** A guess, not a fact: IMPEX's own tentative reading, or a model-written note Michael never confirmed. */
  assumption: boolean;
  /** A how-to-answer preference read from the owner's own messages. */
  dim?: string;
  value?: string;
}

export interface MemoryExport {
  version: 1;
  exportedAt: string;
  count: number;
  notes: MemoryExportNote[];
}

export function exportMemory(store: Pick<MemoryStore, "list">, now: number): MemoryExport {
  const statusOf = (m: MemoryItem): MemoryExportNote["status"] =>
    m.supersededBy ? "outdated" : m.expiresAt !== undefined && Date.parse(m.expiresAt) <= now ? "expired" : "current";
  const notes = store.list().map((m): MemoryExportNote => ({
    id: m.id, text: m.text, kind: m.kind, status: statusOf(m), topic: topicOfItem(m), verifiedAt: verifiedAt(m), stale: isStale(m, now), assumption: isAssumption(m),
    ...(m.source ? { source: m.source } : {}), ...(m.confidence ? { confidence: m.confidence } : {}),
    createdAt: m.createdAt, updatedAt: m.updatedAt,
    ...(m.confirmedAt ? { confirmedAt: m.confirmedAt } : {}), ...(m.expiresAt ? { expiresAt: m.expiresAt } : {}),
    ...(m.supersededBy ? { supersededBy: m.supersededBy } : {}), ...(m.private ? { private: true } : {}),
    ...(m.dim ? { dim: m.dim } : {}), ...(m.value ? { value: m.value } : {}),
  }));
  return { version: 1, exportedAt: new Date(now).toISOString(), count: notes.length, notes };
}
