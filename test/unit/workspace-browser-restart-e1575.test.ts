// E-1575, E-1576: a long goal that browses the web goes on after IMPEX was killed or its browser was closed. Found by trying it: the browser
// of a killed IMPEX runs on, and Chrome starts no second one on its profile, so every later page of that project failed with "The browser
// exited while starting." until the computer was restarted. And a page read after its browser was closed (five idle minutes, another
// project's turn, a restart) came back empty, without a word. A real headless Chrome, local pages, a real SIGKILL.
// Skipped where no Chrome/Edge/Chromium is installed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { Cdp, findChrome } from "../../src/browser/internal.ts";
import { browserTools } from "../../src/workspace/browser-tools.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { WorkspaceStore, type Workspace } from "../../src/workspace/store.ts";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome, Edge or Chromium on this computer";
const src = (f: string) => new URL(`../../src/${f}`, import.meta.url).href;
const closers: Array<() => Promise<void> | void> = [];
after(async () => { for (const c of closers.reverse()) await c(); });

const hits: string[] = [];
const PAGES: Record<string, string> = {
  "/prices": `<title>Prices</title><h1>Prices</h1><p>From $12 a month</p><a href="/order">Order now</a>`,
  "/order": `<title>Order</title><h1>Order 1 taken</h1>`,
  "/blank": `<title>Blank</title>`,
};
async function site(): Promise<number> {
  const s = http.createServer((req, res) => { if (req.url !== "/favicon.ico") hits.push(req.url!); res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html>${PAGES[req.url!] ?? ""}`); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  closers.push(() => { s.closeAllConnections(); s.close(); });
  return (s.address() as AddressInfo).port;
}
const port = await site();
const url = (p: string) => `http://127.0.0.1:${port}/${p}`;

function project(): { root: string; ws: Workspace } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-browser-restart-"));
  closers.unshift(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })); // last of all
  return { root, ws: new WorkspaceStore({ root }).forTenant("owner").create({ title: "Compare prices" }) };
}
/** IMPEX's browser tools as one process of it has them. */
function impex(root: string, o: { idleMs?: number } = {}) {
  const browsers = new WorkspaceBrowsers({ chrome: chrome!, maxLive: 1, policy: { localPorts: [port] }, ...o });
  closers.push(() => browsers.closeAll());
  const tools = browserTools({ store: new WorkspaceStore({ root }), tenant: "owner", browsers });
  return { browsers, use: async (name: string, input: Record<string, unknown>): Promise<string> => {
    const r = await tools.find((t) => t.name === name)!.run(input, { signal: new AbortController().signal } as never);
    return typeof r === "string" ? r : r.text;
  } };
}
/** Another process opens a page in the project's browser and is killed there; resolves once it is dead. */
async function killedWhileBrowsing(root: string, id: string): Promise<void> {
  const script = `import { WorkspaceBrowsers } from ${JSON.stringify(src("workspace/browser.ts"))}; import { WorkspaceStore } from ${JSON.stringify(src("workspace/store.ts"))};
const ws = new WorkspaceStore({ root: ${JSON.stringify(root)} }).forTenant("owner").get(${JSON.stringify(id)});
const b = new WorkspaceBrowsers({ chrome: ${JSON.stringify(chrome)}, maxLive: 1, policy: { localPorts: [${port}] } });
const r = await b.navigate(ws, ${JSON.stringify(url("prices"))}); await b.snapshot(ws); console.log(r.ok ? "open" : r.detail); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"], cwd: path.dirname(fileURLToPath(import.meta.url)) });
  const said = await new Promise<string>((ok) => { child.stdout.once("data", (d) => ok(String(d).trim())); child.once("exit", () => ok("ended")); });
  assert.equal(said, "open");
  const gone = new Promise((ok) => child.once("exit", ok));
  child.kill("SIGKILL");
  await gone;
}
const profileOf = (ws: Workspace) => path.join(ws.dir, "browser-profile");
/** The browser that listens at the address in the project's profile, if one does. */
async function answering(ws: Workspace): Promise<boolean> {
  try {
    const [p, at] = fs.readFileSync(path.join(profileOf(ws), "DevToolsActivePort"), "utf8").split(/\r?\n/);
    const c = await Cdp.open(`ws://127.0.0.1:${p}${at}`, 2000);
    c.close();
    return true;
  } catch { return false; }
}

test("E-1575: after IMPEX was killed, its project opens pages again, and nothing of the old browser stays", { skip, timeout: 120_000 }, async () => {
  const { root, ws } = project();
  await killedWhileBrowsing(root, ws.id);
  // On Windows it ends with IMPEX: Node starts a program there in a job that closes with it. Everything after this holds there too.
  if (process.platform !== "win32") assert.equal(await answering(ws), true, "the killed IMPEX left its browser running");
  const next = impex(root);
  // What the goal does next: it reads the page it had open.
  const read = await next.use("web_read", { workspace: ws.id, what: "text" });
  assert.match(read, /opened again/);
  assert.match(read, /From \$12 a month/);
  assert.match(await next.use("web_go", { workspace: ws.id, url: url("order") }), /Order 1 taken/);
  await next.browsers.closeAll();
  assert.equal(await answering(ws), false);
});

test("E-1575: IMPEX closes what a killed one left running when it starts, but never a browser another IMPEX works with", { skip, timeout: 120_000 }, async () => {
  const { root, ws } = project();
  await killedWhileBrowsing(root, ws.id);
  const next = impex(root);
  await next.browsers.closeLeftovers(path.join(root, "owner"));
  assert.equal(await answering(ws), false, "closed without anybody using the project");
  assert.match(await next.use("web_go", { workspace: ws.id, url: url("prices") }), /From \$12/);

  const other = impex(root);
  await other.browsers.closeLeftovers(path.join(root, "owner"));
  await assert.rejects(other.use("web_go", { workspace: ws.id, url: url("order") }), /Another IMPEX on this computer is using this workspace's browser/);
  assert.match(await next.use("web_read", { workspace: ws.id, what: "text" }), /^Prices/, "the first one's page is as it was");
});

test("E-1575: the lock of a browser that was cut off under another computer name does not keep the project's browser shut", { skip: skip || (process.platform === "win32" ? "Chrome on Windows has no such lock" : false), timeout: 60_000 }, async () => {
  const { root, ws } = project();
  fs.mkdirSync(profileOf(ws), { recursive: true });
  fs.symlinkSync("the-name-before-12345", path.join(profileOf(ws), "SingletonLock")); // a container that was made anew, a Mac on another network
  assert.match(await impex(root).use("web_go", { workspace: ws.id, url: url("prices") }), /From \$12/);
});

test("E-1576: a page whose browser was closed in between is opened again to be read; what an action led to is not", { skip, timeout: 120_000 }, async () => {
  const { root, ws } = project();
  const it = impex(root, { idleMs: -1 }); // idle at once
  const id = { workspace: ws.id };
  await assert.rejects(it.use("web_read", { ...id, what: "page" }), /No page is open in this workspace's browser.*web_go/s);
  const first = await it.use("web_go", { ...id, url: url("prices") });
  await it.browsers.closeIdle();
  assert.equal(it.browsers.liveCount(), 0);

  // Its controls are gone with it: nothing is clicked, and it says how to go on.
  const ref = /\[(e\d+)\] link "Order now"/.exec(first)![1]!;
  await assert.rejects(it.use("web_act", { ...id, action: "click", ref }), new RegExp(`Nothing was done: the browser was closed.*Open ${url("prices").replaceAll(".", "\\.")} again with web_go`, "s"));
  assert.match(await it.use("web_read", { ...id, what: "page" }), /^The browser had been closed, so the page was opened again\. Current page:\n[^\n]*Prices[^\n]*\n# Prices/);
  assert.doesNotMatch(await it.use("web_read", { ...id, what: "page" }), /opened again/, "said once");
  await it.browsers.closeIdle();
  assert.match(await it.use("web_go", { ...id, url: "reload" }), /opened again\.\n[^\n]*Prices/);

  // "Order now" was clicked: the page it led to is never opened again by IMPEX itself.
  hits.length = 0;
  assert.match(await it.use("web_act", { ...id, action: "click", ref }), /Order 1 taken/);
  await it.browsers.closeIdle();
  await assert.rejects(it.use("web_read", { ...id, what: "text" }), /No page is open/);
  assert.deepEqual(hits, ["/order"], "ordered once");

  await it.use("web_go", { ...id, url: url("blank") });
  assert.equal(await it.use("web_read", { ...id, what: "text" }), "(this page shows no text)");
});
