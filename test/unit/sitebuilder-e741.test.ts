// E-741: the leftovers of the independent review of the site builder (2026-12-13). Each test failed before its fix.
// The browser tests need Chrome, Edge or Chromium and skip where none is installed; nothing reaches the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import * as specMod from "../../src/sitebuilder/spec.ts";
const { specProblems, specSchema } = specMod;
// Looked up at call time, so the other tests of this file ran (and failed on their own) before it existed.
const htmlProblem = (h: string): string | undefined => { const f = (specMod as unknown as { htmlProblem?: (h: string) => string | undefined }).htmlProblem; if (!f) throw new Error("spec.ts exports no htmlProblem"); return f(h); };
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { readZip } from "../../src/workspace/artifacts.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { bistro, portfolio, todoApp } from "../fixtures/site-specs.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 180_000 };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-e741-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const NOW = new Date("2026-12-13T12:00:00Z");
function put(dir: string, files: Map<string, string>) { for (const [f, c] of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } }
const mobile = DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile");
const page = (body: string, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>E-741 test page here</title><meta name="description" content="A page for the E-741 tests of the site checker.">${head}</head><body><a class="skip" href="#main">Skip to content</a><header><nav aria-label="Main"><a href="index.html">Home</a></nav></header><main id="main"><h1>E-741</h1><p>The quick brown fox jumps over the lazy dog, and then once more so the page is not thin at all.</p>${body}</main><footer><p>Footer</p></footer></body></html>`;

function kit(quotas: Record<string, number> = {}) {
  const store = new WorkspaceStore({ root: tmp(), quotas });
  const tools = siteTools({ store, tenant: "owner" });
  const byName = new Map(tools.map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>, ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network"); }) as never }): Promise<ToolOutput> => {
    const tool = byName.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { store, call };
}
const wsOf = (text: string) => /w-[a-z0-9]{12}/.exec(text)![0];

// ---------------------------------------------------------------- 1. flows do not share storage

test("E-741: every flow starts with empty browser storage: earlier page visits and earlier flows cannot change its result", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), page(`<p id="n">not counted</p><script src="count.js"></script>`));
  // Counts visits in localStorage, sessionStorage and a cookie: a flow that is not isolated sees a number above 1.
  fs.writeFileSync(path.join(dir, "count.js"), `var n = Number(localStorage.getItem("visits") || 0) + 1; localStorage.setItem("visits", String(n));
var s = Number(sessionStorage.getItem("visits") || 0) + 1; sessionStorage.setItem("visits", String(s));
var c = Number((/(?:^|; )v=(\\d+)/.exec(document.cookie) || [0, 0])[1]) + 1; document.cookie = "v=" + c + "; path=/";
document.getElementById("n").textContent = "Visit " + n + "/" + s + "/" + c;`);
  const flow = (name: string) => ({ name, steps: [{ do: "expect" as const, text: "Visit 1/1/1" }] });
  const r = await checkSite({ root: dir, viewports: mobile, flows: [flow("first"), flow("second")], crawl: false, a11yTree: false });
  assert.deepEqual(r.flows.map((f) => [f.name, f.ok, f.steps.at(-1)?.detail]), [["first", true, "As expected."], ["second", true, "As expected."]]);
});

// ---------------------------------------------------------------- 2. what the check reads is what the package ships

test("E-741: scanSite reports when it stops at its file limit, and the check says so as a major finding", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), page(""));
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(dir, `f${i}.txt`), "x");
  const site = scanSite(dir, { maxFiles: 5 });
  assert.equal(site.truncated, true);
  assert.equal(site.files.size, 5);
  const out = new Findings();
  checkStatic(site, out);
  const f = out.list.find((x) => x.id === "too-many-files");
  assert.ok(f, out.list.map((x) => x.id).join(","));
  assert.equal(f.severity, "major");
  assert.equal(scanSite(dir).truncated, false);
});

test("E-741: site_package ships exactly the files the check read: no reports/, node_modules/ or dot folders inside the site", { ...opts }, async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: portfolio() });
  const wid = wsOf(built.text);
  const ws = k.store.forTenant("owner").get(wid)!;
  ws.write("site/node_modules/evil/index.js", "alert(1)");
  ws.write("site/reports/old.html", "<p>an unchecked page</p>");
  ws.write("site/.secret/key.txt", "not for the package");
  const checked = await k.call("site_check", { workspace: wid });
  assert.notEqual(checked.failed, true, checked.text);
  const pack = await k.call("site_package", { workspace: wid, name: "mara" });
  assert.match(pack.text, /dist\/mara\.zip/);
  const names = [...readZip(ws.read("dist/mara.zip")).keys()];
  assert.ok(names.includes("index.html"));
  assert.deepEqual(names.filter((n) => /node_modules|^reports\/|^\.secret/.test(n)), [], names.join(","));
  // E-741's last item: PUBLISHING.md says which hosts honour _headers (the security policy) and that GitHub Pages does not.
  const publishing = readZip(ws.read("dist/mara.zip")).get("PUBLISHING.md")!.toString();
  assert.match(publishing, /GitHub Pages ignores `_headers`/);
});

// ---------------------------------------------------------------- 3. screenshots count toward the workspace quota

test("E-741: the check's screenshots and report go through the workspace quota: a full workspace is never pushed over it", { ...opts }, async () => {
  const k = kit({ workspaceBytes: 400_000 });
  const built = await k.call("site_build", { spec: portfolio() });
  const wid = wsOf(built.text);
  const ws = k.store.forTenant("owner").get(wid)!;
  const out = await k.call("site_check", { workspace: wid, viewports: ["mobile", "desktop"] });
  assert.ok(ws.usage().bytes <= 400_000, `workspace holds ${ws.usage().bytes} bytes, over its 400000 limit`);
  assert.ok(ws.exists("reports/site/site-report.json"), "the report itself is kept");
  assert.match(out.text, /screenshot/i, "the answer says screenshots were left out");
});

// ---------------------------------------------------------------- 4. the task's stop reaches the check

test("E-741: site_check stops when the task is stopped: the browser closes and the result says stopped", { ...opts }, async () => {
  const dir = tmp(); const out = renderSite(bistro(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const ac = new AbortController();
  const t0 = Date.now();
  setTimeout(() => ac.abort(), 1500);
  const r = await checkSite({ root: dir, signal: ac.signal });
  assert.equal(r.stopped, true);
  assert.equal(r.ok, false);
  assert.equal(r.complete, false);
  assert.ok(Date.now() - t0 < 15_000, `took ${Date.now() - t0} ms after a stop at 1.5 s`);
  // Through the tool: an already stopped task does not start a browser at all.
  const k = kit();
  const wid = wsOf((await k.call("site_build", { spec: portfolio() })).text);
  const stopped = new AbortController(); stopped.abort();
  const t1 = Date.now();
  const res = await k.call("site_check", { workspace: wid }, { signal: stopped.signal, now: Date.now, fetch: (() => { throw new Error("no network"); }) as never });
  assert.equal(res.failed, true);
  assert.match(res.text, /stopped/i);
  assert.ok(Date.now() - t1 < 3000);
  assert.ok(!k.store.forTenant("owner").get(wid)!.progress().some((e) => e.state === "verified"));
});

// ---------------------------------------------------------------- 5. app views get the html-section checks

test("E-741: an app view's html gets the same script, handler and style checks as an html section", () => {
  for (const html of [`<script>alert(1)</script>`, `<button onclick="go()">Go</button>`, `<p style="color:red">x</p>`, `<a href="javascript:alert(1)">x</a>`, `<style>p{}</style>`]) {
    const spec = specSchema.parse({ ...todoApp(), views: [{ slug: "home", title: "Tasks", html }] });
    const problems = specProblems(spec);
    assert.ok(problems.some((p) => p.at === "views[0].html" && /script|style|handler|javascript/i.test(p.message)), `${html}: ${JSON.stringify(problems)}`);
  }
  assert.deepEqual(specProblems(todoApp()), [], "the clean app still builds");
});

// ---------------------------------------------------------------- 6. encoded javascript: links

test("E-741: a javascript: link hidden by entities, whitespace or control characters is refused in a section and found in a page", () => {
  const sneaky = [`jav&#x61;script:alert(1)`, `&#106;avascript:alert(1)`, `java&#x09;script:alert(1)`, `java&Tab;script:alert(1)`, `javascript&colon;alert(1)`, ` &#x20;JaVaScRiPt:alert(1)`, `java\nscript:alert(1)`, `&#0000106avascript:alert(1)`, `vbscript:msgbox(1)`];
  for (const h of sneaky) {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "index.html"), page(`<a href="${h}">Open the thing</a>`));
    const out = new Findings();
    checkStatic(scanSite(dir), out);
    assert.ok(out.list.some((f) => f.id === "link-javascript"), `page: ${JSON.stringify(h)}: ${out.list.map((f) => f.id).join(",")}`);
    assert.ok(htmlProblem(`<a href="${h}">click</a>`), `section: ${JSON.stringify(h)}`);
  }
  assert.equal(htmlProblem(`<p>Learn JavaScript: the basics</p><a href="about.html">About</a>`), undefined, "the word in text is fine");
});

// ---------------------------------------------------------------- found while doing E-739 (E-860)

test("E-860: the hidden answer of a closed <details> is not measured as text overlapping the next question", { ...opts }, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), page(`<details><summary>Is there a free plan?</summary><p>Yes, up to five invoices a month.</p></details><details><summary>Can I cancel?</summary><p>Any time, from the settings page.</p></details>`));
  const r = await checkSite({ root: dir, viewports: mobile, crawl: false, a11yTree: false });
  assert.deepEqual(r.findings.filter((f) => f.id === "text-overlap").map((f) => f.message), []);
});
