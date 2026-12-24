// Everyday knowledge tools that need no key (ADR-0025): an encyclopedia lookup, news headlines, any RSS or
// Atom feed, and currency exchange rates. All read-only; everything they return is third-party text.
// They form the on-demand group "world", so they cost nothing in the prompt until a request needs them.
import { z } from "zod";
import { cutElements, htmlToText } from "../../shared/html.ts";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";
import { mayCarryOut } from "./exfil.ts";
import { fetchPublicFollowing, isBlockedHost } from "./fetch-url.ts";

export const WORLD_GROUP = "world";
export const WORLD_DESCRIPTION = "wikipedia, news headlines, RSS feeds, currency exchange rates, image generation";

const UA = { "user-agent": "IMPEX/1.0 (personal assistant)" };
const TIMEOUT_MS = 15_000;

/** One request to a fixed public service, with IMPEX's name and a time limit; anything but a good answer is an error. */
export async function get(ctx: Pick<ToolContext, "fetch" | "signal">, url: string, accept: string): Promise<Response> {
  const res = await ctx.fetch(url, { headers: { ...UA, accept }, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  return res;
}

export interface FeedItem {
  title: string;
  link: string;
  date: string;
  summary: string;
  source: string;
}

const decode = (s: string) => htmlToText(s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1")).replace(/\s+/g, " ").trim();
const tag = (block: string, name: string) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block)?.[1]?.trim() ?? "";

/** The entries of an RSS 2.0 or Atom document. Tolerant: a feed is rarely perfectly formed. */
export function parseFeed(xml: string, limit: number): FeedItem[] {
  const blocks = cutElements(xml, ["item", "entry"]).removed;
  return blocks.slice(0, limit).map((b) => {
    const href = /<link[^>]*\shref=["']([^"']+)["']/i.exec(b)?.[1];
    const link = (href ?? decode(tag(b, "link"))).trim();
    return {
      title: decode(tag(b, "title")).slice(0, 200),
      link: /^https?:\/\//i.test(link) ? link : "",
      date: decode(tag(b, "pubDate") || tag(b, "updated") || tag(b, "published") || tag(b, "dc:date")).slice(0, 40),
      summary: decode(tag(b, "description") || tag(b, "summary") || tag(b, "content")).slice(0, 300),
      source: decode(tag(b, "source")).slice(0, 60),
    };
  }).filter((i) => i.title);
}

function renderItems(items: FeedItem[]): ToolOutput {
  const lines = items.map((i, n) => `${n + 1}. ${i.title}${i.source ? ` (${i.source})` : ""}${i.date ? ` - ${i.date}` : ""}${i.link ? `\n   ${i.link}` : ""}${i.summary && i.summary !== i.title ? `\n   ${i.summary}` : ""}`);
  return { text: lines.join("\n"), urls: items.map((i) => i.link).filter(Boolean) };
}

/** Wikipedia's own search: the articles that fit best, first the best. Also the last source of web_search (ADR-0369). */
export async function searchWikipedia(ctx: Pick<ToolContext, "fetch" | "signal">, words: string, limit: number, language = "en"): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const base = `https://${language}.wikipedia.org`;
  const found = (await (await get(ctx, `${base}/w/api.php?action=query&list=search&format=json&srlimit=${limit}&srsearch=${encodeURIComponent(words)}`, "application/json")).json()) as { query?: { search?: Array<{ title: string; snippet?: string }> } };
  return (found.query?.search ?? []).map((s) => ({ title: s.title, url: `${base}/wiki/${encodeURIComponent(s.title.replace(/ /g, "_"))}`, snippet: htmlToText(s.snippet ?? "").replace(/\s+/g, " ").trim() }));
}

export function worldTools(): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const wikiInput = z.object({
    topic: z.string().min(1).max(200).describe("What to look up."),
    language: z.string().regex(/^[a-z]{2,3}$/).optional().describe('Wikipedia language code, default "en" (e.g. "he", "fr").'),
  }).strict();
  const wikipedia: Tool<z.infer<typeof wikiInput>> = {
    name: "wikipedia",
    description: "Look a topic up on Wikipedia: the best-matching article's summary and link. Good for who or what something is; for anything recent, search the web instead.",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: wikiInput,
    async run({ topic, language = "en" }, ctx): Promise<ToolOutput> {
      const base = `https://${language}.wikipedia.org`;
      const titles = (await searchWikipedia(ctx, topic, 3, language)).map((s) => s.title);
      if (!titles[0]) return { text: `Wikipedia (${language}) has no article matching "${topic}".` };
      const page = (await (await get(ctx, `${base}/api/rest_v1/page/summary/${encodeURIComponent(titles[0].replace(/ /g, "_"))}`, "application/json")).json()) as {
        title?: string; description?: string; extract?: string; content_urls?: { desktop?: { page?: string } };
      };
      const url = page.content_urls?.desktop?.page ?? `${base}/wiki/${encodeURIComponent(titles[0].replace(/ /g, "_"))}`;
      const others = titles.slice(1).length ? `\nOther matches: ${titles.slice(1).join("; ")}` : "";
      return { text: `${page.title ?? titles[0]}${page.description ? ` (${page.description})` : ""}\n${page.extract ?? "No summary available."}\n${url}${others}`, urls: [url] };
    },
  };

  const newsInput = z.object({
    topic: z.string().max(200).optional().describe("What the news should be about. Leave out for the top headlines."),
    max_results: z.number().int().min(1).max(15).optional(),
    region: z.string().regex(/^[A-Za-z]{2}$/).optional().describe('Two-letter country code for local headlines, default "US" (e.g. "IL", "GB").'),
  }).strict();
  const news: Tool<z.infer<typeof newsInput>> = {
    name: "news",
    description: "Current news headlines, overall or on a topic, with source, time and link. Read an article with fetch_url before relying on more than its headline.",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: newsInput,
    async run({ topic, max_results = 8, region = "US" }, ctx): Promise<ToolOutput> {
      const r = region.toUpperCase();
      const tail = `hl=en-${r}&gl=${r}&ceid=${r}:en`;
      const url = topic ? `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&${tail}` : `https://news.google.com/rss?${tail}`;
      const items = parseFeed(await (await get(ctx, url, "application/rss+xml, application/xml, text/xml")).text(), max_results);
      if (items.length === 0) return { text: topic ? `No news found about "${topic}".` : "No headlines available right now." };
      // Google's feed repeats the source in the title and uses its own summary markup: the headline is the content.
      return renderItems(items.map((i) => ({ ...i, title: i.source && i.title.endsWith(` - ${i.source}`) ? i.title.slice(0, -(i.source.length + 3)) : i.title, summary: "" })));
    },
  };

  const feedInput = z.object({ url: z.string().url().max(500).describe("Address of an RSS or Atom feed."), max_items: z.number().int().min(1).max(30).optional() }).strict();
  const readFeed: Tool<z.infer<typeof feedInput>> = {
    name: "read_feed",
    description: "Read an RSS or Atom feed (a blog, a podcast, a site's updates): its newest entries with date, link and summary. Pair it with a watch (schedule_task with quiet) to be told when something new is posted.",
    risk: "read_only",
    untrustedOutput: true,
    // Like fetch_url: once untrusted text was read, an address with a query string could carry data out.
    askWhenTainted: ({ url }, { knownUrls }) => mayCarryOut(url, knownUrls),
    input: feedInput,
    async run({ url, max_items = 10 }, ctx): Promise<ToolOutput> {
      const target = new URL(url);
      if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error("Only http and https addresses are supported.");
      if (isBlockedHost(target.hostname)) throw new Error(`Fetching ${target.hostname} is not allowed (local or private address).`);
      // The address is the model's to choose: every hop and every connection is checked (E-430), not only the first name.
      const { res: feed } = await fetchPublicFollowing(target, { fetch: ctx.fetch, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]), headers: { ...UA, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
      if (!feed.ok) throw new Error(`HTTP ${feed.status} from ${target.hostname}`);
      const xml = (await feed.text()).slice(0, 2_000_000);
      const items = parseFeed(xml, max_items);
      if (items.length === 0) return { text: "That address did not return a feed with entries (it may be an ordinary web page: use fetch_url)." };
      return { text: renderItems(items).text }; // links inside a feed are page content, not vouched for
    },
  };

  const fxInput = z.object({
    from: z.string().regex(/^[A-Za-z]{3}$/).describe('Currency code to convert from, e.g. "USD".'),
    to: z.string().regex(/^[A-Za-z]{3}$/).describe('Currency code to convert to, e.g. "ILS".'),
    amount: z.number().positive().max(1e12).optional().describe("Default 1."),
  }).strict();
  const exchangeRate: Tool<z.infer<typeof fxInput>> = {
    name: "exchange_rate",
    description: "Convert between currencies at the latest European Central Bank reference rate (updated each working day; not a live trading price).",
    risk: "read_only",
    input: fxInput,
    async run({ from, to, amount = 1 }, ctx) {
      const f = from.toUpperCase();
      const t = to.toUpperCase();
      if (f === t) return `${amount} ${f} = ${amount} ${t}`;
      const data = (await (await get(ctx, `https://api.frankfurter.dev/v1/latest?base=${f}&symbols=${t}`, "application/json")).json()) as { date?: string; rates?: Record<string, number> };
      const rate = data.rates?.[t];
      if (typeof rate !== "number") throw new Error(`No rate for ${f} to ${t} (the European Central Bank publishes about 30 currencies).`);
      const source = `ECB reference rate of ${data.date ?? "the latest working day"}`;
      // One unit is a question for the rate: rounded to cents first ("1 USD = 0.94 EUR"), it was the figure the model reckoned with (E-1733).
      if (amount === 1) return `1 ${f} = ${rate} ${t} (${source})`;
      return `${amount} ${f} = ${(amount * rate).toFixed(2)} ${t} (1 ${f} = ${rate} ${t}, ${source})`;
    },
  };

  return [wikipedia, news, readFeed, exchangeRate].map((t) => ({ ...t, group: WORLD_GROUP }));
}
