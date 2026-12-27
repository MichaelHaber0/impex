// E-1950, measured on 22 real pages on 2026-12-23: six of them gave IMPEX only part of their text (linear.app 39%, figma.com 63%), because it
// stands at opacity 0 until somebody scrolls to it; "the page does not say so" is then wrong. E-1951, found in the same measurement: a page that
// tells the browser to lay out only what is near the screen (vercel.com) came back with empty headings and links without names. Real headless
// Chrome, local pages only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { findChrome } from "../../src/browser/internal.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { browserTools } from "../../src/workspace/browser-tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome, Edge or Chromium on this computer";

/** The temporary folder goes with the test run's own (test/temp-sandbox.ts). */
async function onPage(html: string, then: (call: (name: string, input: Record<string, unknown>) => Promise<string>, url: string) => Promise<void>) {
  const s = http.createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Page</title>${html}`));
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port;
  const store = new WorkspaceStore({ root: fs.mkdtempSync(path.join(os.tmpdir(), "ws-reveal-")) });
  const browsers = new WorkspaceBrowsers({ chrome: chrome!, policy: { localPorts: [port] } });
  try {
    const ws = store.forTenant("owner").create({ title: "Reading" });
    const tools = browserTools({ store, tenant: "owner", browsers });
    await then(async (name, input) => {
      const out = await tools.find((t) => t.name === name)!.run({ workspace: ws.id, ...input }, { signal: new AbortController().signal, now: Date.now, fetch } as never);
      return typeof out === "string" ? out : out.text;
    }, `http://127.0.0.1:${port}/`);
  } finally { await browsers.closeAll(); s.closeAllConnections(); s.close(); }
}

const part = (i: number) => `Part ${i}: the plan with ${i} clients costs $${i}.00 a month.`;
const PARTS = Array.from({ length: 12 }, (_, i) => i + 1);
/** Where the page stands and how often it was scrolled, told by the page itself. */
const COUNT = `<p id="count">not counted</p><button onclick="count.textContent='scrolled '+n+' times, now at '+scrollY">Count</button><script>let n=0;addEventListener('scroll',()=>n++)</script>`;
const missing = (page: string) => PARTS.filter((i) => !page.includes(part(i)));
const refOf = (page: string, button: string) => page.match(new RegExp(`\\[(e\\d+)\\] button "${button}"`))?.[1];

test("E-1950: text that comes out when somebody scrolls to it is read, and the page stands where it stood", { skip, timeout: 120_000 }, async () => {
  // Three common ways: shown once it was in view; hidden again as soon as one scrolls back up (the usual setting of a much used library); and
  // "visibility: hidden" until then.
  const seenOnce = `const io=new IntersectionObserver((es)=>{for(const e of es)if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}});document.querySelectorAll('.r').forEach((x)=>io.observe(x))`;
  const byPlace = `const f=()=>document.querySelectorAll('.r').forEach((x)=>x.classList.toggle('in',scrollY+innerHeight>x.offsetTop+40));addEventListener('scroll',f);f()`;
  for (const [css, js] of [["opacity:0", seenOnce], ["opacity:0", byPlace], ["visibility:hidden;opacity:0", byPlace]] as const) {
    await onPage(`<style>.r{${css};height:600px;transition:opacity .4s}.r.in{opacity:1;visibility:visible}</style><h1>Plans</h1>${COUNT}
      ${PARTS.map((i) => `<section class="r"><h2>Plan ${i}</h2><p>${part(i)}</p><a href="/plan/${i}">Choose ${i}</a></section>`).join("")}<p style="opacity:0">Never on show: tell nobody.</p><script>${js}</script>`, async (call, url) => {
      const page = await call("web_go", { url });
      assert.deepEqual(missing(page), [], `${css}\n${page}`);
      assert.match(page, /\[e\d+\] link "Choose 12" -> \/plan\/12/);
      assert.ok(!page.includes("Never on show"), "what nobody can see is not read");
      const counted = await call("web_act", { action: "click", ref: refOf(page, "Count") });
      const times = Number(counted.match(/scrolled (\d+) times, now at 0\b/)?.[1]);
      assert.ok(times > 3, counted.slice(0, 300));
      assert.deepEqual(missing(counted), [], "also in the next look at the same page");
      // Once for a page: the next look does not walk through it again.
      const again = await call("web_act", { action: "click", ref: refOf(counted, "Count") });
      assert.ok(Number(again.match(/scrolled (\d+) times/)?.[1]) <= times + 2, again.slice(0, 300));
    });
  }
});

test("E-1950: a page that hides nothing further down is not scrolled", { skip, timeout: 120_000 }, async () => {
  await onPage(`<style>.r{height:600px}.menu{position:absolute;top:40px;visibility:hidden;opacity:0}</style>${COUNT}<div class="menu">${"A long menu that opens when the mouse is over it. ".repeat(20)}</div>
    ${PARTS.map((i) => `<section class="r"><p>${part(i)}</p></section>`).join("")}`, async (call, url) => {
    const page = await call("web_go", { url });
    assert.deepEqual(missing(page), []);
    assert.match(await call("web_act", { action: "click", ref: refOf(page, "Count") }), /scrolled 0 times, now at 0/);
  });
});

test("E-1951: what the browser has not laid out yet is read too: headings, link names, sentences, tables", { skip, timeout: 120_000 }, async () => {
  await onPage(`<style>section{content-visibility:auto;contain-intrinsic-size:auto 600px;height:600px}</style><h1>Plans</h1>${COUNT}
    ${PARTS.map((i) => `<section><h2>Plan <em>number ${i}</em></h2><p><span>Part ${i}:</span> the plan with <b>${i} clients</b> costs $${i}.00 a month.</p><a href="/plan/${i}"><span>Choose ${i}</span></a><table><tr><td>Fee ${i}</td><td>${i}%</td></tr></table></section>`).join("")}
    <details><summary>What does a card payment cost?</summary><p>It is 2.9%, and <a href="/fees">all fees</a> are on one page.</p></details>
    <div hidden="until-found"><h2>A closed answer</h2><p>Nobody has opened this one.</p></div>`, async (call, url) => {
    const page = await call("web_go", { url });
    assert.deepEqual(missing(page), [], page);
    for (const i of [1, 12]) {
      assert.ok(page.includes(`## Plan number ${i}\n`), page);
      assert.match(page, new RegExp(`link "Choose ${i}" -> /plan/${i}\\b`));
      assert.ok(page.includes(`table: Fee ${i} | ${i}%`), page);
    }
    // The answer to a question that opens with a click is read, and its sentence is whole.
    assert.ok(page.includes(`button "What does a card payment cost?"\nIt is 2.9%, and all fees are on one page.\n`), page);
    assert.match(page, /link "all fees" -> \/fees/);
    assert.ok(!/closed answer|Nobody has opened/.test(page), "what the page itself holds back stays out");
    const text = await call("web_read", { what: "text" });
    assert.deepEqual(missing(text.replace(/\s+/g, " ")), [], text);
    assert.ok(!/closed answer|Nobody has opened/.test(text), text);
    assert.match(await call("web_read", { what: "links" }), /Choose 12/);
    assert.match(await call("web_read", { what: "tables" }), /Fee 12[\s\S]*12%/);
    // Reading it changes nothing: it stands where it stood, and what is far from the screen is left to the browser again.
    const after = await call("web_act", { action: "click", ref: refOf(page, "Count") });
    assert.match(after, /scrolled 0 times, now at 0/);
  });
});

test("E-2328: when Chrome cannot reach IMPEX's own proxy for a moment, the page is asked for once more, and only then", { skip, timeout: 120_000 }, async () => {
  let hits = 0;
  const s = http.createServer((req, res) => { if (req.url === "/") hits++; res.writeHead(200, { "content-type": "text/html" }).end("<title>Page</title><p>Here it is.</p>"); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port, url = `http://127.0.0.1:${port}/`;
  const store = new WorkspaceStore({ root: fs.mkdtempSync(path.join(os.tmpdir(), "ws-proxy-")) });
  const browsers = new WorkspaceBrowsers({ chrome: chrome!, policy: { localPorts: [port] } });
  try {
    const ws = store.forTenant("owner").create({ title: "Reading" });
    const { page } = await browsers.open(ws), send = page.send.bind(page);
    const failing = (error: string, times: number) => { page.send = (async (method: string, ...rest: []) => method === "Page.navigate" && times-- > 0 ? { errorText: error } : send(method, ...rest)) as typeof page.send; };
    failing("net::ERR_PROXY_CONNECTION_FAILED", 1);
    assert.deepEqual(await browsers.navigate(ws, url), { ok: true, detail: `Opened ${url}.` });
    assert.equal(hits, 1);
    failing("net::ERR_PROXY_CONNECTION_FAILED", 2);
    assert.match((await browsers.navigate(ws, url)).detail, /did not load: net::ERR_PROXY/, "not a third time");
    failing("net::ERR_CONNECTION_RESET", 1);
    assert.match((await browsers.navigate(ws, url)).detail, /did not load: net::ERR_CONNECTION_RESET/, "a fault of the site is told at once");
    assert.equal(hits, 1);
  } finally { await browsers.closeAll(); s.closeAllConnections(); s.close(); }
});
