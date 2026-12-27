// What a passed check may be taken for (review of E-1399, E-1400, E-1401): a test of something the site lacks is not excused by a
// form that works, what comes from another site was not tested, a page deleted after the check makes it stale, and what is not
// ready reaches the owner's answer whole. Real headless Chrome where a page has to be opened.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deliverableNote, deliverableStatus } from "../../src/brain/deliverables.ts";
import { taskEvidence } from "../../src/brain/evidence.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { checkSite, notReady } from "../../src/sitebuilder/check.ts";
import type { Flow } from "../../src/sitebuilder/flows.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { specSchema } from "../../src/sitebuilder/spec.ts";
import { testApp } from "./helpers.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");

function site(body: string, script = "", more: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-honest-")); roots.push(dir);
  const page = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="s.css"></head><body><main><h1>${title}</h1><p>${"We roast small batches of coffee twice a week and send them out the same day. ".repeat(4)}</p>${inner}</main><script src="x.js"></script></body></html>`;
  fs.writeFileSync(path.join(dir, "s.css"), "body{font:16px/1.5 sans-serif;color:#111;background:#fff}a,button,input,textarea{display:block;min-height:44px;min-width:44px}");
  fs.writeFileSync(path.join(dir, "index.html"), page("Order beans", body));
  for (const [f, inner] of Object.entries(more)) fs.writeFileSync(path.join(dir, f), page(f, inner));
  fs.writeFileSync(path.join(dir, "x.js"), script);
  return dir;
}
const quick = (root: string, o: Partial<Parameters<typeof checkSite>[0]> = {}) => checkSite({ root, viewports: desktop, crawl: false, a11yTree: false, ...o });
const flow = (name: string, ...steps: Flow["steps"]): Flow => ({ name, steps });
const ids = (r: { findings: Array<{ id: string; severity: string }> }) => r.findings.filter((f) => /^(?:flow|form|console|request)-/.test(f.id) && f.severity !== "info").map((f) => `${f.severity} ${f.id}`);
const FORM = `<form action="mailto:a@b.test" method="post" enctype="text/plain"><label for="n">Your name</label><input id="n" name="n" required><label for="e">Email</label><input id="e" name="email" type="email" required><label for="m">Message</label><textarea id="m" name="m" required></textarea><button type="submit">Send message</button></form>`;
const fill: Flow["steps"] = [{ do: "type", target: "Your name", text: "Test Person" }, { do: "type", target: "Email", text: "test@example.com" }, { do: "type", target: "Message", text: "Hello" }];
const send: Flow["steps"] = [...fill, { do: "click", target: "Send message" }, { do: "expect", sent: true }];

test("E-1400 (review): a test of something the site lacks fails the check, although the site's form works", opts, async () => {
  const dir = site(FORM);
  const lacks: Flow[] = [
    flow("order and cart", ...send, { do: "reload" }, { do: "click", target: "Add to cart" }, { do: "expect", text: "1 bag in the cart" }),
    flow("cart before sending", ...fill, { do: "click", target: "Add to cart" }, { do: "expect", text: "1 bag in the cart" }),
    flow("search the beans", { do: "type", target: "Search our beans", text: "Kenya" }, { do: "click", target: "Search" }, { do: "expect", text: "1 result" }),
    flow("brewing calculator", { do: "type", target: "Cups", text: "4" }, { do: "click", target: "Calculate" }, { do: "expect", text: "60 g" }),
    flow("newsletter", { do: "type", target: "Email", text: "test@example.com" }, { do: "click", target: "Subscribe" }, { do: "expect", text: "Welcome" }),
    flow("table", { do: "type", target: "Email", text: "test@example.com" }, { do: "type", target: "Party size", text: "4" }, { do: "click", target: "Book a table" }, { do: "expect", sent: true }),
    flow("saved orders", ...send, { do: "reload" }, { do: "expect", text: "Your last order" }),
  ];
  const r = await quick(dir, { flows: lacks });
  assert.deepEqual([r.ok, ids(r)], [false, lacks.map(() => "major flow-failed")], r.findings.map((f) => `${f.severity} ${f.id} ${f.page}: ${f.message}`).join("\n"));
});

test("E-1400 (review): a flow that only has a name of that form wrong is still a note", opts, async () => {
  const guesses: Flow[] = [
    flow("other button", ...fill, { do: "click", target: "Submit enquiry" }, { do: "expect", sent: true }),
    flow("other field", { do: "type", target: "Full name", text: "x" }, { do: "type", target: "E-mail address", text: "a@example.com" }, { do: "click", target: "Submit" }, { do: "expect", sent: true }),
    flow("selectors", { do: "type", target: 'input[name="phone"]', text: "1" }, { do: "type", target: 'input[name="email"]', text: "a@example.com" }, { do: "click", target: "Send message" }, { do: "expect", sent: true }),
    flow("thank-you words", ...fill, { do: "click", target: "Send message" }, { do: "expect", text: "Thank you" }),
  ];
  const r = await quick(site(FORM), { flows: guesses });
  assert.deepEqual([r.ok, ids(r)], [true, guesses.map(() => "minor flow-wrong")], r.findings.map((f) => `${f.severity} ${f.id} ${f.page}: ${f.message}`).join("\n"));
  // The form stands on another page and the flow forgot to go there: its names are that form's names.
  const away = await quick(site("<p>Our beans</p>", "", { "contact.html": FORM }), { flows: [flow("contact", ...send)] });
  assert.deepEqual([away.ok, ids(away)], [true, ["minor flow-wrong"]], away.findings.map((f) => `${f.severity} ${f.id}: ${f.message}`).join("\n"));
});

test("E-1399 (review): a left-out test of something the owner's request names, and no page mentions, goes on failing the check", opts, async () => {
  const buy = { flow: flow("cart", { do: "click", target: "Add to cart" }, { do: "expect", text: "1 bag in the cart" }), passed: false };
  const dir = site("<p>Our beans</p>");
  const asked = await quick(dir, { earlier: [buy], said: "Build me an online shop with a cart for my beans." });
  assert.deepEqual([asked.ok, ids(asked)], [false, ["major flow-failed"]]);
  assert.match(asked.findings.find((f) => f.id === "flow-failed")!.message, /request speaks of "cart"[^]*no page/);
  // Other words of the request say nothing about a feature: a guessed name of the form that works stays a note, and may be left out.
  const guess = flow("inquiry", ...fill, { do: "click", target: "Submit inquiry" }, { do: "expect", sent: true }), words = "Build me a site with a wholesale inquiry form. My business phone is (415) 555-0123.";
  for (const o of [{ flows: [guess] }, { earlier: [{ flow: guess, passed: false }] }]) assert.equal((await quick(site(FORM), { ...o, said: words })).ok, true, JSON.stringify(Object.keys(o)));
  // The request says nothing of it, or the word is on the site: the flow may be the one that is wrong.
  for (const [root, said] of [[dir, "Build me a site for my beans."], [site("<p>Your cart is empty.</p>"), "Build me an online shop with a cart."]] as const) {
    const r = await quick(root, { earlier: [buy], said });
    assert.deepEqual([r.ok, ids(r)], [true, ["minor flow-left-out"]], said);
  }
});

test("E-1401 (review): a page that needs a script or data of another site is not called ready to publish; a map is only noted", opts, async () => {
  const data = await quick(site(`<h2>This week</h2><p id="menu">Loading the menu...</p>`, `fetch("https://api.test/menu.json").then((r) => r.json()).then((m) => { document.getElementById("menu").textContent = m.join(", "); }).catch(() => {});`));
  const said = data.findings.filter((f) => f.id === "external-content");
  assert.deepEqual([data.ok, said.length, said[0]?.severity], [true, 1, "minor"], data.findings.map((f) => f.id).join());
  assert.match(said[0]!.message, /api\.test[^]*not tested/);
  assert.match(notReady({ ...data, complete: true }), /from other sites \(api\.test\) was not tested/);
  const map = await quick(site(`<iframe title="Map" src="https://maps.test/embed" width="300" height="200"></iframe>`));
  assert.deepEqual([map.findings.some((f) => f.id === "external-content"), map.findings.some((f) => f.id === "external-request")], [false, true]);
  assert.doesNotMatch(notReady({ ...map, complete: true }), /other sites/);
});

// ---------------------------------------------------------------- the task's own record
const WS = "w-aaaaaaaaaaaa", ASK = "Build me a website for my bakery";
const step = (tool: string, input: Record<string, unknown>, output = "ok", more: Partial<StepRecord> = {}): StepRecord => ({ tool, input, ok: true, output, latencyMs: 1, risk: "reversible", ...more });
const PASS = "Result: PASS (0 blocker, 0 major, 2 minor, 1 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, wide 1920, dark mode, keyboard, accessibility tree and an automatic crawl, 2 page(s), 0 flow(s), 24s.";
const built = step("site_build", { workspace: WS }, `Built 2 page(s) of "Bakery" in workspace ${WS}, folder site/ (9 files): index.html, about.html.`), passed = step("site_check", { workspace: WS }, PASS);

test("E-1395 (review): whatever changes the site's folder after a check makes the check stale: a page deleted or moved, a checkpoint put back, a script's run", () => {
  const stale = (s: StepRecord) => ({ note: deliverableStatus(ASK, [built, passed, s])[0]!.unchecked.some((u) => /changed after the last site_check/.test(u)), claim: taskEvidence([built, passed, s], "The site is fully tested and verified.").falseClaim !== undefined });
  for (const [what, s] of [
    ["deleted", step("workspace_move", { workspace: WS, path: "site/about.html" }, "Deleted site/about.html.")],
    ["moved out", step("workspace_move", { workspace: WS, path: "site/about.html", to: "old/about.html" })],
    ["moved in", step("workspace_move", { workspace: WS, path: "drafts/about.html", to: "site/about.html" })],
    ["unzipped into it", step("workspace_unzip", { workspace: WS, path: "downloads/theme.zip", to: "site" })],
    ["put back", step("workspace_checkpoint", { workspace: WS, action: "restore" }, "Restored c1.")],
    ["a file made there", step("workspace_make", { workspace: WS, path: "site/menu.pdf" })],
    ["changed by a script", step("workspace_run", { workspace: WS, kind: "node", entry: "tidy.js" }, "Ran node tidy.js in the node sandbox: exit 0 in 0.1 s. Changed: site/index.html.")],
  ] as const) assert.deepEqual(stale(s), { note: true, claim: true }, what);
  for (const [what, s] of [
    ["elsewhere", step("workspace_move", { workspace: WS, path: "notes/a.md", to: "notes/b.md" })],
    ["saved a checkpoint", step("workspace_checkpoint", { workspace: WS, action: "save" }, "Saved checkpoint c1.")],
    ["a run that changed nothing there", step("workspace_run", { workspace: WS, kind: "test" }, "Ran tests (all) in the node sandbox: exit 0 in 0.1 s. Changed: out/log.txt.")],
    ["another workspace", step("workspace_move", { workspace: "w-bbbbbbbbbbbb", path: "site/about.html" })],
    ["packaged", step("site_package", { workspace: WS }, "Packaged 9 files")],
  ] as const) assert.deepEqual(stale(s), { note: false, claim: false }, what);
});

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
test("E-1413, E-1414 (review): what is not ready reaches the answer whole, however long the build's own answer is", async () => {
  const text = (title: string, body: string, sample = false) => ({ type: "text", title, body, ...(sample ? { sample: true } : {}) });
  const spec = { name: "Harbour Lantern Coffee Roasters", contact: { email: "hello@example.com", phone: "(415) 555-0123", address: "1 Dock Road, Portsmouth", source: "sample" }, pages: [
    { slug: "", title: "Home", description: "Coffee roasted this week", sections: [{ type: "hero", title: "Coffee roasted this week", actions: [{ label: "Shop", href: "shop.html" }] }, text("Why people come back", "Fresh coffee, a short walk from the harbour.", true)] },
    { slug: "shop", title: "Shop our coffees", sections: [{ type: "list", title: "Our coffees this season", items: [{ name: "House Blend", price: "$18" }, { name: "Night Shift", price: "$21.50" }] }] },
    { slug: "about", title: "About the roastery", sections: [text("Our story since the first roast", "Founded in 2009 by two friends in a garage.", true)] },
    { slug: "brewing", title: "Brewing at home", sections: [text("Filter coffee", "Use sixty grams of coffee for a litre of water.")] },
    { slug: "wholesale", title: "Wholesale for cafes", sections: [{ type: "contact", title: "Ask for our wholesale list", intro: "Tell us about your cafe." }] },
  ] };
  const t = testApp({ gemini: [call("0", "load_tools", { group: "site" }), call("1", "site_build", { spec }), call("2", "site_check", { staticOnly: true }), ...Array.from({ length: 6 }, () => ({ reply: "The website is ready: five pages with a shop and a wholesale form." }))] }, { IMPEX_AUTONOMY: "auto" });
  const steps: StepRecord[] = [];
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Build me a website for a small coffee roaster called Harbour Lantern Coffee Roasters: a shop page, an about page, a page about brewing and a wholesale inquiry form for cafes.", { approve: async () => true, onStep: (s) => void steps.push(s) });
  assert.ok(steps.find((s) => s.tool === "site_build")!.ok, JSON.stringify(steps));
  for (const said of [/contact details \(email, phone, address\) are made up/, /sample content is still on it \([^)]*Our story since the first roast[^)]*\)/, /these facts on it are not in what you wrote: [^\n]*\$18[^\n]*\$21\.50/, /the form on wholesale\.html reaches nobody yet/]) assert.match(r.text, said);
});

test("E-1401 (review): what a passed check did not test is said under the answer", () => {
  const checked = step("site_check", { workspace: WS }, PASS, { record: `${PASS}\nNot tested: what the pages load from other sites (api.test).` });
  const s = deliverableStatus(ASK, [built, checked]);
  assert.ok(s[0]!.unchecked.some((u) => /other sites \(api\.test\)/.test(u)), JSON.stringify(s));
  assert.match(deliverableNote(s), /api\.test/);
});

test("E-1980 review: a note that says what is not real yet is there for its reader: hidden by a style, a script or an attribute it fails the check", opts, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-notes-")), spec = specSchema.parse({ name: "Harbour Lantern Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee from the harbour", text: "Roasted every Monday in small batches, and sent the same day to the cafes on our street." }, { type: "testimonials", title: "What people say", sample: true, items: [{ quote: "Warm rooms.", name: "A guest" }] }, { type: "contact", title: "Write to us" }] }] });
  roots.push(root);
  const { files, starters } = renderSite(spec, { now: new Date("2026-12-24T00:00:00Z") });
  const put = (more: Record<string, string> = {}) => { for (const [f, text] of [...files, ...starters, ...Object.entries(more)]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); } };
  const hidden = async () => (await quick(root)).findings.filter((f) => f.id === "notice-hidden").map((f) => `${f.severity} ${f.message}`);
  const home = files.get("index.html")!;
  put();
  assert.deepEqual(await hidden(), [], "as the builder writes them, they are read");
  put({ "assets/custom.css": ".notice{display:none!important}" });
  assert.match((await hidden()).join("\n"), /^major 1 of the 2 notes/);
  put({ "assets/custom.css": ".notice,.hint{position:absolute;left:-9999px}" });
  assert.match((await hidden()).join("\n"), /^major 2 of the 2 notes/);
  put({ "assets/custom.css": "", "assets/main.js": "for (const e of document.querySelectorAll('.notice, .hint')) e.remove();" });
  assert.match((await hidden()).join("\n"), /^major 2 of the 2 notes/);
  put({ "assets/main.js": "", "index.html": home.replaceAll('<p class="notice"', '<p hidden class="notice"') });
  assert.match((await hidden()).join("\n"), /^major 1 of the 2 notes/);
});

test("E-2207, live on Windows 2026-12-27: the builder's own sample notes can be read wherever they stand, the colour band included", opts, async () => {
  for (const [mood, brand] of [["warm", "#7a3f22"], ["bold", "#1d4ed8"], ["elegant", "#f2c94c"]] as const) {
    const spec = specSchema.parse({
      name: "Sample Roast Co.", description: "Sample website for a small coffee roaster.", design: { mood, brand },
      pages: [{ slug: "", title: "Home", description: "Small-batch coffee roasted fresh.", sections: [
        { type: "hero", sample: true, title: "Coffee roasted in small batches", text: "A placeholder roaster." },
        { type: "features", sample: true, title: "Why our coffee", items: [{ title: "Roasted to order", text: "Within 24 hours." }, { title: "Single origin", text: "From named farms." }] },
        { type: "cta", sample: true, title: "Serve our coffee in your cafe", text: "Weekly delivery for cafes.", action: { label: "See why", href: "#features-2" } },
      ] }],
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-notes-")); roots.push(root);
    const { files, starters } = renderSite(spec, { now: new Date("2026-12-24T00:00:00Z") });
    for (const [f, text] of [...files, ...starters]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); }
    const found = (await quick(root)).findings.filter((f) => /contrast|notice-hidden/.test(f.id));
    assert.deepEqual(found.map((f) => `${f.id}: ${f.message}`), [], `${mood} ${brand}`);
  }
});

test("E-2207: a page says once what a sample note means; the sections after it carry the short one, and each still says it", () => {
  const spec = specSchema.parse({ name: "Roast", description: "A sample roaster.", pages: ["", "about"].map((slug) => ({ slug, title: slug || "Home", description: "A sample page.", sections: [
    { type: "hero", sample: true, title: "Coffee" }, { type: "text", sample: true, title: "Story", body: "A placeholder story." }, { type: "cta", sample: true, title: "Visit", action: { label: "Home", href: "/index.html" } }] })) });
  const { files } = renderSite(spec, { now: new Date("2026-12-24T00:00:00Z") });
  for (const f of ["index.html", "about.html"]) {
    const html = files.get(f)!;
    assert.equal(html.match(/<strong>Sample content\.<\/strong>/g)?.length, 3, f);
    assert.equal(html.match(/Replace this with real information before publishing/g)?.length, 1, f);
  }
});
