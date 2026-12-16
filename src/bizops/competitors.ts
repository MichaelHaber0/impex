// Competitor monitoring (ADR-0270): what a competitor's page shows (title, headings, prices next to product names),
// extracted by deterministic text rules, kept as a snapshot, and compared with the last snapshot: price changes, items
// added or removed, a new title or headings, a page that could not be read. Everything taken from a page is untrusted
// data: it is stored and shown only as cleaned, length-capped, quoted excerpts, never as instructions.
import { createHash } from "node:crypto";
import { htmlToText } from "../shared/html.ts";
import { formatMoney, parseMoney, pct } from "./money.ts";
import { clean, quoted } from "./report.ts";

export interface PageItem { name: string; price: number; raw: string }
export interface Snapshot {
  url: string; host: string; fetchedAt: string;
  ok: boolean; error?: string;
  title?: string; headlines: string[]; items: PageItem[];
  /** When ok is false: the time of the last good read, carried over from the earlier snapshot. */
  lastGoodAt?: string;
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

/** Title, headings and priced items from a page (HTML or plain text). Deterministic; no model. */
export function extractPage(body: string): { title?: string; headlines: string[]; items: PageItem[] } {
  const isHtml = /<[a-z!][\s\S]*>/i.test(body);
  let title: string | undefined;
  const headlines: string[] = [];
  let lines: string[];
  if (isHtml) {
    const t = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(body);
    if (t) title = clean(decode(t[1]!), 120) || undefined;
    const bodyOnly = body.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<head\b[\s\S]*?<\/head\s*>/i, " ");
    for (const m of bodyOnly.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) {
      const h = clean(decode(m[2]!), 120);
      if (h && !headlines.includes(h)) headlines.push(h);
      if (headlines.length >= MAX_HEADLINES) break;
    }
    lines = htmlToText(bodyOnly, { lines: true }).split("\n");
  } else {
    lines = body.split(/\r?\n/);
    title = clean(lines.find((l) => l.trim()), 120) || undefined;
  }
  const items: PageItem[] = [];
  const seen = new Set<string>();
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
    const parsed = parseMoney(chosen[0]);
    if (parsed.kind !== "ok" || parsed.value <= 0) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name, price: parsed.value, raw: clean(chosen[0], 30) });
    if (items.length >= MAX_ITEMS) break;
  }
  return { ...(title ? { title } : {}), headlines, items };
}

export type ChangeKind = "unreachable" | "recovered" | "price" | "removed" | "added" | "title" | "headline added" | "headline removed" | "baseline";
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
  const before = new Map(good.items.map((i) => [i.name.toLowerCase(), i]));
  const after = new Map(next.items.map((i) => [i.name.toLowerCase(), i]));
  for (const [k, n] of after) {
    const o = before.get(k);
    if (!o) { out.push({ kind: "added", score: 55, text: `item added: ${quoted(n.name)} at ${formatMoney(n.price)}`, newPrice: n.price }); continue; }
    if (o.price !== n.price) {
      const p = pct(n.price - o.price, o.price)!;
      out.push({ kind: "price", score: Math.min(100, 50 + Math.abs(p)), text: `price of ${quoted(n.name)}: ${formatMoney(o.price)} -> ${formatMoney(n.price)} (${p > 0 ? "+" : ""}${p.toFixed(1)}%)`, oldPrice: o.price, newPrice: n.price, pctChange: p });
    }
  }
  for (const [k, o] of before) if (!after.has(k)) out.push({ kind: "removed", score: 60, text: `item removed: ${quoted(o.name)} (was ${formatMoney(o.price)})`, oldPrice: o.price });
  if ((good.title ?? "") !== (next.title ?? "")) out.push({ kind: "title", score: 40, text: `title changed: ${quoted(good.title)} -> ${quoted(next.title)}` });
  const hb = new Set(good.headlines), ha = new Set(next.headlines);
  for (const h of next.headlines) if (!hb.has(h)) out.push({ kind: "headline added", score: 30, text: `new heading: ${quoted(h)}` });
  for (const h of good.headlines) if (!ha.has(h)) out.push({ kind: "headline removed", score: 25, text: `heading gone: ${quoted(h)}` });
  if (!good.ok) out.push({ kind: "recovered", score: 50, text: `readable again after an outage (last good read ${good.lastGoodAt}); changes are against that read` });
  return out.sort((a, b) => b.score - a.score);
}
