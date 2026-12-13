// The site builder's real-browser checks. They need Chrome, Edge or Chromium; where none is installed these tests say so
// and skip, and the file checks in sitebuilder-core.test.ts still run. No test reaches the network: the browser can open
// only the preview on 127.0.0.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { bistro, saas, todoApp, TODO_JS } from "../fixtures/site-specs.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}` };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "site-browser-"));
const NOW = new Date("2026-12-13T12:00:00Z");
function put(dir: string, files: Map<string, string>) { for (const [f, c] of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } }
const two = DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile" || v.name === "desktop");
const has = (r: { findings: Array<{ id: string; message: string }> }, re: RegExp) => r.findings.some((f) => re.test(`${f.id} ${f.message}`));

test("a generated site passes in a real browser at every width, with dark mode and the keyboard walk", opts, async () => {
  const dir = tmp(); const out = renderSite(bistro(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const r = await checkSite({ root: dir, kind: "restaurant", reportDir: path.join(dir, "..", `report-${path.basename(dir)}`) });
  assert.equal(r.verification, "browser");
  assert.deepEqual(r.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => `${f.id}: ${f.message}`), []);
  assert.equal(r.ok, true);
  assert.deepEqual(r.viewports.length, 4);
  assert.ok(r.look.length >= 2, "pictures to look at come with the result");
  for (const f of r.look) assert.equal(f.png.subarray(1, 4).toString(), "PNG");
});

test("a page that overflows, has unreadable text, a broken picture, a console error and a tiny button is found, with where and how to fix", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Broken page for testing</title><meta name="description" content="A page that is wrong on purpose."><link rel="stylesheet" href="s.css"></head>
<body><main><h1>Broken on purpose</h1><p class="pale">This sentence is far too pale to read on the white page behind it, and a reviewer must say so out loud.</p>
<div class="wide">a very wide thing</div><img src="missing.png" alt="a missing picture" width="200" height="100"><button class="tiny" type="button">x</button>
<a href="index.html" class="nofocus">Home link that shows no focus</a><p>Some more text so the page is not thin: the quick brown fox jumps over the lazy dog, many times over, until the sentence is long enough.</p></main><script src="a.js"></script></body></html>`);
  fs.writeFileSync(path.join(dir, "s.css"), `body{font:16px/1.5 sans-serif;margin:0;padding:16px;background:#fff;color:#111}.pale{color:#bbb}.wide{width:900px;background:#eee}.tiny{width:14px;height:14px;font-size:8px;padding:0}.nofocus:focus{outline:none}a.nofocus{display:inline-block}`);
  fs.writeFileSync(path.join(dir, "a.js"), `console.error("boom on load"); null.x;`);
  const r = await checkSite({ root: dir, viewports: two, reportDir: path.join(dir, "rep") });
  assert.equal(r.verification, "browser");
  assert.equal(r.ok, false);
  assert.ok(has(r, /overflow|scroll/i), "horizontal overflow");
  assert.ok(has(r, /contrast/i), "low contrast");
  assert.ok(has(r, /image|picture|missing\.png/i), "broken image");
  assert.ok(has(r, /console|error|exception|boom/i), "console error");
  assert.ok(has(r, /tap|target|small|tiny/i), "tiny button");
  assert.ok(has(r, /focus/i), "no focus indicator");
  assert.ok(r.findings.every((f) => f.fix.length > 5), "every finding says how to fix it");
  assert.ok(fs.existsSync(path.join(dir, "rep", "site-report.md")) && fs.existsSync(path.join(dir, "rep", "site-report.json")));
  assert.match(fs.readFileSync(path.join(dir, "rep", "site-report.md"), "utf8"), /What this does not prove/);
});

test("the test browser reaches nothing outside the preview: an external request is recorded, not loaded", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>External request test</title><meta name="description" content="Loads a picture from another site."></head><body><main><h1>External</h1><p>This page asks another site for a picture, which a strict policy and the test browser both refuse; the quick brown fox jumps over the lazy dog.</p><img src="https://example.invalid/pic.png" alt="far away" width="100" height="100"></main></body></html>`);
  const r = await checkSite({ root: dir, viewports: [two[0]!], reportDir: path.join(dir, "rep") });
  assert.ok(has(r, /external|example\.invalid|another (?:site|origin)/i), r.findings.map((f) => f.message).join("\n"));
});

test("flows click through the site with real events: the mobile menu opens, a form takes typing, a wrong expectation fails", opts, async () => {
  const dir = tmp(); const out = renderSite(bistro(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const r = await checkSite({ root: dir, viewports: two, pages: ["index.html"], flows: [
    { name: "open the menu page", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Roast carrots" }, { do: "expect", url: "menu.html" }] },
    { name: "mobile menu then contact", viewport: "mobile", steps: [{ do: "click", target: "Menu" }, { do: "click", target: "Visit us" }, { do: "type", target: "Your name", text: "Ana" }, { do: "expect", value: { target: "Your name", equals: "Ana" } }] },
    { name: "wrong expectation", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Pizza margherita" }] },
  ] });
  const by = Object.fromEntries(r.flows.map((f) => [f.name, f.ok]));
  assert.equal(by["open the menu page"], true);
  assert.equal(by["mobile menu then contact"], true);
  assert.equal(by["wrong expectation"], false);
  assert.ok(has(r, /flow-failed|Pizza/i));
  assert.equal(r.ok, false, "a failed flow fails the check");
});

test("an app is tested by its behaviour: a to-do list that works passes, the same list with a dead Add button fails", opts, async () => {
  const dir = tmp(); const out = renderSite(todoApp(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const flows = [{ name: "add and remove a task", steps: [
    { do: "type" as const, target: "New task", text: "Buy milk", submit: true }, { do: "expect" as const, text: "Buy milk" },
    { do: "click" as const, target: "Remove Buy milk" }, { do: "expect" as const, absent: "Buy milk" },
  ] }];
  fs.writeFileSync(path.join(dir, "assets", "main.js"), TODO_JS);
  const good = await checkSite({ root: dir, viewports: [two[0]!], spa: true, flows });
  assert.deepEqual(good.flows.map((f) => [f.name, f.ok]), [["add and remove a task", true]], JSON.stringify(good.flows));
  assert.equal(good.ok, true, good.findings.map((f) => f.message).join("\n"));
  fs.writeFileSync(path.join(dir, "assets", "main.js"), "/* nothing wired up */");
  const dead = await checkSite({ root: dir, viewports: [two[0]!], spa: true, flows });
  assert.equal(dead.flows[0]!.ok, false);
  assert.equal(dead.ok, false);
});

test("without a browser the check says so and does not pass a site it could not look at as publish-ready", async () => {
  const dir = tmp(); const out = renderSite(saas(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const r = await checkSite({ root: dir, browser: false });
  assert.equal(r.verification, "static");
  assert.equal(r.publishReady, false);
  assert.match(JSON.stringify(r.notes) + "", /./);
});

// ---------------------------------------------------------------- found by the independent review (2026-12-13)
import http from "node:http";
import type { AddressInfo } from "node:net";

async function listener(): Promise<{ port: number; hits: string[]; close: () => void }> {
  const hits: string[] = [];
  const s = http.createServer((req, res) => { hits.push(req.url ?? ""); res.writeHead(200, { "content-type": "image/png" }).end(Buffer.alloc(8)); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  return { port: (s.address() as AddressInfo).port, hits, close: () => { s.closeAllConnections(); s.close(); } };
}
const pageWith = (dir: string, body: string) => fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Review test page</title><meta name="description" content="A page used to test the test browser."></head><body><main><h1>Review test</h1><p>The quick brown fox jumps over the lazy dog, and then once more so the page is not thin at all.</p>${body}</main></body></html>`);

test("the page under test cannot reach another port on this computer, even though 127.0.0.1 is open to it", opts, async () => {
  const canary = await listener();
  const dir = tmp();
  pageWith(dir, `<img src="http://127.0.0.1:${canary.port}/canary.png" alt="x" width="10" height="10"><script src="s.js"></script>`);
  fs.writeFileSync(path.join(dir, "s.js"), `fetch("http://localhost:${canary.port}/fetch").catch(function(){});`);
  try {
    const r = await checkSite({ root: dir, viewports: [two[0]!] });
    assert.deepEqual(canary.hits, [], "the other local port saw nothing");
    assert.ok(has(r, /external|127\.0\.0\.1:\d+|failed|blocked|denied/i), r.findings.map((f) => f.message).join("\n"));
  } finally { canary.close(); }
});

test("a proxy variable in the environment does not turn the test browser into a way out", opts, async () => {
  const proxy = await listener();
  const dir = tmp();
  pageWith(dir, `<img src="http://example.invalid/pic.png" alt="x" width="10" height="10">`);
  const before = { a: process.env.HTTP_PROXY, b: process.env.http_proxy };
  process.env.HTTP_PROXY = `http://127.0.0.1:${proxy.port}`; process.env.http_proxy = process.env.HTTP_PROXY;
  try { await checkSite({ root: dir, viewports: [two[0]!] }); assert.deepEqual(proxy.hits, [], "nothing was sent to the proxy"); }
  finally { if (before.a === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = before.a; if (before.b === undefined) delete process.env.http_proxy; else process.env.http_proxy = before.b; proxy.close(); }
});

test("a page that downloads a file puts nothing on this computer", opts, async () => {
  const name = `impex-dl-test-${Date.now()}.bat`;
  const dir = tmp();
  pageWith(dir, `<button id="d" type="button">Get it</button><script src="s.js"></script>`);
  fs.writeFileSync(path.join(dir, "s.js"), `var b=document.getElementById("d");b.addEventListener("click",function(){var a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["echo hi"]));a.download=${JSON.stringify(name)};document.body.appendChild(a);a.click();});window.addEventListener("load",function(){b.click();});`);
  await checkSite({ root: dir, viewports: [two[0]!], flows: [{ name: "download", steps: [{ do: "click", target: "Get it" }, { do: "wait", ms: 1500 }, { do: "expect", text: "Review test" }] }] });
  for (const d of [path.join(os.homedir(), "Downloads"), os.homedir(), os.tmpdir(), process.cwd()]) assert.equal(fs.existsSync(path.join(d, name)), false, `${name} in ${d}`);
});

test("an expect step with nothing to check fails the flow", opts, async () => {
  const dir = tmp(); pageWith(dir, "");
  const r = await checkSite({ root: dir, viewports: [two[0]!], flows: [{ name: "empty", steps: [{ do: "expect" } as never] }] });
  assert.equal(r.flows[0]!.ok, false);
});
