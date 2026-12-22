// Research caching (ADR-0256): a page read for one question is not downloaded again for the next one an hour later.
// Pages are third-party text kept as DATA on disk (data/research-cache.json), never put into a prompt from here; a read
// from the cache goes through the same tool path and is tainted like a fresh read. Entries end by age (a news page after
// a few hours, a reference page after a day), the cache holds a few dozen pages, and a damaged file starts it empty.
import fs from "node:fs";
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";

export interface CachedPage {
  /** The address the page was asked for, and the one it landed on after redirects. */
  url: string;
  landed: string;
  text: string;
  /** Where the page links to, as fetch_url lists it: shown to the model, never part of the text quotes are checked against. */
  links?: string;
  fetchedAt: number;
  published?: string;
  lastModified?: string;
}

export interface ResearchCache {
  get(url: string): CachedPage | undefined;
  put(page: CachedPage): void;
  size(): number;
}

export const CACHE_LIMITS = { pages: 40, charsPerPage: 20_000, ttlMs: 12 * 3_600_000 };

/** The cache key: the address without a fragment or a trailing slash, so the same page is one entry. */
export const cacheKey = (url: string): string => {
  try { const u = new URL(url); u.hash = ""; return u.href.replace(/\/$/, ""); } catch { return url; }
};

export function createResearchCache(o: { file?: string; now?: () => number; ttlMs?: number; warn?: (detail: string) => void } = {}): ResearchCache {
  const now = o.now ?? Date.now;
  const ttl = o.ttlMs ?? CACHE_LIMITS.ttlMs;
  let pages = new Map<string, CachedPage>();
  let disk: ReturnType<typeof jsonFile<{ pages: CachedPage[] }>> | undefined;
  if (o.file) {
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    disk = jsonFile<{ pages: CachedPage[] }>(o.file, {
      holds: "cached pages", indent: 0, backup: false, now, ...(o.warn ? { warn: o.warn } : {}),
      parse: (raw) => ({
        pages: (Array.isArray(objectOf(raw).pages) ? (objectOf(raw).pages as CachedPage[]) : []).filter((p) => p && typeof p.url === "string" && typeof p.text === "string" && Number.isFinite(p.fetchedAt)),
      }),
      empty: () => ({ pages: [] }),
    });
    try { pages = new Map(disk.read().pages.filter((p) => now() - p.fetchedAt < ttl).map((p) => [cacheKey(p.url), p])); } catch { /* unreadable this time: start empty, never overwrite it blindly */ disk = undefined; }
  }
  const save = () => { try { disk?.write({ pages: [...new Set(pages.values())] }); } catch { /* a cache that cannot be saved is just a smaller cache */ } };
  return {
    get(url) {
      const hit = pages.get(cacheKey(url));
      if (!hit) return undefined;
      if (now() - hit.fetchedAt >= ttl) { pages.delete(cacheKey(url)); return undefined; }
      return hit;
    },
    put(page) {
      const entry = { ...page, text: page.text.slice(0, CACHE_LIMITS.charsPerPage) };
      for (const key of [cacheKey(page.url), cacheKey(page.landed)]) { pages.delete(key); pages.set(key, entry); }
      while (pages.size > CACHE_LIMITS.pages * 2) pages.delete(pages.keys().next().value as string); // two keys can point at one page
      save();
    },
    size: () => new Set([...pages.values()]).size,
  };
}
