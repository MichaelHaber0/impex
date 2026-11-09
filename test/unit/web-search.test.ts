import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDuckDuckGo, webSearch } from "../../src/tools/builtin/web-search.ts";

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
  assert.equal(out, "1. Node.js — Node v24.0.0 (Current)\n   https://nodejs.org/en/blog/release/v24.0.0\n   2025-05-06, Version 24.0.0 (Current). We're excited to announce the release.");
});

test("web_search reports no results and HTTP errors clearly", async () => {
  const empty = await webSearch.run({ query: "zzzz" }, ctx("<html></html>"));
  assert.match(typeof empty === "string" ? empty : empty.text, /No results/);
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
