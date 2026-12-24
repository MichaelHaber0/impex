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
/** The call an answer gives, sent back as it stands. */
const callIn = (text: string): Record<string, unknown> | undefined => { const m = /with this input: (\{.*\})$/m.exec(text); return m ? JSON.parse(m[1]!) as Record<string, unknown> : undefined; };

test("an edit in a generated page changes nothing; the answer holds the call that makes the change, and that call works as it stands", async () => {
  const k = await kit();
  for (const [file, find, replace, fix, after] of [
    ["index.html", '<h1 id="hero-1-title">Fresh coffee</h1>', '<h1 id="hero-1-title">Coffee from the harbour</h1>', [{ at: "pages.0.sections.0.title", value: "Coffee from the harbour" }], /<h1 id="hero-1-title">Coffee from the harbour<\/h1>/],
    // As a model remembers the page, not as it is: by hand such an edit did not find its text.
    ["index.html", "<h1>Coffee from the harbour</h1>", "<h1>Harbour coffee</h1>", [{ at: "pages.0.sections.0.title", value: "Harbour coffee" }], /<h1 id="hero-1-title">Harbour coffee<\/h1>/],
    ["about.html", "Two people &amp; a drum roaster.", "Three people &amp; a drum roaster.", [{ at: "pages.1.sections.0.body", old: "Two people & a drum roaster.", value: "Three people & a drum roaster." }], /Three people &amp; a drum roaster\. We&#39;re open/],
    ["about.html", "We're open to visitors on Fridays.", "We're open to visitors on Sundays.", [{ at: "pages.1.sections.0.body", old: "We're open to visitors on Fridays.", value: "We're open to visitors on Sundays." }], /on Sundays\./],
    ["about.html", "Left of the <b>harbour</b> gate.", 'Right of the <b class="tag">harbour</b> gate.', [{ at: "pages.1.sections.1.html", old: "Left of the <b>harbour</b> gate.", value: 'Right of the <b class="tag">harbour</b> gate.' }], /Right of the <b class="tag">harbour<\/b> gate\./],
    // Two texts in one edit are two places; one that is not wanted any more is a place without a value.
    ["index.html", '<h3>House blend</h3>\n<span class="price">£9</span>', '<h3>Harbour blend</h3>\n<span class="price">£9.50</span>', [{ at: "pages.0.sections.1.items.0.name", value: "Harbour blend" }, { at: "pages.0.sections.1.items.0.price", value: "£9.50" }], /Harbour blend[\s\S]*£9\.50/],
    ["index.html", "<p>Roasted on Mondays.</p>", "<p></p>", [{ at: "pages.0.sections.0.text" }], /^(?![\s\S]*Roasted on Mondays)/],
  ] as const) {
    const before = k.page(file), said = await k.edit(`site/${file}`, find, replace);
    assert.match(said, new RegExp(`^FAILED site/${file.replace(".", "\\.")} was not changed: site_build writes this page`), said);
    assert.equal(k.page(file), before);
    assert.deepEqual(callIn(said), { workspace: k.workspace, dir: "site", fix }, said);
    assert.match(await k.call("site_build", callIn(said)!), /^Built/);
    assert.match(k.page(file), after);
  }
});

test("the notes that say what is not real cannot be taken off by hand, and no place is guessed", async () => {
  const k = await kit();
  for (const [find, replace] of [["<strong>Sample content.</strong> The contact details on this site are examples.", ""], ["This form is not connected yet:", "We answer within a day:"], ["<span data-impex-sample>", "<span>"], ["nothing sent here reaches anybody.", "we use your details only to reply."]]) {
    const said = await k.edit("site/wholesale.html", find!, replace!);
    assert.match(said, /^FAILED site\/wholesale\.html was not changed: site_build writes this page[^\n]*stays until the owner has given the real/, said);
    assert.equal(callIn(said), undefined);
  }
  for (const [file, find, replace] of [["about.html", '<div class="nothing like this">', "<div>"], ["about.html", "</main>", "<section><h2>New</h2></section></main>"], ["wholesale.html", 'name="email"', 'name="mail"']]) {
    const said = await k.edit(`site/${file}`, find!, replace!);
    assert.match(said, /^FAILED [^\n]*html section[^\n]*site\/assets\/custom\.css/, said);
    assert.equal(callIn(said), undefined, `${find}: nothing is guessed`);
  }
  // What the model of live run 3 sent (names of the kit put in): a field's inner name, its label with it, the menu's word, a text over itself.
  for (const [file, find, replace] of [["wholesale.html", 'name="Cafe" type="text"', 'name="cafeName" type="text"'], ["wholesale.html", "<h1>Home</h1>", "<h1>Coffee for cafes</h1>"], ["index.html", 'href="wholesale.html">Wholesale</a>', 'href="/api/wholesale">Wholesale</a>'],
    // The words the description uses for itself are no text of the page.
    ["index.html", "<p>list</p>", "<p>menu</p>"], ["wholesale.html", "sample", "real"]]) {
    const said = await k.edit(`site/${file}`, find!, replace!);
    assert.match(said, /^FAILED [^\n]*Change the site's description/, said);
    assert.equal(callIn(said), undefined, `${find}: ${said}`);
  }
  assert.match(await k.edit("site/about.html", "Two people &amp; a drum roaster.", "Two people &amp; a drum roaster."), /^FAILED [^\n]*find and replace are the same/);
  const menu = await k.edit("site/about.html", '<a href="about.html" aria-current="page">About us</a>', '<a href="about.html" aria-current="page">Our story</a>');
  assert.deepEqual(callIn(menu), { workspace: k.workspace, dir: "site", fix: [{ at: "pages.1.title", value: "Our story" }] }, "the menu shows the page's title");
  const twice = await kit({ ...SPEC, pages: [{ ...SPEC.pages[0]!, sections: [...SPEC.pages[0]!.sections, { type: "text", title: "Fresh coffee", body: "Every day." }] }, ...SPEC.pages.slice(1)] });
  const said = await twice.edit("site/index.html", "Fresh coffee", "New coffee");
  assert.match(said, /pages\.0\.sections\.0\.title, pages\.0\.sections\.2\.title/, said);
  assert.equal(callIn(said), undefined);
});

test("an app's page is changed in its view", async () => {
  const k = await kit({ kind: "app", name: "Pantry List", views: [{ slug: "", title: "List", html: '<h1>Pantry</h1><p>Nothing here yet.</p><button type="button" id="add">Add item</button>' }] });
  const said = await k.edit("site/index.html", "<p>Nothing here yet.</p>", '<p class="empty">The shelf is empty.</p>');
  assert.deepEqual(callIn(said), { workspace: k.workspace, dir: "site", fix: [{ at: "views.0.html", old: "<p>Nothing here yet.</p>", value: '<p class="empty">The shelf is empty.</p>' }] }, said);
  assert.match(await k.call("site_build", callIn(said)!), /^Built/);
  assert.match(k.page("index.html"), /The shelf is empty\./);
  assert.match(await k.edit("site/index.html", "</main>", "<p>x</p></main>"), /^FAILED [^\n]*views\.0\.html[^\n]*site\/assets\/custom\.css/);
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
  assert.match(said, /\[major\] notice-removed: [^\n]*index\.html[^\n]*wholesale\.html[^\n]*site_build with dir "site" and nothing else/, said);
  const anew = await k.call("site_build", { dir: "site" });
  assert.match(anew, /^Built[\s\S]*Nothing new was sent[^\n]*index\.html, wholesale\.html/, anew);
  assert.equal(k.page("wholesale.html"), honest);
  assert.doesNotMatch(await check(), /notice-removed/);
  assert.match(await k.call("site_build", { dir: "site" }), /^FAILED Nothing was sent/, "with nothing to write anew it is a call that forgot its input");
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
