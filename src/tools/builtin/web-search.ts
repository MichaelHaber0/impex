// web_search: keyless web search, one source after another (ADR-0369): DuckDuckGo's HTML page; the search service Michael
// connected, if any; for his own tasks a free search made for agents; Bing's page, kept only when it is about the question;
// a small free engine (ADR-0368); last, where it helps, Wikipedia.
// Fragile by nature (web pages and free limits, no contract); failures are reported, never hidden.
import crypto from "node:crypto";
import { z } from "zod";
import type { Tool, ToolContext } from "../registry.ts";
import { taskHoldsPrivate } from "../../models/private-data.ts";
import { htmlToText } from "../../shared/html.ts";
import { own } from "../../shared/owner.ts";
import { readCapped } from "./fetch-url.ts";
import { searchWikipedia } from "./world.ts";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  /** The day the page says it was published, when the source tells. */
  date?: string;
}

const MDASH_FIX = (s: string) => s.replace(/&mdash;/g, "—");

/** An address that may be shown and opened: a web page, without a sign-in inside. */
function webUrl(href: string): string | undefined {
  try {
    const url = new URL(href);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function realUrl(href: string): string | undefined {
  const decoded = href.replace(/&amp;/g, "&");
  if (decoded.includes("duckduckgo.com/y.js")) return undefined; // ad
  const m = decoded.match(/[?&]uddg=([^&]+)/);
  try { return webUrl(m?.[1] ? decodeURIComponent(m[1]) : decoded); } catch { return undefined; }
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

/** Words that say nothing about what a question is about. */
const SMALL_WORDS = new Set(
  ("a an the of in on at to for from by with and or not is are was were be been do does did how what when where which who whom why will would can could " +
    "should has have had it its this that these those my me i we you your our their his her about into over than then there vs versus via per as if so no yes near").split(" "),
);
/** Scripts that put no space between words: which words a page shares with the question cannot be told. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const wordsOf = (s: string): string[] => [...new Set(s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])];

/** One word in two forms: "pump" and "pumps", "heating" and "heat"; in other scripts also with a prefix joined on. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (/[^\p{sc=Latin}\p{N}]/u.test(a) && short >= 3 && (a.includes(b) || b.includes(a))) return true;
  if (short < 4) return false;
  let i = 0;
  while (i < short && a[i] === b[i]) i++;
  return i >= Math.max(4, short - 1);
}

/** What a question asks about: its words without operators (`site:`, OR) and small words, each once. */
function contentWords(query: string): string[] {
  const words = wordsOf(query.replace(/(?:^|\s)-?\w+:\S+/g, " ").replace(/\b(?:OR|AND|NOT)\b/g, " ")).filter((w) => !SMALL_WORDS.has(w));
  return words.filter((w, i) => !words.slice(0, i).some((x) => sameWord(x, w)));
}

/**
 * Whether a page of results is about the question. Bing answers programs with pages about one word of it ("heat" for "how
 * a heat pump heats a home"), and a model reads those as the web's answer (E-1460: 15 of the 17 heat-pump searches of
 * one live run). A result counts when it shares two of the question's words (three of a long question); a page fits when a third
 * of its results count, so one stray result never throws a good page away. True where the words cannot be judged, and for a
 * question of one word, which has nothing to compare.
 */
export function fitsQuestion(query: string, results: readonly SearchResult[]): boolean {
  const asked = contentWords(query);
  if (asked.length < 2 || UNSPACED.test(query)) return true;
  const need = asked.length <= 5 ? 2 : 3;
  return results.filter((r) => shared(asked, r).length >= need).length * 3 >= results.length;
}

/** The question's words that a result has. */
function shared(asked: readonly string[], r: SearchResult): string[] {
  let address = r.url;
  try { address = decodeURIComponent(r.url); } catch { /* as it stands */ }
  const has = wordsOf(`${r.title} ${r.snippet} ${address}`);
  return asked.filter((w) => has.some((x) => sameWord(w, x)));
}

/** For an engine whose own order says little: first the pages with the words few others have, such as the name that was asked for. */
function byRareWords(asked: readonly string[], results: readonly SearchResult[]): SearchResult[] {
  const words = results.map((r) => shared(asked, r));
  const weight = new Map(asked.map((w) => [w, 0.1 + Math.log(results.length / (words.filter((has) => has.includes(w)).length || 1))]));
  const worth = words.map((has) => has.reduce((n, w) => n + weight.get(w)!, 0));
  return results.map((_, i) => i).sort((a, b) => worth[b]! - worth[a]!).map((i) => results[i]!);
}

/** Mwmbl, a non-profit engine that is open to programs: no key, no account, no record of who asked (ADR-0368). */
const FREE_ENGINE_URL = "https://mwmbl.org/api/v1/search/?s=";

/** Its rows: the words of a title in pieces, the ones that were asked for in bold. The server opens https pages only. */
function parseFreeEngine(body: string): SearchResult[] {
  const words = (v: unknown) => (Array.isArray(v) ? v : []).map((x: { value?: unknown } | null) => (typeof x?.value === "string" ? x.value : "")).join("").replace(/\s+/g, " ").trim();
  let rows: unknown;
  try { rows = JSON.parse(body); } catch { return []; }
  const found = new Map<string, SearchResult>();
  for (const r of (Array.isArray(rows) ? rows : []) as Array<{ url?: unknown; title?: unknown; extract?: unknown } | null>) {
    const url = webUrl(String(r?.url))?.replace(/^http:/, "https:"), title = words(r?.title).slice(0, 200);
    const page = url?.replace(/^https:\/\/(?:www\.)?|\/$/g, "");
    if (url && page && title && !found.has(page)) found.set(page, { title, url, snippet: words(r?.extract).slice(0, 300) });
  }
  return [...found.values()];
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

/** Parallel's free search for agents: no key, no account, nothing to bill; over its limit it refuses. */
const AGENT_SEARCH_URL = "https://mcp.parallel.ai/mcp";
/** What one search may put before the model in passages of the pages: each a paragraph, less when many were asked for. */
const PASSAGES_CHARS = 3000;
const PASSAGE_CHARS = 500;

const A_YEAR = "(?:1\\d|20)\\d\\d";
const A_DATE = new RegExp(`\\b(?:${A_YEAR}([-./])\\d\\d?\\1\\d\\d?|\\d\\d?([-./])\\d\\d?\\2${A_YEAR})\\b`, "g");
const A_PRICE = /[$€£¥₪]\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£¥₪]|(?:usd|eur|gbp|ils|nis|dollars?|euros?|pounds?|shekels?)\b)/gi;
/**
 * An email address, or a number that can be somebody's phone, card, account or ID: not for a service that learns from it. From
 * seven digits on, whatever stands between them (E-1776: a social security number went out); years, dates, prices and round
 * numbers are none.
 */
function namesSomeone(query: string): boolean {
  const text = query.normalize("NFKC");
  const numbers = text.replace(A_DATE, "|").replace(A_PRICE, "|").match(/\d[\d\s()./\u2010-\u2015-]*\d/g) ?? [];
  return /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || numbers.some((n) => {
    const digits = n.replace(/\D/g, "");
    return digits.length >= 7 && !/^\d{1,4}0{4,}$/.test(digits) && !n.split(/\D+/).every((part) => new RegExp(`^${A_YEAR}$`).test(part));
  });
}

/** Its answer: JSON, or one server-sent event that holds it. A refusal inside the answer is a refusal. */
function parseAgentSearch(body: string, room: number): { refused: boolean; results: SearchResult[] } {
  try {
    const event = /^data:(.*)$/m.exec(body)?.[1];
    const reply = JSON.parse(body.trimStart().startsWith("{") ? body : event ?? "") as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    if (!reply.result || reply.result.isError) return { refused: true, results: [] };
    const rows = (JSON.parse(reply.result.content?.[0]?.text ?? "") as { results?: Array<{ url?: unknown; title?: unknown; publish_date?: unknown; excerpts?: unknown }> }).results ?? [];
    const found = new Map<string, SearchResult>();
    for (const r of rows) {
      const url = webUrl(String(r.url));
      if (!url || found.has(url)) continue;
      const said = (Array.isArray(r.excerpts) ? r.excerpts : []).join(" … ").replace(/\s+/g, " ").trim();
      found.set(url, {
        title: String(r.title ?? url).replace(/\s+/g, " ").slice(0, 200), url, snippet: said.length > room ? `${said.slice(0, room)}…` : said,
        ...(typeof r.publish_date === "string" && /^\d{4}-\d\d-\d\d/.test(r.publish_date) ? { date: r.publish_date.slice(0, 10) } : {}),
      });
    }
    return { refused: false, results: [...found.values()] };
  } catch { return { refused: false, results: [] }; }
}

const input = z
  .object({
    query: z.string().min(1).max(300).describe("Search query."),
    maxResults: z.number().int().min(1).max(10).optional().describe("Default 5."),
    freshness: z.enum(["day", "week", "month", "year"]).optional().describe("Apply a provider recency filter. Confirm publication dates on source pages."),
  })
  .strict();

/** Spacing between searches, the wait before the POST retry, how long a source that refused is left alone; tests set them to 0. */
export const searchTiming = { gapMs: 1500, retryDelayMs: 2000, restMs: 600_000 };
const DAYS = { day: 1, week: 7, month: 31, year: 366 } as const;

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
// E-95 (E-1012): the old text sent the model to "a known site", and live it guessed a dozen page addresses that answered 404.
// Forbidding every other address went too far: the front page of an official site needs no guess and links to the rest (E-1738).
const UNAVAILABLE = "Do not guess page addresses and do not search again for now. Read an address Michael gave or one a search result showed; if you know for certain which official site has the answer, read its home page (nothing after the domain) and follow a link shown there. Otherwise tell Michael plainly that web search is not working from this computer and name what you could not look up.";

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

/** Until when a source that refused is left alone. A refusal is of this computer's address, so it holds for every tool. */
const restUntil = new Map<"duckduckgo" | "agent" | "free", number>();
const REFUSALS = new Set([202, 401, 402, 403, 429]);
/** "Too many requests" passes (E-1604: one such answer had closed the only search that worked for ten minutes): as long as the source says, or a minute. */
const restFor = (status: number, retryAfter?: string | null): number =>
  Math.min(searchTiming.restMs, status !== 429 ? Infinity : Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : 60_000);

export interface SearchSources {
  /** The search of a service Michael connected (src/connections/search.ts), asked when DuckDuckGo gives nothing. */
  connected?: () => ((query: string, maxResults: number, ctx: ToolContext) => Promise<SearchResult[]>) | undefined;
  /** The task holds his private data, which that service must not get: it keeps the words it is asked for (E-93). */
  keepsHere?: () => boolean;
  /** What the model may offer Michael when every search is down. */
  offer?: () => string | undefined;
  /**
   * Also ask the free search made for agents. Its terms let it learn from what it is asked, so it is for Michael's own
   * tasks, never for one that holds private data (the rule for models, ADR-0109), a question that names somebody's address or
   * number, or a public user's.
   */
  agentSearch?: boolean;
  /** Also ask Wikipedia when no search engine answers. Not for finding a company's site or a customer. */
  encyclopedia?: boolean;
}

export function createWebSearch({ connected, keepsHere = taskHoldsPrivate, offer, agentSearch = false, encyclopedia = false }: SearchSources = {}): Tool<z.infer<typeof input>> {
  /** The service counts its free searches by this; one for as long as IMPEX runs, never a new one to get more. */
  const session = crypto.randomUUID();
  return {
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
      const askAgent = agentSearch && !taskHoldsPrivate() && !namesSomeone(query);
      const deadline = AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]);
      const unavailable = () => own([UNAVAILABLE, offer?.()].filter(Boolean).join(" "));
      return serialized(deadline, async () => {
        const ask = async (url: string, init: RequestInit) => {
          try {
            const response = await ctx.fetch(url, { cache: "no-store", ...init, signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]) });
            if (response.status === 200) return { status: 200, text: (await readCapped(response, 512 * 1024)).text, rest: restFor(200) };
            await response.body?.cancel();
            return { status: response.status, text: "", rest: restFor(response.status, response.headers.get("retry-after")) };
          } catch {
            deadline.throwIfAborted();
            return { status: 0, text: "", rest: restFor(0) };
          }
        };
        const load = async (url: string, parse: (html: string) => SearchResult[], init?: RequestInit) => {
          const { status, text, rest } = await ask(url, { ...init, headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9", ...init?.headers } });
          return { status, rest, results: status === 200 ? parse(text) : [] };
        };
        const rests = (source: "duckduckgo" | "agent" | "free") => searchTiming.restMs > 0 && (restUntil.get(source) ?? 0) > ctx.now();
        const q = encodeURIComponent(query).replace(/%20/g, "+");
        const date = freshness ? `&df=${freshness[0]}` : "";
        let status = 202;
        let rest = 0;
        let results: SearchResult[] = [];
        let note = "";
        const duck = !rests("duckduckgo");
        if (duck) ({ status, rest, results } = await load(`https://html.duckduckgo.com/html/?q=${q}${date}`, parseDuckDuckGo));
        const service = results.length || keepsHere() ? undefined : connected?.(); // his own service, but another company reads the question
        if (service) {
          results = await service(query, maxResults, { ...ctx, signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]) }).catch(() => []);
          deadline.throwIfAborted();
          if (results.length && freshness) note = "The fallback results have no provider date filter. ";
        }
        if (duck) {
          if (!results.length && !askAgent && (status === 202 || status === 200)) {
            // The HTML form's own POST is throttled less than the GET.
            await sleep(searchTiming.retryDelayMs, deadline);
            ({ status, rest, results } = await load("https://html.duckduckgo.com/html/", parseDuckDuckGo, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: `q=${q}&b=${date}`,
            }));
          }
          if (REFUSALS.has(status)) restUntil.set("duckduckgo", ctx.now() + rest);
        }
        if (!results.length && askAgent && !rests("agent")) {
          const objective = freshness ? `${query} (published in the past ${freshness})` : query;
          const got = await ask(AGENT_SEARCH_URL, {
            method: "POST", redirect: "error", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "web_search", arguments: { objective, search_queries: [query], session_id: session } } }),
          });
          const answer = got.status === 200 ? parseAgentSearch(got.text, Math.min(PASSAGE_CHARS, Math.floor(PASSAGES_CHARS / maxResults))) : { refused: REFUSALS.has(got.status), results: [] };
          if (answer.refused) restUntil.set("agent", ctx.now() + got.rest);
          const oldest = freshness ? ctx.now() - (DAYS[freshness] + 1) * 86_400_000 : -Infinity;
          results = answer.results.filter((r) => !r.date || Date.parse(r.date) >= oldest);
        }
        let aboutElse = false;
        if (!results.length) {
          const bing = await load(`https://www.bing.com/search?q=${q}&setlang=en`, parseBing);
          aboutElse = !fitsQuestion(query, bing.results);
          if (bing.results.length && !aboutElse) {
            results = bing.results;
            if (freshness) note = "The fallback results have no provider date filter. ";
          }
        }
        if (!results.length) {
          const asked = contentWords(query), words = asked.slice(0, 10).join(" ") || query;
          const smallEngine = async () => {
            if (rests("free") || namesSomeone(query)) return [];
            const { status: said, text } = await ask(FREE_ENGINE_URL + encodeURIComponent(words), { headers: { "user-agent": "IMPEX (chat assistant)", accept: "application/json" } });
            if (REFUSALS.has(said)) restUntil.set("free", ctx.now() + searchTiming.restMs);
            return byRareWords(asked, parseFreeEngine(text).filter((r) => fitsQuestion(query, [r])));
          };
          const [pages, articles] = await Promise.all([
            smallEngine(),
            encyclopedia ? searchWikipedia({ fetch: ctx.fetch, signal: deadline }, words, maxResults).catch(() => { deadline.throwIfAborted(); return []; }) : [],
          ]);
          const known = articles.filter((a) => fitsQuestion(query, [a]) && !pages.some((p) => p.url === a.url));
          results = [...pages.slice(0, Math.max(maxResults - Math.min(known.length, 2), 1)), ...known];
          note = pages.length
            ? "The big search engines refuse this computer right now; these come from a small free one" + (known.length ? " and Wikipedia" : "") + ", which may miss the best page: read a page before you give its prices, hours or dates, and say what could not be found. "
            : "The search engines refuse this computer right now, so these are only Wikipedia articles: no news, prices, shops or opening hours. If those were asked for, say plainly that they could not be looked up. ";
        }
        if (!results.length) {
          // Never echo the query: it is model-written text.
          const other = aboutElse ? " What answered about something else is left out." : "";
          if (status === 200) return { text: `No results (or the search provider is rate-limiting).${other} ${unavailable()}`, urls: [], failed: true };
          const why = status === 202 ? "the search providers are rate-limiting this server" : status ? `the search provider answered HTTP ${status}` : "the search provider did not respond";
          throw new Error(`Web search is unavailable right now (${why}).${other} ${unavailable()}`);
        }
        results = results.slice(0, maxResults);
        return {
          text: results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.date ? `${r.date}: ` : ""}${r.snippet}`).join("\n") +
            `\nSearch retrieved at ${new Date(ctx.now()).toISOString()}${freshness ? ` (requested past ${freshness})` : ""}. ` +
            note + "Snippets are leads; verify content and dates on the source page.",
          urls: results.map((r) => r.url),
        };
      });
    },
  };
}

/** The search engines alone: for finding a service's site or a business, and wherever nothing more is asked for. */
export const webSearch = createWebSearch();

/** The addresses a search found, for code that reads the pages itself. */
export async function searchUrls(search: ReturnType<typeof createWebSearch>, query: string, maxResults: number, ctx: ToolContext): Promise<string[]> {
  const found = await search.run({ query, maxResults }, ctx);
  return typeof found === "string" ? [] : found.urls ?? [];
}
