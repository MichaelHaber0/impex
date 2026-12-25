// E-1574, seen live: a goal opened three price pages in one turn. Read-only calls of a turn run side by side, and a project has one
// browser with one page: two calls came back "net::ERR_ABORTED", the third said it had opened one company's page and showed an empty
// one. The page of one address could as well have been handed over under the name of another. A real headless Chrome, local pages.
// Skipped where no Chrome/Edge/Chromium is installed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { findChrome } from "../../src/browser/internal.ts";
import { browserTools } from "../../src/workspace/browser-tools.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome, Edge or Chromium on this computer";
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

/** Pages that take a moment, each with its own name on it, and the tools of one user with one browser at a time. */
async function browsing() {
  const s = http.createServer((req, res) => { setTimeout(() => res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>${req.url}</title><h1>Prices of ${req.url?.slice(1)}</h1><button onclick="document.body.innerText = 'pressed'">${req.url === "/account" ? "Close account" : "Next"}</button>`), 120); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port, root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-side-by-side-"));
  roots.push(root);
  const store = new WorkspaceStore({ root }), browsers = new WorkspaceBrowsers({ chrome: chrome!, maxLive: 1, policy: { localPorts: [port] } });
  const tools = browserTools({ store, tenant: "owner", browsers });
  const use = async (name: string, input: Record<string, unknown>): Promise<string> => {
    const r = await tools.find((t) => t.name === name)!.run(input, { signal: new AbortController().signal } as never);
    return typeof r === "string" ? r : r.text;
  };
  return { store, browsers, use, url: (p: string) => `http://127.0.0.1:${port}/${p}`, close: async () => { await browsers.closeAll(); s.closeAllConnections(); s.close(); } };
}

test("E-1574: pages opened side by side each come back as their own", { skip, timeout: 120_000 }, async () => {
  const b = await browsing();
  try {
    const names = ["wave", "zoho", "ninja"];
    const pages = await Promise.all(names.map((n) => b.use("web_go", { url: b.url(n) })));
    names.forEach((n, i) => { assert.match(pages[i]!, new RegExp(`Opened [^\n]*/${n}\\.\n[^\n]*/${n}\n[\\s\\S]*Prices of ${n}`)); });
    assert.equal(b.browsers.liveCount(), 1);
    // The page read afterwards is the one opened last; a page that fails does not hold the next one up.
    const [bad, good, read] = await Promise.allSettled([b.use("web_go", { url: "ftp://nowhere.example/" }), b.use("web_go", { url: b.url("square") }), b.use("web_read", { what: "page" })]);
    assert.equal(bad!.status, "rejected");
    assert.match((good as PromiseFulfilledResult<string>).value, /Prices of square/);
    assert.match((read as PromiseFulfilledResult<string>).value, /Prices of square/);
  } finally { await b.close(); }
});

test("E-1574: two projects that browse at once do not close each other's browser in the middle", { skip, timeout: 120_000 }, async () => {
  const b = await browsing();
  try {
    const mine = b.store.forTenant("owner"), [one, two] = [mine.create({ title: "One" }), mine.create({ title: "Two" })];
    const go = (ws: string, n: string) => b.use("web_go", { workspace: ws, url: b.url(n) });
    const pages = await Promise.all([go(one!.id, "a1"), go(two!.id, "b1"), go(one!.id, "a2"), go(two!.id, "b2")]);
    ["a1", "b1", "a2", "b2"].forEach((n, i) => { assert.match(pages[i]!, new RegExp(`Prices of ${n}`)); });
    assert.equal(b.browsers.liveCount(), 1, "still one at a time");
  } finally { await b.close(); }
});

test("E-1574: a click that had to wait does nothing on a page that came in between", { skip, timeout: 120_000 }, async () => {
  const b = await browsing();
  try {
    const list = await b.use("web_go", { url: b.url("list") });
    const ref = /\[(e\d+)\] button "Next"/.exec(list)![1]!;
    // Another conversation opens a page in the same browser; the click was meant (and judged) for the page before it.
    const [other, click] = await Promise.allSettled([b.use("web_go", { url: b.url("account") }), b.use("web_act", { action: "click", ref })]);
    assert.equal(other!.status, "fulfilled");
    assert.match(String((click as PromiseRejectedResult).reason?.message), /Nothing was done: the page changed while this waited for its turn/);
    assert.match(await b.use("web_read", { what: "text" }), /Prices of account/, "nothing was pressed there");
  } finally { await b.close(); }
});
