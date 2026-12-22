// The evidence ledger of one research task (ADR-0256, directive section 16). The model reads sources and states claims,
// each with a verbatim quote; CODE decides what the claim has earned. A claim is a verified fact only when its quote is
// really in the source text, the source is primary or highly credible, nothing equally credible contradicts it and the
// source is not too old for what it claims. Two independent sites that agree make a conclusion strongly supported. What
// the model labels an estimate or an assumption stays one. Everything else is unverified, and says why. The model never
// grades its own work: a page that says "this is verified" changes nothing, because only quotes and domains count.
import { assessSource, hostOf, isPrimaryFor, publisherOf, type Credibility } from "./credibility.ts";
import { findDates, freshness, type Freshness } from "./dates.ts";

export type ClaimKind = "fact" | "estimate" | "assumption";
export type Label = "verified" | "strong" | "estimate" | "assumption" | "unverified";

export interface LedgerSource {
  n: number;
  url: string;
  host: string;
  /** The page text the claims are checked against. */
  text: string;
  retrievedAt: string;
  published?: string;
  updated?: string;
  credibility: Credibility;
  freshness: Freshness;
}

export interface ClaimInput {
  claim: string;
  kind?: ClaimKind;
  /** The source number (or its URL). Required for a fact. */
  source?: number | string;
  /** A verbatim excerpt of the source that says it. */
  quote?: string;
  /** What the claim answers ("Acme monthly price"): claims with the same key are compared. */
  key?: string;
  /** The value the claim states ("$49"). */
  value?: string;
  /** Who or what the claim is about ("acme.com", "Acme"): a source that is its subject is primary. */
  about?: string;
  /** What this changes in the work being done. Listed in the report so research reaches the result. */
  implication?: string;
}

export interface Claim extends ClaimInput {
  n: number;
  kind: ClaimKind;
  sourceN?: number;
  quoteFound?: boolean;
  primary?: boolean;
}

export interface Evaluated {
  claim: Claim;
  label: Label;
  /** Plain reasons for the label. */
  why: string[];
  /** Other claims (by number) that disagree with this one on the same key. */
  contradicts: number[];
}

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[‘’“”"'`]/g, "").replace(/[^\p{L}\p{N}%$€£.,-]+/gu, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["the", "a", "an", "of", "for", "to", "in", "on", "is", "are", "and", "or", "per", "what", "how", "much", "does", "do"]);
const tokens = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length > 1 && !STOP.has(w)));

/** Same question: the same words. Order and filler do not matter; a key with extra words ("acme price enterprise plan") is another question. */
function sameKey(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared === x.size && shared === y.size;
}

/** The value stands in the quote as a whole token: "$5" is not in "$50 a month". */
function hasValue(quote: string, value: string): boolean {
  // "v26" is also written "v 26" (a page that styles the letter apart, seen live on nodejs.org, E-1281).
  const spaced = /^\p{L}{1,2}\d/u.test(value) ? value.replace(/^(\p{L}+)/u, "$1 ") : undefined;
  return hasToken(quote, value) || (spaced !== undefined && hasToken(quote, spaced));
}

function hasToken(quote: string, value: string): boolean {
  const tight = (t: string) => norm(t).replace(/\s+%/g, "%");
  const q = ` ${tight(quote)} `, v = tight(value);
  if (!v) return false;
  let i = q.indexOf(v);
  while (i >= 0) {
    const before = q[i - 1] ?? " ", after = q[i + v.length] ?? " ";
    if (!/[\p{L}\p{N}$€£]/u.test(before) && !/[\p{L}\p{N}]/u.test(after) && !(/[.,]/.test(after) && /\p{N}/u.test(q[i + v.length + 1] ?? ""))) return true;
    i = q.indexOf(v, i + 1);
  }
  return false;
}

interface Amount { num: number; unit: string }
function amount(value: string): Amount | undefined {
  const m = /([$€£]?)\s*(-?\d[\d,]*(?:\.\d+)?)\s*(k|m|b|bn|million|billion|thousand|%)?(?![a-z])/i.exec(value);
  if (!m) return undefined;
  const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, "%": 1 }[(m[3] ?? "").toLowerCase()] ?? 1;
  const unit = m[1] || (m[3] === "%" ? "%" : "");
  return { num: Number(m[2]!.replace(/,/g, "")) * mult, unit };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
interface Day { y: number; m?: number; d?: number }
/** A calendar date written as 2029-04-30, 2029/04/30, April 30, 2029, 30 Apr 2029 or April 2029; undefined for anything else (a bare year is a number, not a date). */
/** A month's whole name or its usual short form (jan, sept), nothing that merely starts like one ("marketing"). */
const FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (w: string): number => { const i = FULL_MONTHS.findIndex((f) => w === f || w === f.slice(0, 3) || (f === "september" && w === "sept")); return i + 1; };
export function parseDay(value: string): Day | undefined {
  const t = value.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ").replace(/\s+/g, " ");
  // Dots only in the full year.month.day form: 2029.1 and 1234.5 are numbers, not dates.
  let m = /^(\d{4})(?:([-/])(\d{1,2})(?:\2(\d{1,2}))?|\.(\d{1,2})\.(\d{1,2}))$/.exec(t);
  if (m) { const mo = Number(m[3] ?? m[5]), dd = m[4] ?? m[6], d = dd ? Number(dd) : undefined; return mo >= 1 && mo <= 12 && (d === undefined || (d >= 1 && d <= 31)) ? { y: Number(m[1]), m: mo, ...(d ? { d } : {}) } : undefined; }
  m = /^([a-z]{3,9})\.? (?:(\d{1,2}) )?(\d{4})$/.exec(t);
  if (m) { const mo = monthOf(m[1]!); return mo ? { y: Number(m[3]), m: mo, ...(m[2] ? { d: Number(m[2]) } : {}) } : undefined; }
  m = /^(\d{1,2}) ([a-z]{3,9})\.? (\d{4})$/.exec(t);
  if (m) { const mo = monthOf(m[2]!); return mo ? { y: Number(m[3]), m: mo, d: Number(m[1]) } : undefined; }
  return undefined;
}
/** Two dates agree where both say something: a month is consistent with a day in it, a different day is not. */
const sameDay = (a: Day, b: Day) => a.y === b.y && (a.m === undefined || b.m === undefined || a.m === b.m) && (a.m === undefined || b.m === undefined || a.d === undefined || b.d === undefined || a.d === b.d);

/** The two values state the same thing: equal numbers (within 0.1%, so $49 and $49.90 differ) in the same unit, or the same words. A version number is compared as words. */
const VERSION = /\d+\.\d+\.\d+/;
export function sameValue(a: string, b: string): boolean {
  const da = parseDay(a), db = parseDay(b);
  if (da && db) return sameDay(da, db);
  if (da || db) return norm(a) === norm(b); // a date against something else: words only, never the number inside the date
  const x = VERSION.test(a) || VERSION.test(b) ? undefined : amount(a), y = VERSION.test(a) || VERSION.test(b) ? undefined : amount(b);
  if (x && y && (x.unit === y.unit || !x.unit || !y.unit)) {
    const base = Math.max(Math.abs(x.num), Math.abs(y.num));
    return base === 0 || Math.abs(x.num - y.num) / base <= 0.001;
  }
  const p = norm(a), q = norm(b);
  return p === q || (p.length >= 4 && q.includes(p)) || (q.length >= 4 && p.includes(q));
}

/** Claims about things that change: a price, a version, who holds an office. An old page is not enough for these. */
const TIME_SENSITIVE = /\b(price|prices|pricing|cost|costs|fee|fees|rate|rates|current|currently|latest|today|now|version|release|ceo|president|market share|stock|population|opening hours|hours|available|in stock|deadline|policy|revenue|sales|headcount|employees|funding|valuation|ranking|rank)\b/i;

export class Ledger {
  readonly sources: LedgerSource[] = [];
  readonly claims: Claim[] = [];
  private readonly now: () => number;

  constructor(now: () => number = Date.now) { this.now = now; }

  /** Adds a page read. The same URL twice is one source. */
  addSource(o: { url: string; text: string; retrievedAt?: string; published?: string; updated?: string }): LedgerSource {
    const url = o.url;
    const existing = this.sources.find((s) => s.url === url);
    if (existing) return existing;
    const t = this.now();
    const found = findDates(o.text, t);
    const published = o.published ?? found.published;
    const updated = o.updated ?? found.updated;
    const n = this.sources.length + 1;
    const source: LedgerSource = {
      n, url, host: hostOf(url) ?? url, text: o.text, retrievedAt: o.retrievedAt ?? new Date(t).toISOString(),
      ...(published ? { published } : {}), ...(updated ? { updated } : {}),
      credibility: assessSource(url),
      // The date the claim is as old as is the page's own publication date; "updated" only helps when no other is known.
      freshness: freshness(published ?? updated, t),
    };
    this.sources.push(source);
    return source;
  }

  /** The first source whose text really holds this quote (E-1289: a claim that forgot to name its source). */
  sourceHolding(quote: string): LedgerSource | undefined {
    const q = norm(quote);
    return q.length >= 8 ? this.sources.find((s) => norm(s.text).includes(q)) : undefined;
  }

  source(ref: number | string | undefined): LedgerSource | undefined {
    if (ref === undefined) return undefined;
    return typeof ref === "number" ? this.sources.find((s) => s.n === ref) : this.sources.find((s) => s.url === ref) ?? this.sources.find((s) => s.n === Number(ref));
  }

  /**
   * Files a claim. The same statement from the same source filed again takes its old place when it says the same value or
   * the earlier one had no real quote behind it, so a corrected retry replaces the failed one and the report lists it
   * once (E-1289); two different values both stay, because that is a contradiction.
   */
  addClaim(input: ClaimInput): { claim: Claim; evaluation: Evaluated; again: boolean } {
    const src = this.source(input.source);
    const kind = input.kind ?? "fact";
    const old = this.claims.findIndex((c) => c.kind === kind && c.sourceN === src?.n && norm(c.claim) === norm(input.claim)
      && (c.value === input.value || (c.value && input.value && sameValue(c.value, input.value)) || (kind === "fact" && !c.quoteFound)));
    const claim: Claim = { ...input, n: old >= 0 ? old + 1 : this.claims.length + 1, kind };
    if (src) {
      claim.sourceN = src.n;
      if (input.quote) claim.quoteFound = norm(src.text).includes(norm(input.quote)) && norm(input.quote).length >= 8;
      claim.primary = isPrimaryFor(src.url, input.about) && src.credibility.tier !== "community" && src.credibility.tier !== "social";
    }
    if (old >= 0) this.claims[old] = claim;
    else this.claims.push(claim);
    return { claim, evaluation: this.evaluate().find((e) => e.claim.n === claim.n)!, again: old >= 0 };
  }

  /** Every claim with the label it has earned, given all the others. Recomputed each time: a later source can change it. */
  evaluate(): Evaluated[] {
    const facts = this.claims.filter((c) => c.kind === "fact");
    const sourceOf = (c: Claim) => (c.sourceN ? this.sources.find((s) => s.n === c.sourceN) : undefined);
    const grounded = (c: Claim): { ok: boolean; why: string[] } => {
      const s = sourceOf(c);
      if (!s) return { ok: false, why: ["no source was read for it"] };
      if (!c.quote) return { ok: false, why: ["it gave no quote from the source"] };
      if (!c.quoteFound) return { ok: false, why: ["the quote is not in the source text"] };
      if (c.value) {
        if (!hasValue(c.quote, c.value)) return { ok: false, why: [`the value "${c.value}" is not in the quoted text`] };
      } else {
        // No stated value: the claim must be what the quote says, not a quote that merely exists on the page.
        const claimWords = tokens(c.claim), quoteWords = tokens(c.quote);
        const found = [...claimWords].filter((w) => quoteWords.has(w)).length;
        if (claimWords.size && found / claimWords.size < 0.5) return { ok: false, why: ["the quote does not say what the claim says"] };
      }
      return { ok: true, why: [] };
    };
    const strength = (c: Claim): number => {
      const s = sourceOf(c)!;
      const fresh = { fresh: 8, recent: 4, dated: 0, old: -10, undated: -4 }[s.freshness.label];
      return s.credibility.score + (c.primary ? 25 : 0) + fresh;
    };
    const same = (a: Claim, b: Claim) => (a.key && b.key ? sameKey(a.key, b.key) : false);
    return this.claims.map((claim): Evaluated => {
      if (claim.kind === "assumption") return { claim, label: "assumption", why: ["stated as an assumption: not backed by a source"], contradicts: [] };
      if (claim.kind === "estimate") return { claim, label: "estimate", why: [claim.quote && claim.quoteFound ? `an estimate; the figures it rests on are quoted from [${claim.sourceN}]` : "an estimate, not a measured fact"], contradicts: [] };
      const g = grounded(claim);
      if (!g.ok) return { claim, label: "unverified", why: g.why, contradicts: [] };
      const mine = sourceOf(claim)!;
      const why: string[] = [];
      // Time-sensitive claims need a date the claim can stand on.
      const sensitive = TIME_SENSITIVE.test(`${claim.claim} ${claim.key ?? ""}`);
      if (sensitive && mine.freshness.label === "old") return { claim, label: "unverified", why: [`about something that changes, but the source is ${Math.round((mine.freshness.ageDays ?? 0) / 365)} years old`], contradicts: [] };
      // Others that state the same thing, and others that state something else.
      const others = facts.filter((o) => o.n !== claim.n && same(claim, o) && grounded(o).ok);
      const agreeing = others.filter((o) => claim.value && o.value ? sameValue(claim.value, o.value) : false);
      const disagreeing = others.filter((o) => claim.value && o.value ? !sameValue(claim.value, o.value) : false);
      const contradicts = disagreeing.map((o) => o.n);
      if (disagreeing.length) {
        const rival = disagreeing.reduce((best, o) => (strength(o) > strength(best) ? o : best));
        const gap = strength(claim) - strength(rival);
        if (gap <= -20) return { claim, label: "unverified", why: [`contradicted by [${rival.sourceN}] ("${rival.value}"), a stronger source (${sourceOf(rival)!.credibility.tier}${rival.primary ? ", primary" : ""})`], contradicts };
        if (gap < 20) return { claim, label: "unverified", why: [`[${rival.sourceN}] says "${rival.value}" and neither source is clearly stronger`], contradicts };
        why.push(`contradicted by [${rival.sourceN}], which is weaker (${mine.credibility.tier} outweighs ${sourceOf(rival)!.credibility.tier}${claim.primary ? ", and it is the primary source" : ""})`);
      }
      // Independent agreement: other sites (not the same registrable domain) quoting the same value.
      const independent = new Set([publisherOf(mine.url), ...agreeing.map((o) => publisherOf(sourceOf(o)!.url))]);
      const dateNote = mine.freshness.label === "undated" ? "the source gives no date" : mine.freshness.label === "dated" || mine.freshness.label === "old" ? `the source is from ${mine.published ?? mine.updated}` : "";
      if ((claim.primary || mine.credibility.score >= 85) && !(sensitive && (mine.freshness.label === "dated" || mine.freshness.label === "undated"))) {
        why.unshift(claim.primary ? "quoted from the primary source" : `quoted from a ${mine.credibility.tier} source`);
        if (independent.size > 1) why.push(`${independent.size - 1} independent site${independent.size > 2 ? "s" : ""} agree`);
        if (dateNote) why.push(dateNote);
        return { claim, label: "verified", why, contradicts };
      }
      const best = Math.max(mine.credibility.score, ...agreeing.map((o) => sourceOf(o)!.credibility.score));
      if (independent.size >= 2 && best >= 45) {
        why.unshift(`${independent.size} independent sites quote the same value`);
        if (dateNote) why.push(dateNote);
        return { claim, label: "strong", why, contradicts };
      }
      if (claim.primary) {
        // Only the date is missing: the subject's own live page is what there is to say, with the day it was read (E-1292).
        why.unshift(`on the subject's own site, but about something that changes and ${mine.freshness.label === "undated" ? "the page gives no date" : "the page is not recent"}`);
        return { claim, label: "unverified", why, contradicts };
      }
      why.unshift(`one source of ${mine.credibility.tier} credibility (${mine.credibility.score}/100): not enough alone`);
      if (dateNote) why.push(dateNote);
      return { claim, label: "unverified", why, contradicts };
    });
  }

  /** The disagreements: claims about the same thing that state different values, grouped by key. */
  contradictions(): Array<{ key: string; claims: number[] }> {
    const evaluated = this.evaluate();
    const groups: Array<{ key: string; claims: number[] }> = [];
    for (const e of evaluated) {
      if (!e.contradicts.length || !e.claim.key) continue;
      const set = new Set([e.claim.n, ...e.contradicts]);
      const found = groups.find((g) => g.claims.some((n) => set.has(n)));
      if (found) for (const n of set) { if (!found.claims.includes(n)) found.claims.push(n); }
      else groups.push({ key: e.claim.key, claims: [...set] });
    }
    return groups.map((g) => ({ ...g, claims: g.claims.sort((a, b) => a - b) }));
  }

  /** The findings, grouped by what they earned, with the sources, the disagreements and what each changes in the work. */
  report(): string {
    const evaluated = this.evaluate();
    if (!evaluated.length && !this.sources.length) return "Nothing researched yet: read sources with research_read, then state claims with research_claim.";
    const section = (title: string, label: Label) => {
      const rows = evaluated.filter((e) => e.label === label);
      if (!rows.length) return "";
      return `${title}\n${rows.map((e) => `- [claim ${e.claim.n}] ${e.claim.claim}${e.claim.value ? ` (${e.claim.value})` : ""}${e.claim.sourceN ? ` [${e.claim.sourceN}]` : ""} — ${e.why.join("; ")}`).join("\n")}`;
    };
    const parts = [
      section("VERIFIED FACTS (the quote is in a primary or highly credible source)", "verified"),
      section("STRONGLY SUPPORTED (independent sites agree)", "strong"),
      section("ESTIMATES", "estimate"),
      section("ASSUMPTIONS (not backed by a source: say so when you rely on them)", "assumption"),
      section("UNVERIFIED (do not state as fact)", "unverified"),
    ].filter(Boolean);
    const conflicts = this.contradictions();
    if (conflicts.length) {
      parts.push(`CONTRADICTIONS\n${conflicts.map((c) => `- "${c.key}": ${c.claims.map((n) => { const cl = this.claims.find((x) => x.n === n)!; return `[claim ${n}] ${cl.value ?? cl.claim} from [${cl.sourceN}]`; }).join(" vs ")}. Say both, or explain which to trust.`).join("\n")}`);
    }
    const implications = evaluated.filter((e) => e.claim.implication && (e.label === "verified" || e.label === "strong" || e.label === "estimate"));
    if (implications.length) parts.push(`WHAT THIS CHANGES IN THE WORK\n${implications.map((e) => `- ${e.claim.implication} (from claim ${e.claim.n}, ${e.label})`).join("\n")}`);
    const warnings = this.sources.filter((s) => s.freshness.label === "old" || s.freshness.label === "undated" || s.credibility.score < 40).map((s) => `- [${s.n}] ${s.freshness.label === "old" ? `old (${s.published ?? s.updated})` : s.freshness.label === "undated" ? "undated" : `low credibility (${s.credibility.tier})`}`);
    if (warnings.length) parts.push(`SOURCE WARNINGS\n${warnings.join("\n")}`);
    parts.push(`SOURCES\n${this.sources.map((s) => `[${s.n}] ${s.url} — ${s.credibility.tier} (${s.credibility.score}/100), ${s.published ? `published ${s.published} (${s.freshness.label})` : s.updated ? `updated ${s.updated} (${s.freshness.label})` : "undated"}, read ${s.retrievedAt.slice(0, 10)}`).join("\n")}`);
    return parts.join("\n\n");
  }
}
