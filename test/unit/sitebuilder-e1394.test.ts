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
const own = form(NAME, "Send order", "#"); // a form the page's own script handles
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
  const first = await run(dir);
  assert.equal(first.ok, false);
  assert.match(first.steps.at(-1)!.detail, /The form was not sent: a script on the page cancelled the sending/);
  // The flow as it was offered before: it ends on the page's own heading.
  const weak: Flow = { name: "weak", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", text: "Order beans" }] };
  const r = await run(dir, weak);
  assert.deepEqual([r.ok, r.sent, r.unsent.length], [true, [], 1]);
  const report = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [weak], crawl: false, a11yTree: false });
  assert.equal(report.ok, false);
  assert.match(report.findings.find((f) => f.id === "form-not-sent")?.message ?? "", /"weak" filled in the form, but the form was never sent: a script on the page cancelled/);
});

test("E-1394: a script that answers on the page, a form service on another site and a button with its own script count as sent", opts, async () => {
  const thanks = await run(site(own, on(`setTimeout(() => { document.querySelector("h1").textContent = "Thank you"; }, 900);`)),
    { name: "thanks", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", sent: true, text: "Thank you" }] });
  assert.deepEqual([thanks.ok, thanks.sent, thanks.answered], [true, ["/"], ["/"]], JSON.stringify(thanks.steps));
  const away = await run(site(form(NAME, "Send order", "https://forms.test/x")));
  assert.deepEqual([away.ok, away.sent, away.errors], [true, ["/index.html"], []], JSON.stringify(away.steps));
  const save = await run(site(`<form action="#">${NAME}<button type="button">Save</button></form><p id="o"></p>`, `document.querySelector("button").onclick = () => { document.getElementById("o").textContent = "Saved"; };`),
    { name: "own", steps: [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Save" }, { do: "expect", text: "Saved" }] });
  assert.deepEqual([save.ok, save.sent], [true, ["/"]]);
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

test("E-1394: a script that cancels the sending and shows something is 'not proven' until the flow says which words are right", opts, async () => {
  const fill: Flow["steps"] = [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }];
  const dir = site(own + `<p id="o"></p>`, on(`document.getElementById("o").textContent = "Something went wrong.";`));
  assert.match((await run(dir, { name: "sent", steps: [...fill, { do: "expect", sent: true }] })).steps.at(-1)!.detail, /^Not proven that the form was sent: a script on the page cancelled the sending \(preventDefault\) and the page then shows "Something went wrong\."/);
  const heading: Flow = { name: "heading", steps: [...fill, { do: "expect", text: "Order beans" }] };
  const report = async (flow: Flow) => (await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [flow], crawl: false, a11yTree: false })).findings.filter((f) => /^form-(?:not|delivery)/.test(f.id));
  const open = await report(heading);
  assert.deepEqual(open.map((f) => [f.id, f.severity]), [["form-not-proven", "major"]]);
  assert.match(open[0]!.message, /shows "Something went wrong\."/);
  assert.deepEqual((await report({ name: "words", steps: [...fill, { do: "expect", text: "Something went wrong" }] })).map((f) => [f.id, f.severity]), [["form-delivery-unknown", "info"]], "what the flow asked for is there; where the message went stays open");
  // The browser refused the form: no words on the page make that a sent form.
  const refused = await run(site(form(NAME + `<label for="z">Table</label><input id="z" required>`) + `<p id="o"></p>`, `document.addEventListener("invalid", () => { document.getElementById("o").textContent = "Fill in every field"; }, true);`), { name: "refused", steps: [...fill, { do: "expect", text: "Fill in every field" }] });
  assert.deepEqual([refused.ok, refused.sent, refused.unsent[0]?.unproven], [true, [], undefined]);
});

test("E-1397: 'Thank you' from a script that swallowed the message is a lost message; a working mail form is not called broken", opts, async () => {
  const steps: Flow["steps"] = [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", text: "Thank you" }];
  const thanks = `<p id="o"></p>`, say = `document.getElementById("o").textContent = "Thank you";`;
  const fake = site(form(NAME) + thanks, on(say));
  const r = await run(fake, { name: "fake", steps });
  assert.deepEqual([r.ok, r.sent, r.unsent[0]?.unproven], [true, [], undefined]);
  assert.match(r.unsent[0]!.why, /shows "Thank you", but nothing was sent to mailto:a@b\.test, so the visitor's message is lost/);
  const report = await checkSite({ root: fake, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [{ name: "fake", steps }], crawl: false, a11yTree: false });
  assert.deepEqual(report.findings.filter((f) => f.id.startsWith("form-")).map((f) => [f.id, f.severity]), [["form-not-sent", "major"]]);
  // The same, stopped already on the button's click, or by a button that never sends: no submission is seen at all.
  for (const [name, body, js] of [
    ["click", form(NAME), `document.querySelector("form button").addEventListener("click", (e) => { e.preventDefault(); ${say} });`],
    ["plain button", form(NAME).replace(`type="submit"`, `type="button"`), `document.querySelector("form button").onclick = () => { ${say} };`],
  ] as const) { const c = await run(site(body + thanks, js), { name, steps }); assert.deepEqual([c.sent, c.unsent.length], [[], 1], name); assert.match(c.unsent[0]!.why, /nothing was sent to mailto:a@b\.test/, name); }
  // A script that sends the form's data itself may answer on the page.
  const fetched = await run(site(form(NAME, "Send order", "https://forms.test/x") + thanks, on(`fetch("https://forms.test/x", { method: "POST" }).catch(() => {}).then(() => { ${say} });`)), { name: "fetched", steps: [...steps.slice(0, 2), { do: "wait", until: "Send order" }, { do: "wait", ms: 500 }, steps[2]!] });
  assert.deepEqual([fetched.ok, fetched.answered.length], [true, 1], JSON.stringify([fetched.steps, fetched.unsent]));
  // The live run of 2026-12-22: the form went, the flow waited for words such a form never shows.
  const plain = await run(site(form(NAME)), { name: "plain", steps });
  assert.match(plain.steps.at(-1)!.detail, /The form itself works: the browser sent it to mailto:a@b\.test\. .* end the flow with \{ do: "expect", sent: true \} and change nothing on the form/);
});

test("E-1394: a form that goes in another way than the submit button counts as sent", opts, async () => {
  const steps: Flow["steps"] = [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }, { do: "expect", sent: true }];
  const plain = form(NAME).replace(`type="submit"`, `type="button"`);
  for (const [name, body, js] of [
    ["the script sends it", form(NAME), on("e.target.submit();")], ["the script writes the mail", form(NAME), on(`location.href = "mailto:a@b.test?body=x";`)],
    ["a plain button sends it", plain, `document.querySelector("form button").onclick = () => document.querySelector("form").submit();`],
  ] as const) { const r = await run(site(body, js), { name, steps }); assert.deepEqual([r.ok, r.sent.length, r.answered], [true, 1, []], `${name}: ${JSON.stringify(r.steps)}`); }
  const later: Flow = { name: "kept", steps: [...steps.slice(0, 2), { do: "reload" }, { do: "expect", value: { target: "Name", equals: "x" } }] };
  const kept = await run(site(own, `document.getElementById("n").value = localStorage.n || "";` + on("localStorage.n = document.getElementById('n').value;")), later);
  assert.deepEqual([kept.ok, kept.answered.length], [true, 1], JSON.stringify(kept.steps));
  const dead = await run(site(form(NAME), on("")), later);
  assert.deepEqual([dead.ok, dead.sent], [false, []], JSON.stringify(dead.steps));
  const button = await run(site(`<form action="#">${NAME}<input type="submit" value="Send order"></form>`, on(`document.querySelector("[type=submit]").value = "Sent, thank you";`)), { name: "button", steps: [...steps.slice(0, 2), { do: "expect", text: "Sent, thank you" }] });
  assert.deepEqual([button.ok, button.answered.length], [true, 1], JSON.stringify(button.steps));
});

test("E-1396: a page that does not finish on Slow 4G is a slow page, not one without a figure", opts, async () => {
  const dir = site("<p>Beans.</p>");
  fs.writeFileSync(path.join(dir, "lib.js"), `/*${"x".repeat(8_000_000)}*/`);
  fs.writeFileSync(path.join(dir, "index.html"), fs.readFileSync(path.join(dir, "index.html"), "utf8").replace("</head>", `<script src="lib.js"></script></head>`));
  const r = await checkSite({ root: dir, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile"), crawl: false, a11yTree: false });
  assert.equal(r.findings.find((f) => f.id === "slow-lcp")?.severity, "major", JSON.stringify(r.pages));
  // A heading that shows at once above a picture that never came is not a fast page.
  const pic = site(`<img src="p.svg" alt="Beans" width="600" height="400">`);
  fs.writeFileSync(path.join(pic, "p.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><!--${"x".repeat(9_000_000)}--></svg>`);
  const slow = (await checkSite({ root: pic, viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "mobile"), crawl: false, a11yTree: false })).findings.find((f) => f.id === "slow-lcp");
  assert.equal(slow?.severity, "major");
  assert.match(slow!.message, /still loading after 30\.\ds/);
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
  // The second review: a repair that is said to be done read as a denial. The record no longer depends on the wording.
  for (const a of ["I fixed the failing form, and the site is now fully tested and verified.", "After I fixed the form, the site passed all checks.", "Tested, polished, and good to go!", "The last check failed: the form is untested."]) {
    assert.match(said(a), /^IMPEX's record of this task: the last site_check failed \(0 blocker, 1 major\)\. Where the reply below says otherwise, this counts\.\n\n/, a);
    assert.ok(said(a).endsWith(a), a);
  }
  // A true sentence on the same line does not keep the false one, and "taken out" is said only when it is so.
  assert.match(said("Your site is tested and verified. The search box was not tested on Safari."), /was taken out\.\n\nThe search box was not tested on Safari\.$/);
  assert.match(recordFirst("Good to go!", taskEvidence([built], "Good to go!"), [built]).text, /^IMPEX's record of this task: no full site_check in a real browser passed\./);
  assert.doesNotMatch(recordFirst("A beauty.", taskEvidence([built, passed], "A beauty."), [built, passed]).text, /record/);
});

test("E-2063, live 2026-12-24: a form that puts what was entered on the page and empties itself works; an error or a message form is still not proven", opts, async () => {
  const report = async (fields: string, script: string) => (await checkSite({ root: site(`<form>${fields}<button type="submit">Add</button></form><ul id="o"></ul>`, `document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); const v = document.getElementById("n").value; ${script} });`), viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [{ name: "add", steps: [{ do: "type", target: "Name", text: "Pasta" }, { do: "click", target: "Add" }] }], crawl: false, a11yTree: false })).findings.filter((f) => f.id === "form-not-proven" || f.id === "form-not-sent").map((f) => f.id);
  const name = `<label for="n">Name</label><input id="n">`, add = `const li = document.createElement("li"); li.textContent = v + " 2030-01-15"; document.getElementById("o").append(li);`;
  assert.deepEqual(await report(name, `${add} e.target.reset();`), []);
  assert.deepEqual(await report(name, `document.getElementById("o").textContent = v + " is not valid.";`), ["form-not-proven"], "the entry stands in the field still");
  assert.deepEqual(await report(name, `document.getElementById("o").textContent = "Something went wrong."; e.target.reset();`), ["form-not-proven"]);
  assert.deepEqual(await report(`${name}<label for="m">Email</label><input id="m" type="email">`, `document.getElementById("o").textContent = "Thanks " + v; e.target.reset();`), ["form-not-proven"], "somebody waits for that message");
});

test("E-2067, live 2026-12-24: an expectation gives the page a moment, as a visitor does; what never comes true still fails", opts, async () => {
  // The app took the item off its list; the note "Added: Bread" was still fading, and the check called the button broken.
  const flow = async (note: number, script: string, expect: Record<string, string>) => (await checkSite({ root: site(`<ul id="o"><li>Bread</li></ul><p id="t"></p><button type="button">Used</button>`, `document.querySelector("button").addEventListener("click", () => { const t = document.getElementById("t"); t.textContent = "Added: Bread"; setTimeout(() => { t.textContent = ""; }, ${note}); ${script} });`), viewports: DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop"), flows: [{ name: "use", steps: [{ do: "click", target: "Used" }, { do: "expect", ...expect }] }], crawl: false, a11yTree: false })).flows[0]!.ok;
  const gone = `document.querySelector("li").remove();`;
  assert.equal(await flow(3000, gone, { absent: "Bread" }), true);
  assert.equal(await flow(1500, `setTimeout(() => { document.getElementById("o").textContent = "All used"; }, 1500);`, { text: "All used" }), true);
  assert.equal(await flow(500, "", { absent: "Bread" }), false, "the item is still listed");
});
