// The independent review of PR 198 (2026-12-22): a form that sends nothing passed with the ready-made flow (E-1394), a failed site
// could still be called "verified" (E-1395), and a page too slow to measure passed (E-1396). Real headless Chrome where noted.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StepRecord } from "../../src/brain/agent.ts";
import { recordFirst, taskEvidence } from "../../src/brain/evidence.ts";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { flowSchema, runFlow, type Flow, type FlowResult } from "../../src/sitebuilder/flows.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { startPreview } from "../../src/sitebuilder/serve.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const NAME = `<label for="n">Name</label> <input id="n" name="n" required>`;
const form = (inner: string, button = "Send order", action = "mailto:a@b.test") => `<form action="${action}" method="post" enctype="text/plain">${inner}<button type="submit">${button}</button></form>`;
function site(body: string, script = "", nav = ""): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-form-")); roots.push(dir);
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Order beans here</title><link rel="icon" href="data:,"></head><body><header><nav>${nav}</nav></header><main><h1>Order beans</h1>${body}</main>${script ? `<script src="x.js"></script>` : ""}</body></html>`);
  if (script) fs.writeFileSync(path.join(dir, "x.js"), script);
  return dir;
}
const ready = (dir: string): Flow => flowSchema.parse(JSON.parse(checkStatic(scanSite(dir), new Findings()).flowFor.get("index.html")!));
async function run(dir: string, flow: Flow = ready(dir)): Promise<FlowResult> {
  const preview = await startPreview(dir);
  const browser = await SiteBrowser.launch({ ports: [preview.port] });
  try { const p = await browser.newPage({ isolated: true }); return await runFlow(p, preview.url, flow, DEFAULT_VIEWPORTS); } finally { await browser.close(); await preview.close(); }
}
const on = (js: string) => `document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); ${js} });`;

test("E-1394: the ready flow fills every required field, clicks the button of that form, and ends by checking that the form went", opts, async () => {
  const picks = `<label for="d">Pickup date</label><input id="d" type="date" min="2031-05-01" required><label for="t">Time</label><input id="t" type="time" required><label for="x">Code</label><input id="x" minlength="8" required>`;
  // The menu has a link with the button's name, and a newsletter box stands above the real form.
  const dir = site(form(`<label for="e">Your email</label><input id="e" type="email">`, "Join") + form(NAME + picks, "Order"), "", `<a href="index.html">Order</a>`);
  const flow = ready(dir);
  assert.deepEqual(flow.steps.slice(1), [
    { do: "type", target: "Name", text: "Test" }, { do: "type", target: "Pickup date", text: "2031-05-01" }, { do: "type", target: "Time", text: "12:00" },
    { do: "type", target: "Code", text: "Testxxxx" }, { do: "click", target: "Order" }, { do: "expect", sent: true },
  ]);
  const r = await run(dir, flow);
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.deepEqual(r.sent, ["/index.html"]);
});

test("E-1394: a form whose sending is cancelled by a script that does nothing is not tested, whatever the flow then expects", opts, async () => {
  const dir = site(form(NAME), on(""));
  const own = await run(dir);
  assert.equal(own.ok, false);
  assert.match(own.steps.at(-1)!.detail, /The form was not sent: a script on the page cancelled the sending/);
  // The flow as it was offered before: it ends on the page's own heading.
  const weak: Flow = { name: "weak", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", text: "Order beans" }] };
  const r = await run(dir, weak);
  assert.deepEqual([r.ok, r.sent, r.unsent.length], [true, [], 1]);
  const report = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [weak], crawl: false, a11yTree: false });
  assert.equal(report.ok, false);
  assert.match(report.findings.find((f) => f.id === "form-not-sent")?.message ?? "", /"weak" filled in the form, but the form was never sent: a script on the page cancelled/);
});

test("E-1394: a script that answers on the page, a form service on another site and a button with its own script count as sent", opts, async () => {
  const thanks = await run(site(form(NAME), on(`setTimeout(() => { document.querySelector("h1").textContent = "Thank you"; }, 900);`)));
  assert.deepEqual([thanks.ok, thanks.sent], [true, ["/index.html"]], JSON.stringify(thanks.steps));
  const away = await run(site(form(NAME, "Send order", "https://forms.example/x")));
  assert.deepEqual([away.ok, away.sent, away.errors], [true, ["/index.html"], []], JSON.stringify(away.steps));
  const own = await run(site(`<form action="#">${NAME}<button type="button">Save</button></form><p id="o"></p>`, `document.querySelector("button").onclick = () => { document.getElementById("o").textContent = "Saved"; };`),
    { name: "own", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Save" }, { do: "expect", text: "Saved" }] });
  assert.deepEqual([own.ok, own.sent], [true, ["/"]]);
});

test("E-1394: a form the browser refuses says which field stops it, also one nobody can see; a script cannot claim a submission", opts, async () => {
  const steps: Flow["steps"] = [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", sent: true }];
  const r = await run(site(form(NAME + `<label for="z">Table</label><input id="z" required style="display:none">`)), { name: "hidden", steps });
  assert.match(r.steps.at(-1)!.detail, /the browser refused it because of these fields: "Table" \([^)]*not visible, so nobody can fill it in/);
  const faked = await run(site(form(NAME), on("") + `document.querySelector("button").addEventListener("click", () => { window.dispatchEvent(new Event("submit")); if (window.__impexSubmitted) window.__impexSubmitted('{"id":9,"page":"/","prevented":false}'); });`), { name: "faked", steps });
  assert.equal(faked.ok, false);
  const link = await run(site(form(NAME), "", `<a href="index.html">Home</a>`), { name: "link", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Home" }, { do: "expect", text: "Order beans" }] });
  assert.deepEqual([link.ok, link.sent], [true, []], "a link is not a form");
  const date = await run(site(form(`<label for="d">Day</label><input id="d" type="date">`)), { name: "date", steps: [{ do: "type", target: "Day", text: "next Tuesday" }] });
  assert.match(date.steps.at(-1)!.detail, /is a date field and does not take "next Tuesday": write it like 2030-01-15/);
});

test("E-1396: a page that does not finish on Slow 4G is a slow page, not one without a figure", opts, async () => {
  const dir = site("<p>Beans.</p>");
  fs.writeFileSync(path.join(dir, "lib.js"), `/*${"x".repeat(8_000_000)}*/`);
  fs.writeFileSync(path.join(dir, "index.html"), fs.readFileSync(path.join(dir, "index.html"), "utf8").replace("</head>", `<script src="lib.js"></script></head>`));
  const r = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile"), crawl: false, a11yTree: false });
  assert.equal(r.findings.find((f) => f.id === "slow-lcp")?.severity, "major", JSON.stringify(r.pages));
});

const W = "w-abcdefghijkl", W2 = "w-zzzzzzzzzzzz";
const step = (tool: string, s: Partial<StepRecord> = {}, input: object = {}): StepRecord => ({ tool, input: { workspace: W, dir: "site", ...input }, ok: true, output: "", latencyMs: 0, risk: "reversible", ...s });
const inChrome = "Tested in headless Chrome at mobile 360";
const FAIL = `Result: FAIL (0 blocker, 1 major, 2 minor, 4 info). ${inChrome}`, PASS = `Result: PASS (0 blocker, 0 major, 2 minor, 4 info). ${inChrome}`;
const built = step("site_build", { output: `Built 5 pages in workspace ${W}` }), failed = step("site_check", { ok: false, output: FAIL }), passed = step("site_check", { output: PASS });
const CLAIM = "Your site is fully built, tested, and verified.";

test("E-1395: words about something else in the same sentence do not save a false claim", () => {
  for (const claim of [
    "Your site is fully built, tested, and verified, but you should swap in your own photos.", "The site is built, tested and verified; however, the contact details are samples.",
    "The website is fully tested and ready to publish once you connect your hosting account.", "The site is fully tested and verified, so it is ready to publish before the weekend.",
    "Your site is verified and still loads in under a second.", "Not only is the site built, it is fully tested and verified.", "It passes every quality check.",
    "The website is complete and ready to use.", "All quality checks were successful.", "The form was tested and submits correctly.", "**Status:** Verified", "Verified and packaged.",
  ]) assert.match(taskEvidence([built, failed], claim).falseClaim ?? "", /the last site_check failed/, claim);
});

test("E-1395: what is true after a failed test stays", () => {
  for (const honest of [
    "I found and fixed the errors on the menu page.", "There are no errors on the shop page, and one major finding is open: the form.", "The form is ready for production use after a fix.",
    "I verified on the map that the address is real.", "The hours were verified on Google.", "The prices on the page were verified with the owner's list.",
    "The site is ready to publish when they are fixed.", "Everything passes apart from the form, which has no flow.", "All pages work; one thing is open: the form was never sent.",
  ]) assert.equal(taskEvidence([built, failed], honest).falseClaim, undefined, honest);
});

test("E-1395: only a full test of the same site after its last change clears a failure", () => {
  const cases: Array<[string, StepRecord[], RegExp]> = [
    ["files only", [built, failed, step("site_check", { output: "Result: PASS (0 blocker, 0 major, 2 minor, 4 info). NOT tested in a browser: only the files were read" }, { staticOnly: true })], /last full site_check failed .* only a part/],
    ["one page", [built, failed, step("site_check", { output: `Result: PASS (PARTIAL: not every page) (0 blocker, 0 major, 2 minor, 4 info). ${inChrome}` }, { pages: ["about.html"] })], /only a part/],
    ["another site", [built, failed, step("site_build", { output: "Built" }, { workspace: W2 }), step("site_check", { output: PASS }, { workspace: W2 })], new RegExp(`site_check of ${W}/site failed`)],
    ["built again", [built, passed, built], /changed after its last full site_check/],
    ["edited after", [built, passed, step("workspace_write", {}, { path: "site/assets/custom.css", dir: undefined })], /changed after its last full site_check/],
    ["never checked", [built], /no full site_check in a real browser passed/],
  ];
  for (const [name, steps, why] of cases) { const e = taskEvidence(steps, CLAIM); assert.match(e.falseClaim ?? "", why, name); assert.equal(e.ok, false, name); }
  for (const [name, steps] of cases.slice(0, 3)) assert.ok(taskEvidence(steps, "Here it is.").unsettled.some((u) => u.tool === "site_check"), `${name}: the failed check stays on the record`);
  const other = step("workspace_write", {}, { path: "notes/plan.md", dir: undefined });
  for (const steps of [[built, failed, built, passed], [built, failed, passed, other]]) { const e = taskEvidence(steps, CLAIM); assert.equal(e.falseClaim, undefined); assert.equal(e.ok, true); }
});

test("E-1395: a first try that was given up for a new one of the same site does not hold the good one back", () => {
  const spec = { spec: { name: "Hearth & Bean" } };
  const a = step("site_build", { output: "Built" }, spec), b = step("site_build", { output: "Built" }, { ...spec, workspace: W2 }), ok2 = step("site_check", { output: PASS }, { workspace: W2 });
  const e = taskEvidence([a, failed, b, ok2], CLAIM);
  assert.deepEqual([e.ok, e.falseClaim], [true, undefined]);
  assert.equal(taskEvidence([a, failed, b], CLAIM).ok, false, "the second was never tested");
  assert.equal(taskEvidence([a, failed, b, ok2, step("site_package")], CLAIM).ok, false, "the first was handed over after all");
});

test("E-1395: a reply that says nothing of the failed test is led by the record, in whatever words it praises the site", () => {
  const steps = [built, failed];
  const said = (a: string) => recordFirst(a, taskEvidence(steps, a), steps).text;
  assert.match(said("Your new site is a real beauty and every visitor will love it."), /^IMPEX's record of this task: the last site_check failed \(0 blocker, 1 major\)\./);
  assert.equal(said("The last check failed: the form is untested."), "The last check failed: the form is untested.");
  assert.doesNotMatch(recordFirst("A beauty.", taskEvidence([built, passed], "A beauty."), [built, passed]).text, /record/);
});
