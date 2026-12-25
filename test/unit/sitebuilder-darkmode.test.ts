// Regression for the live run of 2026-12-13 (E-884): the model's custom.css coloured product names with var(--heading, #111), a
// name the design system did not define, so the dark colour scheme kept the near-black fallback and the names vanished.
// Now the system defines those names, and a name it does not define is a major finding found by file AND by the dark-mode contrast check.
// Real headless Chrome, a real generated site.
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
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");

function site(css: string, more = ""): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-dark-"));
  const out = renderSite(bistro(), { now: new Date("2026-12-13T12:00:00Z") });
  for (const [f, c] of [...out.files, ...out.starters]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  const index = path.join(dir, "index.html");
  fs.writeFileSync(index, fs.readFileSync(index, "utf8").replace("</main>", `<section class="shelf"><h3 class="product-name">Ethiopia Guji, 250 g</h3><p class="product-note">Light roast, floral.</p>${more}</section></main>`));
  fs.appendFileSync(path.join(dir, "assets", "custom.css"), `\n${css}\n`);
  return dir;
}
const bad = (r: Awaited<ReturnType<typeof checkSite>>) => r.findings.filter((f) => f.severity === "blocker" || f.severity === "major");

test("product names coloured with the design system's own names stay readable in dark mode", opts, async () => {
  const dir = site(".product-name{color:var(--heading, #111)} .product-note{color:var(--text-muted, #444)} .shelf{background:var(--card, #fff)}");
  try {
    const r = await checkSite({ root: dir, viewports: desktop, pages: ["index.html"], a11yTree: false });
    assert.deepEqual(bad(r).map((f) => `${f.id}: ${f.message}`), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

test("a colour name the design system does not define is found: by its files, and by dark-mode contrast in the browser", opts, async () => {
  const dir = site(".product-name{color:var(--brand-ink, #111)} .shelf{background:var(--surface)}");
  try {
    const r = await checkSite({ root: dir, viewports: desktop, pages: ["index.html"], a11yTree: false });
    const ids = bad(r).map((f) => f.id);
    assert.ok(ids.includes("undefined-token"), ids.join(", "));
    assert.ok(r.findings.some((f) => /contrast/.test(f.id) && /dark/i.test(`${f.viewport ?? ""} ${f.message}`)), "the dark-mode contrast check sees the vanished text too: " + r.findings.map((f) => `${f.id}@${f.viewport}`).join(", "));
    assert.equal(r.ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

// Live run 5 (2026-12-24): the browser's own grey for the example words in an empty field was 4.46:1 in light and 3.95:1 in dark.
test("E-1988: the example in an empty field can be read in both colour schemes", opts, async () => {
  const dir = site("", `<p><label for="note">Your note</label> <input id="note" name="note" placeholder="Two bags a week"></p>`);
  try {
    const r = await checkSite({ root: dir, viewports: desktop, pages: ["index.html"], a11yTree: false });
    assert.deepEqual(bad(r).map((f) => `${f.id}: ${f.message}`), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
