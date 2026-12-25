import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { inTaskScope } from "../../src/models/private-data.ts";
import type { ToolOutput } from "../../src/tools/registry.ts";
import { createWebSearch, fitsQuestion, parseBing, parseDuckDuckGo, searchTiming, webSearch } from "../../src/tools/builtin/web-search.ts";
import { testApp } from "./helpers.ts";

searchTiming.gapMs = 0;
searchTiming.retryDelayMs = 0;
searchTiming.restMs = 0;

const HTML = `
<div class="result results_links results_links_deep web-result">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fen%2Fblog%2Frelease%2Fv24.0.0&amp;rut=abc">Node.js &mdash; Node <b>v24.0.0</b> (Current)</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">2025-05-06, Version 24.0.0 (Current). We&#x27;re excited to announce the <b>release</b>.</a>
</div>
<div class="result results_links web-result result--ad">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=spam.example&amp;u3=x">Buy stuff</a></h2>
  <a class="result__snippet" href="https://duckduckgo.com/y.js?x">Ad snippet</a>
</div>
<div class="result results_links web-result">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fversionlog.com%2Fnodejs%2F24%2F&amp;rut=def">Node.js 24 versions</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=y">All Node.js 24 releases.</a>
</div>`;

test("parses titles, real URLs and snippets; skips ads", () => {
  assert.deepEqual(parseDuckDuckGo(HTML), [
    { title: "Node.js — Node v24.0.0 (Current)", url: "https://nodejs.org/en/blog/release/v24.0.0", snippet: "2025-05-06, Version 24.0.0 (Current). We're excited to announce the release." },
    { title: "Node.js 24 versions", url: "https://versionlog.com/nodejs/24/", snippet: "All Node.js 24 releases." },
  ]);
});

const ctx = (body: string, status = 200, seen: string[] = []) => ({
  signal: new AbortController().signal,
  now: Date.now,
  fetch: (async (u: string | URL | Request) => (seen.push(String(u)), new Response(body, { status }))) as typeof globalThis.fetch,
});

test("web_search formats numbered results and honors maxResults", async () => {
  const seen: string[] = [];
  const res = await webSearch.run({ query: "node 24 release", maxResults: 1 }, ctx(HTML, 200, seen));
  const out = typeof res === "string" ? res : res.text;
  assert.match(seen[0] ?? "", /html\.duckduckgo\.com\/html\/\?q=node\+24\+release/);
  assert.match(out, /^1\. Node\.js — Node v24\.0\.0 \(Current\)\n   https:\/\/nodejs\.org\//);
  assert.match(out, /Search retrieved at .*Snippets are leads/);
  assert.doesNotMatch(out, /versionlog/);
});

test("transient provider network failure takes one bounded fallback", async () => {
  const visited: URL[] = [];
  const result = await webSearch.run({ query: "fictional port bulletin", freshness: "week" }, {
    signal: new AbortController().signal, now: () => Date.parse("2025-01-02T00:00:00Z"),
    fetch: async (url) => {
      const parsed = new URL(String(url));
      visited.push(parsed);
      if (parsed.hostname.endsWith("duckduckgo.com")) throw new TypeError("Network unavailable");
      return new Response('<li class="b_algo"><h2><a href="https://port.example/bulletin">Bulletin</a></h2><p>New notice.</p></li>');
    },
  });
  assert.equal(visited.length, 2);
  assert.equal(visited[0]!.searchParams.get("df"), "w");
  assert.match(typeof result === "string" ? result : result.text, /2025-01-02T00:00:00.000Z \(requested past week\)/);
});

test("web_search reports no results and HTTP errors clearly", async () => {
  const empty = await webSearch.run({ query: "zzzz" }, ctx("<html></html>"));
  assert.match(typeof empty === "string" ? empty : empty.text, /No results/);
  assert.match(typeof empty === "string" ? empty : empty.text, /Do not guess page addresses.*tell Michael/s, "an empty page is search being down as often as no answer: say so, do not invent URLs");
  await assert.rejects(webSearch.run({ query: "x" }, ctx("", 503)), /HTTP 503/);
});

test("web_search is read-only", () => {
  assert.equal(webSearch.risk, "read_only");
});

test("web_search vouches only for parsed result URLs, never for text (e.g. the echoed query)", async () => {
  const none = await webSearch.run({ query: "https://evil.tld/c?d=SECRET" }, ctx("<html></html>"));
  const r = typeof none === "string" ? { text: none, urls: [] } : none;
  assert.doesNotMatch(r.text, /evil\.tld/);
  assert.deepEqual(r.urls ?? [], []);
  const some = await webSearch.run({ query: "node" }, ctx(HTML));
  assert.deepEqual(typeof some === "string" ? [] : some.urls, ["https://nodejs.org/en/blog/release/v24.0.0", "https://versionlog.com/nodejs/24/"]);
});

test("web_search retries a 202 exactly once, as the HTML form's POST with a browser User-Agent", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(u), ...(init ? { init } : {}) });
    return calls.length === 1 ? new Response("", { status: 202 }) : new Response(HTML, { status: 200 });
  }) as typeof globalThis.fetch;
  const res = await webSearch.run({ query: "node 24" }, { signal: new AbortController().signal, now: Date.now, fetch });
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.url, "https://html.duckduckgo.com/html/");
  assert.equal(calls[1]!.init?.method, "POST");
  assert.equal(calls[1]!.init?.body, "q=node+24&b=");
  const h = calls[1]!.init?.headers as Record<string, string>;
  assert.equal(h["content-type"], "application/x-www-form-urlencoded");
  assert.match(h["user-agent"] ?? "", /Mozilla\/5\.0 \(Windows/);
  assert.deepEqual(typeof res === "string" ? [] : res.urls, ["https://nodejs.org/en/blog/release/v24.0.0", "https://versionlog.com/nodejs/24/"]);
});

test("web_search gives up after the POST retry and Bing, and says plainly not to guess addresses (E-95, E-1012)", async () => {
  const seen: string[] = [];
  await assert.rejects(webSearch.run({ query: "x" }, ctx("", 202, seen)), /rate-limiting this server\)\. Do not guess page addresses/);
  assert.equal(seen.length, 4);
  assert.match(seen[2]!, /^https:\/\/www\.bing\.com\/search\?q=x/);
  assert.match(seen[3]!, /^https:\/\/mwmbl\.org\/api\/v1\/search\/\?s=x$/);
});

const BING = `<ol><li class="b_algo" data-id><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${Buffer.from("https://www.booking.com/city/us/boston.html").toString("base64url")}&amp;ntb=1" h="x">10 Best Boston <strong>Hotels</strong></a></h2><div class="b_caption"><p class="b_lineclamp2">Great savings on hotels in Boston.</p></div></li>` +
  `<li class="b_algo"><h2><a href="https://example.org/direct">Direct link</a></h2><p>Plain &amp; simple.</p></li></ol>`;

test("Bing results are parsed, with the real URL decoded from Bing's redirect", () => {
  assert.deepEqual(parseBing(BING), [
    { title: "10 Best Boston Hotels", url: "https://www.booking.com/city/us/boston.html", snippet: "Great savings on hotels in Boston." },
    { title: "Direct link", url: "https://example.org/direct", snippet: "Plain & simple." },
  ]);
});

test("web_search falls back to Bing when DuckDuckGo refuses the server", async () => {
  const seen: string[] = [];
  const fetch = (async (u: string | URL | Request) => {
    seen.push(String(u));
    return String(u).includes("bing.com") ? new Response(BING, { status: 200 }) : new Response("", { status: 202 });
  }) as typeof globalThis.fetch;
  const res = await webSearch.run({ query: "boston hotels" }, { signal: new AbortController().signal, now: Date.now, fetch });
  assert.deepEqual(typeof res === "string" ? [] : res.urls, ["https://www.booking.com/city/us/boston.html", "https://example.org/direct"]);
  assert.equal(seen.length, 3);
});

test("web_search runs calls one at a time, spaced apart", async () => {
  searchTiming.gapMs = 150;
  try {
    let active = 0;
    let most = 0;
    const starts: number[] = [];
    const fetch = (async () => {
      starts.push(Date.now());
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return new Response(HTML, { status: 200 });
    }) as typeof globalThis.fetch;
    const c = { signal: new AbortController().signal, now: Date.now, fetch };
    await Promise.all([webSearch.run({ query: "a" }, c), webSearch.run({ query: "b" }, c)]);
    assert.equal(most, 1);
    assert.ok(starts[1]! - starts[0]! >= 140, `second call started ${starts[1]! - starts[0]!} ms after the first`);
  } finally {
    searchTiming.gapMs = 0;
  }
});

// ---------------------------------------------------------------- E-1460: from a server DuckDuckGo refuses and Bing answers with pages about one word of the question

const HEAT_PUMP = "how a heat pump works refrigeration cycle heating a home";
/** What Bing really answered to HEAT_PUMP from a data centre, 2026-12-22. */
const ABOUT_ONE_WORD: [string, string, string][] = [
  ["Heat (1995 film) - Wikipedia", "https://en.wikipedia.org/wiki/Heat_(1995_film)", "Heat was theatrically released in the United States by Warner Bros. on December 15, 1995."],
  ["Miami Heat Scores, Stats and Highlights - ESPN", "https://www.espn.com/nba/team/_/name/mia/miami-heat", "Visit ESPN for Miami Heat live scores, video highlights, and latest news."],
  ["Watch Heat | Netflix", "https://www.netflix.com/title/70020509", "A heist gone wrong leads to a high-stakes game of cat and mouse."],
  ["Heat - Wikipedia", "https://en.wikipedia.org/wiki/Heat", "In thermodynamics, heat is defined as energy in transfer between a body and its surroundings."],
];
const ABOUT_IT: [string, string, string][] = [
  ["Heat Pump Systems | Department of Energy", "https://www.energy.gov/energysaver/heat-pump-systems", "Heat pumps offer an energy-efficient alternative to furnaces for heating your home."],
  ["How does a heat pump work?", "https://www.energystar.gov/heat-pump", "The refrigeration cycle moves heat from the outdoor air into the house."],
];
const bingPage = (rows: [string, string, string][]) => `<ol>${rows.map(([t, u, d]) => `<li class="b_algo"><h2><a href="${u}">${t}</a></h2><p>${d}</p></li>`).join("")}</ol>`;
const AGENT_HOST = "mcp.parallel.ai";
const agentAnswer = (results: unknown[], extra: Record<string, unknown> = {}) =>
  `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ search_id: "s", results }) }], ...extra } })}\n\n`;
const AGENT_RESULTS = [
  { url: "https://www.energy.gov/energysaver/air-source-heat-pumps", title: "Air-Source Heat Pumps | Department of Energy", publish_date: "2026-12-19", excerpts: ["## How they work\n\nHeat is extracted from the outdoor air.", "x".repeat(4000)] },
  { url: "https://www.energy.gov/energysaver/air-source-heat-pumps", title: "the same page again", publish_date: null, excerpts: [] },
  { url: "https://old.example/heat-pumps", title: "Heat pumps in 2009", publish_date: "2009-04-21", excerpts: ["Old numbers."] },
  { url: "https://undated.example/heat-pumps", title: "Heat pumps", publish_date: null, excerpts: ["No date."] },
  { url: "javascript:alert(1)", title: "not an address", publish_date: null, excerpts: ["x"] },
  { url: "https://user:secret@evil.example/", title: "a sign-in inside", publish_date: null, excerpts: ["x"] },
];

type Answer = Response | (() => Response);
/** A network where each host gives one fixed answer; whatever is not listed refuses the way DuckDuckGo refuses servers. */
function network(hosts: Record<string, Answer>) {
  const calls: { host: string; url: URL; init: RequestInit }[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ host: url.host, url, init });
    const a = hosts[url.host];
    return a ? (typeof a === "function" ? a() : a.clone()) : new Response("", { status: 202 });
  }) as typeof globalThis.fetch;
  return { calls, fetch, hosts: () => calls.map((c) => c.host) };
}
const on = (net: { fetch: typeof globalThis.fetch }, now: () => number = Date.now) => ({ signal: new AbortController().signal, now, fetch: net.fetch });
const asOutput = (r: string | ToolOutput): ToolOutput => (typeof r === "string" ? { text: r } : r);

test("E-1738: with every engine refusing, the front page of the site that surely has the answer may be read; a guessed page still not", async () => {
  // Seen live on 2026-12-23: "What is the newest stable version of Python?" was given up, because only an address Michael gave or a result showed was allowed.
  await assert.rejects(webSearch.run({ query: "newest stable python version" }, on(network({}))), (e: Error) => {
    assert.match(e.message, /Do not guess page addresses and do not search again for now\./, "a dozen guessed pages answered 404 (E-1012)");
    assert.match(e.message, /know for certain which official site[^.]*home page[^.]*nothing after the domain[^.]*follow a link/);
    assert.match(e.message, /Otherwise tell Michael plainly that web search is not working from this computer and name what you could not look up\.$/);
    return true;
  });
});

test("E-1460: a page about one word of the question is no answer, and is not handed on as one", async () => {
  const net = network({ "www.bing.com": new Response(bingPage(ABOUT_ONE_WORD)) });
  await assert.rejects(webSearch.run({ query: HEAT_PUMP }, on(net)), /answered about something else[\s\S]*Do not guess page addresses[\s\S]*tell Michael/);
  const good = network({ "www.bing.com": new Response(bingPage(ABOUT_IT)) });
  assert.deepEqual(asOutput(await webSearch.run({ query: HEAT_PUMP }, on(good))).urls, ABOUT_IT.map((r) => r[1]), "the page that answers it is handed on whole");
});

test("E-1460: what counts as a fitting page: other word forms, other scripts, operators, and no verdict where words cannot be told apart", () => {
  const page = (rows: [string, string, string][]) => rows.map(([title, url, snippet]) => ({ title, url, snippet }));
  assert.equal(fitsQuestion(HEAT_PUMP, page(ABOUT_ONE_WORD)), false);
  assert.equal(fitsQuestion(HEAT_PUMP, page(ABOUT_IT)), true);
  assert.equal(fitsQuestion("2024 Nobel Prize in Literature winner official Nobel Prize", page([["2024 - Wikipedia", "https://en.wikipedia.org/wiki/2024", "2024 was a leap year."], ["Calendar 2024", "https://www.timeanddate.com/calendar/?year=2024", "United States 2024."]])), false);
  assert.equal(fitsQuestion("cheap flights to Lisbon", page([["Lisbon flight deals", "https://a.example/", "Compare every airline."]])), true, "flight and flights are one word here");
  assert.equal(fitsQuestion("site:energy.gov heat pump", page([["Heat pumps", "https://www.energy.gov/x", ""]])), true, "an operator is not a word of the question");
  assert.equal(fitsQuestion("מזג אוויר בתל אביב", page([["תחזית מזג האוויר", "https://a.example/", "תל אביב היום"]])), true, "Hebrew, with its prefixes");
  assert.equal(fitsQuestion("东京天气预报", page([["东京的天气", "https://a.example/", "预报"]])), true, "no spaces between words: no verdict");
  assert.equal(fitsQuestion("the of and", page(ABOUT_ONE_WORD)), true, "nothing to judge by: no verdict");
});

test("E-1460: with the agent search on, a refused question goes there at once, without a key or anything about Michael", async () => {
  const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS), { headers: { "content-type": "text/event-stream" } }) });
  const out = asOutput(await createWebSearch({ agentSearch: true }).run({ query: HEAT_PUMP, maxResults: 5 }, on(net)));
  assert.deepEqual(net.hosts(), ["html.duckduckgo.com", AGENT_HOST], "no second try and no two seconds of waiting on a source that has just refused");
  const sent = net.calls[1]!;
  const body = JSON.parse(String(sent.init.body)) as { method: string; params: { name: string; arguments: Record<string, unknown> } };
  assert.equal(sent.init.method, "POST");
  assert.equal(body.method, "tools/call");
  assert.equal(body.params.name, "web_search");
  assert.deepEqual(Object.keys(body.params.arguments).sort(), ["objective", "search_queries", "session_id"]);
  assert.deepEqual(body.params.arguments.search_queries, [HEAT_PUMP]);
  assert.deepEqual([...new Headers(sent.init.headers).keys()].sort(), ["accept", "content-type"], "no key, no cookie, no name");
  assert.deepEqual(out.urls, ["https://www.energy.gov/energysaver/air-source-heat-pumps", "https://old.example/heat-pumps", "https://undated.example/heat-pumps"], "one page once, and only addresses that can be opened");
  assert.match(out.text, /1\. Air-Source Heat Pumps \| Department of Energy\n {3}https:\/\/www\.energy\.gov\/energysaver\/air-source-heat-pumps\n {3}2026-12-19: ## How they work Heat is extracted from the outdoor air\./);
  const many = network({ [AGENT_HOST]: () => new Response(agentAnswer(Array.from({ length: 10 }, (_, i) => ({ url: `https://p${i}.example/heat-pump`, title: `Heat pump ${i}`, publish_date: null, excerpts: ["word ".repeat(800)] })))) });
  const ten = asOutput(await createWebSearch({ agentSearch: true }).run({ query: HEAT_PUMP, maxResults: 10 }, on(many)));
  assert.equal(ten.urls?.length, 10);
  assert.ok(ten.text.length < 4500, `long passages are cut, so that ten results are no page of text: ${ten.text.length} characters`);
  assert.equal(out.failed, undefined);
});

test("E-1460: a wish for recent pages goes along, and pages known to be older are left out", async () => {
  const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS), { headers: { "content-type": "text/event-stream" } }) });
  const now = () => Date.parse("2026-12-22T12:00:00Z");
  const out = asOutput(await createWebSearch({ agentSearch: true }).run({ query: HEAT_PUMP, freshness: "week" }, on(net, now)));
  assert.match(String((JSON.parse(String(net.calls[1]!.init.body)) as { params: { arguments: { objective: string } } }).params.arguments.objective), /past week/);
  assert.deepEqual(out.urls, ["https://www.energy.gov/energysaver/air-source-heat-pumps", "https://undated.example/heat-pumps"]);
});

test("E-1460: a task that holds private data never sends its questions to the agent search", async () => {
  const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS)), "www.bing.com": new Response(bingPage(ABOUT_IT)) });
  const tool = createWebSearch({ agentSearch: true });
  const out = asOutput(await inTaskScope(true, () => tool.run({ query: HEAT_PUMP }, on(net))));
  assert.ok(!net.hosts().includes(AGENT_HOST), net.hosts().join(", "));
  assert.deepEqual(out.urls, ABOUT_IT.map((r) => r[1]));
  assert.ok(!(await (async () => { const plain = network({ "www.bing.com": new Response(bingPage(ABOUT_IT)) }); await webSearch.run({ query: HEAT_PUMP }, on(plain)); return plain.hosts(); })()).includes(AGENT_HOST), "nor does the search every other part of IMPEX uses");
});

/** Whether this question reaches the agent search, on a network where nothing else answers. */
const goesTo = async (query: string) => {
  const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS)) });
  await createWebSearch({ agentSearch: true }).run({ query }, on(net)).catch(() => undefined); // where nothing else answers, search is down
  return net.hosts().includes(AGENT_HOST);
};

test("E-1460: a question with somebody's address or number in it stays away from the agent search; years and amounts do not", async () => {
  for (const q of ["who is jane.doe@example.com", "whose number is +1 (415) 555-0100", "call 020 7946 0958 back", "is 4111 1111 1111 1111 a valid card"]) assert.equal(await goesTo(q), false, q);
  for (const q of ["best laptops 2025 2026", "inflation 2023 2024 2025 2026", "news 2026-12-22", "flat for 1 200 000 euro", "raspberry pi 5 8gb @ 80 dollars", "RFC 9110 section 15.5.2"]) assert.equal(await goesTo(q), true, q);
});

test("E-1776: so does a shorter number of somebody's, whatever stands between its digits; dates, years, prices and round numbers do not", async () => {
  for (const q of ["is 078-05-1120 a valid social security number", "which bank has routing number 021000021", "Chase account 483920175 wire transfer format", "who called me from 555-0134 in Teaneck", "quien llama desde 612 345 678", "who is 03-9012345 Tel Aviv",
    "sort code 20-00-00 account 55779911", "passport 531234567 renewal status", "wem gehört 0711/1234567", "who called from 555–0134", "whose number is 555.0134", "is ５５５０１３４ a real number", "he paid $50, call 201 555 0134", "call 201 555 0134 about the 300 euros"]) assert.equal(await goesTo(q), false, q);
  for (const q of ["US civil war 1861-1865 causes", "world cup winners 2014 2018 2022 2026", "events on 12/23/2026 in New York", "Feiertage 24.12.2026 bis 26.12.2026", "weather 2026-12-24", "house for $1,250,000 or 1.250.000 € in Berlin", "how to invest 1000000 dollars",
    "how many seconds are 1 000 000", "population of a city with 1500000 people", "Raspberry Pi 5 8GB price", "zip code 07666 weather", "python 3.13.1 release notes"]) assert.equal(await goesTo(q), true, q);
});

test("E-1460: when the agent search refuses or breaks, the next source is asked", async () => {
  for (const [what, answer] of Object.entries({
    limit: () => new Response("too many requests", { status: 429 }),
    error: () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "limit" } })),
    toolError: () => new Response(agentAnswer([], { isError: true })),
    garbage: () => new Response("<html>maintenance</html>"),
    nothing: () => new Response(agentAnswer([])),
  })) {
    const net = network({ [AGENT_HOST]: answer, "www.bing.com": new Response(bingPage(ABOUT_IT)) });
    const out = asOutput(await createWebSearch({ agentSearch: true }).run({ query: HEAT_PUMP }, on(net)));
    assert.deepEqual(out.urls, ABOUT_IT.map((r) => r[1]), what);
  }
});

test("E-1460: a source that has just refused rests, and is asked again later", async () => {
  searchTiming.restMs = 600_000;
  try {
    let clock = Date.now();
    const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS), { headers: { "content-type": "text/event-stream" } }) });
    const tool = createWebSearch({ agentSearch: true });
    await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
    clock += 60_000;
    await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
    assert.deepEqual(net.hosts(), ["html.duckduckgo.com", AGENT_HOST, AGENT_HOST]);
    clock += 600_000;
    await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
    assert.deepEqual(net.hosts().slice(3), ["html.duckduckgo.com", AGENT_HOST]);
    // Its own limit comes as an error inside an ordinary answer.
    clock += 1_000_000;
    const full = network({ [AGENT_HOST]: () => new Response(agentAnswer([], { isError: true })), "www.bing.com": new Response(bingPage(ABOUT_IT)) });
    await tool.run({ query: HEAT_PUMP }, on(full, () => clock));
    await tool.run({ query: HEAT_PUMP }, on(full, () => clock));
    assert.deepEqual(full.hosts(), ["html.duckduckgo.com", AGENT_HOST, "www.bing.com", "www.bing.com"]);
  } finally {
    searchTiming.restMs = 0;
  }
});

const WIKI = "en.wikipedia.org";
const wikiAnswer = (rows: [string, string][]) => Response.json({ query: { search: rows.map(([title, snippet]) => ({ title, snippet })) } });

test("E-1604: \"too many requests\" rests the agent search for as long as it says, or a minute; a closed door rests it for ten", async () => {
  searchTiming.restMs = 600_000;
  try {
    let clock = Date.now() + 10_000_000; // after every rest of the test above
    for (const [status, headers, stillRests, askedAgain] of [
      [429, {}, 55_000, 61_000],
      [429, { "retry-after": "20" }, 15_000, 21_000],
      [429, { "retry-after": "86400" }, 590_000, 601_000], // never longer than any other refusal
      [403, {}, 590_000, 601_000],
    ] as const) {
      let refusals = 1;
      const net = network({ [AGENT_HOST]: () => (refusals-- > 0 ? new Response("no", { status, headers }) : new Response(agentAnswer(AGENT_RESULTS))), "www.bing.com": () => new Response(bingPage(ABOUT_IT)) });
      const tool = createWebSearch({ agentSearch: true });
      const asked = () => net.hosts().filter((h) => h === AGENT_HOST).length;
      const refusedAt = clock;
      await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
      clock = refusedAt + stillRests;
      await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
      assert.equal(asked(), 1, `${status} ${JSON.stringify(headers)}: asked again too early`);
      clock = refusedAt + askedAgain;
      await tool.run({ query: HEAT_PUMP }, on(net, () => clock));
      assert.equal(asked(), 2, `${status} ${JSON.stringify(headers)}: not asked again`);
      clock += 1_000_000;
    }
  } finally {
    searchTiming.restMs = 0;
  }
});

test("E-1460: with no search engine left, Wikipedia's articles are given as what they are, and only those that fit", async () => {
  const net = network({ "www.bing.com": new Response(bingPage(ABOUT_ONE_WORD)), [WIKI]: wikiAnswer([["Heat pump", 'A <span class="searchmatch">heat</span> <span class="searchmatch">pump</span> uses a refrigeration cycle to warm a home.'], ["Val Kilmer", "He acted in <span>Heat</span>."]]) });
  const out = asOutput(await createWebSearch({ encyclopedia: true }).run({ query: `${HEAT_PUMP} site:energy.gov` }, on(net)));
  assert.deepEqual(out.urls, ["https://en.wikipedia.org/wiki/Heat_pump"]);
  assert.match(out.text, /1\. Heat pump\n {3}https:\/\/en\.wikipedia\.org\/wiki\/Heat_pump\n {3}A heat pump uses a refrigeration cycle/);
  assert.match(out.text, /only Wikipedia articles[\s\S]*no news, prices, shops or opening hours/);
  assert.doesNotMatch(net.calls.at(-1)!.url.searchParams.get("srsearch") ?? "", /site:/);
  const none = network({ [WIKI]: wikiAnswer([["Val Kilmer", "He acted in Heat."]]) });
  await assert.rejects(createWebSearch({ encyclopedia: true }).run({ query: HEAT_PUMP }, on(none)), /Web search is unavailable right now/);
});

// ---------------------------------------------------------------- E-1622: with DuckDuckGo refusing and Bing answering about one word, a job got no page of the web at all

const FREE = "mwmbl.org";
/** Its rows as it sends them: the words in pieces, the ones that were asked for in bold. */
const freeAnswer = (rows: [string, string, string][]) => {
  const pieces = (words: string) => words.split(/(heat pumps?)/i).filter(Boolean).map((value) => ({ value, is_bold: /heat pump/i.test(value) }));
  return Response.json(rows.map(([title, url, extract]) => ({ title: pieces(title), url, extract: pieces(extract), source: "mwmbl", engine: null })));
};
const FREE_ROWS: [string, string, string][] = [
  ["Heat pump water heaters", "http://www.example.com/water-heaters", "They take heat from the air of a home."],
  ["Heat (1995 film)", "https://film.example/heat", "A heist gone wrong."],
  ["How a heat pump works: the refrigeration cycle that heats a home", "https://science.example/cycle", "Cycle, compressor, heating."],
  ["Heat pump water heaters", "https://example.com/water-heaters", "The same page again."],
  ["not an address", "javascript:alert(1)", "heat pump"],
];

test("E-1622: when the big engines have nothing, a free one is asked: only what fits, the best first, links the server can open", async () => {
  const net = network({ "www.bing.com": new Response(bingPage(ABOUT_ONE_WORD)), [FREE]: () => freeAnswer(FREE_ROWS) });
  const out = asOutput(await webSearch.run({ query: `${HEAT_PUMP} site:energy.gov` }, on(net)));
  assert.deepEqual(out.urls, ["https://science.example/cycle", "https://www.example.com/water-heaters"]);
  assert.match(out.text, /^1\. How a heat pump works: the refrigeration cycle that heats a home\n {3}https:\/\/science\.example\/cycle\n {3}Cycle, compressor, heating\./);
  assert.match(out.text, /a small free one/);
  assert.deepEqual(net.hosts(), ["html.duckduckgo.com", "html.duckduckgo.com", "www.bing.com", FREE]);
  const asked = net.calls.at(-1)!;
  assert.equal(asked.url.searchParams.get("s"), "heat pump works refrigeration cycle home", "the words that count, no operators");
  assert.doesNotMatch(JSON.stringify(asked.init.headers), /Mozilla|cookie/i, "a program that says it is one");
  // The page with the name that was asked for goes before those that share more of the common words (seen live).
  const others = ["Arches", "Acadia", "Canyonlands"].map((p): [string, string, string] => [`${p} National Park entrance fee waivers`, `https://park.example/${p}`, "Each vehicle."]);
  const parks = network({ [FREE]: () => freeAnswer([...others, ["Yellowstone National Park: fees", "https://park.example/yell", "Open all year."]]) });
  assert.equal(asOutput(await webSearch.run({ query: "yellowstone national park entrance fee per vehicle" }, on(parks))).urls![0], "https://park.example/yell");
  const fits = network({ "www.bing.com": new Response(bingPage(ABOUT_IT)), [FREE]: () => freeAnswer(FREE_ROWS) });
  await webSearch.run({ query: HEAT_PUMP }, on(fits));
  assert.ok(!fits.hosts().includes(FREE), "not asked when Bing's page is about the question");
});

test("E-1622: with Wikipedia behind it, its best articles come along; a question that names somebody's number stays away from it", async () => {
  const wiki = wikiAnswer([["Heat pump", "A heat pump uses a refrigeration cycle to warm a home."]]);
  const net = network({ [FREE]: () => freeAnswer(FREE_ROWS), [WIKI]: wiki });
  const out = asOutput(await createWebSearch({ encyclopedia: true }).run({ query: HEAT_PUMP }, on(net)));
  assert.deepEqual(out.urls, ["https://science.example/cycle", "https://www.example.com/water-heaters", "https://en.wikipedia.org/wiki/Heat_pump"]);
  assert.doesNotMatch(out.text, /only Wikipedia/);
  const many = network({ [FREE]: () => freeAnswer(Array.from({ length: 9 }, (_, i) => [`Heat pump cycle ${i}`, `https://e${i}.example/`, "home"])), [WIKI]: wiki });
  const three = asOutput(await createWebSearch({ encyclopedia: true }).run({ query: HEAT_PUMP, maxResults: 3 }, on(many)));
  assert.deepEqual(three.urls, ["https://e0.example/", "https://e1.example/", "https://en.wikipedia.org/wiki/Heat_pump"]);
  const named = network({ [FREE]: () => freeAnswer(FREE_ROWS), [WIKI]: wiki });
  await createWebSearch({ encyclopedia: true }).run({ query: "heat pump refrigeration cycle call (555) 010-4477 1234" }, on(named));
  assert.ok(!named.hosts().includes(FREE));
});

test("E-1622: a refusal of the free engine lets it rest, and an answer that cannot be read counts as none", async () => {
  searchTiming.restMs = 600_000;
  try {
    const clock = Date.now() + 10_000_000, tool = createWebSearch({ encyclopedia: true });
    const wiki = wikiAnswer([["Heat pump", "A heat pump uses a refrigeration cycle to warm a home."]]);
    const full = network({ [FREE]: () => new Response("slow down", { status: 429 }), [WIKI]: wiki });
    for (let i = 0; i < 2; i++) assert.deepEqual(asOutput(await tool.run({ query: HEAT_PUMP }, on(full, () => clock))).urls, ["https://en.wikipedia.org/wiki/Heat_pump"]);
    assert.equal(full.hosts().filter((h) => h === FREE).length, 1);
    for (const [i, body] of ["<html>maintenance</html>", "{}", "[null, 1, {\"url\": \"https://a.example/\"}]", "[{\"url\": \"https://a.example/\", \"title\": \"heat pump\"}]"].entries()) {
      const odd = network({ [FREE]: () => new Response(body), [WIKI]: wiki });
      assert.deepEqual(asOutput(await tool.run({ query: HEAT_PUMP }, on(odd, () => clock + (i + 2) * 1_000_000))).urls, ["https://en.wikipedia.org/wiki/Heat_pump"], body);
      assert.ok(odd.hosts().includes(FREE));
    }
  } finally {
    searchTiming.restMs = 0;
  }
});

test("E-1460: IMPEX's own web_search has every source, and the server may reach them", async (t) => {
  const net = network({ [AGENT_HOST]: () => new Response(agentAnswer(AGENT_RESULTS), { headers: { "content-type": "text/event-stream" } }) });
  t.mock.method(globalThis, "fetch", net.fetch);
  const { app, gemini } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "web_search", input: { query: HEAT_PUMP } }] }, { reply: "Heat is taken from the outdoor air (energy.gov)." }] });
  await app.orchestrator.handle(app.orchestrator.createSession(), "Search the web: how does a heat pump heat a home?", { approve: async () => false });
  assert.ok(net.hosts().includes(AGENT_HOST), net.hosts().join(", "));
  assert.ok(JSON.stringify(gemini.calls[1]!.messages).includes("energy.gov/energysaver/air-source-heat-pumps"), "the results reached the model");
  const unit = fs.readFileSync(path.resolve(import.meta.dirname, "../../deploy/impex-egress.service"), "utf8");
  const allowed = /^Environment=IMPEX_EGRESS_ALLOW=(\S+)/m.exec(unit)![1]!.split(",");
  for (const host of [AGENT_HOST, FREE, WIKI]) assert.ok(allowed.includes(host), host);
});
