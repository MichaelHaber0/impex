// Owner acceptance test 6 ("Website quality"): build a site, plant visual and functional defects in it, and see that the
// check finds them, that a repair guided by the findings fixes them, and that a second check passes. The repair here is a
// stand-in for the model (a function that reads the report's findings and edits the files they name): no model ran. The
// browser, the findings and the retest are real (headless Chrome on 127.0.0.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { bistro } from "../fixtures/site-specs.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };
const NOW = new Date("2026-12-13T12:00:00Z");
const two = DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile" || v.name === "desktop");
const flow = { name: "contact form takes typing", steps: [{ do: "click" as const, target: "Visit us" }, { do: "type" as const, target: "Your name", text: "Ana" }, { do: "expect" as const, value: { target: "Your name", equals: "Ana" } }] };

function put(dir: string, files: Map<string, string>) { for (const [f, c] of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } }

test("acceptance 6: planted visual and functional defects are found, repaired from the findings, and a retest passes", opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-quality-"));
  try {
    const out = renderSite(bistro(), { now: NOW });
    put(dir, out.files); put(dir, out.starters);
    const run = () => checkSite({ root: dir, viewports: two, pages: ["index.html", "contact.html"], flows: [flow] });
    const good = await run();
    assert.deepEqual(good.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => f.id), [], "the generated site starts clean");

    // -- plant: pale text, a wide box, a picture that is not there, a script that throws, and a button that does nothing
    const indexPath = path.join(dir, "index.html");
    const original = fs.readFileSync(indexPath, "utf8");
    fs.writeFileSync(indexPath, original.replace("</main>", `<div class="planted"><p class="planted-pale">This sentence is too pale to read on the page behind it, and a reviewer must say so.</p><div class="planted-wide">a very wide box</div><img src="assets/missing.png" alt="a picture that is not there" width="200" height="100"><button class="planted-dead" type="button">Order now</button></div></main>`));
    fs.appendFileSync(path.join(dir, "assets", "custom.css"), "\n.planted-pale{color:#c8c8c8;background:#fff}.planted-wide{width:1100px;background:#eee}\n");
    fs.appendFileSync(path.join(dir, "assets", "main.js"), "\nconsole.error('boom on load'); null.x;\n");
    const bad = await run();
    assert.equal(bad.ok, false);
    const ids = new Set(bad.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => f.id));
    for (const want of [/contrast/, /overflow|scroll/, /image|asset-missing|broken/, /console|error|exception/]) assert.ok([...ids].some((i) => want.test(i)) || bad.findings.some((f) => want.test(`${f.id} ${f.message}`)), `found ${want}: ${[...ids].join(", ")}`);

    assert.ok(bad.findings.some((f) => f.id === "dead-button"), `the button that does nothing is found by the crawl: ${[...ids].join(", ")}`);

    // -- repair, standing in for the model: edit what each finding names, using only what the report says
    let repairs = 0;
    for (const f of bad.findings) {
      if (/contrast/.test(f.id) && /pale/i.test(f.message + (f.where ?? ""))) { fs.appendFileSync(path.join(dir, "assets", "custom.css"), ".planted-pale{color:var(--text)}\n"); repairs++; }
    }
    const css = path.join(dir, "assets", "custom.css");
    fs.writeFileSync(css, fs.readFileSync(css, "utf8").replace(".planted-wide{width:1100px;background:#eee}", ".planted-wide{max-width:100%;background:var(--surface)}").replace(".planted-pale{color:#c8c8c8;background:#fff}", ".planted-pale{color:var(--text)}")); repairs++;
    const js = path.join(dir, "assets", "main.js");
    fs.writeFileSync(js, fs.readFileSync(js, "utf8").replace("console.error('boom on load'); null.x;", "")); repairs++;
    fs.writeFileSync(indexPath, fs.readFileSync(indexPath, "utf8").replace(/<img src="assets\/missing\.png"[^>]*>/, "").replace(/<button class="planted-dead"[^>]*>Order now<\/button>/, "<a class=\"btn\" href=\"contact.html\">Order now</a>")); repairs++;
    assert.ok(repairs >= 4);

    const retest = await run();
    assert.deepEqual(retest.findings.filter((f) => f.severity === "blocker" || f.severity === "major").map((f) => `${f.id}: ${f.message}`), [], "the retest has no blocker or major finding");
    assert.equal(retest.ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
