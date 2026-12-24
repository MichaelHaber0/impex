// Links that open the right site or app already filled in (E-1856, ADR-0400): "track my package", "get me an Uber to JFK", "flights
// from Boston to Miami". Nobody but the user can press the last button there (their account, their money), so IMPEX does everything
// before it. Free models wrote such links from memory, and they were wrong or empty; here each is built by rule from a closed list of
// sites, and what was said can only stand where words belong. Nothing is asked of those sites. No link to pay or to send money: a web
// page could talk a model into handing out one with a stranger's account in it.
import { z } from "zod";
import { localIso } from "../../shared/local-time.ts";
import { carriersOf } from "../../shared/parcels.ts";
import { NotAttempted } from "../outcome.ts";

export const LINK_KINDS = ["parcel", "flight", "flight_status", "ride", "hotel", "table", "food", "shop", "watch", "cinema", "tickets", "music", "video", "app", "jobs", "homes", "whatsapp"] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), place = z.string().max(200);
export const linkInput = z.object({
  kind: z.enum(LINK_KINDS).describe("parcel: where a package is; table: at a restaurant; food: delivered; shop: a product; watch: where a film or series streams; cinema: tickets for a film; tickets: concerts, sports; whatsapp: a text the user sends."),
  what: z.string().max(4_000).optional().describe("The tracking number, flight number (UA100), restaurant or dish, product, title, artist, app, job, \"rent\" or \"buy\" for homes, the text for whatsapp."),
  from: place.optional().describe("flight, ride: where it starts."),
  to: place.optional().describe("flight, ride: the destination. hotel, table, jobs, homes: the town."),
  date: day.optional().describe("YYYY-MM-DD."), until: day.optional().describe("The way back or check-out."),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("table: 19:00."), people: z.number().int().min(1).max(20).optional(),
  shop: z.string().max(60).optional().describe("shop: Amazon, Target, eBay ... if they named one."),
}).strict();
export type LinkWish = z.input<typeof linkInput>;

export interface LinkDesk {
  now: () => number; zone?: () => string | undefined;
  /** Where a place is, by the map; undefined when it does not know it. */
  spot?: (place: string, signal: AbortSignal) => Promise<{ name: string; lat: number; lon: number } | undefined>;
  /** The tool here that reads a page by its address. */
  reader?: string;
}
export const LINK_DESCRIPTION = "A link that opens the right site or app already filled in, for what only the user can see or finish: a parcel by its number, a flight and its status, a ride, a hotel, a table, food, a product, where a film streams, tickets, music, a video, an app, jobs, homes, a WhatsApp text. Do the rest yourself first (compare, find the address, write the text); this is the last step.";
/** `mapped`: the text holds a name from the open map. */
export interface Link { text: string; urls: string[]; mapped?: boolean }

const clean = (s: string | undefined, max = 500): string => {
  const t = (s ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
  if (t.length > max) throw new NotAttempted(`That is too long for a link: at most ${max} characters.`);
  return t;
};
/** A chat ends a link at a quote or a bracket and reads stars as bold, so none stands bare. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const query = (o: Record<string, string>) => new URLSearchParams(o).toString().replace(/\*/g, "%2A");
/** One piece of a path: what would end it or lead out of it is left out. */
const piece = (s: string) => enc(s.replace(/[/\\?#%]+/g, " ").replace(/^[. ]+|[. ]+$/g, "").replace(/\s+/g, " "));

const AIRLINES: Record<string, string> = { united: "UA", delta: "DL", american: "AA", southwest: "WN", jetblue: "B6", "jet blue": "B6", alaska: "AS", spirit: "NK", frontier: "F9", hawaiian: "HA", allegiant: "G4", "air canada": "AC", westjet: "WS", aeromexico: "AM", british: "BA", "virgin atlantic": "VS", "aer lingus": "EI", lufthansa: "LH", swiss: "LX", austrian: "OS", "air france": "AF", klm: "KL", iberia: "IB", tap: "TP", ryanair: "FR", easyjet: "U2", "el al": "LY", turkish: "TK", emirates: "EK", qatar: "QR", etihad: "EY", "air india": "AI", singapore: "SQ", "cathay pacific": "CX", japan: "JL", ana: "NH", korean: "KE", qantas: "QF", latam: "LA", avianca: "AV" };
const FLIGHT = new RegExp(`^(?:(${Object.keys(AIRLINES).join("|")})(?: air(?:lines?|ways))?|([A-Z][A-Z0-9]|\\d[A-Z]))[\\s-]*(?:flight)?\\s*(?:number|no\\.?|#)?\\s*0*(\\d{1,4})$`, "i");

const SHOPS: Record<string, [name: string, link: (q: string) => string]> = {
  amazon: ["Amazon", (q) => `https://www.amazon.com/s?${query({ k: q })}`], google: ["Google Shopping", (q) => `https://www.google.com/search?${query({ udm: "28", q })}`],
  ebay: ["eBay", (q) => `https://www.ebay.com/sch/i.html?${query({ _nkw: q })}`], etsy: ["Etsy", (q) => `https://www.etsy.com/search?${query({ q })}`], walmart: ["Walmart", (q) => `https://www.walmart.com/search?${query({ q })}`],
  target: ["Target", (q) => `https://www.target.com/s?${query({ searchTerm: q })}`], bestbuy: ["Best Buy", (q) => `https://www.bestbuy.com/site/searchpage.jsp?${query({ st: q })}`], ikea: ["IKEA", (q) => `https://www.ikea.com/us/en/search/?${query({ q })}`],
  costco: ["Costco", (q) => `https://www.costco.com/s?${query({ keyword: q })}`], homedepot: ["The Home Depot", (q) => `https://www.homedepot.com/s/${piece(q)}`], instacart: ["Instacart", (q) => `https://www.instacart.com/store/s?${query({ k: q })}`],
};

const GIVE = "Give the link exactly as it stands, on a line of its own.";
const LAST = `${GIVE} It opens filled in, but nothing is booked, ordered or paid by it: that last tap is the user's. Say so.`;
/** Seen live: with this link in hand, models went on searching for fares nobody gives a program, until no round was left for an answer. */
const PRICES = " Today's prices and what is free are only on that page, a search will not find them: answer now with the link.";
const need = (field: string, what: string): never => { throw new NotAttempted(`Give \`${field}\`: ${what}. If the user did not say it, ask them.`); };
const people = (n: number | undefined) => (n ? `, ${n} ${n === 1 ? "person" : "people"}` : "");
/** "Fri, Jan 15"; throws for a day there is not. */
function named(iso: string): string {
  const t = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso) throw new NotAttempted(`There is no day ${iso}. Give a real one as YYYY-MM-DD.`);
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(t);
}

export async function linkFor(i: LinkWish, desk: LinkDesk, signal: AbortSignal): Promise<Link> {
  const what = clean(i.what, i.kind === "whatsapp" ? 2_000 : 500), from = clean(i.from), to = clean(i.to), today = localIso(desk.now(), desk.zone?.() ?? "America/New_York").slice(0, 10);
  for (const d of [i.date, i.until]) if (d && named(d) && d < today) throw new NotAttempted(`${d} is over: today is ${today}. Give the day that was meant, with its year.`);
  if (i.date && i.until && i.until < i.date) throw new NotAttempted(`${i.until} is before ${i.date}. \`until\` is the way back or the check-out.`);
  const when = i.date ? `, ${named(i.date)}${i.until ? ` to ${named(i.until)}` : ""}` : "";
  const one = (head: string, url: string, note = GIVE): Link => ({ text: `${head}\n${url}\n${note}`, urls: [url] });
  const several = (head: string, links: [string, string][], note = GIVE): Link => ({ text: [head, ...links.map(([name, url]) => `${name}: ${url}`), note].join("\n"), urls: links.map(([, url]) => url) });
  /** Where it is, or nothing: a busy map is no reason to have no link. */
  const spot = async (p: string) => desk.spot?.(p, signal).catch((e: unknown) => { if (signal.aborted) throw e; return undefined; });

  switch (i.kind) {
    case "parcel": {
      const numbers = what.split(/\s*(?:[,;\n]|\band\b)\s*/i).filter(Boolean).slice(0, 5), rows: string[] = [], urls: string[] = [];
      if (!numbers.length) need("what", "the tracking number");
      for (const typed of numbers) {
        let c; try { c = carriersOf(typed); } catch (e) { throw new NotAttempted(e instanceof Error ? e.message : String(e)); }
        const pages = c.fits.length ? c.fits : [{ name: c.looks ? `This looks like a ${c.looks} number, but its last digit does not fit the others, so one character is probably wrong; let the user look again` : "17TRACK, which asks every carrier", link: c.any }];
        rows.push(...pages.map((p) => `${p.name}: ${c.number}\n${p.link}`)); urls.push(...pages.map((p) => p.link));
      }
      return { text: `${rows.join("\n")}\n${GIVE} Where the parcel is now stands only on that page, and no program may open it: say that instead of guessing.`, urls };
    }
    case "flight": {
      const goal = to || what;
      if (!from) need("from", "the city or airport it starts from");
      if (!goal) need("to", "the destination");
      const days = i.date ? ` on ${i.date}${i.until ? ` through ${i.until}` : ""}` : "", q = `${i.date && !i.until ? "one way " : ""}flights from ${from} to ${goal}${days}${i.people && i.people > 1 ? ` for ${i.people} adults` : ""}`;
      return one(`Google Flights: ${from} to ${goal}${when}${people(i.people)}`, `https://www.google.com/travel/flights?${query({ q })}`, LAST + PRICES);
    }
    case "flight_status": {
      const m = FLIGHT.exec(what);
      if (!m) throw new NotAttempted("Give `what` as the airline's two characters and the number: UA100. If the user did not say the flight, ask them.");
      const code = m[1] ? AIRLINES[m[1].toLowerCase()]! : m[2]!.toUpperCase(), [y, mo, d] = i.date ? i.date.split("-").map(Number) : [];
      const url = `https://www.flightstats.com/v2/flight-tracker/${code}/${m[3]}${y ? `?${query({ year: String(y), month: String(mo), date: String(d) })}` : ""}`;
      return one(`Flight ${code}${m[3]}${when}, times, gate and delays`, url, desk.reader ? `Read it now with ${desk.reader} and tell the user the status itself; give the link too.` : GIVE);
    }
    case "ride": {
      const goal = to || what;
      if (!goal) need("to", "the address or place to go to");
      const end = await spot(goal), start = from ? await spot(from) : undefined;
      const at = (key: string, said: string, s: Awaited<ReturnType<typeof spot>>) => ({ [`${key}[formatted_address]`]: s?.name ?? said, ...(s ? { [`${key}[latitude]`]: String(Number(s.lat.toFixed(5))), [`${key}[longitude]`]: String(Number(s.lon.toFixed(5))) } : {}) });
      const uber = `https://m.uber.com/ul/?${query({ action: "setPickup", ...(from ? at("pickup", from, start) : { pickup: "my_location" }), ...at("dropoff", goal, end) })}`;
      const coordinates = (key: string, s: { lat: number; lon: number }) => ({ [`${key}[latitude]`]: String(Number(s.lat.toFixed(5))), [`${key}[longitude]`]: String(Number(s.lon.toFixed(5))) });
      const lyft = end ? `https://lyft.com/ride?${query({ id: "lyft", ...(start ? coordinates("pickup", start) : {}), ...coordinates("destination", end) })}` : undefined;
      const head = `A ride to ${end?.name ?? goal}${from ? ` from ${start?.name ?? from}` : ""}`;
      return { ...several(head, [["Uber", uber], ...(lyft ? [["Lyft", lyft] as [string, string]] : [])], `${LAST}${end && (!from || start) ? "" : " The map did not know the place, so the app may want the address again."}`), ...(end || start ? { mapped: true } : {}) };
    }
    case "hotel": {
      const town = to || what;
      if (!town) need("to", "the town");
      const q = `${to && what ? what : "hotels"} in ${town}${i.date && i.until ? ` from ${i.date} to ${i.until}` : ""}`;
      return one(`Google Hotels: ${q}${i.date && !i.until ? ` (${named(i.date)}: the check-out is missing)` : ""}${people(i.people)}`, `https://www.google.com/travel/hotels?${query({ q })}`, `${LAST}${PRICES}${i.people && i.people !== 2 ? ` The page starts with 2 guests: tell them to set ${i.people}.` : ""}`);
    }
    case "table": {
      const term = what || to;
      if (!term) need("what", "the restaurant or the kind of food");
      const near = what && to ? await spot(to) : undefined, covers = String(i.people ?? 2);
      const url = `https://www.opentable.com/s?${query({ term: what && to && !near ? `${what} ${to}` : term, covers, ...(i.date ? { dateTime: `${i.date}T${i.time ?? "19:00"}:00` } : {}), ...(near ? { latitude: String(Number(near.lat.toFixed(5))), longitude: String(Number(near.lon.toFixed(5))), shouldUseLatLongSearch: "true" } : {}) })}`;
      return one(`OpenTable: ${term}${what && to ? ` in ${to}` : ""}${when}${i.date ? ` at ${i.time ?? "19:00"}` : ""}, ${covers} people`, url, `${LAST} Not every restaurant is there: the phone number is the other way.`);
    }
    case "food": if (!what) need("what", "the dish or the restaurant"); return several(`${what}, delivered`, [["DoorDash", `https://www.doordash.com/search/store/${piece(what)}/`], ["Uber Eats", `https://www.ubereats.com/search?${query({ q: what })}`]], LAST);
    case "shop": {
      if (!what) need("what", "the product");
      const shop = clean(i.shop, 60), known = SHOPS[shop.toLowerCase().replace(/^the |\.com$|[^a-z]/g, "")];
      const links = known ? [known] : shop ? [] : [SHOPS.amazon!, SHOPS.google!];
      return several(`${what}${shop ? ` at ${shop}` : ""}`, links.length ? links.map(([name, link]) => [name, link(what)]) : [["Google Shopping", SHOPS.google![1](`${what} ${shop}`)]], LAST);
    }
    case "watch": if (!what) need("what", "the title"); return one(`JustWatch: where “${what}” streams, with prices`, `https://www.justwatch.com/us/search?${query({ q: what })}`);
    case "cinema": if (!what) need("what", "the film"); return one(`Fandango: “${what}”, times and tickets`, `https://www.fandango.com/search?${query({ q: what })}`, LAST);
    case "tickets": if (!what) need("what", "the artist, team or show"); return one(`Ticketmaster: ${what}`, `https://www.ticketmaster.com/search?${query({ q: what })}`, LAST);
    case "music": if (!what) need("what", "the song or artist"); return several(what, [["Apple Music", `https://music.apple.com/us/search?${query({ term: what })}`], ["Spotify", `https://open.spotify.com/search/${piece(what)}`]]);
    case "video": if (!what) need("what", "what the video is about"); return one(`YouTube: ${what}`, `https://www.youtube.com/results?${query({ search_query: what })}`);
    case "app": if (!what) need("what", "the app's name"); return one(`App Store: ${what}`, `https://apps.apple.com/us/iphone/search?${query({ term: what })}`);
    case "jobs": {
      if (!what) need("what", "the kind of job");
      return several(`Jobs: ${what}${to ? ` in ${to}` : ""}`, [["Indeed", `https://www.indeed.com/jobs?${query({ q: what, ...(to ? { l: to } : {}) })}`], ["LinkedIn", `https://www.linkedin.com/jobs/search?${query({ keywords: what, ...(to ? { location: to } : {}) })}`]]);
    }
    case "homes": {
      const wish = /^(?:(?:for |to )?(?:rent|rental|lease|buy|sale)|(?:apartments?|houses?|homes?|condos?|rooms?|studios?)(?: (?:for|to) (?:rent|lease|sale|buy))?)$/i.test(what), town = to || (wish ? "" : what);
      if (!town) need("to", "the town, with its state");
      const rent = /\b(?:rent\w*|lease|apartments?|rooms?|studios?)\b/i.test(what);
      return one(`Zillow: homes ${rent ? "for rent" : "for sale"} in ${town}`, `https://www.zillow.com/homes/${rent ? "for_rent" : "for_sale"}/${piece(town).replace(/%20/g, "-").replace(/%2C/g, ",")}_rb/`);
    }
    case "whatsapp": if (!what) need("what", "the text to send"); return one("WhatsApp, with the text written in; the user picks who gets it and presses send", `https://wa.me/?text=${enc(what)}`, `${GIVE} Nothing is sent before the user does it.`);
  }
}
