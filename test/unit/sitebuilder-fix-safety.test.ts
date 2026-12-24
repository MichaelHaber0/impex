// E-1418: what a correction must never do. Attack scripts of a cut-off review followed the builder's own hints word for word and
// got a wiped hero, contact details that vanished, and one site written over another. Every case here lost content in silence.
// No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { parseHtml, textOf } from "../../src/sitebuilder/html.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
function kit() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-fix-safe-")); roots.push(root);
  const store = new WorkspaceStore({ root }), mine = store.forTenant("owner");
  const tool = siteTools({ store, tenant: "owner" }).find((t) => t.name === "site_build") as Tool<unknown>;
  const build = async (input: Record<string, unknown>, sessionId = "s1") => {
    const ctx = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId } as ToolContext;
    const out = await tool.run(tool.input.parse(input), ctx).catch((e: Error) => ({ text: e.message, failed: true }));
    return typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  };
  const ws = (id?: string) => mine.get(id ?? mine.list()[0]!.id)!;
  const html = (f: string, id?: string, dir = "site") => ws(id).read(`${dir}/${f}`).toString("utf8");
  const words = (f: string, id?: string, dir = "site") => textOf(parseHtml(html(f, id, dir)).all.find((e) => e.tag === "main")!).replace(/\s+/g, " ").trim();
  return { build, ws, html, words, titles: () => mine.list().map((m) => m.title).sort() };
}
const idOf = (t: string) => /w-[a-z0-9]{12}/.exec(t)![0];
/** The place a refusal names, as a model reads it. */
const hint = (t: string) => /"fix": \[\{ "at": "([^"]+)"/.exec(t)?.[1];
interface Any { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const site = (name = "Casa Lumbre", title = "Wood fired dinners", over: Any = {}): Any => ({
  name, contact: { email: "book@casalumbre.test", phone: "+44 20 7946 0812", address: "48 Alder Row", source: "owner" }, pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title, text: "Every night over oak.", actions: [{ label: "Reserve", href: "contact.html" }] }, { type: "text", title: "Our oven", body: `The story of ${name}.` }] },
    { slug: "contact", title: "Contact", sections: [{ type: "contact", title: "Book a table" }] },
  ], ...over,
});
const ok = (out: { text: string; failed?: boolean }) => { assert.equal(out.failed, false, out.text); return out; };
const no = (out: { text: string; failed?: boolean }) => { assert.equal(out.failed, true, out.text); return out; };

test("a correction that names a site's workspace changes that site, never by a description refused for another one", async () => {
  const k = kit(), a = idOf(ok(await k.build({ spec: site() })).text);
  no(await k.build({ spec: site("Nordhafen Studio", "Murals and signs") }));
  ok(await k.build({ workspace: a, fix: [{ at: "pages.0.sections.0.text", value: "Only on Sundays." }] }));
  assert.match(k.words("index.html", a), /Wood fired dinners Only on Sundays\..*The story of Casa Lumbre/);
  // Another conversation, whose own new description is still waiting for a correction.
  const bad = site("Quill and Anchor", "Letterpress cards"); bad.pages[0].sections[0].actions[0].href = "nowhere.html";
  no(await k.build({ spec: bad }, "s2"));
  ok(await k.build({ workspace: a, fix: [{ at: "contact.phone", value: "+44 20 7946 0900" }] }, "s2"));
  assert.match(k.html("index.html", a), /Casa Lumbre/);
  assert.doesNotMatch(k.html("index.html", a), /Quill|Letterpress/);
  assert.match(k.html("contact.html", a), /7946 0900/);
});

test("without a workspace a correction means the site that was built, not the description refused over its name", async () => {
  const k = kit(), a = idOf(ok(await k.build({ spec: site() })).text);
  const second = no(await k.build({ spec: site("Nordhafen Studio", "Murals and signs") }));
  assert.match(second.text, /dir "site2" and nothing else/);
  ok(await k.build({ fix: [{ at: "pages.0.sections.0.title", value: "Bread and fire" }] }));
  assert.match(k.words("index.html", a), /^Bread and fire/);
  // The way out for another site needs none of the description again.
  const b = idOf(ok(await k.build({ dir: "site2" })).text);
  assert.match(k.words("index.html", b, "site2"), /Murals and signs/);
  // Once it is built, it no longer waits: a line of the first site is a line of the first site.
  ok(await k.build({ fix: [{ at: "pages.0.sections.0.title", value: "Fire and bread" }] }));
  assert.match(k.words("index.html", a), /^Fire and bread/);
  assert.match(no(await k.build({ workspace: a })).text, /Nothing was sent/);
  assert.match(k.words("index.html", a), /^Fire and bread/);
});

test("a new value is one by any name; a removal says nothing but its place", async () => {
  const story = { type: "text", title: "Story", body: "New story." };
  for (const key of ["value", "newValue", "new_value", "to", "new", "with", "val", "Value", "content", "replacement"]) {
    const k = kit(); ok(await k.build({ spec: site() }));
    ok(await k.build({ fix: [{ at: "pages.0.sections.1", [key]: story }] }));
    assert.match(k.words("index.html"), /Story New story\.$/, key);
  }
  const k = kit(); ok(await k.build({ spec: site() }));
  ok(await k.build({ fix: [{ at: "pages.0.sections.1", title: "Story", body: "Fields beside the place." }] }));
  assert.match(k.words("index.html"), /Story Fields beside the place\.$/);
  ok(await k.build({ fix: [{ at: "pages.0.sections.0.title", old: "Wood fired", new: "Oak fired" }] }));
  assert.match(k.words("index.html"), /^Oak fired dinners/);
  ok(await k.build({ fix: [{ at: "pages.0.sections.1", op: "remove" }] }));
  assert.doesNotMatch(k.words("index.html"), /Story/);
});

test("the place a refusal names takes the answer word for word", async () => {
  const dead = site(); dead.pages[0].sections[0].actions[0].href = "reservations.html";
  let k = kit(), out = no(await k.build({ spec: dead }));
  assert.equal(hint(out.text), "pages.0.sections.0.actions.0.href");
  ok(await k.build({ fix: [{ at: hint(out.text)!, value: "contact.html" }] }));
  assert.match(k.words("index.html"), /Wood fired dinners Every night over oak\. Reserve/);

  const unsaid = site(); delete unsaid.contact.source; unsaid.contact.email = "book@casalumbre-dinners.com";
  k = kit(); out = no(await k.build({ spec: unsaid }));
  assert.equal(hint(out.text), "contact.source");
  ok(await k.build({ fix: [{ at: "contact.source", value: "owner" }] }));
  assert.match(k.words("contact.html"), /book@casalumbre-dinners\.com.*20 7946 0812.*48 Alder Row/);

  k = kit(); out = no(await k.build({ spec: site(undefined, undefined, { headerAction: { label: "Reserve", href: "book.html" } }) }));
  assert.equal(hint(out.text), "headerAction.href");
  ok(await k.build({ fix: [{ at: hint(out.text)!, value: "contact.html" }] }));

  k = kit(); out = no(await k.build({ spec: site(undefined, undefined, { footer: { links: [{ label: "Contact", href: "contact.html" }, { label: "Menu", href: "menu.html" }] } }) }));
  assert.equal(hint(out.text), "footer.links.1.href");

  const markup = site(); markup.pages[0].sections.push({ type: "html", title: "Find us", html: `<p onclick="x()">Hi there</p>` });
  k = kit(); out = no(await k.build({ spec: markup }));
  assert.equal(hint(out.text), "pages.0.sections.2.html");
  ok(await k.build({ fix: [{ at: "pages.0.sections.2", value: `<p class="lead">Hi there</p>` }] }));
  assert.match(k.html("index.html"), /<p class="lead">Hi there<\/p>/, "markup put at the section is its markup");
});

test("no page says it is the home page: the first one is, and links to it by its name still work", async () => {
  const k = kit(), s = site(); s.pages[0].slug = "welcome"; s.pages[1].sections[0].actions = [{ label: "Back", href: "welcome.html" }];
  const out = ok(await k.build({ spec: s }));
  assert.match(out.text, /"Home" is the home page/);
  assert.match(k.words("index.html"), /Wood fired dinners/);
  assert.match(k.html("contact.html"), /href="index\.html"[^>]*>Back/);
});

test("an object changes the fields it names; one put at a text or a list never wipes what is there", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  let out = ok(await k.build({ fix: [{ at: "contact", value: { hours: ["Tue-Sun 17:00-22:00"] } }] }));
  assert.match(k.words("contact.html"), /book@casalumbre\.test.*20 7946 0812.*48 Alder Row.*17:00/);
  out = ok(await k.build({ fix: [{ at: "pages.0.sections.0", value: { type: "hero", heading: "Dinner by the fire" } }] }));
  assert.match(k.words("index.html"), /^Dinner by the fire Every night over oak\. Reserve/);
  assert.match(out.text, /pages\.0\.sections\.0 keeps what you did not name: text, actions/);
  ok(await k.build({ fix: [{ at: "pages.0.sections.0", value: { type: "text", title: "Now a text", body: "Another kind of section." } }] }));
  assert.match(k.words("index.html"), /^Casa Lumbre Now a text Another kind of section\. Our oven/, "another type is another section");
  out = ok(await k.build({ fix: [{ at: "pages.0.sections", value: { type: "faq", title: "Questions", items: [{ q: "Parking?", a: "Behind the house." }] } }] }));
  assert.match(k.words("index.html"), /^Casa Lumbre Now a text.*Our oven.*Questions Parking\? Behind the house\./, "a section put at the list is added at its end");
  out = no(await k.build({ fix: [{ at: "pages.0.sections.2", value: "Where can I park?" }] }));
  assert.match(out.text, /pages\.0\.sections\.2 is a faq section[^\n]*pages\.0\.sections\.2\.title/);
  out = no(await k.build({ fix: [{ at: "pages", value: "" }] }));
  assert.match(out.text, /pages is a list[^\n]*pages\.0 \(home\)?/);
  assert.match(k.words("index.html"), /Behind the house/);
});

test("another entry of a list is another one: it takes nothing from the one it replaces", async () => {
  const s = site(); s.pages[0].sections.push({ type: "list", title: "Dishes", items: [{ name: "Lamb", text: "Slow, over oak.", price: "€24" }, { name: "Trout", text: "From the river.", price: "€19" }] });
  const k = kit(); ok(await k.build({ spec: s }));
  ok(await k.build({ fix: [{ at: "pages.0.sections.2.items.0", value: { name: "Duck", price: "€22" } }, { at: "pages.0.sections.2.items.1", value: { price: "€20" } }] }));
  assert.match(k.words("index.html"), /Dishes Duck €22 Trout €20 From the river\.|Dishes Duck €22 Trout From the river\. €20/);
  assert.doesNotMatch(k.words("index.html"), /Slow, over oak/);
});

test("a correction that is refused leaves the description of the built site as it was", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  const bad = no(await k.build({ fix: [{ at: "tagline", value: "Since spring" }, { at: "pages.0.sections.0.actions.0.href", value: "nowhere.html" }] }));
  assert.match(bad.text, /send [^\n]*again/i);
  assert.doesNotMatch(bad.text, /do not send it again/);
  ok(await k.build({ fix: [{ at: "pages.0.sections.0.title", value: "Dinners over oak" }] }));
  assert.match(k.words("index.html"), /^Dinners over oak Every night over oak\. Reserve/);
  // One that brings a refused description forward is kept; one that makes it worse is not.
  const s = site(); s.pages[0].sections[0].actions[0].href = "a.html"; s.headerAction = { label: "Go", href: "b.html" };
  const j = kit(); no(await j.build({ spec: s }));
  no(await j.build({ fix: [{ at: "headerAction.href", value: "contact.html" }] }));
  no(await j.build({ fix: [{ at: "pages.1.sections.0.title", value: { a: 1, b: 2 } }] }));
  ok(await j.build({ fix: [{ at: "pages.0.sections.0.actions.0.href", value: "contact.html" }] }));
  assert.match(j.words("contact.html"), /^Contact Book a table/);
});

test("the skeleton of a description says nothing: not beside a correction, and not in place of a whole one", async () => {
  for (const spec of [{ name: "Casa Lumbre", pages: [] }, { pages: [] }, { name: "Casa Lumbre", pages: [{}] }, { name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections: [] }] }]) {
    const k = kit(); ok(await k.build({ spec: site() }));
    ok(await k.build({ spec, fix: [{ at: "pages.0.sections.0.title", value: "Dinners over oak" }] }));
    assert.match(k.words("index.html"), /^Dinners over oak Every night/, JSON.stringify(spec));
  }
  const k = kit(), dead = site(); dead.pages[0].sections[0].actions[0].href = "nowhere.html";
  no(await k.build({ spec: dead }));
  no(await k.build({ spec: { name: "Casa Lumbre", pages: [] } }));
  ok(await k.build({ fix: [{ at: "pages.0.sections.0.actions.0.href", value: "contact.html" }] }));
  assert.match(k.words("index.html"), /Wood fired dinners/);
});

test("a description of only some contact details or design choices keeps the others", async () => {
  const k = kit(); ok(await k.build({ spec: site(undefined, undefined, { design: { mood: "elegant", brand: "#7a2e1d", fonts: "serif", scheme: "dark" } }) }));
  ok(await k.build({ spec: { contact: { telephone: "+44 20 7946 0999", source: "owner" } } }));
  assert.match(k.words("contact.html"), /book@casalumbre\.test.*20 7946 0999.*48 Alder Row/);
  ok(await k.build({ spec: { design: { primaryColor: "#1d4f7a" } } }));
  assert.deepEqual(JSON.parse(k.html(".site/spec.json")).design, { mood: "elegant", brand: "#1d4f7a", fonts: "serif", scheme: "dark" });
});

test("a renamed site goes by its new name, so another site with the old name never lands on it", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  ok(await k.build({ fix: [{ at: "name", value: "Brasa Lumbre" }] }));
  assert.deepEqual(k.titles(), ["Site: Brasa Lumbre"]);
  const other = idOf(ok(await k.build({ spec: site("Casa Lumbre", "Another restaurant") }, "s2")).text);
  assert.deepEqual(k.titles(), ["Site: Brasa Lumbre", "Site: Casa Lumbre"]);
  assert.match(k.words("index.html", other), /Another restaurant/);
});

test("changes made by hand in a generated file are kept aside and named when a build writes it anew", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  k.ws().write("site/index.html", k.html("index.html").replace("</main>", "<p>Second door, ring twice.</p></main>"));
  const out = ok(await k.build({ fix: [{ at: "tagline", value: "Since spring" }] }));
  assert.match(out.text, /by hand[^\n]*index\.html[^\n]*\.site\/edited\/index\.html/);
  assert.match(k.html(".site/edited/index.html"), /ring twice/);
  assert.doesNotMatch(ok(await k.build({ fix: [{ at: "tagline", value: "Since May" }] })).text, /by hand/);
});

test("a page the owner wants gone goes: the reason alone settles it, and so does the same correction again", async () => {
  // An empty list of corrections beside the reason is nothing but the reason (E-2052: live, it was answered with how to write a correction).
  for (const again of [{ removed: "the owner asked for it" }, { removed: "the owner asked for it", fix: [{ at: "pages.contact" }] }, { removed: "the owner asked for it", fix: [] }, { removed: "the owner asked for it", fix: "[]", spec: "" }]) {
    const k = kit(), s = site(); s.pages[0].sections[0].actions = []; ok(await k.build({ spec: s }));
    assert.match(ok(await k.build({ fix: [{ at: "pages.contact" }] })).text, /LOST what the last build had/);
    const out = ok(await k.build(again));
    assert.doesNotMatch(out.text, /LOST/);
    assert.match(out.text, /Removed on purpose/);
    assert.ok(!k.ws().exists("site/.site/dropped.json"));
  }
});

test("a correction names a field the way a description does", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  const after = async (fix: unknown) => { const out = ok(await k.build({ fix })); assert.doesNotMatch(out.text, /Not used/, JSON.stringify(fix)); return k.words("index.html"); };
  assert.match(await after([{ at: "pages.0.sections.0.Title", value: "One" }]), /^One Every night/);
  assert.match(await after([{ at: "pages.0.sections.0.heading", value: "Two" }]), /^Two Every night/);
  assert.match(await after([{ at: "pages.0.sections.0.subtitle", value: "Open late." }]), /^Two Open late\. Reserve/);
  assert.match(await after([{ at: "pages.0.sections.1.content", value: "A new story." }]), /Our oven A new story\.$/);
  assert.match(await after([{ at: "pages/0/sections/0/title", value: "Three" }]), /^Three Open late/);
  assert.match(await after({ fix: [{ at: "pages.home.sections.last.body", value: "Told again." }] }), /Our oven Told again\.$/);
  assert.match(await after([{ at: "index.html.sections.0.actions.0.text", value: "Book" }]), /^Three Open late\. Book Our oven/);
  assert.match(await after([{ op: "add", path: "/pages/0/sections/1", value: { type: "text", body: "Put between." } }]), /Book Put between\. Our oven/);
  ok(await k.build({ fix: [{ at: "pages.contact.sections.0.email", value: "table@casalumbre.test" }] }));
  assert.match(k.words("contact.html"), /table@casalumbre\.test/, "a contact detail named at the form is the site's");
  const which = no(await k.build({ fix: [{ at: "sections.0.title", value: "x" }] }));
  assert.match(which.text, /pages\.0\.sections\.0\.title \(home\)[^\n]*pages\.1\.sections\.0\.title \(contact\)/);
});

test("no correction is dropped in silence, however many there are", async () => {
  const k = kit(); ok(await k.build({ spec: site() }));
  ok(await k.build({ fix: Array.from({ length: 70 }, (_, i) => ({ at: i < 69 ? "tagline" : "pages.0.sections.0.title", value: `Line ${i}` })) }));
  assert.match(k.words("index.html"), /^Line 69/);
  assert.match(no(await k.build({ fix: Array.from({ length: 900 }, () => ({ at: "tagline", value: "x" })) })).text, /300/);
});

test("pages named in another script get a plain file name, and links by that name find their page", async () => {
  const cafe = (over: Any = {}): Any => ({ name: "קפה נוגה", lang: "he", pages: [
    { slug: "", title: "בית", sections: [{ type: "hero", title: "קפה ומאפים", actions: [{ label: "לתפריט", href: "תפריט.html" }] }] },
    { slug: "תפריט", title: "תפריט", sections: [{ type: "text", title: "התפריט שלנו", body: "מאפים מהתנור." }] },
    { slug: "אודות", title: "אודות", sections: [{ type: "text", title: "עלינו", body: "משפחה אחת." }] },
  ], ...over });
  const k = kit(), out = ok(await k.build({ spec: cafe() }));
  assert.match(out.text, /pages\.1: "תפריט" is the file page-2\.html/);
  assert.match(k.html("index.html"), /href="page-2\.html"/);
  assert.match(k.words("page-2.html"), /מאפים מהתנור/);
  assert.match(k.words("page-3.html"), /משפחה אחת/);
  // A page with a Latin slug is found by its title too; one that is not there is told, never sent to the home page.
  const latin = cafe(); latin.pages[1].slug = "menu";
  const k2 = kit(); ok(await k2.build({ spec: latin }));
  assert.match(k2.html("index.html"), /href="menu\.html"/);
  const lost = cafe(); lost.pages[0].sections[0].actions[0].href = "צור-קשר.html";
  assert.match(no(await kit().build({ spec: lost })).text, /pages\[0\]\.sections\[0\]\.actions\[0\]\.href: The link "צור-קשר\.html"/);
  const greek = kit(); ok(await greek.build({ spec: { name: "Kafe Nota", pages: [{ slug: "", title: "Αρχική", sections: [{ type: "hero", title: "Καφές", actions: [{ label: "Μενού", href: "μενού" }] }] }, { title: "Μενού", sections: [{ type: "text", title: "Μενού", body: "Γλυκά." }] }] } }));
  assert.match(greek.html("index.html"), /href="page-2\.html"/);
});

test("E-1978 review: a correction that names the words standing there now changes only where they stand", async () => {
  const k = kit(), spec = site();
  spec.pages[0].sections.push({ type: "text", title: "Hours", body: "Bread & wine from 8 to 4." });
  ok(await k.build({ spec }));
  // The words as the page's own markup writes them.
  ok(await k.build({ fix: [{ at: "pages.0.sections.2.body", old: "Bread &amp; wine from 8 to 4", value: "Bread & wine from 8 to 5" }] }));
  assert.match(k.words("index.html"), /Bread & wine from 8 to 5\./);
  // Sent once more: nothing is left to change, and nothing is lost.
  assert.match(ok(await k.build({ fix: [{ at: "pages.0.sections.2.body", old: "from 8 to 4", value: "from 8 to 5" }] })).text, /pages\.0\.sections\.2\.body says so already/);
  assert.match(k.words("index.html"), /Bread & wine from 8 to 5\./);
  // Words that stand in another place: that place keeps its text, and the answer says what it holds.
  assert.match(no(await k.build({ fix: [{ at: "pages.0.sections.1.body", old: "from 8 to 5", value: "from 9 to 5" }] })).text, /pages\.0\.sections\.1\.body holds "The story of Casa Lumbre\.", not "from 8 to 5"/);
  assert.match(k.words("index.html"), /The story of Casa Lumbre\./);
});

// Fourth review (2026-12-24): "$3" was to become "$4" and the model named the entry before, a cake for $45. The answer was "says so
// already", because "$45" holds the letters "$4": the tart still cost $3 and the search ended there.
test("E-2058: the words a correction names are compared as words and figures, not letter by letter", async () => {
  const k = kit(), spec = site(), story = "We are two cooks. The kitchen is open from 7 to 18 on weekdays and from 8 to 14 on Saturdays. Everything on the table comes from farms we visit, and the oven has been burning since the first evening we opened the door.";
  spec.pages[0].sections.push({ type: "list", title: "To take home", items: [{ name: "Wedding cake", price: "$45" }, { name: "Apple tart", price: "$3" }, { name: "Loaves", price: "2 for $13, $3 each" }] }, { type: "text", title: "Hours", body: story });
  ok(await k.build({ spec }));
  const item = (n: number, old: string, value: string) => k.build({ fix: [{ at: `pages.0.sections.2.items.${n}.price`, old, value }] }), text = (old: string | undefined, value: string) => k.build({ fix: [{ at: "pages.0.sections.3.body", ...(old ? { old } : {}), value }] });
  const wrong = no(await item(0, "$3", "$4"));
  assert.match(wrong.text, /items\.0\.price holds "\$45", not "\$3"/); assert.doesNotMatch(wrong.text, /already/);
  assert.match(no(await text("from 6", "8 to 1")).text, /not "from 6"/, "\"8 to 14\" does not say \"8 to 1\"");
  assert.match(ok(await text("from 9 to 14", "from 8 to 14")).text, /says so already/, "that one it does say");
  // A bare number stands in many places of a text: that one of them is there does not say that the wanted one is.
  const bare = no(await text("7 am", "8"));
  assert.match(bare.text, /not "7 am"/); assert.doesNotMatch(bare.text, /already/);
  // The old words are not the first letters of another figure either.
  ok(await item(2, "$3", "$4")); assert.match(k.words("index.html"), /2 for \$13, \$4 each/);
  assert.match(no(await item(2, "$1", "$2")).text, /holds "2 for \$13, \$4 each", not "\$1"/);
  // Part of a word may still be meant.
  ok(await text("cook", "baker")); assert.match(k.words("index.html"), /We are two bakers\./);
  // A long text is not shown whole: the answer quotes the sentence that comes closest, to copy the words from.
  const near = no(await text("open 7 to 18", "open 6 to 18"));
  assert.match(near.text, /holds "\u2026The kitchen is open from 7 to 18 on weekdays and from 8 to 14 on Saturdays\.\u2026", not "open 7 to 18": copy the words as they stand there/, near.text);
  // New words over all of a long text: done, as asked, and said, because the way out of a refusal leads here.
  const all = ok(await text(undefined, "open from 6 to 18"));
  assert.match(all.text, /pages\.0\.sections\.3\.body held 2\d\d characters and now holds these 17 alone: "open from 6 to 18"\./, all.text);
  assert.doesNotMatch(ok(await text(undefined, story)).text, /and now holds/);
});

test("E-1989, live 2026-12-24: a refused correction is told where in its own value the fault is, not a place the site does not have", async () => {
  const k = kit();
  ok(await k.build({ spec: site() }));
  // The site has pages.0 and pages.1. The answer said to correct "pages.2.slug", and that call found "no such entry".
  const added = no(await k.build({ fix: [{ at: "pages.0.sections.0.text", value: "Only on Sundays." }, { at: "pages.+", value: { slug: "faq", title: "Questions", sections: [{ type: "faq", items: [{ q: "Do you take walk-ins?" }] }] } }] }));
  assert.match(added.text, /Nothing was changed, by none of these corrections\. Send all of them again, with sections\.0\.items\.0\.a put right in the value of "pages\.\+"\./, added.text);
  assert.doesNotMatch(added.text, /"at": "pages\.2/);
  const set = no(await k.build({ fix: [{ at: "pages.0.sections.1", value: { type: "faq", items: [{ q: "Do you take walk-ins?" }] } }] }));
  assert.match(set.text, /with items\.0\.a put right in the value of "pages\.0\.sections\.1"\./, set.text);
  // What is wrong elsewhere, because of a correction, still has a place of its own.
  const away = no(await k.build({ fix: [{ at: "pages.1" }] }));
  assert.equal(hint(away.text), "pages.0.sections.0.actions.0.href", away.text);
});
