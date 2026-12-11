// The app in a real browser (2026-11-26): every button that opens a page opens it, nothing on the page throws, and
// the pages Michael asked for are one click away. Unit tests that never load the page cannot see a dead button.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { checkUi, uiReport } from "../../src/http/ui-check.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "u".repeat(32);

test("the app in a browser: every page button opens its page, with no errors", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const r = await checkUi(`http://127.0.0.1:${srv.port}`, TOKEN);
  assert.ok(r.ok, uiReport(r));
  const views = r.checked.map((c) => c.split(":")[0]);
  // Michael's own asks: Settings and Connectors straight from the sidebar.
  for (const v of ["settings", "connections"]) assert.ok(views.includes(v), `no working sidebar button opens ${v}: ${uiReport(r)}`);
});

// E-170 (2026-12-09): the Windows CI flake "Scheduled / Connectors / Settings: clicking it does nothing" was the check
// clicking before app.js had run (its wait gave up after 6 s). A proxy in front of IMPEX serves app.js late or broken.
async function appBehindProxy(t: { after: (fn: () => void) => void }, appJs: (req: http.IncomingMessage, res: http.ServerResponse, forward: () => void) => void): Promise<string> {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  const proxy = http.createServer((req, res) => {
    const forward = () => {
      const up = http.request({ host: "127.0.0.1", port: srv.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
      req.pipe(up);
    };
    if (req.url?.startsWith("/app.js")) appJs(req, res, forward); else forward();
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", () => r()));
  t.after(() => { proxy.closeAllConnections(); proxy.close(); srv.close(); });
  return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
}

test("E-170: a slow first load (app.js 15 s late) is waited for, not reported as buttons that do nothing", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  let first = true; // a cold start: only the first load is slow
  const base = await appBehindProxy(t, (_req, _res, forward) => { if (first) { first = false; setTimeout(forward, 15_000); } else forward(); });
  const r = await checkUi(base, TOKEN);
  assert.ok(r.ok, uiReport(r));
});

test("E-170: an app whose script never finishes is reported as not starting, with its error, and nothing is clicked", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 120_000 }, async (t) => {
  const base = await appBehindProxy(t, (_req, res) => {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end('throw new Error("app.js broke while starting");');
  });
  const r = await checkUi(base, TOKEN, { timeoutMs: 4_000 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.checked, []);
  assert.match(r.problems.join("\n"), /did not finish starting within 4 s/);
  assert.match(r.problems.join("\n"), /app\.js broke while starting/);
  assert.doesNotMatch(r.problems.join("\n"), /does nothing/);
});
