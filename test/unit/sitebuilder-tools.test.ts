// The site builder's tools end to end inside a project workspace, without a model: build, preview, check, package,
// publish staging, the shared preview ports that let the workspace browser open a preview (E-490), and shutdown.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkTool } from "../../src/governor.ts";
import { findChrome } from "../../src/browser/internal.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { readZip } from "../../src/workspace/artifacts.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { browserTools } from "../../src/workspace/browser-tools.ts";
import { CapabilityRegistry } from "../../src/workspace/capabilities.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { SITE_GROUP, siteTools } from "../../src/sitebuilder/tools.ts";
import { bistro, portfolio, todoApp, TODO_JS } from "../fixtures/site-specs.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-tools-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const chrome = findChrome();

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const ports: number[] = [];
  const closers: Array<() => void> = [];
  const outputs = tmp();
  const registry = new CapabilityRegistry();
  const tools = siteTools({ store, tenant: "owner", previewPorts: ports, registry, closers, outputsDir: path.join(outputs, "outputs") });
  const byName = new Map(tools.map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolOutput> => {
    const tool = byName.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { store, ports, closers, tools, byName, call, outputs, registry };
}
const wsOf = (text: string) => /w-[a-z0-9]{12}/.exec(text)![0];

test("every site tool is in the site group, honestly rated, and none of them asks or reaches beyond the workspace", () => {
  const { tools } = kit();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["site_build", "site_check", "site_image", "site_package", "site_plan", "site_preview"]);
  for (const t of tools) {
    assert.equal(t.group, SITE_GROUP, t.name);
    assert.notEqual(t.risk, "consequential", `${t.name} publishes nothing`);
  }
  for (const name of ["site_build", "site_preview", "site_check", "site_package"]) {
    const t = tools.find((x) => x.name === name)!;
    assert.equal(t.contained, true, name);
    assert.deepEqual(checkTool(t, new Set(), { input: {}, tainted: true, autonomy: "ask" }), { decision: "allow" }, `${name} runs without asking`);
  }
  assert.ok(tools.find((t) => t.name === "site_check")!.timeoutMs! >= 10 * 60_000, "a check may take minutes");
});

test("site_plan says what a complete site of the kind needs and what to ask for, with no cost", async () => {
  const k = kit();
  const out = await k.call("site_plan", { request: "a website for my bakery with opening hours and an online order form" });
  assert.match(out.text, /pages?/i);
  assert.match(out.text, /static|stack/i);
  assert.doesNotMatch(out.text, /\$\d+\s*(?:\/|per)\s*(?:mo|month)/i);
});

test("site_build writes the site into a workspace, keeps the model's own files on rebuild and removes pages dropped from the spec", async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: bistro() });
  assert.notEqual(built.failed, true, built.text);
  const wid = wsOf(built.text);
  const ws = k.store.forTenant("owner").get(wid)!;
  assert.ok(ws.exists("site/index.html") && ws.exists("site/menu.html") && ws.exists("site/_headers") && ws.exists("site/.site/spec.json"));
  ws.write("site/assets/custom.css", "/* mine */ .x{color:red}");
  const slim = bistro(); (slim as { pages: unknown[] }).pages = (slim as { pages: unknown[] }).pages.filter((p) => (p as { slug: string }).slug !== "menu");
  (slim as { pages: Array<{ sections: Array<{ actions?: unknown }> }> }).pages[0]!.sections[0]!.actions = [{ label: "Reserve", href: "contact.html" }];
  const again = await k.call("site_build", { workspace: wid, spec: slim });
  assert.notEqual(again.failed, true, again.text);
  assert.equal(ws.exists("site/menu.html"), false, "a dropped page is removed");
  assert.match(ws.read("site/assets/custom.css").toString(), /mine/, "the model's stylesheet is kept");
  assert.match(again.text, /Kept your files/);
});

test("site_build refuses a bad spec and says everything wrong at once, writing nothing", async () => {
  const k = kit();
  const out = await k.call("site_build", { spec: { name: "X", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Lorem ipsum", actions: [{ label: "Go", href: "nope.html" }] }] }] } });
  assert.equal(out.failed, true);
  assert.match(out.text, /lorem/i);
  assert.match(out.text, /nope\.html/);
  const none = await k.call("site_build", { spec: { name: "X", pages: [] } });
  assert.equal(none.failed, true);
});

test("site_package refuses an untested site, a failed check, and a site that changed after its check; it packages a tested one with its report", { skip: chrome ? false : "no browser here" }, async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: portfolio() });
  const wid = wsOf(built.text);
  await assert.rejects(k.call("site_package", { workspace: wid }), /site_check first|untested/i);
  // A partial check (one page, two widths) is not a test a package may rest on.
  const partial = await k.call("site_check", { workspace: wid, viewports: ["mobile", "desktop"], pages: ["index.html"] });
  assert.match(partial.text, /PARTIAL/);
  await assert.rejects(k.call("site_package", { workspace: wid }), /not a complete test/i);
  const checked = await k.call("site_check", { workspace: wid });
  assert.notEqual(checked.failed, true, checked.text);
  assert.match(checked.text, /Result: PASS/);
  assert.ok(checked.images?.length, "the result carries screenshots");
  const ws = k.store.forTenant("owner").get(wid)!;
  // A change after the check makes the report stale.
  await new Promise((r) => setTimeout(r, 1100));
  ws.write("site/assets/custom.css", "/* changed */");
  await assert.rejects(k.call("site_package", { workspace: wid }), /changed after its last check/i);
  await k.call("site_check", { workspace: wid });
  const pack = await k.call("site_package", { workspace: wid, name: "maravance", stage: true });
  assert.match(pack.text, /dist\/maravance\.zip/);
  assert.match(pack.text, /Nothing was published/);
  const zip = readZip(ws.read("dist/maravance.zip"));
  const names = [...zip.keys()];
  for (const want of ["index.html", "TEST-REPORT.md", "PUBLISHING.md", "_headers"]) assert.ok(names.includes(want), `${want} in ${names.join(",")}`);
  assert.ok(!names.some((n) => n.startsWith(".site/")), "no build bookkeeping in the package");
  // Staged for site_publish: a plain folder of the site files, no report, no bookkeeping.
  const staged = fs.readdirSync(path.join(k.outputs, "outputs"), { recursive: true, encoding: "utf8" }).map((p) => p.replace(/\\/g, "/"));
  assert.ok(staged.some((p) => p.endsWith("maravance-site/index.html")), staged.join(","));
  assert.ok(!staged.some((p) => /TEST-REPORT|PUBLISHING|\.site\//.test(p)));
  assert.match(pack.text, /site_publish|cloudflare_pages_publish/);
});

test("site_package uses the report of the folder that was checked, not another folder's", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit();
  const a = await k.call("site_build", { spec: portfolio(), dir: "good" });
  const wid = wsOf(a.text);
  await k.call("site_build", { workspace: wid, spec: portfolio(), dir: "other" });
  const ws = k.store.forTenant("owner").get(wid)!;
  ws.write("other/index.html", ws.read("other/index.html").toString().replace("</body>", "<img src=\"nope.png\" alt=\"x\"></body>"));
  await k.call("site_check", { workspace: wid, dir: "good" });
  await assert.rejects(k.call("site_package", { workspace: wid, dir: "other" }), /was of good\/|not other\/|site_check on other/i);
});

test("site_check taints the task like the other tools that read what a page says", () => {
  const t = kit().tools.find((x) => x.name === "site_check")!;
  assert.equal(t.untrustedOutput, true);
});

test("site_package refuses a site whose last check failed", { skip: chrome ? false : "no browser here" }, async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: todoApp() });
  const wid = wsOf(built.text);
  const out = await k.call("site_check", { workspace: wid, viewports: ["mobile"], flows: [{ name: "needs a button that is not there", steps: [{ do: "click", target: "Frobnicate" }] }] });
  assert.equal(out.failed, true);
  assert.match(out.text, /Result: FAIL/);
  await assert.rejects(k.call("site_package", { workspace: wid }), /last site_check failed/i);
});

test("a check with no browser reads the files only, says so, and records no 'verified'", async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: bistro() });
  const wid = wsOf(built.text);
  const out = await k.call("site_check", { workspace: wid, staticOnly: true, kind: "restaurant" });
  assert.match(out.text, /NOT tested in a browser/);
  const ws = k.store.forTenant("owner").get(wid)!;
  assert.ok(ws.progress().some((e) => e.text.startsWith("Site check") && e.state === "completed"), "recorded as completed, not verified");
  assert.ok(!ws.progress().some((e) => e.state === "verified"));
});

test("one site check at a time, and previews are capped, stop on request and on shutdown", async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: bistro() });
  const wid = wsOf(built.text);
  const started = await k.call("site_preview", { workspace: wid });
  assert.match(started.text, /http:\/\/127\.0\.0\.1:\d+\/index\.html/);
  assert.equal(k.ports.length, 1);
  assert.match((await k.call("site_preview", { workspace: wid, action: "status" })).text, /running/);
  assert.match((await k.call("site_preview", { workspace: wid })).text, /already running/);
  const url = /http:\/\/127\.0\.0\.1:\d+/.exec(started.text)![0];
  assert.equal((await fetch(`${url}/index.html`)).status, 200);
  await k.call("site_preview", { workspace: wid, action: "stop" });
  assert.equal(k.ports.length, 0);
  await assert.rejects(fetch(`${url}/index.html`));
  // Shutdown closes what is left.
  await k.call("site_preview", { workspace: wid });
  assert.equal(k.ports.length, 1);
  for (const c of k.closers) c();
  assert.equal(k.ports.length, 0);
});

test("E-1705: a site folder named with the workspace's own id in front is the folder in that workspace", async () => {
  const k = kit(), wid = wsOf((await k.call("site_build", { spec: bistro() })).text);
  await k.call("site_build", { workspace: wid, spec: bistro(), dir: `${wid}/site` });
  const files = k.store.forTenant("owner").get(wid)!.list().map((f) => f.path);
  assert.ok(files.includes("site/index.html") && !files.some((f) => f.startsWith("w-")), files.join(", "));
  assert.match((await k.call("site_preview", { workspace: wid, dir: `${wid}/site` })).text, /http:\/\/127\.0\.0\.1/);
  assert.match((await k.call("site_preview", { workspace: wid, dir: "site", action: "status" })).text, /Preview running/);
  for (const c of k.closers) c();
});

test("a preview of an empty folder is refused", async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: bistro() });
  await assert.rejects(k.call("site_preview", { workspace: wsOf(built.text), dir: "nothing-here" }), /nothing in|run site_build/i);
});

test("E-490: the workspace browser can open a running preview with web_go, and nothing else on this computer", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit();
  const browsers = new WorkspaceBrowsers({ chrome: chrome!, policy: { localPorts: k.ports } });
  const web = browserTools({ store: k.store, tenant: "owner", browsers, registry: k.registry });
  const go = web.find((t) => t.name === "web_go")! as Tool<{ workspace: string; url: string }>;
  const other = (await import("node:http")).createServer((_q, res) => res.end("<title>other</title><h1>Not the site</h1>"));
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const otherPort = (other.address() as { port: number }).port;
  try {
    const built = await k.call("site_build", { spec: bistro() });
    const wid = wsOf(built.text);
    const started = await k.call("site_preview", { workspace: wid });
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(started.text)![0];
    const seen = await go.run(go.input.parse({ workspace: wid, url: `${url}/index.html` }), ctx);
    assert.match(typeof seen === "string" ? seen : seen.text, /Seasonal plates, slow evenings/);
    await assert.rejects(Promise.resolve(go.run(go.input.parse({ workspace: wid, url: `http://127.0.0.1:${otherPort}/` }), ctx)), /./, "another local port stays closed");
    await k.call("site_preview", { workspace: wid, action: "stop" });
    await assert.rejects(Promise.resolve(go.run(go.input.parse({ workspace: wid, url: `${url}/index.html` }), ctx)), /./, "a stopped preview is closed again");
  } finally { other.close(); await browsers.closeAll(); for (const c of k.closers) c(); }
});

test("site_check tests a to-do app by its behaviour through the tool, with the app's own code", { skip: chrome ? false : "no browser here", timeout: 120_000 }, async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: todoApp() });
  const wid = wsOf(built.text);
  k.store.forTenant("owner").get(wid)!.write("site/assets/main.js", TODO_JS);
  const out = await k.call("site_check", { workspace: wid, viewports: ["mobile"], flows: [{ name: "add a task", steps: [{ do: "type", target: "New task", text: "Pay rent", submit: true }, { do: "expect", text: "Pay rent" }] }] });
  assert.notEqual(out.failed, true, out.text);
  assert.match(out.text, /Flow "add a task" \(mobile[^)]*\): passed/);
});

test("E-1285: the model is told the fields of a section: all of them in the plan, those it got wrong in a refused build", async () => {
  const k = kit();
  const plan = (await k.call("site_plan", { request: "a website for a towel shop" })).text;
  assert.match(plan, /\nfaq: items: \[\{ q, a \}\]\n/);
  assert.match(plan, /\nhero: eyebrow\?, text\?, actions\?: \[\{ label, href, style\?: primary\|secondary\|accent \}\]/);
  assert.match(plan, /home page has slug ""/);
  const refused = await k.call("site_build", { dir: "shop", spec: { name: "Towels", pages: [{ slug: "", title: "Home", sections: [{ type: "faq", title: "Questions", items: [{ question: "Do you ship?", answer: "Yes." }] }, { type: "text", body: "Soft towels." }] }] } });
  assert.equal(refused.failed, true);
  assert.match(refused.text, /\nfaq: items: \[\{ q, a \}\]\n/);
  assert.doesNotMatch(refused.text, /\nhero: /, "only the sections that were wrong");
  const unknown = await k.call("site_build", { dir: "shop", spec: { name: "Towels", pages: [{ slug: "", title: "Home", sections: [{ type: "banner", text: "Hi" }] }] } });
  assert.match(unknown.text, /\nhero: /, "an unknown type: every type is shown");
});

test("E-1286: one conversation's site stays in one workspace when the model renames it and leaves the workspace out", async () => {
  const k = kit();
  const spec = (name: string) => ({ name, pages: [{ slug: "", title: "Home", sections: [{ type: "text", body: "Freshly roasted beans, every Tuesday." }] }] });
  const first = await k.call("site_build", { dir: "site", spec: spec("Harvest Coffee") });
  assert.notEqual(first.failed, true, first.text);
  const id = wsOf(first.text);
  const renamed = await k.call("site_build", { dir: "site", spec: spec("Coffee Roaster") });
  assert.equal(renamed.failed, true);
  assert.ok(renamed.text.includes(`workspace "${id}"`), renamed.text);
  assert.equal(k.store.forTenant("owner").list().length, 1, "no second workspace");
  assert.equal(wsOf((await k.call("site_build", { workspace: id, dir: "site", spec: spec("Coffee Roaster") })).text), id);
  assert.equal(wsOf((await k.call("site_build", { dir: "site", spec: spec("Coffee Roaster") })).text), id, "the new name is remembered, also without the workspace");
  assert.notEqual((await k.call("site_build", { dir: "second", spec: spec("Tea House") })).failed, true, "another site in another folder is fine");
});

test("E-1287: a spec sent as text with one brace too many is built; one that was cut off is refused with the reason", async () => {
  const k = kit();
  const good = JSON.stringify({ name: "Harvest Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "cta", title: "Say \"hi\" }]", action: { label: "Shop", href: "#cta-1" } }] }] });
  const extra = good.replace(/\}\}\]\}\]\}$/, "}}}]}]}"); // the shape two live specs had
  assert.throws(() => JSON.parse(extra));
  const built = await k.call("site_build", { dir: "site", spec: extra });
  assert.notEqual(built.failed, true, built.text);
  for (const cut of [good.slice(0, -3), good.slice(0, 60)]) {
    const r = await k.call("site_build", { dir: "other", spec: cut });
    assert.equal(r.failed, true);
    assert.match(r.text, /not valid JSON \(.*(position|end of JSON|JSON)/);
  }
});

test("E-1296: a spec whose only faults have one clear meaning is built as meant (the forms four live builds were refused for)", async () => {
  const k = kit();
  const out = await k.call("site_build", { spec: {
    name: "Ember Roast",
    contact: { hours: "Mon-Fri 7am-5pm\nSat 8am-2pm", source: "owner" },
    pages: [
      { slug: "index", title: "Home", sections: [
        { type: "features", title: "Why us", items: [{ title: "Fresh", description: "Roasted every Tuesday." }] },
        { type: "cta", title: "Taste it", actions: [{ label: "Shop", href: "shop.html" }] },
      ] },
      { slug: "shop", title: "Shop", sections: [{ type: "list", items: [{ name: "Yirgacheffe", price: "$22", description: "Floral and bright." }] }] },
      { slug: "visit", title: "Visit", sections: [{ type: "info", groups: [{ title: "Find us", text: "12 Harbour Road\nDoor on the left" }] }] },
    ],
  } });
  assert.notEqual(out.failed, true, out.text);
  const ws = k.store.forTenant("owner").get(wsOf(out.text))!;
  const page = (f: string) => ws.read(`site/${f}`).toString("utf8");
  assert.match(page("index.html"), /Roasted every Tuesday/);
  assert.match(page("shop.html"), /Floral and bright/);
  assert.match(page("visit.html"), /12 Harbour Road[\s\S]*Door on the left/);
  assert.match(page("visit.html"), /Find us/);
});

test("E-1296: nothing is guessed: two readings, or a real home page beside an \"index\" page, are still refused", async () => {
  const k = kit();
  const build = (sections: unknown[], more: unknown[] = []) => k.call("site_build", { spec: { name: "Ember Roast", pages: [{ slug: "", title: "Home", sections }, ...more] } });
  const link = { label: "Shop", href: "#cta-1" };
  assert.match((await build([{ type: "cta", actions: [link, link] }])).text, /Unrecognized key: "actions"/);
  assert.match((await build([{ type: "features", items: [{ title: "Fresh", text: "Weekly.", description: "Daily." }] }])).text, /Unrecognized key: "description"/);
  assert.match((await build([{ type: "text", body: "Hello there." }], [{ slug: "index", title: "Other", sections: [{ type: "text", body: "Hello again." }] }])).text, /"index" and "404" are reserved/);
});
