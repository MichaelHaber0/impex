// What exactly changed between two texts, worked out word by word in code (ADR-0436, GitHub 298). A model that compares two contracts by
// reading them misses a changed amount in a long one, and calls two versions the same that are not. Pure: both lines use it.
//
// The words are compared across the whole text, whatever the lines and pages: a PDF breaks its lines elsewhere than the Word file it was made
// from. Sentences and paragraphs only decide how the differences are put together for a reader.

import { TRACKED } from "./office-text.ts";

export interface Part { text: string; mark?: "ins" | "del" }
export interface Change {
  kind: "changed" | "added" | "removed" | "moved";
  /** The sentences it stands in, with what differs marked. */
  before: Part[];
  after: Part[];
  /** What was one number, amount or date and is another now. */
  numbers: { before: string[]; after: string[] };
  /** Of these, which stands in the very place of which. */
  pairs: Array<[was: string, is: string]>;
  /** "not", "shall", "only": a word that turns the sense of a sentence. */
  sense: boolean;
  /** The clause or heading it stands under. */
  under?: string;
}
export interface Compared {
  /** exact: not one character differs. words: spaces, line breaks, quote marks or hyphens at a line's end, nothing else. */
  same?: "exact" | "words";
  changes: Change[];
  /** The whole newer text with everything taken out and put in, paragraph by paragraph. */
  redline: Part[][];
  /** Lines that stand on every page of a PDF and were left out of the comparison. */
  pageLines: boolean;
}
export interface Source {
  text: string;
  /** Lines may end in the middle of a sentence (a PDF, a text file). A Word file has one line for each paragraph. */
  wrapped?: boolean;
  /** Only its beginning is here. */
  cut?: boolean;
}

/** More than this of one text is not compared. */
export const MOST_CHARS = 2_000_000;
/** Of a rewritten stretch: how many pairs of words are looked at, in all, before it is simply called rewritten. */
const MOST_PAIRS = 40_000_000, STRETCH_PAIRS = 4_000_000;

// ---- Words ----

interface Word { text: string; key: string; gap: string }
const WORD = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[$€£¥₪₹]?\d+(?:[.,:/-]\d+)*(?:%|\p{L}+)?|[\p{L}\p{M}\p{N}_]+(?:['’&@./-][\p{L}\p{M}\p{N}_]+)*|\S/gu;
const plain = (w: string) => w.normalize("NFC").replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″«»]/g, '"').replace(/[‐‑‒–—―−]/g, "-");
const isNumber = (w: string) => /\d/.test(w) || /^(?:jan(?:uary)?|feb(?:ruary)?|march|apr(?:il)?|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:-\w+)?|hundred|thousand|million|half|double|twice)$/i.test(w);
const SENSE = /^(?:not|no|never|none|nor|without|except|unless|only|shall|must|may|can|cannot|will|should|won't|can't|\w+n't|all|any|always|either|both|at least|at most|more|less|before|after|exclusive|non-exclusive|irrevocable)$/i;

function wordsOf(text: string, ignoreCase: boolean): Word[] {
  const out: Word[] = [];
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    const key = plain(m[0]);
    out.push({ text: m[0], key: ignoreCase ? key.toLowerCase() : key, gap: text.slice(last, m.index) });
    last = m.index + m[0].length;
  }
  return out;
}

// ---- The text as its reader sees it ----

const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
const tidy = (s: string) => s.slice(0, MOST_CHARS).replace(/\r\n?/g, "\n").replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "").replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c]!).replace(/[\u00a0\u2000-\u200a\u202f\u3000\t]/g, " ").replace(/(?<! ) +(?=\n)/g, "") // from where a run begins: a run of 100,000 spaces took half a minute
  .replace(/^== (?:word|ppt)\/[\w/]+\.xml$/gm, "").replace(TRACKED, ""); // the names of a Word file's parts, and that changes are tracked in it (office-text.ts)

/** A PDF of more pages than this is none; to look at each of 100,000 empty ones took 275 MB. */
const MOST_PAGES = 5_000;
/**
 * The lines that stand at the top or the foot of the pages of a PDF: the same on each, or with the page's own number in them ("Lease agreement -
 * page 3 of 7"). Other numbers make other lines: a row of a price list that goes on over the pages, a sum carried over.
 */
function withoutPageLines(text: string): { text: string; cut: boolean } {
  const pages = text.split("\f");
  if (pages.length < 3 || pages.length > MOST_PAGES) return { text: pages.join("\n\n"), cut: false };
  // Each number as it is, and as its distance from the page's: "page 3 of 7" on the third page is "page <0> of 7" too.
  const shapes = (l: string, page: number): string[] => {
    const line = l.trim().replace(/ +/g, " "), parts = line.length > 300 ? [] : line.split(/(\d+)/);
    return parts.length > 13 ? [line] : parts.reduce((all: string[], x, i) => (i % 2 ? all.flatMap((a) => [a + x, `${a}<${Number(x) - page}>`]) : all.map((a) => a + x)), [""]);
  };
  const seen = new Map<string, number>(), most = Math.max(2, pages.length * 0.6);
  const edges = pages.map((p, page) => { const lines = p.split("\n"), full = lines.flatMap((l, i) => (l.trim() ? [i] : [])); return { lines, at: new Map([...full.slice(0, 2), ...full.slice(-2)].map((i) => [i, shapes(lines[i]!, page)])) }; });
  for (const { at } of edges) for (const s of new Set([...at.values()].flat())) seen.set(s, (seen.get(s) ?? 0) + 1);
  let cut = false, last = "";
  const out: string[] = [];
  for (const { lines, at } of edges) {
    const page = lines.filter((_, i) => { const gone = at.get(i)?.some((s) => s && seen.get(s)! > most) ?? false; cut ||= gone; return !gone; }).join("\n").replace(/^\n+|(?<!\n)\n+$/g, "");
    if (!page) continue;
    // A sentence goes on over the page: one line break, unless it had ended.
    if (out.length) out.push(/[.!?:;]$/.test(last) ? "\n\n" : "\n");
    out.push(last = page);
  }
  return { text: out.join(""), cut };
}
/** "agree-" at a line's end and "ment" on the next is "agreement", unless the other text writes it with the hyphen. */
function withoutLineHyphens(text: string, other: string): string {
  if (!/\p{L}-\n/u.test(text)) return text;
  const theirs = new Set(other.match(/(?<!\p{L})\p{L}+(?:-\p{L}+)+/gu)?.map((w) => w.toLowerCase()));
  return text.replace(/(?<!\p{L})(\p{L}+)-\n *(\p{Ll}+)/gu, (_, a: string, b: string) => (theirs.has(`${a}-${b}`.toLowerCase()) ? `${a}-${b}` : `${a}${b}`));
}

// ---- Sentences ----

const LABEL = /^(?:[-*•‣◦]|#{1,6}|(?:(?:clause|section|article|chapter|part|schedule|annex|exhibit|§) *)?(?:\d{1,3}(?:\.\d{1,3})*|[a-z]|[ivx]{1,5})[.):]|(?:clause|section|article|chapter|part|schedule|annex|exhibit|§) *[\dA-Z]) *(?= |$|\S)/i;
const SHORT_FOR = /^(?:mr|mrs|ms|dr|prof|no|nr|st|vs|inc|ltd|co|corp|art|sec|cl|para|approx|e\.g|i\.e|etc|\p{L})$/iu;

/** For every word the number of its sentence, and where each sentence begins. A new line begins one too, where it is no mere wrapping. */
function sentences(words: readonly Word[], wrapped: boolean, text: string): { of: Int32Array; starts: number[] } {
  const of = new Int32Array(words.length), starts: number[] = [];
  const lengths = wrapped ? text.split("\n").map((l) => l.length).filter(Boolean).sort((a, b) => a - b) : [], full = lengths.length > 3 ? lengths[Math.floor(lengths.length * 0.9)]! * 0.6 : Infinity;
  let line = 0; // the length of the line so far
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!, before = words[i - 1];
    let fresh = i === 0;
    if (before && w.gap.includes("\n")) {
      const head = words.slice(i, i + 4).map((x, n) => (n ? x.gap.replace(/\n.*/s, "") : "") + x.text).join("");
      const wraps = wrapped && !w.gap.includes("\n\n") && !/\n *\n/.test(w.gap) && line >= full && !LABEL.test(head) && (!/^[.!?:;]$/.test(before.text) || /^\p{Ll}/u.test(w.text));
      fresh = !wraps;
      line = 0;
    }
    if (before && !fresh && w.gap && /^[.!?]$/.test(before.text) && /^[\p{Lu}\p{N}"“'‘(\[$€£]/u.test(w.text)) {
      const p = words[i - 2];
      fresh = !(before.text === "." && p && (SHORT_FOR.test(p.text) || (i - 2 === starts.at(-1) && /^[\d.]+$/.test(p.text)))); // "Mr. Hill", "1. Term"
    }
    if (fresh) starts.push(i);
    of[i] = starts.length - 1;
    line += w.gap.length + w.text.length;
  }
  return { of, starts };
}

// ---- What both have in common ----

/** A stretch that differs: words a0..a1 of the older one stand as b0..b1 in the newer one; either may be empty. */
interface Gap { a0: number; a1: number; b0: number; b1: number }

function differences(a: Int32Array, b: Int32Array): Gap[] {
  const out: Gap[] = [], todo: Array<Gap & { level: number }> = [{ a0: 0, a1: a.length, b0: 0, b1: b.length, level: 0 }];
  let pairs = MOST_PAIRS;
  const RUNS = [6, 3, 1];
  while (todo.length) {
    let { a0, a1, b0, b1, level } = todo.pop()!;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { a0++; b0++; }
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) { a1--; b1--; }
    if (a0 === a1 && b0 === b1) continue;
    if (a0 === a1 || b0 === b1) { out.push({ a0, a1, b0, b1 }); continue; }
    const size = (a1 - a0) * (b1 - b0);
    if (size <= 40_000 || (level >= RUNS.length && size <= STRETCH_PAIRS)) {
      if ((pairs -= size) < 0) { out.push({ a0, a1, b0, b1 }); continue; }
      out.push(...closely(a, b, a0, a1, b0, b1));
      continue;
    }
    if (level >= RUNS.length) { out.push({ a0, a1, b0, b1 }); continue; }
    // Runs of words that stand once in each of the two are the same place; between them it goes on.
    const n = RUNS[level]!, at = (x: Int32Array, from: number, to: number) => {
      const once = new Map<string, number>();
      for (let i = from; i + n <= to; i++) { const k = n === 1 ? String(x[i]) : x.subarray(i, i + n).join(); once.set(k, once.has(k) ? -1 : i); }
      return once;
    };
    const mine = at(a, a0, a1), theirs = at(b, b0, b1), both: Array<[number, number]> = [];
    for (const [k, i] of mine) { const j = theirs.get(k); if (i >= 0 && j !== undefined && j >= 0) both.push([i, j]); }
    const kept = rising(both.sort((x, y) => x[0] - y[0]));
    if (!kept.length) { todo.push({ a0, a1, b0, b1, level: level + 1 }); continue; }
    let i = a0, j = b0;
    for (const [x, y] of kept) { if (x < i || y < j) continue; if (x > i || y > j) todo.push({ a0: i, a1: x, b0: j, b1: y, level: level + 1 }); i = x + n; j = y + n; }
    if (i < a1 || j < b1) todo.push({ a0: i, a1, b0: j, b1, level: level + 1 });
  }
  return out.sort((x, y) => x.a0 - y.a0 || x.b0 - y.b0);
}
/** The longest row of pairs whose second numbers rise too. */
function rising(pairs: Array<[number, number]>): Array<[number, number]> {
  const ends: number[] = [], back = new Int32Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[ends[mid]!]![1] < pairs[i]![1]) lo = mid + 1; else hi = mid; }
    if (lo) back[i] = ends[lo - 1]!;
    ends[lo] = i;
  }
  const out: Array<[number, number]> = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = back[i]!) out.push(pairs[i]!);
  return out.reverse();
}
/** Every pair of words of a short stretch looked at. */
function closely(a: Int32Array, b: Int32Array, a0: number, a1: number, b0: number, b1: number): Gap[] {
  const n = a1 - a0, m = b1 - b0, w = m + 1, len = new Uint16Array((n + 1) * w), out: Gap[] = [];
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[a0 + i] === b[b0 + j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  let i = 0, j = 0, from: [number, number] | undefined;
  const close = () => { if (from) out.push({ a0: a0 + from[0], a1: a0 + i, b0: b0 + from[1], b1: b0 + j }); from = undefined; };
  while (i < n || j < m) {
    if (i < n && j < m && a[a0 + i] === b[b0 + j]) { close(); i++; j++; continue; }
    from ??= [i, j];
    if (j >= m || (i < n && len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) i++; else j++;
  }
  close();
  return out;
}

/** Words that agree by chance between two changes ("the", a comma) belong to the change; a sentence put in begins where the sentence does. */
function readable(gaps: Gap[], a: Word[], b: Word[], startsA: Set<number>, startsB: Set<number>): Gap[] {
  const joined: Gap[] = [];
  for (const g of gaps) {
    const last = joined.at(-1), run = last && b.slice(last.b1, g.b0), real = run?.filter((w) => /[\p{L}\p{N}]/u.test(w.text)).length ?? 0;
    const size = (x: Gap) => Math.max(x.a1 - x.a0, x.b1 - x.b0);
    if (last && run!.length <= 6 && !run!.some((_, i) => i > 0 && startsB.has(last.b1 + i)) && (real === 0 || (real <= 2 && size(last) + size(g) >= 6 * real))) { last.a1 = g.a1; last.b1 = g.b1; }
    else joined.push({ ...g });
  }
  joined.forEach((g, n) => {
    const empty = g.a0 === g.a1 ? "a" : g.b0 === g.b1 ? "b" : undefined;
    if (!empty) return;
    const words = empty === "a" ? b : a, starts = empty === "a" ? startsB : startsA, [s, e] = empty === "a" ? [g.b0, g.b1] : [g.a0, g.a1], end = (i: number) => i === words.length || starts.has(i);
    const room = [Math.min(g.a0 - (joined[n - 1]?.a1 ?? 0), g.b0 - (joined[n - 1]?.b1 ?? 0)), Math.min((joined[n + 1]?.a0 ?? a.length) - g.a1, (joined[n + 1]?.b0 ?? b.length) - g.b1)];
    let best: number | undefined;
    for (const way of [-1, 1]) for (let by = 0; Math.abs(by) <= Math.min(room[way < 0 ? 0 : 1]!, 300); by += way) {
      if (by && (way < 0 ? words[s + by]!.key !== words[e + by]!.key : words[s + by - 1]!.key !== words[e + by - 1]!.key)) break;
      if (starts.has(s + by) && end(e + by) && (best === undefined || Math.abs(by) < Math.abs(best))) best = by;
    }
    if (best) { g.a0 += best; g.a1 += best; g.b0 += best; g.b1 += best; }
  });
  return joined;
}

// ---- Put together ----

export function compareTexts(older: Source, newer: Source, o: { ignoreCase?: boolean } = {}): Compared {
  const pageA = withoutPageLines(tidy(older.text)), pageB = withoutPageLines(tidy(newer.text)), pageLines = pageA.cut || pageB.cut;
  const textA = withoutLineHyphens(pageA.text, pageB.text), textB = withoutLineHyphens(pageB.text, pageA.text);
  const a = wordsOf(textA, o.ignoreCase === true), b = wordsOf(textB, o.ignoreCase === true), ids = new Map<string, number>();
  const ints = (ws: Word[]) => Int32Array.from(ws, (w) => { let n = ids.get(w.key); if (n === undefined) ids.set(w.key, n = ids.size); return n; });
  if (older.cut) a.pop(); // the last word may be half of one
  if (newer.cut) b.pop();
  const apartAt = differences(ints(a), ints(b)), end = apartAt.at(-1);
  // Where one was cut off, what the other has from there on is not taken out or put in: nobody has looked.
  if (end && end.a1 === a.length && end.b1 === b.length) {
    if (newer.cut) end.a1 = a.length = end.a0;
    if (older.cut) end.b1 = b.length = end.b0;
    if (end.a0 === end.a1 && end.b0 === end.b1) apartAt.pop();
  }
  const sA = sentences(a, older.wrapped !== false, textA), sB = sentences(b, newer.wrapped !== false, textB);
  const gaps = readable(apartAt, a, b, new Set(sA.starts), new Set(sB.starts));
  if (!gaps.length) return { same: older.text === newer.text ? "exact" : "words", changes: [], redline: redlineOf(a, b, gaps, sB.starts), pageLines };

  // Which word of the other text stands for this one, -1 where it differs.
  const toB = new Int32Array(a.length).fill(-1), toA = new Int32Array(b.length).fill(-1);
  for (let n = 0, i = 0, j = 0; n <= gaps.length; n++) {
    const g = gaps[n];
    for (const end = g?.a0 ?? a.length; i < end; i++, j++) { toB[i] = j; toA[j] = i; }
    if (g) { i = g.a1; j = g.b1; }
  }
  type Cut = { of: Int32Array; starts: number[] };
  // For each sentence the first and the last sentence of the other text that has words of it (-1: none), and the nearest one before and after it
  // that has any. The words stand in one order in both, so a stretch is read off its two ends: looked up word by word for every change, a text
  // without an end to its sentences (a transcript, a table) took minutes.
  const sideOf = (s: Cut, words: Word[], to: Int32Array, other: Cut) => {
    const n = s.starts.length, first = new Int32Array(n).fill(-1), last = new Int32Array(n).fill(-1), before = new Int32Array(n), after = new Int32Array(n);
    for (let i = 0; i < words.length; i++) if (to[i]! >= 0 && /[\p{L}\p{N}]/u.test(words[i]!.text)) { const u = s.of[i]!; last[u] = other.of[to[i]!]!; if (first[u]! < 0) first[u] = last[u]!; }
    for (let u = 0, at = -1; u < n; u++) before[u] = at = first[u]! < 0 ? at : u;
    for (let u = n - 1, at = n; u >= 0; u--) after[u] = at = first[u]! < 0 ? at : u;
    return { s, words, to, first, last, before, after, heads: new Map<number, { text: string; numbered: boolean } | undefined>() };
  };
  type Side = ReturnType<typeof sideOf>;
  const A = sideOf(sA, a, toB, sB), B = sideOf(sB, b, toA, sA);
  const range = (x: Side, u: number): [number, number] => [x.s.starts[u]!, x.s.starts[u + 1] ?? x.words.length];
  const common = (x: Side, u: number): boolean => x.first[u]! >= 0;
  type Span = [number, number] | undefined; // sentences from .. to
  const wider = (s: Span, u: number): [number, number] => (s ? [Math.min(s[0], u), Math.max(s[1], u)] : [u, u]);
  const hunks: Array<{ a: Span; b: Span; gaps: Gap[] }> = [];
  for (const g of gaps) {
    let sa: Span = g.a1 > g.a0 ? [sA.of[g.a0]!, sA.of[g.a1 - 1]!] : undefined, sb: Span = g.b1 > g.b0 ? [sB.of[g.b0]!, sB.of[g.b1 - 1]!] : undefined;
    // The sentence of the other text that goes with it.
    for (let round = 0; round < 3; round++) {
      const pull = (from: Span, x: Side, into: Span): Span => { const u = from ? x.after[from[0]]! : 1, v = from ? x.before[from[1]]! : 0; return u <= v ? wider(wider(into, x.first[u]!), x.last[v]!) : into; };
      const was = JSON.stringify([sa, sb]);
      sb = pull(sa, A, sb);
      sa = pull(sb, B, sa);
      if (JSON.stringify([sa, sb]) === was) break;
    }
    const last = hunks.at(-1), meets = (x: Span, y: Span) => Boolean(x && y && y[0] <= x[1]);
    if (last && (meets(last.a, sa) || meets(last.b, sb))) { if (sa) last.a = wider(wider(last.a, sa[0]), sa[1]); if (sb) last.b = wider(wider(last.b, sb[0]), sb[1]); last.gaps.push(g); }
    else hunks.push({ a: sa, b: sb, gaps: [g] });
  }
  // A new sentence right beside a changed one stands for itself.
  const apart = hunks.flatMap((h) => {
    if (!h.a || !h.b) return [h];
    const out: typeof hunks = [], after: typeof hunks = [], core = { a: [...h.a] as [number, number], b: [...h.b] as [number, number], gaps: h.gaps };
    for (const side of ["b", "a"] as const) {
      const x = side === "b" ? B : A, span = core[side];
      if (![...Array(span[1] - span[0] + 1).keys()].some((n) => common(x, span[0] + n))) continue;
      const lone = (from: number, to: number) => (side === "b" ? { a: undefined, b: [from, to] as [number, number], gaps: [] } : { a: [from, to] as [number, number], b: undefined, gaps: [] });
      let s = span[0], e = span[1];
      while (s < e && !common(x, s)) s++;
      while (e > s && !common(x, e)) e--;
      if (s > span[0]) out.push(lone(span[0], s - 1));
      if (e < span[1]) after.push(lone(e + 1, span[1]));
      span[0] = s; span[1] = e;
    }
    return [...out, core, ...after];
  });
  const parts = (x: Side, span: Span, mark: "ins" | "del"): Part[] => {
    if (!span) return [];
    const from = range(x, span[0])[0], to = range(x, span[1])[1], out: Part[] = [];
    for (let i = from; i < to; i++) push(out, `${i === from ? "" : x.words[i]!.gap.replace(/\s+/g, " ")}`, x.words[i]!.text, x.to[i]! < 0 ? mark : undefined);
    return out;
  };
  const differing = (x: Side, span: Span) => { const out: Word[] = []; if (span) for (let i = range(x, span[0])[0], to = range(x, span[1])[1]; i < to; i++) if (x.to[i]! < 0) out.push(x.words[i]!); return out; };
  let changes = apart.map(({ a: sa, b: sb, gaps: places }): Change & { is: string } => {
    const out = differing(A, sa), into = differing(B, sb), count = (ws: Word[]) => { const m = new Map<string, number>(); for (const w of ws) m.set(w.key, (m.get(w.key) ?? 0) + 1); return m; };
    const only = (ws: Word[], others: Word[]) => { const left = count(others); return ws.filter((w) => { const n = left.get(w.key) ?? 0; if (n) left.set(w.key, n - 1); return !n; }); };
    const other = (ws: Word[], others: Word[]) => only(ws, others).filter((w) => isNumber(w.text)).map((w) => w.text), numbers = { before: other(out, into), after: other(into, out) };
    const pairs = places.flatMap((g): Change["pairs"] => { const x = a.slice(g.a0, g.a1), y = b.slice(g.b0, g.b1), was = other(x, y), is = other(y, x); return was.length === is.length ? was.map((v, i) => [v, is[i]!]) : []; });
    const under = sb ? headingOf(B, sb[0]) : headingOf(A, sa![0]);
    return {
      kind: sa && sb ? "changed" : sb ? "added" : "removed", before: parts(A, sa, "del"), after: parts(B, sb, "ins"), numbers, pairs,
      sense: [...only(out, into), ...only(into, out)].some((w) => SENSE.test(plain(w.text))), ...(under ? { under } : {}), is: (sa && sb ? [] : sa ? out : into).map((w) => w.key).join(" "),
    };
  });
  // Taken out in one place and put in at another, word for word: moved.
  const put = new Map<string, typeof changes>(), moved = new Set<Change>();
  for (const c of [...changes].reverse()) if (c.kind === "added") { const same = put.get(c.is); if (same) same.push(c); else put.set(c.is, [c]); }
  for (const c of changes) {
    const there = c.kind === "removed" && c.is.split(" ").length >= 4 ? put.get(c.is)?.pop() : undefined;
    if (!there) continue;
    there.kind = "moved"; there.before = c.before;
    moved.add(c);
  }
  changes = changes.filter((c) => !moved.has(c));
  return { changes: changes.map(({ is: _, ...c }) => c), redline: redlineOf(a, b, gaps, sB.starts), pageLines };

  function headingOf(x: Side, u: number): string | undefined {
    for (let k = u; k >= 0 && k > u - 400; k--) { const h = headAt(x, k); if (h && (h.numbered || k < u)) return h.text; }
    return undefined;
  }
  /** What sentence k is a heading of, if it is one; looked at once, however many changes stand below it. */
  function headAt(x: Side, k: number): { text: string; numbered: boolean } | undefined {
    if (x.heads.has(k)) return x.heads.get(k);
    const [from, to] = range(x, k);
    let head: { text: string; numbered: boolean } | undefined;
    if (k === 0 || x.words[from]!.gap.includes("\n")) { // not in the middle of a line
      const line = x.words.slice(from, Math.min(to, from + 14)).map((w, i) => (i ? w.gap.replace(/\s+/g, " ") : "") + w.text).join("");
      const numbered = LABEL.test(line) && !/^[-*•‣◦]/.test(line), title = to - from <= 9 && !/[.,;:!?]$/.test(line) && /^[\p{Lu}\d#]/u.test(line);
      if (numbered || title) head = { text: line.replace(/^#+ */, "").replace(/(?<=\w{3,})[.:].*$/s, "").slice(0, 60).trim(), numbered };
    }
    x.heads.set(k, head);
    return head;
  }
}

function push(out: Part[], gap: string, text: string, mark: Part["mark"]): void {
  const last = out.at(-1);
  if (last && last.mark === mark) last.text += gap + text;
  else { if (last && gap) { if (last.mark) out.push({ text: gap }); else last.text += gap; } const now = out.at(-1); if (now && now !== last && !mark) now.text += text; else out.push({ text, ...(mark ? { mark } : {}) }); }
}
/** The newer text in its own paragraphs; what is gone stands where it stood. */
function redlineOf(a: Word[], b: Word[], gaps: readonly Gap[], starts: readonly number[]): Part[][] {
  const out: Part[][] = [[]], lines = new Set(starts.filter((i) => b[i]!.gap.includes("\n")));
  const add = (w: Word, mark: Part["mark"], fresh: boolean) => { if (fresh && out.at(-1)!.length) out.push([]); push(out.at(-1)!, out.at(-1)!.length ? w.gap.replace(/\s+/g, " ") || (mark && out.at(-1)!.at(-1)!.mark && out.at(-1)!.at(-1)!.mark !== mark ? " " : "") : "", w.text, mark); };
  let j = 0;
  for (let n = 0; n <= gaps.length; n++) {
    const g = gaps[n];
    for (const end = g?.b0 ?? b.length; j < end; j++) add(b[j]!, undefined, lines.has(j));
    if (!g) break;
    for (let i = g.a0; i < g.a1; i++) add(a[i]!, "del", /\n/.test(a[i]!.gap) && (i > g.a0 || g.b0 === g.b1));
    for (; j < g.b1; j++) add(b[j]!, "ins", lines.has(j));
  }
  return out.filter((p) => p.length);
}

// ---- In words ----

/** Of a passage that is new or gone altogether so many characters are given, and so many of one that differs in many places. */
const MOST_SHOWN = 1_500, MOST_PLACES = 2_000;
/**
 * One side of a change: «» around what differs, and of what stands between only so much that every place that differs is in it: a clause of a
 * contract is often one sentence of 2,000 characters. `rest` says what has no room even so.
 */
function shown(parts: readonly Part[]): { text: string; rest?: string } {
  const clip = (t: string) => (t.length > MOST_SHOWN ? `${t.slice(0, MOST_SHOWN)} …` : t), over = parts.reduce((n, p) => n + (p.mark ? Math.max(0, p.text.length - MOST_SHOWN) : 0), 0), more = over ? { rest: `${over.toLocaleString("en-US")} more characters` } : {};
  if (parts.every((p) => p.mark)) { const text = parts.map((p) => p.text).join(""); return { text: clip(text), ...(text.length > MOST_SHOWN ? { rest: `${(text.length - MOST_SHOWN).toLocaleString("en-US")} more characters` } : {}) }; }
  const pieces = (side: number) => parts.map((p, i) => {
    if (p.mark) return `«${clip(p.text)}»`;
    if (p.text.length <= 2 * side) return p.text;
    return i === 0 ? `… ${p.text.slice(-side)}` : i === parts.length - 1 ? `${p.text.slice(0, side)} …` : `${p.text.slice(0, side)} … ${p.text.slice(-side)}`;
  });
  for (const [side, most] of [[80, 500], [30, 900], [12, MOST_PLACES]] as const) { const text = pieces(side).join(""); if (text.length <= most) return { text, ...more }; }
  let text = "", n = 0;
  for (const p of pieces(12)) { if (n && text.length + p.length > MOST_PLACES) break; text += p; n++; }
  const places = parts.slice(n).filter((p) => p.mark).length;
  return { text, ...(places ? { rest: `${places.toLocaleString("en-US")} more places that differ` } : more) };
}
const rank = (c: Change) => (c.kind === "moved" ? 3 : c.numbers.before.length && c.numbers.after.length ? 0 : c.numbers.before.length || c.numbers.after.length ? 1 : c.sense ? 2 : 3);

/** A file with more to it than its words. */
const PAPER = /\.(?:docx|pptx|pdf|html?)\b/i;
/** Which of the two has changes tracked in it, as a line below the answer. */
export function sayTracked(sides: ReadonlyArray<{ name: string; text: string }>): string {
  const held = sides.filter((s) => s.text.includes(TRACKED)).map((s) => s.name);
  return held.length ? `\n[${held.join(" and ")} ${held.length > 1 ? "hold" : "holds"} tracked changes that nobody has accepted or refused yet. They were taken as made: what they take out is gone, what they put in is there. Say so.]` : "";
}

/** The complete list, numbers first; what has no room is counted, never left out without a word. */
export function sayChanges(c: Compared, names: { older: string; newer: string }, o: { most?: number; more?: string; /** Only a part of one of them was compared. */ part?: boolean } = {}): string {
  const paper = PAPER.test(`${names.older} ${names.newer}`), about = `${c.pageLines ? " Lines that repeat on every page (headers, footers, page numbers) were left out." : ""}${paper ? " Only words are compared: no pictures, layout or comments." : ""}`;
  if (c.same) return (c.same === "exact" || o.part ? (paper || o.part ? `No change${o.part ? " in the part that was compared" : ""}: ${names.older} and ${names.newer} hold the same words${o.part ? " there" : ""}.` : `Identical: ${names.older} and ${names.newer} hold the same text, character for character.`) : `The words are identical in ${names.older} and ${names.newer}; only spaces, line breaks, quote marks or hyphens differ.`) + about;
  const most = o.most ?? 9_000, count = (k: Change["kind"], word: string) => { const n = c.changes.filter((x) => x.kind === k).length; return n ? [`${n} ${word}`] : []; };
  const first = (whole: boolean) => `${c.changes.length} change${c.changes.length === 1 ? "" : "s"} from ${names.older} to ${names.newer}: ${[...count("changed", "changed"), ...count("added", "added"), ...count("removed", "removed"), ...count("moved", "moved")].join(", ")}. ${whole ? `This is the complete list${o.part ? " for the part that was compared" : ", compared"}` : "Not all of it has room here. It was compared"}${whole && o.part ? "," : ""} word by word.${about}`;
  const lines: string[] = [], show = (parts: readonly Part[]) => { const { text, rest } = shown(parts); short ||= Boolean(rest); return rest ? `${text} [${rest}]` : text; };
  let left = most - first(false).length - 150, n = 0, before = -1, short = false;
  for (const x of [...c.changes].sort((p, q) => rank(p) - rank(q))) {
    const was = short, pair = x.pairs.length ? ` ${x.pairs.slice(0, 8).map(([v, w]) => `${v} → ${w}`).join(", ")}${x.pairs.length > 8 ? ` and ${x.pairs.length - 8} more` : ""}.` : "";
    const where = x.under && !(x.kind === "removed" ? x.before : x.after).slice(0, 3).map((p) => p.text).join("").startsWith(x.under) ? ` (${x.under})` : "", r = rank(x), head = r === before ? "" : `\n${["Numbers, amounts and dates that changed:", "With numbers in them:", "Words that can turn the sense (not, shall, only ...):", "The rest:"][r]}\n`;
    const body = x.kind === "changed" ? `Changed${where}:${pair}\n   before: ${show(x.before)}\n   now: ${show(x.after)}` : x.kind === "added" ? `Added${where}: ${show(x.after)}` : x.kind === "removed" ? `Removed${where}: ${show(x.before)}` : `Moved${where}, word for word: ${x.after.map((p) => p.text).join("").replace(/^(.{200}).+$/su, "$1 …")}`;
    const line = `${head}${n + 1}. ${body}`;
    if (line.length > left) { short = was; break; }
    left -= line.length + 1; before = r; n++;
    lines.push(line);
  }
  const out = c.changes.length - n;
  if (out || short) lines.push(`\n[${out ? `${out} more change${out === 1 ? "" : "s"} do not fit here` : "What stands in square brackets above does not fit here"}. Say so${o.more ? `; ${o.more}` : ""}.]`);
  return [first(!out && !short), ...lines].join("\n");
}
