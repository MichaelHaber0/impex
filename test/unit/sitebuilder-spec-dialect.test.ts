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
  assert.doesNotMatch(text, /design\.brand/, "a colour given in words is used (E-1977)");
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

test("E-1972, live 2026-12-24: a header button given as one word goes to the page of that name, or is left out; the site is not refused over it", async () => {
  const site = (headerAction: unknown) => kit().build({ name: "Harbour Lantern Coffee", headerAction, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }] }, { slug: "shop", title: "Our shop", sections: [{ type: "text", body: "Three coffees, roasted on Mondays." }] }, { slug: "wholesale", title: "Wholesale", sections: [{ type: "text", body: "For cafes." }] }] });
  const button = (page: string) => /<li><a class="btn" href="([^"]*)">([^<]*)<\/a><\/li>/.exec(page)?.slice(1);
  for (const [said, href, label] of [["Shop", "shop.html", "Shop"], ["Wholesale enquiries", "wholesale.html", "Wholesale enquiries"], ["shop.html", "shop.html", "Our shop"], ["/wholesale", "wholesale.html", "Wholesale"], [{ label: "Shop" }, "shop.html", "Shop"], [["Shop", "Wholesale"], "shop.html", "Shop"]] as const) {
    const out = await site(said);
    assert.ok(!out.failed, `${JSON.stringify(said)}: ${out.text}`);
    assert.deepEqual(button(out.page("index.html")), [href, label], JSON.stringify(said));
  }
  for (const said of ["Book now", { label: "Book now" }, 5, "Shop or wholesale"]) {
    const out = await site(said);
    assert.ok(!out.failed, `${JSON.stringify(said)}: ${out.text}`);
    assert.equal(button(out.page("index.html")), undefined, JSON.stringify(said));
    assert.match(out.text, /Not used: headerAction[^\n]*\{ label, href \}/, JSON.stringify(said));
  }
});

test("E-1972: buttons of a section given as words go to the pages they name, and one that names none is left out and said", async () => {
  const shop = { slug: "shop", title: "Shop", sections: [{ type: "text", body: "Three coffees, roasted on Mondays." }] };
  const site = (section: unknown) => kit().build({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [section] }, shop] });
  for (const given of [{ actions: ["Shop now", "Read our story"] }, { cta: "Shop now", buttons: [{ text: "Read our story" }] }, { buttonText: "Shop now", action: "Read our story" }]) {
    const out = await site({ type: "hero", title: "Coffee, roasted on Mondays", ...given });
    assert.ok(!out.failed, `${JSON.stringify(given)}: ${out.text}`);
    assert.deepEqual([...out.page("index.html").matchAll(/<a class="btn[^"]*" href="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]), [["shop.html", "Shop now"]], JSON.stringify(given));
    assert.match(out.text, /Not used: pages\.0\.sections\.0[^\n]*"Read our story"[^\n]*\{ label, href \}/, JSON.stringify(given));
  }
  const cta = await site({ type: "cta", title: "Taste it", action: "Shop" });
  assert.ok(!cta.failed, cta.text);
  assert.match(cta.page("index.html"), /<a class="btn[^"]*" href="shop\.html">Shop</);
});

test("E-1972, live 2026-12-24: products written as a section each are one list with their prices", async () => {
  // Three "pricelist" sections with a title, a price and a description: the prices were left out, and the model sent the whole site again.
  const shop = (sections: unknown[]) => kit().build({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }] }, { slug: "shop", title: "Shop", sections: [{ type: "text", title: "Our coffees", text: "Roasted fresh." }, ...sections, { type: "text", text: "Ships within 3 days." }] }] });
  const alone = [["Single origin", "£14.50", "Light and floral."], ["House blend", "£13.20", "Chocolate and nuts."], ["Dark roast", "£15.80", "Full-bodied."]];
  const names = (html: string) => [...html.matchAll(/<(?:span class="name"|h[23][^>]*)>([^<]*)<\/(?:span|h[23])>/g)].map((m) => m[1]);
  const first = await shop(alone.map(([title, price, description]) => ({ type: "pricelist", title, price, description, sections: ["Whole bean", "Espresso grind"] })));
  assert.ok(!first.failed, first.text);
  const html = /<main[^]*<\/main>/.exec(first.page("shop.html"))![0];
  assert.equal(html.match(/<ul class="items">/g)?.length, 1);
  for (const [name, price, text] of alone) assert.match(html, new RegExp(`<span class="name">${name}</span><span class="price">${price}</span><p class="desc">${text} Options: Whole bean, Espresso grind\\.`));
  assert.doesNotMatch(first.text, /Not used/);
  assert.match(first.text, /pages\.1\.sections\.1: 3 sections with one entry each are one list[^\n]*move up by 2/);
  // The same with an item inside, under the name the section has already.
  const second = await shop(alone.map(([title, price, text]) => ({ type: "pricing", title, items: [{ name: title, text, price }] })));
  assert.ok(!second.failed, second.text);
  const plans = /<main[^]*<\/main>/.exec(second.page("shop.html"))![0];
  assert.deepEqual(names(plans).filter((n) => alone.some(([a]) => a === n)), alone.map(([a]) => a), "each name once");
  assert.equal(plans.match(/<div class="grid">/g)?.length, 1);
  // Lists with a name of their own, an intro or an address stay apart.
  const apart = [{ type: "pricing", title: "By the bag", plans: [{ name: "House blend", price: "£13" }] }, { type: "pricing", title: "By the month", plans: [{ name: "Two bags", price: "£24" }] }];
  assert.equal(/<main[^]*<\/main>/.exec((await shop(apart)).page("shop.html"))![0].match(/<div class="grid">/g)?.length, 2);
  assert.equal(/<main[^]*<\/main>/.exec((await shop(apart.map((x, i) => ({ ...x, title: x.plans[0]!.name, id: `p${i}` })))).page("shop.html"))![0].match(/<div class="grid">/g)?.length, 2);
  // One product alone keeps its price, and its button stays with it.
  const alone1 = await shop([{ type: "product", name: "House blend", cost: "£13.20", desc: "Chocolate and nuts.", button: { text: "Ask for a bag", link: "/" } }]);
  assert.ok(!alone1.failed, alone1.text);
  assert.match(alone1.page("shop.html"), /<span class="name">House blend<\/span><span class="price">£13\.20<\/span><p class="desc">Chocolate and nuts\.<\/p>[^]*<a class="btn[^"]*" href="index\.html">Ask for a bag<\/a>/);
  // A product in two sizes is one product; three plans with a button each are one row of plans.
  const sized = await shop([{ type: "product", title: "House blend", description: "Chocolate and nuts.", sizes: [{ size: "250 g", price: "£9" }, { size: "1 kg", price: "£30" }] }, { type: "product", title: "Dark roast", price: "£15.80" }]);
  assert.ok(!sized.failed, sized.text);
  assert.match(sized.page("shop.html"), /<ul class="items"><li><span class="name">House blend<\/span><span class="price">250 g £9, 1 kg £30<\/span>[^]*<span class="name">Dark roast<\/span>/);
  const plans3 = await shop(alone.map(([title, price]) => ({ type: "pricing", title, price, cta: { text: "Order", link: "/" } })));
  assert.ok(!plans3.failed, plans3.text);
  assert.equal(plans3.page("shop.html").match(/<div class="grid">/g)?.length, 1);
  assert.equal(plans3.page("shop.html").match(/<a class="btn[^"]*" href="index\.html">Order<\/a>/g)?.length, 3);
  // The same for what other people said and for questions.
  const words = await shop([{ type: "testimonial", quote: "Tastes like a bakery.", author: "Ivo", sample: true }, { type: "quote", text: "Never sour.", author: "Mina", sample: true }, { type: "faq", question: "Do you ship?", answer: "Within 3 days." }]);
  assert.ok(!words.failed, words.text);
  const said = words.page("shop.html");
  assert.match(said, /Tastes like a bakery\.[^]*Ivo[^]*Never sour\.[^]*Mina/);
  assert.match(said, /<summary>Do you ship\?<\/summary>[^]*Within 3 days\./);
});

test("E-1972: one entry where a list belongs is a list of one, not a list by its field names", () => {
  const read = (section: Record<string, unknown>) => { const r = readSpec({ name: "X", pages: [{ slug: "", title: "Home", sections: [section] }] }); assert.deepEqual(r.problems, []); return (r.value as { pages: Array<{ sections: Array<Record<string, unknown>> }> }).pages[0]!.sections[0]!; };
  assert.deepEqual(read({ type: "list", title: "Coffee", items: { name: "House blend", text: "Nutty.", price: "£9" } }).items, [{ name: "House blend", text: "Nutty.", price: "£9" }]);
  assert.deepEqual(read({ type: "faq", items: { question: "Do you ship?", answer: "Yes." } }).items, [{ q: "Do you ship?", a: "Yes." }]);
  assert.deepEqual(read({ type: "stats", items: { value: 12, label: "farms" } }).items, [{ value: "12", label: "farms" }]);
  // By name they stay what they were.
  assert.deepEqual(read({ type: "list", items: { "House blend": { price: "£9" }, "Dark roast": { price: "£8" } } }).items, [{ name: "House blend", price: "£9" }, { name: "Dark roast", price: "£8" }]);
  assert.deepEqual(read({ type: "stats", items: { farms: 12, roasts: 3 } }).items, [{ value: "12", label: "farms" }, { value: "3", label: "roasts" }]);
});

test("E-1972, live 2026-12-24: a text section with a title and no text is the title of what follows, or is left out and named", async () => {
  const site = (sections: unknown[]) => kit().build({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }, ...sections] }] });
  const above = await site([{ type: "text", title: "Wholesale for cafes" }, { type: "contact", form: { fields: [{ label: "Cafe" }, { label: "Email", type: "email" }] } }]);
  assert.ok(!above.failed, above.text);
  assert.match(above.page("index.html"), /<h2[^>]*>Wholesale for cafes<\/h2>[^]*<label[^>]*>Cafe<\/label>/);
  assert.match(above.text, /pages\.0\.sections\.1[^\n]*"Wholesale for cafes"[^\n]*title of the section after it[^\n]*move up by 1/);
  const alone = await site([{ type: "text", title: "Our story" }, { type: "list", title: "Coffees", items: [{ name: "House blend" }] }]);
  assert.ok(!alone.failed, alone.text);
  assert.doesNotMatch(alone.page("index.html"), /Our story/);
  assert.match(alone.text, /Not used: pages\.0\.sections\.1 "Our story" \(a text section with a title and no body\)/);
  // The only thing on its page stays what it is: a page without a word is refused.
  const only = await kit().build({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "text", title: "Our story" }] }] });
  assert.ok(only.failed);
  assert.match(only.text, /pages\.0\.sections\.0\.body/);
});

test("E-1977, live 2026-12-24: a colour named in words, and fonts sent as a list, are the look that was asked for", async () => {
  // The model wrote "Deep espresso brown with warm cream" and ["Georgia", "serif"]; both were left out, and the coffee site came out blue and grey.
  const site = (design: unknown) => kit().build({ name: "Harbour Lantern Coffee", design, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }] }] });
  const hue = (css: string): string => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(/--brand:(#[0-9a-f]{6})/.exec(css)![1]!.slice(i, i + 2), 16)) as [number, number, number]; const max = Math.max(r, g, b), min = Math.min(r, g, b); if (max - min < 24) return "grey"; const h = max === r ? ((g - b) / (max - min)) * 60 : max === g ? 120 + ((b - r) / (max - min)) * 60 : 240 + ((r - g) / (max - min)) * 60; return h < 0 ? hueName(h + 360) : hueName(h); };
  const hueName = (h: number): string => (h < 15 || h >= 335 ? "red" : h < 45 ? "brown" : h < 70 ? "yellow" : h < 165 ? "green" : h < 200 ? "teal" : h < 255 ? "blue" : h < 290 ? "purple" : "pink");
  for (const [brand, want] of [["Deep espresso brown with warm cream", "brown"], ["forest green", "green"], ["a dark navy", "blue"], ["not blue, rather burgundy", "red"], ["teal and sand", "teal"]] as const) {
    const out = await site({ brand });
    assert.ok(!out.failed, out.text);
    assert.equal(hue(out.page("assets/styles.css")), want, brand);
    assert.doesNotMatch(out.text, /Not used/, brand);
  }
  const listed = await site({ mood: ["warm", "handmade"], fonts: ["Georgia", "serif"], brand: ["#6f4e37", "#f5efe6"], radius: "10px" });
  assert.ok(!listed.failed, listed.text);
  assert.match(listed.page("assets/styles.css"), /--font-body:[^;]*serif/);
  assert.equal(hue(listed.page("assets/styles.css")), "brown");
  assert.doesNotMatch(listed.text, /Not used/);
  const none = await site({ brand: "something fresh" });
  assert.match(none.text, /Not used: design\.brand "something fresh"/);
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

test("E-1972: a view of an app without a name of its own takes one from its title, as the home page of a site needs none", () => {
  const r = readSpec({ kind: "app", name: "Pantry List", views: [{ slug: "", title: "My list", html: "<h1>Pantry</h1>" }, { slug: "/", html: "<h1>Add</h1>" }, { slug: "settings", html: "<h1>Settings</h1>" }] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual((r.spec as { views: Array<{ slug: string; title: string }> }).views.map((v) => [v.slug, v.title]), [["my-list", "My list"], ["view-2", "View 2"], ["settings", "Settings"]]);
});
