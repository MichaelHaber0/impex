// Checks a retailer on its own website before it becomes a lead (the "bedding-retail-web" lead source, ADR-0091):
// it must show human bedding for sale, an address in the market searched, and a first-party email or phone.
// Pages are read with the address pinned to a public IPv4 (no private, loopback or link-local address, also after a
// redirect), robots.txt is obeyed, and a page larger than 800 KB is not read. Moved here from the retired Saunders
// outreach engines (ADR-0108), where it was proven; only the checks the Business OS uses came along.
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { z } from "zod";
import { htmlToText } from "../shared/html.ts";
import { starMatcher } from "../shared/stars.ts";
import { firstElement } from "../shared/xml.ts";
import { ProviderError } from "./errors.ts";

/** The kinds of store the bedding lead source tells apart. */
export type Segment = "bedding" | "mattress" | "decor" | "wholesale" | "discount" | "reseller" | "online" | "hospitality";
/** What a search was for: the market ("Raleigh, NC") decides which address counts. */
export type SiteQuery = { category: Segment; market: string; term: string };
export interface CheckedSite {
  name: string; website: string; source: string; contactSource: string; locationSource: string; city: string; state: string; category: Segment;
  email?: string; phone?: string; productEvidence?: string; identityEvidence: string; locationEvidence?: string; bulkEvidence?: string; independenceEvidence?: string;
}

const agent = "IMPEXBusinessResearch/1.0";
const NON_BED_LINENS = /\b(?:animal|farm|poultry|horse|pet|livestock|reptile|hamster|rabbit|rodent|coop|stall) bedding\b/gi;
const humanBeddingText = (text: string) => text.replace(NON_BED_LINENS, " ");
const BEDDING = /\b(?:bed sheets?|sheet sets?|bed(?:ding| linen)|duvets?|comforters?|bed blankets?|bamboo sheets?|bed pillows?|pillowcases?|sheets? (?:and|&) (?:bed )?pillows?)\b/i;
const canonicalHost = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
const FREE_MAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|comcast|att|sbcglobal|verizon|bellsouth|charter|cox|earthlink|optonline|protonmail|proton|gmx|mail|zoho)\.[a-z.]+$/i;
/** Directories, marketplaces, chains and social sites: never a store's own website. */
const BLOCKED_HOST = /(^|\.)(yelp|facebook|instagram|amazon|walmart|target|etsy|ebay|yellowpages|mapquest|tripadvisor|linkedin|wikipedia|bbb|google|youtube|pinterest|tiktok|twitter|x|reddit|nextdoor|manta|chamberofcommerce|indeed|glassdoor|alibaba|aliexpress|wayfair|homedepot|lowes|costco|kohls|macys|bedbathandbeyond|tjmaxx|marshalls|rossstores|dollartree|dollargeneral|familydollar|biglots|ollies|ikea|overstock|duckduckgo|bing|apple|zillow|craigslist|foursquare|groupon|angi|houzz|thumbtack|bizapedia|opencorporates|loopnet|storeboard|cylex|hotfrog|superpages|citysearch|merchantcircle|mapcarta|waze|tripadvisor|kayak|booking|expedia|hotels|airbnb|wikihow|quora|medium|substack|gov|edu)\.[a-z.]+$/i;
const JUNK_EMAIL = /\.(png|jpe?g|gif|webp|svg|css|js)$|@(example|domain|email|yourdomain|sentry|wixpress|sentry-next)\.|no-?reply|do-?not-?reply|user@|name@|yourname|test@|abuse@|privacy@|legal@|careers?@|jobs@|hr@|webmaster@/i;
const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() ?? "";

/** Email addresses written on a page (plain or mailto:), junk removed; the site's own domain first. Blanks and names are never looked at from each of their characters on (E-1969). */
export function extractEmails(html: string, host: string): string[] {
  const text = html.replace(/\s+/g, " ").replace(/&#64;|&#x40;| ?\[at\] ?| ?\(at\) ?/gi, "@").replace(/%40/g, "@");
  const found = new Set<string>();
  for (const m of text.matchAll(/(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,80}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/gi)) {
    const e = m[0].toLowerCase().replace(/^[._%+-]+/, "");
    if (!JUNK_EMAIL.test(e) && e.length < 80 && found.add(e).size >= 200) break;
  }
  const root = host.replace(/^www\./, "").toLowerCase();
  return [...found].sort((a, b) => Number(domainOf(b).endsWith(root)) - Number(domainOf(a).endsWith(root)));
}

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

export type PageGet = (url: URL) => Promise<{ text: string; status: number; location?: string }>;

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
    return starMatcher(pattern.endsWith("$") ? pattern.slice(0, -1) : `${pattern}*`)(target); // without a $ only its start counts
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

/** What a store's own pages (home first) prove, or undefined when they do not show a bedding store in the market. */
export function readBusinessPages(pages: Array<{ url: URL; html: string }>, query: SiteQuery): CheckedSite | undefined {
  const market = /^(.*), ([A-Z]{2})$/.exec(query.market);
  if (!market || !pages[0]) return;
  const [, city, state] = market;
  const escape = (value: string) => value.replace(/[|\\{}()[\]^$*+?.]/g, "\\$&");
  const cityState = "\\b" + escape(city!) + "\\s*,?\\s+" + state + "\\b";
  const addressPattern = new RegExp(cityState + "\\s+\\d{5}\\b|\\b\\d{1,6}\\s+[A-Za-z0-9. -]{3,80}?(?:\\b(?:street|st|road|rd|avenue|ave|drive|dr|blvd|boulevard|ln|lane|way|pkwy|parkway|court|ct)\\.?)[ ,]+(?:(?:suite|ste)\\.?\\s*[\\w-]+[ ,]+)?" + cityState, "i");
  const entries = pages.map(({ html, url }) => ({
    url, html,
    text: humanBeddingText(htmlToText(html)).replace(/\s+/g, " "),
  }));
  const home = entries[0]!;
  const domain = canonicalHost(home.url.href);
  const named = home.html.match(/<meta\b[^>]*/gi)?.find((tag) => /property=["']og:site_name["']/i.test(tag));
  const identity = htmlToText(/content=["']([^"']+)/i.exec(named ?? "")?.[1] ?? firstElement(home.html, "title") ?? "");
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
  const productEvidence = evidence(assortment.text, BEDDING);
  const locationEvidence = evidence(location.text, addressPattern);
  return {
    name, website: home.url.origin + "/", source: assortment.url.href, contactSource: contact.page.url.href, locationSource: location.url.href, city: city!, state: state!,
    category: categoryOf(searchable, query.category), ...(contact.email ? { email: contact.email } : {}), ...(contact.phone ? { phone: contact.phone } : {}),
    ...(productEvidence ? { productEvidence } : {}), identityEvidence: identity.slice(0, 300), ...(locationEvidence ? { locationEvidence } : {}),
    ...(bulkEvidence ? { bulkEvidence } : {}), ...(independenceEvidence ? { independenceEvidence } : {}),
  };
}

/** Reads a candidate's home page and at most two more of its own pages (the address found and a contact/about link). */
export function siteChecker(get: PageGet = publicGet): (value: string, query: SiteQuery) => Promise<CheckedSite | undefined> {
  return async (value, query) => {
    if (!siteUrl.safeParse(value).success) return;
    const candidate = new URL(String(value));
    candidate.hash = "";
    candidate.search = "";
    const robotsByOrigin = new Map<string, string>();
    async function page(initial: URL) {
      let current = initial;
      for (let hop = 0; hop < 3; hop++) {
        if (!siteUrl.safeParse(current.href).success || canonicalHost(current.href) !== canonicalHost(candidate.href)) return;
        let rules = robotsByOrigin.get(current.origin);
        if (rules === undefined) {
          const robots = await get(new URL("/robots.txt", current));
          if (robots.status !== 200 && robots.status !== 404 && robots.status !== 410) return;
          rules = robots.text;
          robotsByOrigin.set(current.origin, rules);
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
      const href = [...home.html.matchAll(/href\s*=\s*["']([^"'#?]*)["']/gi)].find((m) => /contact|locations|about/i.test(m[1]!))?.[1];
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
  };
}
