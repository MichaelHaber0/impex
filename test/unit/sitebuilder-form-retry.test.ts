// The PC's live website run of 2026-12-22 on main 58890260 (E-1299, E-1390, E-1391): 18 site checks of about 80 seconds, eight
// of them only to guess the name of a form's button, then a reply that called the failed site "tested, and verified".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import { recordFirst, taskEvidence } from "../../src/brain/evidence.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { exercisesForm, flowSchema } from "../../src/sitebuilder/flows.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { bistro } from "../fixtures/site-specs.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-retry-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const chrome = findChrome();

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const byName = new Map(siteTools({ store, tenant: "owner", previewPorts: [], closers: [] }).map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolOutput> => {
    const tool = byName.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { store, call };
}
const FORM = `<form id="wholesale-form" method="post" action="mailto:hello@oliveandthyme.test" enctype="text/plain"><p><label for="cafe">Cafe name</label> <input id="cafe" name="cafe" required></p><p><label>Your email <input type="email" name="email" autocomplete="email"></label></p><p><label for="roast">Roast</label> <select id="roast" name="roast"><option value="">Choose one</option><option>House Espresso</option><option>Filter</option></select></p><p><label for="msg">Notes</label> <textarea id="msg" name="msg"></textarea></p><button type="submit" class="btn">Request wholesale prices</button></form>`;
const spec = () => {
  const s = structuredClone(bistro()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  s.pages = [{ slug: "", title: "Wholesale coffee", sections: [{ type: "hero", title: "Wholesale", text: "Fresh coffee for cafes." }, { type: "html", title: "Inquiry", html: FORM }] }];
  s.headerAction = { label: "Ask for prices", href: "index.html" };
  return s;
};
const wsOf = (text: string) => { const m = /w-[a-z0-9]{12}/.exec(text); assert.ok(m, text); return m[0]; };
const readyFlow = (text: string) => flowSchema.parse(JSON.parse(/to pass in flows: (\{.*?\]\})/.exec(text)![1]!));

test("E-1299: a form no flow tested comes with a flow written in the form's own names, ready to pass", async () => {
  const k = kit();
  const built = await k.call("site_build", { spec: spec() });
  const ws = wsOf(built.text);
  const flow = readyFlow((await k.call("site_check", { workspace: ws, staticOnly: true })).text);
  assert.deepEqual(flow.steps, [
    { do: "goto", path: "/index.html" },
    { do: "type", target: "Cafe name", text: "Test" },
    { do: "type", target: "Your email", text: "test@example.com" },
    { do: "select", target: "Roast", option: "House Espresso" },
    { do: "type", target: "Notes", text: "A test message" },
    { do: "click", target: "Request wholesale prices" },
    { do: "expect", sent: true },
  ]);
  assert.equal(exercisesForm(flow, "index.html"), true, "it counts as testing the form");
});

test("E-1299: where the page says something after sending, the flow leaves those words open instead of inventing them", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><body><main><h1>Hi</h1><form action="/thanks.html"><label for="a">Name</label><input id="a"><button>Send it</button></form><form role="search"><input type="search"></form></main></body></html>`);
  const flow = JSON.parse(checkStatic(scanSite(dir), new Findings()).flowFor.get("index.html")!);
  assert.deepEqual(flow.steps.at(-2), { do: "click", target: "Send it" });
  assert.match(flow.steps.at(-1).text, /^PUT HERE/);
});

test("E-1299, E-1390: a wrong name is answered with the real ones, and trying another flow on the same files does not measure every page again", { skip: chrome ? false : "no browser here", timeout: 240_000 }, async () => {
  const k = kit();
  const ws = wsOf((await k.call("site_build", { spec: spec() })).text);
  const type = { do: "type", target: "Cafe name", text: "Blue Door" };
  const wrong = (name: string, ...steps: object[]) => ({ name, steps: [type, ...steps, { do: "expect", text: "Wholesale" }] });
  const first = await k.call("site_check", { workspace: ws, flows: [
    wrong("button", { do: "click", target: "Send Message" }),
    wrong("field", { do: "type", target: "Company", text: "x" }),
    wrong("option", { do: "select", target: "Roast", option: "Espresso & Batch Brew" }),
    wrong("selector", { do: "type", target: "textarea", text: "x" }, { do: "type", target: 'input[name="email"]', text: "a@example.com" }, { do: "click", target: "Request wholesale prices" }),
    { name: "menu at desktop", steps: [{ do: "click", target: "Menu" }] },
    { name: "menu on a phone", viewport: "mobile", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Wholesale" }] },
  ] });
  assert.match(first.text, /No visible control named "Send Message"\. The buttons and links on \/ are: "Request wholesale prices"/);
  assert.match(first.text, /No visible field named "Company"[^\n]*The fields on \/ are: "Cafe name", "Your email", "Roast[^"]*", "Notes"/);
  assert.match(first.text, /No option "Espresso & Batch Brew"\. The options are: "Choose one", "House Espresso", "Filter"/);
  assert.match(first.text, /Flow "selector" \(desktop\): passed/, "a selector that starts with a tag is understood");
  assert.match(first.text, /No visible control named "Menu"\. It is on the page but hidden at this width \(1280px\): [^\n]*viewport: "mobile"/);
  assert.match(first.text, /Flow "menu on a phone" \(mobile\): passed/);
  assert.doesNotMatch(first.text, /"Send Message"\. It is on the page/);
  // Four flows with a wrong name: the site is shown to work (its form was sent, the menu opens on a phone), so they are notes (E-1400).
  assert.match(first.text, /Result: PASS \(0 blocker, 0 major/, first.text);
  assert.equal(first.text.match(/^- \[minor\] flow-wrong /gm)?.length, 4, first.text);
  assert.match(first.text, /cta-below-fold index\.html @mobile 360, tablet 768, desktop 1280, wide 1920: /, "one line for all widths");
  assert.doesNotMatch(first.text, /files are the same/);

  // Whether the pages are measured again is seen on their pictures, not on the clock: a browser may take 20 s to start (E-1393).
  const files = k.store.forTenant("owner").get(ws)!;
  const shot = `reports/site/${(JSON.parse(files.read("reports/site/site-report.json").toString("utf8")).screenshots as Array<{ kind: string; file: string }>).find((x) => x.kind !== "flow")!.file}`;
  files.write(shot, "left alone");
  const flows = [wrong("right", { do: "click", target: "Request wholesale prices" })];
  const second = await k.call("site_check", { workspace: ws, flows });
  assert.match(second.text, /^Result: PASS \(0 blocker, 0 major/, second.text);
  assert.match(second.text, /The files are the same as at the last complete check/);
  assert.equal(files.read(shot).toString("utf8"), "left alone", "no page was opened and photographed again");
  const report = JSON.parse(k.store.forTenant("owner").get(ws)!.read("reports/site/site-report.json").toString("utf8"));
  assert.equal(report.complete, true);
  assert.equal(report.measured, undefined);
  assert.ok(report.screenshots.length > 3 && report.screenshots.every((s: { file: string }) => k.store.forTenant("owner").get(ws)!.exists(`reports/site/${s.file}`)), "its screenshots are still there");
  assert.match((await k.call("site_package", { workspace: ws, dir: "site" })).text, /^Packaged/);
  // A page deleted since the check leaves no newer file behind, and is no part of what was tested.
  const page404 = files.read("site/404.html");
  files.remove("site/404.html");
  await assert.rejects(async () => k.call("site_package", { workspace: ws, dir: "site" }), /changed after its last check/);
  files.write("site/404.html", page404);
  assert.match((await k.call("site_package", { workspace: ws, dir: "site" })).text, /^Packaged/, "the very files that were tested");

  // A changed file is measured in full again, and what is wrong with it is found.
  k.store.forTenant("owner").get(ws)!.write("site/assets/custom.css", "h1{color:#fefefe!important;background:#fff!important}");
  const third = await k.call("site_check", { workspace: ws, flows });
  assert.doesNotMatch(third.text, /files are the same/);
  assert.notEqual(files.read(shot).toString("utf8"), "left alone");
  assert.match(third.text, /\[major\] contrast/);
  // A page part with a major finding is never remembered.
  const fourth = await k.call("site_check", { workspace: ws, flows });
  assert.doesNotMatch(fourth.text, /files are the same/);
  assert.match(fourth.text, /\[major\] contrast/);
});

const step = (s: Partial<StepRecord> & { tool: string }): StepRecord => ({ input: { workspace: "w-abcdefghijkl", dir: "site" }, ok: true, output: "", latencyMs: 0, risk: "reversible", ...s });
const built = step({ tool: "site_build", output: "Built 5 pages" });
const failed = step({ tool: "site_check", ok: false, output: "Result: FAIL (0 blocker, 1 major, 2 minor, 4 info). Tested in headless Chrome at mobile 360" });
const passed = step({ tool: "site_check", output: "Result: PASS (0 blocker, 0 major, 2 minor, 4 info). Tested in headless Chrome at mobile 360" });

test("E-1391: a site whose last check failed is not called verified, however the sentence is worded", () => {
  for (const claim of [
    "Your website is fully built, tested, and verified.", "The site was verified across viewports.", "The website is ready to publish.",
    "All flows passed.", "Everything works.", "The site is fully functional.", "It is production-ready.", "There are no remaining issues.", "The checks passed.",
  ]) {
    const e = taskEvidence([built, passed, failed], claim);
    assert.equal(e.falseClaim, "The answer says the checks passed, but the last site_check failed (0 blocker, 1 major).", claim);
    assert.equal(e.ok, false);
    const led = recordFirst(`Your coffee site has five pages. ${claim}`, e, [built, passed, failed]);
    assert.ok(!led.text.includes(claim), claim);
    assert.match(led.text, /five pages/);
    assert.match(led.text, /^IMPEX's record of this task: the last site_check failed/);
  }
});

test("E-1391: an honest account of a failed check stays as written, and a site that passed may be called verified", () => {
  for (const honest of [
    "I tested the site and the wholesale form was not verified.", "The pages work, but the form has never been tested.", "I tested it at four widths.",
    "The last check failed: the form is untested.", "It is not ready to publish until the form is fixed.", "Your coffee site has five pages.",
  ]) assert.equal(taskEvidence([built, failed], honest).falseClaim, undefined, honest);
  assert.equal(taskEvidence([built, failed, passed], "Your website is fully built, tested, and verified.").falseClaim, undefined);
  assert.equal(taskEvidence([step({ tool: "web_fetch" })], "Everything works.").falseClaim, undefined, "no site was checked");
});

test("E-1397: when a script answered the form, the answer of site_check itself says that delivery was not tested", { skip: chrome ? false : "no Chrome here", timeout: 240_000 }, async () => {
  const k = kit();
  const s = spec();
  s.pages[0].sections[1].html = `<form method="post" action="https://forms.test/x"><p><label for="cafe">Cafe name</label> <input id="cafe" name="cafe" required></p><p><button type="submit">Ask</button></p></form><p id="said"></p>`;
  const ws = wsOf((await k.call("site_build", { spec: s })).text);
  // The own page stands in for a form service: the site's security policy refuses every other address.
  const js = `document.addEventListener("submit", (e) => { e.preventDefault(); fetch("index.html").catch(() => {}).then(() => { document.getElementById("said").textContent = "Thank you"; }); });`;
  k.store.forTenant("owner").get(ws)!.write("site/assets/site.js", js);
  const flows = [{ name: "ask", steps: [{ do: "type", target: "Cafe name", text: "Test" }, { do: "click", target: "Ask" }, { do: "wait", ms: 500 }, { do: "expect", text: "Thank you" }] }];
  const out = await k.call("site_check", { workspace: ws, flows });
  assert.match(out.text, /Flow "ask" \(desktop\): passed/);
  assert.match(out.text, /form-delivery-unknown: The form on index\.html is handled by a script on the page: .* was not tested\./);
});
