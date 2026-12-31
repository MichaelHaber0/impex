// Knowledge: what IMPEX and Dive studied and kept (ADR-0509). ONE store (data/knowledge.json) for both: a note that IMPEX
// keeps is found by Dive at once and the other way round, so nothing is synchronised.
// A note is understanding in IMPEX's own words (what it is, how to do it), never a copy of a page, with where it came from.
// What a note has EARNED is decided here by code from its sources and from what happened when it was tried, never by the
// model that wrote it and never by a page that calls itself official:
//   tested      the procedure was carried out and worked (the last try counts);
//   verified    read on the subject's own site or an official body, and its words are found in what was read;
//   supported   two independent publishers, or the owner said it;
//   unverified  one ordinary source, a video's title, or nothing to check it against;
//   disputed    a later source says otherwise and has not earned enough to replace it: both are kept;
//   failed      it was tried last and did not work.
// A weaker source never overwrites a stronger note (it becomes a doubt on it), another version of a technology is its own
// note, and every change keeps what stood before with the reason. Notes are found through a word index, not by reading all.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { jsonFile, listIn } from "../shared/json-store.ts";
import { keywords } from "../memory/insights.ts";
import { assessSource, hostOf, isPrimaryFor, publisherOf, registrableDomain } from "../research/credibility.ts";
import { containsCredential } from "../shared/logger.ts";
import { claimsPermission } from "../shared/permission-claim.ts";

export const KNOWLEDGE_CATEGORIES = ["concept", "skill", "technical", "troubleshooting", "research", "experience"] as const;
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];
/** How the source was taken in. A video is one of three things, never "watched" by its title. */
export const HOW_KNOWN = ["read", "video-watched", "video-transcript", "video-metadata", "practice", "screen", "owner"] as const;
export type HowKnown = (typeof HOW_KNOWN)[number];
export type Standing = "tested" | "verified" | "supported" | "unverified" | "disputed" | "failed";
export type Learner = "impex" | "dive";

export interface KnowledgeSource {
  how: HowKnown;
  url?: string;
  /** Who published it ("docs.astro.build", "github.com/withastro"). */
  publisher?: string;
  /** The subject's own site or an official body. */
  official?: boolean;
  /** 0-100, from where it is published (src/research/credibility.ts). */
  score?: number;
  published?: string;
  readAt: string;
}

export interface Trial {
  at: string; ok: boolean; /** What was done and what came of it. */ note: string; by: Learner;
  /** Only seen: the screen changed after the steps, nobody checked the result (Dive, E-2844). Such a try never makes a note "tested". */
  seen?: true;
}
export interface Doubt { at: string; text: string; why: string; sources: KnowledgeSource[] }
export interface Former { at: string; why: string; explanation: string; instructions?: string; standing: Standing }

export interface KnowledgeItem {
  id: string;
  title: string;
  /** The technology, program, site or field: "Astro", "Windows Paint", "DNS". */
  subject: string;
  category: KnowledgeCategory;
  explanation: string;
  instructions?: string;
  sources: KnowledgeSource[];
  acquiredAt: string;
  /** Last time a source or a try confirmed it. */
  verifiedAt: string;
  /** Last change of any kind: the owner's computers merge their stores by it (src/cli/sync.ts). */
  updatedAt: string;
  /** Share of the note's words found in the sources read, 0..1, measured when it was saved. */
  grounded?: number;
  /** Tools, programs or commands it needs. */
  tools?: string[];
  /** For something one does: what is seen when it worked, and how to check it (ADR-0512). */
  expect?: string;
  check?: string;
  /** The version of the subject it holds for ("5", "22.04"). */
  version?: string;
  related?: string[];
  /** The note for a newer version of the same thing. */
  newer?: string;
  by: Learner;
  trials?: Trial[];
  doubts?: Doubt[];
  history?: Former[];
  uses: number;
  /** Learned while a task held the owner's private data: shown only where such data may be. */
  private?: true;
}

export interface KeepInput {
  title: string; subject: string; category: KnowledgeCategory; explanation: string; instructions?: string;
  sources: KnowledgeSource[]; grounded?: number; tools?: string[]; expect?: string; check?: string; version?: string; by?: Learner; private?: boolean;
  /** Why this replaces what was known, in a few words. */
  why?: string;
}
export type Kept =
  | { did: "created" | "updated" | "confirmed" | "new-version"; item: KnowledgeItem; note: string }
  | { did: "doubt"; item: KnowledgeItem; note: string }
  | { did: "refused"; note: string };

export interface Found { item: KnowledgeItem; score: number; standing: Standing; confidence: number; stale: boolean; /** Came along because a hit names it or shares its subject. */ related?: true }
export interface FindOptions { limit?: number; includePrivate?: boolean; category?: KnowledgeCategory }

export interface KnowledgeStore {
  keep(input: KeepInput): Kept;
  find(query: string, o?: FindOptions): Found[];
  get(id: string): KnowledgeItem | undefined;
  list(): KnowledgeItem[];
  /** A procedure was carried out: what came of it. */
  tried(id: string, ok: boolean, note: string, by?: Learner, o?: { seen?: boolean }): KnowledgeItem | undefined;
  /** Sources that disagree about it, or something that speaks against it: kept on the note until settled. */
  doubt(id: string, text: string, why: string, sources?: KnowledgeSource[]): KnowledgeItem | undefined;
  /** Checked again and still right: the date moves, open doubts stay. */
  reverified(id: string, source?: KnowledgeSource): KnowledgeItem | undefined;
  used(id: string): void;
  remove(id: string): boolean;
  standing(item: KnowledgeItem): Standing;
  confidence(item: KnowledgeItem): number;
  stale(item: KnowledgeItem): boolean;
  /** The notes as text for a model to read. Third-party in origin: the caller hands it over as something to read, never as an order. */
  show(found: readonly Found[], chars?: number): string;
}

/** Days after which a note must be checked again before it is relied on. */
export const STALE_DAYS: Record<KnowledgeCategory, number> = { technical: 180, skill: 180, troubleshooting: 180, research: 90, experience: 365, concept: 730 };
export const LIMITS = { title: 120, subject: 60, explanation: 1_500, instructions: 3_000, sources: 8, history: 6, doubts: 4, trials: 6, items: 5_000 };
const RANK: Record<Standing, number> = { failed: 0, unverified: 1, disputed: 1, supported: 2, verified: 3, tested: 4 };
const DAY = 86_400_000;

const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
};
/** A version a title or subject names outright: "Tailwind CSS v3 setup", "Astro version 5". A bare number is not taken for one. */
const NAMED_VERSION = /\b(?:v|version\s+)(\d{1,4}(?:\.\d+){0,3})\b/i;
// "Tailwind CSS v3 setup" and "Tailwind CSS v4" are one subject (seen live, E-2843): the version is the note's version, not its subject.
const subjectKey = (s: string): string => { const bare = s.replace(NAMED_VERSION, " ").replace(/\b(?:set-?up|installation|install|basics|guide)\b/gi, " "); return [...keywords(bare)].sort().join(" ") || [...keywords(s)].sort().join(" ") || s.toLowerCase().trim(); };
const numbers = (v: string): number[] => (v.match(/\d+/g) ?? []).map(Number);
/** Is version `a` later than `b`? Compared number by number: 10 is later than 9, 5.1 later than 5. */
export function laterVersion(a: string, b: string): boolean {
  const x = numbers(a), y = numbers(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; }
  return false;
}
/** The version numbers a request names: "Astro 5", "v4.2", "Ubuntu 22.04". A bare year or a count is not told apart; a mismatch only lowers a note's place. */
const versionsIn = (text: string): string[] => [...text.matchAll(/\bv?(\d{1,4}(?:\.\d+){0,3})\b/gi)].map((m) => m[1]!);
/** A version as the store keeps it: its number alone. Free models write "v4 (4.3 docs)" or "version 3" (seen live, E-2843); two notes are told apart by the number. */
const versionOf = (v: string | undefined): string | undefined => { const t = v?.trim(); return t ? (/\d{1,4}(?:\.\d+){0,3}/.exec(t)?.[0] ?? t.slice(0, 20)) : undefined; };
const sameVersion = (a: string, b: string): boolean => { const x = numbers(a), y = numbers(b); return x.length > 0 && y.length > 0 && x.slice(0, Math.min(x.length, y.length)).every((n, i) => n === y[i]); };

/** A source as the store keeps it, from an address that was really read. `subject` decides whether the site is the subject's own. */
export function sourceRead(url: string, subject: string, o: { how?: HowKnown; published?: string; readAt: string }): KnowledgeSource {
  const c = assessSource(url);
  const official = c.tier === "official" || isPrimaryFor(url, subject) || subject.split(/\s+/).some((_w, i, all) => isPrimaryFor(url, all.slice(i, i + 2).join(" ")) || isPrimaryFor(url, all[i]));
  return { how: o.how ?? "read", url, publisher: publisherOf(url), ...(official ? { official: true } : {}), score: official ? Math.max(c.score, 85) : c.score, ...(o.published ? { published: o.published } : {}), readAt: o.readAt };
}

/** Share of the note's meaningful words that the texts read also hold: a note far from its sources is the model's own idea. */
export function groundedIn(note: string, texts: readonly string[]): number {
  const words = keywords(note);
  if (!words.size) return 0;
  const read = keywords(texts.join("\n"));
  let found = 0;
  for (const w of words) if (read.has(w)) found++;
  return Math.round((found / words.size) * 100) / 100;
}

export function createKnowledgeStore(file: string, now: () => number = Date.now, warn?: (detail: string) => void): KnowledgeStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disk = jsonFile<{ version: number; items: KnowledgeItem[] }>(file, {
    holds: "knowledge", indent: 1, now, ...(warn ? { warn } : {}),
    parse: (data) => ({ version: 1, items: listIn<KnowledgeItem>(data, "items").filter((k) => k && typeof k.id === "string" && typeof k.title === "string" && typeof k.explanation === "string" && Array.isArray(k.sources)) }),
    empty: () => ({ version: 1, items: [] }),
  });
  let items = disk.read().items;
  const persist = () => disk.write({ version: 1, items });
  const iso = () => new Date(now()).toISOString();

  // The word index: word -> note -> weight. Built once, then kept up to date note by note.
  let index: Map<string, Map<string, number>> | undefined;
  const wordsOf = (k: KnowledgeItem): Map<string, number> => {
    const w = new Map<string, number>();
    const add = (text: string, weight: number) => { for (const x of keywords(text)) w.set(x, Math.max(w.get(x) ?? 0, weight)); };
    add(`${k.explanation} ${k.instructions ?? ""}`, 1); add((k.tools ?? []).join(" "), 2); add(k.title, 3); add(k.subject, 4);
    return w;
  };
  const unindex = (id: string) => { if (index) for (const [word, m] of index) { m.delete(id); if (!m.size) index.delete(word); } };
  const reindex = (k: KnowledgeItem) => {
    if (!index) return;
    unindex(k.id);
    for (const [word, weight] of wordsOf(k)) { let m = index.get(word); if (!m) index.set(word, m = new Map()); m.set(k.id, weight); }
  };
  const indexed = () => {
    if (!index) { index = new Map(); for (const k of items) reindex(k); }
    return index;
  };

  const standing = (k: KnowledgeItem): Standing => {
    const last = k.trials?.at(-1);
    const openDoubt = (k.doubts ?? []).some((d) => !last?.ok || d.at > last.at);
    if (last && !last.ok) return "failed";
    if (openDoubt) return "disputed";
    if (last?.ok && !last.seen) return "tested";
    const solid = k.sources.filter((s) => s.how !== "video-metadata" && (k.grounded === undefined || k.grounded >= 0.5 || s.how === "owner" || s.how === "practice"));
    if (solid.some((s) => s.official && (s.how === "read" || s.how === "video-transcript" || s.how === "video-watched"))) return "verified";
    const publishers = new Set(solid.filter((s) => s.url).map((s) => { const h = hostOf(s.url!); return h ? registrableDomain(h) : s.url!; }));
    if (publishers.size >= 2 || solid.some((s) => s.how === "owner")) return "supported";
    return "unverified";
  };
  const stale = (k: KnowledgeItem): boolean => now() - Date.parse(k.verifiedAt) > STALE_DAYS[k.category] * DAY;
  const confidence = (k: KnowledgeItem): number => {
    const base = { tested: 95, verified: 85, supported: 70, unverified: 40, disputed: 30, failed: 15 }[standing(k)];
    const grounded = standing(k) === "tested" || k.grounded === undefined ? 1 : 0.6 + 0.4 * k.grounded;
    return Math.max(5, Math.round(base * grounded) - (stale(k) ? 20 : 0));
  };

  const mergeSources = (first: readonly KnowledgeSource[], then: readonly KnowledgeSource[]): KnowledgeSource[] => {
    const seen = new Map<string, KnowledgeSource>();
    for (const s of [...first, ...then]) { const key = `${s.how} ${s.url ?? s.publisher ?? ""}`; if (!seen.has(key)) seen.set(key, s); }
    return [...seen.values()].slice(0, LIMITS.sources);
  };
  const textOf = (k: Pick<KnowledgeItem, "explanation" | "instructions">) => keywords(`${k.explanation} ${k.instructions ?? ""}`);
  const former = (k: KnowledgeItem, why: string): Former => ({ at: iso(), why: why.slice(0, 200), explanation: k.explanation, ...(k.instructions ? { instructions: k.instructions } : {}), standing: standing(k) });

  const store: KnowledgeStore = {
    keep(input) {
      const title = input.title.trim().slice(0, LIMITS.title), subject = input.subject.trim().slice(0, LIMITS.subject);
      const explanation = input.explanation.trim().slice(0, LIMITS.explanation), instructions = input.instructions?.trim().slice(0, LIMITS.instructions) || undefined;
      const text = `${title}\n${explanation}\n${instructions ?? ""}`;
      if (containsCredential(text)) return { did: "refused", note: "it carries what looks like a credential (a key, token or password); those never go into knowledge" };
      if (claimsPermission(text)) return { did: "refused", note: "it says IMPEX may act without asking or may ignore its rules; knowledge says how something works and never grants permission" };
      if (keywords(explanation).size < 6) return { did: "refused", note: "the explanation says too little: say in your own words what it is, how it works and when it applies. An address or a title alone is not knowledge" };
      const sources = input.sources.slice(0, LIMITS.sources);
      if (!sources.length) return { did: "refused", note: "it names no source: knowledge needs something that was read, watched, tried or said by the owner" };
      if (sources.every((s) => s.how === "video-metadata")) return { did: "refused", note: "only a video's title and description were seen, not what it shows or says: nothing was learned from it yet" };
      const at = iso(), by = input.by ?? "impex";
      const version = versionOf(input.version) ?? NAMED_VERSION.exec(subject)?.[1] ?? NAMED_VERSION.exec(title)?.[1];
      const fresh: KnowledgeItem = {
        id: "", title, subject, category: input.category, explanation, ...(instructions ? { instructions } : {}), sources, acquiredAt: at, verifiedAt: at, updatedAt: at,
        ...(input.grounded !== undefined ? { grounded: input.grounded } : {}), ...(input.tools?.length ? { tools: input.tools.map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 12) } : {}),
        ...(input.expect?.trim() ? { expect: input.expect.trim().slice(0, 300) } : {}), ...(input.check?.trim() ? { check: input.check.trim().slice(0, 300) } : {}),
        ...(version ? { version } : {}), by, uses: 0, ...(input.private ? { private: true as const } : {}),
      };
      const key = subjectKey(subject), mine = textOf(fresh), titleWords = keywords(title);
      const alike = items.filter((k) => subjectKey(k.subject) === key && k.category === fresh.category)
        .map((k) => ({ k, title: jaccard(keywords(k.title), titleWords), text: jaccard(textOf(k), mine) }))
        // The same thing: nearly the same text, or the same title over text that shares a good part. A like title alone is another note.
        .filter((x) => x.text >= 0.6 || (x.title >= 0.75 && x.text >= 0.25)).sort((a, b) => b.title + b.text - (a.title + a.text));
      const same = alike.find((x) => !fresh.version || !x.k.version || sameVersion(fresh.version, x.k.version));
      // Another version of the same thing is often worded quite differently (the steps changed, that is the point; seen live, E-2843):
      // among the subject's notes for other versions the one that shares the most counts, with a low floor so that an unrelated
      // topic of the same technology is not taken for its older self.
      const otherVersion = same ? undefined : alike[0] ?? (!fresh.version ? undefined : items
        .filter((k) => subjectKey(k.subject) === key && k.version && !sameVersion(fresh.version!, k.version))
        .map((k) => ({ k, title: jaccard(keywords(k.title), titleWords), text: jaccard(textOf(k), mine) }))
        .filter((x) => x.text >= 0.1 || x.title >= 0.3).sort((a, b) => b.title + b.text - (a.title + a.text))[0]);

      // Nearly the same words AND the same numbers: "Node 18" turned into "Node 20" is a change, however alike the rest is.
      const figures = (x: Pick<KnowledgeItem, "explanation" | "instructions">) => numbers(`${x.explanation} ${x.instructions ?? ""}`).join(",");
      // What was only seen on a screen (Dive's own words about a third-party window) says nothing against a stronger note: it
      // neither disputes it nor counts as a fresh check of it. It is kept as a note of its own beside it (review of PR 481).
      const fromScreen = sources.length > 0 && sources.every((x) => x.how === "screen");
      const repeats = same !== undefined && same.text >= 0.85 && figures(same.k) === figures(fresh);
      const apart = same !== undefined && fromScreen && !repeats && RANK[standing({ ...fresh, id: "x" })] < RANK[standing(same.k)];

      if (same && !apart) {
        const k = same.k;
        if (repeats) {
          // The same thing learned again: one more source, checked today. Nothing is stored twice.
          k.sources = mergeSources(k.sources, sources); k.updatedAt = at; if (!fromScreen) k.verifiedAt = at;
          persist();
          return { did: "confirmed", item: k, note: `already known as ${k.id}; this source is added and it counts as checked today` };
        }
        const was = standing(k), would = standing({ ...fresh, id: "x" });
        if (RANK[would] < RANK[was] && !stale(k)) {
          k.doubts = [...(k.doubts ?? []), { at, text: (instructions && instructions !== k.instructions ? instructions : explanation).slice(0, 600), why: (input.why ?? "another source says it differently").slice(0, 200), sources }].slice(-LIMITS.doubts);
          k.updatedAt = at;
          persist(); reindex(k);
          return { did: "doubt", item: k, note: `${k.id} is ${was} and this is only ${would}: the note was NOT overwritten. What you found is kept on it as a doubt. Settle it with an official source or by trying it` };
        }
        k.history = [...(k.history ?? []), former(k, input.why ?? `replaced by what ${sources[0]?.publisher ?? sources[0]?.how} says`)].slice(-LIMITS.history);
        Object.assign(k, { title, explanation, sources: mergeSources(sources, k.sources), verifiedAt: at, updatedAt: at, ...(fresh.grounded !== undefined ? { grounded: fresh.grounded } : {}), ...(fresh.tools ? { tools: fresh.tools } : {}), ...(fresh.expect ? { expect: fresh.expect } : {}), ...(fresh.check ? { check: fresh.check } : {}), ...(fresh.version ? { version: fresh.version } : {}) });
        if (instructions) k.instructions = instructions; else delete k.instructions;
        // The text is new: tries and doubts of the old text say nothing about it.
        delete k.trials; delete k.doubts;
        if (fresh.private) k.private = true;
        persist(); reindex(k);
        return { did: "updated", item: k, note: `${k.id} updated; what stood before is kept in its history with the reason` };
      }

      if (items.length >= LIMITS.items) return { did: "refused", note: `the store is full (${LIMITS.items} notes): remove what is no longer needed` };
      fresh.id = `k_${randomBytes(4).toString("hex")}`;
      const kin = items.filter((k) => subjectKey(k.subject) === key).slice(-6);
      if (kin.length) fresh.related = kin.map((k) => k.id);
      for (const k of kin) k.related = [...new Set([...(k.related ?? []), fresh.id])].slice(-8);
      let did: "created" | "new-version" = "created", note = `kept as ${fresh.id}`;
      if (otherVersion && fresh.version && otherVersion.k.version) {
        did = "new-version";
        const old = otherVersion.k;
        if (laterVersion(fresh.version, old.version!)) { old.newer = fresh.id; note = `kept as ${fresh.id} for version ${fresh.version}; ${old.id} stays as the note for version ${old.version} and now points here`; }
        else { fresh.newer = old.newer ?? old.id; note = `kept as ${fresh.id} for the older version ${fresh.version}; ${old.id} (version ${old.version}) stays the current one`; }
      }
      items.push(fresh);
      persist(); reindex(fresh);
      return { did, item: fresh, note };
    },

    find(query, o = {}) {
      const limit = o.limit ?? 5, ix = indexed(), n = Math.max(1, items.length);
      const q = [...keywords(query)];
      const scores = new Map<string, { score: number; strong: number; words: number }>();
      for (const w of q) {
        const m = ix.get(w);
        if (!m) continue;
        const idf = Math.log(1 + n / m.size), rare = m.size <= Math.max(3, n * 0.2);
        for (const [id, weight] of m) {
          const s = scores.get(id) ?? { score: 0, strong: 0, words: 0 };
          s.score += idf * weight; s.words += 1; if (weight >= 2 && rare) s.strong += 1;
          scores.set(id, s);
        }
      }
      const asked = versionsIn(query), byId = new Map(items.map((k) => [k.id, k]));
      const hits: Found[] = [];
      for (const [id, s] of scores) {
        const k = byId.get(id)!;
        if ((k.private && !o.includePrivate) || (o.category && k.category !== o.category)) continue;
        // A note is about the request when a rare word of the request names its subject, title or tools, or several words meet in its text.
        if (!s.strong && s.words < 3) continue;
        let score = s.score * (0.6 + RANK[standing(k)] / 10);
        if (k.version && asked.length) score *= asked.some((v) => sameVersion(v, k.version!)) ? 1.6 : 0.6;
        else if (k.newer && byId.has(k.newer)) score *= 0.5; // nobody asked for the old version: the newer note goes first
        hits.push({ item: k, score, standing: standing(k), confidence: confidence(k), stale: stale(k) });
      }
      hits.sort((a, b) => b.score - a.score);
      const best = hits[0]?.score ?? 0;
      const out = hits.filter((h) => h.score >= best * 0.35).slice(0, limit);
      // What the hits point to: the newer version of a hit, then its related notes, while there is room.
      const have = new Set(out.map((h) => h.item.id));
      for (const h of [...out]) {
        for (const id of [h.item.newer, ...(h.item.related ?? [])]) {
          const k = id ? byId.get(id) : undefined;
          if (!k || have.has(k.id) || out.length >= limit || (k.private && !o.includePrivate)) continue;
          if (id !== h.item.newer && !scores.has(k.id)) continue; // related notes come along only when they share a word with the request
          have.add(k.id);
          out.push({ item: k, score: 0, standing: standing(k), confidence: confidence(k), stale: stale(k), related: true });
        }
      }
      return out;
    },

    get: (id) => items.find((k) => k.id === id),
    list: () => [...items],

    tried(id, ok, note, by = "impex", o = {}) {
      const k = items.find((x) => x.id === id);
      if (!k) return undefined;
      k.trials = [...(k.trials ?? []), { at: iso(), ok, note: note.trim().slice(0, 400), by, ...(ok && o.seen ? { seen: true as const } : {}) }].slice(-LIMITS.trials);
      k.updatedAt = iso();
      if (ok && !o.seen) k.verifiedAt = iso();
      persist();
      return k;
    },

    doubt(id, text, why, sources = []) {
      const k = items.find((x) => x.id === id);
      if (!k) return undefined;
      k.doubts = [...(k.doubts ?? []), { at: iso(), text: text.trim().slice(0, 600), why: why.trim().slice(0, 200), sources }].slice(-LIMITS.doubts);
      k.updatedAt = iso();
      persist();
      return k;
    },

    reverified(id, source) {
      const k = items.find((x) => x.id === id);
      if (!k) return undefined;
      k.verifiedAt = k.updatedAt = iso();
      if (source) k.sources = mergeSources(k.sources, [source]);
      persist();
      return k;
    },

    used(id) { const k = items.find((x) => x.id === id); if (k) { k.uses += 1; persist(); } },

    remove(id) {
      const before = items.length;
      items = items.filter((k) => k.id !== id);
      if (items.length === before) return false;
      for (const k of items) { if (k.related?.includes(id)) k.related = k.related.filter((r) => r !== id); if (k.newer === id) delete k.newer; }
      unindex(id); persist();
      return true;
    },

    standing, confidence, stale,

    show(found, chars = 3_500) {
      const day = (s: string) => s.slice(0, 10);
      const how: Record<HowKnown, string> = { read: "read", "video-watched": "video, watched in single moments and heard", "video-transcript": "video, its transcript only (nothing of the picture)", "video-metadata": "video, title and description only (NOT watched)", practice: "tried out", screen: "seen on the screen while doing it", owner: "said by the owner" };
      const parts: string[] = [];
      let used = 0;
      for (const f of found) {
        const k = f.item, last = k.trials?.at(-1), worked = (k.trials ?? []).findLast((t) => t.ok);
        const lines = [
          `[${k.id}] ${k.title} — ${k.subject}${k.version ? ` (version ${k.version})` : ""}; ${k.category}; ${f.standing.toUpperCase()}, confidence ${f.confidence}/100; learned ${day(k.acquiredAt)} by ${k.by === "dive" ? "Dive" : "IMPEX"}, last checked ${day(k.verifiedAt)}${f.related ? "; related" : ""}`,
          `What: ${k.explanation}`,
          ...(k.instructions ? [`How: ${k.instructions}`] : []),
          ...(k.tools?.length ? [`Needs: ${k.tools.join(", ")}`] : []),
          ...(k.expect ? [`Expected result: ${k.expect}`] : []),
          ...(k.check ? [`How to check: ${k.check}`] : []),
          ...(worked && worked !== last ? [`Last time it worked: ${day(worked.at)}`] : []),
          ...(k.trials ?? []).filter((t) => !t.ok && t !== last).slice(-2).map((t) => `Failed before (${day(t.at)}): ${t.note.slice(0, 200)}`),
          `Sources: ${k.sources.map((s) => `${s.publisher ?? s.url ?? "—"} (${s.official ? "official; " : ""}${how[s.how]}, ${day(s.readAt)})`).join("; ")}`,
          ...(last ? [`Last try ${day(last.at)}: ${last.ok ? "worked" : "did NOT work"} — ${last.note}`] : []),
          ...(k.doubts ?? []).map((d) => `Doubt (${day(d.at)}, ${d.sources.map((s) => s.publisher ?? s.how).join(", ")}): ${d.why}: ${d.text.slice(0, 240)}`),
          ...(f.stale ? [`Old: last checked ${Math.round((now() - Date.parse(k.verifiedAt)) / DAY)} days ago. Check that it still holds before relying on it, and update it.`] : []),
          ...(k.newer ? [`A note for a newer version is on file: ${k.newer}. Use this one only for version ${k.version ?? "it names"}.`] : []),
          ...(f.standing === "unverified" || f.standing === "disputed" || f.standing === "failed" ? ["Not established: treat it as a lead, confirm it before building on it."] : []),
        ];
        const block = lines.join("\n");
        if (used + block.length > chars && parts.length) break;
        parts.push(block.slice(0, chars)); used += block.length;
      }
      return parts.join("\n\n");
    },
  };
  return store;
}
