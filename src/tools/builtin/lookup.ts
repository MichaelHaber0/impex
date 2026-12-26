// Free lookups that need no key or sign-up (ADR-0079; Michael asked for more free tools on 2026-11-25): places and
// driving routes (OpenStreetMap), translation, a dictionary, public holidays, research papers, books, QR codes,
// who owns a domain, market prices (information only, never trading), software packages, old copies of a web page,
// and air quality. All read-only except qr_code, which writes one picture into the workspace. They form the
// on-demand group "lookup", so they cost nothing in the prompt until a request needs them.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { htmlToText } from "../../shared/html.ts";
import { taskHoldsPrivate } from "../../models/private-data.ts";
import { qrPng } from "./qr-png.ts";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";

export const LOOKUP_GROUP = "lookup";
export const LOOKUP_DESCRIPTION =
  "places, directions, translate, define, holidays, papers, books, QR codes, domain owner, stock and crypto prices (information only), npm/PyPI, old web page copies, air quality";

const UA = { "user-agent": "IMPEX/1.0 (personal assistant)" };
const TIMEOUT_MS = 20_000;

async function getJson<T>(ctx: ToolContext, url: string): Promise<T> {
  const res = await ctx.fetch(url, { headers: { ...UA, accept: "application/json" }, redirect: "follow", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  return (await res.json()) as T;
}

interface Place { name: string; lat: number; lon: number }

/** The best OpenStreetMap match for a place name or address. */
export async function geocode(ctx: ToolContext, query: string, limit = 1): Promise<Place[]> {
  const rows = await getJson<Array<{ display_name: string; lat: string; lon: string }>>(ctx, `https://nominatim.openstreetmap.org/search?format=json&limit=${limit}&q=${encodeURIComponent(query)}`);
  return rows.map((r) => ({ name: r.display_name, lat: Number(r.lat), lon: Number(r.lon) }));
}

const km = (m: number) => `${(m / 1000).toFixed(1)} km (${(m / 1609.344).toFixed(1)} miles)`;
export function duration(seconds: number): string {
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** `keepsHere`: the running task holds his private business data, which a service that keeps what it is sent must not get (E-93). */
export function lookupTools(workspace: string, keepsHere: () => boolean = taskHoldsPrivate): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const placeInput = z.object({ query: z.string().min(2).max(200).describe("A place name or address."), max_results: z.number().int().min(1).max(5).optional() }).strict();
  const findPlace: Tool<z.infer<typeof placeInput>> = {
    name: "find_place",
    description: "Find a place or address on OpenStreetMap: its full address, coordinates and a map link.",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: placeInput,
    async run({ query, max_results = 3 }, ctx): Promise<ToolOutput> {
      const places = await geocode(ctx, query, max_results);
      if (!places.length) return { text: `OpenStreetMap found no place called "${query}". Try adding the city or country.` };
      const urls = places.map((p) => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`);
      return { text: places.map((p, i) => `${i + 1}. ${p.name}\n   ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)} · ${urls[i]}`).join("\n"), urls };
    },
  };

  const routeInput = z.object({
    from: z.string().min(2).max(200).describe("Start: a place name or address."),
    to: z.string().min(2).max(200).describe("Destination: a place name or address."),
    mode: z.enum(["driving", "walking", "cycling"]).optional().describe("Default driving."),
  }).strict();
  const directions: Tool<z.infer<typeof routeInput>> = {
    name: "directions",
    description: "Distance and travel time between two places (driving by default; also walking or cycling), with a Google Maps link for turn-by-turn directions. Times do not include live traffic.",
    risk: "read_only",
    untrustedOutput: true, // prints names from OpenStreetMap or a stock listing that others can write (E-175, E-1030)
    vouchesForUrls: true,
    input: routeInput,
    async run({ from, to, mode = "driving" }, ctx): Promise<ToolOutput> {
      const [a] = await geocode(ctx, from);
      const [b] = await geocode(ctx, to);
      if (!a) return { text: `I could not find "${from}" on the map.` };
      if (!b) return { text: `I could not find "${to}" on the map.` };
      const profile = { driving: "routed-car", walking: "routed-foot", cycling: "routed-bike" }[mode];
      const coords = `${a.lon},${a.lat};${b.lon},${b.lat}`;
      type Osrm = { code?: string; routes?: Array<{ distance: number; duration: number }> };
      let route: { distance: number; duration: number } | undefined;
      try {
        // The OSRM demo server has driving only; the openstreetmap.de mirror has all three profiles.
        const url = mode === "driving" ? `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false` : `https://routing.openstreetmap.de/${profile}/route/v1/driving/${coords}?overview=false`;
        route = (await getJson<Osrm>(ctx, url)).routes?.[0];
      } catch {
        route = undefined;
      }
      const travel = { driving: "driving", walking: "walking", cycling: "bicycling" }[mode];
      const maps = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(to)}&travelmode=${travel}`;
      const head = `From: ${a.name}\nTo: ${b.name}`;
      if (!route) {
        const straight = haversine(a, b);
        return { text: `${head}\nNo ${mode} route was available from the routing service; straight-line distance is ${km(straight)}.\nDirections: ${maps}`, urls: [maps] };
      }
      return { text: `${head}\n${mode[0]!.toUpperCase()}${mode.slice(1)}: ${km(route.distance)}, about ${duration(route.duration)} without traffic.\nDirections: ${maps}`, urls: [maps] };
    },
  };

  const trInput = z.object({
    text: z.string().min(1).max(500).describe("What to translate (up to 500 characters per call)."),
    to: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).describe('Target language code, e.g. "es", "he", "fr", "zh-CN".'),
    from: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional().describe('Source language code. Default "en".'),
  }).strict();
  const translate: Tool<z.infer<typeof trInput>> = {
    name: "translate",
    description: "Translate a short text between languages with the free MyMemory service. For long or important text, translate it yourself and use this to double-check.",
    risk: "read_only",
    untrustedOutput: true,
    input: trInput,
    async run({ text, to, from = "en" }, ctx) {
      // Its terms (read 2026-12-24): every text is stored long term, used to improve its services and licensed to partners.
      if (keepsHere()) throw new Error("Not sent: MyMemory keeps every text it gets and uses it for its own services, and this task holds private business data. Translate it yourself.");
      const d = await getJson<{ responseData?: { translatedText?: string }; responseStatus?: number; responseDetails?: string }>(ctx, `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|${to}`);
      const out = d.responseData?.translatedText;
      if (!out || (d.responseStatus && d.responseStatus !== 200)) throw new Error(`Translation failed: ${String(d.responseDetails ?? "no result").slice(0, 200)}`);
      return `${from} → ${to}: ${htmlToText(out)}`;
    },
  };

  const defInput = z.object({ word: z.string().min(1).max(60).describe("An English word.") }).strict();
  const defineWord: Tool<z.infer<typeof defInput>> = {
    name: "define_word",
    description: "Dictionary: an English word's meanings, part of speech, pronunciation and an example.",
    risk: "read_only",
    untrustedOutput: true,
    input: defInput,
    async run({ word }, ctx) {
      type Entry = { word: string; phonetic?: string; meanings?: Array<{ partOfSpeech: string; definitions: Array<{ definition: string; example?: string }> }> };
      try {
        const entries = await getJson<Entry[]>(ctx, `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
        const e = entries[0];
        if (e?.meanings?.length) {
          const lines = e.meanings.slice(0, 4).flatMap((m) => m.definitions.slice(0, 2).map((d) => `- (${m.partOfSpeech}) ${d.definition}${d.example ? ` — e.g. "${d.example}"` : ""}`));
          return `${e.word}${e.phonetic ? ` ${e.phonetic}` : ""}\n${lines.join("\n")}`;
        }
      } catch { /* fall back to Wiktionary */ }
      const wk = await getJson<Record<string, Array<{ partOfSpeech: string; language: string; definitions: Array<{ definition: string }> }>>>(ctx, `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.toLowerCase())}`).catch(() => undefined);
      const en = wk?.en ?? [];
      if (!en.length) return `No dictionary entry found for "${word}".`;
      const lines = en.slice(0, 4).flatMap((m) => m.definitions.slice(0, 2).map((d) => `- (${m.partOfSpeech}) ${htmlToText(d.definition).replace(/\s+/g, " ").trim()}`)).filter((l) => l.length > 12);
      return `${word} (Wiktionary)\n${lines.join("\n")}`;
    },
  };

  const holInput = z.object({
    country: z.string().regex(/^[A-Za-z]{2}$/).optional().describe('Two-letter country code, default "US" (e.g. "IL", "GB").'),
    year: z.number().int().min(1975).max(2100).optional().describe("Default: this year."),
    upcoming_only: z.boolean().optional().describe("Only holidays from today on. Default true."),
  }).strict();
  const holidays: Tool<z.infer<typeof holInput>> = {
    name: "public_holidays",
    description: "A country's public holidays for a year (official days off, from the Nager.Date calendar). For Jewish holidays use a Hebrew-calendar search instead.",
    risk: "read_only",
    input: holInput,
    async run({ country = "US", year, upcoming_only = true }, ctx) {
      const now = new Date(ctx.now());
      const y = year ?? now.getUTCFullYear();
      const c = country.toUpperCase();
      const list = await getJson<Array<{ date: string; localName: string; name: string; global?: boolean }>>(ctx, `https://date.nager.at/api/v3/PublicHolidays/${y}/${c}`);
      const today = now.toISOString().slice(0, 10);
      const shown = list.filter((h) => !upcoming_only || year !== undefined || h.date >= today);
      if (!shown.length) return `No ${upcoming_only ? "upcoming " : ""}public holidays listed for ${c} in ${y}.`;
      return `${c} public holidays ${y}:\n${shown.map((h) => `${h.date} ${h.name}${h.localName !== h.name ? ` (${h.localName})` : ""}${h.global === false ? " — some regions only" : ""}`).join("\n")}`;
    },
  };

  const paperInput = z.object({ query: z.string().min(2).max(200), max_results: z.number().int().min(1).max(10).optional() }).strict();
  const papers: Tool<z.infer<typeof paperInput>> = {
    name: "research_papers",
    description: "Search scholarly research (OpenAlex: 250M+ papers): title, authors, year, citations, and a link to read it (open-access copy when there is one).",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: paperInput,
    async run({ query, max_results = 5 }, ctx): Promise<ToolOutput> {
      type Work = { display_name?: string; publication_year?: number; cited_by_count?: number; doi?: string; authorships?: Array<{ author?: { display_name?: string } }>; open_access?: { oa_url?: string }; primary_location?: { landing_page_url?: string } };
      const d = await getJson<{ results?: Work[] }>(ctx, `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${max_results}`);
      const rows = d.results ?? [];
      if (!rows.length) return { text: `No papers found for "${query}".` };
      const urls: string[] = [];
      const text = rows.map((w, i) => {
        const link = w.open_access?.oa_url ?? w.doi ?? w.primary_location?.landing_page_url ?? "";
        if (link) urls.push(link);
        const authors = (w.authorships ?? []).slice(0, 3).map((a) => a.author?.display_name).filter(Boolean).join(", ");
        return `${i + 1}. ${w.display_name ?? "(untitled)"} (${w.publication_year ?? "?"})${authors ? ` — ${authors}${(w.authorships?.length ?? 0) > 3 ? " et al." : ""}` : ""} · cited ${w.cited_by_count ?? 0}×${w.open_access?.oa_url ? " · free to read" : ""}${link ? `\n   ${link}` : ""}`;
      }).join("\n");
      return { text, urls };
    },
  };

  const bookInput = z.object({ query: z.string().min(2).max(200).describe("Title, author or subject."), max_results: z.number().int().min(1).max(10).optional() }).strict();
  const books: Tool<z.infer<typeof bookInput>> = {
    name: "find_books",
    description: "Search books (Open Library): title, author, first published year, and a link; says when a free e-book can be borrowed or read.",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: bookInput,
    async run({ query, max_results = 5 }, ctx): Promise<ToolOutput> {
      type Doc = { key: string; title?: string; author_name?: string[]; first_publish_year?: number; ebook_access?: string };
      const d = await getJson<{ docs?: Doc[] }>(ctx, `https://openlibrary.org/search.json?limit=${max_results}&fields=key,title,author_name,first_publish_year,ebook_access&q=${encodeURIComponent(query)}`);
      const docs = d.docs ?? [];
      if (!docs.length) return { text: `No books found for "${query}".` };
      const urls = docs.map((b) => `https://openlibrary.org${b.key}`);
      return { text: docs.map((b, i) => `${i + 1}. ${b.title ?? "?"}${b.author_name?.length ? ` — ${b.author_name.slice(0, 2).join(", ")}` : ""}${b.first_publish_year ? ` (${b.first_publish_year})` : ""}${b.ebook_access && b.ebook_access !== "no_ebook" ? ` · e-book: ${b.ebook_access}` : ""}\n   ${urls[i]}`).join("\n"), urls };
    },
  };

  const qrInput = z.object({ data: z.string().min(1).max(1500).describe("What the code holds: a web address, text, Wi-Fi details, contact (at most 213 bytes; it is made on this computer, never sent to a website)."), size: z.number().int().min(150).max(1000).optional() }).strict();
  const qrCode: Tool<z.infer<typeof qrInput>> = {
    name: "qr_code",
    description: "Make a QR code picture (PNG) for a link or text and save it in the workspace; chat replies attach it.",
    risk: "reversible",
    input: qrInput,
    async run({ data, size = 400 }, ctx) {
      // Made on this computer (E-385): what a code holds (a Wi-Fi password, a private link) is never sent to a QR website.
      const png = qrPng(data, size);
      const dir = path.join(workspace, "images");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `qr-${new Date(ctx.now()).toISOString().replace(/[:.]/g, "-")}.png`);
      fs.writeFileSync(file, png);
      return `Created the QR code at ${file}. It will be attached to the requesting chat.`;
    },
  };

  const domInput = z.object({ domain: z.string().regex(/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,63}$/i).describe('A domain like "example.com".') }).strict();
  const domainInfo: Tool<z.infer<typeof domInput>> = {
    name: "domain_info",
    description: "Who a domain is registered with, when it was created and when it expires, and its name servers (public RDAP registry data). Says when a domain looks unregistered.",
    risk: "read_only",
    untrustedOutput: true,
    input: domInput,
    async run({ domain }, ctx) {
      type Rdap = { ldhName?: string; status?: string[]; events?: Array<{ eventAction: string; eventDate: string }>; nameservers?: Array<{ ldhName?: string }>; entities?: Array<{ roles?: string[]; vcardArray?: [string, Array<[string, unknown, string, unknown]>] }> };
      const res = await ctx.fetch(`https://rdap.org/domain/${domain.toLowerCase()}`, { headers: { ...UA, accept: "application/rdap+json, application/json" }, redirect: "follow", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
      if (res.status === 404) return `${domain} does not appear to be registered (the registry has no record). It may be available to buy.`;
      if (!res.ok) throw new Error(`HTTP ${res.status} from the domain registry.`);
      const d = (await res.json()) as Rdap;
      const ev = (a: string) => d.events?.find((e) => e.eventAction === a)?.eventDate?.slice(0, 10);
      const registrar = d.entities?.find((e) => e.roles?.includes("registrar"))?.vcardArray?.[1]?.find((f) => f[0] === "fn")?.[3];
      return [
        `${(d.ldhName ?? domain).toLowerCase()}`,
        registrar ? `Registrar: ${String(registrar)}` : "",
        ev("registration") ? `Registered: ${ev("registration")}` : "",
        ev("expiration") ? `Expires: ${ev("expiration")}` : "",
        ev("last changed") ? `Last changed: ${ev("last changed")}` : "",
        d.status?.length ? `Status: ${d.status.join(", ")}` : "",
        d.nameservers?.length ? `Name servers: ${d.nameservers.map((n) => n.ldhName?.toLowerCase()).filter(Boolean).join(", ")}` : "",
      ].filter(Boolean).join("\n");
    },
  };

  const priceInput = z.object({
    symbol: z.string().min(1).max(40).describe('A stock or fund ticker ("AAPL", "SPY", "TEVA.TA") or a coin ("bitcoin", "ethereum", "BTC").'),
    kind: z.enum(["stock", "crypto"]).optional().describe("Default: guessed from the symbol."),
  }).strict();
  const COINS: Record<string, string> = { btc: "bitcoin", eth: "ethereum", sol: "solana", xrp: "ripple", doge: "dogecoin", ada: "cardano", usdt: "tether", usdc: "usd-coin", bnb: "binancecoin", ltc: "litecoin" };
  const marketPrice: Tool<z.infer<typeof priceInput>> = {
    name: "market_price",
    description: "The latest price of a stock, fund or cryptocurrency, with the day's change. Information only: IMPEX never buys, sells or gives investment advice.",
    risk: "read_only",
    untrustedOutput: true, // prints names from OpenStreetMap or a stock listing that others can write (E-175, E-1030)
    input: priceInput,
    async run({ symbol, kind }, ctx) {
      const s = symbol.trim();
      const note = "Information only, not investment advice.";
      const coin = async (): Promise<string | undefined> => {
        const id = COINS[s.toLowerCase()] ?? s.toLowerCase();
        const d = await getJson<Record<string, { usd?: number; usd_24h_change?: number }>>(ctx, `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd&include_24hr_change=true`);
        const p = d[id];
        if (typeof p?.usd !== "number") return undefined;
        return `${id}: $${p.usd.toLocaleString("en-US")} (${(p.usd_24h_change ?? 0) >= 0 ? "+" : ""}${(p.usd_24h_change ?? 0).toFixed(2)}% in 24 h, CoinGecko). ${note}`;
      };
      if (kind === "crypto" || COINS[s.toLowerCase()]) return (await coin()) ?? `CoinGecko has no coin called "${s}". Use its full name, like "bitcoin".`;
      type Chart = { chart?: { result?: Array<{ meta?: { symbol?: string; currency?: string; regularMarketPrice?: number; chartPreviousClose?: number; previousClose?: number; longName?: string; shortName?: string; exchangeName?: string; regularMarketTime?: number } }>; error?: { description?: string } } };
      const d = await getJson<Chart>(ctx, `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.toUpperCase())}?range=1d&interval=1d`).catch(() => undefined);
      const m = d?.chart?.result?.[0]?.meta;
      if (typeof m?.regularMarketPrice !== "number") return (kind !== "stock" ? await coin().catch(() => undefined) : undefined) ?? `No market price found for "${s}". Check the ticker (add the exchange suffix outside the US, e.g. TEVA.TA).`;
      const prev = m.chartPreviousClose ?? m.previousClose;
      const ch = prev ? ((m.regularMarketPrice - prev) / prev) * 100 : undefined;
      const when = m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
      return `${m.longName ?? m.shortName ?? m.symbol} (${m.symbol}${m.exchangeName ? `, ${m.exchangeName}` : ""}): ${m.regularMarketPrice} ${m.currency ?? ""}${ch !== undefined ? ` (${ch >= 0 ? "+" : ""}${ch.toFixed(2)}% vs previous close)` : ""}${when ? ` as of ${when}` : ""}. ${note}`;
    },
  };

  const pkgInput = z.object({ name: z.string().min(1).max(214).describe("Package name."), registry: z.enum(["npm", "pypi"]).optional().describe("Default npm.") }).strict();
  const packageInfo: Tool<z.infer<typeof pkgInput>> = {
    name: "package_info",
    description: "Facts about an npm (JavaScript) or PyPI (Python) package before installing it: latest version, description, license, homepage, last release date.",
    risk: "read_only",
    untrustedOutput: true,
    vouchesForUrls: true,
    input: pkgInput,
    async run({ name, registry = "npm" }, ctx): Promise<ToolOutput> {
      if (registry === "pypi") {
        const d = await getJson<{ info?: { name: string; version: string; summary?: string; license?: string; home_page?: string; project_urls?: Record<string, string>; requires_python?: string }; urls?: Array<{ upload_time?: string }> }>(ctx, `https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
        const i = d.info;
        if (!i) return { text: `PyPI has no package "${name}".` };
        const home = i.home_page || Object.values(i.project_urls ?? {})[0] || `https://pypi.org/project/${i.name}/`;
        return { text: `${i.name} ${i.version} (PyPI)\n${i.summary ?? ""}\nLicense: ${(i.license ?? "?").slice(0, 60)} · Python ${i.requires_python ?? "any"} · released ${d.urls?.[0]?.upload_time?.slice(0, 10) ?? "?"}\n${home}`, urls: [home] };
      }
      const d = await getJson<{ name: string; "dist-tags"?: { latest?: string }; description?: string; license?: string; homepage?: string; time?: Record<string, string>; repository?: { url?: string } }>(ctx, `https://registry.npmjs.org/${name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name)}`);
      const v = d["dist-tags"]?.latest ?? "?";
      const home = d.homepage ?? `https://www.npmjs.com/package/${d.name}`;
      return { text: `${d.name} ${v} (npm)\n${(d.description ?? "").slice(0, 300)}\nLicense: ${d.license ?? "?"} · released ${d.time?.[v]?.slice(0, 10) ?? "?"}${d.repository?.url ? ` · ${d.repository.url.replace(/^git\+/, "")}` : ""}\n${home}`, urls: [home] };
    },
  };

  const wbInput = z.object({ url: z.string().min(3).max(500).describe("The page address."), date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional().describe("Closest to this date, YYYY or YYYY-MM-DD. Default: newest.") }).strict();
  const wayback: Tool<z.infer<typeof wbInput>> = {
    name: "wayback",
    description: "An archived copy of a web page from the Wayback Machine (internet archive): see how a site looked before, or read a page that is down or deleted. Read the copy with fetch_url.",
    risk: "read_only",
    vouchesForUrls: true,
    input: wbInput,
    async run({ url, date }, ctx): Promise<ToolOutput> {
      const ts = date ? `&timestamp=${date.replace(/-/g, "")}` : "";
      const d = await getJson<{ archived_snapshots?: { closest?: { url?: string; timestamp?: string; available?: boolean } } }>(ctx, `https://archive.org/wayback/available?url=${encodeURIComponent(url)}${ts}`);
      const c = d.archived_snapshots?.closest;
      if (!c?.available || !c.url) return { text: `The Wayback Machine has no saved copy of ${url}.` };
      const link = c.url.replace(/^http:/, "https:");
      const t = c.timestamp ?? "";
      return { text: `Archived copy from ${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}: ${link}`, urls: [link] };
    },
  };

  const aqInput = z.object({ place: z.string().min(2).max(200).describe("City or address.") }).strict();
  const airQuality: Tool<z.infer<typeof aqInput>> = {
    name: "air_quality",
    description: "Air quality now at a place: US AQI with what it means, fine particles (PM2.5), ozone and pollen where available, plus today's sunrise and sunset.",
    risk: "read_only",
    untrustedOutput: true, // prints names from OpenStreetMap or a stock listing that others can write (E-175, E-1030)
    input: aqInput,
    async run({ place }, ctx) {
      const [p] = await geocode(ctx, place);
      if (!p) return `I could not find "${place}" on the map.`;
      const aq = await getJson<{ current?: Record<string, number> }>(ctx, `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat}&longitude=${p.lon}&current=us_aqi,pm2_5,ozone,grass_pollen,birch_pollen&timezone=auto`);
      const sun = await getJson<{ daily?: { sunrise?: string[]; sunset?: string[] } }>(ctx, `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&daily=sunrise,sunset&forecast_days=1&timezone=auto`).catch(() => undefined);
      const c = aq.current ?? {};
      const aqi = c.us_aqi;
      const band = typeof aqi !== "number" ? "" : aqi <= 50 ? "good" : aqi <= 100 ? "moderate" : aqi <= 150 ? "unhealthy for sensitive groups" : aqi <= 200 ? "unhealthy" : aqi <= 300 ? "very unhealthy" : "hazardous";
      const pollen = [c.grass_pollen !== undefined && c.grass_pollen !== null ? `grass pollen ${c.grass_pollen}` : "", c.birch_pollen !== undefined && c.birch_pollen !== null ? `birch pollen ${c.birch_pollen}` : ""].filter(Boolean).join(", ");
      const rise = sun?.daily?.sunrise?.[0]?.slice(11, 16);
      const set = sun?.daily?.sunset?.[0]?.slice(11, 16);
      return [
        p.name.split(",").slice(0, 3).join(","),
        typeof aqi === "number" ? `Air quality: US AQI ${Math.round(aqi)} (${band})` : "Air quality: not available here",
        typeof c.pm2_5 === "number" ? `PM2.5 ${c.pm2_5} µg/m³${typeof c.ozone === "number" ? ` · ozone ${c.ozone} µg/m³` : ""}` : "",
        pollen ? `Pollen: ${pollen} grains/m³` : "",
        rise && set ? `Sunrise ${rise}, sunset ${set} (local time)` : "",
      ].filter(Boolean).join("\n");
    },
  };

  return [findPlace, directions, translate, defineWord, holidays, papers, books, qrCode, domainInfo, marketPrice, packageInfo, wayback, airQuality].map((t) => ({ ...t, group: LOOKUP_GROUP }));
}

/** Straight-line distance in meters between two points. */
export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
