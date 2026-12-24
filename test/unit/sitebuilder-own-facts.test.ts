// E-1414, second round (two independent reviewers, 2026-12-23): "a plumber in Leeds" named no business, yet "Leeds Plumbing Co, family
// plumbers since 1998, 4.9 stars from 830 reviews" was built as the owner's own, and nothing on the page or in the answer said that
// nobody had given any of it. The other way round, an owner called Jane Smith, or one at 123 Main St, was told that they are made up.
// What counts is what stands in the owner's words, in whatever way it is written. No model, no network, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerFacts } from "../../src/sitebuilder/facts.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { specProblems } from "../../src/sitebuilder/spec.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";

const site = (name: string, sections: unknown[] = [{ type: "text", body: "We cook over oak." }], more: Record<string, unknown> = {}) => ({ name, pages: [{ slug: "", title: "Home", sections }], ...more });
function read(said: string, spec: unknown, noted?: string) {
  const r = readSpec(spec, `${said}\n${noted ?? ""}`);
  assert.ok(r.spec, JSON.stringify(r.problems));
  return { spec: r.spec, notes: r.notes, problems: specProblems(r.spec, { said: `${said}\n${noted ?? ""}` }), ...ownerFacts(r.spec, { said, ...(noted ? { noted } : {}) }) };
}
const NAMED = "Build a website for Casa Lumbre, my restaurant.";
/** What is listed as not from the owner on a page of the restaurant they named. */
const listed = (section: Record<string, unknown>, said = NAMED, more: Record<string, unknown> = {}) => read(said, site("Casa Lumbre", [section], more)).unsaid.join(" | ");
const body = (text: string) => ({ type: "text", body: text });

test("E-1414: a name made of the place and the trade in the request names no business", () => {
  for (const [said, name] of [
    ["Build me a website for a plumber in Leeds", "Leeds Plumbing Co"], ["A site for a yoga studio in Austin please", "Austin Yoga Studio"],
    ["Make a site for a bakery in Brooklyn", "Brooklyn Bakery"], ["Build me a website for a small coffee roaster", "Small Coffee Roaster"],
    ["Build a website for a book club", "The Book Club"], ["a website for a dog walking service in Bristol with a page about prices", "Bristol Dog Walking"],
    ["a landing page for a budgeting app for students", "Student Budgeting App"], ["a landing page for a budgeting app for students", "Budgeting"],
    ["I need a page for a padel club near Lake Como", "Lake Como Padel"], ["build me a website for a dentist in new york", "New York Dental"],
  ] as const) assert.deepEqual([read(said, site(name)).example, read(said, site(name)).named], [true, false], `${said} -> ${name}`);
});

test("E-1414: a business the owner named stays theirs, however they wrote it", () => {
  for (const [said, name] of [
    ["Build me a website for Leeds Plumbing Co", "Leeds Plumbing Co"], ["make a site for dryline plumbing", "Dryline Plumbing"], ["make a site for my bakery rosa's", "Rosa's Bakery"],
    ["Site for The Corner Bakery, please", "The Corner Bakery"], ["a site for corner bakery", "Corner Bakery"], ['My cafe is called "small coffee roaster"', "Small Coffee Roaster"],
    ["Build a website for our book club", "The Book Club"], ["I work at Dryline Plumbing, make us a site", "Dryline Plumbing"], ["a bakery in Leeds named Golden Crust", "Golden Crust Leeds"],
    ["Site for my dinners, book@casalumbre.test", "Casa Lumbre"], ["Bau mir eine Website für Bäckerei Weißmüller", "Bäckerei Weissmüller"], ["Website für Baeckerei Weissmueller", "Bäckerei Weißmüller"],
    ["Site for Padel Norte, a padel club in Leeds", "Padel Norte Leeds"], ["a landing page for my app Penny Wise", "Penny Wise"],
  ] as const) assert.deepEqual([read(said, site(name)).example, read(said, site(name)).named], [false, true], `${said} -> ${name}`);
  // Their words are in another script than the name on the site: nobody can tell from the letters. It is theirs to confirm, no example.
  const hebrew = read("תבנה לי אתר למסעדה שלי קאסה לומברה", site("Casa Lumbre"));
  assert.equal(hebrew.example, false);
  assert.match(hebrew.unsaid.join(), /the name "Casa Lumbre"/);
});

test("E-1414: a fact is listed wherever it stands: in any text, in the tagline, in an info box, in markup", () => {
  const all = listed(body("We cook over oak."), NAMED, { tagline: "Family-run since 1987", description: "Voted best grill 2023", footer: { text: "Licence 4471-B" } });
  assert.match(all, /1987/);
  assert.match(all, /2023/);
  assert.match(all, /4471-B/);
  assert.match(listed({ type: "hero", eyebrow: "Est. 2009", title: "Dinners" }), /2009/);
  assert.match(listed(body("In 2009, two friends opened a tiny grill on the corner.")), /2009/);
  assert.match(listed({ type: "hero", title: "Dinners", text: "Trusted by over 12,000 guests, with 25 years of experience and 4.9 stars from 830 reviews." }), /12,000 guests[^]*25 years[^]*4\.9 stars[^]*830 reviews/);
  assert.match(listed({ type: "info", title: "Visit", groups: [{ label: "Address", lines: ["48 Alder Row, Portland, OR 97209"] }, { label: "Hours", lines: ["Tue-Sun 17:00-22:00"] }, { label: "Phone", lines: ["+44 20 7946 0812"] }] }), /48 Alder Row, Portland, OR 97209[^]*Tue-Sun 17:00-22:00[^]*\+44 20 7946 0812/);
  assert.equal(listed(body("Call us on +44 20 7946 0812 or write to lucia@lumbre-events.test for a table.")), "Home (+44 20 7946 0812, lucia@lumbre-events.test)");
  assert.equal(listed(body("The kitchen seats 48 or more, and the terrace another 30 on warm evenings.")), "Home (kitchen seats 48, terrace another 30)", "the words beside a number that say what it counts");
  assert.match(listed({ type: "list", title: "Menu", items: [{ name: "Leeks", price: "9" }] }), /Leeks 9/);
  assert.match(listed({ type: "features", items: [{ title: "Licensed and insured", text: "Fully insured to 2 million." }, { title: "24/7", text: "Always open." }] }), /Licensed and insured[^]*2 million[^]*24\/7/);
  const money = listed(body("Dinner is ₹1200 or ¥3000 or CHF 45 or 45 kr."));
  for (const m of ["₹1200", "¥3000", "CHF 45", "45 kr"]) assert.ok(money.includes(m), `${m} in ${money}`);
  assert.match(listed({ type: "html", title: "Rates", html: "<table><tr><td>Oven course</td><td>$75</td></tr></table>" }), /\$75/);
});

test("E-1414: people and reviews the owner never spoke of are listed", () => {
  const story = listed(body("Chef Luca Moretti trained in Bologna before he and his wife Elena Moretti took over the kitchen."));
  assert.match(story, /Luca Moretti/);
  assert.match(story, /Elena Moretti/);
  assert.match(listed({ type: "testimonials", items: [{ quote: "Best night ever.", name: "Restaurant guest" }, { quote: "Wow.", name: "Happy customer" }] }), /review[^]*Restaurant guest[^]*Happy customer/);
  assert.equal(listed({ type: "testimonials", items: [{ quote: "Best night ever.", name: "Ana" }] }, `${NAMED} Ana wrote: "best night ever!"`), "");
  assert.equal(listed(body("Beans from Costa Rica, roasted in the Lake District. Our House Blend is back.")), "", "a place or a product name in a sentence is no person");
});

test("E-1414: what the owner did say is not listed, in whatever way it is written", () => {
  const same = (said: string, section: Record<string, unknown>) => assert.equal(listed(section, `${NAMED} ${said}`), "", `${said} -> ${JSON.stringify(section)}`);
  same("The oven course is 1250 euros, the tasting 18.5 euros.", { type: "list", items: [{ name: "Oven course", price: "1.250 €" }, { name: "Tasting", price: "18,50 €" }, { name: "Oven course", price: "1 250 €" }, { name: "Oven course", price: "CHF 1'250" }, { name: "Oven", price: "$1,250.00" }] });
  same("The tasting costs eighteen dollars and we seat two hundred and fifty guests, twenty-five years now.", body("Tasting: $18. We seat 250 guests after 25 years."));
  same("We are open 7am to 3pm, Tuesday to Sunday.", { type: "info", groups: [{ label: "Hours", lines: ["Tue–Sun 7:00 am – 3:00 pm", "Tue-Sun 07:00-15:00"] }] });
  same("Open Mon to Fri 9 to 5, Saturday 10-2.", { type: "info", groups: [{ label: "Hours", lines: ["Mon-Fri 9-17", "Mon-Fri: 09 – 17", "Mon-Fri 9:00-17:00", "Saturday 10 until 14", "Sat 10-2"] }] });
  same("Open Mon to Fri 9 to 5, Saturday 10-2.", body("Come by: we are open Mon-Fri 9-17 and Saturday 10-14."));
  same("Open from 9 to 17.", { type: "info", groups: [{ label: "Hours", lines: ["Mon-Fri 09:00-17:00"] }] });
  same("Call us at (020) 7946-0812.", body("Call +44 20-7946-0812 or 020.7946.0812 today."));
  same("Phone 020 7946 1958", body("Call +44 20 7946 1958."));
  same("Phone +44 20 7946 1958", body("Call 020 7946 1958."));
  same("We had 5k guests last year.", body("More than 5,000 guests came last year."));
  same("We are licensed and insured.", body("Licensed and insured."));
  same("My name is Luca Moretti.", body("Chef Luca Moretti opened the kitchen."));
  same("We opened in 2009", { type: "hero", eyebrow: "Since 2009", title: "Dinners" });
  same("", { type: "steps", title: "How it works", items: [{ title: "01 Book", text: "Pick 1 of 3 evenings." }, { title: "02 Eat", text: "Stay as long as you like." }] });
});

test("E-1414: a sample section and a form's own questions are not listed, and one fact is said once", () => {
  assert.equal(listed({ ...body("Founded in 1987 with 40 seats."), sample: true }), "");
  assert.equal(listed({ type: "contact", title: "Order", fields: [{ label: "How much a week?", type: "select", options: ["Under 10 kg", "10 to 50 kg"] }] }, `${NAMED} book@casalumbre.test`, { contact: { email: "book@casalumbre.test", source: "owner" } }), "");
  const twice = read(NAMED, { name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections: [body("We have 40 seats.")] }, { slug: "about", title: "About", sections: [body("We have 40 seats.")] }] }).unsaid.join();
  assert.equal(twice.match(/40 seats/g)?.length, 1, twice);
});

test("E-1414: the owner's own facts are never called made up", () => {
  const fine = (said: string, spec: unknown) => { const r = read(said, spec); assert.deepEqual([r.notes, r.problems, r.unsaid, r.example], [[], [], [], false], said); return r.spec; };
  const about = [{ type: "text", title: "About me", body: "I'm Jane Smith and I make stoneware." }];
  fine("Build a site for my studio Jane Smith Pottery. I'm Jane Smith, I make stoneware.", site("Jane Smith Pottery", about));
  fine("Build a site for my studio Kiln Lane. I'm Jane Smith, I make stoneware.", site("Kiln Lane", about));
  const given = (said: string, contact: Record<string, unknown>) => fine(`Site for Casa Lumbre, ${said}`, site("Casa Lumbre", undefined, { contact })).contact;
  assert.equal(given("123 Main St, Dayton, book@casalumbre.test", { email: "book@casalumbre.test", address: "123 Main St, Dayton", source: "owner" })?.address, "123 Main St, Dayton");
  assert.equal(given("call 415-555-0142, book@casalumbre.test", { email: "book@casalumbre.test", phone: "415-555-0142", source: "owner" })?.phone, "415-555-0142");
  given("phone 020 7946 1958", { phone: "+44 20 7946 1958", source: "owner" });
  given("phone (020) 7946-0812", { phone: "+44 20-7946-0812", source: "owner" });
  assert.equal(given("phone (020) 7946-0812", { phone: "+44 20-7946-0812" })?.source, "owner", "the source left out");
  // Nobody said them: still made up.
  const invented = read("Site for Casa Lumbre", site("Casa Lumbre", [{ type: "text", title: "About", body: "John Doe opened it at 123 Main St." }]));
  assert.equal(invented.spec.kind === "site" && invented.spec.pages[0]!.sections[0]!.sample, true);
  assert.match(invented.notes.join(), /invented/);
  const one = read("Site for Casa Lumbre. I'm Jane Smith.", site("Casa Lumbre", [{ type: "text", title: "About", body: "Jane Smith and John Doe run it." }]));
  assert.match(one.notes.join(), /invented person/, "one of the two is theirs, the other is not");
});

test("E-1414: a hint in a form's field is no fact", () => {
  const said = "Site for Casa Lumbre, book@casalumbre.test", contact = { email: "book@casalumbre.test", source: "owner" };
  for (const section of [
    { type: "contact", title: "Write", fields: [{ label: "Email", type: "email", placeholder: "you@example.com" }] },
    { type: "html", title: "Write", html: '<form method="post" enctype="text/plain" action="mailto:book@casalumbre.test"><label for="e">Email</label><input id="e" name="email" type="email" placeholder="jane@example.com"><button type="submit">Send</button></form>' },
  ]) {
    const r = read(said, site("Casa Lumbre", [section], { contact }));
    assert.equal(r.spec.kind === "site" && r.spec.pages[0]!.sections[0]!.sample, undefined, section.type);
    assert.deepEqual([r.problems, r.unsaid], [[], []], section.type);
  }
  // The address the form goes to is a fact, wherever it stands. A form that is nothing else is built as the builder's own, to the owner's address (E-1988).
  const form = '<form action="mailto:jane@example.com"><label for="e">Email</label><input id="e" name="email"><button>Send</button></form>';
  const made = (html: string) => { const r = read(said, site("Casa Lumbre", [{ type: "html", html }], { contact })); assert.ok(r.spec.kind === "site"); return { section: r.spec.pages[0]!.sections[0]!, files: renderSite(r.spec, { now: new Date(0) } as never).files }; };
  const own = made(`<table><tr><th>Mon</th><td>8 to 5</td></tr></table>${form}`);
  assert.deepEqual([own.section.type, own.section.sample], ["html", true]);
  const built = made(form);
  assert.deepEqual([built.section.type, built.section.sample], ["contact", undefined]);
  assert.match(built.files.get("index.html")!, /action="mailto:book@casalumbre\.test"/);
  assert.doesNotMatch(built.files.get("index.html")!, /jane@example\.com/);
});

test("E-1414: a long text without a blank, or one full of numbers, costs no time", () => {
  const n = 60_000, t0 = performance.now();
  for (const x of ["1", "a", "1.", "a.", "a@", "ש", "1 000 ", "9:30 ", "+1 503 246 88 ", "chef Ab ", "one hundred ", '"a" ', " "]) {
    const long = x.repeat(n / x.length);
    read(`Site for Casa Lumbre. ${long}`, site("Casa Lumbre"));
    if (long.trim()) ownerFacts(read(NAMED, site("Casa Lumbre", [body(`We cook. ${long.slice(0, 7_900)}`), { type: "html", html: `<p>We cook. ${long.slice(0, 19_900)}</p>` }])).spec, { said: NAMED });
  }
  const took = performance.now() - t0;
  assert.ok(took < 8_000, `${Math.round(took)} ms for 13 texts of 60,000 characters`);
});
