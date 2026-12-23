// E-1401: the test browser opens only the site itself. What it refused to load from elsewhere (a map, a font, a form service a
// script posts to) was then counted as the site's own failure, three times over. Real headless Chrome.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

function site(body: string, head = "", script?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-out-")); roots.push(dir);
  fs.writeFileSync(path.join(dir, "s.css"), "body{font:16px/1.5 sans-serif;color:#111;background:#fff}a,button,input{display:block;min-height:44px;min-width:44px}iframe{max-width:100%}");
  if (script) fs.writeFileSync(path.join(dir, "x.js"), script);
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Coffee from the roastery</title><link rel="icon" href="data:,"><link rel="stylesheet" href="s.css">${head}</head><body><main><h1>Coffee</h1><p>${"We roast small batches of coffee twice a week and send them out. ".repeat(6)}</p>${body}</main>${script ? '<script src="x.js"></script>' : ""}</body></html>`);
  return dir;
}
const check = (dir: string) => checkSite({ root: dir, crawl: false, a11yTree: false, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop") });
type Report = Awaited<ReturnType<typeof check>>;
const heavy = (r: Report) => r.findings.filter((f) => f.severity === "major" || f.severity === "blocker").map((f) => f.id);
const about = (r: Report, id: string) => r.findings.filter((f) => f.id === id);

test("E-1401: a map, a video box or a widget script from another site is said to be untested, not broken", opts, async () => {
  const r = await check(site(`<iframe title="Map" src="https://maps.example/embed" width="300" height="200"></iframe>`, `<script src="https://widgets.example/book.js" defer></script>`));
  assert.deepEqual([r.ok, heavy(r)], [true, []], r.findings.map((f) => f.message).join("\n"));
  for (const [id, host] of [["external-request", /maps\.example/], ["external-content", /widgets\.example/]] as const) {
    const said = about(r, id);
    assert.deepEqual(said.map((f) => f.severity), ["minor"], id);
    assert.match(said[0]!.message, host);
    assert.match(said[0]!.message, /opens only the site itself[^]*not tested/);
  }
});

test("E-1401: a stylesheet from another site means the page was measured without it, said once; a picture there was seen by nobody", opts, async () => {
  const r = await check(site(`<img alt="A cup" width="100" height="100" src="https://pictures.example/a.jpg">`, `<link rel="stylesheet" href="https://fonts.example/css?family=Lora">`));
  assert.deepEqual(heavy(r).sort(), ["external-request", "img-broken-rendered"], r.findings.map((f) => f.message).join("\n"));
  assert.match(about(r, "external-request")[0]!.message, /fonts\.example[^]*measured without/);
  assert.match(about(r, "img-broken-rendered")[0]!.message, /pictures\.example\/a\.jpg is on another site/);
  assert.equal(about(r, "external-resource").filter((f) => /icon/.test(f.message)).length, 0, "an icon written into the page (data:) comes from no other site");
});

test("E-1401: a script of the page that calls another site is not an error of the page; a missing file of the site itself still is", opts, async () => {
  const quiet = await check(site(`<p id="o"></p>`, "", `fetch("https://api.example/open").then((r) => r.json()).then((d) => { document.getElementById("o").textContent = d.text; }).catch(() => { document.getElementById("o").textContent = "Call us for today's opening hours."; });`));
  assert.deepEqual([quiet.ok, heavy(quiet)], [true, []], quiet.findings.map((f) => f.message).join("\n"));
  const own = await check(site(`<p id="o"></p>`, "", `fetch("/hours.json").then((r) => r.json()).catch(() => {});`));
  assert.ok(heavy(own).includes("request-failed"), own.findings.map((f) => f.message).join("\n"));
  const loud = await check(site(`<p id="o"></p>`, "", `fetch("https://api.example/open").then((r) => r.json());`));
  assert.deepEqual([...new Set(heavy(loud))], ["console-error"], "a call whose failure nobody catches stays an error of the script");
});
