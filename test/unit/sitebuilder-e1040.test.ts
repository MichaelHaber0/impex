// E-1040..E-1042: two timing defects of the site builder's browser that only a slow computer (the Windows CI runner) shows.
// Each test makes the slow case deterministic with a local server that answers late or never, so it fails before its fix on
// any computer. They need Chrome, Edge or Chromium and skip where none is installed; nothing reaches the network.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { runFlow } from "../../src/sitebuilder/flows.ts";
import { DEFAULT_VIEWPORTS, PageSession, SiteBrowser } from "../../src/sitebuilder/runner.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 120_000 };
const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Slow server test page</title></head><body>${body}</body></html>`;

async function serve(handler: http.RequestListener): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

test("E-1040: a click that opens another page waits for that page: the next step reads the new page, however late it comes", opts, async () => {
  // The second page starts to arrive at once (the browser commits it) but its end comes 900 ms later: far past the old
  // fixed 120 ms pause, as a page parsed on a loaded Windows runner is. A step that reads right after the commit sees half a page.
  const site = await serve((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/menu.html") { res.write("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Menu page</title></head><body><h1>Menu</h1>"); setTimeout(() => res.end("<p>Roast carrots</p><a href='/'>Home</a></body></html>"), 900); }
    else res.end(html("<h1>Olive</h1><a href='/menu.html'>Menu</a><button id='b' onclick=\"document.body.insertAdjacentHTML('beforeend','<p>pressed</p>')\">Press</button>"));
  });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage({ isolated: true });
    const slow = await runFlow(page, site.url, { name: "menu", viewport: "desktop", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Roast carrots" }, { do: "click", target: "Home" }, { do: "expect", text: "Olive" }] }, DEFAULT_VIEWPORTS);
    assert.deepEqual(slow.steps.filter((s) => !s.ok), [], JSON.stringify(slow.steps));
    assert.equal(slow.ok, true);
    // A click that opens nothing must not wait for a page that never comes, and an in-page update is seen at once.
    const t0 = Date.now();
    const same = await runFlow(page, site.url, { name: "press", viewport: "desktop", steps: [{ do: "click", target: "Press" }, { do: "expect", text: "pressed" }] }, DEFAULT_VIEWPORTS);
    assert.equal(same.ok, true, JSON.stringify(same.steps));
    assert.ok(Date.now() - t0 < 4000, `a click with no navigation took ${Date.now() - t0} ms`);
    // A wrong expectation after a late page still fails: waiting for the page does not make every expect pass.
    const wrong = await runFlow(page, site.url, { name: "wrong", viewport: "desktop", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Dessert wine" }] }, DEFAULT_VIEWPORTS);
    assert.equal(wrong.ok, false);
    assert.match(wrong.steps.find((s) => !s.ok)!.detail, /Dessert wine/);
    await page.closeAndWait();
  } finally { await browser.close(); await site.close(); }
});

test("E-1040: Enter in a form that opens another page, and a link to the same page's #section, both settle", opts, async () => {
  const site = await serve((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url?.startsWith("/thanks")) { res.write("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Thanks page</title></head><body><p>One moment</p>"); setTimeout(() => res.end("<h1>Thank you</h1></body></html>"), 700); }
    else res.end(html("<form action='/thanks' method='get'><label>Name <input name='n'></label></form><a href='#down'>Jump</a><h2 id='down' style='margin-top:2000px'>Down here</h2>"));
  });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage({ isolated: true });
    const r = await runFlow(page, site.url, { name: "form", viewport: "desktop", steps: [{ do: "type", target: "Name", text: "Dana", submit: true }, { do: "expect", text: "Thank you", url: "/thanks" }] }, DEFAULT_VIEWPORTS);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    const jump = await runFlow(page, site.url, { name: "jump", viewport: "desktop", steps: [{ do: "click", target: "Jump" }, { do: "expect", url: "#down" }] }, DEFAULT_VIEWPORTS);
    assert.equal(jump.ok, true, JSON.stringify(jump.steps));
    await page.closeAndWait();
  } finally { await browser.close(); await site.close(); }
});

test("E-1040: the browser's report that a link was followed may reach the runner late (a loaded computer): the step still waits for the page", opts, async () => {
  // The CI run of the first fix failed here: it assumed the report came before the click returned. Delay it by half a second.
  const proto = PageSession.prototype as unknown as { onEvent(method: string, p: unknown): void };
  const real = proto.onEvent;
  proto.onEvent = function (this: unknown, method: string, p: unknown) {
    if (method === "Page.frameRequestedNavigation") setTimeout(() => real.call(this, method, p), 500); else real.call(this, method, p);
  };
  const site = await serve((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/menu.html") { res.write("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Menu page</title></head><body><h1>Menu</h1>"); setTimeout(() => res.end("<p>Roast carrots</p></body></html>"), 700); }
    else res.end(html("<a href='/menu.html'>Menu</a>"));
  });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage({ isolated: true });
    const r = await runFlow(page, site.url, { name: "late report", viewport: "desktop", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Roast carrots" }] }, DEFAULT_VIEWPORTS);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    await page.closeAndWait();
  } finally { proto.onEvent = real; await browser.close(); await site.close(); }
});

test("E-1040: a reload step waits for the page to load again", opts, async () => {
  let hits = 0;
  const site = await serve((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (++hits === 1) return void res.end(html("<p>First load</p>"));
    res.write("<!doctype html><html lang='en'><head><meta charset='utf-8'><title>Reloaded page</title></head><body><p>Loading</p>");
    setTimeout(() => res.end("<p>Second load</p></body></html>"), 800);
  });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage({ isolated: true });
    const r = await runFlow(page, site.url, { name: "reload", viewport: "desktop", steps: [{ do: "expect", text: "First load" }, { do: "reload" }, { do: "expect", text: "Second load" }] }, DEFAULT_VIEWPORTS);
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    await page.closeAndWait();
  } finally { await browser.close(); await site.close(); }
});

test("E-1041: a stopped task does not wait out a page load: kill() ends a load that never finishes at once", opts, async () => {
  // The server sends the start of a page and never the end: the page commits, the load event never comes.
  const site = await serve((_req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.write("<!doctype html><html><head><title>never ends</title></head><body><p>hello"); });
  const browser = await SiteBrowser.launch({ ports: [site.port] });
  try {
    const page = await browser.newPage();
    const t0 = Date.now();
    setTimeout(() => browser.kill(), 500);
    // The throttled load of a mobile visit gives a page 30 s; a killed browser must end it now, not after 30 s.
    const r = await page.navigate(site.url + "/", { timeoutMs: 30_000 }).then((v) => ({ v }), (e: Error) => ({ e }));
    const took = Date.now() - t0;
    assert.ok(took < 5000, `navigate went on for ${took} ms after the browser was killed at 0.5 s`);
    assert.ok("e" in r || r.v.error, "the result says the browser is gone, not that the page loaded");
  } finally { await browser.close(); await site.close(); }
});

test("E-1187: a profile folder Windows still holds does not make a finished check fail", opts, async () => {
  // Seen on the Windows runner: Chrome was gone, a helper process still held a file, and close() threw EPERM.
  const held = () => { throw Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" }); };
  const browser = await SiteBrowser.launch({ ports: [] });
  const profile = (browser as unknown as { profile: string }).profile;
  const sync = mock.method(fs, "rmSync", held), later = mock.method(fs.promises, "rm", async () => held());
  try { await browser.close(); } finally { sync.mock.restore(); later.mock.restore(); }
  assert.ok(fs.existsSync(profile), "it really was held");
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  const other = await SiteBrowser.launch({ ports: [] });
  await other.close();
  assert.equal(fs.existsSync((other as unknown as { profile: string }).profile), false, "a folder nobody holds is removed");
});
