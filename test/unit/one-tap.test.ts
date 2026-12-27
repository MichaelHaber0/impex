// Links that open the right site or app already filled in (E-1856, ADR-0400), for both of IMPEX's lines. No network and no model:
// the map is a stand-in. Each form was tried live on 2026-12-24 (docs/decisions/0400-*.md says which ones a program may not open).
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINK_WORDS } from "../../src/shared/link-words.ts";
import { LINK_KINDS, linkFor, type LinkDesk, type LinkWish } from "../../src/tools/builtin/one-tap.ts";

const signal = new AbortController().signal;
const now = () => Date.parse("2026-12-24T20:00:00Z");
const asked: string[] = [];
const desk: LinkDesk = { now, zone: () => "America/New_York", spot: async (p) => { asked.push(p); return /nowhere/.test(p) ? undefined : { name: "Grand Central Terminal, New York", lat: 40.75273, lon: -73.97723 }; } };
const urls = async (i: LinkWish) => (await linkFor(i, desk, signal)).urls;
const said = async (i: LinkWish) => (await linkFor(i, desk, signal)).text;

test("flights, hotels: the places and days stand in the link, and what is missing is asked for", async () => {
  for (const kind of ["flight", "hotel"] as const) assert.match(await said({ kind, from: "Boston", to: "Miami" }), /only on that page, a search will not find them: answer now/);
  assert.deepEqual(await urls({ kind: "flight", from: "Boston", to: "Miami", date: "2027-01-15", until: "2027-01-20", people: 2 }), ["https://www.google.com/travel/flights?q=flights+from+Boston+to+Miami+on+2027-01-15+through+2027-01-20+for+2+adults"]);
  assert.deepEqual(await urls({ kind: "flight", from: "JFK", to: "Tel Aviv", date: "2027-02-03" }), ["https://www.google.com/travel/flights?q=one+way+flights+from+JFK+to+Tel+Aviv+on+2027-02-03"]);
  assert.deepEqual(await urls({ kind: "flight", from: "Boston", what: "Miami" }), ["https://www.google.com/travel/flights?q=flights+from+Boston+to+Miami"], "a small model puts the destination in either field");
  assert.match(await said({ kind: "flight", from: "Boston", to: "Miami", date: "2027-01-15", until: "2027-01-20", people: 2 }), /^Google Flights: Boston to Miami, Fri, Jan 15 to Wed, Jan 20, 2 people\nhttps:\/\/\S+\n.*(?:not|nothing).*book/is);
  await assert.rejects(urls({ kind: "flight", to: "Miami" }), /`from`/); await assert.rejects(urls({ kind: "flight", from: "Boston" }), /`to`/);
  assert.deepEqual(await urls({ kind: "hotel", to: "Miami", date: "2027-01-15", until: "2027-01-20" }), ["https://www.google.com/travel/hotels?q=hotels+in+Miami+from+2027-01-15+to+2027-01-20"]);
  assert.deepEqual(await urls({ kind: "hotel", what: "Hilton", to: "Miami" }), ["https://www.google.com/travel/hotels?q=Hilton+in+Miami"]);
  assert.match(await said({ kind: "hotel", to: "Miami", people: 4 }), /4 people.*set|set.*4/is, "the page starts with two guests whatever the link says");
});

test("a day that is over, that does not exist or that comes before the first is refused with today's date", async () => {
  await assert.rejects(urls({ kind: "flight", from: "Boston", to: "Miami", date: "2026-12-20" }), /2026-12-20 is over.*today is 2026-12-24/i);
  await assert.rejects(urls({ kind: "hotel", to: "Miami", date: "2027-02-30" }), /2027-02-30/);
  await assert.rejects(urls({ kind: "hotel", to: "Miami", date: "2027-01-20", until: "2027-01-15" }), /before/);
  assert.equal((await urls({ kind: "table", what: "Nobu", date: "2026-12-24", time: "21:00" })).length, 1, "today is not over");
  // In Auckland it is already the 25th, and here still the 24th: the user's own day counts.
  const there = { ...desk, zone: () => "Pacific/Auckland" };
  await assert.rejects(linkFor({ kind: "table", what: "Nobu", date: "2026-12-24" }, there, signal), /today is 2026-12-25/i);
});

test("a flight's status by its number, also with the airline's name", async () => {
  for (const [what, end] of [["UA100", "UA/100"], ["ua 100", "UA/100"], ["United 100", "UA/100"], ["united airlines flight 100", "UA/100"], ["Delta flight #1234", "DL/1234"], ["El Al 26", "LY/26"], ["B6 0915", "B6/915"], ["jetblue 915", "B6/915"]] as const)
    assert.deepEqual(await urls({ kind: "flight_status", what }), [`https://www.flightstats.com/v2/flight-tracker/${end}`], what);
  assert.deepEqual(await urls({ kind: "flight_status", what: "UA100", date: "2026-12-25" }), ["https://www.flightstats.com/v2/flight-tracker/UA/100?year=2026&month=12&date=25"]);
  assert.match((await linkFor({ kind: "flight_status", what: "UA100" }, { ...desk, reader: "read_page" }, signal)).text, /read_page/, "the page can be read: the status itself is the answer");
  for (const what of ["the flight from Boston", "100", "Zebra Air 12", ""]) await assert.rejects(urls({ kind: "flight_status", what }), /UA100/, what);
});

test("a ride opens Uber and Lyft at the place itself; the map is asked once for each place, never without need", async () => {
  asked.length = 0;
  const [uber, lyft] = await urls({ kind: "ride", to: "Grand Central" });
  const u = new URL(uber!).searchParams, l = new URL(lyft!);
  assert.match(uber!, /^https:\/\/m\.uber\.com\/ul\/\?action=setPickup&pickup=my_location&/); assert.deepEqual([u.get("dropoff[formatted_address]"), u.get("dropoff[latitude]"), u.get("dropoff[longitude]")], ["Grand Central Terminal, New York", "40.75273", "-73.97723"]);
  assert.equal(l.origin + l.pathname, "https://lyft.com/ride"); assert.equal(l.searchParams.get("destination[latitude]"), "40.75273");
  assert.deepEqual(asked, ["Grand Central"]);
  const both = new URL((await urls({ kind: "ride", from: "12 Main Street, Queens", to: "Grand Central" }))[0]!).searchParams;
  assert.equal(both.get("pickup"), null); assert.equal(both.get("pickup[latitude]"), "40.75273"); assert.equal(both.get("pickup[formatted_address]"), "Grand Central Terminal, New York");
  // The map does not know it: Uber gets the words, Lyft can do nothing with words.
  const blind = await linkFor({ kind: "ride", to: "nowhere special" }, desk, signal);
  assert.equal(blind.urls.length, 1); assert.equal(new URL(blind.urls[0]!).searchParams.get("dropoff[formatted_address]"), "nowhere special"); assert.match(blind.text, /address again|type/i);
  await assert.rejects(urls({ kind: "ride" }), /`to`/);
});

test("a table, a delivery, a product, a film, a concert, a song, a video, an app, a job, a home, a WhatsApp text", async () => {
  const table = new URL((await urls({ kind: "table", what: "sushi", to: "Boston", date: "2026-12-31", time: "19:30", people: 4 }))[0]!);
  assert.equal(table.origin + table.pathname, "https://www.opentable.com/s"); assert.deepEqual(["term", "covers", "dateTime", "latitude", "shouldUseLatLongSearch"].map((k) => table.searchParams.get(k)), ["sushi", "4", "2026-12-31T19:30:00", "40.75273", "true"]);
  assert.deepEqual(await urls({ kind: "table", what: "Nobu", to: "nowhere" }), ["https://www.opentable.com/s?term=Nobu+nowhere&covers=2"]);
  assert.deepEqual(await urls({ kind: "food", what: "pepperoni pizza" }), ["https://www.doordash.com/search/store/pepperoni%20pizza/", "https://www.ubereats.com/search?q=pepperoni+pizza"]);
  assert.deepEqual(await urls({ kind: "shop", what: "usb c cable" }), ["https://www.amazon.com/s?k=usb+c+cable", "https://www.google.com/search?udm=28&q=usb+c+cable"]);
  for (const [shop, start] of [["Target", "https://www.target.com/s?searchTerm="], ["best buy", "https://www.bestbuy.com/site/searchpage.jsp?st="], ["Walmart.com", "https://www.walmart.com/search?q="], ["eBay", "https://www.ebay.com/sch/i.html?_nkw="], ["IKEA", "https://www.ikea.com/us/en/search/?q="], ["the home depot", "https://www.homedepot.com/s/"], ["Etsy", "https://www.etsy.com/search?q="], ["instacart", "https://www.instacart.com/store/s?k="], ["Costco", "https://www.costco.com/s?keyword="]] as const) {
    const [one, ...more] = await urls({ kind: "shop", what: "lamp", shop }); assert.equal(one, `${start}lamp`, shop); assert.equal(more.length, 0);
  }
  assert.deepEqual(await urls({ kind: "shop", what: "salsa", shop: "Trader Joe's" }), ["https://www.google.com/search?udm=28&q=salsa+Trader+Joe%27s"]);
  assert.deepEqual(await urls({ kind: "watch", what: "Dune Part Two" }), ["https://www.justwatch.com/us/search?q=Dune+Part+Two"]);
  assert.deepEqual(await urls({ kind: "cinema", what: "Dune" }), ["https://www.fandango.com/search?q=Dune"]);
  assert.deepEqual(await urls({ kind: "tickets", what: "Billy Joel" }), ["https://www.ticketmaster.com/search?q=Billy+Joel"]);
  assert.deepEqual(await urls({ kind: "music", what: "billie jean" }), ["https://music.apple.com/us/search?term=billie+jean", "https://open.spotify.com/search/billie%20jean"]);
  assert.deepEqual(await urls({ kind: "video", what: "how to tie a tie" }), ["https://www.youtube.com/results?search_query=how+to+tie+a+tie"]);
  assert.deepEqual(await urls({ kind: "app", what: "duolingo" }), ["https://apps.apple.com/us/iphone/search?term=duolingo"]);
  assert.deepEqual(await urls({ kind: "jobs", what: "barista", to: "Boston, MA" }), ["https://www.indeed.com/jobs?q=barista&l=Boston%2C+MA", "https://www.linkedin.com/jobs/search?keywords=barista&location=Boston%2C+MA"]);
  assert.deepEqual(await urls({ kind: "homes", what: "rent", to: "Boston, MA" }), ["https://www.zillow.com/homes/for_rent/Boston,-MA_rb/"]);
  assert.deepEqual(await urls({ kind: "homes", to: "Boston, MA" }), ["https://www.zillow.com/homes/for_sale/Boston,-MA_rb/"]);
  assert.deepEqual(await urls({ kind: "whatsapp", what: "I'm late, sorry!" }), ["https://wa.me/?text=I%27m%20late%2C%20sorry%21"]);
  assert.match(await said({ kind: "whatsapp", what: "I'm late" }), /pick|choose/i, "the user picks who gets it: no number is put in");
  for (const kind of LINK_KINDS) if (kind !== "homes") await assert.rejects(urls({ kind }), /`(?:what|to|from)`|UA100|tracking number/, kind);
});

test("a parcel: the carrier's page, and the truth that the status stands only there", async () => {
  const t = await said({ kind: "parcel", what: "1Z5R89390357567127" });
  assert.match(t, /^UPS: 1Z5R89390357567127\nhttps:\/\/www\.ups\.com\/track\?tracknum=1Z5R89390357567127\n/); assert.match(t, /only (?:on|there)/i);
  assert.equal((await urls({ kind: "parcel", what: "9261292700768711948021" })).length, 2);
  const wrong = await linkFor({ kind: "parcel", what: "1Z5R89390357567126" }, desk, signal);
  assert.match(wrong.text, /looks like a UPS number, but .*wrong/i); assert.deepEqual(wrong.urls, ["https://t.17track.net/en#nums=1Z5R89390357567126"]);
  assert.deepEqual(await urls({ kind: "parcel", what: "RB123456785GB" }), ["https://t.17track.net/en#nums=RB123456785GB"]);
  assert.deepEqual(await urls({ kind: "parcel", what: "1Z5R89390357567127, TBA502887274000 and 9505511069605048600624" }), ["https://www.ups.com/track?tracknum=1Z5R89390357567127", "https://track.amazon.com/tracking/TBA502887274000", "https://tools.usps.com/go/TrackConfirmAction?tLabels=9505511069605048600624"]);
});

test("nothing that is written into a field leaves its place in the link: same site, same page, the words unchanged", async () => {
  const nasty = ["a&b=c#d?e", "//evil.example/x", "../../account", "@evil.example", "x\ny: z", "100% \"free\" <b>", "\u202Egnp.exe", "קפה טוב", "https://evil.example/?q=1"];
  const HOSTS = /^(?:www\.(?:google|doordash|ubereats|amazon|opentable|justwatch|fandango|ticketmaster|youtube|indeed|linkedin|zillow)\.com|(?:music|apps)\.apple\.com|open\.spotify\.com|wa\.me|m\.uber\.com|lyft\.com)$/;
  for (const what of nasty) for (const kind of LINK_KINDS) {
    if (kind === "parcel" || kind === "flight_status") { await assert.rejects(urls({ kind, what }), /./, `${kind} ${what}`); continue; }
    for (const u of await urls({ kind, what, from: what, to: what, shop: what })) {
      const url = new URL(u); assert.equal(url.protocol, "https:"); assert.match(url.hostname, HOSTS, u); assert.equal(url.hash, "", u); assert.ok(!/[\s\u202E<>"]/.test(u), u);
      assert.ok(!/\/\.\.?(?:\/|$)/.test(url.pathname) && !url.pathname.includes("evil.example/x"), u);
    }
  }
  await assert.rejects(urls({ kind: "shop", what: "x".repeat(501) }), /long/);
});

test("the words that ask for such a link, in many forms, and those that do not", () => {
  const yes = ["where's my package 1Z5R89390357567127", "track my ups package", "has my parcel arrived yet", "9505511069605048600624", "get me an uber to jfk", "call me a taxi", "book a lyft home", "i need a ride to the airport", "find me a flight from boston to miami on jan 15", "cheap flights to rome", "plane tickets to LA",
    "is flight ua100 on time", "flight status of delta 1234", "book a hotel in miami jan 15-20", "airbnb in paris for new years", "book a table for two at nobu tomorrow at 7", "make a dinner reservation for 4", "order me a pizza", "get me some chinese food delivered", "doordash me some tacos", "buy me a usb c cable", "order paper towels from target",
    "add milk to my amazon cart", "where can i buy a ps5", "where can i watch dune", "is severance on netflix", "movie tickets for dune tonight", "tickets to taylor swift", "concert tickets in boston", "play billie jean", "open spotify", "show me a video on how to tie a tie", "find a youtube video about black holes", "download duolingo for me", "find me a job as a barista in boston",
    "any job openings for nurses", "apartments for rent in boston", "houses for sale in austin under 500k", "send a whatsapp saying im late", "whatsapp my mom that i landed", "I can't track packages.", "I can't book rides or order food.",
    // Lists written after the rule was: what it missed at first.
    "did AA100 land", "table for 6 on friday night at an italian place", "im hungry order me something", "get me a burrito", "dominos delivery", "cheapest airpods online", "whats playing at the movies tonight", "what channel is the game on", "put on some jazz", "i need a tutorial video for excel", "download tiktok", "whos hiring near me", "looking for a 2 bedroom in brooklyn", "how much are houses in dallas",
    "any update on my package", "order a car to the airport for 5am", "fare to chicago on southwest next friday", "book the marriott downtown", "reserve a spot at eleven madison park for 8pm", "i want a pizza", "reorder my contacts lenses online", "whats on netflix tonight", "still no sign of my parcel", "fly me to paris", "order a large pepperoni from dominos", "is wicked still in theaters", "order flowers for my mom",
    "whos got my fedex", "how long til my amazon stuff comes", "can you get me a car", "roundtrip nyc to sf nov 3-9", "united 100 on time?", "somewhere to stay in vermont this weekend", "book dinner for 4 saturday", "where is the office streaming", "yankees tickets"];
  const no = ["what is 17 percent of 80", "keep track of my expenses", "play a game with me", "play trivia", "recommend a book", "order these numbers from low to high", "in order to win", "what is the capital of france", "remind me to call mom at 5", "write a poem about a hotel", "my job is boring", "what does a nurse do", "how do i get better at chess",
    "make a table of planets", "put it in a table", "the flight of a bumblebee", "what's the weather in boston", "tell me a joke", "watch out for bugs in this code", "translate this to spanish", "who won the game last night", "draft an email to my landlord", "is it true that cats sleep all day", "thanks!", "summarize this pdf",
    "how to buy a stock", "whats the tallest hotel in the world", "who wrote play it again sam", "who invented the taxi meter", "multiplication table for 8", "how many tickets did they sell", "my package of cookies", "how do you play chess", "we play tennis on sundays", "make a video of a ball", "give me a recipe for pizza", "what does ups stand for", "write a cover letter for a barista job", "write code for a todo app", "in what order should i study", "how long is a flight of stairs", "write a review of a hotel i stayed at", "explain the movie ending", "good morning"];
  assert.deepEqual(yes.filter((t) => !LINK_WORDS.test(t)), []); assert.deepEqual(no.filter((t) => LINK_WORDS.test(t)), []);
  const at = performance.now(); for (const s of ["order me a ", "book a table ", "tickets for ", "where can i watch ", "1Z 9 4 0 "]) LINK_WORDS.test(s.repeat(2_000)); assert.ok(performance.now() - at < 200, String(performance.now() - at));
});
