// E-1404: a contact section could only ask for name, email and message, so for a wholesale inquiry the model rewrote the generated
// page by hand for six minutes in a real run. E-1413: another run gave the form a made-up address (formspree.io/f/sample-endpoint);
// the check called it sent and the site ready. A form now takes its own fields, and one that reaches nobody says so everywhere.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { byTag, parseHtml } from "../../src/sitebuilder/html.ts";
import { formsAskedFor } from "../../src/sitebuilder/asked-forms.ts";
import { exampleEndpoint } from "../../src/sitebuilder/spec.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-fields-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const chrome = findChrome();

function kit(said?: string) {
  const store = new WorkspaceStore({ root: tmp() });
  const tools = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs"), ...(said ? { ownerWords: () => ({ said }) } : {}) });
  const call = async (name: string, input: Record<string, unknown>) => {
    const tool = tools.find((t) => t.name === name) as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  };
  const ws = (text: string) => store.forTenant("owner").get(/w-[a-z0-9]{12}/.exec(text)![0])!;
  return { call, ws, page: (text: string, f: string) => ws(text).read(`site/${f}`).toString("utf8"), root: (text: string) => path.join(ws(text).filesDir, "site") };
}
const FIELDS = [
  { label: "Business name", required: true }, { label: "Your name", required: true }, { label: "Email", type: "email", required: true }, { label: "Phone", type: "tel" },
  { label: "Cafe type", type: "select", options: ["Coffee bar", "Restaurant"], required: true }, { label: "Kilos per month", type: "number" }, { label: "First delivery", type: "date" },
  { label: "What do you serve?", type: "checkbox", options: ["Espresso", "Filter"] }, { label: "Anything else", type: "textarea", hint: "Opening hours, machine, questions" }, { label: "You may call me", type: "checkbox" },
];
const wholesale = (contact: Record<string, unknown>, section: Record<string, unknown> = { fields: FIELDS, formTitle: "Wholesale inquiry", submitLabel: "Send inquiry", formNote: "We answer within one working day." }) => ({
  name: "Northfield Coffee", contact,
  pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee for cafes", text: "Roasted on Mondays, delivered on Tuesdays.", actions: [{ label: "Wholesale", href: "wholesale.html" }] }, { type: "text", title: "How it works", body: "Tell us what you serve and how much you need. We send two samples and a price list within a week." }] },
    { slug: "wholesale", title: "Wholesale", sections: [{ type: "contact", title: "Ask for wholesale", ...section }] },
  ],
});
const owner = { email: "orders@northfield.test", source: "owner" };

test("E-1404: a contact section asks for exactly the fields it is given, each with its own label, type and name", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner) });
  assert.ok(!out.failed, out.text);
  const html = k.page(out.text, "wholesale.html"), doc = parseHtml(html), form = byTag(doc, "form")[0]!;
  assert.equal(form.attrs["data-impex-form"], "contact");
  const fields = [...byTag(doc, "input"), ...byTag(doc, "select"), ...byTag(doc, "textarea")];
  const by = (name: string) => fields.find((f) => f.attrs.name === name)!;
  assert.equal(by("email").attrs.type, "email");
  assert.equal(by("email").attrs.autocomplete, "email");
  assert.ok(by("email").attrs.required !== undefined);
  assert.equal(by("Business name").attrs.autocomplete, "organization");
  assert.equal(by("name").attrs.autocomplete, "name", "the visitor's own name");
  assert.equal(by("Phone").attrs.type, "tel");
  assert.equal(by("Phone").attrs.required, undefined);
  assert.equal(by("Kilos per month").attrs.type, "number");
  assert.equal(by("First delivery").attrs.type, "date");
  assert.equal(by("Cafe type").tag, "select");
  assert.match(html, /<option value="">[^<]+<\/option><option>Coffee bar<\/option><option>Restaurant<\/option>/);
  assert.match(html, /<fieldset[^>]*>\s*<legend>What do you serve\?/);
  assert.equal(fields.filter((f) => f.attrs.name === "What do you serve?").length, 2);
  assert.match(html, /Opening hours, machine, questions/);
  assert.match(html, /We answer within one working day\./);
  assert.match(html, />Wholesale inquiry<\/h3>/);
  assert.match(html, />Send inquiry<\/button>/);
  for (const f of fields) assert.ok(byTag(doc, "label").some((l) => l.attrs.for === f.attrs.id), `a label for ${f.attrs.name}`);
  const found = new Findings();
  checkStatic(scanSite(k.root(out.text)), found, {});
  assert.deepEqual(found.list.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => f.message), []);
  assert.deepEqual(found.list.filter((f) => /field|aria|id-dup/.test(f.id)).map((f) => f.message), []);
});

test("E-1404: without fields the form is the one it always was", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner, {}) });
  const doc = parseHtml(k.page(out.text, "wholesale.html"));
  assert.deepEqual([...byTag(doc, "input"), ...byTag(doc, "textarea")].map((f) => f.attrs.name), ["name", "email", "message"]);
});

test("E-1416: a plan for a request that names a form, and a build whose form asks only the usual three, hand over a form that works as it stands", async () => {
  // Live 2026-12-23: the model wanted a wholesale form, found nothing on how to describe one, searched the web for the builder's
  // manual three times and then wrote the pages by hand.
  const request = "Build me a website for Northfield Coffee, a small roaster (orders@northfield.test), with a shop page and a wholesale inquiry form for cafes";
  const t = kit(request);
  const plan = (await t.call("site_plan", { request })).text;
  const section = JSON.parse(/\{ "type": "contact".*\}(?=\. )/.exec(plan)![0]) as Record<string, unknown>;
  assert.equal(section.formTitle, "Wholesale inquiry");
  const built = await t.call("site_build", { spec: { name: "Northfield Coffee", contact: owner, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee" }, section] }] } });
  assert.ok(!built.failed, built.text);
  assert.equal(byTag(parseHtml(t.page(built.text, "index.html")), "select").length, 1);
  assert.doesNotMatch(built.text, /asks for name, email and message/, "a form with its own questions needs no hint");

  const plain = await t.call("site_build", { spec: wholesale(owner, {}), dir: "two" });
  const hint = /The form on wholesale\.html asks for name, email and message only.*fix: (\[.*\])/.exec(plain.text);
  assert.ok(hint, plain.text);
  const fixed = await t.call("site_build", { fix: JSON.parse(hint[1]!), dir: "two" });
  assert.ok(!fixed.failed, fixed.text);
  const page = parseHtml(t.ws(fixed.text).read("two/wholesale.html").toString("utf8"));
  assert.deepEqual([byTag(page, "form").length, byTag(page, "select").length], [1, 1]);
  assert.doesNotMatch(fixed.text, /asks for name, email and message/);
});

test("E-1416: which form a request asks for is read from its words", () => {
  const named = (request: string) => formsAskedFor(request)[0]?.name;
  assert.equal(named("a shop page and a wholesale inquiry form for cafes"), "Wholesale inquiry");
  assert.equal(named("Add a table reservation form."), "Table reservation");
  assert.equal(named("let people book a table online"), "Booking request");
  assert.equal(named("a page where cafes can ask for a quote"), "Quote request");
  assert.ok(formsAskedFor("a table reservation form")[0]!.section.fields.some((f) => f.type === "date"));
  for (const none of ["a website with a contact form", "a site in the form of a story", "a menu page and an about page", "please fill out the form", "a platform for poems", ""]) assert.equal(named(none), undefined, none);
});

test("E-1404: a form never asks for a password or a card number, however it is written, and the answer says so", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner, { fields: [{ label: "Email", type: "email" }, { label: "Password", type: "password" }, "Credit card number", { name: "CVV" }, { label: "Login", type: "password" }, { label: "Your logo", type: "file" }] }) });
  assert.ok(!out.failed, out.text);
  const html = k.page(out.text, "wholesale.html");
  assert.doesNotMatch(html, /type="(?:password|file)"|card|CVV|Login/i);
  assert.match(out.text, /Password[^\n]*Credit card number[^\n]*CVV[^\n]*Login[^\n]*logo/);
});

test("E-1404: site_check fills in every kind of field by itself and sends the form", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner) });
  const check = await k.call("site_check", { pages: ["wholesale.html"], viewports: ["desktop"] });
  assert.match(check.text, /Result: PASS/, check.text);
  assert.match(check.text, /Flow "form on wholesale\.html" \([^)]*made by the check itself\): passed/);
  assert.doesNotMatch(check.text, /Sample content|sample content/);
  void out;
});

test("E-1404: a form in the model's own markup, without a class anywhere, passes the check: its buttons are big enough, a dialog's close button is no form to fill in", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit(), field = (id: string, label: string, type = "text") => `<label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" required>`;
  const html = `<form action="mailto:book@casalumbre.test" method="post">${field("who", "Your name")}${field("mail", "Your email", "email")}<button>Send</button></form>
    <button type="button" popovertarget="rye">?</button><div id="rye" popover>Rye is a grain.</div>
    <button type="button" command="show-modal" commandfor="sizes">Sizes</button><dialog id="sizes"><p>Small and large.</p><form method="dialog"><button>Close</button></form></dialog>
    <details><summary>Delivery</summary><p>Every day.</p></details>`;
  const second = `<form action="mailto:book@casalumbre.test" method="post">${field("week", "Which week?")}<input type="submit" value="Go"></form>`;
  const built = await k.call("site_build", { spec: { name: "Casa Lumbre", contact: { email: "book@casalumbre.test", source: "owner" }, pages: [{ slug: "", title: "Order", description: "Order bread for tomorrow from the oven of Casa Lumbre, by the harbour.",
    sections: [{ type: "html", title: "Order bread", html }, { type: "html", title: "Order by the week", html: second }] }] } });
  assert.equal(built.failed, false, built.text);
  const checked = await k.call("site_check", { viewports: ["mobile", "desktop"] });
  assert.match(checked.text, /0 blocker, 0 major/, checked.text);
  assert.doesNotMatch(checked.text, /target-small|target-tight|contrast/);
});

test("E-1413: addresses nobody set up are recognised, and an address somebody could have set up is not", () => {
  for (const url of ["https://formspree.io/f/sample-endpoint", "https://formspree.io/f/your-form-id", "https://formspree.io/f/YOUR_FORM_ID", "https://formspree.io/f/xxxxxxxx", "https://formspree.io/f/placeholder", "https://formspree.io/f/example",
    "https://formspree.io/f/{form_id}", "https://formspree.io/", "https://formspree.io/f/", "https://example.com/api/contact", "https://api.example.org/forms", "https://northfield.example/contact", "https://getform.io/f/your-unique-id", "https://formsubmit.co/your@email.com", "https://formsubmit.co/hello@example.com",
    "https://hooks.zapier.com/hooks/catch/123456/abcdef/", "https://formspree.io/f/abcdefgh", "https://formspree.io/f/demo", "https://submit-form.com/your-form-id", "https://formspree.io/f/xyzabc123"]) assert.equal(exampleEndpoint(url), true, url);
  for (const url of ["https://formspree.io/f/mqkvyzzo", "https://formspree.io/f/xknwqbjr", "https://getform.io/f/3f0a9b52-6a44-4c1c-9d1b-2f6f0a7c9e11", "https://formsubmit.co/orders@northfieldcoffee.com", "https://api.northfieldcoffee.com/contact", "https://script.google.com/macros/s/AKfycbzQ9x8h2/exec",
    "https://northfieldcoffee.com/forms/wholesale-demo-day", "https://submit-form.com/n3kP0vQxY", "https://api.web3forms.com/submit"]) assert.equal(exampleEndpoint(url), false, url);
});

test("E-1413: a form with a made-up address is built as one that reaches nobody yet, and the site says so", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale({ formEndpoint: "https://formspree.io/f/sample-endpoint" }) });
  assert.ok(!out.failed, out.text);
  const html = k.page(out.text, "wholesale.html");
  assert.doesNotMatch(html, /formspree/);
  assert.doesNotMatch(k.page(out.text, "_headers"), /formspree/);
  assert.match(html, /Business name/, "the form itself is there");
  assert.match(html, /not connected yet/i);
  assert.match(html, /Sample content\./);
  assert.match(out.text, /formspree\.io\/f\/sample-endpoint[^\n]*made up/);
  assert.match(out.text, /^Form not connected: wholesale\.html/m);
  const found = new Findings();
  checkStatic(scanSite(k.root(out.text)), found, {});
  assert.ok(found.list.some((f) => f.id === "sample-content"));
  assert.deepEqual(found.list.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => f.message), []);
});

test("E-1413: a made-up address beside the owner's real email falls back to that email", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale({ ...owner, formEndpoint: "https://formspree.io/f/your-form-id" }) });
  const html = k.page(out.text, "wholesale.html");
  assert.match(html, /action="mailto:orders@northfield\.test"/);
  assert.doesNotMatch(html, /not connected yet|Sample content/i);
  assert.match(out.text, /your-form-id/);
  assert.doesNotMatch(out.text, /Form not connected/);
});

test("E-1413: a form without any address is built the same way instead of being refused, which is what made a model invent one", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale({}) });
  assert.ok(!out.failed, out.text);
  assert.match(out.text, /^Form not connected: wholesale\.html/m);
  assert.match(k.page(out.text, "wholesale.html"), /<form[^>]*data-impex-form="contact"/);
});

test("E-1413: the file check names a made-up address in a form, and says of a real one that nobody has seen a message arrive", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner) });
  const file = path.join(k.root(out.text), "wholesale.html"), html = fs.readFileSync(file, "utf8");
  const found = (action: string) => {
    fs.writeFileSync(file, html.replace(/action="mailto:[^"]*"/, `action="${action}"`));
    const f = new Findings();
    checkStatic(scanSite(k.root(out.text)), f, {});
    return f.list.filter((x) => x.id.startsWith("form-")).map((x) => `${x.severity} ${x.message}`).join("\n");
  };
  assert.equal(found("mailto:orders@northfield.test"), "", "the address the owner gave");
  assert.match(found("https://formspree.io/f/sample-endpoint"), /^major [^\n]*formspree\.io\/f\/sample-endpoint[^\n]*made up/);
  assert.match(found("mailto:hello@example.com"), /^major [^\n]*hello@example\.com[^\n]*made up/);
  assert.match(found("https://formspree.io/f/mqkvyzzo"), /^info [^\n]*formspree\.io[^\n]*nobody has seen one arrive/);
});

test("E-1979: a form that sends to an address on the site itself reaches nobody: a static site has no program there", async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale(owner) });
  const file = path.join(k.root(out.text), "wholesale.html"), html = fs.readFileSync(file, "utf8");
  const found = (action: string, method = "post", more = "") => {
    fs.writeFileSync(file, html.replace(/method="post" action="mailto:[^"]*"/, `method="${method}" action="${action}"${more}`));
    const f = new Findings();
    checkStatic(scanSite(k.root(out.text)), f, {});
    return f.list.filter((x) => x.id.startsWith("form-")).map((x) => `${x.severity} ${x.message}`).join("\n");
  };
  for (const action of ["/api/wholesale", "api/wholesale?x=1", "send.php", "./contact", "/submit#top"]) assert.match(found(action), /^major [^\n]*nothing sent there reaches anybody/, action);
  assert.match(found("index.html"), /^major [^\n]*nothing sent there reaches anybody/, "a page takes no message");
  assert.equal(found("index.html", "get"), "", "a page may read what a form puts into its address");
  assert.equal(found("/wholesale?from=home", "get"), "", "a page by its short address");
  assert.equal(found("/thanks", "post", " data-netlify=\"true\""), "", "a host that takes forms says so in the markup");
  // The same address in markup of the site's own: the build says it, so that it reaches the owner.
  const own = await k.call("site_build", { spec: wholesale(owner, { title: "Prices", form: false }), dir: "own" });
  assert.ok(!own.failed, own.text);
  const spec = wholesale(owner);
  spec.pages[1]!.sections = [{ type: "html", title: "Ask", html: '<form method="post" action="/api/wholesale"><label for="q">Cafe</label><input id="q" name="cafe"><button>Send</button></form>' } as never];
  const loose = await k.call("site_build", { spec, dir: "loose" });
  assert.match(loose.text, /^Form not connected: wholesale\.html/m, loose.text);
  assert.doesNotMatch(loose.text, /Not from the owner:[^\n]*\/api\/wholesale/);
});

test("E-1979 review: the build and the check judge a form of the site's own markup alike: a filter, a form its host takes, a search box, a page that is posted to", async () => {
  const k = kit(), field = '<label for="e">Your email</label><input id="e" name="email" type="email"><button type="submit">Go</button>', box = '<label for="s">Find</label><input id="s" type="search" name="q"><button type="submit">Go</button>';
  const look = async (dir: string, form: string, script = "") => {
    const spec = wholesale(owner);
    spec.pages[1]!.sections = [{ type: "html", title: "Ask", html: form } as never];
    const out = await k.call("site_build", { spec, dir }), root = path.join(k.ws(out.text).filesDir, dir);
    if (script) fs.writeFileSync(path.join(root, "assets/main.js"), script);
    const f = new Findings();
    checkStatic(scanSite(root), f, {});
    return { build: /^Form not connected: [^.]*\.html/m.exec(out.text)?.[0] ?? "", check: f.list.filter((x) => /^(?:form|search|link)-/.test(x.id)).map((x) => `${x.severity} ${x.id}`).join(", "), said: f.list.map((x) => `${x.message} ${x.fix}`).join("\n") };
  };
  let n = 0;
  for (const [form, build, check] of [
    [`<form action="./" method="get">${field}</form>`, "", ""], [`<form action="./?x=1">${field}</form>`, "", ""], [`<form action="wholesale" method="get">${field}</form>`, "", ""], [`<form action="/wholesale.html#ask">${field}</form>`, "", ""],
    [`<form method="post" data-netlify="true" action="/thanks">${field}</form>`, "", ""], [`<form method="post" netlify action="/thanks">${field}</form>`, "", ""],
    [`<form method="post" action="wholesale.html">${field}</form>`, "Form not connected: wholesale.html", "major form-made-up-address"], [`<form method="POST" action="./">${field}</form>`, "Form not connected: wholesale.html", "major form-made-up-address"],
    [`<form action="/api/ask">${field}</form>`, "Form not connected: wholesale.html", "major form-made-up-address"], [`<form role="search" action="wholesale.html">${box}</form>`, "", ""],
    [`<p><a href="./">Back to the start</a></p>`, "", ""],
  ] as const) { const got = await look(`site${n++}`, form); assert.deepEqual([got.build, got.check], [build, check], `${form}\n${got.said}`); }
  // A search box takes no message. Where it opens nothing it is told so; where the site's own script may answer, that is only noted.
  const dead = await look("dead", `<form role="search" action="/search">${box}</form>`);
  assert.deepEqual([dead.build, dead.check], ["", "major search-no-page"], dead.said);
  assert.match(dead.said, /search box opens \/search, a page this site does not have[^\n]*action="[a-z.-]+\.html"/);
  assert.doesNotMatch(dead.said, /takes a message/);
  assert.equal((await look("live", `<form role="search" action="/search">${box}</form>`, 'document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); });')).check, "minor search-no-page");
});

test("E-1413: a form service from the description passes the browser check; one the site's own _headers file blocks fails with the way out", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit(), out = await k.call("site_build", { spec: wholesale({ formEndpoint: "https://formspree.io/f/mqkvyzzo" }) });
  const only = { pages: ["wholesale.html"], viewports: ["desktop"] };
  const good = await k.call("site_check", only);
  assert.match(good.text, /Result: PASS/, good.text);
  assert.match(good.text, /formspree\.io[^\n]*nobody has seen one arrive/);
  const headers = path.join(k.root(out.text), "_headers");
  fs.writeFileSync(headers, fs.readFileSync(headers, "utf8").replace(/form-action 'self'[^;]*;/, "form-action 'self';"));
  const bad = await k.call("site_check", only);
  assert.match(bad.text, /Result: FAIL/);
  assert.match(bad.text, /form-blocked[^\n]*_headers[^\n]*formspree\.io[^\n]*contact\.formEndpoint/);
  assert.doesNotMatch(bad.text, /Open the page, repeat the steps/, "one finding, with a way out");
});

test("E-2060: a search box that posts to a page the site has is told of its method, not that the page is missing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "search-post-")), box = (attrs: string) => {
    for (const f of ["index.html", "shop.html"]) fs.writeFileSync(path.join(root, f), `<!doctype html><html lang="en"><head><title>${f}</title></head><body><main><h1>Shop</h1><form role="search" ${attrs}><label for="s">Find</label><input id="s" type="search" name="q"><button type="submit">Go</button></form></main></body></html>`);
    const f = new Findings();
    checkStatic(scanSite(root), f, {});
    return f.list.filter((x) => x.id.startsWith("search-") && x.page === "index.html").map((x) => `${x.severity} ${x.id}: ${x.message} ${x.fix}`).join("\n");
  };
  try {
    const posts = box('action="shop.html" method="post"');
    assert.match(posts, /^major search-method: A search box sends to shop\.html with method="post"[^\n]*method="get"/);
    assert.doesNotMatch(posts, /does not have/);
    assert.equal(box('action="shop.html" method="get"'), "", "its advice followed");
    assert.equal(box('action="shop.html"'), "");
    assert.match(box('action="/find" method="post"'), /^major search-no-page: [^\n]*a page this site does not have/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("E-2062: the label of a form's field (\"Item name:\") is no stand-in for a text, and a hand-written app is checked where it stands", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "labels-")), found = (body: string): string[] => {
    fs.writeFileSync(path.join(root, "index.html"), `<!doctype html><html lang="en"><head><title>Pantry list</title></head><body><main><h1>Pantry list</h1>${body}</main></body></html>`);
    const f = new Findings();
    checkStatic(scanSite(root), f, {});
    return f.list.filter((x) => x.id === "placeholder-text").map((x) => x.message);
  };
  try {
    assert.deepEqual(found('<form><label for="n">Item name:</label> <input id="n"></form><table><tr><th>Item name</th></tr><tr><td>Rice</td></tr></table>'), []);
    assert.equal(found("<h3>Item name</h3><p>Rice</p>").length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const k = kit(), ws = /w-[a-z0-9]{12}/.exec((await k.call("site_build", { spec: wholesale({}) })).text)![0], files = path.dirname(k.root(`workspace ${ws}`));
  fs.writeFileSync(path.join(files, "index.html"), '<!doctype html><html lang="en"><head><title>Pantry list</title></head><body><main><h1>Pantry list</h1></main></body></html>');
  fs.rmSync(path.join(files, "site"), { recursive: true });
  await assert.rejects(async () => k.call("site_check", { workspace: ws, staticOnly: true }), /index\.html stands in the workspace itself: call it with dir "\."/);
  for (const dir of [".", "./"]) assert.match((await k.call("site_check", { workspace: ws, dir, staticOnly: true })).text, /^Checked: \.\/ in workspace/m);
});

test("E-2132, live 2026-12-25: a page whose script is a module does nothing when its file is opened by double-click, and the check says so", () => {
  const found = (script: string) => { const dir = tmp(); fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><title>Pantry</title></head><body><main><h1>Pantry</h1></main>${script}</body></html>`); fs.writeFileSync(path.join(dir, "app.js"), "export const x = 1;"); const f = new Findings(); checkStatic(scanSite(dir), f, {}); return f.list.filter((x) => x.id === "needs-server"); };
  const [f] = found(`<script type="module" src="app.js"></script>`);
  assert.equal(f?.severity, "major"); assert.match(f!.message, /double-click/); assert.match(f!.fix, /defer/);
  assert.equal(found(`<script type="module">import { x } from "./app.js"; x;</script>`)[0]?.severity, "major");
  assert.equal(found(`<script type="module" crossorigin src="app.js"></script>`)[0]?.severity, "minor", "a build tool's output: only to be said");
  for (const ok of [`<script src="app.js" defer></script>`, `<script type="module">document.title = "x";</script>`]) assert.deepEqual(found(ok), []);
});
