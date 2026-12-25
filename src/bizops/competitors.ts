// Competitor monitoring (ADR-0270): what a competitor's page shows (title, headings, prices next to product names),
// extracted by deterministic text rules, kept as a snapshot, and compared with the last snapshot: price changes, items
// added or removed, a new title or headings, a page that could not be read. Everything taken from a page is untrusted
// data: it is stored and shown only as cleaned, length-capped, quoted excerpts, never as instructions.
import { createHash } from "node:crypto";
import { htmlToText, lowerInPlace } from "../shared/html.ts";
import { formatMoney, parseMoney, pct } from "./money.ts";
import { clean, quoted } from "./report.ts";

export interface PageItem {
  name: string; price: number; raw: string;
  /** The shop's own product code, when the page's product data (JSON-LD) gives one: a rename keeps it. */
  sku?: string;
  /** What the visible page calls an item of the product data, where that is another name at the same price (E-973). */
  also?: string[];
}
/** How a page writes amounts: the decimal mark, when the owner knows it (E-850). */
export interface ExtractOptions { decimal?: "." | "," }
export interface Snapshot {
  url: string; host: string; fetchedAt: string;
  ok: boolean; error?: string;
  title?: string; headlines: string[]; items: PageItem[];
  /** When ok is false: the time of the last good read, carried over from the earlier snapshot. */
  lastGoodAt?: string;
}

const words = (name: string): Set<string> => new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2));

/** Words that stand before a price without naming an item. */
const PRICE_LABEL = /^(?:(?:our|sale|regular|current|special|list|retail|unit|your|new|old)\s+)?price$|^(?:now|was|from|only|total|sub-?total|buy now|add to (?:cart|basket|bag))$/i;

/**
 * The item of the page's product data that a priced line of the visible page is about, though it is named differently
 * (E-973): the same price, and every word of the shorter name is in the longer one ("Blue Ceramic Mug" for "Acme Ceramic
 * Mug 350 ml, Blue"), or the line only says "Price". Two items that each have a word of their own stay two.
 */
function sameItem(declared: PageItem[], name: string, price: number): PageItem | undefined {
  const w = words(name);
  return declared.find((d) => {
    if (d.price !== price) return false;
    if (PRICE_LABEL.test(name)) return true;
    const [few, many] = ((a, b) => (a.size <= b.size ? [a, b] : [b, a]))(w, words(d.name)) as [Set<string>, Set<string>];
    return few.size > 0 && [...few].every((x) => many.has(x));
  });
}

export const MAX_ITEMS = 200;
export const MAX_HEADLINES = 30;
const NAME_MAX = 80;

const PRICE = /(?:(?:[$€£]|US\$|USD|EUR|GBP|CHF)\s?-?\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{1,2})?|\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{1,2})?\s?(?:€|EUR|USD|GBP|CHF|\$|£))(?![\d])/gi;

/** Where a snapshot of this page lives in the workspace. */
export function snapshotPath(url: string): string {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 60) || "page";
  return `bizops/competitors/${host}-${createHash("sha256").update(u.href).digest("hex").slice(0, 10)}.json`;
}

const decode = (s: string) => htmlToText(s);

/** Currency marks whose amounts use "." as the decimal point and "," between thousands: `$1,200` is 1200 (E-850). */
const POINT_CURRENCY = /^(?:US\$|C\$|A\$|NZ\$|\$|£|USD|GBP|CAD|AUD|NZD)|(?:\$|£|USD|GBP|CAD|AUD|NZD)$/i;

/** A price as written on a page: with the owner's decimal mark, else the dollar/pound convention, else the strict rules. */
function pagePrice(raw: string, o: ExtractOptions): ReturnType<typeof parseMoney> {
  const decimal = o.decimal ?? (POINT_CURRENCY.test(raw.trim()) ? "." : undefined);
  return parseMoney(raw, 2, decimal ? { decimal } : {});
}

const MAX_LD_BLOCKS = 20, MAX_LD_BYTES = 256 * 1024, MAX_LD_NODES = 5000;

/**
 * Products a page declares as data (E-850): JSON-LD Product / ItemList / Offer blocks and the product price meta tags,
 * which shops fill even when the visible price is drawn by JavaScript. Bounded (blocks, bytes, nodes); never executed.
 */
function structuredItems(html: string, o: ExtractOptions): PageItem[] {
  const out: PageItem[] = [];
  let nodes = 0;
  const priceOf = (offers: unknown): { value: number; raw: string } | undefined => {
    for (const off of Array.isArray(offers) ? offers : [offers]) {
      if (!off || typeof off !== "object") continue;
      const r = off as Record<string, unknown>;
      const v = r.price ?? r.lowPrice ?? (r.priceSpecification as Record<string, unknown> | undefined)?.price;
      if (typeof v !== "number" && typeof v !== "string") continue;
      const text = typeof v === "number" ? (Number.isFinite(v) && v > 0 && v < 1e12 ? String(v) : "") : v;
      // schema.org prices use "." as the decimal mark whatever the page shows
      const p = parseMoney(text, 2, { decimal: "." });
      if (p.kind === "ok" && p.value > 0) return { value: p.value, raw: clean(`${text}${typeof r.priceCurrency === "string" ? ` ${r.priceCurrency}` : ""}`, 30) };
    }
    return undefined;
  };
  const walk = (n: unknown, depth: number): void => {
    if (!n || typeof n !== "object" || depth > 8 || ++nodes > MAX_LD_NODES || out.length >= MAX_ITEMS) return;
    if (Array.isArray(n)) { for (const x of n) walk(x, depth + 1); return; }
    const r = n as Record<string, unknown>;
    const type = ([] as unknown[]).concat(r["@type"] ?? []).map(String);
    if (type.includes("Product") && typeof r.name === "string") {
      const price = priceOf(r.offers);
      if (price) out.push({ name: clean(decode(r.name), NAME_MAX), price: price.value, raw: price.raw, ...(typeof r.sku === "string" && r.sku.trim() ? { sku: clean(r.sku, 60) } : {}) });
    }
    for (const k of ["@graph", "itemListElement", "item", "hasVariant", "mainEntity"]) if (k in r) walk(r[k], depth + 1);
  };
  // Linear scan: find an opening tag, then its closing tag once; an unclosed block ends the search (no rescans).
  const open = /<script\b[^<>]{0,2000}?type\s*=\s*["']?application\/ld\+json["']?[^<>]{0,2000}>/gi;
  const lower = lowerInPlace(html);
  for (let blocks = 0, m = open.exec(html); m && blocks < MAX_LD_BLOCKS; blocks++, m = open.exec(html)) {
    const start = m.index + m[0].length, end = lower.indexOf("</script", start);
    if (end < 0) break;
    open.lastIndex = end;
    if (end - start > MAX_LD_BYTES) continue;
    try { walk(JSON.parse(html.slice(start, end)), 0); } catch { /* a broken block is not data */ }
  }
  if (!out.length) {
    const meta = (prop: string) => new RegExp(`<meta\\b[^<>]{0,2000}?(?:property|name)\\s*=\\s*["']${prop}["'][^<>]{0,2000}>`, "i").exec(html)?.[0].match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
    const amount = meta("(?:product|og):price:amount"), title = meta("og:title");
    if (amount && title) {
      const p = parseMoney(amount, 2, o.decimal ? { decimal: o.decimal } : { decimal: "." });
      if (p.kind === "ok" && p.value > 0) out.push({ name: clean(decode(title), NAME_MAX), price: p.value, raw: clean(amount, 30) });
    }
  }
  return out.filter((i) => /[a-z]{2}/i.test(i.name));
}

/** Title, headings and priced items from a page (HTML or plain text). Deterministic; no model. */
/**
 * Remove whole elements by name in one forward pass (E-970): an opening tag up to its closing tag, or to the end of the
 * page when it is never closed. Unlike a lazy regex this never rescans the rest of the page for each unclosed opening.
 */
export function stripElements(html: string, names: string[]): string {
  const lower = lowerInPlace(html);
  const open = new RegExp(`<(${names.join("|")})\\b`, "gi");
  let out = "", at = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const close = lower.indexOf(`</${m[1]!.toLowerCase()}`, m.index + m[0].length);
    const stop = close < 0 ? -1 : lower.indexOf(">", close);
    out += `${html.slice(at, m.index)} `;
    at = stop < 0 ? html.length : stop + 1;
    if (at >= html.length) break;
    open.lastIndex = at;
  }
  return out + html.slice(at);
}

/** The inner text of each `<tag>...</tag>` (tags as a regex alternation of names), in one forward pass, at most `max`. */
function inner(html: string, tag: string, max: number): Array<{ name: string; body: string }> {
  const lower = lowerInPlace(html);
  const open = new RegExp(`<(${tag})\\b[^<>]{0,2000}>`, "gi");
  const none = new Map<string, number>(); // no closing tag of this name after this position
  const out: Array<{ name: string; body: string }> = [];
  for (let m = open.exec(html); m && out.length < max; m = open.exec(html)) {
    const name = m[1]!.toLowerCase(), from = m.index + m[0].length;
    if ((none.get(name) ?? Infinity) <= from) continue;
    const close = lower.indexOf(`</${name}`, from);
    if (close < 0) { none.set(name, Math.min(none.get(name) ?? Infinity, from)); continue; }
    out.push({ name, body: html.slice(from, close) });
    open.lastIndex = close;
  }
  return out;
}

/** Title, headings and priced items from a page (HTML or plain text). Deterministic; no model; linear in the page size. */
export function extractPage(body: string, o: ExtractOptions = {}): { title?: string; headlines: string[]; items: PageItem[] } {
  const first = body.search(/<[a-z!]/i);
  const isHtml = first >= 0 && body.lastIndexOf(">") > first;
  let title: string | undefined;
  const headlines: string[] = [];
  let lines: string[];
  if (isHtml) {
    const t = inner(body, "title", 1)[0];
    if (t) title = clean(decode(t.body.slice(0, 4000)), 120) || undefined;
    const bodyOnly = stripElements(body, ["script", "style", "noscript", "template", "svg", "head"])
      // cents drawn as a raised figure after the whole amount ($89<sup>99</sup>) are the decimals (E-850)
      .replace(/(\d)((?:\s{0,20}<\/?(?:span|b|strong|em)\b[^<>]{0,200}>){0,6})\s{0,20}<sup\b[^<>]{0,200}>\s{0,20}(\d{2})\s{0,20}<\/sup\s*>/gi, "$1.$3$2");
    for (const h1 of inner(bodyOnly, "h1|h2|h3", 500)) {
      const h = clean(decode(h1.body.slice(0, 4000)), 120);
      if (h && !headlines.includes(h)) headlines.push(h);
      if (headlines.length >= MAX_HEADLINES) break;
    }
    lines = htmlToText(bodyOnly, { lines: true }).split("\n");
  } else {
    lines = body.split(/\r?\n/);
    title = clean(lines.find((l) => l.trim()), 120) || undefined;
  }
  const items: PageItem[] = isHtml ? structuredItems(body, o) : [];
  const declared = [...items];
  const seen = new Set<string>(items.map((i) => i.name.toLowerCase()));
  let previous = "";
  for (const rawLine of lines) {
    const line = clean(rawLine, 400);
    if (!line) continue;
    const prices = [...line.matchAll(PRICE)];
    if (!prices.length) { if (/[a-z]{2}/i.test(line)) previous = line; continue; }
    const first = prices[0]!;
    // A strikethrough "was" price usually comes first and the current price last: take the last price on the line.
    const chosen = prices[prices.length - 1]!;
    let name = clean(line.slice(0, first.index).replace(/[\s:–—|-]+$/, ""), NAME_MAX);
    if (!/[a-z]{2}/i.test(name)) name = clean(previous, NAME_MAX);
    if (!name || !/[a-z]{2}/i.test(name)) continue;
    const parsed = pagePrice(chosen[0], o);
    if (parsed.kind !== "ok" || parsed.value <= 0) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const known = sameItem(declared, name, parsed.value);
    if (known) { if ((known.also ??= []).length < 5) known.also.push(name); continue; }
    items.push({ name, price: parsed.value, raw: clean(chosen[0], 30) });
    if (items.length >= MAX_ITEMS) break;
  }
  return { ...(title ? { title } : {}), headlines, items };
}

export type ChangeKind = "unreachable" | "recovered" | "price" | "removed" | "added" | "renamed" | "title" | "headline added" | "headline removed" | "baseline";
export interface Change { kind: ChangeKind; score: number; text: string; oldPrice?: number; newPrice?: number; pctChange?: number }

/** What changed from `prev` to `next`, ranked by significance (highest first). */
export function diffSnapshots(prev: Snapshot | undefined, next: Snapshot): Change[] {
  const out: Change[] = [];
  if (!next.ok) {
    out.push({ kind: "unreachable", score: 90, text: `page could not be read (${clean(next.error, 100)})${prev?.ok || prev?.lastGoodAt ? `; last good read ${prev.ok ? prev.fetchedAt : prev.lastGoodAt}` : ""}` });
    return out;
  }
  // After an outage the snapshot is not ok but still carries the last good items (lastGoodAt): compare with those, so a price
  // that changed meanwhile is reported, then say the page is readable again.
  const good = prev && (prev.ok || prev.lastGoodAt) ? prev : undefined;
  if (!good) {
    out.push({ kind: prev ? "recovered" : "baseline", score: prev ? 50 : 10, text: `${prev ? "readable again; new baseline" : "first snapshot (baseline)"}: ${next.items.length} priced item(s), ${next.headlines.length} heading(s)` });
    return out;
  }
  // Pair this run's items with the last run's: by the shop's product code, then by name, then a probable rename (E-850).
  const left = new Set(good.items), pairs: Array<{ o: PageItem; n: PageItem; how?: string }> = [];
  const added: PageItem[] = [];
  const take = (n: PageItem, find: (o: PageItem) => boolean): boolean => {
    for (const o of left) if (find(o)) { left.delete(o); pairs.push({ o, n, ...(o.name.toLowerCase() !== n.name.toLowerCase() ? { how: "same product code" } : {}) }); return true; }
    return false;
  };
  const pending = next.items.filter((n) => !(n.sku && take(n, (o) => o.sku?.toLowerCase() === n.sku!.toLowerCase())));
  for (const n of pending) if (!take(n, (o) => o.name.toLowerCase() === n.name.toLowerCase())) added.push(n);
  const removed = [...left];
  // An item under a second name that the other snapshot knows (E-973): its price differs from the product data's now, or did then.
  const called = (x: PageItem, name: string) => !!x.also?.some((a) => a.toLowerCase() === name.toLowerCase());
  for (const n of [...added]) { const o = good.items.find((x) => called(x, n.name)); if (o) { added.splice(added.indexOf(n), 1); pairs.push({ o, n: { ...n, name: o.name } }); } }
  for (const o of [...removed]) { const n = next.items.find((x) => called(x, o.name)); if (n) { removed.splice(removed.indexOf(o), 1); pairs.push({ o, n }); } }
  for (const { o, n } of renames(removed, added)) {
    removed.splice(removed.indexOf(o), 1); added.splice(added.indexOf(n), 1);
    pairs.push({ o, n, how: "probably renamed: most words of the name and a close price are the same" });
  }
  for (const { o, n, how } of pairs) {
    if (how) out.push({ kind: "renamed", score: 45, text: `item renamed: ${quoted(o.name)} -> ${quoted(n.name)} (${how})` });
    if (o.price !== n.price) {
      const p = pct(n.price - o.price, o.price)!;
      out.push({ kind: "price", score: Math.min(100, 50 + Math.abs(p)), text: `price of ${quoted(n.name)}: ${formatMoney(o.price)} -> ${formatMoney(n.price)} (${p > 0 ? "+" : ""}${p.toFixed(1)}%)`, oldPrice: o.price, newPrice: n.price, pctChange: p });
    }
  }
  for (const n of added) out.push({ kind: "added", score: 55, text: `item added: ${quoted(n.name)} at ${formatMoney(n.price)}`, newPrice: n.price });
  for (const o of removed) out.push({ kind: "removed", score: 60, text: `item removed: ${quoted(o.name)} (was ${formatMoney(o.price)})`, oldPrice: o.price });
  if ((good.title ?? "") !== (next.title ?? "")) out.push({ kind: "title", score: 40, text: `title changed: ${quoted(good.title)} -> ${quoted(next.title)}` });
  const hb = new Set(good.headlines), ha = new Set(next.headlines);
  for (const h of next.headlines) if (!hb.has(h)) out.push({ kind: "headline added", score: 30, text: `new heading: ${quoted(h)}` });
  for (const h of good.headlines) if (!ha.has(h)) out.push({ kind: "headline removed", score: 25, text: `heading gone: ${quoted(h)}` });
  if (!good.ok) out.push({ kind: "recovered", score: 50, text: `readable again after an outage (last good read ${good.lastGoodAt}); changes are against that read` });
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Removed and added items that are probably one item renamed: at least half their name words shared (Jaccard) and the
 * price within a factor of 1.5, and each the other's only best candidate. Two different products with near names and
 * prices can still pair; the change says "probably" and names both.
 */
export function renames(removed: PageItem[], added: PageItem[]): Array<{ o: PageItem; n: PageItem }> {
  const score = (o: PageItem, n: PageItem): number => {
    if (Math.max(o.price, n.price) > 1.5 * Math.min(o.price, n.price)) return 0;
    const a = words(o.name), b = words(n.name);
    const shared = [...a].filter((w) => b.has(w)).length;
    const sim = shared / (a.size + b.size - shared || 1);
    return sim >= 0.5 ? sim : 0;
  };
  const best = <T, U>(x: T, ys: U[], f: (x: T, y: U) => number): U | undefined => {
    let top: U | undefined, topScore = 0, tie = false;
    for (const y of ys) { const v = f(x, y); if (v > topScore) { top = y; topScore = v; tie = false; } else if (v && v === topScore) tie = true; }
    return tie ? undefined : top;
  };
  const out: Array<{ o: PageItem; n: PageItem }> = [];
  for (const n of added) {
    const o = best(n, removed, (x, y) => score(y, x));
    if (o && best(o, added, score) === n) out.push({ o, n });
  }
  return out;
}
