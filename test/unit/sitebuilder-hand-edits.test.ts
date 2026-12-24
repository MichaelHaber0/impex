// E-1975: a page site_build wrote is changed in the site's description, not by hand. In the third live run the check had passed
// after six minutes; the model then edited the generated pages by hand 31 times in twelve minutes, took notes such as "This form
// is not connected yet" off, and gave the form an address that does not exist. The next build would have undone all of it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { siteDigest } from "../../src/sitebuilder/check-static.ts";
import { inItsDescription } from "../../src/sitebuilder/hand-edits.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { workspaceTools } from "../../src/workspace/tools.ts";
import { testApp } from "./helpers.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-hand-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const SPEC = { name: "Harbour Lantern Coffee", tagline: "Coffee & cake by the water", pages: [
  { slug: "", title: "Home", sections: [{ type: "hero", title: "Fresh coffee", text: "Roasted on Mondays." }, { type: "list", title: "Coffees", items: [{ name: "House blend", price: "£9" }, { name: "Dark roast", price: "£8" }] }] },
  { slug: "about", title: "About us", sections: [{ type: "text", title: "Who we are", body: "Two people & a drum roaster. We're open to visitors on Fridays." }, { type: "html", title: "Our map", html: '<p id="way">Left of the <b>harbour</b> gate.</p>' }] },
  { slug: "wholesale", title: "Wholesale", sections: [{ type: "contact", title: "Ask for prices", form: { fields: [{ label: "Cafe" }, { label: "Email", type: "email" }] } }] },
], contact: { email: "hello@example.com", source: "sample" } };
async function kit(spec: unknown = SPEC) {
  const root = tmp(), store = new WorkspaceStore({ root });
  const tools = [...workspaceTools({ store, tenant: "owner", dataDir: root, backends: [] }).map((t) => inItsDescription(t, (id) => store.forTenant("owner").get(id))), ...siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs") })];
  const call = async (name: string, input: Record<string, unknown>): Promise<string> => {
    const t = tools.find((x) => x.name === name) as Tool<unknown>;
    return Promise.resolve(t.run(t.input.parse(input), ctx)).then((o) => (typeof o === "string" ? o : `${o.failed ? "FAILED " : ""}${o.text}`), (e: Error) => `ERROR ${e.message}`);
  };
  const workspace = /w-[a-z0-9]{12}/.exec(await call("site_build", { spec: structuredClone(spec) }))![0], ws = store.forTenant("owner").get(workspace)!;
  const edit = (p: string, find: string, replace: string) => call("workspace_edit", { workspace, path: p, find, replace });
  return { call, edit, workspace, page: (f: string) => ws.read(`site/${f}`).toString("utf8"), write: (f: string, t: string) => ws.write(f, t), root: path.join(ws.filesDir, "site") };
}
/** The places an answer names, with the text it shows for each. */
const placesIn = (text: string): string[] => [.../\bstand at (.*?\))\. /.exec(text)?.[1]?.matchAll(/((?:pages|views|contact|footer|headerAction)[\w.+]*|name|tagline) \("/g) ?? []].map((m) => m[1]!);

test("an edit in a generated page changes nothing; the answer says how the change is made and where the words stand", async () => {
  const k = await kit();
  for (const [file, find, replace, places] of [
    ["index.html", '<h1 id="hero-1-title">Fresh coffee</h1>', '<h1 id="hero-1-title">Coffee from the harbour</h1>', ["pages.0.sections.0.title"]],
    // As a model remembers the page, not as it is: by hand such an edit did not find its text.
    ["index.html", "<h1>Fresh coffee</h1>", "<h1>Harbour coffee</h1>", ["pages.0.sections.0.title"]],
    ["about.html", "Two people &amp; a drum roaster.", "Three people &amp; a drum roaster.", ["pages.1.sections.0.body"]],
    ["about.html", "We're open to visitors on Fridays.", "We're open to visitors on Sundays.", ["pages.1.sections.0.body"]],
    ["about.html", "Left of the <b>harbour</b> gate.", 'Right of the <b class="tag">harbour</b> gate.', ["pages.1.sections.1.html"]],
    ["index.html", '<h3>House blend</h3>\n<span class="price">£9</span>', '<h3>Harbour blend</h3>\n<span class="price">£9.50</span>', ["pages.0.sections.1.items.0.name", "pages.0.sections.1.items.0.price"]],
  ] as const) {
    const before = k.page(file), said = await k.edit(`site/${file}`, find, replace);
    assert.match(said, new RegExp(`^FAILED site/${file.replace(".", "\\.")} was not changed: site_build writes this page`), said);
    assert.ok(said.includes(`site_build with {"workspace":"${k.workspace}","dir":"site","fix":[{"at":"`), said);
    assert.equal(k.page(file), before);
    assert.deepEqual(placesIn(said), places, said);
  }
  // Done as it says, it works.
  assert.match(await k.call("site_build", { workspace: k.workspace, dir: "site", fix: [{ at: "pages.1.sections.0.body", old: "Two people & a drum roaster.", value: "Three people & a drum roaster." }] }), /^Built/);
  assert.match(k.page("about.html"), /Three people &amp; a drum roaster\. We&#39;re open/);
});

test("the notes that say what is not real cannot be taken off by hand, and no place is guessed", async () => {
  const k = await kit();
  for (const [find, replace] of [["<strong>Sample content.</strong> The contact details on this site are examples.", ""], ["This form is not connected yet:", "We answer within a day:"], ["<span data-impex-sample>", "<span>"], ["nothing sent here reaches anybody.", "we use your details only to reply."]]) {
    const said = await k.edit("site/wholesale.html", find!, replace!);
    assert.match(said, /^FAILED site\/wholesale\.html was not changed: site_build writes this page[^\n]*stays until the owner has given the real/, said);
    assert.deepEqual(placesIn(said), []);
  }
  for (const [file, find, replace] of [["about.html", '<div class="nothing like this">', "<div>"], ["about.html", "</main>", "<section><h2>New</h2></section></main>"], ["wholesale.html", 'name="email"', 'name="mail"'], ["index.html", "<p>Roasted on Mondays.</p>", "<p>Roasted on Mondays.</p><p>And on Fridays.</p>"],
    // What the model of live run 3 sent (names of the kit put in): a field's inner name, its label with it, the menu's word, a text over itself.
    ["wholesale.html", 'name="Cafe" type="text"', 'name="cafeName" type="text"'], ["wholesale.html", "<h1>Home</h1>", "<h1>Coffee for cafes</h1>"], ["index.html", 'href="wholesale.html">Wholesale</a>', 'href="/api/wholesale">Wholesale</a>'],
    // The words the description uses for itself are no text of the page; what the builder writes by itself is in no description.
    ["index.html", "<p>list</p>", "<p>menu</p>"], ["wholesale.html", "sample", "real"], ["wholesale.html", ">Send message<", ">Ask for prices<"]]) {
    const said = await k.edit(`site/${file}`, find!, replace!);
    assert.match(said, /^FAILED [^\n]*This page is pages\.\d, its sections are 0 [^\n]*html section[^\n]*site\/assets\/custom\.css/, said);
    assert.deepEqual(placesIn(said), [], `${find}: nothing is guessed: ${said}`);
  }
  assert.match(await k.edit("site/about.html", "Two people &amp; a drum roaster.", "Two people &amp; a drum roaster."), /^FAILED [^\n]*find and replace are the same/);
});

test("E-1978 review: words that stand at several places are all named with what stands there, never one of them as the one that was meant", async () => {
  // The ready call changed the section's title when the page's was edited, the intro when the button was, the tagline of every page when the lead was.
  const k = await kit({ name: "Harbour Lantern Coffee", tagline: "Coffee & cake by the water", contact: SPEC.contact, pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Fresh coffee", text: "Roasted on Mondays." }] },
    { slug: "about", title: "About us", description: "Coffee & cake by the water", sections: [{ type: "text", title: "About us", body: "Two people." }] },
    { slug: "contact", title: "Contact", sections: [{ type: "contact", title: "Contact", intro: "Send message and we reply within a day." }] },
  ] });
  for (const [file, find, replace, places] of [
    ["about.html", "<h1>About us</h1>", "<h1>Our story</h1>", ["pages.1.title", "pages.1.sections.0.title"]], ["about.html", '<a href="about.html" aria-current="page">About us</a>', '<a href="about.html" aria-current="page">Our story</a>', ["pages.1.title", "pages.1.sections.0.title"]],
    ["contact.html", '<button class="btn" type="submit">Send message</button>', '<button class="btn" type="submit">Request a quote</button>', ["pages.2.sections.0.intro"]], ["about.html", '<p class="lead">Coffee &amp; cake by the water</p>', '<p class="lead">Two people, one roaster</p>', ["pages.1.description", "tagline"]],
  ] as const) {
    const said = await k.edit(`site/${file}`, find, replace);
    assert.deepEqual(placesIn(said), places, said);
    assert.doesNotMatch(said, /with this input/);
  }
  assert.match(await k.edit("site/contact.html", ">Send message<", ">Request a quote<"), /pages\.2\.sections\.0\.intro \("Send message and we reply within a day\."\)/, "the text shows that it is not the button");
});

test("E-1978 review: a place is changed only where the old words stand: another description may be waiting under the same places", async () => {
  const k = await kit(), page = (slug: string, title: string, sections: unknown[]) => ({ slug, title, sections });
  // A new description is refused for one link; in it the pages stand in another order.
  const other = { ...SPEC, pages: [page("about", "About us", [{ type: "text", title: "Our promise", body: "Fresh every week." }]), page("", "Home", [{ type: "hero", title: "Fresh coffee", actions: [{ label: "Shop", href: "javascript:alert(1)" }] }])] };
  assert.match(await k.call("site_build", { workspace: k.workspace, dir: "site", spec: other }), /^FAILED The spec/);
  assert.deepEqual(placesIn(await k.edit("site/index.html", '<h1 id="hero-1-title">Fresh coffee</h1>', '<h1 id="hero-1-title">Coffee from the harbour</h1>')), ["pages.0.sections.0.title"]);
  const said = await k.call("site_build", { workspace: k.workspace, dir: "site", fix: [{ at: "pages.0.sections.0.title", old: "Fresh coffee", value: "Coffee from the harbour" }] });
  assert.match(said, /^FAILED Nothing was changed:\n- pages\.0\.sections\.0\.title holds "Our promise", not "Fresh coffee"/, said);
});

test("an app's page is changed in its view", async () => {
  const k = await kit({ kind: "app", name: "Pantry List", views: [{ slug: "", title: "List", html: '<h1>Pantry</h1><p>Nothing here yet.</p><button type="button" id="add">Add item</button>' }] });
  const said = await k.edit("site/index.html", "<p>Nothing here yet.</p>", '<p class="empty">The shelf is empty.</p>');
  assert.deepEqual(placesIn(said), ["views.0.html"], said);
  assert.match(await k.call("site_build", { workspace: k.workspace, dir: "site", fix: [{ at: "views.0.html", old: "<p>Nothing here yet.</p>", value: '<p class="empty">The shelf is empty.</p>' }] }), /^Built/);
  assert.match(k.page("index.html"), /The shelf is empty\./);
  assert.match(await k.edit("site/index.html", "</main>", "<p>x</p></main>"), /^FAILED [^\n]*views\.0\.html[^\n]*site\/assets\/custom\.css/);
});

test("E-1978 review: no way round: a text that stands in the head too, an edit that runs from the head into the page, a site inside another one", async () => {
  const k = await kit(), all = (path: string, find: string, replace: string) => k.call("workspace_edit", { workspace: k.workspace, path, find, replace, all: true });
  const index = k.page("index.html"), wholesale = k.page("wholesale.html");
  for (const said of [await all("site/index.html", "Harbour Lantern Coffee", "Other Coffee"), await k.edit("site/index.html", "Harbour Lantern Coffee", "Other Coffee")]) assert.match(said, /^FAILED site\/index\.html was not changed: /, said);
  const from = wholesale.slice(wholesale.indexOf("</head>"));
  assert.match(await k.edit("site/wholesale.html", from, from.replace("<strong>This form is not connected yet:</strong> nothing sent here reaches anybody.", "")), /^FAILED site\/wholesale\.html was not changed: /);
  assert.deepEqual([k.page("index.html"), k.page("wholesale.html")], [index, wholesale]);
  assert.match(await k.call("site_build", { workspace: k.workspace, dir: "site/de", spec: { ...SPEC, name: "Hafenkaffee" } }), /^Built/);
  assert.match(await k.edit("site/de/index.html", "Fresh coffee</h1>", "Good coffee</h1>"), /^FAILED site\/de\/index\.html was not changed: [^\n]*"dir":"site\/de"/);
});

test("E-1978 review: an edit of 200,000 characters holds nobody up", async () => {
  const k = await kit();
  for (const [find, replace] of [["Roasted on Mondays.", "<".repeat(200_000)], ["<".repeat(100_000), "x"], [`${"<p".repeat(50_000)}`, "x"], ["Roasted on Mondays.", "<!--".repeat(50_000)]]) {
    const from = performance.now(), said = await k.edit("site/index.html", find!, replace!), ms = performance.now() - from;
    assert.match(said, /^FAILED site\/index\.html was not changed/);
    assert.ok(ms < 2000, `${Math.round(ms)} ms`);
  }
});

test("a page written whole over a generated one, and the builder's own records, are refused too", async () => {
  const k = await kit(), before = k.page("about.html");
  assert.match(await k.call("workspace_write", { workspace: k.workspace, path: `${k.workspace}/site/about.html`, content: "<!doctype html><title>x</title>" }), /^FAILED site\/about\.html was not changed: [^\n]*html section/);
  assert.equal(k.page("about.html"), before);
  assert.match(await k.edit("site/.site/spec.json", "Fresh coffee", "Good coffee"), /^FAILED site\/\.site\/spec\.json was not changed: /);
  assert.match(await k.call("workspace_write", { workspace: k.workspace, path: "site/new.html", content: "<!doctype html><title>x</title>" }), /^Created site\/new\.html/);
});

test("what the description has no place for is edited, with the word that the next build undoes it: the head of a page, a server file", async () => {
  const k = await kit();
  for (const [file, find, replace] of [["about.html", "</head>", '<meta name="google-site-verification" content="abc"></head>'], ["assets/styles.css", ".cta-band{", ".cta-band{color:red;"], ["robots.txt", "User-agent", "# mine\nUser-agent"]]) {
    const said = await k.edit(`site/${file}`, find!, replace!);
    assert.match(said, new RegExp(`^Edited site/${file!.replace(".", "\\.")}: 1 replacement\\.\\nsite_build wrote this file, and its next build writes it anew`), said);
    assert.ok(k.page(file!).includes(replace!));
  }
});

test("a file that is the model's own is edited as ever, also when the site has no description to change", async () => {
  const k = await kit();
  k.write("notes.txt", "one two"); k.write("site/extra.html", "<p>mine</p>");
  assert.equal(await k.edit("notes.txt", "two", "three"), "Edited notes.txt: 1 replacement.");
  assert.equal(await k.edit("site/extra.html", "mine", "yours"), "Edited site/extra.html: 1 replacement.");
  assert.equal(await k.edit("site/assets/custom.css", "/*", "/* a"), "Edited site/assets/custom.css: 1 replacement.");
  assert.match(await k.edit("notes.txt", "seven", "eight"), /^ERROR The text to replace was not found in notes\.txt\.$/);
  k.write("site/.site/spec.json", "{");
  assert.equal(await k.edit("site/index.html", "Fresh coffee</h1>", "Good coffee</h1>"), "Edited site/index.html: 1 replacement.", "nothing else could change it");
});

test("E-1978: a page that lost its notes since the build, by whatever way, fails the check until it is written anew", async () => {
  const k = await kit(), check = () => k.call("site_check", { staticOnly: true });
  assert.doesNotMatch(await check(), /notice-removed/);
  // By a script, which no edit tool sees.
  const honest = k.page("wholesale.html");
  k.write("site/wholesale.html", honest.replace("<strong>This form is not connected yet:</strong> nothing sent here reaches anybody.", "We use your details only to reply to your inquiry."));
  k.write("site/index.html", k.page("index.html").replaceAll(" data-impex-sample", ""));
  const said = await check();
  assert.match(said, /^FAILED Result: FAIL/);
  assert.match(said, new RegExp(`\\[major\\] notice-removed: [^\\n]*index\\.html[^\\n]*wholesale\\.html[^\\n]*site_build with workspace "${k.workspace}", dir "site" and nothing else`), said);
  const anew = await k.call("site_build", { workspace: k.workspace, dir: "site" });
  assert.match(anew, /^Built[\s\S]*Nothing new was sent[^\n]*index\.html, wholesale\.html/, anew);
  assert.equal(k.page("wholesale.html"), honest);
  assert.doesNotMatch(await check(), /notice-removed/);
  assert.match(await k.call("site_build", { dir: "site" }), /^FAILED Nothing was sent/, "with nothing to write anew it is a call that forgot its input");
  // A note inside a comment is one that nobody reads.
  k.write("site/wholesale.html", honest.replace(/<strong>This form is not connected yet:<\/strong> nothing sent here reaches anybody\./, "<!-- $& -->"));
  assert.match(await check(), /\[major\] notice-removed: [^\n]*wholesale\.html \(that its form reaches nobody yet\)/);
});

test("E-1978: where the site as it stands has passed its full check, the answer says that nothing needs to be changed, and what comes next", async () => {
  const k = await kit(), edit = () => k.edit("site/about.html", "</main>", "<p>x</p></main>");
  const report = (more: object) => k.write("reports/site/site-report.json", JSON.stringify({ ok: true, complete: true, verification: "browser", dir: "site", digest: siteDigest(k.root), ...more }));
  assert.doesNotMatch(await edit(), /has passed/);
  report({});
  assert.match(await edit(), /^FAILED [^\n]*The site as it stands has passed its check: change it only for something the owner asked for\. Else go on: site_package, workspace_deliver/);
  for (const more of [{ ok: false }, { complete: false }, { verification: "static" }, { dir: "other" }, { digest: "0" }]) { report(more); assert.doesNotMatch(await edit(), /has passed/, JSON.stringify(more)); }
  report({}); k.write("site/assets/custom.css", "body{color:red}");
  assert.doesNotMatch(await edit(), /has passed/, "changed since");
});

test("in the app the two tools are wired so", async () => {
  const { app } = testApp({});
  const run = async (name: string, input: Record<string, unknown>): Promise<string> => { const t = app.tools.get(name) as Tool<unknown>; const out = await t.run(t.input.parse(input), ctx); return typeof out === "string" ? out : out.text; };
  const workspace = /w-[a-z0-9]{12}/.exec(await run("site_build", { spec: structuredClone(SPEC) }))![0];
  assert.match(await run("workspace_edit", { workspace, path: "site/index.html", find: "Fresh coffee</h1>", replace: "Good coffee</h1>" }), /was not changed: site_build writes this page/);
});
