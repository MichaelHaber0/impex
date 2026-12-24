// Places, ways and money abroad for public accounts (E-1851, E-1852, ADR-0400). The search engines refuse the server most of the
// day, so "a pharmacy open late near Times Square" ended in "web search is down". The map answers it; its rules stand in
// tools/builtin/open-map.ts. Everybody writes on that map: its text comes marked as data from outside, and the turn counts as one
// that read the web. The rates are numbers in IMPEX's own words, so they do not.
import { z } from "zod";
import { localIso } from "../shared/local-time.ts";
import { LINK_DESCRIPTION, linkFor, linkInput, type LinkWish } from "../tools/builtin/one-tap.ts";
import { findPlaces, MAP_CREDIT, spotOf, wayBetween, type MapDesk } from "../tools/builtin/open-map.ts";
import { convert } from "../tools/builtin/open-rates.ts";
import type { Tool } from "../tools/registry.ts";
import type { WebTurn } from "./web.ts";

const place = (what: string) => z.string().trim().min(2).max(200).describe(what);
const findInput = z.object({
  what: z.string().trim().min(2).max(100).describe("A kind (pharmacy, gas station, sushi, dentist) or a name (IKEA, Empire State Building)."),
  near: place("Around where, with the town: an address, a station, a neighbourhood, a town. No street corner. Leave out for one place known by its name.").optional(),
}).strict();
const wayInput = z.object({
  from: place("An address, a place or a town."), to: place("The same for the destination."),
  by: z.enum(["car", "foot", "bike", "transit"]).default("car"),
}).strict();
const rateInput = z.object({
  from: z.string().trim().min(1).max(30).describe("Currency code: USD, EUR, ILS; BTC for bitcoin, XAU for gold."), to: z.string().trim().min(1).max(30).describe("Currency code."),
  amount: z.number().positive().max(1e12).default(1),
}).strict();

export function placeTools(o: { desk: MapDesk; web: WebTurn; now?: () => number; zone?: () => string | undefined }): { find: Tool<z.input<typeof findInput>>; way: Tool<z.input<typeof wayInput>>; link: Tool<LinkWish> } {
  /** Only the user's own request goes out: after a page was read, no words from their notes. */
  const mayAsk = (...words: (string | undefined)[]) => { const why = o.web.leaks(words.filter(Boolean).join(" ")); if (why) throw new Error(why); };
  const now = o.now ?? Date.now, today = () => localIso(now(), o.zone?.() ?? "America/New_York").slice(0, 10);
  const shown = (r: { text: string; urls: string[] }): string => {
    o.web.tainted = true;
    for (const u of r.urls) o.web.vouched.add(new URL(u).href);
    if (r.text.endsWith(MAP_CREDIT)) o.web.credits.set("OpenStreetMap", MAP_CREDIT);
    return o.web.wrap("OpenStreetMap", r.text);
  };
  return {
    find: {
      name: "find_places",
      description: "Places on the map: address, distance, opening hours, phone, website. For what is near somewhere, where something is, its number, whether a shop or a museum is open; faster and surer than a web search. If you don't know where the user is, ask them. Compare the hours with the time now, and give each place's map link.",
      risk: "read_only", untrustedOutput: true, input: findInput,
      async run({ what, near }, ctx) { mayAsk(what, near); return shown(await findPlaces(o.desk, { what, near, today: today() }, ctx.signal)); },
    },
    way: {
      name: "directions",
      description: "How far and how long from one place to another, by car, on foot or by bike, and a link that leads there; for trains and buses the link alone.",
      risk: "read_only", untrustedOutput: true, input: wayInput,
      async run({ from, to, by }, ctx) { mayAsk(from, to); return shown(await wayBetween(o.desk, { from, to, by }, ctx.signal)); },
    },
    // A link carries its words to somebody else's site once it is opened: the same guard as for a search (E-1856).
    link: {
      name: "one_tap_link", description: LINK_DESCRIPTION, risk: "read_only", input: linkInput,
      async run(i, ctx) {
        mayAsk(i.what, i.from, i.to, i.shop);
        const r = await linkFor(i, { now, ...(o.zone ? { zone: o.zone } : {}), spot: (p, s) => spotOf(o.desk, p, s), reader: "read_page" }, ctx.signal);
        if (r.mapped) return shown({ text: `${r.text}\n${MAP_CREDIT}`, urls: r.urls });
        for (const u of r.urls) o.web.vouched.add(new URL(u).href);
        return r.text;
      },
    },
  };
}

export const rateTool: Tool<z.input<typeof rateInput>> = {
  name: "exchange_rate",
  description: "What an amount is worth in another currency, at the central banks' rate of the day; also coins (BTC) and gold by the ounce (XAU).",
  risk: "read_only", input: rateInput,
  async run({ from, to, amount }, ctx) { return convert({ from, to, amount }, ctx.fetch, ctx.signal); },
};
