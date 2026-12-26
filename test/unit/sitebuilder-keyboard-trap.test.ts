// E-886 / E-1050: the keyboard walk called a page "stuck" when it only looked alike: three buttons in a row with the same
// class and the same label (a shop's "Add to cart"), a page with one control, a closed drawer. A real trap (a handler that
// puts focus back) must still be found. Needs Chrome, Edge or Chromium; where none is installed these tests skip.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { startPreview } from "../../src/sitebuilder/serve.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}` };
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");

function page(body: string, script = ""): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-kbd-"));
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Keyboard walk test page</title><meta name="description" content="A page for the keyboard walk."><style>body{font:16px/1.5 sans-serif;margin:0;padding:16px;background:#fff;color:#111}button,a{min-width:48px;min-height:48px;margin:8px;font-size:16px}button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #0050b3;outline-offset:3px}</style></head><body><main><h1>Keyboard walk</h1><p>The quick brown fox jumps over the lazy dog, again and again, so the page has enough words to be a real page.</p>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`);
  return dir;
}
const ids = async (dir: string) => (await checkSite({ root: dir, viewports: desktop, pages: ["index.html"], crawl: false, reportDir: path.join(dir, "rep") })).findings.map((f) => f.id);

test("E-886: three buttons in a row with the same class and label are three controls, not a trap", opts, async () => {
  const dir = page(`<ul style="list-style:none;padding:0"><li class="card"><button class="add" type="button">Add to cart</button></li><li class="card"><button class="add" type="button">Add to cart</button></li><li class="card"><button class="add" type="button">Add to cart</button></li><li class="card"><button class="add" type="button">Add to cart</button></li></ul>`);
  assert.ok(!(await ids(dir)).includes("keyboard-trap"));
});

test("E-886: a page with a single control is not a trap (Tab leaves and comes back)", opts, async () => {
  const dir = page(`<button class="only" type="button">Only button</button>`);
  assert.ok(!(await ids(dir)).includes("keyboard-trap"));
});

test("E-886: a closed off-screen drawer with a close button does not trap the walk", opts, async () => {
  const dir = page(`<a href="index.html">Home</a><aside class="drawer" aria-hidden="true" style="position:fixed;right:-400px;top:0;width:300px;visibility:hidden"><button type="button" class="close">Close</button></aside><button type="button" id="open">Cart</button>`);
  assert.ok(!(await ids(dir)).includes("keyboard-trap"));
});

test("a real trap, a handler that puts focus back on the same control, is still a blocker", opts, async () => {
  const dir = page(`<a href="index.html">Home</a><button id="t" type="button">Stuck</button><button type="button">Next</button><button type="button">Last</button>`, `const t=document.getElementById('t');t.addEventListener('blur',()=>setTimeout(()=>t.focus(),0));`);
  assert.ok((await ids(dir)).includes("keyboard-trap"));
});

test("E-1415: a date field, a video and a control of its own hold several Tab stops each; none of them is a trap", opts, async () => {
  const dir = page(`<a href="index.html">Home</a>
    <label for="d">First delivery</label> <input id="d" type="date"><label for="t">When</label> <input id="t" type="datetime-local">
    <video controls width="300" height="150" aria-label="How we roast"></video><star-rating></star-rating><button type="button">Send</button>`,
    `customElements.define('star-rating', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<button>1 star</button><button>2 stars</button><button>3 stars</button><button>4 stars</button><button>5 stars</button>'; } });`);
  const preview = await startPreview(dir), browser = await SiteBrowser.launch({ ports: [preview.port] }), p = await browser.newPage();
  try {
    await p.emulate(desktop[0]!);
    await p.navigate(`${preview.url}/index.html`);
    const walk = await p.focusWalk(30);
    assert.equal(walk.trapped, false);
    assert.deepEqual(walk.steps.map((s) => s.tag), ["A", "INPUT", "INPUT", "VIDEO", "STAR-RATING", "BUTTON"], "every control is reached, each counted once");
  } finally { p.close(); await browser.close(); await preview.close(); }
});

test("E-1415: a date field that takes the focus back is still a trap", opts, async () => {
  const dir = page(`<a href="index.html">Home</a><label for="d">First delivery</label> <input id="d" type="date"><button type="button">Send</button>`, `const d=document.getElementById('d');d.addEventListener('blur',()=>setTimeout(()=>d.focus(),0));`);
  assert.ok((await ids(dir)).includes("keyboard-trap"));
});
