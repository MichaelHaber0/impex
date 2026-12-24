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
  for (const other of ["<iframe title='Map' src='https://maps.test/x'></iframe>", "<video src='a.mp4'></video>", "<canvas></canvas>", "<table><tr><th>Mon</th><td>9-5</td></tr></table>", "<label>Kilos <input name='k'></label>", "<a href='tel:+442079460812'>Call us</a>", "<address>12 Net Loft Lane</address>", "<img src='a.jpg' alt='The loft'><img src='b.jpg' alt='The roaster'>", "<ul><li>Soup £4.50</li><li>Bread 2 €</li></ul>"]) assert.equal(page(`<main><h1>Hello</h1>${other}</main>`), 0, other);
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
