// Notes that belong together across projects (ADR-0259, directive 20H and 20M): "the supplier Michael negotiated with for
// one business is also named in a note about another". Deterministic: two notes are connected when they share a proper
// name or a web domain, never because a model thinks they feel alike.
//
// Permission-aware, in three ways:
//  - OFF unless the owner switched it on (IMPEX_CROSS_PROJECT_LINKS). Off, `recall` answers exactly as before.
//  - Only the owner's own memory. The public platform keeps every account apart and never calls this (ADR-0170).
//  - Only notes that stand on their own: a note that is an assumption, expired, replaced, or written during a private
//    task (it may carry private data) is never offered as a link.
import { doubts, topicOf } from "./topics.ts";
import type { MemoryItem } from "./store.ts";

// Words that start a sentence or name a kind of thing, not a particular one.
const COMMON = new Set([
  "the", "this", "that", "these", "those", "when", "what", "where", "which", "who", "how", "why", "with", "without", "from", "into", "for", "and", "but", "not",
  "always", "never", "also", "only", "just", "then", "than", "there", "here", "some", "any", "all", "each", "every", "after", "before", "while", "since", "until",
  "michael", "impex", "user", "owner", "customer", "customers", "business", "project", "client", "clients", "note", "task", "email", "phone", "monday", "tuesday",
  "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
]);

/** Proper names (a capital letter, 4+ letters) and web domains in a note, lower-cased. */
export function entitiesOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b[a-z0-9][a-z0-9-]{1,40}(?:\.[a-z0-9-]{2,})*\.(?:com|net|org|io|co|ai|app|dev|biz|us|uk|de|fr|ca|au)\b/gi)) out.add(m[0].toLowerCase().replace(/^www\./, ""));
  for (const m of text.matchAll(/\b\p{Lu}[\p{L}'’-]{3,}\b/gu)) {
    const w = m[0].toLowerCase();
    if (!COMMON.has(w)) out.add(w);
  }
  return out;
}

export interface Link {
  note: MemoryItem;
  /** What the two notes share, in the words they use. */
  shared: string[];
}

const standsAlone = (m: MemoryItem, now: number): boolean =>
  !m.supersededBy && !m.private && !(m.expiresAt && Date.parse(m.expiresAt) <= now) && m.confidence !== "tentative" && !(m.source === "model" && m.confidence !== "confirmed");

/**
 * For the notes a search found, the OTHER notes that share a name or domain with them and are about a different part of
 * the owner's work (a different topic), so a link tells him something the search did not. At most `limit` links.
 */
export function linksFor(hits: MemoryItem[], all: MemoryItem[], now: number, limit = 3): Link[] {
  const hitIds = new Set(hits.map((h) => h.id));
  const wanted = new Map<string, MemoryItem>(); // entity -> the hit that has it
  for (const h of hits) for (const e of entitiesOf(h.text)) if (!wanted.has(e)) wanted.set(e, h);
  if (!wanted.size) return [];
  const out: Link[] = [];
  for (const m of all) {
    if (hitIds.has(m.id) || !standsAlone(m, now)) continue;
    const shared = [...entitiesOf(m.text)].filter((e) => wanted.has(e));
    if (!shared.length) continue;
    const from = wanted.get(shared[0]!)!;
    // The same topic as the hit it matches is a near-duplicate, not a connection across projects.
    if ((m.topic ?? topicOf(m.text, m.kind)) === (from.topic ?? topicOf(from.text, from.kind))) continue;
    out.push({ note: m, shared });
  }
  return out.sort((a, b) => b.shared.length - a.shared.length || b.note.updatedAt.localeCompare(a.note.updatedAt)).slice(0, limit);
}

/** The lines `recall` adds under its hits when linking is on. Empty when nothing connects. */
export function linkLines(hits: MemoryItem[], all: MemoryItem[], now: number): string[] {
  const links = linksFor(hits, all, now);
  if (!links.length) return [];
  return [
    "Connected notes (about something else the owner does; shares " + "a name with the notes above, not proof that they are about the same thing):",
    ...links.map((l) => { const d = doubts(l.note, now, { assumption: true }); return `[${l.note.id}] (${l.note.kind}, ${l.note.topic ?? topicOf(l.note.text, l.note.kind)}${d ? `, ${d}` : ""}; shares ${l.shared.slice(0, 2).join(", ")}) ${l.note.text}`; }),
  ];
}
