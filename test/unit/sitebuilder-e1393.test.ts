// E-1393: on Windows a browser that has just started can hold its first request back for 20 s and more (measured on a GitHub
// Windows runner: requestWillBeSent after 8 ms, handed to the network after 18.7 to 23 s, the server not asked before that).
// The check called that "the page did not finish loading" and failed a good site. The delay is made here by holding back the
// browser's own "a request is waiting" event, which keeps the request inside the browser exactly as the real one does.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { DEFAULT_VIEWPORTS, PageSession, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { bistro } from "../fixtures/site-specs.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };

async function serve(handler: http.RequestListener): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

/** The first request of the browser leaves it only after `ms`. Returns the undo. */
function holdFirstRequest(ms: number): () => void {
  const proto = PageSession.prototype as unknown as { onEvent(method: string, p: unknown): void };
  const real = proto.onEvent;
  let first = true;
  proto.onEvent = function (this: unknown, method: string, p: unknown) {
    if (method === "Fetch.requestPaused" && first) { first = false; setTimeout(() => real.call(this, method, p), ms); } else real.call(this, method, p);
  };
  return () => { proto.onEvent = real; };
}

test("E-1393: time the browser itself needs before it asks for the page is not the page's time", opts, async () => {
  const site = await serve((_req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end("<!doctype html><title>Quick</title><h1>Quick page</h1>"); });
  const undo = holdFirstRequest(4000);
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage();
    const r = await page.navigate(`${site.url}/`, { timeoutMs: 2000 });
    assert.equal(r.error, undefined);
    assert.equal(r.status, 200);
    assert.ok(r.loadMs < 2000, `the page's own load is reported, not the browser's start: ${r.loadMs} ms`);
  } finally { undo(); await browser.close(); await site.close(); }
});

test("E-1393: a page that really never finishes still fails at its limit, and the message names what it waits for", opts, async () => {
  const site = await serve((req, res) => {
    if (req.url === "/stuck.js") return; // asked for and never answered
    res.setHeader("content-type", "text/html; charset=utf-8"); res.end(`<!doctype html><title>Page</title><h1>Page</h1>${req.url === "/ready" ? "" : "<script src='/stuck.js'></script>"}`);
  });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage();
    // The browser has started, and so has its network: "about:blank" asks for nothing, so the first answer of a busy Windows
    // computer took more than the page's 2 s right after its start (GitHub runner, 2026-12-23) and the script was never reached.
    assert.equal((await page.navigate(`${site.url}/ready`, { timeoutMs: 60_000 })).error, undefined);
    const t0 = Date.now();
    const r = await page.navigate(`${site.url}/`, { timeoutMs: 5000 });
    assert.match(r.error ?? "", /did not finish loading in time.*\/stuck\.js/);
    assert.ok(Date.now() - t0 < 20_000, `it took ${Date.now() - t0} ms`);
  } finally { await browser.close(); await site.close(); }
});

test("E-1393: a slow browser start is not measured as the site's speed on a phone", opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-start-"));
  const out = renderSite(bistro(), { now: new Date("2026-12-22T12:00:00Z") });
  for (const [f, c] of [...out.files, ...out.starters]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  const undo = holdFirstRequest(12_000);
  try {
    const r = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile"), pages: ["index.html"], a11yTree: false });
    const lcp = r.pages[0]?.load?.mobileLcpMs ?? 0;
    assert.ok(lcp > 0 && lcp < 12_000, `the main content appeared after ${lcp} ms`);
    assert.deepEqual(r.findings.filter((f) => f.id === "page-incomplete" || f.id === "page-load"), []);
  } finally { undo(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
