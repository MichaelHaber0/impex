// E-736: site_image, free pictures from Wikimedia Commons at $0. Every test uses a stub fetch: no test reaches the
// network. The Commons answer is a hand-written fixture in the API's shape (test/fixtures/site-commons/), not a recording.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { classifyLicence, creditsOf, fetchAllowed, parseCredits, sealEvidence, sealProblems, sniffImage, type Credit } from "../../src/sitebuilder/images.ts";
import { fewerWords } from "../../src/sitebuilder/picture-words.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { startPreview } from "../../src/sitebuilder/serve.ts";
import { specSchema } from "../../src/sitebuilder/spec.ts";
import { SITE_GROUP, siteTools } from "../../src/sitebuilder/tools.ts";
import { checkTool } from "../../src/governor.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { bistro } from "../fixtures/site-specs.ts";

const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-img-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const SEARCH = fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "site-commons", "search-answer.json"), "utf8");
const NOW = new Date("2026-12-13T12:00:00Z");

/** A real, valid PNG of one colour (the browser can show it). */
function png(w: number, h: number, rgb = [200, 140, 60]): Buffer {
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "latin1"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

interface Call { url: string; init: RequestInit | undefined }
/** A stub fetch: answers by URL from a table; records every call. */
function stub(table: Record<string, (url: string) => Response>): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    for (const [k, fn] of Object.entries(table)) if (url.startsWith(k)) return fn(url);
    return new Response("not in the stub", { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch: f, calls };
}
const API = "https://commons.wikimedia.org/w/api.php";
const RYE = "https://upload.wikimedia.org/wikipedia/commons/thumb/b/b2/Rye_sourdough_loaf.jpg/1200px-Rye_sourdough_loaf.jpg";
const PD = "https://upload.wikimedia.org/wikipedia/commons/thumb/e/e5/Baguettes_pd.jpg/1200px-Baguettes_pd.jpg";
const json = (s: string) => () => new Response(s, { status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
const image = (b: Buffer, type = "image/png") => () => new Response(new Uint8Array(b), { status: 200, headers: { "content-type": type, "content-length": String(b.length) } });

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const waits: number[] = [];
  const tools = siteTools({ store, tenant: "owner", now: () => NOW, pause: async (ms) => { waits.push(ms); } });
  const byName = new Map(tools.map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>, fetchFn?: typeof globalThis.fetch): Promise<ToolOutput> => {
    const tool = byName.get(name)! as Tool<unknown>;
    const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: fetchFn ?? ((() => { throw new Error("no network in unit tests"); }) as never) };
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { store, tools, call, waits };
}
async function siteWs(k: ReturnType<typeof kit>) {
  const built = await k.call("site_build", { spec: bistro() });
  const wid = /w-[a-z0-9]{12}/.exec(built.text)![0];
  return { wid, ws: k.store.forTenant("owner").get(wid)! };
}

// ---------------------------------------------------------------- licences and bytes

test("E-736: only licences that allow reuse on a business site are taken; NC, ND, unknown, missing and non-free are refused", () => {
  const ok = (m: Parameters<typeof classifyLicence>[0]) => { const r = classifyLicence(m); return "licence" in r ? r.licence : `refused: ${r.refused}`; };
  assert.equal(ok({ License: "cc0", LicenseShortName: "CC0" }), "CC0");
  assert.equal(ok({ License: "pd", LicenseShortName: "Public domain" }), "Public domain");
  assert.equal(ok({ License: "cc-by-4.0", LicenseShortName: "CC BY 4.0" }), "CC BY");
  assert.equal(ok({ License: "cc-by-sa-3.0-de", LicenseShortName: "CC BY-SA 3.0 de" }), "CC BY-SA");
  for (const bad of [{ License: "cc-by-nc-4.0", LicenseShortName: "CC BY-NC 4.0" }, { License: "cc-by-nd-2.0" }, { License: "cc-by-nc-sa-2.0" }, { LicenseShortName: "GFDL" }, {}, { License: "cc-by-4.0", NonFree: "true" }, { LicenseShortName: "CC BY-NC-ND 3.0" }]) {
    assert.match(ok(bad), /^refused/, JSON.stringify(bad));
  }
});

test("E-736: a picture is recognised by its bytes, not by its name or the server's word", () => {
  assert.deepEqual(sniffImage(png(640, 400)), { ext: "png", mime: "image/png", width: 640, height: 400 });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  assert.deepEqual(sniffImage(jpeg), { ext: "jpg", mime: "image/jpeg", width: 640, height: 480 });
  const webp = Buffer.alloc(30); webp.write("RIFF", 0, "latin1"); webp.write("WEBP", 8, "latin1"); webp.write("VP8X", 12, "latin1"); webp.writeUIntLE(799, 24, 3); webp.writeUIntLE(599, 27, 3);
  assert.deepEqual(sniffImage(webp), { ext: "webp", mime: "image/webp", width: 800, height: 600 });
  assert.equal(sniffImage(Buffer.from("<!doctype html><html><script>alert(1)</script>")), undefined);
  assert.equal(sniffImage(Buffer.from("GIF89a....")), undefined, "GIF is not taken");
});

// ---------------------------------------------------------------- the host fence

test("E-736: site_image talks only to the Commons API and upload.wikimedia.org over https, re-checks redirects, sends no credentials and caps the size", async () => {
  const pic = png(640, 400);
  for (const url of ["http://upload.wikimedia.org/x.png", "https://evil.example/x.png", "https://upload.wikimedia.org.evil.example/x.png", "https://user:pw@upload.wikimedia.org/x.png", "https://upload.wikimedia.org:8443/x.png", "file:///etc/passwd"]) {
    const s = stub({ "": image(pic) });
    await assert.rejects(fetchAllowed(s.fetch, url, { maxBytes: 1e6, accept: "image/png" }), /Refused to contact|Not an address/, url);
    assert.equal(s.calls.length, 0, `${url} was never fetched`);
  }
  // A redirect to another host is refused before it is followed; one within the allowed hosts is followed.
  const away = stub({ "https://upload.wikimedia.org/a.png": () => new Response(null, { status: 302, headers: { location: "https://evil.example/b.png" } }), "https://evil.example": image(pic) });
  await assert.rejects(fetchAllowed(away.fetch, "https://upload.wikimedia.org/a.png", { maxBytes: 1e6, accept: "image/png" }), /Refused to contact https:\/\/evil\.example/);
  assert.deepEqual(away.calls.map((c) => c.url), ["https://upload.wikimedia.org/a.png"]);
  const within = stub({ "https://upload.wikimedia.org/a.png": () => new Response(null, { status: 301, headers: { location: "/b.png" } }), "https://upload.wikimedia.org/b.png": image(pic) });
  const got = await fetchAllowed(within.fetch, "https://upload.wikimedia.org/a.png", { maxBytes: 1e6, accept: "image/png" });
  assert.equal(got.body.length, pic.length);
  for (const c of within.calls) { assert.equal(c.init?.redirect, "manual"); assert.equal(c.init?.credentials, "omit"); assert.equal(new Headers(c.init?.headers).get("authorization"), null); assert.equal(new Headers(c.init?.headers).get("cookie"), null); }
  // Size: a declared length over the cap, and a body that grows past it without one.
  const big = stub({ "": () => new Response(new Uint8Array(10), { status: 200, headers: { "content-type": "image/png", "content-length": "5000000" } }) });
  await assert.rejects(fetchAllowed(big.fetch, RYE, { maxBytes: 2_000_000, accept: "image/png" }), /over the 2000000-byte limit/);
  const sneaky = stub({ "": () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 30; i++) c.enqueue(new Uint8Array(100_000)); c.close(); } }), { status: 200, headers: { "content-type": "image/png" } }) });
  await assert.rejects(fetchAllowed(sneaky.fetch, RYE, { maxBytes: 2_000_000, accept: "image/png" }), /more than 2000000 bytes/);
});

// ---------------------------------------------------------------- the tool end to end (stub fetch)

test("E-736: site_image skips NC, SVG and unlicensed results, saves the first free photograph under assets/img, and records it as credited stock", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.match(out.text, /Saved site\/assets\/img\/sourdough-bread\.png \(1200x750/);
  assert.match(out.text, /"src": "assets\/img\/sourdough-bread\.png", "alt": "A rye sourdough loaf on a wooden board", "width": 1200, "height": 750/);
  assert.match(out.text, /CC BY-SA 4\.0/);
  assert.match(out.text, /STOCK picture/);
  assert.match(out.text, /Skipped first: .*NC.*does not allow|Skipped first: .*not allow/);
  assert.ok(ws.exists("site/assets/img/sourdough-bread.png"));
  const credits = parseCredits(ws.read("site/assets/img/credits.json").toString());
  assert.equal(credits.length, 1);
  const c = credits[0]!;
  assert.equal(c.file, "assets/img/sourdough-bread.png");
  assert.equal(c.licence, "CC BY-SA");
  assert.equal(c.author, "Ana Bäcker", "HTML stripped, entities decoded");
  assert.equal(c.source, "https://commons.wikimedia.org/wiki/File:Rye_sourdough_loaf.jpg");
  assert.equal(c.stock, true);
  assert.equal(c.attributionRequired, true);
  assert.match(c.attribution, /by Ana Bäcker, CC BY-SA 4\.0 \(https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\), via Wikimedia Commons/);
  assert.match(JSON.parse(ws.read("site/assets/img/credits.json").toString()).note, /NOT photographs of this business/);
  // Only the allowed hosts were asked, over https, and the search asked for licence metadata.
  for (const call of s.calls) assert.match(call.url, /^https:\/\/(?:commons|upload)\.wikimedia\.org\//);
  assert.match(decodeURIComponent(s.calls[0]!.url), /extmetadata/);
  assert.ok(ws.isUntrusted("site/assets/img/sourdough-bread.png") && ws.isUntrusted("site/assets/img/credits.json"), "files from the web are marked untrusted");
});

test("E-1406: a description may name a saved picture by its path or its name alone; one the folder does not hold is left out and named", async () => {
  const k = kit(), s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  await k.call("site_image", { query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  const out = await k.call("site_build", { spec: { name: "Northfield Bakery", pages: [{ slug: "", title: "Home", sections: [
    { type: "hero", title: "Bread every morning", image: "sourdough-bread.png" },
    { type: "text", title: "How we bake", body: "Slowly.", image: { src: "/assets/img/sourdough-bread.png", alt: "Our daily loaf", width: 90, height: 90 } },
    { type: "gallery", title: "Our oven", images: ["https://images.example.com/oven.jpg", { src: "images/oven.jpg", alt: "The oven", width: 800, height: 600 }] },
    { type: "list", title: "Loaves", items: [{ name: "Rye", image: { url: "site/assets/img/sourdough-bread.png" } }, { name: "Spelt", image: "spelt.jpg" }] },
  ] }] } });
  assert.ok(!out.failed, out.text);
  const wid = /w-[a-z0-9]{12}/.exec(out.text)![0], home = k.store.forTenant("owner").get(wid)!.read("site/index.html").toString();
  const shown = [...home.matchAll(/<img[^>]*sourdough-bread\.png[^>]*>/g)].map((m) => m[0]);
  assert.equal(shown.length, 3);
  assert.match(shown[0]!, /alt="A rye sourdough loaf on a wooden board"/, "the words it was saved with");
  assert.match(shown[1]!, /alt="Our daily loaf"/);
  for (const img of shown) assert.match(img, /src="assets\/img\/sourdough-bread\.png"[^>]*width="1200" height="750"/, "the size of the file, whatever the description says");
  assert.match(home, /Rye[^]*Spelt/);
  assert.doesNotMatch(home, /oven\.jpg|spelt\.jpg|Our oven/);
  for (const gone of [/pages\.0\.sections\.2\.images[^\n]*images\.example\.com\/oven\.jpg/, /images\/oven\.jpg/, /pages\.0\.sections\.3\.items\.1\.image[^\n]*spelt\.jpg/, /gallery "Our oven"[^\n]*left out/]) assert.match(out.text, gone);
});

test("E-736: a download that is not the picture it claims to be, or too heavy for a page, is skipped; with nothing usable the tool says why", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  // The CC BY-SA result answers HTML with an image type: skipped; the public-domain one is too heavy: skipped.
  const s = stub({ [API]: json(SEARCH), [RYE]: image(Buffer.from("<!doctype html><p>not a picture</p>"), "image/jpeg"), [PD]: image(Buffer.concat([png(1200, 800), Buffer.alloc(500_000)])) });
  await assert.rejects(k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch), (e: Error) => {
    assert.match(e.message, /No usable freely licensed picture/);
    assert.match(e.message, /not the JPEG, PNG or WebP picture it claims to be/);
    assert.match(e.message, /too heavy/);
    assert.match(e.message, /no licence information/);
    assert.match(e.message, /svg/);
    return true;
  });
  assert.equal(ws.exists("site/assets/img/credits.json"), false, "nothing recorded");
  // Commons refusing (as the one live call from the build container was: a rate-limit message) is said in its own words.
  const limited = stub({ [API]: () => new Response("You are making too many requests to the API.", { status: 429 }) });
  await assert.rejects(k.call("site_image", { workspace: wid, query: "bread", alt: "A loaf of bread on a table" }, limited.fetch), /HTTP 429: You are making too many requests/);
});

/** A search answer made of these pictures, best match first: the width Commons offers, and the bytes it sends for each address. */
function commons(pictures: Array<{ name: string; width: number; sizes: Record<number, Buffer> }>) {
  const at = (name: string, px: number) => `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/${name}.jpg/${px}px-${name}.jpg`;
  const meta = { LicenseShortName: { value: "CC0" }, License: { value: "cc0" }, Artist: { value: "A. Baker" } };
  const pages = pictures.map((p, i) => ({ title: `File:${p.name}.jpg`, index: i + 1, imageinfo: [{ thumburl: at(p.name, p.width), thumbwidth: p.width, thumbheight: 600, mime: "image/jpeg", descriptionurl: `https://commons.wikimedia.org/wiki/File:${p.name}.jpg`, extmetadata: meta }] }));
  return stub({ [API]: json(JSON.stringify({ query: { pages } })), ...Object.fromEntries(pictures.flatMap((p) => Object.entries(p.sizes).map(([px, b]) => [at(p.name, Number(px)), image(b)]))) });
}
const heavy = (w: number, h: number) => Buffer.concat([png(w, h), Buffer.alloc(500_000)]);
const pictureCalls = (s: { calls: Call[] }) => s.calls.filter((c) => !c.url.startsWith(API)).map((c) => /(\d+px-.*)$/.exec(c.url)![1]);

test("live run 1: a picture too heavy in one size is taken in the next smaller one, not thrown away for a worse match", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const s = commons([{ name: "Best", width: 1280, sizes: { 1280: heavy(1280, 800), 960: png(960, 600) } }, { name: "Other", width: 1280, sizes: { 1280: png(1280, 800) } }]);
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.match(out.text, /\(960x600/);
  assert.match(out.text, /File:Best\.jpg/);
  assert.deepEqual(pictureCalls(s), ["1280px-Best.jpg", "960px-Best.jpg"]);
  // Too heavy in both: the next one.
  const both = commons([{ name: "Best", width: 1280, sizes: { 1280: heavy(1280, 800), 960: heavy(960, 600) } }, { name: "Other", width: 1280, sizes: { 1280: png(1280, 800) } }]);
  assert.match((await k.call("site_image", { workspace: wid, query: "bread", alt: "A rye sourdough loaf on a wooden board" }, both.fetch)).text, /File:Other\.jpg/);
});

test("live run 1: a picture wide enough for a page goes before a small one; a small one says where it fits", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const small = { name: "Small", width: 480, sizes: { 480: png(480, 640) } }, wide = { name: "Wide", width: 1280, sizes: { 1280: png(1280, 800) } };
  const first = commons([small, wide]);
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, first.fetch);
  assert.match(out.text, /File:Wide\.jpg/);
  assert.doesNotMatch(out.text, /px wide:/);
  assert.deepEqual(pictureCalls(first), ["1280px-Wide.jpg"]);
  const only = commons([{ name: "Tiny", width: 330, sizes: { 330: png(330, 400) } }, small]);
  const got = await k.call("site_image", { workspace: wid, query: "bread", alt: "A rye sourdough loaf on a wooden board" }, only.fetch);
  assert.match(got.text, /File:Small\.jpg/);
  assert.match(got.text, /only 480 px wide: .*card.*not .*hero/);
});

test("E-1298 (review): how a search is written (capitals, commas, dashes) does not leave with it: they could carry a code", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const s = commons([{ name: "Best", width: 1280, sizes: { 1280: png(1280, 800) } }]);
  await k.call("site_image", { workspace: wid, query: "Coffee BEANS, on a-Table & Jar's Lid", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.equal(new URL(s.calls[0]!.url).searchParams.get("gsrsearch"), "coffee beans on a table jar's lid filetype:bitmap");
});

test("E-1298 (review): the size asked for is one of the two sizes Commons keeps ready, so it tells the picture service nothing", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const asked = new Set<string>();
  for (const width of [undefined, 480, 700, 987, 1000, 1001, 1234, 1600]) {
    const s = commons([{ name: "Best", width: 1280, sizes: { 1280: png(1280, 800) } }]);
    await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board", ...(width ? { width } : {}) }, s.fetch);
    asked.add(new URL(s.calls[0]!.url).searchParams.get("iiurlwidth")!);
  }
  assert.deepEqual([...asked].sort(), ["1280", "960"]);
});

test("E-736: alt text is required and must say what the picture shows", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const tool = k.tools.find((t) => t.name === "site_image")!;
  assert.equal(tool.input.safeParse({ workspace: wid, query: "bread" }).success, false, "no alt: refused by the schema");
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  for (const alt of ["image 12345", "my-bread.jpg", "stock photo", "[Your picture here]"]) await assert.rejects(k.call("site_image", { workspace: wid, query: "sourdough bread", alt }, s.fetch), /does not say what the picture shows/, alt);
  assert.equal(s.calls.length, 0, "nothing was fetched for a bad alt");
});

test("E-736: site_image is honest about itself: reversible, untrusted output, in the site group, not contained (it uses the network)", () => {
  const t = kit().tools.find((x) => x.name === "site_image")!;
  assert.equal(t.risk, "reversible");
  assert.equal(t.untrustedOutput, true);
  assert.equal(t.group, SITE_GROUP);
  assert.notEqual(t.contained, true);
  assert.notDeepEqual(checkTool(t, new Set(), { input: {}, tainted: true, autonomy: "ask" }), { decision: "deny" }, "the governor decides, it is not forbidden");
});

// ---------------------------------------------------------------- build and check

test("E-736: site_build credits a CC BY-SA picture on a credits page linked from every footer; the check names it stock; a page without the credit fails", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  const spec = bistro() as { pages: Array<{ sections: Array<Record<string, unknown>> }> };
  spec.pages[0]!.sections[0]!.image = { src: "assets/img/sourdough-bread.png", alt: "A rye sourdough loaf on a wooden board", width: 1200, height: 750 };
  const built = await k.call("site_build", { workspace: wid, spec });
  assert.notEqual(built.failed, true, built.text);
  assert.match(built.text, /Picture credits: 1 stock picture/);
  const credits = ws.read("site/credits.html").toString();
  assert.match(credits, /Ana B(?:ä|&auml;)cker/);
  assert.match(credits, /href="https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0"/);
  assert.match(credits, /href="https:\/\/commons\.wikimedia\.org\/wiki\/File:Rye_sourdough_loaf\.jpg"/);
  assert.match(credits, /not photographs of Olive &amp; Thyme/);
  for (const p of ["index.html", "menu.html", "contact.html"]) assert.match(ws.read(`site/${p}`).toString(), /<a href="credits\.html">Picture credits<\/a>/, p);
  const root = path.join(ws.filesDir, "site");
  const out = new Findings(); checkStatic(scanSite(root), out);
  const stock = out.list.find((f) => f.id === "stock-picture");
  assert.ok(stock && /STOCK/.test(stock.message) && stock.severity === "info", out.list.map((f) => f.id).join(","));
  assert.equal(out.list.some((f) => f.id === "picture-credit-missing"), false);
  // Someone removes the credits page and its links: the CC BY-SA picture is now used without credit.
  fs.rmSync(path.join(root, "credits.html"));
  for (const p of ["index.html", "menu.html", "contact.html"]) fs.writeFileSync(path.join(root, p), fs.readFileSync(path.join(root, p), "utf8").replace(` <a href="credits.html">Picture credits</a>`, ""));
  const bare = new Findings(); checkStatic(scanSite(root), bare);
  assert.equal(bare.list.find((f) => f.id === "picture-credit-missing")?.severity, "major");
});

test("E-736: a stock picture cannot stand for a member of the team", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  await k.call("site_image", { workspace: wid, query: "baker portrait", alt: "A baker in a white apron" }, stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) }).fetch);
  const spec = bistro() as { pages: Array<{ sections: Array<Record<string, unknown>> }> };
  spec.pages[0]!.sections.push({ type: "team", title: "Our team", items: [{ name: "Ana Ruiz", role: "Head baker", image: { src: "assets/img/baker-portrait.png", alt: "Ana Ruiz", width: 1200, height: 750 } }] });
  const out = await k.call("site_build", { workspace: wid, spec });
  assert.equal(out.failed, true);
  assert.match(out.text, /stock picture .*cannot show Ana Ruiz/);
});

const creditOf = (file: string, title: string, o: Partial<Credit> = {}): Credit => ({
  file, title, author: "Ana Bäcker", licence: "CC BY-SA", licenceName: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0", source: `https://commons.wikimedia.org/wiki/File:${title.replaceAll(" ", "_")}.jpg`, attributionRequired: true,
  attribution: "", stock: true, origin: "Wikimedia Commons", alt: `What ${title} shows`, width: 1200, height: 750, bytes: 1, query: "bread", fetchedAt: NOW.toISOString(), ...o,
});

test("live run 1: the credits page names every saved picture, so one a page gets later by hand is credited; the build names those no page shows", async () => {
  const spec = bistro() as { pages: Array<{ sections: Array<Record<string, unknown>> }> };
  spec.pages[0]!.sections[0]!.image = { src: "assets/img/loaf.png", alt: "A loaf", width: 1200, height: 750 };
  const loaf = creditOf("assets/img/loaf.png", "Rye loaf"), oven = creditOf("assets/img/oven.png", "Old oven");
  const out = renderSite(specSchema.parse(spec), { now: NOW, credits: [loaf, oven] });
  const page = out.files.get("credits.html")!;
  for (const c of [loaf, oven]) assert.ok(page.includes(`href="${c.source}"`) && page.includes("Ana B"), c.file);
  assert.match(page, /Shown as: What Rye loaf shows/);
  assert.doesNotMatch(page, /Shown as: What Old oven shows/, "it is not shown");
  assert.match(out.notes.join("\n"), /on no page yet: assets\/img\/oven\.png/);
  assert.doesNotMatch(out.notes.join("\n"), /on no page yet:.*loaf\.png/);
  // Two pictures of the same name still have links of their own.
  const twice = renderSite(specSchema.parse(spec), { now: NOW, credits: [loaf, creditOf("assets/img/oven.png", "Rye loaf", { source: "https://commons.wikimedia.org/wiki/File:Other.jpg" })] }).files.get("credits.html")!;
  const names = [...twice.matchAll(/<a href="https:\/\/commons\.wikimedia\.org[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);
  assert.equal(names.length, 2);
  assert.equal(new Set(names).size, 2, names.join(" | "));
});

test("live run 1: a small picture is never blown up until it looks soft", () => {
  const spec = bistro() as { pages: Array<{ sections: Array<Record<string, unknown>> }> };
  spec.pages[0]!.sections[0]!.image = { src: "assets/img/loaf.png", alt: "A loaf", width: 480, height: 640 };
  const css = renderSite(specSchema.parse(spec), { now: NOW }).files.get("assets/styles.css")!;
  assert.match(css, /img\[width="480"\]\{[^}]*max-width:min\(100%,480px\)/);
  assert.doesNotMatch(renderSite(specSchema.parse(bistro()), { now: NOW }).files.get("assets/styles.css")!, /img\[width=/);
});

test("E-736: a credited picture that is not used gets no credits page, and a picture without credits is not called stock", () => {
  const credit: Credit = { file: "assets/img/unused.png", title: "x", author: "y", licence: "CC BY", licenceName: "CC BY 4.0", licenceUrl: "https://creativecommons.org/licenses/by/4.0", source: "https://commons.wikimedia.org/wiki/File:X.png", attributionRequired: true, attribution: "", stock: true, origin: "Wikimedia Commons", alt: "a thing", width: 800, height: 600, bytes: 1, query: "x", fetchedAt: NOW.toISOString() };
  const out = renderSite(bistro(), { now: NOW, credits: [credit] });
  assert.equal(out.files.has("credits.html"), false);
  assert.doesNotMatch(out.files.get("index.html")!, /Picture credits/);
  assert.ok(specSchema.parse(bistro()));
});

// ---------------------------------------------------------------- in a real browser

test("E-1405: pictures fetched first in a new conversation come along to the site that exists, with their credits and seals", async () => {
  const k = kit(), mine = k.store.forTenant("owner"), net = stub({ [API]: json(SEARCH), "https://upload.wikimedia.org/": image(png(1200, 800)) });
  const say = async (sessionId: string, name: string, input: Record<string, unknown>): Promise<string> => {
    const tool = k.tools.find((t) => t.name === name) as Tool<unknown>, out = await tool.run(tool.input.parse(input), { signal: new AbortController().signal, now: Date.now, fetch: net.fetch, sessionId });
    return typeof out === "string" ? out : out.text;
  };
  const site = /w-[a-z0-9]{12}/.exec(await say("monday", "site_build", { spec: bistro() }))![0], ws = mine.get(site)!;
  const loaf = { query: "sourdough bread loaf", alt: "A sourdough loaf on a wooden board" }, sites = () => mine.list().filter((m) => m.title.startsWith("Site: ")).map((m) => m.id);
  assert.match(await say("monday", "site_image", loaf), /assets\/img\/sourdough-bread-loaf\.png/);

  // The same search a day later: its name is free in every site, because nobody knows yet which one it is for.
  assert.match(await say("tuesday", "site_image", loaf), /assets\/img\/sourdough-bread-loaf-2\.png/);
  const again = bistro() as Extract<ReturnType<typeof bistro>, { pages: unknown }>;
  again.pages[0]!.sections[0] = { ...again.pages[0]!.sections[0]!, image: "sourdough-bread-loaf-2.png" } as never;
  assert.match(await say("tuesday", "site_build", { spec: { ...again, pages: [{ ...again.pages[0]!, title: "Lorem ipsum dolor" }, ...again.pages.slice(1)] } }), /nothing was written/);
  assert.equal(ws.exists("site/assets/img/sourdough-bread-loaf-2.png"), false, "a refused description moves nothing");
  assert.match(await say("tuesday", "site_build", { spec: again }), new RegExp(`in workspace ${site}, `));
  assert.deepEqual(sites(), [site], "one site, one workspace");
  assert.match(ws.read("site/index.html").toString("utf8"), /<img[^>]*src="assets\/img\/sourdough-bread-loaf-2\.png"/);
  assert.deepEqual(sealProblems(ws, "site"), []);

  // Only a correction this time: the conversation is asked which site, and is not offered the pictures as one.
  assert.match(await say("wednesday", "site_image", { ...loaf, query: "rye bread loaf" }), /assets\/img\/rye-bread-loaf\.png/);
  const fix = [{ at: "pages.0.sections.0.image", value: "rye-bread-loaf.png" }];
  await assert.rejects(say("wednesday", "site_build", { fix }), (e: Error) => e.message.includes(site) && !/not built yet/.test(e.message));
  assert.match(await say("wednesday", "site_build", { workspace: site, fix }), new RegExp(`in workspace ${site}, `));
  assert.match(ws.read("site/index.html").toString("utf8"), /<img[^>]*src="assets\/img\/rye-bread-loaf\.png"/);
  assert.deepEqual([sites(), creditsOf(ws, "site").map((c) => c.file), sealProblems(ws, "site")], [[site], ["assets/img/sourdough-bread-loaf.png", "assets/img/sourdough-bread-loaf-2.png", "assets/img/rye-bread-loaf.png"], []]);
});

const have = SiteBrowser.available();
test("E-736: a site with a credited stock picture passes the full browser check and the report names the picture as stock", { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 180_000 }, async () => {
  const dir = tmp();
  const credit: Credit = { file: "assets/img/loaf.png", title: "Rye sourdough loaf", author: "Ana Bäcker", licence: "CC BY-SA", licenceName: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0", source: "https://commons.wikimedia.org/wiki/File:Rye_sourdough_loaf.jpg", attributionRequired: true, attribution: "x", stock: true, origin: "Wikimedia Commons", alt: "A rye sourdough loaf on a wooden board", width: 1200, height: 750, bytes: 1, query: "bread", fetchedAt: NOW.toISOString() };
  const spec = bistro() as { pages: Array<{ sections: Array<Record<string, unknown>> }> };
  spec.pages[0]!.sections[0]!.image = { src: "assets/img/loaf.png", alt: credit.alt, width: 1200, height: 750 };
  const pictures = [credit, creditOf("assets/img/oven.png", "Old oven"), creditOf("assets/img/bun.png", "Two buns", { licence: "CC BY", licenceName: "CC BY 2.0", licenceUrl: "https://creativecommons.org/licenses/by/2.0" })];
  const out = renderSite(specSchema.parse(spec), { now: NOW, credits: pictures });
  for (const m of [out.files, out.starters]) for (const [f, c] of m) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  fs.mkdirSync(path.join(dir, "assets", "img"), { recursive: true });
  for (const p of pictures) fs.writeFileSync(path.join(dir, p.file), png(1200, 750));
  fs.writeFileSync(path.join(dir, "assets", "img", "credits.json"), JSON.stringify({ note: "test", pictures }));
  const r = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile" || v.name === "desktop"), kind: "restaurant", reportDir: path.join(tmp(), "rep") });
  assert.deepEqual(r.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => `${f.id} ${f.page}: ${f.message}`), []);
  // The builder's own credits page earns no finding, not even a small one (live run 1: "one name for different places").
  assert.deepEqual(r.findings.filter((f) => f.page === "credits.html" && f.severity !== "info").map((f) => `${f.id}: ${f.message}`), []);
  const { reportMarkdown } = await import("../../src/sitebuilder/check.ts");
  assert.match(reportMarkdown(r), /assets\/img\/loaf\.png is a STOCK picture from Wikimedia Commons/);
});

test("live 2026-12-24: a gallery of one picture is as wide as a text, not a stamp in the corner; one of several stays a tile", { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 120_000 }, async () => {
  const dir = tmp(), pic = (n: number) => ({ src: `assets/img/p${n}.png`, alt: `Loaf number ${n} on a board`, width: 1200, height: 750 });
  const out = renderSite(specSchema.parse({ name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections: [{ type: "gallery", id: "one", images: [pic(1)] }, { type: "gallery", id: "three", images: [pic(1), pic(2), pic(3)] }] }] }), { now: NOW });
  for (const m of [out.files, out.starters]) for (const [f, c] of m) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  fs.mkdirSync(path.join(dir, "assets", "img"), { recursive: true });
  for (const n of [1, 2, 3]) fs.writeFileSync(path.join(dir, pic(n).src), png(1200, 750));
  const preview = await startPreview(dir), browser = await SiteBrowser.launch({ ports: [preview.port] });
  try {
    const p = await browser.newPage({ isolated: true });
    const widths = async (w: number) => { await p.emulate({ ...DEFAULT_VIEWPORTS[0]!, width: w, height: 900 }); await p.navigate(`${preview.url}/`, { timeoutMs: 15_000 }); return p.evaluate<number[]>(`["#one img", "#three img"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().width))`); };
    const [one, tile] = await widths(1280) as [number, number];
    assert.ok(one >= 600 && one <= 900, `one picture is ${one} px wide on a desktop`);
    assert.ok(tile >= 220 && tile < 420, `one of three is ${tile} px wide`);
    const [phone] = await widths(360) as [number];
    assert.ok(phone > 280 && phone <= 344, `${phone} px on a phone`);
    await p.closeAndWait();
  } finally { await browser.close(); await preview.close(); }
});

// ---------------------------------------------------------------- a busy Commons, and credits written by hand (E-1295)

const BUSY = JSON.stringify({ error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy. Please try again later." } });

test("E-1295: a search Commons turns away as busy is asked again after a wait, and the picture is saved", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const answers = [() => json(BUSY)(), () => new Response("You are making too many requests to the API.", { status: 429, headers: { "retry-after": "11" } }), () => json(SEARCH)()];
  const s = stub({ [API]: (url) => (url.includes("generator=search") ? answers.shift()!() : json("{}")()), [RYE]: image(png(1200, 750)) });
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.match(out.text, /^Saved site\/assets\/img\//);
  assert.deepEqual(k.waits, [3_000, 11_000], "its own wait first, then what the server asked for");
});

test("E-1295: a search that stays busy ends inside the time limit, says to go on without the picture, and the next one asks once", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const s = stub({ [API]: json(BUSY) });
  const ask = { workspace: wid, query: "coffee beans", alt: "Roasted coffee beans in a sack" };
  await assert.rejects(k.call("site_image", ask, s.fetch), /too busy.*rate limit, asked 4 times[\s\S]*leave the image field out[\s\S]*do not write assets\/img\/credits\.json by hand/i);
  assert.ok(k.waits.reduce((a, b) => a + b, 0) <= 45_000);
  await assert.rejects(k.call("site_image", ask, s.fetch), /asked 1 time\)/);
  const searches = (x: { calls: Call[] }) => x.calls.filter((c) => c.url.includes("generator=search")).length;
  assert.equal(searches(s), 5);
  assert.equal(s.calls.length, 7, "and the category once per call");
  const long = stub({ [API]: () => new Response("slow down", { status: 429, headers: { "retry-after": "3600" } }) });
  const k2 = kit(); const w2 = (await siteWs(k2)).wid;
  await assert.rejects(k2.call("site_image", { ...ask, workspace: w2 }, long.fetch), /HTTP 429/);
  assert.deepEqual(k2.waits, [], "an hour is not waited for");
  // Any other error is an answer, not a busy sign: asked once.
  const bad = stub({ [API]: json(JSON.stringify({ error: { code: "badvalue", info: "Unrecognized value." } })) });
  const k3 = kit(); const w3 = (await siteWs(k3)).wid;
  await assert.rejects(k3.call("site_image", { ...ask, workspace: w3 }, bad.fetch), /Unrecognized value/);
  assert.equal(bad.calls.length, 1);
});

test("E-1295: while the search is busy the picture comes from the Commons category of those words, and the model is told so", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const files = JSON.parse(SEARCH) as { query: { pages: unknown } };
  const asked: string[] = [];
  const s = stub({ [API]: (url) => {
    const p = new URL(url).searchParams;
    if (p.get("generator") === "search") return json(BUSY)();
    if (p.get("list") === "prefixsearch") { asked.push(p.get("pssearch")!); return json(JSON.stringify({ query: { prefixsearch: p.get("pssearch") === "Category:sourdough bread" ? [{ title: "Category:Sourdough bread" }] : [] } }))(); }
    assert.equal(p.get("gcmtitle"), "Category:Sourdough bread");
    return json(JSON.stringify(files))();
  }, [RYE]: image(png(1200, 750)), [PD]: image(png(1200, 750)) });
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread interior", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.match(out.text, /^Saved site\/assets\/img\/[\s\S]*search is busy, so this came from its category "Sourdough bread"[\s\S]*The picture is called "/);
  assert.deepEqual(asked, ["Category:sourdough bread interior", "Category:sourdough bread"]);
  assert.deepEqual(k.waits, []);
  assert.doesNotMatch((await k.call("site_check", { workspace: wid, staticOnly: true })).text, /picture-credit-altered/, "sealed like any other");
});

/** Commons as it answers a search: only files whose page holds every word. */
const commonsWith = (found: (words: string) => boolean, asked: string[]) => (url: string): Response => {
  const q = new URL(url).searchParams.get("gsrsearch")!.replace(" filetype:bitmap", "");
  asked.push(q);
  return json(found(q) ? SEARCH : JSON.stringify({ batchcomplete: true }))();
};

test("live 2026-12-24: a search with more words than any picture's page holds is made again with fewer: the look goes first, then the last things", async () => {
  // "coffee roasting drum roaster beans" found nothing, and the site went without its main picture: Commons wants every word.
  assert.deepEqual(fewerWords("coffee roasting drum roaster beans"), ["coffee roasting drum", "coffee roasting"]);
  assert.deepEqual(fewerWords("Warm, cozy bakery interior with a rustic wooden table"), ["bakery interior wooden", "bakery interior"]);
  assert.deepEqual(fewerWords("fresh rustic sourdough bread"), ["sourdough bread"], "only the look is left out");
  assert.deepEqual(fewerWords("coffee beans"), []);
  assert.deepEqual(fewerWords("black and white"), [], "nothing but looks: there is nothing to shorten it to");
  const k = kit(), { wid } = await siteWs(k), asked: string[] = [];
  const s = stub({ [API]: commonsWith((w) => w === "sourdough bread", asked), [RYE]: image(png(1200, 750)) });
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread basket table linen", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  assert.match(out.text, /^Saved site\/assets\/img\/sourdough-bread-basket-table-linen\.png/);
  assert.deepEqual(asked, ["sourdough bread basket table linen", "sourdough bread basket", "sourdough bread"]);
  assert.match(out.text, /No usable picture has all of "sourdough bread basket table linen", so this is one for "sourdough bread"/);
  asked.length = 0;
  await assert.rejects(k.call("site_image", { workspace: wid, query: "sourdough bread basket table", alt: "A rye sourdough loaf on a wooden board" }, stub({ [API]: commonsWith(() => false, asked) }).fetch), /found no picture for "sourdough bread basket table", "sourdough bread basket" or "sourdough bread"/);
  assert.equal(asked.length, 3, "three searches at the most");
  asked.length = 0;
  await k.call("site_image", { workspace: wid, query: "sourdough bread basket table", alt: "A rye sourdough loaf on a wooden board" }, stub({ [API]: commonsWith(() => true, asked), [RYE]: image(png(1200, 750)) }).fetch);
  assert.equal(asked.length, 1, "what was found is not searched again");
});

test("live 2026-12-24: of the pictures found, one whose name says what was asked for goes before one found by a word in its long description", async () => {
  // For "coffee bag beans coffee shop counter" the first file found was "Ferndale, CA 1998": a general store.
  const k = kit(), { wid } = await siteWs(k);
  const page = (index: number, title: string, width = 1280) => ({ index, title: `File:${title}.jpg`, imageinfo: [{ thumburl: `https://upload.wikimedia.org/${index}.png`, thumbwidth: width, thumbheight: 800, mime: "image/jpeg", descriptionurl: `https://commons.wikimedia.org/wiki/File:${index}.jpg`, extmetadata: { LicenseShortName: { value: "CC0" }, License: { value: "cc0" } } }] });
  const saved = async (...pages: unknown[]) => {
    const s = stub({ [API]: json(JSON.stringify({ query: { pages } })), "https://upload.wikimedia.org/": image(png(1200, 750)) });
    return /The picture is called "([^"]*)"/.exec((await k.call("site_image", { workspace: wid, query: "roasted coffee beans bag", alt: "Coffee beans in a paper bag" }, s.fetch)).text)?.[1];
  };
  assert.equal(await saved(page(1, "Ferndale, CA 1998"), page(2, "Roasting day"), page(3, "Coffee Beans in Bags"), page(4, "Bag of coffee beans")), "Coffee Beans in Bags", "the one that names the most of the things, the better match first");
  assert.equal(await saved(page(1, "Ferndale, CA 1998"), page(2, "Old street")), "Ferndale, CA 1998", "with none named the best match stays first");
  assert.equal(await saved(page(1, "Ferndale, CA 1998"), page(2, "Coffee beans", 500)), "Ferndale, CA 1998", "a picture too small for a page is still the last choice");
});

test("E-1974, live 2026-12-24: a build without any picture says how to get one, until one was looked for, and not when none is wanted", async () => {
  // Two of the first three real builds had none: the model never thought of it.
  const HINT = /No page has a picture yet: call site_image/;
  const plain = (name: string, extra: object[] = []) => ({ name, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }, ...extra] }] });
  const k = kit();
  assert.match((await k.call("site_build", { spec: plain("Harbour Lantern Coffee") })).text, HINT);
  const nothing = stub({ [API]: json('{"batchcomplete":true}') });
  const looked = await k.call("site_image", { query: "coffee beans", alt: "Coffee beans" }, nothing.fetch).then((o) => o.text, (e: Error) => e.message);
  assert.match(looked, /picture/i);
  assert.doesNotMatch((await k.call("site_build", { fix: [{ at: "tagline", value: "Roasted on Mondays" }] })).text, HINT, "it was looked for");
  const shown = await kit().call("site_build", { spec: plain("Harbour Lantern Coffee", [{ type: "html", html: '<img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E" alt="A cup" width="40" height="40">' }]) });
  assert.doesNotMatch(shown.text, HINT, "it shows one");
  const app = await kit().call("site_build", { spec: { name: "Tally", kind: "app", views: [{ slug: "home", title: "Home", html: "<p>Count things.</p>" }] } });
  assert.doesNotMatch(app.text, HINT, "an app needs none");
  for (const [said, wanted] of [["Build a site for my coffee stall, no pictures please", false], ["Build a site for my coffee stall without any photos", false], ["Build a site for my coffee stall", true]] as const) {
    const store = new WorkspaceStore({ root: tmp() }), tool = siteTools({ store, tenant: "owner", now: () => NOW, ownerWords: () => ({ said }) }).find((t) => t.name === "site_build") as Tool<unknown>;
    const out = await tool.run(tool.input.parse({ spec: plain("Harbour Lantern Coffee") }), { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network"); }) as never });
    assert.equal(HINT.test(typeof out === "string" ? out : out.text), wanted, said);
  }
});

test("live 2026-12-24: the answer says what the picture is called and what its page says, so the alt text can be made true", async () => {
  // Asked for "a bag of roasted coffee beans on a wooden counter", the site showed an old general store under exactly that alt text.
  const k = kit(), { wid } = await siteWs(k), answer = JSON.parse(SEARCH) as { query: { pages: Array<{ title: string; imageinfo: Array<{ extmetadata: Record<string, { value: string }> }> }> } };
  answer.query.pages.find((p) => p.title === "File:Rye sourdough loaf.jpg")!.imageinfo[0]!.extmetadata.ImageDescription = { value: "<p>A rye loaf in the <a href=\"/wiki/x\">window</a> of a shop,\n Ghent</p>" };
  const s = stub({ [API]: json(JSON.stringify(answer)), [RYE]: image(png(1200, 750)) });
  const out = await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "Two bakers shaping loaves by hand" }, s.fetch);
  assert.match(out.text, /The picture is called "[^"\n]*"; its page says: "A rye loaf in the window of a shop, Ghent"\./);
  assert.match(out.text, /If the alt text says anything else, write what the picture shows into the spec's alt/);
  assert.match(decodeURIComponent(s.calls[0]!.url), /ImageDescription/);
});

test("E-1297: a picture on thumb.wikimedia.org, where Commons serves scaled pictures since 2026, is saved; its look-alikes are not contacted", async () => {
  const k = kit();
  const { wid } = await siteWs(k);
  const moved = SEARCH.replaceAll("https://upload.wikimedia.org/", "https://thumb.wikimedia.org/");
  assert.notEqual(moved, SEARCH);
  const s = stub({ [API]: json(moved), "https://thumb.wikimedia.org/": image(png(1200, 750)) });
  assert.match((await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch)).text, /^Saved site\/assets\/img\//);
  for (const url of ["https://thumb.wikimedia.org.evil.example/x.png", "https://xthumb.wikimedia.org/x.png", "http://thumb.wikimedia.org/x.png"]) {
    const f = stub({ "": image(png(640, 400)) });
    await assert.rejects(fetchAllowed(f.fetch, url, { maxBytes: 1e6, accept: "image/png" }), /Refused to contact/);
    assert.equal(f.calls.length, 0);
  }
  // A picture host that says "not now" is not asked for every other result.
  const busy = stub({ [API]: json(moved), "https://thumb.wikimedia.org/": () => new Response("slow down", { status: 429 }) });
  await assert.rejects(k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, busy.fetch), /HTTP 429/);
  assert.ok(busy.calls.length <= 3, String(busy.calls.length));
});

test("E-1295: a site failed for hand-written picture credits says how to get out, and a build without those pictures does", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  const file = "site/assets/img/credits.json";
  const doc = JSON.parse(ws.read(file).toString()) as { pictures: Array<Record<string, unknown>> };
  doc.pictures.push({ ...doc.pictures[0]!, file: "assets/img/pour-over.jpg" });
  ws.write(file, JSON.stringify(doc)); ws.write("site/assets/img/pour-over.jpg", png(800, 500));
  const check = async () => (await k.call("site_check", { workspace: wid, staticOnly: true })).text;
  const failed = await check();
  assert.match(failed, /picture-credit-altered[\s\S]*Not saved by site_image: assets\/img\/pour-over\.jpg\. Editing credits\.json cannot fix that\. Run site_build again/);
  assert.doesNotMatch(failed, /back as site_image wrote it/, "it never wrote this one");
  const again = await k.call("site_build", { workspace: wid, spec: bistro() });
  assert.match(again.text, /Taken out with their hand-written credits.*pour-over\.jpg/);
  assert.equal(ws.exists("site/assets/img/pour-over.jpg"), false);
  assert.deepEqual(parseCredits(ws.read(file).toString()).map((c) => c.file), ["assets/img/sourdough-bread.png"], "the recorded one stays");
  assert.doesNotMatch(await check(), /picture-credit-altered/);
});

test("E-1295: a hand-written credit of a picture the site still shows keeps failing the check", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  ws.write("site/assets/img/shop.png", png(800, 500));
  ws.write("site/assets/img/credits.json", JSON.stringify({ note: "x", pictures: [{ file: "assets/img/shop.png", title: "Shop", author: "A", licence: "CC0", licenceName: "CC0", licenceUrl: "", source: "https://commons.wikimedia.org/wiki/File:Shop.png" }] }));
  const spec = bistro() as unknown as { pages: Array<{ sections: unknown[] }> };
  spec.pages[0]!.sections.push({ type: "gallery", title: "Pictures", images: [{ src: "assets/img/shop.png", alt: "A shop counter", width: 800, height: 500 }] });
  const built = await k.call("site_build", { workspace: wid, spec });
  assert.notEqual(built.failed, true, built.text);
  assert.equal(ws.exists("site/assets/img/shop.png"), true);
  assert.match((await k.call("site_check", { workspace: wid, staticOnly: true })).text, /\[major\] picture-credit-altered/);
});

// ---------------------------------------------------------------- the credit seal (E-894 remainder)

test("E-894: a picture credit the model rewrites, or invents, or whose picture it swaps, is found: site_image sealed what it saved", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  const check = async () => (await k.call("site_check", { workspace: wid, staticOnly: true })).text;
  assert.doesNotMatch(await check(), /picture-credit-altered/, "untouched: sealed and fine");
  const file = "site/assets/img/credits.json";
  const original = ws.read(file).toString();

  // 1. the licence is rewritten (CC BY-SA needs credit; "CC0" would drop it)
  const doc = JSON.parse(original) as { pictures: Array<Record<string, unknown>> };
  doc.pictures[0]!.licence = "CC0"; doc.pictures[0]!.attributionRequired = false;
  ws.write(file, JSON.stringify(doc));
  assert.match(await check(), /\[major\] picture-credit-altered/);
  ws.write(file, original);
  assert.doesNotMatch(await check(), /picture-credit-altered/, "put back: fine again");

  // 2. a credit the model wrote by hand for a picture site_image never saved
  const invented = JSON.parse(original) as { pictures: Array<Record<string, unknown>> };
  invented.pictures.push({ ...invented.pictures[0]!, file: "assets/img/hand-written.png" });
  ws.write(file, JSON.stringify(invented));
  assert.match(await check(), /picture-credit-altered[\s\S]*hand-written/);
  ws.write(file, original);

  // 3. the picture itself replaced by another one
  ws.write("site/assets/img/sourdough-bread.png", png(800, 500, [1, 2, 3]));
  assert.match(await check(), /picture-credit-altered/);
});

test("E-894 (review): a credit dropped from credits.json, a changed alt text, and a folder name with a space are all handled", async () => {
  const k = kit();
  const { wid, ws } = await siteWs(k);
  const s = stub({ [API]: json(SEARCH), [RYE]: image(png(1200, 750)) });
  await k.call("site_image", { workspace: wid, query: "sourdough bread", alt: "A rye sourdough loaf on a wooden board" }, s.fetch);
  const check = async () => (await k.call("site_check", { workspace: wid, staticOnly: true })).text;
  const file = "site/assets/img/credits.json";
  const original = ws.read(file).toString();
  // the credit is removed while the picture stays
  ws.write(file, JSON.stringify({ note: "x", pictures: [] }));
  assert.match(await check(), /picture-credit-altered[\s\S]*credit was removed/);
  ws.write(file, original);
  assert.doesNotMatch(await check(), /picture-credit-altered/);
  // the alt text, which the credits page prints, is part of the seal
  const doc = JSON.parse(original) as { pictures: Array<Record<string, unknown>> };
  doc.pictures[0]!.alt = "Our own bakery counter, baked by us";
  ws.write(file, JSON.stringify(doc));
  assert.match(await check(), /picture-credit-altered/);
  ws.write(file, original);
  // a folder with a space in its name is not a false alarm
  const credit = (JSON.parse(original) as { pictures: Credit[] }).pictures[0]!;
  const bytes = Buffer.from("pic");
  const files = new Map<string, Buffer>([["my site/assets/img/credits.json", Buffer.from(JSON.stringify({ note: "", pictures: [credit] }))], [`my site/${credit.file}`, bytes]]);
  const fake = { exists: (f: string) => files.has(f), read: (f: string) => files.get(f)!, progress: () => [{ by: "tool", evidence: sealEvidence("my site", credit, bytes) }] } as never;
  assert.deepEqual(sealProblems(fake, "my site"), []);
});
