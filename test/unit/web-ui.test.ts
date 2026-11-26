// The app in a real browser (2026-11-26): every button that opens a page opens it, nothing on the page throws, and
// the pages Michael asked for are one click away. Unit tests that never load the page cannot see a dead button.
import { test } from "node:test";
import assert from "node:assert/strict";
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
