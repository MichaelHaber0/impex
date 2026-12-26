// E-1986 (live run 5, 2026-12-24): a model wrote its texts with HTML tags in them, and the visitor saw "<h2>Our story</h2><p>We roast
// in small batches". The builder escapes every text, so tags, "&amp;" and "**bold**" stood on the page as signs. They are read as what
// they mean, wherever a description takes words; what is about tags stays; and a page that still shows them fails its check. No model, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { parseHtml, textOf } from "../../src/sitebuilder/html.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { htmlProblem } from "../../src/sitebuilder/spec.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { markupShown, plainWords, proseWords, richWords } from "../../src/sitebuilder/words.ts";

type Obj = Record<string, any>;
const site = (sections: unknown[], more: Obj = {}) => {
  const r = readSpec({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections }], ...more }, "");
  assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes]));
  const out = renderSite(r.spec, { now: new Date(0) } as never);
  return { spec: r.spec, value: r.value, sections: r.spec.pages[0]!.sections as Obj[], notes: r.notes.join("\n"), html: out.files.get("index.html")!, files: out.files };
};

test("E-1986: a text with tags, references or Markdown is read as what it means", () => {
  const plain: Array<[string, string]> = [
    ["<strong>House Blend</strong>", "House Blend"], ["**House Blend**", "House Blend"], ["Tea &amp; Coffee", "Tea & Coffee"], ["<h2>Our story</h2>", "Our story"],
    ["Shop now &rarr;", "Shop now →"], ["Caf&eacute; &Auml;hre", "Café Ähre"], ["# Our story", "Our story"], ["__Now__ open", "Now open"], ["Roasted<br>on Tuesdays", "Roasted on Tuesdays"],
    ["<a href=\"shop.html\">Shop</a>", "Shop"], ["[Shop](shop.html)", "Shop"], ["<span class=\"accent\">Fresh</span> coffee", "Fresh coffee"], ["<s>$20</s> $18", "$18"],
  ];
  for (const [given, want] of plain) assert.equal(plainWords(given), want, given);
  const rich: Array<[string, string]> = [
    ["<p>Roasted <strong>every Tuesday</strong> in <em>small</em> batches.</p>", "Roasted **every Tuesday** in *small* batches."],
    ["Write to <a href=\"wholesale.html\">our wholesale desk</a>.", "Write to [our wholesale desk](wholesale.html)."],
    ["<ul><li>Fresh</li><li>Local</li></ul>", "- Fresh\n- Local"], ["Milk &amp; honey", "Milk & honey"], ["**Fresh** coffee", "**Fresh** coffee"],
    ["<b> Fresh </b>coffee", "**Fresh** coffee"], ["<p>One.</p><p>Two.</p>", "One.\n\nTwo."], ["<a href=\"javascript:x\">Buy</a>", "Buy"],
  ];
  for (const [given, want] of rich) assert.equal(richWords(given), want, given);
  const prose: Array<[string, string]> = [
    ["<h2>Our story</h2><p>We roast in <b>small</b> batches.</p>\n<p>Since then,\n  every week.</p>", "## Our story\n\nWe roast in **small** batches.\n\nSince then, every week."],
    ["## Our story\n\nWe roast &amp; pack.\n- one\n- two", "## Our story\n\nWe roast & pack.\n- one\n- two"],
    ["<ol><li>Order</li><li>We roast</li></ol><p>Done.</p>", "1. Order\n2. We roast\n\nDone."],
    ["<div><h3>Visit</h3>12 Harbour Street<br>Open daily</div>", "## Visit\n\n12 Harbour Street\n\nOpen daily"],
    ["<p>Our story", "Our story"], ["<!-- intro --><p>Our story</p>", "Our story"],
  ];
  for (const [given, want] of prose) assert.equal(proseWords(given), want, given);
});

test("E-1986: words about tags, signs of their own and unfinished markup stay as they are", () => {
  for (const s of ["The <h1> tag is the page's headline", "1 < 2 and 3 > 2", "AT&T", "Fish & chips; peas & mint", "5 * 3 * 2", "snake_case_name", "R&D", "I <3 coffee", "<script> tags are not used here", "a <- b", "Terms & conditions apply*", "&nope; stays"]) {
    assert.equal(plainWords(s), s); assert.equal(richWords(s), s); assert.equal(proseWords(s), s);
  }
  // Written so that the visitor reads the tags: a sample of code, so that the words do not lose them when they are read once more (E-2053).
  const about = "Write &lt;b&gt;bold&lt;/b&gt; for bold";
  for (const f of [plainWords, richWords, proseWords]) { assert.equal(f(about), "Write `<b>bold</b>` for bold"); assert.equal(f(f(about)), f(about)); }
  assert.ok(markupShown(about));
});

test("E-1986: reading a read text again changes nothing", () => {
  const texts = ["<h2>Our story</h2><p>We <strong>roast</strong> &amp; pack.</p><ul><li>a</li><li>b</li></ul>", "**a** &lt;b&gt;x&lt;/b&gt;", "<p>&amp;amp; twice</p>", "<strong>A **b** c</strong>", "<em>*x*</em>", "<li>one<li>two", "<h2></h2><p></p>", `<b>${"long ".repeat(60)}</b>`, "<a href=\"a b.html\">x</a>", "<p>- not a list</p>", "<p># not a title</p>"];
  for (const t of texts) for (const f of [plainWords, richWords, proseWords]) { const once = f(t); assert.equal(f(once), once, `${f.name}: ${t}`); }
});

test("E-1986: every field of a description, each with tags, bold, breaks and references: none reaches the visitor as a sign", () => {
  const marks: Record<string, [(w: string) => string, RegExp]> = {
    tags: [(w) => `<strong>${w}</strong>`, /&lt;\/?[a-z]/], bold: [(w) => `**${w}**`, /\*\*/], breaks: [(w) => `${w}<br>next`, /&lt;br/], references: [(w) => `${w} &amp; more`, /&amp;amp;/], paragraphs: [(w) => `<p>${w}</p>`, /&lt;\/?p/],
  };
  for (const [name, [m, raw]] of Object.entries(marks)) {
    const { html, files } = site([
      { type: "hero", eyebrow: m("eyebrow"), title: m("herotitle"), text: m("herotext"), actions: [{ label: m("button"), href: "#x" }] },
      { type: "features", title: m("sectiontitle"), intro: m("intro"), items: [{ title: m("feattitle"), text: m("feattext") }] },
      { type: "steps", title: "s", items: [{ title: m("steptitle"), text: m("steptext") }] },
      { type: "stats", title: "s", items: [{ value: m("statvalue"), label: m("statlabel") }] },
      { type: "pricing", title: "s", plans: [{ name: m("planname"), price: m("planprice"), period: m("planperiod"), features: [m("planfeature")] }] },
      { type: "testimonials", title: "s", sample: true, items: [{ quote: m("quote"), name: m("quotename"), role: m("quoterole") }] },
      { type: "faq", title: "s", items: [{ q: m("question"), a: m("answer") }] },
      { type: "list", title: "s", items: [{ name: m("listname"), text: m("listtext"), price: m("listprice") }] },
      { type: "team", title: "s", sample: true, items: [{ name: m("person"), role: m("personrole"), bio: m("personbio") }] },
      { type: "info", title: "s", groups: [{ label: m("infolabel"), lines: [m("infoline")] }] },
      { type: "cta", title: m("ctatitle"), text: m("ctatext"), action: { label: m("ctalabel"), href: "#x" } },
      { type: "text", title: m("texttitle"), id: "x", body: m("textbody") },
      { type: "contact", title: "c", sample: true, formTitle: m("formtitle"), formNote: m("formnote"), submitLabel: m("submit"), fields: [{ label: m("fieldlabel"), hint: m("fieldhint") }, { label: "Size", type: "select", options: [m("option")] }] },
    ], { tagline: m("tagline"), description: m("sitedesc"), footer: { text: m("footer") } });
    assert.doesNotMatch(html, raw, name);
    for (const w of ["eyebrow", "herotitle", "herotext", "button", "intro", "feattext", "statvalue", "planprice", "planfeature", "quote", "question", "answer", "listname", "personbio", "infoline", "ctatext", "textbody", "formnote", "submit", "fieldhint", "option", "footer"]) assert.ok(html.includes(w), `${name}: ${w} is on the page`);
    for (const [file, text] of files) if (file.endsWith(".html")) assert.equal(markupShown(textOf(parseHtml(text).root)), undefined, `${name}: ${file}`);
  }
});

test("E-1986, live 2026-12-24: a text section sent as markup is built as headings, paragraphs and lists, and the answer says so", () => {
  const { html, notes } = site([{ type: "hero", title: "Northfield Coffee" }, { type: "text", body: "<h2>Our story</h2><p>We roast in <strong>small</strong> batches.</p><ul><li>Washed</li><li>Natural</li></ul>" }]);
  assert.match(html, /<h[23][^>]*>Our story<\/h[23]><p>|<h[23][^>]*>Our story<\/h[23]>\s*<p>We roast in <strong>small<\/strong> batches\.<\/p>\s*<ul><li>Washed<\/li><li>Natural<\/li><\/ul>/);
  assert.match(notes, /HTML/);
  // Cards take a list, too.
  const card = site([{ type: "features", title: "Why", items: [{ title: "Beans", text: "<ul><li>Washed</li><li>Natural</li></ul>" }, { title: "Roast", text: "Light.\n\nNever dark." }] }]).html;
  assert.match(card, /<ul><li>Washed<\/li><li>Natural<\/li><\/ul>/);
  assert.match(card, /<p>Light\.<\/p>\s*<p>Never dark\.<\/p>/);
});

test("E-1986: a text section that holds more than words is built from its own markup, by the same rules as an html section", () => {
  const table = "<table><thead><tr><th>Day</th><th>Open</th></tr></thead><tbody><tr><td>Mon</td><td>8 to 5</td></tr></tbody></table>";
  const a = site([{ type: "text", title: "Hours", body: `<p>We are open:</p>${table}` }]);
  assert.equal(a.sections[0]!.type, "html");
  assert.match(a.html, /<p>We are open:<\/p><table>/);
  const cards = site([{ type: "text", title: "Values", body: "<div class=\"grid\"><article class=\"card\"><h3>Fresh</h3><p>Roasted on Tuesdays.</p></article></div>" }]);
  assert.equal(cards.sections[0]!.type, "html");
  // What an html section may not hold is not smuggled in and does not refuse the description: the words stay.
  const bad = site([{ type: "text", title: "Hours", body: "<p onclick=\"x()\">Open daily.</p><script>alert(1)</script><style>p{color:red}</style>" }]);
  assert.equal(bad.sections[0]!.type, "text");
  assert.equal(bad.sections[0]!.body, "Open daily.");
  assert.doesNotMatch(bad.html, /alert\(1\)|onclick/);
});

test("E-1986: a page that shows markup as text fails its check, code samples do not", () => {
  const check = (body: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-words-"));
    fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Northfield Coffee</title></head><body><main><h1>Coffee</h1>${body}</main></body></html>`);
    const out = new Findings();
    checkStatic(scanSite(dir), out);
    return out.list.filter((f) => f.id === "markup-shown");
  };
  const raw = check("<p>&lt;h2&gt;Our story&lt;/h2&gt;&lt;p&gt;We roast.&lt;/p&gt;</p>");
  assert.equal(raw.length, 1); assert.equal(raw[0]!.severity, "major"); assert.match(raw[0]!.message, /<h2>Our story<\/h2>/);
  assert.equal(check("<p>Tea &amp;amp; coffee</p>").length, 1);
  assert.equal(check("<p>**Fresh** coffee</p>").length, 1);
  assert.equal(check("<h2>## Our story</h2>").length, 1);
  for (const fine of ["<p>The &lt;h1&gt; tag is the headline.</p>", "<pre>&lt;p&gt;x&lt;/p&gt;</pre>", "<p>Write <code>&lt;b&gt;x&lt;/b&gt;</code></p>", "<p>AT&amp;T, 5 * 3 * 2</p>", "<textarea>&lt;p&gt;x&lt;/p&gt;</textarea>", "<p>Rated 5* by guests*</p>"]) assert.deepEqual(check(fine), [], fine);
});

test("E-2061: a map or a video in a frame becomes a link that opens on its own, a spacer goes, and words that are missing are asked for", () => {
  const read = (...sections: unknown[]) => readSpec({ name: "Elm Bakery", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Fresh bread", text: "Baked at five." }, ...sections] }] }, "");
  const link = (section: Record<string, unknown>): string => {
    const r = read(section);
    assert.ok(r.spec, JSON.stringify(r.problems));
    assert.match(r.notes.join("\n"), /pages\.0\.sections\.1: a frame of another site[^\n]*is a link/);
    const html = String(renderSite(r.spec, { now: new Date(0) } as never).files.get("index.html"));
    assert.doesNotMatch(html, /<iframe/);
    return /<a href="(https?:[^"]*)"[^>]*>[^<]*<\/a>/.exec(html)![0].replace(/&amp;/g, "&");
  };
  const frame = (src: string, more = "") => `<iframe src="${src}" width="600" height="400"${more}></iframe>`;
  assert.match(link({ type: "text", title: "Find us", body: frame("https://www.openstreetmap.org/export/embed.html?bbox=1&amp;layer=mapnik") }), /^<a href="https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=1&layer=mapnik"[^>]*>Find us \(openstreetmap\.org\)</);
  // The same in own markup, which was refused, and with a name of its own.
  assert.match(link({ type: "html", title: "Find us", html: `<p>Behind the mill.</p>${frame("https://maps.google.com/maps?q=12+Elm+Street&output=embed", ' title="Map of the way here"')}` }), /^<a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=12%20Elm%20Street"[^>]*>Map of the way here</);
  // Google's own frame address answers with an error outside a frame; the place it shows is in it.
  assert.match(link({ type: "text", title: "Find us", body: frame("https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3022.2!2d-73.98!3d40.75!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89c2:0x1!2sElm%20Bakery%20(Mill)!5e0") }), /query=Elm%20Bakery%20%28Mill%29"/);
  assert.match(link({ type: "text", title: "Find us", body: frame("https://www.google.com/maps/embed?pb=!1m14!1m12!1m3!1d3022.2!2d-73.98!3d40.75!2m3!1f0") }), /query=40\.75%2C-73\.98"/);
  assert.match(link({ type: "text", title: "Film", body: `See how we bake. ${frame("//www.youtube-nocookie.com/embed/abc123?rel=0")}` }), /^<a href="https:\/\/www\.youtube\.com\/watch\?v=abc123"[^>]*>Film \(youtube\.com\)</);
  // One without an address is no map: refused as before, now with what to write.
  const bad = read({ type: "html", title: "Find us", html: '<iframe srcdoc="<p>x</p>"></iframe>' });
  assert.match(htmlProblem(String((bad.value as any).pages[0].sections[1].html))!, /may not hold iframe[^\n]*Write a link to the map or video/);
  // A spacer holds nothing that could be missed.
  const spacer = read({ type: "text", body: "&nbsp;" }, { type: "text", title: "Story", body: "Two sisters." });
  assert.deepEqual((spacer.spec as any).pages[0].sections.map((s: any) => s.title), ["Fresh bread", "Story"]);
  assert.match(spacer.notes.join("\n"), /"&nbsp;" holds no words[^\n]*left out/);
  // Under a title something is missing. The answer says what, in words.
  const missing = read({ type: "text", title: "Story", body: "<!-- the owner's story goes here -->" });
  assert.deepEqual(missing.problems, [{ at: "pages.0.sections.1.body", message: "is empty: write what it should say." }]);
  assert.match(missing.notes.join("\n"), /pages\.0\.sections\.1: "<!-- the owner's story goes here -->" holds no words/);
});

test("live 2026-12-24: a name that ends in a full stop gets no second one in the footer", () => {
  const r = readSpec({ name: "Elm Bakery Co.", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Fresh bread", text: "Baked at five." }] }] }, "");
  assert.match(String(renderSite(r.spec!, { now: new Date(0) } as never).files.get("index.html")), /1970 Elm Bakery Co\. All rights reserved\./);
});
