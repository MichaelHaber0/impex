// E-739: the automatic crawl and the accessibility-tree check, in a real headless browser. They need Chrome, Edge or
// Chromium and skip where none is installed; the browser can open only the preview on 127.0.0.1 (no network).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { bistro, todoApp, TODO_JS } from "../fixtures/site-specs.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 180_000 };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-crawl-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const NOW = new Date("2026-12-13T12:00:00Z");
function put(dir: string, files: Map<string, string>) { for (const [f, c] of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } }
const two = DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile" || v.name === "desktop");
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");
const doc = (title: string, body: string, scripts = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | crawl test site</title><meta name="description" content="A page for the crawl tests of the site checker."><link rel="stylesheet" href="s.css"></head><body><a class="skip" href="#main">Skip to content</a><header><nav aria-label="Main"><a href="index.html">Home</a> <a href="second.html">Second</a></nav></header><main id="main"><h1>${title}</h1><p>The quick brown fox jumps over the lazy dog, and then once more so the page is not thin at all.</p>${body}</main><footer><p>Footer text</p></footer>${scripts}</body></html>`;
const CSS = `body{font:16px/1.5 sans-serif;margin:0;padding:16px;color:#111;background:#fff}button,a{display:inline-block;min-height:44px;min-width:44px;padding:8px;margin:4px}.skip{position:absolute;top:-4rem}.skip:focus{top:0}`;
const ids = (r: { findings: Array<{ id: string }> }) => r.findings.map((f) => f.id);
const find = (r: { findings: Array<{ id: string; message: string; severity: string; viewport?: string | undefined }> }, id: string, re: RegExp) => r.findings.filter((f) => f.id === id && re.test(f.message));

test("E-739: the crawl clicks every safe control at mobile and desktop and finds a dead button, a throwing button and a dead link", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<button type="button" id="dead">Do nothing</button>
<button type="button" id="boom">Explode</button>
<button type="button" id="toggle" aria-expanded="false" aria-controls="panel">Toggle</button><div id="panel" hidden>Panel</div>
<div id="zone"><button type="button" id="quiet">Quiet</button></div>
<details><summary>More</summary><p>Hidden text</p></details>
<form id="f" action="index.html"><label for="q">Name</label><input id="q" name="q"><button type="submit">Send</button></form>
<a href="https://example.invalid/">Elsewhere</a> <span id="slot"></span>`, `<script src="a.js"></script>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", `<p>Only reachable through a link.</p><button type="button" id="dead2">Also nothing</button>`));
  fs.writeFileSync(path.join(dir, "a.js"), `document.getElementById("boom").addEventListener("click", function () { null.x; });
document.getElementById("toggle").addEventListener("click", function (e) { var b = e.currentTarget, open = b.getAttribute("aria-expanded") !== "true"; b.setAttribute("aria-expanded", String(open)); document.getElementById("panel").hidden = !open; });
document.getElementById("f").addEventListener("submit", function (e) { e.preventDefault(); null.submitted; });
// A link made by the script (no file check sees it) to a page that does not exist.
var a = document.createElement("a"); a.href = "missing.html"; a.textContent = "Old offers"; document.getElementById("slot").appendChild(a);
// A delegated handler around the Quiet button that ignores it: not a dead button, but no visible response.
document.getElementById("zone").addEventListener("click", function (e) { if (e.target && e.target.id === "never") alert(1); });`);
  const r = await checkSite({ root: dir, viewports: two, a11yTree: false });
  assert.ok(r.crawl?.ran, "the crawl ran");
  assert.deepEqual(r.crawl!.viewports, ["mobile 360", "desktop 1280"]);
  assert.ok(r.crawl!.pages.includes("second.html"), r.crawl!.pages.join(","));
  assert.ok(r.crawl!.clicks >= 8, `clicks: ${r.crawl!.clicks}`);
  const dead = find(r, "dead-button", /Do nothing/);
  assert.deepEqual(dead.map((f) => f.viewport).sort(), ["desktop 1280", "mobile 360"], "found at both widths");
  assert.equal(dead[0]!.severity, "major");
  assert.ok(find(r, "dead-button", /Also nothing/).length, "a dead button on a page reached through a link");
  assert.ok(find(r, "crawl-js-error", /Explode/).length, ids(r).join(","));
  assert.ok(r.findings.some((f) => f.id === "dead-link" && /missing\.html/.test(f.message)), "the script-made dead link");
  assert.equal(find(r, "dead-button", /Toggle|More|Quiet/).length, 0, "working controls and a delegated handler are not dead");
  assert.ok(find(r, "button-no-response", /Quiet/).length, "a click with only a page-wide handler and no response is a minor note");
  assert.equal(find(r, "crawl-js-error", /Send/).length, 0, "form submit buttons are not clicked");
  assert.equal(r.ok, false);
  const md = fs.existsSync(dir) ? (await import("../../src/sitebuilder/check.ts")).reportMarkdown(r) : "";
  assert.match(md, /## Automatic crawl/);
});

test("E-739: the crawl is bounded: past its click limit it says what it left out, and the check is not complete", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<button type="button" id="a">One</button><button type="button" id="b">Two</button><button type="button" id="c">Three</button>`, `<script src="a.js"></script>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", ""));
  fs.writeFileSync(path.join(dir, "a.js"), `document.querySelectorAll("button").forEach(function (b) { b.addEventListener("click", function () { b.textContent += "!"; }); });`);
  const r = await checkSite({ root: dir, viewports: desktop, crawl: { maxClicksPerPage: 1 }, a11yTree: false });
  assert.ok(r.crawl!.limited.length, "the limit is reported");
  assert.ok(r.findings.some((f) => f.id === "crawl-limited"));
  assert.equal(r.complete, false);
});

test("E-739: a generated site and a working app pass the crawl and the accessibility tree with nothing major", opts, async () => {
  const dir = tmp(); const out = renderSite(bistro(), { now: NOW }); put(dir, out.files); put(dir, out.starters);
  const r = await checkSite({ root: dir, viewports: two, kind: "restaurant" });
  assert.ok(r.crawl!.clicks > 0 && r.crawl!.pages.length >= 3, JSON.stringify(r.crawl));
  assert.deepEqual(r.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => `${f.id} ${f.page} ${f.viewport}: ${f.message}`), []);
  assert.deepEqual(r.a11yTree?.pages.sort(), ["contact.html", "index.html", "menu.html"]);
  const app = tmp(); const ao = renderSite(todoApp(), { now: NOW }); put(app, ao.files); put(app, ao.starters);
  fs.writeFileSync(path.join(app, "assets", "main.js"), TODO_JS);
  const ar = await checkSite({ root: app, viewports: two, spa: true, flows: [{ name: "add a task", steps: [{ do: "type", target: "New task", text: "Call Dana", submit: true }, { do: "expect", text: "Call Dana" }] }] });
  assert.deepEqual(ar.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => `${f.id}: ${f.message}`), []);
});

test("E-739: the accessibility tree shows what the source does not: script-made controls with no name, an unlabelled field, a picture with no text, focusable content inside aria-hidden", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  // No skip link on this page; everything wrong is made by the script, so the file checks cannot see it.
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<div id="slot"></div><div aria-hidden="true"><a href="second.html">Hidden but focusable</a></div>`, `<script src="a.js"></script>`).replace(`<a class="skip" href="#main">Skip to content</a>`, ""));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", ""));
  fs.writeFileSync(path.join(dir, "pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  fs.writeFileSync(path.join(dir, "a.js"), `var s = document.getElementById("slot");
var b = document.createElement("button"); b.type = "button"; b.className = "icon"; s.appendChild(b); b.addEventListener("click", function () { b.classList.toggle("on"); });
var i = document.createElement("input"); i.type = "text"; s.appendChild(i);
var im = document.createElement("img"); im.src = "pic.png"; im.width = 40; im.height = 40; s.appendChild(im);
for (var k = 0; k < 4; k++) { var a = document.createElement("a"); a.href = "second.html"; a.textContent = "Link " + k; s.appendChild(a); }`);
  const r = await checkSite({ root: dir, viewports: desktop, crawl: false });
  const got = new Set(ids(r));
  for (const id of ["ax-button-name", "ax-field-name", "ax-img-name", "ax-hidden-focusable", "ax-skip-link"]) assert.ok(got.has(id), `${id} in ${[...got].join(",")}`);
  for (const id of ["ax-button-name", "ax-field-name", "ax-img-name", "ax-hidden-focusable"]) assert.equal(r.findings.find((f) => f.id === id)!.severity, "major", id);
  assert.equal(r.findings.find((f) => f.id === "ax-skip-link")!.severity, "minor");
  assert.ok(r.findings.filter((f) => f.id.startsWith("ax-")).every((f) => f.fix.length > 10));
  assert.ok(r.findings.find((f) => f.id === "ax-field-name")!.where, "says where");
  assert.equal(r.ok, false);
  const md = (await import("../../src/sitebuilder/check.ts")).reportMarkdown(r);
  assert.match(md, /NOT a screen-reader pass/);
  assert.match(md, /does not establish WCAG conformance|not a WCAG conformance claim/i);
  assert.doesNotMatch(md, /WCAG (?:2\.\d )?(?:AA )?(?:compliant|conformant)\b/i);
});

test("E-739: a tab order that jumps back up the page is a warning, never a failure", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS + `.rev{display:flex;flex-direction:column-reverse}`);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<div class="rev"><a href="second.html">First in source</a><a href="second.html#x">Second in source</a><a href="second.html#y">Third in source</a></div>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", ""));
  const r = await checkSite({ root: dir, viewports: desktop, crawl: false });
  const f = r.findings.find((x) => x.id === "ax-tab-order");
  assert.ok(f, ids(r).join(","));
  assert.equal(f.severity, "minor");
});

test("E-739 screen-reader readout: the page is read out in reading order the way a screen reader announces it, and vague or repeated link names are found", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<header><nav aria-label="Main"><a href="index.html">Home</a> <a href="second.html">Menu</a></nav></header><main><h1>Welcome to Olive</h1><p>Fresh bread daily.</p><h2>Our bakes</h2><ul><li>Rye <a href="second.html#rye">Read more</a></li><li>Spelt <a href="second.html#spelt">Read more</a></li></ul><p>For hours <a href="second.html">click here</a>.</p><form><label for="e">Email</label><input id="e" type="email" required><button type="submit">Join</button></form></main><footer><p>Olive Bakery</p></footer>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", `<main><h1>Second</h1><p id="rye">Rye</p><p id="spelt">Spelt</p></main>`));
  const r = await checkSite({ root: dir, viewports: desktop, crawl: false });
  const read = r.a11yTree?.readout ?? [];
  assert.ok(read.length > 8, read.join("\n"));
  const at = (re: RegExp) => read.findIndex((l) => re.test(l));
  // landmarks and headings are announced, in document order
  assert.ok(at(/navigation.*Main/i) >= 0 && at(/heading.*level 1.*Welcome to Olive/i) > at(/navigation.*Main/i), read.join("\n"));
  assert.ok(at(/heading.*level 2.*Our bakes/i) > at(/level 1/i));
  assert.ok(at(/link.*Menu/i) >= 0 && at(/edit|text field|textbox|email/i) > at(/Our bakes/i), read.join("\n"));
  assert.ok(at(/button.*Join/i) > at(/Email/i));
  assert.ok(at(/contentinfo|footer/i) > at(/Join/i), "the footer comes last");
  // links read out of context: two "Read more" that lead to different places, and "click here"
  const link = r.findings.find((f) => f.id === "ax-link-purpose");
  assert.ok(link, ids(r).join(","));
  assert.match(link.message, /Read more|click here/i);
  assert.equal(link.severity, "minor");
  const md = (await import("../../src/sitebuilder/check.ts")).reportMarkdown(r);
  assert.match(md, /Screen-reader style readout/);
  assert.match(md, /heading, level 1, Welcome to Olive|heading.*Welcome to Olive/);
  assert.match(md, /NOT a screen-reader pass/);
});

test("E-739 (review): the same page by two spellings is one place; 'Click here.' and 'Learn more →' are vague", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<header><nav aria-label="Main"><a href="index.html">Home</a> <a href="second.html">Contact</a></nav></header><main><h1>Olive</h1><p><a href="./">Home</a> and <a href="second.html#form">Contact</a></p></main><footer><p>Olive</p></footer>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", `<main><h1>Second</h1></main>`));
  const same = await checkSite({ root: dir, viewports: desktop, crawl: false });
  assert.equal(same.findings.find((f) => f.id === "ax-link-purpose"), undefined, "Home -> / and /index.html, Contact -> contact and contact#form are the same places");
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<header><nav aria-label="Main"><a href="second.html">Menu</a></nav></header><main><h1>Olive</h1><p>Hours: <a href="second.html">Click here.</a> Rye: <a href="second.html#r">Learn more →</a></p></main><footer><p>Olive</p></footer>`));
  const vague = await checkSite({ root: dir, viewports: desktop, crawl: false });
  const f = vague.findings.find((x) => x.id === "ax-link-purpose");
  assert.ok(f && /Click here|Learn more/i.test(f.message), f?.message);
});

test("slow-lcp: a small page that 'loads slowly' is a busy machine (minor); a heavy one is the site (major); a fast one is nothing", async () => {
  const { slowLcp } = await import("../../src/sitebuilder/check.ts");
  assert.equal(slowLcp(9100, 20_000)?.severity, "minor");
  assert.match(slowLcp(9100, 20_000)!.message, /busy checking machine/);
  assert.equal(slowLcp(6400, 2_500_000)?.severity, "major");
  assert.equal(slowLcp(3000, 2_500_000), undefined);
  assert.equal(slowLcp(5000, 0)?.severity, "major", "no byte count: not guessed away");
});

test("E-2048: a link whose request is lost once is asked again and is no dead link; one that never answers is", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<a href="third.html">Never answers</a>`, `<script src="a.js"></script>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", ""));
  fs.writeFileSync(path.join(dir, "third.html"), doc("Third", ""));
  // What a busy computer did on GitHub: the request ends without an answer, although the page is there.
  fs.writeFileSync(path.join(dir, "a.js"), `var real = window.fetch, lost = 0;
window.fetch = function (u, o) { u = String(u); return /third/.test(u) || (/second/.test(u) && lost++ === 0) ? Promise.reject(new TypeError("Failed to fetch")) : real(u, o); };`);
  const r = await checkSite({ root: dir, viewports: desktop, a11yTree: false });
  const dead = r.findings.filter((f) => f.id === "dead-link");
  assert.deepEqual(dead.map((f) => f.message.match(/goes to (\S+),/)![1]), ["third.html"]);
  assert.match(dead[0]!.message, /answers nothing/);
  assert.ok(r.crawl!.pages.includes("second.html"));
});

test("E-2172: a page that lost a request to the preview is opened again and has no fault; one whose file never comes has", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", "", `<script src="a.js"></script>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", `<p>${"We roast small batches of coffee twice a week. ".repeat(12)}</p>`));
  fs.writeFileSync(path.join(dir, "a.js"), `document.title = "Ready";`);
  // What a busy computer did on GitHub, with real sockets: the connection of the script ends without an answer while the page loads for the first time.
  const real = http.Server.prototype.emit;
  const check = async (lose: (load: number) => boolean) => {
    let loads = 0, lost = 0;
    http.Server.prototype.emit = function (this: http.Server, name: string | symbol, ...a: unknown[]) {
      const req = a[0] as http.IncomingMessage;
      if (name === "request" && req.url === "/") loads++;
      if (name === "request" && req.url === "/a.js" && lose(loads)) { lost++; req.socket.destroy(); return true; }
      return Reflect.apply(real, this, [name, ...a]) as boolean;
    } as typeof real;
    try { const r = await checkSite({ root: dir, viewports: desktop, a11yTree: false, crawl: false }); return { r, lost }; } finally { http.Server.prototype.emit = real; }
  };
  const faults = (r: Awaited<ReturnType<typeof checkSite>>) => r.findings.filter((f) => f.severity === "major" || f.severity === "blocker").map((f) => f.id);
  const once = await check((n) => n === 1);
  assert.ok(once.lost > 0, "a request was really lost");
  assert.deepEqual([once.r.ok, faults(once.r)], [true, []]);
  const never = await check(() => true);
  assert.equal(never.r.ok, false);
  assert.ok(faults(never.r).includes("request-failed"), faults(never.r).join());
});

test("E-2204: a flow that lost a request to the preview runs again in a fresh browser; one whose file never comes fails", opts, async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s.css"), CSS);
  fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<button id="b" type="button">Show the hours</button><p id="o"></p>`, `<script src="a.js"></script>`));
  fs.writeFileSync(path.join(dir, "second.html"), doc("Second", `<p>${"We roast small batches of coffee twice a week. ".repeat(12)}</p>`));
  fs.writeFileSync(path.join(dir, "a.js"), `document.getElementById("b").onclick = function () { document.getElementById("o").textContent = "Open from nine"; };`);
  const flow = { name: "hours", steps: [{ do: "goto", path: "/second.html" }, { do: "goto", path: "/index.html" }, { do: "click", target: "Show the hours" }, { do: "expect", text: "Open from nine" }] };
  const real = http.Server.prototype.emit;
  const check = async (lose: (run: number) => boolean) => {
    let runs = 0, lost = 0; // only the flow opens /index.html by that name
    http.Server.prototype.emit = function (this: http.Server, name: string | symbol, ...a: unknown[]) {
      const req = a[0] as http.IncomingMessage;
      if (name === "request" && req.url === "/index.html") runs++;
      if (name === "request" && req.url === "/a.js" && runs && lose(runs)) { lost++; req.socket.destroy(); return true; }
      return Reflect.apply(real, this, [name, ...a]) as boolean;
    } as typeof real;
    try { const r = await checkSite({ root: dir, viewports: desktop, a11yTree: false, crawl: false, flows: [flow as never] }); return { r, runs, lost }; } finally { http.Server.prototype.emit = real; }
  };
  const once = await check((n) => n === 1);
  assert.ok(once.lost > 0, "a request was really lost");
  assert.deepEqual([once.runs, once.r.flows.map((f) => f.ok), once.r.findings.filter((f) => f.severity === "major" || f.severity === "blocker").map((f) => f.id)], [2, [true], []]);
  const never = await check(() => true);
  assert.deepEqual([never.runs, never.r.flows.map((f) => f.ok), never.r.ok], [3, [false], false]);
  fs.writeFileSync(path.join(dir, "a.js"), "");
  const broken = await check(() => false);
  assert.deepEqual([broken.runs, broken.r.flows.map((f) => f.ok)], [1, [false]], "a fault of the site is not tried again");
});
