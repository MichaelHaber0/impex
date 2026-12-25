// E-1793, seen in a live goal (docs/evals/live-goals-2026-12-22.md): Square's product page was "(this page shows no text)" each of the five times
// it was opened, although it shows ten screens of it, and Wave's pricing page once. Two causes. A wrapper without a box of its own (display:
// contents, everything in it floats or is fixed) was taken for hidden, and all that stands in it with it; a cookie bar lives in such a wrapper,
// so IMPEX was told to close the thing that covers a button and never shown it. And a page was read the moment it was loaded, when its own
// script still kept it hidden or had not written it yet. Real headless Chrome, local pages only.
import { test, after } from "node:test";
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
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

type Call = (name: string, input: Record<string, unknown>) => Promise<string>;
/** `slow`: addresses that answer only after a while. */
async function onPage(html: string, then: (call: Call, url: string) => Promise<void>, slow: Record<string, { body: string; ms: number }> = {}) {
  const s = http.createServer((req, res) => {
    const late = slow[req.url!];
    setTimeout(() => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(late?.body ?? `<!doctype html><title>Page</title>${html}`), late?.ms ?? 0);
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-hidden-"));
  roots.push(root);
  const store = new WorkspaceStore({ root });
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

test("E-1793: a wrapper without a box of its own hides nothing, and what is hidden stays out", { skip, timeout: 120_000 }, async () => {
  const words = {
    shown: ["In a wrapper that has no box", "A column that floats", "Stands at its own place", "Shown although its wrapper is not"],
    hidden: ["A closed drawer", "Not displayed", "Not to be seen", "Hidden with its wrapper", "Clipped away"],
  };
  await onPage(`
    <div style="display:contents"><div style="display:contents"><p>${words.shown[0]}</p><button>Contents button</button></div></div>
    <p>One line <span style="display:contents">with <b>such a word</b></span> in it</p>
    <div><div style="float:left">${words.shown[1]}<br><a href="/floating">Floating link</a></div></div>
    <div style="position:relative"><p style="position:absolute;top:300px">${words.shown[2]}</p></div>
    <div style="visibility:hidden">${words.hidden[3]}<p style="visibility:visible">${words.shown[3]}</p></div>
    <div style="height:0;overflow:hidden"><p>${words.hidden[0]}</p><button>Drawer button</button></div>
    <div style="display:none"><p>${words.hidden[1]}</p></div>
    <div style="opacity:0"><p>${words.hidden[2]}</p><button>Ghost button</button></div>
    <div style="width:0;overflow-x:hidden"><p>${words.hidden[4]}</p></div>`, async (call, url) => {
    const page = await call("web_go", { url });
    for (const w of words.shown) assert.ok(page.includes(w), `missing "${w}" in:\n${page}`);
    for (const w of words.hidden) assert.ok(!page.includes(w), `"${w}" is not on show:\n${page}`);
    assert.ok(page.split("\n").includes("One line with such a word in it"), page);
    assert.match(page, /\[e\d+\] button "Contents button"/);
    assert.match(page, /\[e\d+\] link "Floating link" -> \/floating/);
    assert.ok(!/Drawer button|Ghost button/.test(page), page);
  });
});

test("E-1793: the cookie bar that covers a button is on the page IMPEX is shown, so it can be closed", { skip, timeout: 120_000 }, async () => {
  await onPage(`<button id="go" style="position:fixed;left:20px;bottom:20px" onclick="document.title='Done';this.textContent='It worked'">Show the prices</button>
    <div id="bar"><div style="position:fixed;left:0;right:0;bottom:0;height:200px;background:#ccc">We use cookies <button onclick="document.getElementById('bar').remove()">Only what is needed</button></div></div>`, async (call, url) => {
    const page = await call("web_go", { url });
    const ref = (label: string, text: string) => text.match(new RegExp(`\\[(e\\d+)\\] button "${label}"`))?.[1];
    await assert.rejects(call("web_act", { action: "click", ref: ref("Show the prices", page) }), /covers that control/);
    const bar = ref("Only what is needed", page);
    assert.ok(bar, `the bar is not on the page:\n${page}`);
    const without = await call("web_act", { action: "click", ref: bar });
    assert.match(await call("web_act", { action: "click", ref: ref("Show the prices", without) }), /It worked/);
  });
});

test("E-1793: a page that hides itself while it loads, or is written by its script, is read when it is there", { skip, timeout: 120_000 }, async () => {
  // What Wave's page does for up to a second while a test of two versions loads.
  await onPage(`<script>const st=document.createElement('style');st.textContent='*{visibility:hidden!important}';document.head.appendChild(st);setTimeout(()=>st.remove(),1000)</script><h1>Plans</h1><p>Starter is $0.</p>`, async (call, url) => {
    assert.match(await call("web_go", { url }), /# Plans\nStarter is \$0\./);
  });
  // An application writes a menu first and the page a moment later.
  await onPage(`<nav><a href="/a">Products</a></nav><main id="m"></main><script>onload=()=>{setTimeout(()=>{m.innerHTML='<h1>Loading</h1>'},200);setTimeout(()=>{m.innerHTML='<h1>Fees</h1><p>2.9% + 30¢ for each card payment.</p>'},700)}</script>`, async (call, url) => {
    assert.match(await call("web_go", { url }), /# Fees\n2\.9% \+ 30¢ for each card payment\./);
  });
  // It has to ask for what it writes, and the page a click leads to takes its time as well.
  await onPage(`<main id="m">Loading the fees</main><script>onload=()=>fetch('/data').then((r)=>r.text()).then((t)=>{m.innerHTML=t})</script>`, async (call, url) => {
    const page = await call("web_go", { url });
    assert.match(page, /3\.3% \+ 30¢ online/);
    const next = await call("web_act", { action: "click", ref: page.match(/\[(e\d+)\] link "More"/)?.[1] });
    assert.match(next, /# The next page/);
  }, { "/data": { body: `<p>3.3% + 30¢ online</p><a href="/next">More</a>`, ms: 900 }, "/next": { body: "<!doctype html><title>Next</title><h1>The next page</h1>", ms: 1200 } });
  // One that is really empty says so, and does not keep IMPEX waiting for long; nor does one that never stands still.
  for (const [html, says] of [["<body></body>", /this page shows no text/], ["<p>Clock</p><p id=t>0</p><script>setInterval(()=>{t.textContent+='0'},50)</script>", /Clock/]] as const) {
    await onPage(html, async (call, url) => {
      await call("web_go", { url: `${url}first` }).catch(() => "");
      const at = Date.now();
      assert.match(await call("web_go", { url }), says);
      assert.ok(Date.now() - at < 9_000, `${Date.now() - at} ms`);
    });
  }
});

test("E-1794: what stands in a table can be clicked, a long table says that it goes on, and a page laid out with tables is read as a page", { skip, timeout: 120_000 }, async () => {
  const row = (i: number) => `<tr><td>Invoice ${i}</td><td>$${i}.00</td><td><a href="/invoice/${i}">View</a></td><td><button onclick="document.title='Paid';this.textContent='Sent ${i}'">Send ${i}</button></td></tr>`;
  await onPage(`<table><tr><th>What</th><th>Sum</th><th></th><th></th></tr>${Array.from({ length: 44 }, (_, i) => row(i + 1)).join("")}</table><p>After the table</p>`, async (call, url) => {
    const page = await call("web_go", { url });
    assert.match(page, /^table: What \| Sum \|  \|  \/ Invoice 1 \| \$1\.00 \| View \| Send 1 \/ Invoice 2 /m);
    assert.match(page, /Invoice 29[^\n]*15 more rows[^\n]*what=tables/, "it says that it goes on, and how to read on");
    assert.match(page, /\[e\d+\] link "View" -> \/invoice\/1\n\[e\d+\] button "Send 1"\n/);
    assert.match(page, /After the table/);
    assert.ok((page.match(/^\[e\d+\]/gm) ?? []).length <= 42, "its controls do not crowd out the page");
    assert.match(page, /more controls in this table/);
    assert.match(await call("web_act", { action: "click", ref: page.match(/\[(e\d+)\] button "Send 1"/)?.[1] }), /button "Sent 1"/);
  });
  // The news page of a well-known forum: a table in a table in a table.
  const story = "A long first paragraph of a story that is laid out with a table, as very many older pages and all letters are. ".repeat(4).trim();
  await onPage(`<table><tr><td><table><tr><td><a href="/new">new</a></td><td><a href="/login">login</a></td></tr></table></td></tr><tr><td><h1>Today</h1><p>${story}</p><p>The <a href="/2">second</a> one.</p></td></tr></table>`, async (call, url) => {
    const page = await call("web_go", { url });
    assert.ok(page.includes(`# Today\n${story}\nThe second one.\n`), page);
    assert.match(page, /\[e\d+\] link "second" -> \/2/);
    assert.match(page, /\[e\d+\] link "login" -> \/login/);
  });
});
