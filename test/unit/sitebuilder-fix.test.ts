// E-1406: a description refused for one missing word had to be sent again whole, 5 to 12 KB of it, and small free models then
// changed other parts, ran out of tokens or gave up (60 to 110 seconds a try, live). The builder keeps what was sent: `fix` changes
// only the places that need it, in a refused description or in a site already built. No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import * as dialects from "../fixtures/site-dialects.ts";

const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-fix-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const owner = { email: "orders@northfield.test", source: "owner" };

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const tool = siteTools({ store, tenant: "owner" }).find((t) => t.name === "site_build") as Tool<unknown>;
  const build = async (input: Record<string, unknown>, sessionId = "s1") => {
    const ctx = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId } as ToolContext;
    const out = await tool.run(tool.input.parse(input), ctx).catch((e: Error) => ({ text: e.message, failed: true }));
    return typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  };
  const site = () => store.forTenant("owner").get(store.forTenant("owner").list()[0]!.id)!;
  return { build, site, page: (f: string) => site().read(`site/${f}`).toString("utf8"), count: () => store.forTenant("owner").list().length };
}
const spec = (faq: Record<string, unknown> = { q: "Do you ship?", a: "Every Tuesday." }) => ({
  name: "Northfield Coffee", contact: owner,
  pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee roasted this week", actions: [{ label: "Shop", href: "shop.html" }] }, { type: "faq", title: "Questions", items: [faq] }] },
    { slug: "shop", title: "Shop", sections: [{ type: "list", title: "Our coffees", items: [{ name: "House Blend", price: "$18" }, { name: "Night Shift", price: "$21" }, { name: "Decaf", price: "$19" }] }, { type: "text", title: "Shipping", body: "We ship on Tuesdays." }] },
    { slug: "about", title: "About", sections: [{ type: "text", title: "Our story", body: "We roast every Monday." }] },
  ],
});

test("a refused description is kept: the next call sends only the place that was wrong", async () => {
  const k = kit(), refused = await k.build({ spec: spec({ q: "Do you ship?" }) });
  assert.equal(refused.failed, true);
  assert.match(refused.text, /pages\.0\.sections\.1\.items\.0\.a/);
  assert.match(refused.text, /"fix": \[\{ "at": "pages\.0\.sections\.1\.items\.0\.a"/, "the way out is spelled out with the first wrong place");
  const built = await k.build({ fix: [{ at: "pages.0.sections.1.items.0.a", value: "Every Tuesday." }] });
  assert.equal(built.failed, false, built.text);
  assert.match(k.page("index.html"), /Do you ship\?[^]*Every Tuesday\./);
  assert.match(k.page("shop.html"), /Night Shift/, "the rest is as it was sent");
});

test("a refusal also says what was left out: the kept description no longer holds it", async () => {
  const k = kit(), s = spec({ q: "Do you ship?" });
  Object.assign(s.pages[1]!.sections[1]!, { mapUrl: "https://maps.northfield.test" });
  const out = await k.build({ spec: s });
  assert.equal(out.failed, true);
  assert.match(out.text, /Not used: pages\.1\.sections\.1: mapUrl/);
});

test("a built site is changed place by place: a word, a new section, one taken out, a page and a section by their names", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  const out = await k.build({ fix: [
    { at: "pages.shop.sections.list.items.1.price", value: "$20" },
    { at: "pages[0].sections[1]" },
    { at: "pages.about.html.sections.+", value: { type: "faq", title: "Asked often", items: [{ question: "Can I visit?", answer: "On Fridays." }] } },
    { at: "tagline", value: "Roasted on Mondays" },
  ] });
  assert.equal(out.failed, false, out.text);
  assert.match(k.page("shop.html"), /Night Shift[^]*\$20/);
  assert.doesNotMatch(k.page("index.html"), /Do you ship/);
  assert.match(k.page("about.html"), /Our story[^]*Can I visit\?[^]*On Fridays\./);
  assert.match(k.page("index.html"), /Roasted on Mondays/);
  assert.equal(k.count(), 1, "the same workspace");
});

test("removals and additions of one call count from the list as it was", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  await k.build({ fix: [{ at: "pages.1.sections.0.items.0" }, { at: "pages.1.sections.0.items.1", value: null }, { at: "pages.1.sections.0.items.3", value: { name: "Espresso", price: "$22" } }, { at: "pages.1.sections.0.items.2.price", value: "$17" }] });
  const names = [...k.page("shop.html").matchAll(/House Blend|Night Shift|Decaf|Espresso|\$\d+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(names)], ["Decaf", "$17", "Espresso", "$22"]);
});

test("a mark the builder made itself goes when the reason for it goes", async () => {
  const k = kit(), form = { type: "contact", title: "Ask for wholesale" };
  const s = { ...spec(), contact: {}, pages: [...spec().pages, { slug: "wholesale", title: "Wholesale", sections: [form, { type: "text", title: "Call", body: "Call Jane Doe." }] }] };
  const first = await k.build({ spec: s });
  assert.match(first.text, /^Form not connected: wholesale\.html/m);
  assert.match(k.page("wholesale.html"), /not connected yet[^]*data-impex-sample/);
  const second = await k.build({ fix: [{ at: "contact", value: owner }, { at: "pages.wholesale.sections.text.body", value: "Call us before noon." }] });
  assert.doesNotMatch(second.text, /Form not connected|Sample content/);
  assert.doesNotMatch(k.page("wholesale.html"), /not connected yet|data-impex-sample|Sample content/);
});

test("a place that is not there is refused with what is there, and nothing is changed", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  const before = k.page("index.html"), out = await k.build({ fix: [{ at: "pages.menu.sections.0.title", value: "Menu" }, { at: "pages.1.sections.7.title", value: "x" }, { at: "tagline", value: "New" }] });
  assert.equal(out.failed, true);
  assert.match(out.text, /pages\.menu: [^\n]*0 \(home\), 1 shop, 2 about/);
  assert.match(out.text, /pages\.1\.sections\.7: [^\n]*0 list, 1 text/);
  assert.equal(k.page("index.html"), before);
  for (const at of ["__proto__.polluted", "pages.0.constructor.prototype.polluted", "constructor.prototype.polluted"]) assert.equal((await k.build({ fix: [{ at, value: "yes" }] })).failed, true, at);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("a site renamed without its workspace is refused as before; then the workspace alone is enough", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  const renamed = await k.build({ spec: { ...spec(), name: "Hearth Coffee" } });
  assert.equal(renamed.failed, true);
  const id = /workspace "(w-[a-z0-9]{12})"/.exec(renamed.text)![1]!;
  const out = await k.build({ workspace: id });
  assert.equal(out.failed, false, out.text);
  assert.match(k.page("index.html"), /Hearth Coffee/);
  assert.equal((await k.build({ fix: [{ at: "name", value: "Ember Coffee" }] })).failed, false, "a fix always means the site at hand");
  assert.match(k.page("index.html"), /Ember Coffee/);
  assert.equal(k.count(), 1);
});

test("nothing to fix, nothing sent, and another conversation's description are said plainly", async () => {
  const k = kit();
  assert.match((await k.build({})).text, /send spec/i);
  assert.match((await k.build({ fix: [{ at: "name", value: "X" }] })).text, /No site was built[^]*site_build|send spec/i);
  await k.build({ spec: spec({ q: "Do you ship?" }) }, "s1");
  const other = await k.build({ fix: [{ at: "pages.0.sections.1.items.0.a", value: "Yes." }] }, "s2");
  assert.equal(other.failed, true);
  assert.doesNotMatch(other.text, /Northfield/);
});

test("the ways small models write a fix are understood", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  const title = async (fix: unknown) => { const out = await k.build({ fix }); assert.equal(out.failed, false, out.text); return /<h1[^>]*>([^<]*)</.exec(k.page("index.html"))![1]; };
  assert.equal(await title({ at: "pages.0.sections.0.title", value: "One" }), "One", "one fix without a list");
  assert.equal(await title(JSON.stringify([{ at: "pages.0.sections.0.title", value: "Two" }])), "Two", "sent as text");
  assert.equal(await title([{ path: "/pages/0/sections/0/title", value: "Three" }]), "Three", "a JSON pointer");
  assert.equal(await title({ "pages.0.sections.0.title": "Four" }), "Four", "places as keys");
  assert.equal(await title([{ at: "spec.pages.home.sections.hero", value: JSON.stringify({ type: "hero", heading: "Five" }) }]), "Five", "a section as text, in other words");
  const bad = await k.build({ fix: "make it green" });
  assert.match(bad.text, /"at": "pages\.0/);
});

test("a section sent without its type, and a description sent without its pages, change what they name and keep the rest", async () => {
  const k = kit();
  await k.build({ spec: spec() });
  assert.equal((await k.build({ fix: [{ at: "pages.0.sections.0", value: { title: "Fresh every Monday" } }, { at: "pages.shop", value: { title: "Our shop" } }] })).failed, false);
  assert.match(k.page("index.html"), /<h1[^>]*>Fresh every Monday<[^]*href="shop\.html"/, "the button is still there");
  assert.match(k.page("shop.html"), /<title>Our shop[^]*Night Shift/);
  const out = await k.build({ spec: { contact: { email: "hello@northfield.test", source: "owner" }, tagline: "Since this spring" } });
  assert.equal(out.failed, false, out.text);
  assert.match(k.page("index.html"), /Since this spring[^]*hello@northfield\.test/);
  assert.match(k.page("shop.html"), /Night Shift/);
  assert.equal(k.count(), 1);
  // Nothing sent and nothing built before: said as it always was.
  assert.match((await k.build({ spec: { name: "Hearth Coffee" } }, "s2")).text, /pages/);
});

test("an empty fix beside a whole description means nothing, and a new name without pages never renames the site at hand", async () => {
  const k = kit();
  for (const fix of [[], "", null, {}, "[]"]) assert.equal((await k.build({ spec: spec(), fix })).failed, false, JSON.stringify(fix));
  const other = await k.build({ spec: { name: "Hearth Coffee", tagline: "Slow roasts" } });
  assert.equal(other.failed, true);
  assert.match(other.text, /pages/);
  assert.match(k.page("index.html"), /Northfield Coffee/);
  assert.doesNotMatch(k.page("index.html"), /Hearth/);
  assert.equal((await k.build({ spec: { name: "Northfield Coffee", tagline: "Slow roasts" } })).failed, false, "the same name is the same site");
  assert.match(k.page("index.html"), /Slow roasts/);
  assert.match((await k.build({ fix: [] })).text, /"at": "pages\.0/, "a fix alone that holds nothing says how one looks");
});

test("reading a description that was already read changes nothing, so a fix never alters what it does not name", () => {
  const all = Object.entries(dialects).filter(([, f]) => typeof f === "function" && f.length === 0).map(([name, f]) => [name, (f as () => unknown)()] as const);
  assert.ok(all.length >= 2);
  for (const [name, given] of all) {
    const once = readSpec(given), twice = readSpec(structuredClone(once.value));
    assert.ok(isDeepStrictEqual(twice.value, once.value), name);
  }
});
