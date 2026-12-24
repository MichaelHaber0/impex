// E-2053 (fourth review, 2026-12-24): what a text may hold besides words, and what the visitor reads of it. The first reader of tags and
// Markdown changed prices ("£4<sup>99</sup>" became £499) and dates ("24. Dezember" became "1. Dezember"), broke addresses with "__" in
// them and left tables, code and struck words as signs. A figure, a date and an address must come out as they were written. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHtml, textOf } from "../../src/sitebuilder/html.ts";
import { rich } from "../../src/sitebuilder/markdown.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { markupShown, plainWords, proseWords, richWords } from "../../src/sitebuilder/words.ts";

type Obj = Record<string, any>;
function site(sections: unknown[]) {
  const r = readSpec({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee" }, ...sections] }] }, "");
  assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes]));
  const again = readSpec(r.value, "");
  assert.deepEqual(again.value, r.value, "read once more it is the same");
  const out = renderSite(r.spec, { now: new Date(0) } as never), html = out.files.get("index.html")!, main = parseHtml(html).all.find((e) => e.tag === "main")!;
  return { html, text: textOf(main), notes: r.notes.join("\n"), css: out.files.get("assets/styles.css")! };
}
const answer = (a: string) => site([{ type: "faq", title: "Questions", items: [{ q: "Q", a }] }]);

test("E-2053: raised and lowered figures stay beside the others, not in them", () => {
  for (const [given, want] of [["£4<sup>99</sup>", "£4.99"], ["$19<sup>99</sup>", "$19.99"], ["$9<sup>95</sup><small>/month</small>", "$9.95/month"], ["4<sup>99</sup> €", "4⁹⁹ €"], ["10<sup>9</sup>", "10⁹"], ["1<sup>1</sup>/<sub>2</sub> kg", "1¹/₂ kg"], ["CO<sub>2</sub>", "CO₂"], ["the 1<sup>st</sup> of May", "the 1st of May"], ["Northfield<sup>TM</sup>", "Northfield™"], ["Open daily<sup>*</sup>", "Open daily*"]] as const) {
    assert.equal(plainWords(given), want, given); assert.equal(richWords(given), want, given);
  }
  assert.match(site([{ type: "list", title: "Bags", items: [{ name: "House", price: "£4<sup>99</sup>" }] }]).text, /£4\.99/);
});

test("E-2053: struck words are struck on the page, and leave no hole where marks cannot stand", () => {
  assert.equal(richWords("Was <s>$25</s>, now $19.99"), "Was ~~$25~~, now $19.99");
  assert.match(answer("Was <s>$25</s>, now $19.99").html, /<p>Was <s>\$25<\/s>, now \$19\.99<\/p>/);
  assert.match(answer("~~Not on Sundays.~~ Open daily.").html, /<s>Not on Sundays\.<\/s> Open daily\./);
  assert.match(answer("Priced at <del>£8</del> <ins>£6</ins> until Sunday").html, /<p>Priced at <s>£8<\/s> £6 until Sunday<\/p>/);
  // A price, a name and a title are shown as they are.
  for (const [given, want] of [["<s>$20</s> $18", "$18"], ["~~$20~~ $18", "$18"], ["<del>£8</del> <ins>£6</ins>", "£6"], ["Was <s>$25</s>, now $19.99", "Was $25, now $19.99"]] as const) assert.equal(plainWords(given), want, given);
});

test("E-2053: a sentence stays one sentence, whatever small tag stands in it", () => {
  for (const tag of ["ins", "big", "tt", "nobr", "mark", "u", "small"]) assert.equal(richWords(`We pay <${tag}>two pounds</${tag}> a <b>bag</b>.`), "We pay two pounds a **bag**.", tag);
});

test("E-2053: where bold cannot be marked, the words and the links stay", () => {
  assert.equal(richWords("<b>Fresh</b><b>Local</b> beans in <a href=\"shop.html\">the shop</a>"), "FreshLocal beans in [the shop](shop.html)");
  assert.equal(richWords("<em>un</em>believable, see <a href=\"shop.html\">the shop</a>"), "unbelievable, see [the shop](shop.html)");
});

test("E-2053: what stands in angle brackets and is no tag stays", () => {
  assert.equal(richWords("<p>Write to Jane Doe <jane@northfield.test> for prices.</p>"), "Write to Jane Doe jane@northfield.test for prices.");
  assert.equal(richWords("<p>See <https://northfield.test/a> for more.</p>"), "See https://northfield.test/a for more.");
  assert.match(answer("<b>Java</b>: List<String> holds words.").html, /<strong>Java<\/strong>: List&lt;String&gt; holds words\./);
  assert.equal(richWords('<a href="tel:+44 20 7946 0000">Call us</a>'), "[Call us](tel:+442079460000)");
  assert.match(answer('<a href="tel:+44 20 7946 0000">Call us</a>').html, /<a href="tel:\+442079460000">Call us<\/a>/);
});

test("E-2053: a date that opens a line keeps its number", () => {
  const { html, text } = answer("24. Dezember: geschlossen\n25. Dezember: geschlossen\n31. Dezember: 10 bis 14 Uhr");
  assert.match(html, /<ol start="24"><li>Dezember: geschlossen<\/li><li>Dezember: geschlossen<\/li><li value="31">Dezember: 10 bis 14 Uhr<\/li><\/ol>/);
  assert.match(text, /Dezember/);
  assert.match(answer("Closed on:\n1. May\n3. October").html, /<p>Closed on:<\/p>\s*<ol><li>May<\/li><li value="3">October<\/li><\/ol>/);
  assert.match(answer("1. Order\n2. We roast\n3. You brew").html, /<ol><li>Order<\/li><li>We roast<\/li><li>You brew<\/li><\/ol>/);
  assert.match(answer("3. Grind\n4. Brew").html, /<ol start="3"><li>Grind<\/li><li>Brew<\/li><\/ol>/);
  assert.equal(proseWords('<ol start="3"><li>Grind</li><li>Brew</li></ol>'), "3. Grind\n4. Brew");
  // Entries with an empty line between them are one list.
  assert.match(answer("1. Order\n\n2. We roast\n\n3. You brew").html, /<ol><li>Order<\/li><li>We roast<\/li><li>You brew<\/li><\/ol>/);
  assert.match(answer("- Washed\n\n- Natural").html, /<ul><li>Washed<\/li><li>Natural<\/li><\/ul>/);
});

test("E-2053: a sign that opens a single line is no bullet", () => {
  for (const s of ["+ £2 for oat milk", "+ VAT", "+ 49 30 1234567", "* Contains nuts", "- 20% until Sunday"]) {
    assert.match(site([{ type: "list", title: "Menu", items: [{ name: "Flat white", text: s }] }]).text, new RegExp(s.replace(/[+*]/g, "\\$&")), s);
  }
  assert.match(answer("+ £2 for oat milk\n+ £1 for syrup").text, /\+ £2 for oat milk \+ £1 for syrup/);
  assert.match(answer("Included:\n- Breakfast").html, /<p>Included:<\/p>\s*<ul><li>Breakfast<\/li><\/ul>/);
  assert.match(answer("• Breakfast").html, /<ul><li>Breakfast<\/li><\/ul>/);
  assert.match(answer("+ Breakfast\n+ Parking").html, /<ul><li>Breakfast<\/li><li>Parking<\/li><\/ul>/);
});

test("E-2053: tables, quotes, code and links as models write them are built, not shown as signs", () => {
  const t = site([{ type: "text", title: "Hours", body: "We are open:\n\n| Day | Open |\n|---|:---:|\n| Mon | 9-5 |\n| **Sat** | closed |\n\nCome by." }]);
  assert.match(t.html, /<p>We are open:<\/p>\s*<div class="table-wrap"[^>]*><table><thead><tr><th scope="col">Day<\/th><th scope="col">Open<\/th><\/tr><\/thead><tbody><tr><td>Mon<\/td><td>9-5<\/td><\/tr><tr><td><strong>Sat<\/strong><\/td><td>closed<\/td><\/tr><\/tbody><\/table><\/div>\s*<p>Come by\.<\/p>/);
  assert.match(answer("> Best in town").html, /<blockquote><p>Best in town<\/p><\/blockquote>/);
  assert.match(answer("> 100 guests fit in").text, /> 100 guests fit in/);
  assert.match(answer("Use `HARBOUR10` at the till.").html, /<code>HARBOUR10<\/code>/);
  assert.match(answer("[Google Maps](https://www.google.com/maps/search/?api=1&query=12 Harbour Street, Portland)").html, /<a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=12%20Harbour%20Street,%20Portland">Google Maps<\/a>/);
  assert.match(answer('See [our menu](shop.html "Our menu").').html, /See <a href="shop\.html">our menu<\/a>\./);
  assert.match(answer("[Coffee](https://en.wikipedia.org/wiki/Coffee_(drink))").html, /<a href="https:\/\/en\.wikipedia\.org\/wiki\/Coffee_\(drink\)">Coffee<\/a>/);
  assert.match(answer("**Prices from £5* a bag**").html, /<strong>Prices from £5\* a bag<\/strong>/);
  assert.match(answer(`**${"long words ".repeat(30).trim()}**`).html, /<strong>long words /);
  assert.match(answer("_Open daily_ and ***very*** early").html, /<em>Open daily<\/em> and <strong><em>very<\/em><\/strong> early/);
  assert.match(answer("[1](see the note below)").text, /\[1\]\(see the note below\)/);
  for (const [given, want] of [["`HARBOUR10`", "HARBOUR10"], ["_Open daily_", "Open daily"], ['[our menu](shop.html "Our menu")', "our menu"], ["**Prices from £5* a bag**", "Prices from £5* a bag"]] as const) assert.equal(plainWords(given), want, given);
});

test("E-2053: an address keeps its signs, in a link and in a sentence", () => {
  assert.equal(rich("See [our post](https://www.facebook.com/elmbakery/posts/10?ref=page&__tn__=EH-R)"), 'See <a href="https://www.facebook.com/elmbakery/posts/10?ref=page&amp;__tn__=EH-R">our post</a>');
  assert.equal(rich("https://docs.example.org/3/library/__main__.html and **https://a.test/x**"), "https://docs.example.org/3/library/__main__.html and <strong>https://a.test/x</strong>");
  assert.equal(rich("**[Shop](shop.html)** and [**Shop**](shop.html)"), '<strong><a href="shop.html">Shop</a></strong> and <a href="shop.html"><strong>Shop</strong></a>');
  assert.equal(rich("The file __init__ stays"), "The file __init__ stays");
  assert.equal(rich('[x](https://a.test/"onclick=y)'), "x");
  assert.equal(rich("[x](javascript:alert(1))"), "x");
});

test("E-2053: words about tags can be written: in backticks, in <code>, or by naming the tag", () => {
  assert.equal(plainWords("What does the <br> tag do?"), "What does the <br> tag do?");
  assert.match(answer("You write `<b>word</b>` and the browser shows it bold.").html, /You write <code>&lt;b&gt;word&lt;\/b&gt;<\/code> and/);
  assert.match(answer("You write <code>&lt;b&gt;word&lt;/b&gt;</code> and the browser shows it bold.").html, /You write <code>&lt;b&gt;word&lt;\/b&gt;<\/code> and/);
});

test("E-2053: what the builder cannot turn into anything is named by the check", () => {
  for (const s of ["|---|---|", "| Mon | 9-5 |\n|---|---|", "[Map](https://a.test/x y)", "**a b*c**", "```html"]) assert.ok(markupShown(s), s);
  for (const s of ["5 | 6 | 7", "a --- b", "**", "** Only on weekdays", "Rated 5* by guests*"]) assert.equal(markupShown(s), undefined, s);
});

test("E-2053: a list inside a step or an entry has its own marks", () => {
  const { html, css } = site([{ type: "steps", title: "Your visit", items: [{ title: "Before you come", text: "Bring:\n- a towel\n- a bottle of water" }, { title: "At the desk", text: "Say hello." }] }]);
  assert.match(html, /<ol class="steps"><li><h3>Before you come<\/h3><p>Bring:<\/p>\s*<ul><li>a towel<\/li>/);
  for (const rule of css.matchAll(/(?:^|[},\n])\s*\.(steps|items|plan)([^{},]*\bli\b[^{},]*)/g)) assert.match(rule[2]!, />\s*li\b/, `.${rule[1]}${rule[2]} is meant for its own entries alone`);
  assert.match(css, /\.steps>li::before/);
});

test("E-2053: a text of nothing but opened tags is read, however deep", () => {
  for (const t of ["<b>".repeat(7000), "<div>".repeat(4000) + "Hello", "<ul><li>".repeat(4000) + "x"]) for (const f of [plainWords, richWords, proseWords]) assert.equal(typeof f(t), "string");
  assert.match(proseWords(`${"<div>".repeat(4000)}Hello <b>you</b>`), /Hello (?:\*\*)?you/);
});
