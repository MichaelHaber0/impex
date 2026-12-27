// E-1981 (live run 4, 2026-12-24): a site passed its whole check with a shop page of three bare names and an about page of one
// sentence, because the words of the header and the footer counted as the page's; and the answer, written by a small model at the
// end of a long task, described origins, tasting notes and prices that were on no page. A page is judged by its own part, the build
// says at once what is missing where, and the last answers of the site tools say what the pages hold. No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { checkStatic, scanSite, siteDigest } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { onThePages } from "../../src/sitebuilder/inventory.ts";
import { specSchema } from "../../src/sitebuilder/spec.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-thin-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const ctx = { signal: new AbortController().signal, now: Date.now, sessionId: "s1" } as unknown as ToolContext;
function kit() {
  const store = new WorkspaceStore({ root: tmp() }), tools = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs") });
  const call = async (name: string, input: Record<string, unknown>) => { const t = tools.find((x) => x.name === name) as Tool<unknown>, out = await t.run(t.input.parse(input), ctx); return typeof out === "string" ? out : out.text; };
  return { call, ws: () => store.forTenant("owner").get(store.forTenant("owner").list()[0]!.id)! };
}
const thin = (root: string) => { const f = new Findings(); checkStatic(scanSite(root), f, {}); return f.list.filter((x) => x.id === "page-thin").map((x) => `${x.severity} ${x.page}: ${x.message}`); };

const NAMES = ["Single origin coffee", "Blends", "Subscriptions"], LONG = "We roast in small batches on Mondays and Thursdays, in an old net loft by the harbour, and we send every bag out the same afternoon.";
const site = (over: { shop?: unknown[]; about?: unknown[] } = {}) => ({
  name: "Harbour Lantern Coffee", contact: { email: "hello@harbourlantern.test", source: "owner" }, footer: { text: LONG },
  pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee from the old harbour", text: LONG, actions: [{ label: "Shop", href: "shop.html" }] }] },
    { slug: "shop", title: "Shop", sections: over.shop ?? [{ type: "list", items: NAMES.map((name) => ({ name })) }] },
    { slug: "about", title: "About", sections: over.about ?? [{ type: "text", body: "We are a small roaster dedicated to sourcing good beans." }] },
    { slug: "wholesale", title: "Wholesale", sections: [{ type: "contact", formTitle: "Wholesale inquiry", fields: ["Cafe name", "Email", "Kilos a month"].map((label) => ({ label })) }] },
    { slug: "visit", title: "Visit", sections: [{ type: "info", groups: [{ label: "Address", lines: ["12 Net Loft Lane"] }] }] },
  ],
});
const FULL = { shop: [{ type: "list", items: NAMES.map((name, n) => ({ name, price: `$${16 + n}`, text: "Whole bean or ground, roasted this week and sent the same day." })) }], about: [{ type: "text", title: "Our story", body: `${LONG} The two of us do everything here ourselves.` }] };

test("E-1981: a page is judged by its own part: three names or one sentence fail, a form, an address or a full text do not", async () => {
  const k = kit(); await k.call("site_build", { spec: site() });
  const root = path.join(k.ws().filesDir, "site"), found = thin(root);
  assert.deepEqual(found.map((f) => f.split(":")[0]), ["major about.html", "major shop.html"]);
  assert.match(found[1]!, /"Shop Single origin coffee Blends Subscriptions"/);
  await k.call("site_build", { spec: site({ ...FULL, shop: [{ type: "list", sample: true, items: NAMES.map((name) => ({ name })) }] }) });
  assert.deepEqual(thin(root).map((f) => f.split(":")[0]), ["major shop.html"], "the note that says it is an example is not its text");
  await k.call("site_build", { spec: site(FULL) });
  assert.deepEqual(thin(root), []);
  // The front page may be a line and a button; with a name alone it says nothing either.
  const front = async (text?: string) => { const s = site(FULL); s.pages[0]!.sections = [{ type: "hero", title: "Harbour Lantern Coffee", ...(text ? { text } : {}), actions: [{ label: "Shop", href: "shop.html" }] }]; await k.call("site_build", { spec: s }); return thin(root).map((f) => f.split(":")[0]); };
  assert.deepEqual(await front("Pick a bag, we roast it, it is yours in two days."), []);
  assert.deepEqual(await front(), ["major index.html"]);
  // Few words can be the facts a visitor came for: a price, or who somebody is. The name alone is none.
  const only = async (section: unknown) => { await k.call("site_build", { spec: site({ ...FULL, shop: [section] }) }); return thin(root).length; };
  assert.equal(await only({ type: "list", items: [{ name: "Roast carrots", price: "14 kr" }, { name: "Braised lamb", price: "32 kr" }] }), 0, "a short menu with its prices");
  assert.equal(await only({ type: "pricing", plans: [{ name: "Free", price: "$0" }, { name: "Team", price: "$12" }] }), 0);
  assert.equal(await only({ type: "pricing", plans: [{ name: "Free" }, { name: "Team" }] }), 1);
  assert.equal(await only({ type: "team", items: [{ name: "Ana", role: "Roaster" }, { name: "Ben", role: "Barista" }] }), 0, "nobody has to invent a life for them");
  assert.equal(await only({ type: "team", items: [{ name: "Ana" }, { name: "Ben" }] }), 1);
  const linked = (list: string) => only({ type: "text", body: list });
  assert.equal(await linked("- [Guji](index.html)\n- [Huila](about.html)\n- [Blends](visit.html)"), 0, "an index of other pages does its work in few words");
  assert.equal(await linked("- Guji\n- Huila\n- [Blends](visit.html)"), 1);
  // Pages written by hand: what is not text can be the page, and a page without <main> is read without its frame.
  const page = (inner: string) => { fs.writeFileSync(path.join(root, "own.html"), `<!doctype html><html lang="en"><head><title>Our own page</title></head><body><header><nav>${LONG}</nav></header>${inner}<footer>${LONG}</footer></body></html>`); return thin(root).filter((f) => f.includes("own.html")).length; };
  assert.equal(page("<main><h1>Hello</h1></main>"), 1);
  assert.equal(page("<h1>Hello</h1><p>Come in.</p>"), 1);
  assert.equal(page("<main><h1>Hello</h1><picture><source srcset='a.webp'><img src='a.jpg' alt='The loft'></picture></main>"), 1, "one picture in two tags is one");
  for (const other of ["<iframe title='Map' src='https://maps.test/x'></iframe>", "<video src='a.mp4'></video>", "<canvas></canvas>", "<table><tr><th>Mon</th><td>9-5</td></tr></table>", "<label>Kilos <input name='k'></label>", "<a href='tel:+15550001111'>Call us</a>", "<address>12 Net Loft Lane</address>", "<img src='a.jpg' alt='The loft'><img src='b.jpg' alt='The roaster'>", "<ul><li>Soup £4.50</li><li>Bread 2 €</li></ul>"]) assert.equal(page(`<main><h1>Hello</h1>${other}</main>`), 0, other);
});

// Fourth review (2026-12-24): the same About text passed in English and failed in Chinese, Japanese and Korean, which say it in a third
// of the characters; a page of opening hours in one sentence failed as well.
test("E-2056: a page is judged by what it says, in any script, and a figure or a captioned picture says something", async () => {
  const k = kit(), judge = async (section: unknown) => { const out = await k.call("site_build", { spec: site({ ...FULL, about: [section] }) }); assert.match(out, /^Built /); return thin(path.join(k.ws().filesDir, "site")).length; };
  const text = (title: string, body: string) => judge({ type: "text", title, body });
  assert.equal(await text("\u5173\u4e8e\u6211\u4eec", "\u6211\u4eec\u662f\u6e2f\u53e3\u8fb9\u7684\u4e00\u5bb6\u5c0f\u578b\u5496\u5561\u70d8\u7119\u574a\uff0c\u6bcf\u5468\u4e8c\u7528\u5341\u4e8c\u516c\u65a4\u7684\u6eda\u7b52\u70d8\u7119\u5496\u5561\u8c46\uff0c\u6b21\u65e5\u6e05\u6668\u53d1\u8d27\u3002\u6b22\u8fce\u5468\u516d\u4e0a\u5348\u6765\u5e97\u91cc\u53c2\u89c2\u3002"), 0, "Chinese, 60 characters");
  assert.equal(await text("\u79c1\u305f\u3061", "\u6e2f\u306e\u305d\u3070\u306e\u5c0f\u3055\u306a\u7119\u714e\u6240\u3067\u3059\u3002\u6bce\u9031\u706b\u66dc\u65e5\u306b\u8c46\u3092\u713c\u304d\u3001\u7fcc\u671d\u304a\u5c4a\u3051\u3057\u3066\u3044\u307e\u3059\u3002\u571f\u66dc\u306e\u5348\u524d\u306f\u8a66\u98f2\u304c\u3067\u304d\u307e\u3059\u3002"), 0, "Japanese");
  assert.equal(await text("\uc18c\uac1c", "\ud56d\uad6c \uc606 \uc791\uc740 \ub85c\uc2a4\ud130\ub9ac\uc785\ub2c8\ub2e4. \ub9e4\uc8fc \ud654\uc694\uc77c\uc5d0 \ubcf6\uc544 \ub2e4\uc74c \ub0a0 \uc544\uce68\uc5d0 \ubcf4\ub0c5\ub2c8\ub2e4. \ud1a0\uc694\uc77c \uc624\uc804\uc5d0\ub294 \uc2dc\uc74c\uc744 \ud560 \uc218 \uc788\uc2b5\ub2c8\ub2e4."), 0, "Korean");
  assert.equal(await text("\u5546\u5e97", "\u5496\u5561\u3001\u62fc\u914d\u3001\u8ba2\u9605\u3002"), 1, "three names are three names in any script");
  assert.equal(await text("Opening hours", "Monday to Friday 7 to 16, Saturday 8 to 14, closed on Sundays and public holidays."), 0);
  assert.equal(await text("Rooms", "- Room 1\n- Room 2\n- Room 3"), 1, "a number in a name does not make it more");
  k.ws().write("site/assets/img/a.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const picture = (caption?: string) => judge({ type: "gallery", title: "Harbour at dawn", images: [{ src: "assets/img/a.jpg", alt: "The harbour at dawn", width: 1600, height: 900, ...(caption ? { caption } : {}) }] });
  assert.equal(await picture("Oil on canvas, 120 x 80 cm, 2024"), 0, "a picture and what it is");
  assert.equal(await picture(), 1);
});

test("E-1981: the build names the pages that say too little and the places that hold a name alone, before a check has to fail them", async () => {
  const k = kit(), out = await k.call("site_build", { spec: site() }), line = /^Too little on [^\n]*/m.exec(out)?.[0] ?? "";
  assert.match(line, /shop\.html \(pages\.1: "Single origin coffee", "Blends", "Subscriptions" are names alone; each entry of pages\.1\.sections\.0\.items takes a text and a price\)/);
  assert.match(line, /about\.html \(pages\.2: its text is pages\.2\.sections\.0\.body; pages\.2\.sections\.\+ adds a section\)/);
  assert.match(line, /site_check fails/);
  assert.doesNotMatch(line, /wholesale\.html|visit\.html|index\.html/);
  assert.doesNotMatch(await k.call("site_build", { spec: site(FULL) }), /Too little on/);
});

test("E-1981: what the pages hold is told in one line, by kind and number, and a name alone is said to be one", () => {
  const spec = (s: unknown) => specSchema.parse(s);
  assert.equal(onThePages(spec(site())), "Home: a headline, a text of 26 words. Shop: 3 entries by name only (Single origin coffee, Blends, Subscriptions). About: a text of 10 words. Wholesale: contact details (email), a form (Cafe name, Email, Kilos a month). Visit: Address.");
  const rich = onThePages(spec({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [
    { type: "list", items: [{ name: "Guji", price: "$18", text: "Jasmine." }, { name: "Huila", price: "$16" }] }, { type: "testimonials", items: [{ quote: "Good." }] }, { type: "faq", items: [{ q: "Do you ship?", a: "Yes." }, { q: "Where?", a: "All over." }] },
    { type: "pricing", plans: [{ name: "Small", price: "$20" }] }, { type: "stats", items: [{ value: "2", label: "roasts a week" }] }, { type: "team", items: [{ name: "Ana", role: "Roaster" }] }, { type: "html", html: "<p>Own.</p>" }, { type: "cta", title: "Ready?", action: { label: "Shop", href: "#list" } },
  ] }] }));
  assert.equal(rich, "Home: 2 entries (Guji, Huila; 2 with a price, 1 with a text), 1 quote, 2 questions with answers, 1 plan (Small; 1 with a price), 1 figure, 1 person (Ana), markup of its own.");
  assert.ok(onThePages(spec({ name: "Big", pages: Array.from({ length: 20 }, (_, i) => ({ slug: i ? `p${i}` : "", title: `Page ${i}`, sections: [{ type: "list", items: Array.from({ length: 12 }, (_x, n) => ({ name: `A long name of a thing number ${n}` })) }] })) })).length <= 1_500);
  assert.equal(onThePages(spec({ kind: "app", name: "Pantry List", views: [{ slug: "items", title: "Items", html: "<p>x</p>" }, { slug: "totals", title: "Totals", html: "<p>x</p>" }] })), "The views Items, Totals.");
});

test("E-1981: the package says for the answer what is on the pages and that nothing else is", async () => {
  const k = kit(); await k.call("site_build", { spec: site(FULL) });
  const ws = k.ws(), root = path.join(ws.filesDir, "site");
  ws.write("reports/site/site-report.md", "# Report");
  const packed = () => { ws.write("reports/site/site-report.json", JSON.stringify({ ok: true, complete: true, verification: "browser", dir: "site", digest: siteDigest(root), publishReady: true, counts: { blocker: 0, major: 0 }, findings: [] })); return k.call("site_package", {}); };
  const asBuilt = await packed();
  assert.match(asBuilt, /For your answer, this is what the pages hold; say of nothing else that it is there: Home: a headline, [^\n]* Shop: 3 entries \(Single origin coffee, Blends, Subscriptions; 3 with a price, 3 with a text\)\./);
  assert.doesNotMatch(asBuilt, /by hand/);
  // The description knows nothing of what was written on a page since.
  ws.write("site/about.html", ws.read("site/about.html").toString("utf8").replace("The two of us", "The three of us")); ws.write("site/fair.html", ws.read("site/about.html"));
  assert.match(await packed(), /Written by hand since: about\.html, fair\.html; of those, say what you wrote there\.$/m);
  // A site IMPEX did not build has no description to read, and a spoilt one stops nothing.
  ws.write("site/.site/spec.json", "{\"pages\": 3}");
  assert.doesNotMatch(await packed(), /this is what the pages hold/);
});
