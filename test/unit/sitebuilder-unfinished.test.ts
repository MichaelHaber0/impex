// Unfinished words on a site (E-1414, second round, an independent reviewer, 2026-12-23): "Coming soon", "TBD", "Add your description
// here", "{{business_name}}" and "$XX per person" went onto the pages of a site that then passed as finished, while "no placeholder
// dishes", "[name withheld]" and "bring your company logo here and we print it" were refused. No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { placeholderIn } from "../../src/sitebuilder/unfinished.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
async function build(sections: unknown[], more: Record<string, unknown> = {}, said = "A site for Casa Lumbre, a small restaurant") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-unfinished-"));
  roots.push(root);
  const store = new WorkspaceStore({ root }), tool = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(root, "outputs"), ownerWords: () => ({ said }) }).find((t) => t.name === "site_build") as Tool<unknown>;
  const out = await tool.run(tool.input.parse({ spec: { name: "Casa Lumbre", pages: [{ slug: "", title: "Home", sections }], ...more } }), ctx), { text, failed } = typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  const id = /w-[a-z0-9]{12}/.exec(text)?.[0], ws = id ? store.forTenant("owner").get(id) : undefined;
  return { text, failed, page: failed ? "" : ws!.read("site/index.html").toString("utf8") };
}
const body = (text: string) => [{ type: "text", title: "About us", body: text }];

const UNWRITTEN = ["...", "\u2026", "[...]", "Text goes here", "Your text here", "Add your description here", "Insert description here.", "Company name here", "[Insert testimonial]", "Welcome to [Your business name].", "{{business_name}} bakes bread.", "{company name} bakes bread.", "Write to <your email>", "Lorem ipsum", "Placeholder text", "This is a placeholder for the story.", "Description of service one", "Service 1", "Write a short paragraph about your business.", "Sample text", "Your Company Name is the best.", "TODO: write the story", "We bake.\n\nYour story here."];
const UNKNOWN = ["Coming soon", "Coming soon!", "This page is coming soon.", "TBD", "Price: TBD", "To be announced", "Opening date: to be confirmed", "[phone number]", "Find us in [city].", "[City, State]", "Call us at (XXX) XXX-XXXX", "Under construction", "More details to follow", "Name Surname, chef", "$XX per person", "Opening hours: XX:XX - XX:XX", "Over XX years at the oven", "Herr Max Mustermann, Musterstraße 1"];
const HARMLESS = [
  "Wait for it... then pour.", "And so on\u2026", "-",
  "New spring menu coming soon to the terrace.", "We hold your place at the table; no placeholder dishes.", "The [B] line stops at the door.", "Our client [name withheld] was happy.", "John Smith & Sons built the oven.", "We translate into Latin: dolor sit amet is a known line.",
  "Your business address here in Riverside, from 40 a month.", "Bring your company logo here and we print it.", "Bring your company logo here.", "We print your company name on every cup.", "Your Business Name on Every Cup", "[Your table](#about) is ready.", "Rome under Louis XX was never real.", "TBC Bank pays for the music.", "A TODO list for the kitchen hangs by the door.", "The road was under construction for a year.", "Course One", "Tell us about your business.", "Write your name here and we call you.", "Our sample book lies on the counter.", "Step 1",
];

// The answer to a link without a page shows how to add that page, with "..." for its text (E-1976): sent back as it stands, it was built.
test("E-1976: dots are no text, in a section marked as an example neither; as the hint in a field they stay", async () => {
  const out = await build([{ type: "text", title: "About us", body: "...", sample: true }]);
  assert.ok(out.failed, out.text);
  assert.match(out.text, /pages\[0\]\.sections\[0\]\.body: [^\n]*dots/);
  assert.ok(!(await build([{ type: "contact", title: "Write to us", form: { fields: [{ label: "Your order", placeholder: "..." }] }, sample: true }])).failed);
});

test("E-1414: text nobody wrote is not built, and its place is named", async () => {
  for (const words of UNWRITTEN) {
    const out = await build(body(words));
    assert.ok(out.failed, words);
    assert.match(out.text, /pages\[0\]\.sections\[0\]\.body: /, words);
  }
  assert.ok(!(await build([{ type: "text", title: "About us", body: "Lorem ipsum", sample: true }])).failed, "said to be a sample, it is shown as one");
});

test("E-1414: a fact nobody gave stands as an example, and the answer says where", async () => {
  for (const words of UNKNOWN) {
    const out = await build(body(words));
    assert.ok(!out.failed, `${words}: ${out.text}`);
    assert.match(out.page, /<section[^>]*data-impex-sample/, words);
    assert.match(out.text, /- pages\.0\.sections\.0: it holds [^\n]+so the section is shown as sample content/, words);
  }
});

test("E-1414: words that only look unfinished stay as they are", async () => {
  for (const words of HARMLESS) {
    const out = await build(body(words));
    assert.ok(!out.failed, `${words}: ${out.text}`);
    assert.doesNotMatch(out.page, /data-impex-sample/, words);
  }
  const said = "A site for Casa Lumbre. The shop page says coming soon, the date of the wine night is TBA.";
  for (const words of ["Coming soon", "Wine night: TBA"]) assert.doesNotMatch((await build(body(words), {}, said)).page, /data-impex-sample/, `the owner wants it so: ${words}`);
  const hints = await build([{ type: "contact", title: "Write", fields: [{ label: "Your name", hint: "Your name here", required: true }, { label: "Time", hint: "XX:XX" }] }, { type: "html", title: "Order", html: `<form method="post" action="mailto:book@casalumbre.test"><label for="n">Name</label><input id="n" name="name" placeholder="Your name here"><button>Send</button></form>` }], { contact: { email: "book@casalumbre.test", source: "owner" } }, "A site for Casa Lumbre, book@casalumbre.test");
  assert.ok(!hints.failed, hints.text);
  assert.doesNotMatch(hints.page, /data-impex-sample/, "a hint tells the visitor what to type");
});

test("E-1414: an unfinished line that the site does not need is left out instead of stopping the build", async () => {
  const out = await build(body("We cook over oak."), { tagline: "Your tagline here", description: "Lorem ipsum dolor", footer: { text: "(c) [year] [company name]" }, pages: [{ slug: "", title: "Home", description: "TBD", sections: body("We cook over oak.") }] });
  assert.ok(!out.failed, out.text);
  assert.doesNotMatch(out.page, /tagline here|Lorem|\[year\]|TBD/);
  for (const where of ["tagline", "description", "footer.text", "pages.0.description"]) assert.match(out.text, new RegExp(`- ${where.replaceAll(".", "\\.")}: [^\\n]+left out`), where);
  assert.ok((await build(body("We cook over oak."), { name: "[Your Business Name]" })).failed, "a site needs a name");
});

test("E-1414: the file check tells an unfinished page from a sentence with the same words", () => {
  const found = (html: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-unfinished-"));
    roots.push(dir);
    fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Casa Lumbre dinners</title></head><body><main><h1>Dinners</h1>${html}<p>${"We cook over oak in a small room by the river. ".repeat(4)}</p></main></body></html>`);
    const out = new Findings();
    checkStatic(scanSite(dir), out);
    return out.list.map((f) => f.id);
  };
  assert.ok(!found("<p>New spring menu coming soon to the terrace. The road was under construction.</p>").some((x) => /unfinished|placeholder/.test(x)));
  for (const html of ["<p>Coming soon</p>", "<p>This page is under construction.</p>", "<p>TODO: write it</p>", "<p>Price: TBD</p>"]) assert.ok(found(html).some((x) => /unfinished|placeholder/.test(x)), html);
});

test("no text takes long to judge", () => {
  for (const c of ["[", "[your ", "{", "{{", "your ", "write a ", "company ", "description of service ", "coming soon ", "x", "XX", "$X", "to be ", "<your ", " ", "\n", "[city, ", "name "]) {
    const text = c.repeat(Math.ceil(60_000 / c.length)), from = performance.now();
    placeholderIn(text);
    assert.ok(performance.now() - from < 1_000, `${JSON.stringify(c)}: ${Math.round(performance.now() - from)} ms`);
  }
});

test("E-2134, live 2026-12-25: the label of a field or a column names what goes in it, a heading of that wording is still a stand-in", () => {
  for (const fine of ['<label for="n">Item name</label><input id="n">', '<label class="a"><span>Product name:</span><input></label>', "<th>Customer name</th>", '<input aria-label="Item name">']) assert.equal(placeholderIn(fine), undefined, fine);
  for (const bad of ["<h3>Item name</h3>", "<p>Product name</p>", "Service name", "<label>Service 1</label>", '<img alt="Product name">']) assert.equal(placeholderIn(bad), "a numbered stand-in such as Service 1", bad);
});
