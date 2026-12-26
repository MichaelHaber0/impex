// E-1414: asked for "a website for a small coffee roaster", with no name, a run read a real roaster's public pages and put its
// story, place and founders into the site as if they were the owner's; the check called it "no sample content" and the answer said
// nothing. A site for a business nobody named now says on every page that it is an example, facts the owner never gave are listed,
// and IMPEX's own note repeats what the builder found. No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StepRecord } from "../../src/brain/agent.ts";
import { deliverableNote, deliverableStatus } from "../../src/brain/deliverables.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { afterPass } from "../../src/sitebuilder/check.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { ownersWords } from "../../src/sitebuilder/owner-words.ts";
import { testApp } from "./helpers.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-facts-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const ASK = "Build me a complete website for a small coffee roaster: a shop page with a few products, an about page, and a wholesale inquiry form for cafes.";
function kit(said?: string, noted?: string) {
  const store = new WorkspaceStore({ root: tmp() });
  const tools = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs"), ...(said === undefined ? {} : { ownerWords: () => ({ said, ...(noted ? { noted } : {}) }) }) });
  const steps: StepRecord[] = [];
  const call = async (name: string, input: Record<string, unknown>) => {
    const tool = tools.find((t) => t.name === name) as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx), r = typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
    steps.push({ tool: name, input, ok: !r.failed, output: r.text, latencyMs: 1, risk: "reversible" });
    return r;
  };
  const page = (text: string, f: string) => store.forTenant("owner").get(/w-[a-z0-9]{12}/.exec(text)![0])!.read(`site/${f}`).toString("utf8");
  return { call, page, steps };
}
const spec = (o: { name?: string; contact?: Record<string, unknown>; shop?: Record<string, unknown>; about?: Record<string, unknown>[] } = {}) => ({
  name: o.name ?? "Northfield Coffee", contact: o.contact ?? { email: "hello@example.com", source: "sample" },
  pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee roasted this week", actions: [{ label: "Shop", href: "shop.html" }] }, { type: "text", title: "How it works", body: "Pick a bag, we roast it, it is yours in two days." }] },
    { slug: "shop", title: "Shop", sections: [{ type: "list", title: "Our coffees", items: [{ name: "House Blend", price: "$18" }, { name: "Night Shift", price: "$21.50" }], ...o.shop }] },
    { slug: "about", title: "About", sections: o.about ?? [{ type: "text", title: "Our story", body: "Founded in 2009 by two friends in a garage." }, { type: "team", title: "The people", items: [{ name: "Ana Ruiz", role: "Head roaster" }] }] },
  ],
});
const EXAMPLE = /The business on this site is an example/;

test("a site for a business nobody named says so on every page, and the answer says what the owner has to hear", async () => {
  const k = kit(ASK), out = await k.call("site_build", { spec: spec() });
  assert.ok(!out.failed, out.text);
  for (const f of ["index.html", "shop.html", "about.html"]) assert.match(k.page(out.text, f), EXAMPLE, f);
  assert.match(out.text, /^Example business: [^\n]*"Northfield Coffee"/m);
  assert.doesNotMatch(out.text, /^Not from the owner:/m, "one line says it all");
  const check = await k.call("site_check", { staticOnly: true });
  assert.match(check.text, /sample-content/);
  assert.match(check.text, /not publish-ready yet: [^\n]*sample content/);
});

test("E-1414, live 2026-12-24: what only the owner can give is no repair: the check says to leave the notices, name it and go on", async () => {
  // Told "Replace each sample section with the owner's real information", a free model whose site had just passed wrote an invented
  // founding year and invented products over the notices, by hand, and checked again.
  const k = kit(ASK);
  await k.call("site_build", { spec: spec() });
  const check = await k.call("site_check", { staticOnly: true });
  assert.match(check.text, /\[minor\] sample-content: [^\n]* Fix: Nothing for you to repair: only the owner has these facts\. Leave the notices[^\n]*make nothing up[^\n]*answer/);
  assert.doesNotMatch(check.text, /Replace each sample/);
  const whole = { ok: true, verification: "browser", complete: true } as const;
  const told = afterPass({ ...whole, findings: [{ id: "sample-content" }] });
  assert.match(told, /Only the owner can settle what is not real yet[^\n]*answer/);
  assert.match(told, /site_package, workspace_deliver/);
  assert.match(afterPass({ ...whole, findings: [{ id: "facts-unconfirmed" }] }), /Only the owner can settle what is not real yet/);
  assert.doesNotMatch(afterPass({ ...whole, findings: [] }), /Only the owner/);
  // A remark that fails nothing was read as an order: after a pass one model read every page and edited for twelve minutes (live run 3).
  assert.match(afterPass({ ...whole, findings: [{ id: "img-heavy", severity: "minor" }] }), /^The minor remarks below fail nothing and need no work\. Next, /);
  assert.doesNotMatch(afterPass({ ...whole, findings: [{ id: "sample-content", severity: "minor" }, { id: "x", severity: "info" }] }), /minor remarks/);
  assert.match(afterPass({ ...whole, findings: [] }), /site_package/);
  for (const not of [{ ...whole, ok: false }, { ...whole, complete: false }, { ...whole, verification: "static" }]) assert.doesNotMatch(afterPass({ ...not, findings: [] }), /site_package/, "nothing is packaged on a failed, partial or files-only check");
});

test("the owner's own business is not called an example: named in the request, noted earlier, or with contact details from the owner", async () => {
  const shows = async (k: ReturnType<typeof kit>, s = spec()) => { const out = await k.call("site_build", { spec: s }); assert.ok(!out.failed, out.text); return EXAMPLE.test(k.page(out.text, "index.html")) || /^Example business/m.test(out.text); };
  assert.equal(await shows(kit("Make a site for northfield coffee, my roastery")), false);
  assert.equal(await shows(kit("Make a site for my bakery Rosa's"), spec({ name: "Rosa\u2019s Bakery" })), false, "the same words in another order");
  assert.equal(await shows(kit("Make a site for my roastery", "Michael runs Northfield Coffee in Leeds.")), false);
  assert.equal(await shows(kit("Make a site for my roastery"), spec({ contact: { email: "orders@northfield.test", source: "owner" } })), false);
  assert.equal(await shows(kit("Make a site for my roastery", "Michael likes coffee. Northfield is a town.")), true, "a note that holds the words apart names no business");
  assert.equal(await shows(kit(ASK), spec({ name: "Hearth & Vine Coffee" })), true);
  assert.equal(await shows(kit()), false, "nobody's words are known: nothing is claimed either way");
});

test("facts the owner never gave are listed with their page; what they said, and what is marked as a sample, is not", async () => {
  const words = "Site for Northfield Coffee. House Blend is 18 dollars.";
  const k = kit(words), out = await k.call("site_build", { spec: spec() });
  const line = /^Not from the owner: ([^\n]*)/m.exec(out.text)?.[1] ?? "";
  assert.match(line, /Shop[^;]*\$21\.50/);
  assert.doesNotMatch(line, /\$18/);
  assert.match(line, /About[^;]*Ana Ruiz/);
  assert.match(line, /About[^;]*2009/);
  const marked = await kit(words).call("site_build", { spec: spec({ shop: { sample: true }, about: [{ type: "text", title: "Our story", body: "Founded in 2009 by two friends in a garage.", sample: true }] }) });
  assert.doesNotMatch(marked.text, /^Not from the owner:/m);
  const given = await kit(`${words} Night Shift costs 21.50. We opened in 2009. Ana Ruiz is our head roaster.`).call("site_build", { spec: spec() });
  assert.doesNotMatch(given.text, /^Not from the owner:/m);
});

test("facts nobody confirmed keep a site from publish-ready until a build no longer has them", async () => {
  const k = kit("Site for Northfield Coffee. House Blend is $18, Night Shift is $21.50."), first = await k.call("site_build", { spec: spec() });
  assert.match(first.text, /^Not from the owner:/m);
  const check = await k.call("site_check", { staticOnly: true });
  assert.match(check.text, /facts-unconfirmed[^\n]*Ana Ruiz/);
  assert.match(check.text, /not publish-ready yet: [^\n]*not in the owner.s words/);
  await k.call("site_build", { spec: spec({ about: [{ type: "text", title: "Our story", body: "We roast every Monday." }] }) });
  assert.doesNotMatch((await k.call("site_check", { staticOnly: true })).text, /facts-unconfirmed|not in the owner.s words/);
});

test("IMPEX's own note tells the owner about the example, the made-up contact details, the form that reaches nobody and the facts nobody gave", async () => {
  const form = { type: "contact", title: "Ask for wholesale" };
  const example = kit(ASK);
  await example.call("site_build", { spec: { ...spec(), pages: [...spec().pages, { slug: "wholesale", title: "Wholesale", sections: [form] }] } });
  const a = deliverableStatus(ASK, example.steps)[0]!.unchecked.join("\n");
  assert.match(a, /nobody named the business[^\n]*"Northfield Coffee"/);
  assert.match(a, /contact details \(email\) are made up/);
  assert.match(a, /form on wholesale\.html[^\n]*reaches nobody/);
  assert.match(deliverableNote(deliverableStatus(ASK, example.steps)), /nobody named the business/);
  const named = kit("Site for Northfield Coffee");
  await named.call("site_build", { spec: spec({ contact: {} }) });
  const b = deliverableStatus("Build a website for Northfield Coffee", named.steps)[0]!.unchecked.join("\n");
  assert.match(b, /not in what you wrote[^\n]*Ana Ruiz/);
  assert.doesNotMatch(b, /nobody named the business|sample content|made up/);
});

test("a name the last build found in the owner's words stays theirs when the conversation is shortened", async () => {
  let said = "Make a site for Northfield Coffee";
  const store = new WorkspaceStore({ root: tmp() }), tool = siteTools({ store, tenant: "owner", ownerWords: () => ({ said }) }).find((t) => t.name === "site_build")!;
  const build = async (s = spec()) => { const out = await tool.run(tool.input.parse({ spec: s }), ctx); return typeof out === "string" ? out : out.text; };
  assert.doesNotMatch(await build(), /^Example business/m);
  said = "Make the buttons green";
  assert.doesNotMatch(await build(), /^Example business/m);
  assert.match(await build(spec({ name: "Hearth & Vine" })), /already built "Northfield Coffee"/, "another name is another site");
});

test("in the real app the owner's words are the whole conversation, not only the last message; IMPEX's notes about them count too", async () => {
  const run = async (texts: string[], note?: string) => {
    const calls: FakeStep[] = [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "b1", name: "site_build", input: { spec: spec() } }] }, { reply: "Built." }];
    const { app } = testApp({ gemini: [...texts.slice(1).map(() => ({ reply: "Which colours do you like?" })), ...calls, { reply: "Done." }, { reply: "Done." }] });
    if (note) app.memory.add(note, "fact", { source: "owner" });
    const s = app.orchestrator.createSession();
    for (const t of texts) await app.orchestrator.handle(s, t);
    const out = JSON.stringify(s.messages);
    assert.match(out, /Built 3 page\(s\) of/);
    return /Example business/.test(out);
  };
  assert.equal(await run([ASK]), true);
  assert.equal(await run(["Build me a website for my roastery Northfield Coffee", "Good.", "Green, please. Build the website now."]), false, "named three messages ago");
  assert.equal(await run(["Build me a website for my roastery"], "Michael's roastery is called Northfield Coffee."), false);
});

test("E-1977, live 2026-12-24: a description that names no look gets the one that fits what was asked for, and keeps it", async () => {
  // The plan had said "warm"; after three refusals the model left the design out, and the coffee site came out in cool blue.
  let said = "Build me a complete website for a small coffee roaster: a shop page and an about page.";
  const store = new WorkspaceStore({ root: tmp() }), tool = siteTools({ store, tenant: "owner", ownerWords: () => ({ said }) }).find((t) => t.name === "site_build") as Tool<unknown>;
  const build = async (input: Record<string, unknown>): Promise<string> => { const out = await tool.run(tool.input.parse(input), { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network"); }) as never, sessionId: "s1" }); return typeof out === "string" ? out : out.text; };
  const site = (name: string, design?: object) => ({ name, ...(design ? { design } : {}), pages: [{ slug: "", title: "Home", sections: [{ type: "text", body: "Roasted on Mondays, sold the same week." }] }] });
  assert.match(await build({ spec: site("Harbour Lantern", { scheme: "light" }) }), /Design: warm, light /);
  said = "continue";
  assert.match(await build({ fix: [{ at: "tagline", value: "Roasted on Mondays" }] }), /Design: warm, light /, "a later build does not change the look");
  assert.match(await build({ dir: "two", spec: site("Harbour Lantern Two", { mood: "bold" }) }), /Design: bold/);
  said = "Build a website for our dental clinic";
  assert.match(await build({ dir: "three", spec: site("Alder Dental") }), /Design: calm/);
});

test("E-2139: 5 products are not 5k customers, and 5k is not 5", () => {
  for (const [said, onPage] of [["we have 5 products", "5k"], ["we have 5 products", "5 million"], ["we sold 5k bags", "5"], ["about 3 dozen loaves", "3"]] as const) assert.equal(ownersWords(said).number(onPage), false, `${said} / ${onPage}`);
  for (const [said, onPage] of [["we sold 5k bags", "5,000"], ["5,000 bags", "5k"], ["5k bags", "5 thousand"], ["3 dozen loaves", "36"], ["a 5 m table", "5 metres"], ["a table of 5 metres", "5 m"], ["2 million", "2m"]] as const) assert.equal(ownersWords(said).number(onPage), true, `${said} / ${onPage}`);
});
