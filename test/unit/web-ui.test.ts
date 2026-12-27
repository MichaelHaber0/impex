// The app in a real browser (2026-11-26): every button that opens a page opens it, nothing on the page throws, and
// the pages Michael asked for are one click away. Unit tests that never load the page cannot see a dead button.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { checkUi, uiReport } from "../../src/http/ui-check.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";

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

test("E-125: a job's report shown in an open chat says which job it is from, and \"Answer\" goes to that job's own chat", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const ta = testApp({ gemini: [{ reply: "One import in app.ts is unused." }, { reply: "Removed it." }] });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`localStorage.getItem("impex.inbox") !== null`, "the window's first look at the inbox");
  ta.app.schedule.add({ objective: "Tell me what to clean up", at: Date.now() - 1000, repeat: "none" });
  assert.equal(await runDueJobs(ta.app, ta.app.schedule, { signal: new AbortController().signal, deliver: async () => {} }), 1);
  assert.equal(await page.until(`document.querySelector("#msgs .msg.it .tag")?.textContent`, "the report's label"), "Scheduled: Tell me what to clean up");
  // Typed in the open chat, "remove it" would reach a conversation that has never heard of the import.
  await page.until(`(() => { const b = [...document.querySelectorAll("#msgs .msg.it button")].find((x) => x.textContent === "Answer"); b?.click(); return Boolean(b); })()`, "the Answer button");
  await page.until(`(() => { const list = document.querySelector(".sc-list"), box = document.querySelector(".sc-form textarea");
    if (!list?.innerText.includes("One import in app.ts is unused.")) return false;
    box.value = "Remove it"; box.form.requestSubmit(); return true; })()`, "the job's own chat");
  await page.until(`document.querySelector(".sc-list").innerText.includes("Removed it.")`, "the reply in the job's own chat");
  assert.deepEqual(ta.gemini.calls.at(-1)?.messages.slice(1).map((m) => m.text), ["One import in app.ts is unused.", "Remove it"]);
});

test("GitHub 325: the window says that a conversation's file is damaged, when it is opened and when the window starts on it", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const { app } = testApp({ gemini: [], groq: [] });
  const file = path.join(app.config.dataDir, "sessions", "trip.json"), whole = JSON.stringify({ id: "trip", title: "Boat trip", updatedAt: "2026-12-26T00:00:00Z", messages: [{ role: "user", text: "the green boat" }] });
  fs.writeFileSync(file, whole);
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.querySelector("#chats .chat-link")?.textContent === "Boat trip"`, "it is in the list");
  fs.writeFileSync(file, whole.slice(0, 60));
  const told = `document.getElementById("toasts").innerText.includes("The saved file of this conversation is damaged")`;
  await page.until(`(document.querySelector("#chats .chat-link").click(), true)`, "he opens it");
  await page.until(told, "told when he opens it");
  await page.until(`(localStorage.setItem("impex.session", "trip"), location.reload(), true)`, "the window starts on it");
  await page.until(`document.readyState === "complete" && localStorage.getItem("impex.session") === null && ${told}`, "told when the window starts on it");
});
