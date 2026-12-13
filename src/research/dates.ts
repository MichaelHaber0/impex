// When a source says it was written, and how old that makes it (ADR-0256). A claim about a price or a current office
// holder is only as good as the page's date; an undated page is not "recent" just because it was fetched today.
// Deterministic text rules; the fetch tool's own page metadata (article:published_time) is preferred when it is there.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = `(${MONTHS.map((m) => `${m}|${m === "september" ? "sept|" : ""}${m.slice(0, 3)}`).join("|")})\\.?`;
const monthIndex = (name: string) => { const n = name.toLowerCase().replace(/\.$/, "").replace(/^sept$/, "sep"); return MONTHS.findIndex((m) => m === n || m.slice(0, 3) === n); };
const iso = (y: number, m: number, d: number): string | undefined => {
  if (y < 1990 || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? back.toISOString().slice(0, 10) : undefined;
};

/** A date written in one of the common ways ("2026-03-04", "March 4, 2026", "4 March 2026", "Mar 4 2026"), as YYYY-MM-DD. */
export function parseWrittenDate(text: string): string | undefined {
  // An impossible date ("2026-13-45") is skipped, and a later valid one still counts.
  for (const w of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) { const d = iso(+w[1]!, +w[2]!, +w[3]!); if (d) return d; }
  let m: RegExpExecArray | null = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i").exec(text);
  if (m) return iso(+m[3]!, monthIndex(m[1]!) + 1, +m[2]!);
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE},?\\s+(\\d{4})\\b`, "i").exec(text);
  if (m) return iso(+m[3]!, monthIndex(m[2]!) + 1, +m[1]!);
  return undefined;
}

export interface PageDates { published?: string; updated?: string }

const PUBLISHED = /\b(?:published|posted|date published|first published|originally published|released|written)\b[^\n]{0,12}?[:\-–—]?\s*/i;
const UPDATED = /\b(?:last )?(?:updated|modified|revised)\b[^\n]{0,12}?[:\-–—]?\s*/i;

/** What a page says about its own date in its text: a "Published ..." and an "Updated ..." line, never a date in the body's story. */
export function findDates(text: string, now: number): PageDates {
  const head = text.slice(0, 3000); // a byline sits at the top; a date deep in an article is about something else
  const out: PageDates = {};
  const future = (d: string | undefined) => (d && Date.parse(d) > now ? undefined : d);
  for (const line of head.split("\n")) {
    const p = PUBLISHED.exec(line);
    const published = p && !out.published ? future(parseWrittenDate(line.slice(p.index + p[0].length, p.index + p[0].length + 70))) : undefined;
    if (published) out.published = published;
    const u = UPDATED.exec(line);
    const updated = u && !out.updated ? future(parseWrittenDate(line.slice(u.index + u[0].length, u.index + u[0].length + 70))) : undefined;
    if (updated) out.updated = updated;
  }
  return out;
}

export type FreshnessLabel = "fresh" | "recent" | "dated" | "old" | "undated";
export interface Freshness { label: FreshnessLabel; ageDays?: number }

const DAY = 86_400_000;
/** fresh: up to 90 days; recent: a year; dated: two years; old: older; undated: the page does not say. */
export function freshness(date: string | undefined, now: number): Freshness {
  if (!date) return { label: "undated" };
  const t = Date.parse(date);
  if (!Number.isFinite(t) || t > now + DAY) return { label: "undated" };
  const ageDays = Math.floor((now - t) / DAY);
  return { label: ageDays <= 90 ? "fresh" : ageDays <= 365 ? "recent" : ageDays <= 730 ? "dated" : "old", ageDays };
}
