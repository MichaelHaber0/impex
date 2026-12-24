// E-1403, second round (an independent reviewer with 30 more descriptions, 2026-12-23): opening hours came out as an article called
// "Mon", a dish was named after its sauce, a menu with categories lost every dish, "not provided by the owner" was read as "from the
// owner", and "no form" built a form. What has one clear meaning is built as meant; what is left out is named. No model, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";

type Obj = Record<string, any>;
const NAMED = "Build a website for Casa Lumbre.";
const OWN = { contact: { email: "info@casalumbre.test", source: "owner" } };
function read(sections: unknown[], more: Obj = {}, said = NAMED) {
  const r = readSpec({ name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections }], ...more }, said);
  assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes]));
  return { spec: r.spec, sections: r.spec.pages[0]!.sections as Obj[], notes: r.notes.join("\n") };
}
const one = (section: Obj, more?: Obj) => { const r = read([section], more); return { ...r, section: r.sections[0]! }; };

test("E-1403: opening hours are lines of days and times, in whatever shape they come", () => {
  const days = { type: "hours", days: [{ day: "Monday", open: "17:00", close: "22:00" }, { day: "Tuesday", hours: "17-22" }, { day: "Sunday", closed: true }] };
  assert.deepEqual(one(days).section, { type: "info", groups: [{ label: "Opening hours", lines: ["Monday: 17:00-22:00", "Tuesday: 17-22", "Sunday: closed"] }] });
  assert.deepEqual(one({ type: "info", title: "When we cook", hours: { "Mon-Fri": "5pm-10pm", Sat: { open: "4pm", close: "11pm" } } }).section.groups, [{ label: "When we cook", lines: ["Mon-Fri: 5pm-10pm", "Sat: 4pm-11pm"] }]);
  const groups = one({ type: "info", groups: [{ label: "Hours", lines: [{ day: "Mon", from: "9:00", to: "17:00" }] }, { label: "Address", lines: ["48 Alder Row"] }] }).section.groups;
  assert.deepEqual(groups, [{ label: "Hours", lines: ["Mon: 9:00-17:00"] }, { label: "Address", lines: ["48 Alder Row"] }]);
  const contact = (hours: unknown) => read([{ type: "text", body: "Hi." }], { contact: { ...OWN.contact, hours } }).spec.contact!.hours;
  assert.deepEqual(contact([{ day: "Monday", open: "17:00", close: "22:00" }, { day: "Sunday", closed: true }]), ["Monday: 17:00-22:00", "Sunday: closed"]);
  assert.deepEqual(contact({ "Mon-Fri": "5pm-10pm", Sat: { open: "4pm", close: "11pm" } }), ["Mon-Fri: 5pm-10pm", "Sat: 4pm-11pm"]);
  // A range of days is not a name with something said about it.
  const names = (items: string[]) => one({ type: "list", title: "Opening hours", items }).section.items;
  assert.deepEqual(names(["Mon - Fri: 9:00 - 17:00", "Sat \u2013 Sun: closed"]), [{ name: "Mon - Fri", text: "9:00 - 17:00" }, { name: "Sat \u2013 Sun", text: "Closed" }]);
  assert.deepEqual(names(["Monday - Friday 9am to 5pm", "Saturday 10am to 2pm"]), [{ name: "Monday - Friday 9am to 5pm" }, { name: "Saturday 10am to 2pm" }]);
  assert.deepEqual(names(["Ethiopia Guji \u2014 washed, jasmine and peach."]), [{ name: "Ethiopia Guji", text: "Washed, jasmine and peach." }], "a name and what is said about it, as before");
});

test("E-1403: a dish, a service or a project is the name of its item, not a remark on it", () => {
  const items = (type: string, list: Obj[]) => one({ type, title: "Ours", items: list }).section.items;
  assert.deepEqual(items("menu", [{ dish: "Charred leeks", description: "Romesco and almonds", price: 9 }]), [{ name: "Charred leeks", text: "Romesco and almonds", price: "9" }]);
  assert.deepEqual(items("services", [{ service: "Boiler repair", description: "Same day." }, { description: "We clear blocked drains.", service: "Drain cleaning" }]), [{ title: "Boiler repair", text: "Same day." }, { title: "Drain cleaning", text: "We clear blocked drains." }]);
  assert.deepEqual(items("list", [{ project: "Harbour mural", description: "Forty metres of wall.", year: "2021" }]), [{ name: "Harbour mural", text: "Forty metres of wall. Year: 2021." }]);
  assert.deepEqual(items("list", [{ cocktail: "Smoked Negroni", price: "$12" }]), [{ name: "Smoked Negroni", price: "$12" }], "a word nobody foresaw");
  assert.deepEqual(items("menu", [{ name: "Clams", vegan: false, spicy: true, price: "$14" }]), [{ name: "Clams", text: "Spicy.", price: "$14" }]);
});

test("E-1403: a menu with categories becomes one list for each, with every dish", () => {
  const starters = [{ name: "Charred leeks", price: "$9" }, { name: "Clams", price: "$14" }], mains = [{ name: "Oak roast lamb", price: "$32" }], after = { type: "text", title: "Book", body: "Call us." };
  const want = [{ type: "list", title: "Our menu: Starters", items: starters }, { type: "list", title: "Mains", items: mains }, after];
  for (const menu of [
    { categories: [{ name: "Starters", items: starters }, { name: "Mains", items: mains }] }, { items: [{ title: "Starters", dishes: starters }, { title: "Mains", dishes: mains }] },
    { categories: { Starters: starters, Mains: mains } }, { starters, mains },
  ]) {
    const r = read([{ type: "menu", title: "Our menu", ...menu }, after]);
    assert.deepEqual(r.sections, want, JSON.stringify(menu));
    assert.match(r.notes, /2 lists[^\n]*move down by 1/, "the places after it moved: a correction must know");
  }
  const faq = read([{ type: "faq", title: "Questions", items: [{ category: "Orders", questions: [{ question: "Do you ship?", answer: "Yes." }] }, { category: "Beans", questions: [{ question: "Whole beans?", answer: "Always." }] }] }]).sections;
  assert.deepEqual(faq, [{ type: "faq", title: "Questions: Orders", items: [{ q: "Do you ship?", a: "Yes." }] }, { type: "faq", title: "Beans", items: [{ q: "Whole beans?", a: "Always." }] }]);
});

test("E-1403: the band at the top of a page is its hero, with its picture", () => {
  const look = (src: string) => (src === "hero.jpg" ? { src: "assets/img/hero.jpg", alt: "An oak fire", width: 1200, height: 800 } : undefined);
  for (const type of ["banner", "header", "welcome", "hero-section", "Hero Banner"]) {
    const r = readSpec({ name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections: [{ type, heading: "Wood fired dinners", subheading: "Every night over oak", button: { text: "Mail us", link: "mailto:info@casalumbre.test" }, backgroundImage: "hero.jpg" }] }] }, NAMED, look);
    assert.ok(r.spec?.kind === "site", type);
    assert.deepEqual(r.spec.pages[0]!.sections[0], { type: "hero", title: "Wood fired dinners", text: "Every night over oak", actions: [{ label: "Mail us", href: "mailto:info@casalumbre.test" }], image: look("hero.jpg") }, type);
  }
  const later = read([{ type: "text", body: "Hi." }, { type: "banner", heading: "Dinner?", button: { text: "Mail us", link: "mailto:info@casalumbre.test" } }]).sections[1]!;
  assert.equal(later.type, "cta", "further down it is a call to action");
  assert.equal(read([{ type: "text", body: "Hi." }, { type: "about-section", text: "Two friends." }]).sections[1]!.type, "text");
});

test("E-1403: details the owner has yet to give are examples, the owner's own are theirs whatever the source says", () => {
  const phone = "+44 20 7946 0812", source = (word: string | undefined, said = NAMED) => read([{ type: "text", body: "Hi." }], { contact: { phone, ...(word ? { source: word } : {}) } }, said).spec.contact!.source;
  for (const w of ["not provided by the owner", "to be provided by the owner", "owner has not given it yet", "awaiting the owner", "unknown", "needs confirmation from the client", "the owner should replace it"]) assert.equal(source(w), "sample", w);
  for (const w of ["client", "provided by the owner", "given in the request", "user"]) assert.equal(source(w), "owner", w);
  for (const w of ["sample", "made up", undefined, "research"]) assert.equal(source(w, `${NAMED} Phone (020) 7946-0812.`), "owner", `the number stands in their words, marked ${w}`);
});

test("E-1403: a section somebody marked as made up is shown as an example, whatever the mark is called", () => {
  const item = { quote: "Lovely.", name: "A. Guest" };
  for (const mark of [{ sample: "made up" }, { sample: "yes, invented" }, { isSample: true }, { example: true }, { placeholder: true }, { fictional: true }, { demo: "true" }, { is_placeholder: "yes" }]) {
    const r = one({ type: "testimonials", ...mark, items: [item] });
    assert.equal(r.section.sample, true, JSON.stringify(mark));
    assert.equal(r.notes, "", JSON.stringify(mark));
  }
  for (const mark of [{ sample: "no" }, { sample: false }, { isSample: false }, { sample: "real, from the owner" }]) assert.notEqual(one({ type: "testimonials", ...mark, items: [item] }).section.sample, true, JSON.stringify(mark));
});

test("E-1403: a design in words is read for all it says, and a \"not\" is a not", () => {
  const design = (d: unknown) => read([{ type: "text", body: "Hi." }], { design: d }).spec.design;
  assert.deepEqual(design("warm, dark, serif, brand colour #7a3b12"), { mood: "warm", scheme: "dark", fonts: "serif", brand: "#7a3b12" });
  assert.deepEqual(design({ mood: "warm", scheme: "light and dark" }), { mood: "warm", scheme: "auto" });
  assert.deepEqual(design({ mood: "not playful, rather elegant", scheme: "no dark mode, light" }), { mood: "elegant", scheme: "light" });
  assert.deepEqual(design({ mood: "calm", scheme: "without dark mode" }), { mood: "calm", scheme: "light" }, "no dark means light");
  assert.match(read([{ type: "text", body: "Hi." }], { design: "like a Sunday morning" }).notes, /design[^\n]*Sunday morning/, "nothing in it can be used: said");
});

test("E-1403: valid parts keep their place", () => {
  const main = { label: "Mail us", href: "mailto:info@casalumbre.test" }, more = { label: "Call", href: "tel:+44-20-7946-0812" };
  assert.deepEqual(one({ type: "cta", title: "Dinner?", actions: [more], action: main }).section, { type: "cta", title: "Dinner?", actions: [more], action: main });
  assert.deepEqual(one({ type: "text", title: "Fire", intro: "All of it over oak.", body: "Two friends opened it." }).section, { type: "text", title: "Fire", intro: "All of it over oak.", body: "Two friends opened it." });
});

test("E-1403: nothing is lost without a word: a plan's highlight, a currency beside words, contact details at the top", () => {
  const plans = one({ type: "pricing", plans: [{ name: "Team", price: "12", currency: "EUR", highlight: "Best value", features: ["a"] }, { name: "Solo", price: "5", currency: "EUR", recommended: "Recommended", features: ["b"] }] }).section.plans;
  assert.deepEqual(plans, [{ name: "Team", price: "\u20ac12", features: ["Best value", "a"] }, { name: "Solo", price: "\u20ac5", features: ["Recommended", "b"] }], "the badge of the builder says \"Most popular\": only where that was said");
  assert.deepEqual(one({ type: "pricing", plans: [{ name: "Team", price: "12", badge: "Most popular", features: ["a"] }] }).section.plans, [{ name: "Team", price: "12", featured: true, features: ["a"] }]);
  const prices = one({ type: "list", title: "Bread", items: [{ name: "Loaf", price: "from 15", currency: "EUR" }, { name: "Roll", price: "15-20", currency: "USD" }, { name: "Bun", price: "\u20ac3", currency: "EUR" }, { name: "Cake", price: "ab 30", currency: "NOK" }] }).section.items.map((i: Obj) => i.price);
  assert.deepEqual(prices, ["from \u20ac15", "$15-20", "\u20ac3", "ab 30 NOK"]);
  const top = read([{ type: "contact", title: "Write" }], { email: "info@casalumbre.test", phone: "+44 20 7946 0812", address: { street: "48 Alder Row", city: "Portland" }, openingHours: { Mon: "9-17" } }, `${NAMED} info@casalumbre.test, +44 20 7946 0812, 48 Alder Row, Portland, Mon 9-17`).spec.contact;
  assert.deepEqual(top, { email: "info@casalumbre.test", phone: "+44 20 7946 0812", address: "48 Alder Row, Portland", hours: ["Mon: 9-17"], source: "owner" });
});

test("E-1403: a form is read the way form services and frameworks write it", () => {
  const form = (f: unknown, more: Obj = {}) => { const r = one({ type: "contact", title: "Write", form: f, ...more }, OWN); return { ...r, fields: (r.section.fields ?? []) as Obj[] }; };
  const text = (label: string) => ({ label, type: "text" });
  const submit = form({ fields: [text("Name"), { label: "Email", type: "email" }, { type: "submit", label: "Send inquiry" }, { type: "reset", label: "Clear" }] });
  assert.deepEqual([submit.fields, submit.section.submitLabel], [[text("Name"), { label: "Email", type: "email" }], "Send inquiry"], "the button is no question");
  const hidden = form({ fields: [text("Name"), { name: "_subject", type: "hidden", value: "New inquiry" }, { name: "_gotcha", type: "text", hidden: true }, { name: "bot-field" }, { type: "captcha", label: "Are you human?" }] });
  assert.deepEqual(hidden.fields, [text("Name")]);
  assert.match(hidden.notes, /_subject[^\n]*_gotcha[^\n]*bot-field[^\n]*Are you human/, "what a visitor never fills in is left out and named");
  const names = form({ name: "wholesale-form", fields: [{ name: "business_name", type: "text", required: true }, { name: "contactPerson" }, { name: "email", type: "email" }, { id: "monthly-volume", type: "select", options: ["5 kg", "20 kg"] }, "Anything else?"] });
  assert.deepEqual(names.fields.map((f) => f.label), ["Business name", "Contact person", "Email", "Monthly volume", "Anything else?"]);
  assert.equal(names.section.formTitle, undefined, "a technical name is no title");
  const kinds = form({ fields: [{ label: "Which days suit you?", type: "multi-select", options: ["Mon", "Wed"] }, { label: "When exactly?", type: "datetime-local" }, { label: "Which day?", type: "date" }, { label: "Tell us more", type: "multiline" }] }).fields.map((f) => f.type);
  assert.deepEqual(kinds, ["checkbox", "text", "date", "textarea"], "several choices stay several, a time is not cut off");
  for (const none of ["none", "no form", "No", "without a form", "off", false]) assert.equal(form(none).section.form, false, String(none));
  assert.equal(form("a short message form").section.form, true);
  const titles = form({ title: "Ask for a table", fields: ["Name"] }, { formTitle: "Reservations" });
  assert.equal(titles.section.formTitle, "Reservations");
  assert.match(titles.notes, /Ask for a table/);
  const help = form({ fields: [{ label: "Guests", type: "number", placeholder: "2", help: "Eight at most.", default: "2" }] });
  assert.equal(help.fields[0]!.hint, "Eight at most.");
  assert.match(help.notes, /"Guests"[^\n]*default/);
});

test("E-1403: a form that should go to another address than the site's says that it does not", () => {
  const to = "orders@casalumbre.test", note = /orders@casalumbre\.test[^\n]*info@casalumbre\.test/;
  for (const section of [{ form: { action: `mailto:${to}`, fields: ["Name"] } }, { form: { to, fields: ["Name"] } }, { formEndpoint: `mailto:${to}` }, { email: to }, { form: { recipient: to } }]) assert.match(one({ type: "contact", title: "Wholesale", ...section }, OWN).notes, note, JSON.stringify(section));
  assert.equal(one({ type: "contact", title: "Write", form: { to: "info@casalumbre.test" } }, OWN).notes, "", "the same address is no other one");
});

test("E-1403: opening hours and an address written as fields of an info section are its groups", () => {
  assert.deepEqual(one({ type: "hours", title: "Hours", monday: "9-17", tuesday: { open: "9:00", close: "12:00" }, sunday: "closed" }).section, { type: "info", title: "Hours", groups: [{ label: "Hours", lines: ["Monday: 9-17", "Tuesday: 9:00-12:00", "Sunday: closed"] }] });
  assert.deepEqual(one({ type: "location", title: "Visit", address: "48 Alder Row", opening_hours: ["Mon-Fri 9-17", "Sat 10-14"], parking: "Behind the house" }).section, { type: "info", title: "Visit", groups: [{ label: "Address", lines: ["48 Alder Row"] }, { label: "Opening hours", lines: ["Mon-Fri 9-17", "Sat 10-14"] }, { label: "Parking", lines: ["Behind the house"] }] });
  assert.deepEqual(one({ type: "info", title: "Visit", groups: [{ label: "Address", lines: ["48 Alder Row"] }], hours: { Mon: "9-17" } }).section.groups, [{ label: "Address", lines: ["48 Alder Row"] }, { label: "Hours", lines: ["Mon: 9-17"] }]);
});

test("E-1403: a product with sizes stays one product, with every price", () => {
  const items = (list: Obj[]) => one({ type: "list", title: "Coffee", items: list }).section.items;
  assert.deepEqual(items([{ name: "Guji", variants: [{ size: "250 g", price: "$18" }, { size: "1 kg", price: 60 }] }, { name: "Kenya", sizes: [{ label: "250 g", price: "$20" }] }]), [{ name: "Guji", price: "250 g $18, 1 kg 60" }, { name: "Kenya", price: "250 g $20" }]);
  assert.deepEqual(items([{ name: "Oak table", price: "from $900", options: [{ name: "With two benches from our workshop", price: "$1,300" }, { name: "With six chairs from our workshop", price: "$1,900" }] }]), [{ name: "Oak table", price: "from $900", text: "With two benches from our workshop: $1,300. With six chairs from our workshop: $1,900." }]);
});

test("E-1403: what a page can show is not refused for its length, its number or a detail nobody has", () => {
  const w = (n: number) => "We cook over oak every night. ".repeat(Math.ceil(n / 30)).slice(0, n).trim(), many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const mail = { label: "Ask us for a wholesale price list for your cafe", href: "mailto:info@casalumbre.test" };
  for (const s of [
    { type: "hero", title: w(130), text: w(700) }, { type: "list", intro: w(900), items: [{ name: w(110), text: w(700), price: "from 12 euros a bag, 20 for two bags" }] }, { type: "features", items: many(20, () => ({ title: w(110), text: w(700) })) },
    { type: "testimonials", items: many(9, () => ({ quote: w(900) })) }, { type: "team", items: [{ name: "Ana", bio: w(700) }] }, { type: "faq", items: many(25, () => ({ q: w(260), a: w(2_000) })) },
    { type: "cta", title: "Dinner?", text: w(600), action: mail }, { type: "pricing", plans: [{ name: "Solo", price: "$1" }, { name: "Large", features: [w(200)] }, ...many(4, (i) => ({ name: `Plan ${i}`, price: "$2", features: ["x"] }))] },
    { type: "steps", items: [{ title: "Book" }] }, { type: "steps", items: many(12, () => ({ title: "Book" })) }, { type: "stats", items: [{ value: "twenty-five years and more", label: "over oak" }] }, { type: "stats", items: many(9, (i) => ({ value: String(i), label: "x" })) },
    { type: "info", groups: [{ label: "Address", lines: [w(300)] }] }, { type: "contact", submitLabel: "Send your wholesale inquiry to our roastery", formNote: w(600), fields: many(18, (i) => `Question ${i}`) },
  ]) assert.deepEqual(readSpec({ name: "Casa Lumbre", ...OWN, pages: [{ slug: "", title: "Home", sections: [s] }] }, NAMED).problems, [], `${s.type}: ${JSON.stringify(s).slice(0, 80)}`);
  read(many(30, () => ({ type: "text", body: "x" })), { tagline: w(250), description: w(600), contact: { ...OWN.contact, hours: many(14, (i) => `Day ${i}: 9-17`) } });
  assert.deepEqual(readSpec({ name: "Casa Lumbre", pages: many(20, (i) => ({ slug: i ? `p${i}` : "", title: w(100), description: w(350), sections: [{ type: "text", body: "x" }] })) }, NAMED).problems, []);
  // A section with nothing to show is still the model's to settle.
  for (const s of [{ type: "text", title: "Only a title" }, { type: "features", title: "Only a title" }]) assert.equal(readSpec({ name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections: [s] }] }, NAMED).problems.length, 1);
});

test("E-1403: of contact details half given and half made up, the owner's own stay and work", () => {
  const said = "A site for Casa Lumbre at 48 Alder Row, Portland. Write to info@casalumbre.test, we open Mon to Fri 9 to 5.";
  const contact = (c: Obj, words = said) => { const r = readSpec({ name: "Casa Lumbre", contact: c, pages: [{ slug: "", title: "Home", sections: [{ type: "contact", title: "Write to us" }] }] }, words); return { k: r.spec!.contact, notes: r.notes.join("\n"), sample: r.spec!.kind === "site" && r.spec!.pages[0]!.sections[0]!.sample === true }; };
  for (const source of [{ source: "sample" }, {}]) {
    const r = contact({ email: "info@casalumbre.test", phone: "+44 20 7946 0812", address: "48 Alder Row, Portland, OR 97204", hours: ["Mon-Fri 9-17", "Sat 10-14", "Sun closed"], ...source });
    assert.deepEqual(r.k, { email: "info@casalumbre.test", address: "48 Alder Row, Portland, OR 97204", hours: ["Mon-Fri 9-17", "Sun closed"], source: "owner" });
    assert.match(r.notes, /"\+44 20 7946 0812".*"Sat 10-14".*left out/);
    assert.equal(r.sample, false, "the form reaches the owner");
  }
  // Nothing of theirs, or only their hours: an example stays an example, a real address without a source stays the model's to settle.
  const sample = { email: "hello@example.com", phone: "+44 20 7946 0812", hours: ["Mon-Fri 9-17"], source: "sample" };
  assert.deepEqual(contact(sample, "A site for a restaurant, open Mon to Fri 9 to 5").k, sample);
  assert.deepEqual(contact({ email: "book@casalumbre.com", phone: "+44 20 7946 0812" }, "A site for Casa Lumbre").k, { email: "book@casalumbre.com", phone: "+44 20 7946 0812" });
  // What the model says was read on a page, or came from the owner, keeps that source: the facts nobody gave are listed at the build.
  assert.equal(contact({ email: "info@casalumbre.test", phone: "+44 20 7946 0812", source: "owner" }).k!.phone, "+44 20 7946 0812");
});

test("E-1403: a run of blanks takes no time and no room, wherever it stands", () => {
  const gap = " ".repeat(120_000), from = performance.now();
  const took = (what: string) => assert.ok(performance.now() - from < 1_500, `${what}: ${Math.round(performance.now() - from)} ms`);
  assert.deepEqual(one({ type: "list", items: [`Charred${gap}leeks`] }).section.items, [{ name: "Charred leeks" }]);
  took("a list item");
  const page = readSpec({ name: "Casa Lumbre", pages: [{ slug: "", title: `Dinner${gap}list`, sections: [{ type: "text", body: `Hi.${"\n".repeat(120_000)}Again.` }] }] }, NAMED).spec!;
  assert.ok(page.kind === "site" && page.pages[0]!.title === "Dinner list" && (page.pages[0]!.sections[0] as Obj).body === "Hi.\n\nAgain.");
  took("a title and a text");
  assert.equal(one({ type: "html", html: `<p${gap}class="a">Hi</p>` }).section.html, `<p class="a">Hi</p>`);
  took("markup");
});

// The third reviewer (2026-12-24), on what the first live runs had added: each of these was built as something else, without a word.
const FOUR = (hero: Obj) => [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Clean homes", ...hero }] }, ...["Services", "About", "Contact"].map((title) => ({ slug: title.toLowerCase(), title, sections: [{ type: "text", body: "x" }] }))];
const button = (hero: Obj) => { const r = readSpec({ name: "Casa Lumbre", ...OWN, pages: FOUR(hero) }, NAMED); assert.ok(r.spec?.kind === "site", JSON.stringify(r.problems)); return { got: ((r.spec.pages[0]!.sections[0] as Obj).actions ?? []) as Obj[], notes: r.notes.join("\n") }; };

test("E-1972 review: a title that stood alone takes the mark of an example with it", () => {
  const review = { type: "testimonials", items: [{ quote: "The best flat white in town.", name: "Anna Keller" }] }, title = { type: "text", title: "What our guests say", sample: true };
  assert.equal(read([{ type: "hero", title: "Hi" }, title, review]).sections[1]!.sample, true);
  assert.equal(read([{ type: "hero", title: "Hi" }, { ...title, sample: undefined }, { ...review, sample: true }]).sections[1]!.sample, true);
  assert.equal(read([{ type: "hero", title: "Hi" }, { ...title, sample: undefined }, review]).sections[1]!.sample, undefined);
});

test("E-1977 review: the header holds one button, and the others are named", () => {
  const two = read([{ type: "text", body: "Hi." }], { headerActions: [{ label: "Book a table", href: "https://tables.test/book" }, { label: "Order online", href: "https://tables.test/order" }] });
  assert.equal((two.spec as Obj).headerAction.label, "Book a table");
  assert.match(two.notes, /Not used:[^\n]*headerActions? "Order online"[^\n]*one button/);
});

test("E-1978 review: a button without an address goes to the page it names, never to the home page for the word \"home\", and is said", () => {
  for (const cta of ["Book a home visit", "Get a quote for your home", "Ask about our prices"]) { const r = button({ cta }); assert.deepEqual(r.got, [], cta); assert.match(r.notes, new RegExp(`Not used:[^\\n]*"${cta}"`)); }
  for (const [cta, href] of [["Home", "index.html"], ["Back to home", "index.html"], ["Home page", "index.html"], ["About us", "about.html"], ["Learn more about us", "about.html"], ["About our team", "about.html"], ["See what services we offer", "services.html"], ["Contact Casa Lumbre", "contact.html"]] as const) assert.deepEqual(button({ cta }).got, [{ label: cta, href }], cta);
  assert.match(button({ cta: "See what services we offer" }).notes, /"See what services we offer" goes to services\.html/);
  assert.equal(button({ cta: { label: "Our services", href: "services.html" } }).notes, "", "an address that was given is no guess");
  // The words and the address of one button, written as two fields.
  for (const pair of [{ button: "Start now", link: "contact.html" }, { button: "Start now", url: "/contact" }, { cta: "Start now", ctaLink: "contact" }, { button: "Start now", buttonUrl: "contact.html" }, { button: "Start now", href: "./contact.html" }]) assert.deepEqual(button(pair), { got: [{ label: "Start now", href: "contact.html" }], notes: "" }, JSON.stringify(pair));
});

test("E-1973 review: a list written by name is a list, also where one entry is called Label, Quote or Name", () => {
  const items = (type: string, map: Obj) => one({ type, title: "Ours", items: map }).section.items;
  assert.deepEqual(items("list", { Label: "£0.20", Poster: "£4", Flyer: "£0.10" }).map((i: Obj) => i.name), ["Label", "Poster", "Flyer"]);
  assert.deepEqual(items("features", { Quote: "Free within 24 hours", Repair: "While you wait", Pickup: "Every Friday" }), [{ title: "Quote", text: "Free within 24 hours" }, { title: "Repair", text: "While you wait" }, { title: "Pickup", text: "Every Friday" }]);
  assert.deepEqual(items("faq", { Name: "Casa Lumbre means house of embers.", "Do you ship?": "Yes." }), [{ q: "Name", a: "Casa Lumbre means house of embers." }, { q: "Do you ship?", a: "Yes." }]);
  assert.deepEqual(items("list", { Title: "£3", Heading: "£5" }).map((i: Obj) => i.name), ["Title", "Heading"], "two such words are two entries");
  // One entry stays one, in small letters or with capitals.
  assert.deepEqual(items("list", { name: "House blend", price: "£9", roast: "Dark" }), [{ name: "House blend", price: "£9", text: "Roast: Dark." }]);
  assert.deepEqual(items("list", { Name: "House blend", Description: "Cocoa and nut.", Price: "£9" }), [{ name: "House blend", text: "Cocoa and nut.", price: "£9" }]);
  assert.deepEqual(items("testimonials", { quote: "Warm rooms.", author: "Ana" }), [{ quote: "Warm rooms.", name: "Ana" }]);
});

test("E-1971 review: an app's views without a name get one that no other view has", () => {
  const app = readSpec({ name: "Pantry List", kind: "app", views: [{ slug: "", title: "Items", html: "<p>a</p>" }, { html: "<p>b</p>" }, { slug: "view-2", title: "Totals", html: "<p>c</p>" }] }, "An app");
  assert.ok(app.spec?.kind === "app", JSON.stringify(app.problems));
  assert.equal(new Set(app.spec.views.map((v) => v.slug)).size, 3);
  assert.equal(app.spec.views[2]!.slug, "view-2", "the view that has the name keeps it");
});

test("E-1985, live 2026-12-24: a section that stands among the pages belongs to the page before it", () => {
  // A bracket closed the home page behind its hero: its other sections came as pages, one of them became a page of its own, and two
  // refused the whole description.
  const hero = { type: "hero", title: "Cooked over embers" }, list = { type: "menu", title: "Tonight", items: [{ dish: "Charred leeks", price: 9 }] }, cta = { type: "cta", title: "Come by", action: { label: "Call us", href: "tel:+15550001111" } };
  const pages = (given: unknown[]) => { const r = readSpec({ name: "Casa Lumbre", ...OWN, pages: given }, NAMED); assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes])); return { pages: r.spec.pages.map((p) => [p.slug, p.sections.map((x) => x.type)]), notes: r.notes.join("\n") }; };
  const about = { slug: "about", title: "About", sections: [{ type: "text", body: "Two cooks and a grill." }] };
  const stray = pages([{ slug: "", title: "Home", sections: [hero] }, list, cta, about]);
  assert.deepEqual(stray.pages, [["", ["hero", "list", "cta"]], ["about", ["text"]]]);
  assert.match(stray.notes, /pages\.1 and pages\.2 \(menu, cta\) are sections, not pages: they stand on "Home", the page before them, and the pages after them move up by 2\./);
  // A page without sections takes those behind it; without any page before them they are the home page.
  assert.deepEqual(pages([{ slug: "", title: "Home" }, hero, about, { type: "contact" }]).pages, [["", ["hero"]], ["about", ["text", "contact"]]]);
  assert.deepEqual(pages([hero, list]).pages, [["", ["hero", "list"]]]);
  // A page may carry a type; with an address or sections of its own it is one.
  assert.deepEqual(pages([{ slug: "", title: "Home", sections: [hero] }, { type: "contact", slug: "contact", title: "Contact", sections: [{ type: "contact" }] }, { type: "text", path: "/story", title: "Story", body: "Two cooks and a grill." }]).pages, [["", ["hero"]], ["contact", ["contact"]], ["story", ["text"]]]);
});

// Fourth review (2026-12-24): a site of three pages whose pages were written as { type: "about", title, body } was built as one page, and
// passed its check. The rule above had read every such entry as a section.
test("E-2057: an entry among the pages that is named like a page, or that somebody names as one, is a page", () => {
  const home = { slug: "", title: "Home", sections: [{ type: "hero", title: "Fresh bread every day", text: "Baked at five." }] };
  const about = { type: "about", title: "About us", body: "Two sisters have baked here since the spring of last year." }, menu = { type: "menu", title: "Our menu", items: [{ name: "Rye loaf", price: "$6" }, { name: "Seeded roll", price: "$2" }] }, contact = { type: "contact", title: "Contact", text: "Come by." };
  const pages = (given: unknown[], more: Record<string, unknown> = {}, said = NAMED) => { const r = readSpec({ name: "Casa Lumbre", ...OWN, pages: given, ...more }, said); assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes])); assert.deepEqual(readSpec(r.value, said).value, r.value, "read once more it is the same"); return { pages: r.spec.pages.map((p) => [p.slug, p.title, p.sections.map((x) => x.type)]), notes: r.notes.join("\n"), spec: r.spec }; };
  const four = pages([home, about, menu, contact]);
  assert.deepEqual(four.pages, [["", "Home", ["hero"]], ["about-us", "About us", ["text"]], ["our-menu", "Our menu", ["list"]], ["contact", "Contact", ["contact"]]]);
  assert.match(four.notes, /pages\.1 to pages\.3 \(about, menu, contact\) are pages of one section each; what they say stands in its sections\.0/);
  // One name for the page and for its only section would be the same line twice.
  assert.equal((four.spec.pages[2]!.sections[0] as { title?: string }).title, undefined);
  // Its address is the one the links use, and a name or a heading is a title as well.
  const linked = { ...home, sections: [{ ...home.sections[0], actions: [{ label: "Who we are", href: "about.html" }, { label: "Write", href: "/contact" }] }] };
  assert.deepEqual(pages([linked, { type: "about", heading: "Two sisters, one oven", body: about.body }, { type: "contact", name: "Say hello", text: "Come by." }]).pages.map((p) => p[0]), ["", "about", "contact"]);
  // A menu of the site, or the owner, names it: then it is a page among sections, too.
  const call = { type: "cta", title: "Come by", action: { label: "Call us", href: "tel:+15550001111" } }, story = { type: "story", title: "Two sisters, one oven", body: about.body };
  assert.deepEqual(pages([home, call, story], { nav: [{ label: "Home", href: "index.html" }, { label: "Two sisters, one oven" }] }).pages.map((p) => [p[0], p[2]]), [["", ["hero", "cta"]], ["two-sisters-one-oven", ["text"]]]);
  assert.deepEqual(pages([home, call, story], {}, `${NAMED} It has a home page, a story page and nothing else.`).pages.map((p) => p[2]), [["hero", "cta"], ["text"]]);
  // Nobody names it and its title is a headline: a section, as before. So is everything on a site of one page.
  assert.deepEqual(pages([home, call, story]).pages.map((p) => p[2]), [["hero", "cta", "text"]]);
  assert.deepEqual(pages([home, { ...menu, title: "Tonight" }]).pages.map((p) => p[2]), [["hero", "list"]]);
  assert.deepEqual(pages([home, about, contact], {}, `${NAMED} A one-page site please, with an about part.`).pages.map((p) => p[2]), [["hero", "text", "contact"]]);
  assert.deepEqual(pages([{ slug: "", title: "Home" }, about, contact]).pages.map((p) => p[2]), [["text", "contact"]], "a home page with nothing on it takes them");
});

test("E-2057: sections that stand on a page under their own names are read as its sections", () => {
  const pages = (given: unknown[]) => { const r = readSpec({ name: "Casa Lumbre", ...OWN, pages: given }, NAMED); assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes])); assert.deepEqual(readSpec(r.value, NAMED).value, r.value, "read once more it is the same"); return { pages: r.spec.pages.map((p) => [p.slug, p.sections.map((x) => x.type)]), notes: r.notes.join("\n"), spec: r.spec }; };
  const hero = { title: "Cooked over embers", text: "Four plates over oak, every evening but Monday." }, call = { title: "Come by", action: { label: "Call us", href: "tel:+15550001111" } };
  const home = pages([{ type: "home", title: "Home", hero, features: [{ title: "Oak", text: "We burn nothing else." }, { title: "Four plates", text: "They change with the market." }], cta: call }, { title: "About", hero: { title: "Two cooks" }, sections: [{ type: "text", body: "Two cooks and a grill." }], faq: [{ q: "Do you take cards?", a: "Yes." }] }]);
  assert.deepEqual(home.pages, [["", ["hero", "features", "cta"]], ["about", ["hero", "text", "faq"]]]);
  assert.doesNotMatch(home.notes, /Not used/);
  assert.equal((home.spec.pages[0]!.sections[1] as { items: unknown[] }).items.length, 2);
  // A word on its own is no section, and a page keeps what it says about itself.
  assert.deepEqual(pages([{ title: "Home", hero: "Cooked over embers", text: "Four plates over oak, every evening but Monday." }]).pages, [["", ["text"]]]);
});

test("E-1989, live 2026-12-24: a page sent without a title and an address goes by its headline", () => {
  const home = { slug: "", title: "Home", sections: [{ type: "hero", title: "Cooked over embers" }] };
  const pages = (given: unknown[]) => { const r = readSpec({ name: "Casa Lumbre", ...OWN, pages: given }, NAMED); assert.ok(r.spec?.kind === "site", JSON.stringify([r.problems, r.notes])); return { pages: r.spec.pages.map((p) => [p.slug, p.title]), notes: r.notes.join("\n") }; };
  const out = pages([home, { sections: [{ type: "hero", title: "What we cook tonight", text: "Four plates over oak." }, { type: "text", title: "More", body: "Two cooks and a grill." }] }]);
  assert.deepEqual(out.pages, [["", "Home"], ["what-we-cook-tonight", "What we cook tonight"]]);
  assert.match(out.notes, /pages\.1: it had no title and no slug, so it goes by its headline, "What we cook tonight"\./);
  // Without a headline at its top, the first title on it names it; the home page keeps its own name.
  assert.deepEqual(pages([{ sections: home.sections }, { sections: [{ type: "text", body: "Two cooks." }, { type: "text", title: "Our oven", body: "Brick." }] }]).pages, [["", "Home"], ["our-oven", "Our oven"]]);
  // Nothing on it names it: that is still a fault to put right.
  assert.equal(readSpec({ name: "Casa Lumbre", ...OWN, pages: [home, { sections: [{ type: "text", body: "Two cooks." }] }] }, NAMED).problems.length > 0, true);
});
