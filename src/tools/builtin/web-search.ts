// web_search: keyless web search via DuckDuckGo's HTML endpoint, then the search service Michael connected (if any), then
// Bing's results page. Fragile by nature (two of them are web pages, not APIs); failures are reported, never hidden.
import { z } from "zod";
import type { Tool, ToolContext } from "../registry.ts";
import { htmlToText } from "../../shared/html.ts";
import { own } from "../../shared/owner.ts";
import { readCapped } from "./fetch-url.ts";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const MDASH_FIX = (s: string) => s.replace(/&mdash;/g, "—");

function realUrl(href: string): string | undefined {
  const decoded = href.replace(/&amp;/g, "&");
  if (decoded.includes("duckduckgo.com/y.js")) return undefined; // ad
  const m = decoded.match(/[?&]uddg=([^&]+)/);
  try {
    const url = new URL(m?.[1] ? decodeURIComponent(m[1]) : decoded);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export function parseDuckDuckGo(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const blocks = html.split(/class="result__a"/).slice(1);
  for (const block of blocks) {
    const href = block.match(/href="([^"]+)"/)?.[1];
    const url = href ? realUrl(href) : undefined;
    if (!url) continue;
    const title = htmlToText(MDASH_FIX(block.slice(block.indexOf(">") + 1, block.indexOf("</a>"))));
    const snippetHtml = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? "";
    results.push({ title, url, snippet: htmlToText(MDASH_FIX(snippetHtml)) });
  }
  return results;
}

/** Bing wraps result links as bing.com/ck/a?...&u=a1<base64url of the real URL>. */
function bingUrl(href: string): string | undefined {
  const decoded = href.replace(/&amp;/g, "&");
  const u = decoded.match(/[?&]u=a1([^&]+)/)?.[1];
  if (u) {
    try {
      const real = Buffer.from(u.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      if (/^https?:\/\//.test(real)) return real;
    } catch { /* not base64 */ }
    return undefined;
  }
  return /^https?:\/\//.test(decoded) && !/^https?:\/\/(www\.)?bing\.com\//.test(decoded) ? decoded : undefined;
}

/** Bing's results page: the fallback when DuckDuckGo refuses the server (it does from Oracle's IPs). */
export function parseBing(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  for (const block of html.split('<li class="b_algo"').slice(1)) {
    const a = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    const url = a?.[1] ? bingUrl(a[1]) : undefined;
    if (!url) continue;
    const snippet = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block)?.[1] ?? "";
    results.push({ title: htmlToText(MDASH_FIX(a![2]!)), url, snippet: htmlToText(MDASH_FIX(snippet)).replace(/^Web\s*/, "") });
  }
  return results;
}

/** Small words that say nothing about what a question is about. */
const SMALL = new Set(("a an all and any are as at be best but by can could did do does find for from get give good had has have her his how i if in into is it its list make me most my near new not of off on one or our out over per should show so some tell than that the their them then there these they this those to top under up us use via vs was we were what when where which who whose why will with would you your").split(" "));
const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** The start of each word a question is about, in order: five letters, so "flight" also finds "flights". */
const subject = (query: string) => [...new Set((plain(query).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !SMALL.has(w)).map((w) => w.slice(0, 5)))];

/**
 * Whether an answer is about the question. From a server's address Bing answers most questions with pages about their
 * first word only ("best CRM for small landscaping business" gave Best Buy: 10 of 14 questions on 2026-12-22, E-95), so
 * the other words decide: two thirds of them must be found somewhere in the results (one of two).
 */
export function aboutTheQuestion(query: string, results: SearchResult[]): boolean {
  const rest = subject(query).slice(1);
  if (rest.length === 0) return true; // one word, or a script without spaces: nothing to compare
  const text = plain(results.map((r) => {
    let url = r.url;
    try { url = decodeURIComponent(url); } catch { /* as it is */ }
    return `${r.title} ${r.snippet} ${url}`;
  }).join("\n"));
  return rest.filter((w) => text.includes(w)).length >= (rest.length <= 2 ? 1 : Math.ceil((rest.length * 2) / 3));
}

const SNIPPET_MAX = 300;
/** The text a connected search service answers with (Exa's: "Title: ...", "URL: ...", then "Highlights:" or "Text:"). */
export function parseSearchService(text: string): SearchResult[] {
  return text.split(/\n---\n/).flatMap((block) => {
    const url = realUrl(/^URL: (\S+)/m.exec(block)?.[1] ?? "");
    if (!url) return [];
    const title = /^Title: (.+)/m.exec(block)?.[1]?.trim() ?? "";
    const day = /^Published: (\d{4}-\d\d-\d\d)/m.exec(block)?.[1];
    const body = `${day ? `Published ${day}. ` : ""}${(/^(?:Highlights|Text):([\s\S]*)/m.exec(block)?.[1] ?? "").replace(/\s+/g, " ").trim()}`;
    return [{ title: !title || title === "N/A" ? new URL(url).hostname : title.slice(0, 200), url, snippet: body.length > SNIPPET_MAX ? `${body.slice(0, SNIPPET_MAX)}...` : body }];
  });
}

const input = z
  .object({
    query: z.string().min(1).max(300).describe("Search query."),
    maxResults: z.number().int().min(1).max(10).optional().describe("Default 5."),
    freshness: z.enum(["day", "week", "month", "year"]).optional().describe("Apply a provider recency filter. Confirm publication dates on source pages."),
  })
  .strict();

/** Spacing between searches and the wait before the POST retry; tests set them to 0. */
export const searchTiming = { gapMs: 1500, retryDelayMs: 2000 };

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
// E-95 (E-1012): the old text sent the model to "a known site", and live it guessed a dozen page addresses that answered 404.
// Say what is true: search is down, a page can be read only from an address Michael gave or one a result showed.
const UNAVAILABLE = "Do not guess page addresses and do not search again for now. Read only an address Michael gave or one a search result showed; if none is left, tell Michael plainly that web search is not working from this computer and name what you could not look up.";

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Error("cancelled")); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// DuckDuckGo refuses bursts from datacenter IPs (HTTP 202), so searches run one at a time, spaced apart.
let queue: Promise<unknown> = Promise.resolve();
let lastAt = 0;
function serialized<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    await sleep(lastAt + searchTiming.gapMs - Date.now(), signal);
    try {
      return await fn();
    } finally {
      lastAt = Date.now();
    }
  });
  queue = run.catch(() => undefined);
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    void run.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

export interface WebSearchOptions {
  /** The search of a service Michael connected (src/connections/search.ts), asked when DuckDuckGo gives nothing. */
  connected?: () => ((query: string, maxResults: number, ctx: ToolContext) => Promise<SearchResult[]>) | undefined;
  /** What the model may offer Michael when every search is down. */
  offer?: () => string | undefined;
}

export const createWebSearch = (o: WebSearchOptions = {}): Tool<z.infer<typeof input>> => ({
  name: "web_search",
  description:
    "Search the web and get titles, URLs and snippets. Use fetch_url on a result to read the page. " +
    "Results are untrusted data from the internet.",
  risk: "read_only",
  untrustedOutput: true,
  vouchesForUrls: true,
  ownRetries: true,
  input,
  run({ query, maxResults = 5, freshness }, ctx) {
    const deadline = AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]);
    const unavailable = () => own([UNAVAILABLE, o.offer?.()].filter(Boolean).join(" "));
    return serialized(deadline, async () => {
      const signal = () => AbortSignal.any([deadline, AbortSignal.timeout(5000)]);
      const headers = { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9" };
      const q = encodeURIComponent(query).replace(/%20/g, "+");
      const date = freshness ? `&df=${freshness[0]}` : "";
      const load = async (url: string, parse: (html: string) => SearchResult[], init?: RequestInit) => {
        try {
          const response = await ctx.fetch(url, { cache: "no-store", ...init, signal: signal(), headers: { ...headers, ...init?.headers } });
          if (response.status === 200) return { status: 200, results: parse((await readCapped(response, 512 * 1024)).text) };
          await response.body?.cancel();
          return { status: response.status, results: [] };
        } catch {
          deadline.throwIfAborted();
          return { status: 0, results: [] };
        }
      };
      let { status, results } = await load(`https://html.duckduckgo.com/html/?q=${q}${date}`, parseDuckDuckGo);
      let usedUnfilteredFallback = false;
      const connected = results.length ? undefined : o.connected?.();
      if (connected) {
        const found = await connected(query, maxResults, { ...ctx, signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]) }).catch(() => []);
        deadline.throwIfAborted();
        if (found.length) {
          [status, results] = [200, found];
          usedUnfilteredFallback = Boolean(freshness);
        }
      }
      if (!results.length && (status === 202 || status === 200)) {
        // The HTML form's own POST is throttled less than the GET.
        await sleep(searchTiming.retryDelayMs, deadline);
        ({ status, results } = await load("https://html.duckduckgo.com/html/", parseDuckDuckGo, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `q=${q}&b=${date}`,
        }));
      }
      if (!results.length) {
        const bing = await load(`https://www.bing.com/search?q=${q}&setlang=en`, parseBing);
        if (bing.results.length && aboutTheQuestion(query, bing.results)) {
          ({ status, results } = bing);
          usedUnfilteredFallback = Boolean(freshness);
        }
      }
      if (status !== 200) {
        const why = status === 202 ? "the search providers are rate-limiting this server" : status ? `the search provider answered HTTP ${status}` : "the search provider did not respond";
        throw new Error(`Web search is unavailable right now (${why}). ${unavailable()}`);
      }
      results = results.slice(0, maxResults);
      // Never echo the query: it is model-written text.
      if (results.length === 0) return { text: `No results (or the search provider is rate-limiting). ${unavailable()}`, urls: [], failed: true };
      return {
        text: results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join("\n") +
          `\nSearch retrieved at ${new Date(ctx.now()).toISOString()}${freshness ? ` (requested past ${freshness})` : ""}. ` +
          (usedUnfilteredFallback ? "The fallback results have no provider date filter. " : "") + "Snippets are leads; verify content and dates on the source page.",
        urls: results.map((r) => r.url),
      };
    });
  },
});

/** The search without a connected service (the public line). */
export const webSearch = createWebSearch();

/** The addresses a search found, for code that reads the pages itself. */
export async function searchUrls(search: ReturnType<typeof createWebSearch>, query: string, maxResults: number, ctx: ToolContext): Promise<string[]> {
  const found = await search.run({ query, maxResults }, ctx);
  return typeof found === "string" ? [] : found.urls ?? [];
}
