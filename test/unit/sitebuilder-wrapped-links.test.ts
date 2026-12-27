// E-1417: a link that wraps onto a second line has one frame around both lines, as wide as the paragraph. The check compared
// those frames, so two links side by side in a paragraph "overlapped": a live build spent its last nine minutes on eight such
// findings, all of them wrong, and ended without a site. The browser tests need Chrome, Edge or Chromium and skip where none
// is installed; nothing reaches the network.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 60_000 };
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");

async function layout(body: string, css = ""): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-wrap-"));
  roots.push(dir);
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Links that wrap onto a new line</title><meta name="description" content="A page for the overlap check."><style>body{font:16px/1.5 sans-serif;color:#111;background:#fff}${css}</style></head><body><main><h1>Links that wrap</h1>${body}</main></body></html>`);
  const r = await checkSite({ root: dir, viewports: desktop, crawl: false, reportDir: path.join(dir, "rep") });
  return r.findings.filter((f) => f.id === "text-overlap" || f.id === "ax-tab-order").map((f) => `${f.id}: ${f.message}`);
}

/** The credit line of the live run at many widths, so that the links wrap in every possible way. */
const credit = (width: number) => `<p style="width:${width}px">Photo: pour-over brewing by HungryHuy, from the <a href="#a${width}">pour-over photo page on Wikimedia Commons ${width}</a>, licence <a href="#b${width}">CC BY 2.0 deed ${width}</a>. <strong>Roast:</strong> light, <em>best as filter coffee</em>.</p>
<p style="width:${width}px">By HungryHuy, <a href="#c${width}">Commons ${width}</a>, <a href="#d${width}">the whole text of the licence, number ${width}</a>.</p>`;
const WIDTHS = Array.from({ length: 24 }, (_, i) => 150 + i * 14);

test("E-1417: links side by side in a paragraph do not overlap when one of them wraps, and Tab does not go backwards there", opts, async () => {
  assert.deepEqual(await layout(WIDTHS.map(credit).join("\n")), []);
});

test("E-1417: text that really lies on other text is still a finding, a wrapped link too", opts, async () => {
  const over = (found: string[]) => found.filter((f) => f.startsWith("text-overlap")).length;
  assert.equal(over(await layout(`<div class="box"><p>Fresh bread every morning from six.</p><p class="up">Closed on Mondays and holidays.</p></div>`, ".up{margin-top:-2.4rem}")), 1, "a paragraph pulled up over the one before it");
  assert.equal(over(await layout(`<div style="position:relative;width:18rem"><p>Fresh bread every morning from six, and rolls from seven on Saturdays.</p><a href="#x" style="position:absolute;left:0;top:0">See what we bake today and order it by phone</a></div>`)), 1, "a wrapped link laid over a paragraph");
  assert.equal(over(await layout(`<p style="width:16rem">Rye <a href="#a">bread with caraway seeds and a dark crust</a><a href="#b" style="margin-left:-9rem">and rolls with poppy seeds</a></p>`)), 1, "a link pulled back over its neighbour");
});
