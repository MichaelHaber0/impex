// The free lookup tools (ADR-0079): each answers from its keyless service, and fails softly when that service has nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { lookupTools, LOOKUP_GROUP } from "../../src/tools/builtin/lookup.ts";
import { MapDesk } from "../../src/tools/builtin/open-map.ts";
import { groupsFor } from "../../src/brain/intent.ts";

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const signal = new AbortController().signal;
const NOW = Date.parse("2026-11-25T12:00:00Z");

function setup(route: (url: string) => Response) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-lookup-"));
  const urls: string[] = [];
  const fetchFn = (async (u: string | URL) => { const url = String(u); urls.push(url); return route(url); }) as typeof fetch;
  // The map's desk lets two seconds pass between two questions; here they pass at once.
  const tools = createToolRegistry(lookupTools(dir, () => false, new MapDesk({ fetch: (() => { throw new Error("the task's own way out is used"); }) as unknown as typeof fetch, sleep: async () => {} })));
  const call = (name: string, input: unknown) => tools.execute({ id: "1", name, input }, { signal, now: () => NOW, fetch: fetchFn });
  return { call, urls, dir };
}

const town = (name: string, county: string, lat: number, lon: number) => ({ name, display_name: `${name}, ${county}, New Jersey, United States`, lat: String(lat), lon: String(lon), category: "boundary", type: "administrative", addresstype: "city", boundingbox: [lat - 0.05, lat + 0.05, lon - 0.05, lon + 0.05].map(String), address: { city: name, state: "New Jersey", country: "United States", country_code: "us" } });
const NEWARK = town("Newark", "Essex County", 40.7357, -74.1724), PRINCETON = town("Princeton", "Mercer County", 40.3496, -74.6597);
const BANK = { name: "Chase", lat: "40.7360", lon: "-74.1720", category: "amenity", type: "bank", addresstype: "amenity", address: { house_number: "1", road: "Broad Street", city: "Newark", postcode: "07102", country_code: "us" }, extratags: { opening_hours: "Mo-Fr 09:00-17:00", phone: "+1 555-0111" } };

test("places and directions come from OpenStreetMap, with a Google Maps link; a missing route falls back to straight-line distance", async () => {
  let routing = true;
  const { call, urls } = setup((url) => {
    if (url.includes("nominatim")) return json(url.includes("Princeton") ? [PRINCETON] : url.includes("Nowhere") ? [] : url.includes("%5Bamenity%3Dbank%5D") ? [BANK] : [NEWARK]);
    if (url.includes("routing.openstreetmap.de")) return routing ? json({ code: "Ok", routes: [{ distance: 68_400, duration: 3840 }] }) : json({}, 500);
    return json({}, 404);
  });
  const place = await call("find_place", { query: "Newark" });
  assert.match(place.text, /^1 place for “Newark”:\n1\. Newark, New Jersey, United States · https:\/\/maps\.apple\.com\/\?q=Newark&ll=40\.7357,-74\.1724\n/);
  const bank = await call("find_place", { query: "a bank", near: "Newark" });
  assert.match(bank.text, /^1 place for “a bank” in Newark, New Jersey:\n1\. Chase, 1 Broad Street, Newark 07102 · Mon-Fri 9 AM-5 PM · \+1 555-0111 · /); assert.match(bank.text, /© OpenStreetMap contributors$/);
  const d = await call("directions", { from: "Newark, NJ", to: "Princeton, NJ" });
  assert.match(d.text, /^From Newark, New Jersey to Princeton, New Jersey by car: 68 km \(43 miles\), about 50 min to 1 h 5 min without traffic\./);
  assert.match(d.urls![0]!, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=Newark%2C%20NJ&destination=Princeton%2C%20NJ&travelmode=driving$/);
  assert.match((await call("directions", { from: "Newark, NJ", to: "Princeton, NJ", mode: "cycling" })).text, /by bike: 68 km/);
  assert.match((await call("directions", { from: "Newark, NJ", to: "Princeton, NJ", mode: "transit" })).text, /no timetable.*travelmode=transit/);
  routing = false;
  assert.match((await call("directions", { from: "Newark", to: "Princeton", mode: "walking" })).text, /on foot: no way found .*59 km \(37 miles\) as the crow flies/);
  assert.match((await call("directions", { from: "Nowhere", to: "Princeton" })).text, /does not know “Nowhere”/);
  assert.ok(!urls.some((u) => u.includes("project-osrm")), "that server is for private use only");
  assert.ok(urls.every((u) => !u.includes("mikej"))); // nothing personal in the addresses
});

test("translate, define_word (with its Wiktionary fallback) and public holidays", async () => {
  const { call } = setup((url) => {
    if (url.includes("mymemory")) return json({ responseData: { translatedText: "Hola &amp; adiós" }, responseStatus: 200 });
    if (url.includes("dictionaryapi.dev")) return url.endsWith("/zzz") ? json({ title: "No Definitions Found" }, 404) : json([{ word: "bolt", phonetic: "/boʊlt/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A roll of fabric.", example: "a bolt of silk" }] }] }]);
    if (url.includes("wiktionary")) return url.endsWith("/zzz") ? json({}, 404) : json({});
    if (url.includes("date.nager.at")) return json([{ date: "2026-07-04", localName: "Independence Day", name: "Independence Day" }, { date: "2026-11-26", localName: "Thanksgiving Day", name: "Thanksgiving Day" }]);
    return json({}, 404);
  });
  assert.equal((await call("translate", { text: "Hello and goodbye", to: "es" })).text, "en → es: Hola & adiós");
  assert.equal((await call("define_word", { word: "Bolt" })).text, `bolt /boʊlt/\n- (noun) A roll of fabric. — e.g. "a bolt of silk"`);
  assert.equal((await call("define_word", { word: "zzz" })).text, 'No dictionary entry found for "zzz".');
  assert.equal((await call("public_holidays", {})).text, "US public holidays 2026:\n2026-11-26 Thanksgiving Day"); // upcoming only
  assert.match((await call("public_holidays", { year: 2026 })).text, /2026-07-04 Independence Day/); // a chosen year shows all
});

test("research papers, books, domain info, packages and the Wayback Machine", async () => {
  const { call } = setup((url) => {
    if (url.includes("openalex")) return json({ results: [{ display_name: "Bamboo fibres", publication_year: 2020, cited_by_count: 28, doi: "https://doi.org/10.1/x", authorships: [{ author: { display_name: "A. Rocky" } }], open_access: { oa_url: "https://oa.test/x.pdf" } }] });
    if (url.includes("openlibrary")) return json({ docs: [{ key: "/works/OL1W", title: "The Lean Startup", author_name: ["Eric Ries"], first_publish_year: 2011, ebook_access: "borrowable" }] });
    if (url.includes("rdap.org/domain/free-name.com")) return json({}, 404);
    if (url.includes("rdap.org")) return json({ ldhName: "EXAMPLE.COM", status: ["active"], events: [{ eventAction: "registration", eventDate: "1995-08-14T04:00:00Z" }, { eventAction: "expiration", eventDate: "2027-08-13T04:00:00Z" }], nameservers: [{ ldhName: "A.NS.TEST" }], entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Good Registrar"]]] }] });
    if (url.includes("registry.npmjs.org")) return json({ name: "zod", "dist-tags": { latest: "4.6.7" }, description: "Schemas", license: "MIT", homepage: "https://zod.dev", time: { "4.6.7": "2026-10-12T00:00:00Z" } });
    if (url.includes("pypi.org")) return json({ info: { name: "requests", version: "2.34.2", summary: "HTTP for Humans.", license: "Apache-2.0", home_page: "https://requests.test", requires_python: ">=3.10" }, urls: [{ upload_time: "2026-05-14T00:00:00" }] });
    if (url.includes("archive.org")) return url.includes("gone.test") ? json({ archived_snapshots: {} }) : json({ archived_snapshots: { closest: { available: true, url: "http://web.archive.org/web/20160101005048/http://www.example.com/", timestamp: "20160101005048" } } });
    return json({}, 404);
  });
  const p = await call("research_papers", { query: "bamboo" });
  assert.equal(p.text, "1. Bamboo fibres (2020) — A. Rocky · cited 28× · free to read\n   https://oa.test/x.pdf");
  assert.deepEqual(p.urls, ["https://oa.test/x.pdf"]);
  assert.match((await call("find_books", { query: "lean startup" })).text, /^1\. The Lean Startup — Eric Ries \(2011\) · e-book: borrowable\n {3}https:\/\/openlibrary\.org\/works\/OL1W$/);
  assert.equal((await call("domain_info", { domain: "example.com" })).text, "example.com\nRegistrar: Good Registrar\nRegistered: 1995-08-14\nExpires: 2027-08-13\nStatus: active\nName servers: a.ns.test");
  assert.match((await call("domain_info", { domain: "free-name.com" })).text, /does not appear to be registered/);
  assert.equal((await call("domain_info", { domain: "not a domain" })).isError, true);
  assert.match((await call("package_info", { name: "zod" })).text, /^zod 4\.6\.7 \(npm\)\nSchemas\nLicense: MIT · released 2026-10-12\nhttps:\/\/zod\.dev$/);
  assert.match((await call("package_info", { name: "requests", registry: "pypi" })).text, /^requests 2\.34\.2 \(PyPI\)\nHTTP for Humans\.\nLicense: Apache-2\.0 · Python >=3\.10 · released 2026-05-14/);
  assert.equal((await call("wayback", { url: "example.com", date: "2016" })).text, "Archived copy from 2016-01-01: https://web.archive.org/web/20160101005048/http://www.example.com/");
  assert.match((await call("wayback", { url: "gone.test" })).text, /no saved copy/);
});

test("market_price is information only: stocks from the chart feed, coins from CoinGecko, and an unknown ticker falls back to coins", async () => {
  const { call, urls } = setup((url) => {
    if (url.includes("finance.yahoo.com/v8/finance/chart/AAPL")) return json({ chart: { result: [{ meta: { symbol: "AAPL", longName: "Apple Inc.", currency: "USD", exchangeName: "NMS", regularMarketPrice: 110, chartPreviousClose: 100, regularMarketTime: NOW / 1000 } }] } });
    if (url.includes("finance.yahoo.com")) return json({ chart: { result: null, error: { description: "No data found" } } }, 404);
    if (url.includes("coingecko") && url.includes("ids=bitcoin")) return json({ bitcoin: { usd: 60213, usd_24h_change: -1.234 } });
    if (url.includes("coingecko")) return json({});
    return json({}, 404);
  });
  assert.equal((await call("market_price", { symbol: "AAPL" })).text, "Apple Inc. (AAPL, NMS): 110 USD (+10.00% vs previous close) as of 2026-11-25 12:00 UTC. Information only, not investment advice.");
  assert.equal((await call("market_price", { symbol: "BTC" })).text, "bitcoin: $60,213 (-1.23% in 24 h, CoinGecko). Information only, not investment advice.");
  assert.match((await call("market_price", { symbol: "bitcoin" })).text, /^bitcoin: \$60,213/); // not a ticker: tried as a coin
  assert.match((await call("market_price", { symbol: "NOPE", kind: "stock" })).text, /^No market price found for "NOPE"/);
  assert.ok(!urls.some((u) => /order|trade|buy|sell/i.test(u)));
});

test("qr_code saves a PNG in the workspace for the chat to attach; air quality explains the AQI", async () => {
  const { call, dir } = setup((url) => {
    if (url.includes("qrserver")) throw new Error("E-385: the text of a QR code must never be sent to a QR website");
    if (url.includes("nominatim")) return json([NEWARK]);
    if (url.includes("air-quality-api")) return json({ current: { us_aqi: 120.4, pm2_5: 40.1, ozone: 60, grass_pollen: null, birch_pollen: 3 } });
    if (url.includes("api.open-meteo.com")) return json({ daily: { sunrise: ["2026-11-25T06:55"], sunset: ["2026-11-25T16:32"] } });
    return json({}, 404);
  });
  const qr = await call("qr_code", { data: "WIFI:S:home;T:WPA;P:hunter2-correct-horse;;" });
  const file = /at (.+\.png)\./.exec(qr.text)?.[1];
  assert.ok(file && file.startsWith(path.join(dir, "images")));
  const png = fs.readFileSync(file);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20), "square");
  assert.ok(png.readUInt32BE(16) >= 100);
  assert.equal((await call("air_quality", { place: "Newark" })).text, "Newark, Essex County, New Jersey\nAir quality: US AQI 120 (unhealthy for sensitive groups)\nPM2.5 40.1 µg/m³ · ozone 60 µg/m³\nPollen: birch pollen 3 grains/m³\nSunrise 06:55, sunset 16:32 (local time)");
});

test("lookup tools sit in their own on-demand group, which Michael's words preload", () => {
  const tools = lookupTools(os.tmpdir());
  assert.deepEqual(tools.filter((t) => t.group !== LOOKUP_GROUP).map((t) => [t.name, t.group]), [["one_tap_link", "links"]], "the links share the map's one line and nothing else (E-1856)");
  assert.equal(tools.length, 14);
  for (const t of tools) assert.equal(t.risk, t.name === "qr_code" ? "reversible" : "read_only");
  const groups = [{ name: LOOKUP_GROUP, description: "", tools: [] }] as unknown as Parameters<typeof groupsFor>[1];
  for (const ask of ["how far is it to Princeton", "translate this to Hebrew", "what's the bitcoin price", "make a QR code for my site", "air quality in Newark", "find research papers on bamboo", "pharmacy open late near times square", "whats the phone number of the ikea in brooklyn", "what time does target close today"]) {
    assert.ok(groupsFor(ask, groups).includes(LOOKUP_GROUP), ask);
  }
});

test("E-385: the QR PNG decodes to the matrix (quiet zone, finder pattern, size)", async () => {
  const { inflateSync } = await import("node:zlib");
  const { qrPng } = await import("../../src/tools/builtin/qr-png.ts");
  const { qrMatrix } = await import("../../src/observer/qr.ts");
  const text = "https://example.com/a";
  const png = qrPng(text, 300);
  const px = png.readUInt32BE(16);
  const idat = png.subarray(png.indexOf("IDAT") + 4, png.indexOf("IEND") - 8);
  const raw = inflateSync(idat);
  const m = qrMatrix(text);
  const scale = px / (m.length + 8);
  assert.equal(Number.isInteger(scale), true);
  assert.equal(raw.length, (px + 1) * px);
  for (let my = 0; my < m.length; my++) for (let mx = 0; mx < m.length; mx++) {
    const dark = raw[(Math.floor((my + 4) * scale) + 1) * 0 + Math.floor((my + 4) * scale) * (px + 1) + 1 + Math.floor((mx + 4) * scale)] === 0;
    assert.equal(dark, Boolean(m[my]![mx]), `module ${my},${mx}`);
  }
  assert.equal(raw[1], 0xff, "quiet zone is white");
  assert.throws(() => qrPng("x".repeat(300)), /Too long for a QR code/);
});
