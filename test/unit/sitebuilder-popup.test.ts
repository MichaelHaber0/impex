// A page under test must not reach another port on this computer through a popup (review of 47998cb): window.open and a
// target=_blank link open a new tab, and that tab was outside the port fence. Real headless Chrome; a spy server stands in for a local service.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";

const have = SiteBrowser.available();
const doc = (t: string, body: string, js: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title></head><body><main><h1>${t}</h1>${body}</main><script src="${js}"></script></body></html>`;

test("a popup or a new-tab link cannot reach another local port", { skip: !have.ok && have.reason }, async () => {
  const hits: string[] = [];
  const spy = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { hits.push(`${q.method} ${q.url}`); s.end("ok"); }); });
  await new Promise<void>((r) => spy.listen(0, "127.0.0.1", () => r()));
  const port = (spy.address() as { port: number }).port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-popup-"));
  try {
    fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<button type="button" id="b">Show offers</button><a id="l" href="p.html" target="_blank">More</a>`, "a.js"));
    fs.writeFileSync(path.join(dir, "a.js"), `document.getElementById("b").addEventListener("click", function () { window.open("p.html"); });`);
    fs.writeFileSync(path.join(dir, "p.html"), doc("Popup", "", "p.js"));
    fs.writeFileSync(path.join(dir, "p.js"), `fetch("http://127.0.0.1:${port}/api/do", { method: "POST", mode: "no-cors", headers: { "content-type": "text/plain" }, body: "x" });`);
    await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), a11yTree: false });
    await new Promise((res) => setTimeout(res, 800));
    assert.deepEqual(hits, [], "nothing reached the other port");
  } finally { spy.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

test("a button that opens a popover needs no click handler (it is not a dead button)", { skip: !have.ok && have.reason }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-pop-"));
  try {
    fs.writeFileSync(path.join(dir, "index.html"), doc("Home", `<button type="button" popovertarget="p1">Show hours</button><div id="p1" popover>Open daily 9 to 5</div>`, "a.js"));
    fs.writeFileSync(path.join(dir, "a.js"), "");
    const r = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), a11yTree: false });
    assert.equal(r.findings.some((f) => f.id === "dead-button"), false, JSON.stringify(r.findings.filter((f) => f.id === "dead-button")));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
