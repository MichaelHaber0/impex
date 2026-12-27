// The news for public accounts (E-1854, ADR-0400): what the sources in tools/builtin/open-news.ts hold. Everybody writes there, so
// it is marked as text from outside, and the turn counts as one that read the web.
import { z } from "zod";
import { NEWS_CREDIT, newsText, type NewsDesk } from "../tools/builtin/open-news.ts";
import type { Tool } from "../tools/registry.ts";
import type { WebTurn } from "./web.ts";

const input = z.object({ topic: z.string().trim().min(2).max(80).describe("One country, person, company or subject. Leave out for today's news.").optional() }).strict();

export function newsTool(o: { desk: NewsDesk; web: WebTurn }): Tool<z.input<typeof input>> {
  return {
    name: "news",
    description: "World news of today and this week, each event with its source. For local news, sports or what it lacks: web_search.",
    risk: "read_only", untrustedOutput: true, input,
    async run({ topic }, ctx) {
      const why = topic && o.web.leaks(topic);
      if (why) throw new Error(why);
      const r = await newsText(o.desk, { topic }, ctx.signal);
      o.web.tainted = true;
      for (const u of r.urls) o.web.vouched.add(new URL(u).href);
      if (r.wiki) o.web.credits.set("Wikipedia", NEWS_CREDIT);
      return o.web.wrap("Wikipedia current events", r.text);
    },
  };
}
