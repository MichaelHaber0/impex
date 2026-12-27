// Markup and addresses a model writes (E-1403, E-1413, second round, an independent reviewer, 2026-12-23): an html section sent as a
// whole document, with a tag that never ends or a closing tag too many, broke the page around it; a line break in baseUrl went into
// robots.txt and a semicolon in a form's address into the security header; a form in markup was blocked by the site's own header, and
// nobody was told where it sends. No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { byTag, parseHtml } from "../../src/sitebuilder/html.ts";
import { tidyMarkup } from "../../src/sitebuilder/markup.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { htmlProblem, specSchema } from "../../src/sitebuilder/spec.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
async function build(spec: unknown, said = "A site for Casa Lumbre, book@casalumbre.test") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-markup-"));
  roots.push(root);
  const store = new WorkspaceStore({ root }), tool = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(root, "outputs"), ownerWords: () => ({ said }) }).find((t) => t.name === "site_build") as Tool<unknown>;
  const out = await tool.run(tool.input.parse({ spec }), ctx), { text, failed } = typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  assert.ok(!failed, text);
  const ws = store.forTenant("owner").get(/w-[a-z0-9]{12}/.exec(text)![0])!;
  return { text, page: (f: string) => ws.read(`site/${f}`).toString("utf8") };
}
const OWN = { email: "book@casalumbre.test", source: "owner" };
const site = (html: string, more: Record<string, unknown> = {}) => ({ name: "Casa Lumbre", contact: OWN, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Dinners over oak" }, { type: "html", title: "Menu", html }, { type: "text", title: "After", body: "We cook over oak." }] }], ...more });

const BROKEN: Array<[given: string, kept: string]> = [
  [`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Menu</title><link rel="stylesheet" href="https://cdn.casalumbre.test/a.css"></head><body class="x"><main id="m"><h2>Menu</h2><p>Leeks</p></main></body></html>`, `<div id="m"><h2>Menu</h2><p>Leeks</p></div>`],
  [`</div></section></main><footer>Mine</footer>`, `<footer>Mine</footer>`],
  [`<p>Hi</p><a href="contact.html`, `<p>Hi</p>`],
  [`<div class="a"><div class="b"><a href="menu.html">x</div>`, `<div class="a"><div class="b"><a href="menu.html">x</a></div></div>`],
  [`<div class="card"/><p>x</p>`, `<div class="card"></div><p>x</p>`],
  [`<form action="mailto:book@casalumbre.test"><textarea name="m"><button>Send</button></form><p>x</p>`, `<form action="mailto:book@casalumbre.test"><textarea name="m"></textarea><button>Send</button></form><p>x</p>`],
  [`<plaintext>Hi`, `Hi`], [`<p>2 < 3 and <b>4</b></p>`, `<p>2 &lt; 3 and <b>4</b></p>`], [`<p>x</p><!-- the end`, `<p>x</p>`], [`<table><tr><td>a</div></td></tr></table>`, `<table><tr><td>a</td></tr></table>`],
  [`<p style="color: red" title="the style = red" data-impex-sample>x</p>`, `<p title="the style = red">x</p>`],
];

test("E-1403: markup sent as a document, or with tags too many or too few, is read as the part of a page it is", async () => {
  for (const [given, kept] of BROKEN) {
    assert.equal(tidyMarkup(given).html, kept, given);
    assert.equal(tidyMarkup(kept).html, kept, "tidy markup stays as it is");
    const { page } = await build(site(given)), doc = parseHtml(page("index.html")), main = byTag(doc, "main");
    assert.equal(main.length, 1, given);
    assert.deepEqual(main[0]!.children.flatMap((c) => (typeof c === "string" ? [] : [c.attrs.id])), ["hero-1", "html-2", "text-3"], `the sections stand side by side: ${given}`);
  }
  const { text } = await build(site(BROKEN[0]![0]));
  assert.match(text, /pages\.0\.sections\.1[^\n]*doctype, head, html, link, main, meta, title/i);
});

test("E-1403: valid markup is not touched, whatever a browser would close by itself", () => {
  for (const html of [
    `<ul><li>One<li>Two</ul><p>A<p>B`, `<dl><dt>A<dd>b<dt>C<dd>d</dl>`, `<table><thead><tr><th>A<tbody><tr><td>1<td>2</table>`, `<svg viewBox="0 0 8 8"><path d="M0 0"/><g><circle r="1"/></g></svg>`, `<img src="images/a.jpg" alt="A > B"><br><hr/>`,
    `<!-- a note --><p class='x' hidden data-x=1>&lt;b&gt; &amp; "so"</p>`, `<select name="a"><option>1<option selected>2</select>`, `<textarea name="m" rows="4">Hi <b></textarea>`, `<details open><summary>Q</summary>A</details>`, `<p>5 &lt; 6</p>\n<p>7</p>`, "",
  ]) assert.deepEqual(tidyMarkup(html), { html, notes: [] }, html);
  for (const c of ["<", "<a ", "<a b=\"", "</", "<div>", "</div>", "<!--", "<textarea>", "\"", "&"]) {
    const from = performance.now();
    tidyMarkup(c.repeat(Math.ceil(40_000 / c.length)));
    assert.ok(performance.now() - from < 1_000, `${JSON.stringify(c)}: ${Math.round(performance.now() - from)} ms`);
  }
});

test("E-1403: a style in a text is no style attribute, and an animation cannot bring a script address", () => {
  assert.equal(htmlProblem(`<p title="the style = red" class="a">Our style = simple. Table one = window.</p>`), undefined);
  for (const html of [`<p style="color:red">x</p>`, `<p title="a"style=x>x</p>`, `<p/style=x>x</p>`, `<p\nSTYLE = "x">x</p>`]) assert.match(htmlProblem(html) ?? "", /style/, html);
  for (const html of [`<img src=x onerror=alert(1)>`, `<p title="a"onclick=x>x</p>`, `<svg/onload=x>`, `<noscript><p title="</noscript><img src=x onerror=x>">`]) assert.match(htmlProblem(html) ?? "", /handlers/, html);
  for (const html of [`<svg><a><animate attributeName="href" values="#;javascript:alert(1)"/><text y="20">x</text></a></svg>`, `<svg><a><set attributeName="href" to="jav&#x61;script:alert(1)"/></a></svg>`, `<svg><animate from="javascript:x" /></svg>`]) assert.match(htmlProblem(html) ?? "", /javascript/, html);
});

test("E-1403: an address is one plain web address before it stands in a header or a robots file", async () => {
  const form = (contact: Record<string, unknown>) => ({ name: "Casa Lumbre", contact, pages: [{ slug: "", title: "Home", sections: [{ type: "contact", title: "Write" }] }] });
  for (const bad of ["https://casalumbre.test/\nDisallow: /", "https://casalumbre.test;sandbox/x", "https://a:b@casalumbre.test/", "https://casalumbre.test/\"x", "https://casa lumbre.test/", "https://casalumbre.test'/"]) {
    assert.equal(specSchema.safeParse({ kind: "site", ...site("<p>x</p>"), baseUrl: bad }).success, false, bad);
    assert.equal(specSchema.safeParse({ kind: "site", ...form({ formEndpoint: bad }) }).success, false, bad);
    const { page } = await build({ ...form({ ...OWN, formEndpoint: bad }), baseUrl: bad });
    assert.doesNotMatch(page("robots.txt"), /Disallow|sandbox|"|'|a:b/, bad);
    assert.doesNotMatch(page("_headers"), /sandbox|a:b|"/, bad);
  }
  const { page } = await build({ ...site("<p>x</p>"), baseUrl: " https://CasaLumbre.co/menu/\r\nUser-agent: x " });
  assert.match(page("robots.txt"), /^Sitemap: https:\/\/casalumbre\.co\/menu\/sitemap\.xml$/m);
});

const FORM = (action: string) => `<form method="post"${action ? ` action="${action}"` : ""}><label for="e">Email</label><input id="e" name="email" type="email" required><button>Send</button></form>`;

test("E-1413: the site's own header lets a form in markup reach the service it names", async () => {
  const header = (page: (f: string) => string) => /form-action ([^;]*)/.exec(page("_headers"))![1];
  assert.equal(header((await build(site(FORM("https://formspree.io/f/mqkvyzzo")))).page), "'self' mailto: https://formspree.io");
  assert.equal(header((await build(site(`${FORM("mailto:book@casalumbre.test")}<button form="x" formaction="https://api.casalumbre.test/x">Go</button>`))).page), "'self' mailto: https://api.casalumbre.test");
  assert.equal(header((await build({ kind: "app", name: "Tasks", views: [{ slug: "home", title: "Home", html: FORM("https://formspree.io/f/mqkvyzzo") }] })).page), "'self' https://formspree.io");
  assert.equal(header((await build(site(FORM("https://x.casalumbre.test;sandbox/a")))).page), "'self' mailto:", "nothing but a plain host gets into the header");
});

test("E-1413: the answer names a form that reaches nobody, and a form's address the owner never gave", async () => {
  // A plain form that sends nowhere is built as a contact section (E-1988): it goes to the owner's address when there is one, and is named when there is none.
  for (const action of ["https://formspree.io/f/your-form-id", ""]) {
    const { text, page } = await build(site(FORM(action)));
    assert.doesNotMatch(text, /Form not connected/, action);
    assert.match(page("index.html"), /action="mailto:book@casalumbre\.test"/, action);
    assert.match((await build(site(FORM(action), { contact: undefined }))).text, /Form not connected: index\.html/, action);
    // One that has more in its markup stays as it was written, and is named whatever the contact details say.
    assert.match((await build(site(`<table><caption>Prices</caption><tr><th>Bag</th><th>Price</th></tr><tr><td>1 kg</td><td>On request</td></tr></table>${FORM(action)}`))).text, /Form not connected: index\.html/, action);
  }
  const strange = (await build(site(FORM("https://collect.formhub-riverside.com/inbox/77")))).text;
  assert.doesNotMatch(strange, /Form not connected/);
  assert.match(strange, /Not from the owner:[^\n]*the form's address https:\/\/collect\.formhub-riverside\.com\/inbox\/77/);
  assert.match((await build(site("<p>x</p>", { contact: { ...OWN, formEndpoint: "https://formspree.io/f/mqkvyzzo" } }))).text, /the form's address https:\/\/formspree\.io\/f\/mqkvyzzo/);
  assert.match((await build(site(FORM("mailto:orders@elsewhere-riverside.com")))).text, /the form's address orders@elsewhere-riverside\.com/);
  const own = (await build(site(FORM("https://formspree.io/f/mqkvyzzo")), "A site for Casa Lumbre, book@casalumbre.test, the form goes to https://formspree.io/f/mqkvyzzo")).text;
  assert.doesNotMatch(own, /the form's address|Form not connected/);
  assert.doesNotMatch((await build(site(FORM("mailto:book@casalumbre.test")))).text, /the form's address|Form not connected/);
  assert.doesNotMatch((await build(site(`<form role="search"><input name="q" aria-label="Search"></form>`))).text, /Form not connected/, "a search box sends nothing");
  assert.equal(readSpec(site(FORM("https://formspree.io/f/your-form-id"))).problems.length, 0);
});
