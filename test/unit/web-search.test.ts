import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBing, parseDuckDuckGo, searchTiming, webSearch } from "../../src/tools/builtin/web-search.ts";

searchTiming.gapMs = 0;
searchTiming.retryDelayMs = 0;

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
  assert.equal(seen.length, 3);
  assert.match(seen[2]!, /^https:\/\/www\.bing\.com\/search\?q=x/);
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
