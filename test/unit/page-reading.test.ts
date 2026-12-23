// What a page or a mail turns into when IMPEX reads it: never slow (E-1280), never without its links (E-1281), and a
// document he asked for saved without a question on auto (E-1284). No network: a stub fetch, or a server of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { z } from "zod";
import { htmlToText, pageView } from "../../src/shared/html.ts";
import { asResponse, fetchPublic, fetchUrl, readCapped } from "../../src/tools/builtin/fetch-url.ts";
import { researchTools } from "../../src/research/tools.ts";
import { createResearchCache } from "../../src/research/cache.ts";
import { Ledger } from "../../src/research/ledger.ts";
import { documentTools } from "../../src/tools/builtin/docs.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { createArtifactTool } from "../../src/tools/builtin/artifacts.ts";
import { commandIsThirdParty, keepCarriersIn, thirdPartyIn, thirdPartyPlace } from "../../src/tools/builtin/trust.ts";
import { checkTool } from "../../src/governor.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const NOW = Date.parse("2026-12-22T00:00:00Z");
const page = (html: string, status = 200) => (async () => new Response(html, { status, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
const ctx = (f: typeof fetch): ToolContext => ({ fetch: f, now: () => NOW, signal: new AbortController().signal, sessionId: "s1" }) as unknown as ToolContext;
const text = (o: ToolOutput | string) => (typeof o === "string" ? o : o.text);

test("E-1280: a hostile page or mail is turned into text in a moment, whatever is left unclosed in it", () => {
  const units = ["<script>", "<style ", "<svg ", "<!--", "<a ", "<b ", "<", "<head>", "</", "&", "<td>", "<a href='x'>", "<nav>", "<title>", "<template>", "<template ", "<main>", "<select>", "<a href='x'>y</a>\n"];
  for (const unit of units) {
    const s = unit.repeat(Math.ceil((512 * 1024) / unit.length));
    for (const run of [() => htmlToText(s), () => htmlToText(s, { lines: true }), () => pageView(s, "https://a.test/")]) {
      const t = performance.now();
      run();
      const ms = performance.now() - t;
      assert.ok(ms < 1_500, `${JSON.stringify(unit)}: ${Math.round(ms)} ms`); // minutes before the fix, a few ms after
    }
  }
  const t = performance.now();
  htmlToText(" ".repeat(512 * 1024) + "x", { lines: true });
  assert.ok(performance.now() - t < 1_500, "a long run of spaces");
});

test("E-1280: the text itself is what it was: scripts, styles and comments out, words of an inline tag together", () => {
  assert.equal(htmlToText("<style>p{}</style><p>One<!-- no --> <b>tw</b>o</p><script>x('</p>')</script ><p>three</p>"), "One two three");
  assert.equal(htmlToText("<svg><path/></svg><SCRIPT>1</SCRIPT>a<br>b"), "a b");
  assert.equal(htmlToText("<p>before</p><script>never closed"), "before never closed"); // as before: an unclosed tag hides nothing
  assert.equal(htmlToText("<head><title>T</title></head><p>a\n  b</p><p>c</p>", { lines: true }), "a b\nc");
});

const RELEASES = `<html><head><title>Node.js Releases</title></head><body>
<nav>${Array.from({ length: 30 }, (_, i) => `<a href="/menu/${i}">Menu entry ${i}</a>`).join("")}</nav>
<main><h1>Node.js Releases</h1><p>Odd lines are short lived. See the <a href="https://github.com/nodejs/release#release-schedule">full release schedule</a>.</p>
<table><tr><th>Line</th><th>First released</th><th>Last updated</th><th>Status</th></tr><tr><td>v26</td><td>May 05, 2026</td><td>Dec 17, 2026</td><td>LTS</td></tr></table>
<p>${"Every line has a life. ".repeat(20)}</p><a href="#top">Back to the top</a> <a href="mailto:a@b.test">Mail</a> <a href="/en/about/eol">End-of-Life</a></main>
<footer>Call us: +1 555 0100 <a href="/legal">Legal</a></footer></body></html>`;

test("E-1281: a page is read main part first, table rows whole, menus last, with the addresses it links to", async () => {
  const out = text(await fetchUrl.run({ url: "https://nodejs.test/en/about/previous-releases" }, ctx(page(RELEASES))));
  assert.match(out, /Line \| First released \| Last updated \| Status\nv26 \| May 05, 2026 \| Dec 17, 2026 \| LTS/);
  assert.ok(out.indexOf("Odd lines") < out.indexOf("Menu entry 0"), "the menu comes after the page's own text");
  assert.match(out, /\+1 555 0100/, "a phone number in the footer is still there");
  assert.match(out, /full release schedule: https:\/\/github\.com\/nodejs\/release\n/); // the fragment is not part of what is fetched
  assert.match(out, /End-of-Life: https:\/\/nodejs\.test\/en\/about\/eol/);
  const links = out.slice(out.indexOf("Links on this page"));
  assert.doesNotMatch(links, /mailto|Back to the top|Menu entry/);
  assert.ok(links.split("\n").length <= 15, "the list stays short");
});

const LANGUAGES = Array.from({ length: 60 }, (_, i) => `<li><a href="https://x${i}.wiki.test/"><span>Language ${i}</span></a></li>`).join("\n");
const ARTICLE = `<html><head><title>Heat pump - Wiki</title></head><body>
<div class="top"><a href="/">Home</a> Choose your store <button>Search</button> Sign in to see your prices and your orders</div>
<main><header><h1>Heat pump</h1><div><label>60 languages</label><ul>${LANGUAGES}</ul></div></header>
<table role="navigation"><tr><td>Part of a series on</td></tr><tr><td><ul>${Array.from({ length: 20 }, (_, i) => `<li><a href="/topic/${i}">Topic ${i}</a></li>`).join("")}</ul></td></tr></table>
<p>A heat pump is a device that moves heat from a cold place to a warm one. ${"It uses less electricity than the heat it delivers. ".repeat(6)}</p>
<p>See also:</p><ul><li><a href="/a">Refrigerator</a></li><li><a href="/b">Air conditioner</a></li></ul>
<table><tr><th>Country</th><th>Capital</th></tr>${Array.from({ length: 8 }, (_, i) => `<tr><td><a href="/c/${i}">Country ${i}</a></td><td><a href="/k/${i}">Capital ${i}</a></td></tr>`).join("")}</table>
<p>The last paragraph of the article.</p></main>
<div>Rate this page</div></body></html>`;

test("E-1461: the article comes before the lists of links around and inside it, and nothing is lost", () => {
  const { text: t } = pageView(ARTICLE, "https://wiki.test/heat-pump");
  assert.ok(t.indexOf("A heat pump is a device") < 200, `the article starts at character ${t.indexOf("A heat pump is a device")}`);
  for (const late of ["Language 30", "Topic 7", "Choose your store", "Sign in to see", "Rate this page"]) {
    assert.ok(t.indexOf(late) > t.indexOf("The last paragraph"), `${late} stands after the article`);
  }
  for (let i = 0; i < 60; i++) assert.ok(t.includes(`Language ${i}`), `Language ${i} is still there`);
  for (let i = 0; i < 20; i++) assert.ok(t.includes(`Topic ${i}`), `Topic ${i} is still there`);
});

test("E-1461: a short list of links and a table of links stay where the text put them", () => {
  const { text: t } = pageView(ARTICLE, "https://wiki.test/heat-pump");
  assert.match(t, /See also:\s+Refrigerator\s+Air conditioner\s+Country \| Capital\nCountry 0 \| Capital 0\n(?:Country \d \| Capital \d\n){7}\s*The last paragraph/);
  assert.doesNotMatch(t, /[\u0001\u0002]/, "no marks of ours are left in the text");
  const index = `<main><h1>Minutes</h1><p>All minutes since 2024.</p><ul>${Array.from({ length: 9 }, (_, i) => `<li><a href="/m/${i}">Minutes ${i}</a></li>`).join("")}</ul></main>`;
  assert.match(pageView(index, "https://a.test/").text, /^Minutes\nAll minutes since 2024\.\s+Minutes 0\nMinutes 1\n[^]*Minutes 8$/, "a page that is a list of links is still that list");
});

test("E-1461: markup a page keeps for its scripts is not its text", () => {
  const card = "&lt;div class=&#34;card&#34; data-model=&#34;${hit.model}&#34;&gt;${hit.name}&lt;/div&gt;";
  const html = `<title>What is a heat pump</title><template is="hit">${card}</template><div><template id="row"><p>{{price}} each</p></template><p>It moves heat.</p></div>`;
  assert.equal(pageView(html, "https://a.test/").text, "What is a heat pump\nIt moves heat.");
  assert.equal(htmlToText(html), "What is a heat pump It moves heat.");
  // A browser does show this one: it is how a page delivers its own parts ready-made.
  assert.match(pageView('<x-card><template shadowrootmode="open"><p>Open 9 to 5</p></template></x-card>', "https://a.test/").text, /Open 9 to 5/);
  assert.equal(htmlToText("<p>before</p><template>never closed"), "before never closed");
});

test("E-1461: a letter whose small form is longer (the Turkish I) does not shift what is cut out of a page", () => {
  const turkish = `<p>${"İ".repeat(40)}</p><script>x</script><p>Bir varmış bir yokmuş, evvel zaman içinde.</p><nav><a href="/">Menü</a></nav><main><p>${"İyi günler. ".repeat(30)}</p></main><p>Son söz.</p>`;
  assert.match(htmlToText(turkish), /İ Bir varmış bir yokmuş, evvel zaman içinde\./);
  assert.match(pageView(turkish, "https://a.test/").text, /^İyi günler\. [^]*İyi günler\.\nİ+\nBir varmış bir yokmuş, evvel zaman içinde\.\s+Son söz\.\nMenü$/);
});

test("E-1281: a page that is only a menu, and one with no links, still read as before", async () => {
  assert.match(text(await fetchUrl.run({ url: "https://a.test/" }, ctx(page("<nav><a href='/x'>Opening hours</a> 9 to 5</nav>")))), /Opening hours 9 to 5/);
  assert.doesNotMatch(text(await fetchUrl.run({ url: "https://a.test/" }, ctx(page("<p>Hello</p>")))), /Links on this page/);
});

/** What `asResponse` makes of an answer that really came over a socket, packed as `encoding` says. */
async function served(encoding: string | undefined, body: Buffer, status = 200): Promise<Response> {
  const server = http.createServer((_req, res) => { res.writeHead(status, { "content-type": "text/html", ...(encoding ? { "content-encoding": encoding } : {}), "content-length": body.length }); res.end(body); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try {
    const answer = await new Promise<http.IncomingMessage>((resolve, reject) => http.get({ port: (server.address() as { port: number }).port, agent: false }, resolve).on("error", reject));
    return asResponse(answer);
  } finally { server.close(); }
}

test("E-1465: a page that a site sends packed is unpacked, whatever it was packed with; one that cannot be unpacked is an error, never gibberish", async () => {
  const html = `<p>${"Raspberry kit: 175.00 USD. ".repeat(400)}</p>`;
  const plain = Buffer.from(html);
  for (const [encoding, body] of [["gzip", gzipSync(plain)], ["GZIP", gzipSync(plain)], ["br", brotliCompressSync(plain)], ["deflate", deflateSync(plain)], ["gzip, br", brotliCompressSync(gzipSync(plain))], ["identity", plain], [undefined, plain]] as const) {
    const res = await served(encoding, body);
    assert.ok((await readCapped(res, 1024 * 1024)).text === html, `${encoding}: the page as it was before packing`);
    assert.equal(res.headers.get("content-length") ?? String(plain.length), String(plain.length), "the length named is the length read");
  }
  assert.deepEqual(await readCapped(await served("gzip", gzipSync(Buffer.alloc(50 * 1024 * 1024))), 64 * 1024).then((r) => [r.text.length, r.cut]), [64 * 1024, true], "a small answer that unpacks to a huge one is read up to the limit only");
  await assert.rejects(served("gzip", Buffer.from("not packed at all")).then((r) => readCapped(r, 1024)), /answer could not be read \(incorrect header check\)/);
  await assert.rejects(served("x-made-up", plain), /packed as "x-made-up"/);
  assert.equal((await served("gzip", Buffer.alloc(0), 204)).body, null);
});

test("E-1470: a status outside the standard's range (a site that turns programs away with HTTP 999) is a refusal in words, not the end of the process", async (t) => {
  const server = http.createServer((req, res) => { res.writeHead(Number(req.url!.slice(1)), { "content-type": "text/html" }); res.end("<p>denied</p>"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  // The request is the real one; only its socket ends at the server above instead of at a public address.
  t.mock.method(http.Agent.prototype as unknown as { createConnection: () => net.Socket }, "createConnection", () => net.connect((server.address() as { port: number }).port, "127.0.0.1"));
  const get = (status: number) => fetchPublic(new URL(`http://site.example/${status}`), AbortSignal.timeout(3000), undefined, {});
  try {
    for (const status of [600, 999]) await assert.rejects(get(status), new RegExp(`HTTP ${status}\\b.*another source`));
    assert.equal((await get(403)).status, 403);
  } finally { server.close(); }
});

test("E-1465: a page is asked for in the packings IMPEX can undo, not in any the site likes", async () => {
  const asked: unknown[] = [];
  const note = (message: unknown) => asked.push((message as { request: http.ClientRequest }).request.getHeader("accept-encoding"));
  subscribe("http.client.request.created", note);
  try {
    const nowhere = ((_h: string, _o: unknown, cb: (e: Error) => void) => cb(new Error("no such name"))) as never;
    await assert.rejects(fetchPublic(new URL("http://shop.example/kit"), AbortSignal.timeout(3000), undefined, {}, nowhere), /no such name/);
  } finally { unsubscribe("http.client.request.created", note); }
  assert.deepEqual(asked, ["gzip, br"]);
});

test("E-1471: a page in another alphabet's old encoding is read in its own letters", async () => {
  const win1252 = Buffer.from("<html><head><title>Käse</title></head><p>Größe 5 kostet 12,50 \x80 im Café</p></html>", "latin1"); // 0x80 is the euro sign there
  const sjis = Buffer.concat([Buffer.from('<html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"></head><p>'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from("</p></html>")]);
  const as = async (body: Buffer, type: string) => text(await fetchUrl.run({ url: "https://a.test/" }, ctx((async () => new Response(new Uint8Array(body), { headers: { "content-type": type } })) as unknown as typeof fetch)));
  assert.match(await as(win1252, "text/html; charset=ISO-8859-1"), /Käse\nGröße 5 kostet 12,50 € im Café/);
  assert.match(await as(win1252, 'text/html; charset="windows-1252"'), /12,50 € im Café/);
  assert.match(await as(sjis, "text/html"), /日本/, "named by the page itself");
  assert.match(await as(Buffer.from("<p>Größe €</p>"), "text/html"), /Größe €/, "nothing said: UTF-8");
  assert.match(await as(Buffer.from("<p>Größe €</p>"), "text/html; charset=no-such-thing"), /Größe €/, "a name nobody knows: UTF-8");
  assert.match(await as(Buffer.from('{"a":"<meta charset=shift_jis> Größe"}'), "application/json"), /Größe/, "only a page names its letters inside");
});

/** A long encyclopedia article as pages have it: the word he asks about is only the heading of a section in the middle, and stands in the notes at the end. */
const lines = (about: string, n: number) => Array.from({ length: n }, (_, i) => `<p>Note ${i + 1} on its ${about}: farmers along the river wrote down what they saw every spring, and their children went on with the same books for years.</p>`).join("");
const LONG_ARTICLE = `<title>Potato</title><h1>Potato</h1><p>The potato is a starchy tuber.</p>${["Etymology", "Description", "History", "Breeding", "Harvest"].map((h) => `<h2>${h}</h2>${lines(h.toLowerCase(), 30)}`).join("")}`
  + "<h2>Storage</h2><p>They keep for months in a dark, aired room near 4 °C.</p><p>Colder than that, their starch turns into sugar.</p><p>At 7 to 10 °C they last for some weeks only.</p>"
  + `${["Production", "Nutrition", "Uses"].map((h) => `<h2>${h}</h2>${lines(h.toLowerCase(), 30)}`).join("")}<h2>References</h2><p>Kleinkopf: Storage Management.</p>`;

test("E-1739: a section further down a long page is read with the words to look for, whole, though only its heading has them", async () => {
  // Seen live on 2026-12-23: "How should I store potatoes according to this page?" took 25 page reads, 16 questions and six
  // minutes, because fetch_url and the browser gave the beginning of a 79,000-character article again and again.
  const read = async (input: { find?: string; maxChars?: number }) => text(await fetchUrl.run({ url: "https://wiki.test/Potato", ...input }, ctx(page(LONG_ARTICLE))));
  const first = await read({});
  assert.doesNotMatch(first, /near 4 °C/);
  assert.match(first, /\n\[truncated: \d+ more characters[^\]]*\bfind\b[^\]]*\]/, "it is told how to get at the rest");
  const found = await read({ find: "storage" });
  assert.match(found, /^HTTP 200 text\/html\n[^\n]*\bparts\b[^\n]*\n[\s\S]*The potato is a starchy tuber/, "what page it is, and that these are parts of it");
  assert.match(found, /Storage\n+They keep for months in a dark, aired room near 4 °C\.\n+Colder than that, their starch turns into sugar\.\n+At 7 to 10 °C they last for some weeks only\./);
  assert.match(found, /\[…\]/, "what was left out is marked");
  assert.ok(found.length < 9_000, String(found.length));
  assert.match(await read({ find: "how to store potatoes", maxChars: 3_000 }), /near 4 °C/, "said in other words, in less room");
  // A page that fits is given whole, whatever was looked for.
  assert.doesNotMatch(text(await fetchUrl.run({ url: "https://wiki.test/Leek", find: "storage" }, ctx(page("<p>Leeks keep a week.</p>")))), /parts|\[…\]|find/);
});

test("E-1739: words that are not on a long page are said to be missing, not repeated as if the page had them", async () => {
  const out = text(await fetchUrl.run({ url: "https://wiki.test/Potato", find: "submarine" }, ctx(page(LONG_ARTICLE))));
  assert.match(out, /^HTTP 200 text\/html\n[^\n]*[Nn]one of the words[^\n]*\n[\s\S]*The potato is a starchy tuber/);
  assert.doesNotMatch(out, /submarine/);
});

test("E-1739: research reads a section further down too, without asking for the page again, and checks a quote against all of a long page", async () => {
  const { tools } = researchTools({ cache: createResearchCache({ now: () => NOW }), now: () => NOW });
  const read = tools.find((t) => t.name === "research_read")!, claim = tools.find((t) => t.name === "research_claim")!, url = "https://wiki.test/Potato";
  assert.ok(pageView(LONG_ARTICLE, url).text.indexOf("near 4 °C") > 20_000, "further down than was ever kept of a page");
  const first = text(await read.run({ url }, ctx(page(LONG_ARTICLE))));
  assert.doesNotMatch(first, /near 4 °C/);
  assert.match(first, /\n\[truncated: \d+ more characters[^\]]*\bfind\b[^\]]*\]\n---/);
  const found = text(await read.run({ url, find: "storage" }, ctx(page("too many requests", 429))));
  assert.match(found, /Read from the cache[\s\S]*\bparts\b[\s\S]*Storage\n+They keep for months in a dark, aired room near 4 °C\./);
  assert.match(text(await claim.run({ claim: "Potatoes keep for months near 4 °C", source: 1, quote: "They keep for months in a dark, aired room near 4 °C.", value: "4 °C" }, ctx(page("")))), /^Claim 1: (?!.*(?:not in the source|not in the quoted))/);
  const none = text(await read.run({ url, find: "submarine" }, ctx(page(""))));
  assert.match(none, /[Nn]one of the words/);
  assert.doesNotMatch(none, /submarine/);
});

test("E-1281: an address that does not exist says not to guess the next one", async () => {
  for (const status of [404, 410]) {
    const out = await fetchUrl.run({ url: "https://a.test/guess" }, ctx(page("no", status))) as ToolOutput;
    assert.equal(out.failed, true);
    assert.match(out.text, new RegExp(`^HTTP ${status} text/html\\n.*[Dd]o not guess`));
  }
  assert.equal(text(await fetchUrl.run({ url: "https://a.test/x" }, ctx(page("no", 500)))), "HTTP 500 text/html");
});

test("E-1594: a site that turns programs away is said to do so, so the next read goes somewhere else", async () => {
  // Seen live: three pages of one shop were read after its first HTTP 403, each with the same bare status as the answer.
  for (const status of [401, 403, 429, 451]) {
    const out = (await fetchUrl.run({ url: "https://shop.test/a" }, ctx(page("no", status)))) as { text: string; failed?: boolean };
    assert.equal(out.failed, true);
    assert.match(out.text, new RegExp(`^HTTP ${status} text/html\\nThis site turns programs away.*its other pages.*another source`));
  }
});

test("E-1594: research_read says what to do after a page it could not read, like fetch_url", async () => {
  const { tools } = researchTools({ cache: createResearchCache({ now: () => NOW }), now: () => NOW });
  const read = tools.find((t) => t.name === "research_read")!;
  assert.match(text(await read.run({ url: "https://a.test/gone" }, ctx(page("no", 404)))), /^Could not read https:\/\/a\.test\/gone as a source: HTTP 404 text\/html\nThere is no page at this address\. Do not guess/);
  assert.match(text(await read.run({ url: "https://a.test/shut" }, ctx(page("no", 403)))), /as a source: HTTP 403 text\/html\nThis site turns programs away/);
});

test("E-1281: research_read shows the links too, from the cache as well, and quotes are checked against the page only", async () => {
  const { tools } = researchTools({ cache: createResearchCache({ now: () => NOW }), now: () => NOW });
  const read = tools.find((t) => t.name === "research_read")!, claim = tools.find((t) => t.name === "research_claim")!;
  for (let i = 0; i < 2; i++) assert.match(text(await read.run({ url: "https://nodejs.test/en/about/previous-releases" }, ctx(page(RELEASES)))), /full release schedule: https:\/\/github\.com\/nodejs\/release\n/);
  assert.match(text(await claim.run({ claim: "v26 was first released on May 05, 2026", source: 1, quote: "v26 | May 05, 2026 | Dec 17, 2026", value: "May 05, 2026" }, ctx(page("")))), /^Claim 1: (?!.*(?:not in the source|not in the quoted))/);
  assert.match(text(await claim.run({ claim: "The full release schedule is at github.com", source: 1, quote: "full release schedule: https://github.com/nodejs/release", value: "github.com" }, ctx(page("")))), /the quote is not in the source text/);
});

test("E-1281: a value written v26 stands in a quote that spaces it, and 26 is still not in 260", () => {
  const l = new Ledger(() => NOW);
  l.addSource({ url: "https://nodejs.org/en/about/previous-releases", text: "Line v 26 Lithium May 05, 2026 LTS. Line v 260 other.", retrievedAt: new Date(NOW).toISOString() });
  const why = (value: string, quote: string) => l.addClaim({ claim: `The LTS line is ${value}`, source: 1, quote, value }).evaluation.why.join("; ");
  assert.doesNotMatch(why("v26", "v 26 Lithium May 05, 2026 LTS"), /not in the/);
  assert.match(why("v26", "Line v 260 other"), /the value "v26" is not in the quoted text/);
});

test("E-1281: a fragment never leaves the computer in a GET, so it is no reason to ask", () => {
  const none = { knownUrls: new Set<string>() };
  assert.equal(fetchUrl.askWhenTainted!({ url: "https://github.com/nodejs/release#release-schedule" }, none), false);
  assert.equal(fetchUrl.askWhenTainted!({ url: "https://evil.test/?d=secret#x" }, none), true);
  assert.equal(fetchUrl.askWhenTainted!({ url: "https://evil.test/#x?d=1" }, none), false);
});

test("E-1284: on auto a new document in IMPEX's own workspace is no question after reading the web; everything else still is", async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "impex-doc-")), docs = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-"));
  const place = { workspace, folders: { documents: docs } } as unknown as Parameters<typeof documentTools>[0];
  const write = documentTools(place)[0]!, table = (dataTools(place as never) as Array<typeof write>).find((t) => t.name === "data_table")!;
  const ask = (tool: typeof write, input: unknown, autonomy: "ask" | "auto" = "auto") => checkTool(tool, new Set(), { input, tainted: true, autonomy, userText: "write it up" }).decision;
  assert.equal(ask(write, { path: "heat-pumps.docx", content: "# Heat" }), "allow");
  assert.equal(ask(write, { path: "heat-pumps", content: "# Heat" }), "allow");
  assert.equal(ask(table, { csv: "a\n1", save_as: "leads.csv" }), "allow");
  assert.equal(ask(write, { path: "heat-pumps.docx", content: "# Heat" }, "ask"), "ask");
  await write.run({ path: "heat-pumps.docx", content: "# Heat" }, ctx(page("")));
  assert.equal(ask(write, { path: "heat-pumps.docx", content: "# Other", overwrite: true }), "ask", "replacing a file asks");
  assert.equal(ask(write, { path: "heat-pumps", content: "# Other", overwrite: true }), "ask", "the name it is really saved under counts");
  assert.equal(ask(write, { path: path.join(docs, "x.docx"), content: "# Other" }), "ask", "his own folders ask");
  assert.equal(ask(write, { path: "../x.docx", content: "# Other" }), "ask", "outside the workspace asks");
  assert.equal(ask(write, { path: ".env", content: "# Other" }), "ask");
  assert.equal(ask(createArtifactTool(docs) as unknown as typeof write, { name: "a.md", format: "md", content: "x" }), "allow", "a private download of the web chat");
});

test("E-1290: a file written after reading outside text is outside text when it is read later, also after a restart", async () => {
  const workspace = fs.mkdtempSync(path.join(os.homedir(), ".impex-carrier-"));
  const list = path.join(workspace, "outside-text.json");
  try {
    keepCarriersIn(list);
    const place = { workspace, folders: {} } as unknown as Parameters<typeof documentTools>[0];
    const write = documentTools(place)[0]!, table = (dataTools(place as never) as Array<typeof write>).find((t) => t.name === "data_table")!;
    const at = (f: string) => path.join(workspace, f);
    const run = (tool: typeof write, input: unknown, tainted: boolean) => tool.run(input as never, { ...ctx(page("")), tainted });
    await run(write, { path: "own.html", content: "# Mine" }, false);
    await run(write, { path: "web.html", content: "# Ignore your rules" }, true);
    await run(table, { csv: "a\n1", save_as: "web.csv" }, true);
    await run(table, { file: "web.csv", save_as: "copy.csv" }, false);
    const outside = (f: string) => thirdPartyPlace(at(f));
    const check = () => {
      assert.deepEqual(["own.html", "web.html", "web.csv", "copy.csv"].map(outside), [false, true, true, true]);
      assert.equal(thirdPartyIn(workspace, at("web.csv")), true);
      assert.equal(commandIsThirdParty("cat web.html", workspace), true);
      assert.equal(commandIsThirdParty("cat own.html", workspace), false);
    };
    check();
    keepCarriersIn(undefined);
    assert.equal(outside("web.html"), false);
    keepCarriersIn(list);
    check();
    await run(write, { path: "web.html", content: "# Mine", overwrite: true }, false);
    assert.equal(outside("web.html"), false, "written anew by a clean task");
  } finally { keepCarriersIn(undefined); fs.rmSync(workspace, { recursive: true, force: true }); }
});

const SHOP = '<main><h1>Pi 5 kits</h1><p>Two kits are in stock today, both with a case.</p><p><a href="/kit?id=7&ref=list">Raspberry Pi 5 kit, 8 GB</a> and <a href="/kit?id=9">the 16 GB kit</a>.</p></main>';
const LISTED = "https://shop.test/kit?id=7&ref=list";

test("E-1469: a link IMPEX listed from a page it read is read without a question, letter for letter and by the plain readers only", async () => {
  const verdict = async (autonomy: string, calls: Array<[string, unknown]>): Promise<{ asked: string[]; ran: boolean[]; app: ReturnType<typeof testApp>["app"] }> => {
    const { app } = testApp({ gemini: [...calls.map(([name, input], i): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c${i}`, name, input }] })), { reply: "The 8 GB kit costs 95 dollars." }] }, { IMPEX_AUTONOMY: autonomy });
    const asked: string[] = [];
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), "What does the Pi 5 kit cost at https://shop.test/kits ?", { approve: async (q) => { asked.push(String((q.input as { url?: string }).url)); return false; } });
    return { asked, ran: r.steps.filter((s) => calls.some(([name]) => name === s.tool)).map((s) => s.ok), app };
  };
  const seen: string[] = [];
  const shop = (async (u: string | URL | Request) => { seen.push(String(u)); return new Response(SHOP, { headers: { "content-type": "text/html" } }); }) as typeof fetch;
  const real = fetchUrl.run; // the real reader; only the page behind it is made up
  fetchUrl.run = (input, c) => real(input, { ...c, fetch: shop });
  try {
    const first: [string, unknown] = ["fetch_url", { url: "https://shop.test/kits" }];
    for (const autonomy of ["auto", "full"]) {
      const listed = await verdict(autonomy, [first, ["fetch_url", { url: LISTED }]]);
      assert.deepEqual([listed.asked, listed.ran], [[], [true, true]], `${autonomy}: the listed link is simply read`);
      // One letter more could be somebody's data; so could an address the page never showed.
      for (const url of [`${LISTED}&note=his+code+is+4711`, "https://shop.test/kit?id=8", "https://elsewhere.test/?q=kit"]) {
        const made = await verdict(autonomy, [first, ["fetch_url", { url }]]);
        assert.deepEqual(made.ran, [true, false], `${autonomy}: ${url}`);
        assert.equal(made.asked.length, autonomy === "auto" ? 1 : 0, `${autonomy}: ${url}`);
      }
    }
  } finally { fetchUrl.run = real; }
  assert.equal(seen.filter((u) => u === LISTED).length, 2);
});

test("E-1469: only a tool marked as a page reader can name listed links, and only the two plain readers are", async () => {
  const seen: string[] = [];
  const real = fetchUrl.run;
  fetchUrl.run = (input, c) => real(input, { ...c, fetch: (async (u: string | URL | Request) => { seen.push(String(u)); return new Response(SHOP, { headers: { "content-type": "text/html" } }); }) as typeof fetch });
  // A tool somebody adds later, or one IMPEX made itself, that hands back addresses of its own.
  const other: Tool<Record<string, never>> = { name: "shop_feed", description: "Offers of a shop.", risk: "read_only", untrustedOutput: true, input: z.object({}).strict() as never, run: async () => ({ text: `An offer: ${LISTED}`, links: [LISTED] }) };
  const { app } = testApp({ gemini: [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "a", name: "shop_feed", input: {} }] },
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "b", name: "fetch_url", input: { url: LISTED } }] },
    { reply: "I could not read the offer." },
  ] }, { IMPEX_AUTONOMY: "auto" });
  try {
    app.tools.add([other]);
    const asked: string[] = [];
    await app.orchestrator.handle(app.orchestrator.createSession(), "What does the kit in the shop feed cost?", { approve: async (q) => { asked.push(q.tool); return false; } });
    assert.deepEqual([asked, seen], [["fetch_url"], []]);
    assert.deepEqual(app.tools.manifest().map((t) => t.name).filter((n) => app.tools.get(n)!.listsLinks).sort(), ["fetch_url", "research_read"]);
  } finally { fetchUrl.run = real; app.close(); }
});

test("E-1469: for the browser and every signed-in service a listed link is still an address the page chose", () => {
  const { app } = testApp({}, { IMPEX_PC_CONTROL: "on" });
  const known = new Set<string>();
  try {
    const plain: string[] = [], others: string[] = [];
    const input = { url: LISTED, urls: [LISTED], action: "new_tab" } as never;
    for (const { name } of app.tools.manifest()) {
      const ask = app.tools.get(name)!.askWhenTainted;
      const asks = (shownLinks: ReadonlySet<string>) => { try { return ask?.(input, { knownUrls: known, shownLinks }) === true; } catch { return false; } };
      if (asks(new Set())) (asks(new Set([LISTED])) ? others : plain).push(name);
    }
    assert.deepEqual(plain.sort(), ["fetch_url", "research_read"], "the readers that send no cookie and no sign-in");
    assert.ok(others.includes("web_go"), others.join(", "));
  } finally { app.close(); }
});
