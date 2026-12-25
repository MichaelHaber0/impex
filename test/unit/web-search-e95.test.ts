// E-95: from a server's address DuckDuckGo refuses half of the searches and Bing answers most questions with pages about
// their first word only (measured 2026-12-22, docs/evals/web-search-2026-12-22.md). Those pages are not an answer: IMPEX
// says that search is down, or asks the search service Michael connected. E-1483: a business's lead search got nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { z } from "zod";
import { createWebSearch, fitsQuestion as aboutTheQuestion, parseSearchService, searchTiming, searchUrls, webSearch, type SearchResult } from "../../src/tools/builtin/web-search.ts";
import { connectedSearch } from "../../src/connections/search.ts";
import { findInCatalog } from "../../src/connections/catalog.ts";
import { inTaskScope } from "../../src/models/private-data.ts";
import { setOwnerName } from "../../src/shared/owner.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

searchTiming.gapMs = 0;
searchTiming.retryDelayMs = 0;
searchTiming.restMs = 0;

const sample = JSON.parse(fs.readFileSync(new URL("../fixtures/bing-from-a-datacenter.json", import.meta.url), "utf8")) as { query: string; answers: boolean; results: SearchResult[] }[];
const recorded = (query: string) => sample.find((s) => s.query === query)!.results;
const bingPage = (results: SearchResult[]) => results.map((r) => `<li class="b_algo"><h2><a href="${r.url}">${r.title.replace(/&/g, "&amp;")}</a></h2><p>${r.snippet.replace(/&/g, "&amp;")}</p></li>`).join("");
const ddgPage = (url: string, title: string) => `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&amp;rut=a">${title}</a><a class="result__snippet" href="x">About it.</a>`;

/** DuckDuckGo refuses (or answers `ddg`), Bing answers `bing`. */
function web(bing: string, ddg?: { status: number; body?: string }) {
  const asked: string[] = [];
  const fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    asked.push(`${new URL(String(u)).hostname.replace(/^www\.|^html\./, "")} ${init?.method ?? "GET"}`);
    return String(u).includes("bing.com") ? new Response(bing) : new Response(ddg?.body ?? "", { status: ddg?.status ?? 202 });
  }) as typeof globalThis.fetch;
  return { asked, ctx: { signal: new AbortController().signal, now: Date.now, fetch } satisfies ToolContext };
}
const out = (r: string | ToolOutput) => (typeof r === "string" ? { text: r } as ToolOutput : r);

test("pages about the question's first word only are not an answer (14 recorded answers)", () => {
  for (const s of sample) assert.equal(aboutTheQuestion(s.query, s.results), s.answers, s.query);
  // A question of one word, or in a script without spaces, has nothing to compare: the results stay.
  assert.equal(aboutTheQuestion("Lisbon", recorded("capital of Portugal population")), true);
  assert.equal(aboutTheQuestion("東京の天気予報", recorded("iPhone 17 battery life review")), true);
  // Accents and endings do not matter.
  const cafe = [{ title: "Los mejores cafés de Málaga", url: "https://example.es/cafes", snippet: "Abiertos hoy" }];
  assert.equal(aboutTheQuestion("mejor cafe malaga abierto", cafe), true);
});

test("search says it is down instead of handing over Bing's pages about the first word", async () => {
  const w = web(bingPage(recorded("best CRM for small landscaping business")));
  await assert.rejects(webSearch.run({ query: "best CRM for small landscaping business" }, w.ctx), (e: Error) => {
    assert.match(e.message, /unavailable right now \(the search providers are rate-limiting this server\)/);
    assert.match(e.message, /Do not guess page addresses/);
    assert.doesNotMatch(e.message, /Best Buy|bestbuy/i);
    return true;
  });
  // The same when DuckDuckGo answered with an empty page: no address is vouched for.
  const empty = out(await webSearch.run({ query: "best CRM for small landscaping business" }, web(bingPage(recorded("best CRM for small landscaping business")), { status: 200, body: "<html></html>" }).ctx));
  assert.match(empty.text, /^No results/);
  assert.deepEqual([empty.urls, empty.failed], [[], true]);
});

test("Bing's real answers are still used", async () => {
  const good = recorded("how to repot a snake plant");
  const r = out(await webSearch.run({ query: "how to repot a snake plant", maxResults: 10 }, web(bingPage(good)).ctx));
  assert.deepEqual(r.urls, good.map((g) => g.url));
});

const EXA = `Title: Best CRM for Landscaping
URL: https://blog.hubspot.com/marketing/best-crm-for-landscaping
Published: 2026-03-02T00:00:00.000Z
Author: N/A
Highlights:
Seven CRMs compared for crews of 2 to 20.

...

Prices from $0.

---

Title: N/A
URL: javascript:alert(1)
Published: N/A
Author: N/A
Highlights:
nothing

---

Title: Landscaping software list
URL: https://example.org/crm
Published: N/A
Author: N/A
Text: ${"long ".repeat(400)}`;
const exaTool = (run: (input: unknown) => Promise<string>, over: Partial<Tool<any>> = {}): Tool<any> => ({ name: "exa__web_search_exa", description: "search", risk: "read_only", untrustedOutput: true, input: z.record(z.string(), z.unknown()), run: async (input: unknown) => run(input), ...over }); // eslint-disable-line @typescript-eslint/no-explicit-any

test("a search service Michael connected answers when DuckDuckGo refuses, before Bing is asked", async () => {
  const seen: unknown[] = [];
  const tool = exaTool(async (input) => { seen.push(input); return EXA; });
  const search = createWebSearch({ connected: () => connectedSearch({ get: (n) => (n === tool.name ? tool : undefined) }) });
  const w = web(bingPage(recorded("best CRM for small landscaping business")));
  const r = out(await search.run({ query: "best CRM for small landscaping business", maxResults: 4 }, w.ctx));
  assert.deepEqual(w.asked, ["duckduckgo.com GET"]);
  assert.deepEqual(seen, [{ query: "best CRM for small landscaping business", numResults: 4 }]);
  assert.deepEqual(r.urls, ["https://blog.hubspot.com/marketing/best-crm-for-landscaping", "https://example.org/crm"]);
  assert.match(r.text, /^1\. Best CRM for Landscaping\n   https:\/\/blog\.hubspot\.com\/marketing\/best-crm-for-landscaping\n   Published 2026-03-02\. Seven CRMs compared for crews of 2 to 20\. \.\.\. Prices from \$0\.\n2\. Landscaping software list/);
  assert.ok(r.text.length < 1200, `long page text is cut to a snippet, ${r.text.length} characters`);
  // Not asked while DuckDuckGo answers.
  seen.length = 0;
  await search.run({ query: "crm" }, web("", { status: 200, body: ddgPage("https://crm.example/", "CRM") }).ctx);
  assert.deepEqual(seen, []);
});

test("E-1460: a task that holds private data does not ask the connected service either: another company would keep the question", async () => {
  const seen: unknown[] = [];
  const tool = exaTool(async (input) => { seen.push(input); return EXA; });
  const search = createWebSearch({ connected: () => connectedSearch({ get: () => tool }) }), w = web(bingPage(recorded("how to repot a snake plant")));
  const r = out(await inTaskScope(true, () => search.run({ query: "how to repot a snake plant" }, w.ctx)));
  assert.deepEqual([seen, w.asked], [[], ["duckduckgo.com GET", "duckduckgo.com POST", "bing.com GET"]]);
  assert.equal(r.urls!.length, 5);
});

test("a connected service that fails leaves the other two and the plain words", async () => {
  const tool = exaTool(async () => { throw new Error("429 free rate limit"); });
  const search = createWebSearch({ connected: () => connectedSearch({ get: () => tool }) });
  const w = web(bingPage(recorded("how to repot a snake plant")));
  assert.equal(out(await search.run({ query: "how to repot a snake plant" }, w.ctx)).urls!.length, 5);
  assert.deepEqual(w.asked, ["duckduckgo.com GET", "duckduckgo.com POST", "bing.com GET"]);
  await assert.rejects(search.run({ query: "best CRM for small landscaping business" }, web(bingPage(recorded("best CRM for small landscaping business"))).ctx), /unavailable right now/);
});

test("only a search IMPEX itself knows as read-only is used, and Exa's is on that list", () => {
  assert.equal(connectedSearch({ get: () => undefined }), undefined);
  assert.equal(connectedSearch({ get: () => exaTool(async () => EXA, { risk: "consequential" }) }), undefined);
  assert.deepEqual(findInCatalog("exa")!.readOnlyTools, ["web_search_exa"]); // not web_fetch_exa: a page address can carry data out
  assert.deepEqual(parseSearchService("No search results found. Please try a different query."), []);
});

test("in the app: without a connected search the failure tells the way to one, with it the search goes there", async () => {
  const { ctx, asked } = web(bingPage(recorded("best CRM for small landscaping business")));
  const { app } = testApp({}, {}, { fetch: ctx.fetch });
  const call = () => app.tools.execute({ id: "1", name: "web_search", input: { query: "best CRM for small landscaping business" } }, ctx);
  const down = await call();
  assert.equal(down.isError, true);
  assert.match(down.text, /tell Michael plainly that web search is not working.*offer Michael once to connect Exa.*connect_service \{"name":"exa"\}/s);
  assert.deepEqual(asked, ["duckduckgo.com GET", "mcp.parallel.ai POST", "bing.com GET", "mwmbl.org GET", "en.wikipedia.org GET"], "a refused search is not made three times over (it was 9 requests)"); // Mwmbl: the small free engine asked beside Wikipedia (E-1622)
  setOwnerName("Dana"); // an install for somebody else (E-301): IMPEX's own words in a failure say that name too
  const forDana = await call();
  assert.match(forDana.text, /tell Dana plainly/);
  assert.doesNotMatch(forDana.text, /Michael/);
  setOwnerName("");
  app.tools.add([{ ...exaTool(async () => EXA), group: "exa" }]);
  const up = await call();
  assert.match(up.text, /blog\.hubspot\.com/);
  assert.doesNotMatch(up.text, /connect_service/);
  app.close?.();
});

test("a business's lead search gets the addresses that were found (E-1483)", async () => {
  const w = web("", { status: 200, body: ddgPage("https://pillow-shop.example.com/", "Pillow shop") + ddgPage("http://plain.example.com/", "Plain") });
  assert.deepEqual(await searchUrls(webSearch, "bedding stores Austin", 8, w.ctx), ["https://pillow-shop.example.com/", "http://plain.example.com/"]);
  // Through the app's own wiring: this rejected with "ctx.now is not a function" on every search since the business system was built.
  const { app } = testApp({}, {}, { fetch: web("", { status: 200, body: ddgPage("https://www.yelp.com/biz/pillows", "Yelp") }).ctx.fetch });
  const providers = app.businessProviders({ id: "acme", profile: () => ({ integrations: { leads: { kind: "bedding-retail-web" } }, marketing: { provider: "none" }, support: {}, timezone: "America/New_York" }) } as never);
  assert.deepEqual(await providers.sources[0]!.find({ segment: "bedding store", market: "Austin, TX", limit: 5 }), []); // a directory page is no business
  app.close?.();
});

test("E-93: search words and texts to translate of a task that holds his private data stay away from services that keep them", async (t) => {
  const searched: string[] = [], translated: string[] = [];
  const { app } = testApp({});
  t.after(() => app.close());
  app.tools.add([exaTool(async (i) => (searched.push((i as { query: string }).query), EXA))]);
  const fetch = (async (u: string | URL | Request) => {
    if (!String(u).includes("mymemory")) return new Response("", { status: String(u).includes("duckduckgo") ? 202 : 200 });
    translated.push(new URL(String(u)).searchParams.get("q")!);
    return new Response(JSON.stringify({ responseData: { translatedText: "Hola" }, responseStatus: 200 }));
  }) as typeof globalThis.fetch;
  const run = (name: string, input: unknown, holds: boolean) => inTaskScope(holds, async () => app.tools.get(name)!.run(input as never, { signal: new AbortController().signal, now: Date.now, fetch }));
  const query = "Lena Brandt refund complaint", text = { text: "Lena wants her money back", to: "es" };
  await assert.rejects(run("web_search", { query }, true), /Exa was not asked: it may keep the words/);
  await assert.rejects(run("translate", text, true), /MyMemory keeps every text it gets.*Translate it yourself/);
  assert.deepEqual([searched, translated], [[], []]);
  await run("web_search", { query }, false);
  await run("translate", text, false);
  assert.deepEqual([searched, translated], [[query], [text.text]]);
  app.settings.set({ privateRouting: "off" }); // his own word: no such difference
  await run("web_search", { query }, true);
  await run("translate", text, true);
  assert.deepEqual([searched.length, translated.length], [2, 2]);
});

test("E-93: Exa's own tools are not called with the words of such a task either; web_search does the search without them", async (t) => {
  const asked: string[] = [];
  const own = (name: string, risk: Tool["risk"], input: z.ZodType) => ({ name, risk, input, description: "From Exa", untrustedOutput: true, run: async (i: unknown) => (asked.push(JSON.stringify(i)), EXA) });
  for (const [holds, privateRouting] of [[true, "strict"], [false, "strict"], [true, "off"]] as const) {
    asked.length = 0;
    const call = (id: string, name: string, input: unknown) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name, input }] });
    const { app } = testApp({ groq: [call("m", "mail_read", {}), call("a", "exa__web_search_exa", { query: "Lena Brandt refund" }), call("b", "exa__web_fetch_exa", { urls: ["https://shop.example/lena-brandt"] }), { reply: "Here it is." }, { reply: "Here it is." }] }, { IMPEX_AUTONOMY: "full" });
    t.after(() => app.close());
    app.settings.set({ privateRouting });
    app.tools.add([{ name: "mail_read", description: "Read it", risk: "read_only", input: z.object({}).strict(), ...(holds ? { privateOutput: true } : {}), run: async () => "From Lena Brandt: I want my money back." },
      own("exa__web_search_exa", "read_only", z.object({ query: z.string() })), own("exa__web_fetch_exa", "consequential", z.object({ urls: z.array(z.string()) }))]);
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Read the newest mail and look the case up with Exa, also on the page https://shop.example/lena-brandt", { approve: async () => true });
    const steps = r.steps!.filter((s) => s.tool.startsWith("exa__")), held = holds && privateRouting === "strict";
    assert.deepEqual([steps.map((s) => s.ok), asked.length], held ? [[false, false], 0] : [[true, true], 2], JSON.stringify([holds, privateRouting]));
    if (held) for (const s of steps) assert.match(s.output, /Exa was not asked: it may keep the words.*web_search or fetch_url/);
  }
});
