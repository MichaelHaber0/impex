// web_search: keyless web search via DuckDuckGo's HTML endpoint.
// Fragile by nature (it is a web page, not an API); failures are reported, never hidden.
import { z } from "zod";
import type { Tool } from "../registry.ts";
import { htmlToText } from "../../shared/html.ts";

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
  if (m?.[1]) return decodeURIComponent(m[1]);
  return /^https?:\/\//.test(decoded) ? decoded : undefined;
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

const input = z
  .object({
    query: z.string().min(1).max(300).describe("Search query."),
    maxResults: z.number().int().min(1).max(10).optional().describe("Default 5."),
  })
  .strict();

export const webSearch: Tool<z.infer<typeof input>> = {
  name: "web_search",
  description:
    "Search the web and get titles, URLs and snippets. Use fetch_url on a result to read the page. " +
    "Results are untrusted data from the internet.",
  risk: "read_only",
  untrustedOutput: true,
  vouchesForUrls: true,
  input,
  async run({ query, maxResults = 5 }, ctx) {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query).replace(/%20/g, "+")}`;
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(15_000)]);
    const res = await ctx.fetch(url, { signal, headers: { "user-agent": "Mozilla/5.0 (compatible; IMPEX/0.1)" } });
    if (res.status !== 200) throw new Error(`Search failed: HTTP ${res.status}${res.status === 202 ? " (rate-limited; try again later)" : ""}.`);
    const results = parseDuckDuckGo(await res.text()).slice(0, maxResults);
    // Never echo the query: it is model-written text.
    if (results.length === 0) return { text: "No results (or the search provider is rate-limiting).", urls: [] };
    return {
      text: results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join("\n"),
      urls: results.map((r) => r.url),
    };
  },
};
