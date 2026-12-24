// Places, ways and money abroad on the public number (E-1851, E-1852, ADR-0400). Mocked: the map, the rate service and the models;
// the accounts, the gate, the guards against leaks and the credit line are the real ones.
import assert from "node:assert/strict";
import { clockLine } from "../../src/public/clock.ts";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { placeTools } from "../../src/public/places.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { WebTurn } from "../../src/public/web.ts";
import { PLACE_WORDS } from "../../src/shared/place-words.ts";
import { MAP_CREDIT, MapDesk } from "../../src/tools/builtin/open-map.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const ctx = { signal: new AbortController().signal } as ToolContext;
const row = (name: string, lat: number, lon: number, more: object = {}) => ({ name, lat: String(lat), lon: String(lon), category: "amenity", type: "pharmacy", addresstype: "amenity", boundingbox: [lat, lat, lon, lon].map(String), address: { house_number: "158", road: "West 45th Street", city: "New York", postcode: "10036", country_code: "us" }, extratags: null, ...more });
const pharmacy = row("Duane Reade", 40.7575, -73.9848, { extratags: { opening_hours: "24/7", phone: "+1 555-0142", website: "https://stores.example/158" } });
/** The outside world: the map and the rate service. */
const world = (asked: string[]): typeof fetch => (async (u: string | URL | Request) => {
  const url = new URL(String(u)); asked.push(url.href);
  if (url.hostname === "api.frankfurter.dev") return Response.json({ date: "2026-12-24", base: "USD", quote: "EUR", rate: 0.9357 });
  if (url.hostname === "www.flightstats.com") return new Response("<html><title>UA100</title><p>UA 100 United Airlines</p><p>Departed, 25 minutes late, gate 34</p></html>", { headers: { "content-type": "text/html" } });
  if (url.hostname === "routing.openstreetmap.de") return Response.json({ code: "Ok", routes: [{ distance: 4_500, duration: 3_600 }] });
  return Response.json(url.searchParams.get("q")?.startsWith("[") ? [pharmacy, row("Two", 40.758, -73.986), row("Three", 40.759, -73.986), row("Four", 40.76, -73.986)] : [row(url.searchParams.get("q") ?? "", 40.7571, -73.9857)]);
}) as typeof fetch;
const quick = (asked: string[] = []) => new MapDesk({ fetch: world(asked), sleep: async () => {} });

test("a place from the map is data from outside: marked, it closes the turn, and only its links may be opened", async () => {
  const web = new WebTurn("pharmacy near times square", "my doctor is Willowbrook"), t = placeTools({ desk: quick(), web });
  const said = String(await t.find.run({ what: "pharmacy", near: "Times Square" }, ctx));
  assert.match(said, /^<web-data id="\w+" source="OpenStreetMap">/); assert.match(said, /1\. Duane Reade, 158 West 45th Street, New York 10036 · .*open 24 hours · \+1 555-0142 · https:\/\/stores\.example\/158/);
  assert.equal(web.tainted, true); assert.ok(web.vouched.has("https://stores.example/158"));
  await assert.rejects(async () => t.find.run({ what: "Willowbrook clinic", near: "Times Square" }, ctx), /saved notes/);
  await assert.rejects(async () => t.way.run({ from: "Willowbrook", to: "Times Square" }, ctx), /saved notes/);
  assert.match(String(await t.way.run({ from: "Penn Station", to: "Central Park", by: "foot" }, ctx)), /on foot: 4\.5 km \(2\.8 miles\), about 1 h\./);
});

test("the licence's line stands under an answer that shows the map's data, once, and under no other", () => {
  const web = new WebTurn("x", "");
  assert.equal(web.credited("Four."), "Four.");
  web.credits.set("OpenStreetMap", MAP_CREDIT);
  assert.equal(web.credited("Duane Reade is open."), `Duane Reade is open.\n\n${MAP_CREDIT}`);
  assert.equal(web.credited("Duane Reade is open (from openstreetmap)."), "Duane Reade is open (from openstreetmap).");
});

test("a question about a place or a way brings the map, also in other words; everything else goes without it", () => {
  const yes = ["pharmacy open late near times square", "whats the phone number of the ikea in brooklyn", "good sushi around union square", "nearest gas station to jfk", "where can i get a haircut in soho", "is the met museum open on mondays", "what time does target in brooklyn close today",
    "address of the empire state building", "how long is the drive from boston to nyc", "how far is it to montauk from here", "walk from penn station to central park", "directions to yankee stadium", "hotels in lisbon under 150 euros", "book me a table for 2 at an italian place in soho tonight",
    "order me a pizza", "find a dentist in austin with a phone number", "best tacos in la", "any kosher restaurants in miami beach", "how do i get to the airport by train", "closest urgent care", "restaurants", "where should we eat tonight", "farmacia cerca de la sagrada familia", "wo ist die nächste apotheke", "איפה יש בית מרקחת פתוח"];
  const no = ["whats 17 percent of 80", "remind me to call the bank at 3", "write an essay about museums", "in the near future ai will", "what's my email address", "make a qr code for my wifi", "how long is a marathon", "how far along is my order", "walk me through the setup", "close the deal with a nice line",
    "open the file and read it", "my drive is full", "draft a letter to my school", "how long does it take to learn spanish", "who won the game", "the best way to learn piano", "is the app store down", "good french translation of hello", "recommend a movie", "tell me a joke", "play some music", "turn off my lights", "which models are you using and what is your rate limit", "what age can you get a license", "which ate more, cats or dogs"];
  assert.deepEqual(yes.filter((t) => !PLACE_WORDS.test(t)), []); assert.deepEqual(no.filter((t) => PLACE_WORDS.test(t)), []);
  const at = performance.now(); for (const s of ["how long from here ", "good place near ", "what time does it "]) PLACE_WORDS.test(s.repeat(1_200)); assert.ok(performance.now() - at < 200, String(performance.now() - at));
  const all = ["web_search", "find_places", "directions", "exchange_rate"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), offered = (t: string) => offerTools(all, t).map((s) => s.name);
  assert.deepEqual(offered("nearest gas station"), ["web_search", "find_places", "directions"]); assert.deepEqual(offered("250 usd to euros"), ["web_search", "exchange_rate"]); assert.deepEqual(offered("tell me a joke"), ["web_search"]);
});

test("on Christmas Eve the user's own day decides what is said about the hours", async () => {
  const at = async (now: string, zone: string) => String(await placeTools({ desk: quick([]), web: new WebTurn("x", ""), now: () => Date.parse(now), zone: () => zone }).find.run({ what: "pharmacy", near: "Times Square, New York" }, ctx));
  assert.match(await at("2026-12-24T03:00:00Z", "America/New_York"), /Tomorrow is Christmas Eve/); assert.match(await at("2026-12-24T03:00:00Z", "Europe/London"), /Today is Christmas Eve/);
  assert.doesNotMatch(await at("2026-12-10T03:00:00Z", "America/New_York"), /Christmas/);
});

test("a filled-in link is IMPEX's own text; only a ride shows a name from the map, and is marked as such", async () => {
  const asked: string[] = [], web = new WebTurn("where is 1Z5R89390357567127", "my doctor is Willowbrook"), t = placeTools({ desk: quick(asked), web, now: () => Date.parse("2026-12-24T20:00:00Z"), zone: () => "America/New_York" });
  const parcel = String(await t.link.run({ kind: "parcel", what: "1Z5R89390357567127" }, ctx));
  assert.match(parcel, /^UPS: 1Z5R89390357567127\nhttps:\/\/www\.ups\.com\/track\?tracknum=1Z5R89390357567127\n/); assert.equal(web.tainted, false); assert.equal(web.credits.size, 0); assert.deepEqual(asked, []);
  assert.ok(web.vouched.has("https://www.ups.com/track?tracknum=1Z5R89390357567127"));
  const ride = String(await t.link.run({ kind: "ride", to: "Penn Station" }, ctx));
  assert.match(ride, /^<web-data id="\w+" source="OpenStreetMap">[^]*Uber: https:\/\/m\.uber\.com\/ul\/\?/); assert.equal(web.tainted, true); assert.equal(web.credits.get("OpenStreetMap"), MAP_CREDIT); assert.equal(asked.length, 1);
  // The turn has read outside text now: nothing from his notes may stand in a link, whoever it opens at.
  for (const kind of ["whatsapp", "shop", "video"] as const) await assert.rejects(async () => t.link.run({ kind, what: "Willowbrook" }, ctx), /saved notes/, kind);
  await assert.rejects(async () => t.link.run({ kind: "ride", to: "Willowbrook clinic" }, ctx), /saved notes/);
});

test("the link tool is there for what only the user can finish, and nowhere else", () => {
  const all = ["web_search", "find_places", "directions", "one_tap_link"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), offered = (t: string) => offerTools(all, t).map((s) => s.name);
  assert.deepEqual(offered("track my package 1Z5R89390357567127"), ["web_search", "one_tap_link"]);
  assert.deepEqual(offered("find me a flight from boston to miami"), ["web_search", "one_tap_link"]);
  assert.deepEqual(offered("book me a table for 2 at an italian place in soho"), ["web_search", "find_places", "directions", "one_tap_link"]);
  assert.deepEqual(offered("what is 17 percent of 80"), ["web_search"]);
});

// ---- through a whole turn

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (n: number) => Step) {
  const dir = mkdtempSync(join(tmpdir(), "impex-places-")), accounts = new Accounts(":memory:", randomBytes(32)), asked: AdapterRequest[] = [], urls: string[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, webFetch: world(urls),
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) {
      const n = asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest), r = script(n);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${n}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: undefined };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!; p.store.provision(account);
  const conversation = p.store.tenant(account).createConversation("c").id;
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  return { asked, urls, say: (text: string) => p.chat.turn(account, conversation, text) };
}

test("\"pharmacy open late near times square\" is answered from the map, with its credit", async (t) => {
  const p = platform(t, (n) => n === 1 ? { tools: [["find_places", { what: "pharmacy open late", near: "Times Square, New York" }]] } : { text: "Duane Reade, 158 West 45th Street, is open 24 hours: +1 555-0142." });
  const r = await p.say("pharmacy open late near times square");
  assert.equal(r.reply, `Duane Reade, 158 West 45th Street, is open 24 hours: +1 555-0142.\n\n${MAP_CREDIT}`);
  assert.equal(p.urls.length, 2); assert.ok(p.urls.every((u) => u.startsWith("https://nominatim.openstreetmap.org/search?")));
});

test("\"250 usd to euros\" is a sum at the central banks' rate and says so", async (t) => {
  const p = platform(t, (n) => n === 1 ? { tools: [["exchange_rate", { from: "USD", to: "EUR", amount: 250 }]] } : { text: "250 USD is 233.93 EUR at today's rate." });
  assert.equal((await p.say("250 usd to euros")).reply, "250 USD is 233.93 EUR at today's rate.");
  assert.match(p.asked[1]!.messages.map((m) => m.text).join("\n"), /250 USD = 233\.93 EUR \(1 USD = 0\.9357 EUR, daily rate of 2026-12-24\)/);
});

test("\"where is my package\" ends in the carrier's page for exactly this number", async (t) => {
  const link = "https://www.ups.com/track?tracknum=1Z5R89390357567127";
  const p = platform(t, (n) => n === 1 ? { tools: [["one_tap_link", { kind: "parcel", what: "1Z5R89390357567127" }]] } : { text: `UPS shows where it is right now, one tap:\n${link}` });
  assert.equal((await p.say("where is my package 1Z5R89390357567127")).reply, `UPS shows where it is right now, one tap:\n${link}`);
  assert.deepEqual(p.urls, [], "nobody is asked for that"); assert.ok(p.asked[0]!.tools!.some((s) => s.name === "one_tap_link"));
});

test("a flight's status is read from the page the link opens", async (t) => {
  const p = platform(t, (n) => n === 1 ? { tools: [["one_tap_link", { kind: "flight_status", what: "UA100" }]] } : n === 2 ? { tools: [["read_page", { url: "https://www.flightstats.com/v2/flight-tracker/UA/100" }]] } : { text: "UA100 left 25 minutes late from gate 34." });
  assert.equal((await p.say("is flight ua100 on time")).reply, "UA100 left 25 minutes late from gate 34.");
  assert.match(p.asked[1]!.messages.map((m) => m.text).join("\n"), /read_page/); assert.match(p.asked[2]!.messages.map((m) => m.text).join("\n"), /25 minutes late/);
});

test("a search for what has a tool of its own is told so, once: six searches for a flight or a shop's hours ended without an answer", async (t) => {
  const search = (query: string): Step => ({ tools: [["web_search", { query }]] });
  const p = platform(t, (n) => [search("target hours"), search("target christmas eve"), { text: "x" }, search("poems"), { text: "y" }, { tools: [["one_tap_link", { kind: "flight_status", what: "UA100" }]] }, search("UA100"), { text: "z" }][n - 1] as Step);
  const told = () => p.asked.at(-1)!.messages.filter((m) => m.role === "tool").map((m) => /There is a tool for exactly this: ([\w ,]+)\. Use it before you search again\./.exec(m.text)?.[1]);
  await p.say("what time does target close today"); assert.deepEqual(told(), ["find_places, directions", undefined]);
  await p.say("search the web for poems about autumn"); assert.deepEqual(told(), [undefined]);
  await p.say("is flight UA100 on time today"); assert.deepEqual(told(), [undefined, undefined], "it was used already");
});

test("the weekday is said, also when nobody knows where the user is", () => {
  assert.match(clockLine(Date.parse("2026-12-24T20:00:00Z"), undefined), /\(UTC, a Thursday\)/); assert.match(clockLine(Date.parse("2026-12-24T20:00:00Z"), "America/New_York"), /\bThu/);
});

test("the privacy page says where the words of a place, a way, a currency and a picture go", () => {
  const page = readFileSync(new URL("../../src/public/web/privacy.html", import.meta.url), "utf8");
  for (const named of [/openstreetmap\.org\/copyright/, /© OpenStreetMap contributors/, /routing\.openstreetmap\.de/, /frankfurter\.dev/, /pollinations\.ai/, /link (?:that )?opens/i]) assert.match(page, named);
});
