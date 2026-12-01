import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { z } from "zod";
import { htmlToText } from "../shared/html.ts";
import { BLOCKED_HOST, extractEmails, FREE_MAIL } from "./sales.ts";
import { BEDDING, humanBeddingText, canonicalHost, type Segment } from "./sales-qualification.ts";
import { ProviderError, type Discovery, type Query } from "./sales-operations.ts";

const agent = "IMPEXBusinessResearch/1.0";
const publicIpv4 = (addr: string) => {
  const [a, b, c] = addr.split(".").map(Number);
  return a !== undefined && b !== undefined && c !== undefined && a > 0 && a < 224 && ![10, 127].includes(a) &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) &&
    !(a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) && !(a === 203 && b === 0 && c === 113);
};

const siteUrl = z.url({ protocol: /^https$/, hostname: /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i }).max(600)
  .refine((value) => {
    const url = new URL(value);
    return !url.port && !url.username && !url.password && !BLOCKED_HOST.test(url.hostname) && !/\.(?:internal|localhost|local|test|invalid)$/i.test(url.hostname);
  });

async function publicGet(url: URL): Promise<{ text: string; status: number; location?: string }> {
  // Pin the verified address for the TLS connection. Redirects are validated independently.
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some((result) => !publicIpv4(result.address))) throw new Error("Non-public business address");
  const address = addresses[0]!.address;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      family: 4, agent: false, signal: AbortSignal.timeout(8_000),
      lookup: (_host, _config, callback) => callback(null, address, 4),
      headers: { "user-agent": agent, accept: "text/html,text/plain", "accept-encoding": "identity" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status !== 200) { res.resume(); resolve({ text: "", status, ...(res.headers.location ? { location: res.headers.location } : {}) }); return; }
      if (!/^(?:text\/(?:html|plain)|application\/xhtml\+xml)\b/i.test(String(res.headers["content-type"]))) {
        res.resume();
        resolve({ text: "", status: 415 });
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("data", (chunk: Buffer) => {
        if ((length += chunk.length) > 800_000) { res.destroy(new Error("Business page exceeds the verification limit")); return; }
        chunks.push(chunk);
      });
      res.once("error", reject);
      res.once("end", () => resolve({ status, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.once("error", reject);
    req.end();
  });
}

// Conservative processing of nonempty disallow rules. In an ambiguity, skip the URL.
function robotsAllows(robots: string, url: URL) {
  const target = url.pathname + url.search;
  return !robots.split(/\r?\n/).some((line) => {
    const pattern = /^\s*disallow\s*:\s*([^#\s]+)/i.exec(line)?.[1];
    if (!pattern) return false;
    const anchored = pattern.endsWith("$");
    const body = anchored ? pattern.slice(0, -1) : pattern;
    const expression = body.split("*").map((part) => part.replace(/[|\\{}()[\]^$+?.]/g, "\\$&")).join(".*");
    return new RegExp("^" + expression + (anchored ? "$" : "")).test(target);
  });
}

const BULK = /\b(?:wholesale|case packs?|by the case|bulk orders?|trade accounts?|bulk discounts?|pallets?|distribut(?:or|ion))\b/i;
const INDEPENDENT = /\b(?:family[- ]owned|independently owned|locally owned|owner.operated|independent retailer)\b/i;
const evidence = (text: string, pattern: RegExp) => {
  const result = pattern.exec(text);
  return result ? text.slice(Math.max(0, result.index - 45), result.index + result[0].length + 45).trim() : undefined;
};
const categoryOf = (text: string, fallback: Segment): Segment => {
  if (/\b(?:hospitality|hotel linen|hotel supply)\b/i.test(text)) return "hospitality";
  if (/\b(?:wholesaler|distributor|wholesale bedding|wholesale linens)\b/i.test(text)) return "wholesale";
  if (/\b(?:discount store|variety store|discount retailer)\b/i.test(text)) return "discount";
  if (/\b(?:reseller|liquidation outlet|closeout outlet)\b/i.test(text)) return "reseller";
  if (/\b(?:mattress(?: store| shop| showroom|es))\b/i.test(text)) return "mattress";
  if (/\bhome (?:d[ée]cor|furnishings|goods)\b/i.test(text)) return "decor";
  if (fallback === "online" && /\b(?:online (?:store|shop)|add to cart|shop online)\b/i.test(text)) return "online";
  return "bedding";
};

export function readBusinessPages(pages: Array<{ url: URL; html: string }>, query: Query): unknown {
  const market = /^(.*), ([A-Z]{2})$/.exec(query.market);
  if (!market || !pages[0]) return;
  const [, city, state] = market;
  const escape = (value: string) => value.replace(/[|\\{}()[\]^$*+?.]/g, "\\$&");
  const cityState = "\\b" + escape(city!) + "\\s*,?\\s+" + state + "\\b";
  const addressPattern = new RegExp(cityState + "\\s+\\d{5}\\b|\\b\\d{1,6}\\s+[A-Za-z0-9. -]{3,80}?(?:\\b(?:street|st|road|rd|avenue|ave|drive|dr|blvd|boulevard|ln|lane|way|pkwy|parkway|court|ct)\\.?)[ ,]+(?:(?:suite|ste)\\.?\\s*[\\w-]+[ ,]+)?" + cityState, "i");
  const entries = pages.map(({ html, url }) => ({
    url, html,
    text: humanBeddingText(htmlToText(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " "))).replace(/\s+/g, " "),
  }));
  const home = entries[0]!;
  const domain = canonicalHost(home.url.href);
  const identity = htmlToText(/<meta[^>]*property=["']og:site_name["'][^>]*content=["']([^"']+)/i.exec(home.html)?.[1] ??
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(home.html)?.[1] ?? "");
  const name = identity.split(/\s+[|–—-]\s+/)[0]?.trim().slice(0, 160);
  if (!name || name.length < 2 || /^(?:welcome|home|store|index|verify|attention|access denied|coming soon|page not found|forbidden|just a moment)(?:$|[.!])/i.test(name)) return;
  const assortment = entries.find((page) => BEDDING.test(page.text));
  const location = entries.find((page) => addressPattern.test(page.text));
  if (!assortment || !location) return;
  const contacts = entries.map((page) => {
    const mailLinks = [...page.html.matchAll(/href\s*=\s*["']mailto:([^"'?\s]+)/gi)].map((match) => match[1]!.toLowerCase());
    const email = extractEmails(page.html, domain).find((value) => mailLinks.includes(value) || (!FREE_MAIL.test(value) && page.text.includes(value)));
    const digits = (/href\s*=\s*["']tel:\s*(?:\+?1[-. ]*)?([0-9(). -]{10,20})["']/i.exec(page.html)?.[1] ?? /\b(?:phone|call|telephone|tel)\s*[:.]?\s*((?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]\d{4})\b/i.exec(page.text)?.[1])?.replace(/\D/g, "");
    return { page, email, phone: digits?.length === 10 ? digits : undefined };
  });
  const contact = contacts.find((item) => item.email && item.phone) ?? contacts.find((item) => item.email || item.phone);
  if (!contact) return;
  const searchable = entries.map((x) => x.text).join(" ");
  const bulkEvidence = evidence(searchable, BULK);
  const independenceEvidence = evidence(searchable, INDEPENDENT);
  return {
    name, website: home.url.origin + "/", source: assortment.url.href, contactSource: contact.page.url.href, locationSource: location.url.href, city, state,
    category: categoryOf(searchable, query.category), ...(contact.email ? { email: contact.email } : {}), ...(contact.phone ? { phone: contact.phone } : {}),
    productEvidence: evidence(assortment.text, BEDDING), identityEvidence: identity.slice(0, 300), locationEvidence: evidence(location.text, addressPattern),
    ...(bulkEvidence ? { bulkEvidence } : {}), ...(independenceEvidence ? { independenceEvidence } : {}),
  };
}

const searchResult = z.object({ web: z.object({ results: z.array(z.object({ url: z.string() })) }).optional() });
export function retryAfter(response: Response): number {
  const header = response.headers.get("retry-after");
  const seconds = header && /^\d+$/.test(header) ? Number(header) : 0;
  const date = header && !seconds ? Date.parse(header) - Date.now() : NaN;
  return Number.isFinite(date) ? Math.max(0, date) : Math.max(0, seconds * 1000);
}

export function braveDiscovery(key: () => string, fetcher = fetch, get = publicGet): Discovery {
  return {
    async search(query) {
      const params = new URLSearchParams({ q: query.term, count: "20", country: "US" });
      const response = await fetcher("https://api.search.brave.com/res/v1/web/search?" + params, {
        headers: { accept: "application/json", "x-subscription-token": key() }, redirect: "error", signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const reset = response.headers.get("x-ratelimit-reset")?.split(",").map(Number).filter((v) => Number.isFinite(v) && v > 0);
        const remaining = response.headers.get("x-ratelimit-remaining")?.split(",").map(Number);
        const limitWait = remaining?.[1] === 0 ? reset?.[1] : reset?.[0];
        throw new ProviderError("Brave", response.status, Math.max(retryAfter(response), (limitWait ?? 0) * 1000));
      }
      const results = searchResult.parse(await response.json()).web?.results ?? [];
      return [...new Map(results.flatMap((result) => siteUrl.safeParse(result.url).success ? [[canonicalHost(result.url), result.url]] : [])).values()];
    },
    async verify(value, query) {
      if (!siteUrl.safeParse(value).success) return;
      const candidate = new URL(String(value));
      candidate.hash = "";
      candidate.search = "";
      const redirects = new Map<string, string>();
      async function page(initial: URL) {
        let current = initial;
        for (let hop = 0; hop < 3; hop++) {
          if (!siteUrl.safeParse(current.href).success || canonicalHost(current.href) !== canonicalHost(candidate.href)) return;
          let rules = redirects.get(current.origin);
          if (rules === undefined) {
            const robots = await get(new URL("/robots.txt", current));
            if (robots.status !== 200 && robots.status !== 404 && robots.status !== 410) return;
            rules = robots.text;
            redirects.set(current.origin, rules);
          }
          if (!robotsAllows(rules, current)) return;
          const response = await get(current);
          if (response.status === 200) return { url: current, html: response.text };
          if (response.status === 429) throw new ProviderError("business website", 429, 60_000);
          if (response.status < 300 || response.status >= 400 || !response.location) return;
          current = new URL(response.location, current);
        }
      }
      try {
        const home = await page(new URL("/", candidate));
        if (!home) return;
        const href = /href\s*=\s*["']([^"'#?]*(?:contact|locations|about)[^"'#?]*)["']/i.exec(home.html)?.[1];
        const paths = [...new Set([candidate.href, ...(href ? [new URL(href, home.url).href] : [])])].filter((url) => url !== home.url.href);
        const pages = [home];
        for (const url of paths.slice(0, 2)) {
          const result = await page(new URL(url));
          if (result) pages.push(result);
        }
        return readBusinessPages(pages, query);
      } catch (error) {
        if (error instanceof ProviderError) throw error;
      }
    },
  };
}

