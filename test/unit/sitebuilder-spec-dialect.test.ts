// E-1403: free models wrote the right site under other field names and were refused over it, five times in each of the last two
// real runs; every refusal cost them the whole description again. What has one clear meaning is now built as meant, what cannot
// be used is left out and named in the answer, and made-up facts are shown as the sample content they are.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { ALL } from "../fixtures/site-specs.ts";
import { noSlugs, onePage, otherNames } from "../fixtures/site-dialects.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-dialect-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const tool = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs") }).find((t) => t.name === "site_build") as Tool<unknown>;
  const build = async (spec: unknown) => {
    const got = await tool.run(tool.input.parse({ spec }), ctx);
    const out = typeof got === "string" ? { text: got, failed: false } : { failed: false, ...got };
    const id = /w-[a-z0-9]{12}/.exec(out.text)?.[0];
    const page = (f: string) => store.forTenant("owner").get(id!)!.read(`site/${f}`).toString("utf8");
    return { ...out, page };
  };
  return { build };
}
const refused = (text: string) => /nothing was written/i.test(text);

test("the description a real run was refused for in 50 places is built, with every word of it on the pages", async () => {
  const out = await kit().build(otherNames());
  assert.ok(!out.failed, out.text);
  const home = out.page("index.html"), shop = out.page("shop.html"), wholesale = out.page("wholesale.html");
  assert.match(home, /<a class="btn" href="shop\.html">Shop the coffee<\/a><a class="btn btn-secondary" href="wholesale\.html">Wholesale for cafes<\/a>/, "buttons with text and url");
  assert.match(home, /A bag reaches your counter within days/, "a text section's text");
  assert.match(home, /<h3>Packed the same day<\/h3>/, "a list called features");
  assert.match(home, /<span class="name">Cafes and offices<\/span>[\s\S]*Wholesale lots from 5 kg up/, "an item that is one line of text");
  assert.match(home, /Shop the tasting set<\/a>[\s\S]*Ask about wholesale<\/a>/, "both buttons of the call to action");
  assert.match(home, /We answer within one working day/);
  assert.match(shop, /<span class="name">Ethiopia Guji<\/span>[\s\S]*250 g \$18/, "the price stays where the model wrote it");
  assert.match(shop, /<summary>Do you ship\?<\/summary><p>Yes, within the country/);
  assert.match(out.page("about.html"), /<h3>Sample second name<\/h3>/);
  for (const words of [/Wholesale inquiry for cafes/, /Tell us about your cafe/, /This form is a demo/, />Send wholesale inquiry</]) assert.match(wholesale, words);
});

test("what a description says and the builder cannot use is named in the answer, not dropped in silence", async () => {
  const { text } = await kit().build(otherNames());
  assert.match(text, /design\.brand[^\n]*Roast brown and cream/);
  assert.match(text, /pages\.1\.sections\.1\.items[^\n]*points[^\n]*sku/);
  const read = text.slice(text.indexOf("Read differently"));
  assert.doesNotMatch(read, /radius|formEndpoint|contact\.phone|sample: false|pages\.\d\.sample/, "empty fields and marks that say nothing are not worth a line");
  assert.ok(text.length < 2_600, `the answer stays short: ${text.length}`);
});

test("the weakest description of the live runs is built at the first try, and each thing it lacks is told once", async () => {
  // Sent by a free model on 2026-12-23 as one JSON string: no buttons' labels, items that are only words, a picture nobody saved.
  const out = await kit().build(JSON.stringify({
    name: "Coffee Roasters", tagline: "Small batch, specialty coffee", lang: "en", baseUrl: "https://example.com", design: { mood: "warm" },
    contact: { email: "info@example.com", phone: "123-456-7890", address: "123 Main St, Anytown, USA 12345", hours: "Mon-Fri 9am-5pm", formEndpoint: "/contact", source: "owner" },
    headerAction: { text: "Get in touch", url: "/contact" }, footer: { text: "Copyright 2024 Coffee Roasters" },
    pages: [
      { slug: "home", title: "Home", sections: [{ type: "hero", image: "coffee-hero.jpg", heading: "Specialty Coffee", text: "Small batch, artisanal coffee" }, { type: "list", items: [{ text: "Single-origin coffee" }, { text: "Blends" }] }] },
      { slug: "contact", title: "Contact", sections: [{ type: "info", text: "Contact us at info@example.com or 123-456-7890" }, { type: "contact", formEndpoint: "/contact" }] },
    ],
  }));
  assert.ok(!out.failed, out.text);
  assert.match(out.page("index.html"), /<h1[^>]*>Specialty Coffee<\/h1>[^]*Single-origin coffee/);
  assert.match(out.page("contact.html"), /<form[^]*not connected yet/);
  for (const once of ["contact.formEndpoint \"/contact\"", "coffee-hero.jpg", "baseUrl \"https://example.com\""]) assert.equal(out.text.split(once).length, 2, once);
});

test("pages without a slug get the one their title and the site's own links say", async () => {
  const out = await kit().build(noSlugs());
  assert.ok(!out.failed, out.text);
  assert.match(out.text, /index\.html, shop\.html, about\.html, wholesale\.html/);
  const linked = await kit().build({ name: "Northfield Coffee", pages: [
    { title: "Home", sections: [{ type: "hero", title: "Hi", actions: [{ label: "Our story", href: "/about" }, { label: "Beans", href: "shop.html" }] }] },
    { title: "About us and the farm", sections: [{ type: "text", body: "Two people." }] },
    { title: "Shop our beans", sections: [{ type: "text", body: "Three blends." }] },
  ] });
  assert.match(linked.text, /index\.html, about\.html, shop\.html/, linked.text);
});

test("a page title that repeats the site's name gives a short menu entry and is not doubled in the page title", async () => {
  const out = await kit().build(noSlugs());
  const shop = out.page("shop.html");
  assert.match(shop, /<title>Shop \| Northfield Coffee<\/title>/);
  assert.match(shop, /<h1>Shop<\/h1>/);
  assert.match(shop, /<li><a href="index\.html">Home<\/a><\/li><li><a href="shop\.html" aria-current="page">Shop<\/a><\/li><li><a href="about\.html">About<\/a><\/li>/);
});

test("the refusals of the run on the owner's PC: a font by name, a third number without its label, one action on a hero", async () => {
  const out = await kit().build(onePage([
    { type: "hero", title: "Roasted weekly", action: { label: "Shop", href: "#stats" } },
    { type: "stats", id: "stats", items: [{ value: "12", label: "farms" }, { value: 3, title: "roasts a week" }, { number: "2019", text: "the first batch" }] },
  ], { design: { fonts: "Playfair Display, serif", mood: "warm and rustic" } }));
  assert.ok(!out.failed, out.text);
  const home = out.page("index.html");
  assert.match(home, /<a class="btn" href="#stats">Shop<\/a>/);
  assert.match(home, /<dt>roasts a week<\/dt><dd>3<\/dd>[\s\S]*<dt>the first batch<\/dt><dd>2019<\/dd>/);
  assert.match(out.text, /Design: warm/);
  assert.match(out.page("assets/styles.css"), /--font-body:Georgia/);
});

test("the refusals of the runs before: headline, two named buttons, an info section that is only words, a picture on a call to action", async () => {
  const out = await kit().build(onePage([
    { type: "hero", headline: "Coffee for cafes", subtitle: "Roasted on Mondays.", cta: { label: "Shop", href: "#visit" }, secondaryCta: { label: "Write to us", href: "mailto:hello@northfield.example" } },
    { type: "info", id: "visit", title: "Visit", intro: "The roastery is open on roast days." },
    { type: "cta", title: "Taste it", action: { label: "Shop", href: "#visit" }, image: { src: "assets/img/none.jpg", alt: "Beans", width: 800, height: 600 } },
  ]));
  assert.ok(!out.failed, out.text);
  const home = out.page("index.html");
  assert.match(home, /<h1[^>]*>Coffee for cafes<\/h1><p class="lead">Roasted on Mondays\.<\/p>/);
  assert.match(home, /href="#visit">Shop<\/a><a class="btn btn-secondary" href="mailto:hello@northfield\.example">Write to us<\/a>/);
  assert.match(home, /The roastery is open on roast days/);
  assert.match(out.text, /pages\.0\.sections\.2[^\n]*image/, "a picture that is not shown is named");
});

test("two texts for one place are both kept", async () => {
  const home = (await kit().build(onePage([
    { type: "features", title: "Why us", items: [{ title: "Fresh", text: "Weekly.", description: "Never older than ten days." }] },
    { type: "text", title: "Story", intro: "It began in a garage.", body: "Now we have a drum roaster." },
  ]))).page("index.html");
  assert.match(home, /Weekly\. Never older than ten days\./);
  assert.match(home, /<h2[^>]*>Story<\/h2>\s*<p[^>]*>It began in a garage\.<\/p>[^]*<p>Now we have a drum roaster/, "the line under the title stays there");
});

test("a section type that does not exist is built as the nearest one, and the answer says so", async () => {
  const out = await kit().build(onePage([
    { type: "products", title: "Beans", items: [{ title: "House Blend", description: "Milk-friendly.", cost: 15 }] },
    { type: "reviews", title: "What people say", sample: true, items: [{ text: "Lovely.", author: "A. Customer" }] },
    { type: "newsletter-banner", title: "Stay in touch", text: "News comes once a month." },
  ]));
  assert.ok(!out.failed, out.text);
  const home = out.page("index.html");
  assert.match(home, /<span class="name">House Blend<\/span><span class="price">15<\/span><p class="desc">Milk-friendly\.<\/p>/);
  assert.match(home, /<blockquote><p>Lovely\.<\/p><\/blockquote><figcaption>A\. Customer/);
  assert.match(home, /News comes once a month/);
  assert.match(out.text, /newsletter-banner[^\n]*text/);
});

test("live 2026-12-24: a section that is only a picture is a gallery of one, whatever it calls itself", async () => {
  // { "type": "image", "src": ..., "alt": ... } was the only thing a real description was refused for; the correction cost two more calls.
  const pic = { src: "https://pics.test/beans.jpg", alt: "Coffee beans on a table", width: 800, height: 600 };
  const saved = (src: string) => ({ src, width: 800, height: 600 }); // as the site folder answers for a picture site_image saved
  for (const s of [{ type: "image", ...pic }, { type: "photo", title: "The beans", image: pic, caption: "Fresh from the drum" }, { type: "picture", image: pic.src, alt: pic.alt }, { type: "full-width-image", ...pic }, { type: "img", images: [pic] }]) {
    const out = readSpec({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "text", body: "Hello there." }, s] }] }, "", saved);
    assert.deepEqual([...out.problems, ...out.notes], [], s.type);
    const read = (out.spec as { pages: Array<{ sections: Array<Record<string, unknown>> }> }).pages[0]!.sections[1]!;
    assert.equal(read.type, "gallery", s.type);
    assert.equal((read.images as Array<Record<string, unknown>>).length, 1, s.type);
    assert.match(JSON.stringify(read.images), /beans\.jpg.*Coffee beans on a table/, s.type);
    assert.deepEqual(Object.keys(read).filter((k) => !["type", "title", "images"].includes(k)), [], `${s.type}: nothing is left beside the picture`);
  }
  const one = (s: object) => JSON.stringify(readSpec({ name: "N", pages: [{ slug: "", title: "Home", sections: [s] }] }, "", saved).spec);
  assert.match(one({ type: "photo", image: pic, caption: "Fresh from the drum" }), /"type":"gallery".*"caption":"Fresh from the drum"/);
  assert.match(one({ type: "image", ...pic, text: "We roast on Mondays." }), /"type":"text","body":"We roast on Mondays\.","image":\{"src":"https:\/\/pics\.test\/beans\.jpg"/, "with words of its own it is a text beside its picture");
});

test("links are read as a visitor would mean them; one that leads nowhere is still refused", async () => {
  const pages = (href: string) => ({ name: "Northfield Coffee", pages: [
    { slug: "/", title: "Home", sections: [{ type: "hero", title: "Hi", actions: [{ label: "Go", href }] }, { type: "text", body: "Some words." }] },
    { slug: "/wholesale.html", title: "Wholesale", sections: [{ type: "text", body: "Lots from 5 kg." }, { type: "contact", title: "Write", form: false }] },
  ] });
  for (const [said, meant] of [["/wholesale", "wholesale.html"], ["wholesale/", "wholesale.html"], ["Wholesale.html", "wholesale.html"], ["./wholesale.html#contact", "wholesale.html#contact-2"], ["/", "index.html"], ["home.html", "index.html"], ["#text", "#text-2"]] as const) {
    const out = await kit().build(pages(said));
    assert.ok(!out.failed, `${said}: ${out.text}`);
    assert.ok(out.page("index.html").includes(`<a class="btn" href="${meant}">Go</a>`), said);
  }
  const dead = await kit().build(pages("prices.html"));
  assert.ok(refused(dead.text) && /prices\.html/.test(dead.text), dead.text);
});

test("made-up facts are not refused any more: they are shown as sample content, and the answer says what is missing", async () => {
  const out = await kit().build(onePage([
    { type: "text", title: "Hours", body: "Call Jane Doe on 555-0100." },
    { type: "text", title: "Beans", body: "Three blends." },
  ], { contact: { phone: "(415) 555-0123", address: "12 Dock Road", source: "owner" } }));
  assert.ok(!out.failed, out.text);
  const home = out.page("index.html");
  assert.match(home, /<section[^>]*id="text-1" data-impex-sample/);
  assert.doesNotMatch(home, /<section[^>]*id="text-2" data-impex-sample/, "only the section that holds one");
  assert.match(home, /The contact details on this site are examples/);
  assert.match(out.text, /Sample content on: [^\n]*Contact details[^\n]*Hours/);
  assert.match(out.text, /contact[^\n]*555-0123[^\n]*made up/);
  assert.match(out.text, /pages\.0\.sections\.0[^\n]*invented (?:person|address or phone number)/);
});

test("a contact detail nobody vouches for is an example until somebody does; a real address is never turned into one", async () => {
  const unsaid = await kit().build(onePage([{ type: "text", body: "Three blends." }], { contact: { address: "12 Dock Road", hours: ["Mon-Fri 7-15"] } }));
  assert.ok(!unsaid.failed, unsaid.text);
  assert.match(unsaid.page("index.html"), /The contact details on this site are examples/);
  assert.match(unsaid.text, /contact\.source/);
  const real = await kit().build(onePage([{ type: "text", body: "Three blends." }], { contact: { email: "hello@northfieldcoffee.com" } }));
  assert.ok(refused(real.text) && /contact/.test(real.text), real.text);
  const kept = await kit().build(onePage([{ type: "text", body: "Three blends." }], { contact: { email: "hello@northfieldcoffee.com", phone: "123-456-7890", source: "owner" } }));
  assert.ok(!kept.failed, kept.text);
  assert.match(kept.page("index.html"), /hello@northfieldcoffee\.com/);
  assert.doesNotMatch(kept.page("index.html"), /123-456-7890|1234567890|Sample content/, "the made-up number is left out, the owner's address stands");
  assert.match(kept.text, /123-456-7890/);
  const sample = await kit().build(onePage([{ type: "text", body: "Three blends." }], { contact: { email: "hello@northfieldcoffee.com", source: "sample" } }));
  assert.doesNotMatch(sample.page("index.html"), /northfieldcoffee\.com/, "a sample address must not reach a real company");
  assert.match(sample.page("index.html"), /hello@example\.com/);
});

test("unfinished work and unsafe markup are still refused", async () => {
  const cases: Array<[unknown[], RegExp]> = [
    [[{ type: "text", body: "Lorem ipsum dolor sit amet." }], /Lorem ipsum/],
    [[{ type: "text", body: "Welcome to [Your business name]." }], /bracketed field/],
    [[{ type: "html", html: "<div>Hi</div><script>alert(1)</script>" }], /assets\/main\.js/],
    [[{ type: "html", html: `<button onclick="go()">Go</button>` }], /addEventListener/],
    [[{ type: "features", title: "Why us", items: [] }], /pages\.0\.sections\.0\.items/],
    [[{ type: "hero", title: "Hi", actions: [{ label: "Go", href: "javascript:alert(1)" }] }], /not allowed/],
  ];
  for (const [sections, why] of cases) {
    const out = await kit().build(onePage(sections));
    assert.ok(out.failed && refused(out.text), JSON.stringify(sections));
    assert.match(out.text, why);
  }
});

test("E-1416: what a product has besides its name and price is shown: its words under any name, its picture, where it is from", async () => {
  // Live 2026-12-23: the shop lost every description and every picture over "desc" and "img", and the model then left the
  // builder and wrote the pages by hand.
  const out = await kit().build(onePage([
    { type: "hero", title: "Coffee", actions: [{ label: "Shop", href: "#coffees" }, { label: "Wholesale", href: "#coffees", secondary: true }] },
    { type: "list", id: "coffees", title: "Coffees", desc: "Roasted every Monday.", items: [
      { name: "House Blend", desc: "Chocolate and toasted almond", price: "$16 / 12 oz", img: "assets/img/beans.jpg" },
      { name: "Guji", desc: "Bright and floral.", price: 19, currency: "USD", origin: "Guji, Ethiopia", roastLevel: "Light", notes: ["jasmine", "peach"], badge: "New", sku: "ETH-1", linkText: "Buy", image_alt: "A bag" },
    ] },
    { type: "pricing", title: "By the month", plans: [{ name: "Two bags", price: "30", currency: "EUR", description: "Two bags on the first Monday", features: ["Free delivery"] }] },
    { type: "steps", title: "How it works", items: [{ step: 1, title: "Pick", desc: "Choose a coffee." }, { step: 2, title: "Brew", desc: "Follow the card in the bag." }] },
  ]));
  assert.ok(!out.failed, out.text);
  const html = out.page("index.html");
  assert.match(html, /<a class="btn btn-secondary" href="#coffees">Wholesale<\/a>/);
  assert.match(html, /Roasted every Monday\./);
  assert.match(html, /House Blend[^]*Chocolate and toasted almond/);
  assert.match(html, /\$19[^]*Bright and floral\. Origin: Guji, Ethiopia\. Roast level: Light\. Notes: jasmine, peach\. New\.|Bright and floral\. Origin: Guji, Ethiopia\. Roast level: Light\. Notes: jasmine, peach\. New\.[^]*\$19/);
  assert.match(html, /€30[^]*Two bags on the first Monday[^]*Free delivery/);
  assert.match(html, /<h3>Pick<\/h3><p>Choose a coffee\./);
  const read = out.text.slice(out.text.indexOf("Read differently"));
  assert.match(read, /assets\/img\/beans\.jpg" \(no such picture/, "the picture is understood as one; this folder does not hold it");
  assert.match(read, /items: sku, linkText, image_alt/, "what is no word for a visitor is named, not printed");
  assert.doesNotMatch(read, /desc|origin|badge|currency|step\b|secondary/);
});

test("E-1416: a hint inside a field is no unfinished text, and a refusal shows the words that are unfinished", async () => {
  // Live 2026-12-23: a wholesale form was refused as "placeholder wording" over the name of the attribute, with the first 50
  // characters of the markup as the quote. The model looked for the reason in six further calls.
  const form = (hint: string) => `<section class="section placeholder-free" id="wholesale"><h2>Wholesale for cafes</h2><!-- placeholder --><form class="form" method="post" action="mailto:orders@northfield.test"><label for="v">Monthly volume</label><input id="v" name="volume" type="text" placeholder="${hint}"><button class="btn" type="submit">Send inquiry</button></form></section>`;
  const good = await kit().build(onePage([{ type: "html", html: form("e.g. 20 kg a week") }]));
  assert.ok(!good.failed, good.text);
  assert.match(good.page("index.html"), /placeholder="e\.g\. 20 kg a week"/);
  const hint = await kit().build(onePage([{ type: "html", html: form("Your name here") }]));
  assert.ok(!hint.failed, "a hint tells the visitor what to type");
  const words = await kit().build(onePage([{ type: "text", body: `${"We roast in small batches. ".repeat(6)}This paragraph is a placeholder for the real story.` }]));
  assert.ok(words.failed);
  assert.match(words.text, /placeholder wording \("[^"]*is a placeholder for the real story/);
});

test("markup that carries the builder's own marks or inline styles is cleaned, as the browser would ignore them", async () => {
  const out = await kit().build(onePage([{ type: "html", title: "Beans", html: `<div class="grid" style="display:flex" data-impex-sample><p style='color:red'>Three blends = one love</p></div>` }]));
  assert.ok(!out.failed, out.text);
  assert.match(out.page("index.html"), /<div class="grid"><p>Three blends = one love<\/p><\/div>/);
  assert.match(out.text, /style[^\n]*assets\/custom\.css/);
});

test("a description in the builder's own words comes back exactly as it was, with nothing to report", () => {
  for (const [name, spec] of ALL) {
    const given = structuredClone(spec()), out = readSpec(given);
    assert.deepEqual(out.notes, [], name);
    assert.deepEqual(out.spec, spec(), name);
    assert.deepEqual(given, spec(), `${name}: the input is not changed`);
  }
});

test("reading twice changes nothing more, and no input makes the reader throw", () => {
  const once = readSpec(otherNames());
  const twice = readSpec(structuredClone(once.spec));
  assert.deepEqual(twice.spec, once.spec);
  assert.deepEqual(twice.notes, []);
  const odd: unknown[] = [null, undefined, 3, "text", [], {}, { name: 5 }, { name: "X", pages: null }, { name: "X", pages: [null, 3, "a"] }, { name: "X", pages: [{ sections: [null, 7, "words", []] }] },
    { name: "X", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", actions: [null, "Go", 4], image: 7 }, { type: "contact", form: { fields: [null, 3, "Name"] } }, { type: "info", groups: [null, "x"] }, { type: "pricing", plans: {} }] }], contact: "me", design: "warm", footer: 3 },
    JSON.parse('{"name":"X","__proto__":{"polluted":1},"pages":[{"__proto__":{"polluted":1},"slug":"","title":"Home","sections":[{"type":"text","body":"Hi","constructor":{"a":1}}]}]}')];
  for (const v of odd) assert.doesNotThrow(() => readSpec(v), JSON.stringify(v));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
