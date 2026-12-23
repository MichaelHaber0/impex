// E-872: a watched site can also be opened in a real browser (layout, script errors, flows), not only read from its files.
// The browser is a stand-in here (a plain function that returns a report), so the rules are tested without Chrome: when
// the pages are opened again, what counts as broken, and what is said when nothing could be opened. The last test uses
// the real one on a real page and is skipped where no Chrome is installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import type { OpenSite } from "../../src/maintenance/site-browser.ts";
import { maintenanceTools } from "../../src/maintenance/tools.ts";
import { grant, harness, read } from "../fixtures/maintenance/harness.ts";

const MIN = 60_000, DAY = 24 * 60 * MIN;
type Report = Awaited<ReturnType<OpenSite>>;
type Finding = Report["findings"][number];
const f = (id: string, severity: Finding["severity"], more: Partial<Finding> = {}): Finding => ({ id, severity, category: "functional", message: `${id} seen`, fix: "", page: "index.html", ...more });
const good = (): Report => ({ verification: "browser", findings: [f("target-tight", "minor")], notes: [] });

/** A stand-in browser: `report` is what it finds, `calls` how often the pages were opened. */
function standIn(report: () => Report = good) {
  const calls: Array<Parameters<OpenSite>[0]> = [];
  const s = { report, calls, open: (async (o) => { calls.push(o); return s.report(); }) as OpenSite };
  return s;
}

test("E-872: a site check opens a browser only when asked to", async () => {
  const h = harness(), b = standIn();
  const m = h.make({ openSite: b.open });
  const p = m.add({ name: "Files only", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages" }] });
  assert.equal((await m.runHealthCycle(p.id)).status, "healthy");
  assert.equal(b.calls.length, 0);
});

test("E-872: a healthy site is opened again when its files change or a day has passed, not every 15 minutes", async () => {
  const h = harness(), b = standIn();
  const m = h.make({ openSite: b.open });
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages", browser: true }] });
  assert.equal((await m.runHealthCycle(p.id)).status, "healthy");
  assert.equal(b.calls.length, 1);
  assert.match(m.state(p.id)!.last[0]!.output, /opened in a real browser/);
  for (let i = 0; i < 4; i++) { h.clock.t += 15 * MIN; assert.equal((await m.runHealthCycle(p.id)).status, "healthy"); }
  assert.equal(b.calls.length, 1, "the same files show the same pages");
  assert.match(m.state(p.id)!.last[0]!.output, /files are the same since/, "and the result says when they were really opened");
  fs.appendFileSync(path.join(h.site, "menu.html"), "\n<!-- edited -->\n");
  h.clock.t += 15 * MIN;
  await m.runHealthCycle(p.id);
  assert.equal(b.calls.length, 2, "changed files are opened at the next check");
  h.clock.t += DAY;
  await m.runHealthCycle(p.id);
  assert.equal(b.calls.length, 3, "and once a day in any case");
});

test("E-872: a script error only a browser can see is confirmed, investigated, repaired and tested in the browser again", async () => {
  const h = harness(), b = standIn();
  const m = h.make({ openSite: b.open });
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages", browser: true }], regression: "node regress.mjs" });
  grant(h, m, p.id, "edit_files");
  assert.equal((await m.runHealthCycle(p.id)).status, "healthy");
  const css = Object.keys(m.state(p.id)!.green!.manifest.files).find((x) => x.endsWith(".css"))!;
  const before = read(h.site, css);
  fs.appendFileSync(path.join(h.site, css), "\nbody{width:3000px}\n");
  b.report = () => ({ verification: "browser", findings: [f("overflow-x", "major", { category: "layout", viewport: "mobile 360" }), f("console-error", "major", { message: "ReferenceError: menu is not defined" })], notes: [] });
  h.clock.t += 15 * MIN;
  assert.equal((await m.runHealthCycle(p.id)).action, "suspect");
  h.clock.t += 2 * MIN;
  const c = await m.runHealthCycle(p.id);
  assert.equal(c.action, "repair_started");
  assert.equal(b.calls.length, 3, "the second look opens the pages again: one bad load is not an outage");
  const out = m.state(p.id)!.outage!;
  assert.deepEqual([...out.evidence.failing[0]!.findings!].sort(), ["console-error index.html", "overflow-x index.html (mobile 360)"]);
  assert.match(h.goals.list[0]!.objective, /ReferenceError: menu is not defined/);
  // The repair says done but changed nothing: the pages are not opened a third time for the same files, and it is not fixed.
  h.goals.finish(h.goals.list[0]!.id, "done");
  h.clock.t += MIN;
  assert.equal((await m.runHealthCycle(p.id)).action, "repair_started", "a second attempt");
  assert.equal(b.calls.length, 3);
  assert.equal(m.state(p.id)!.outage!.attempts[0]!.outcome, "not_fixed");
  // The second attempt really repairs it.
  fs.writeFileSync(path.join(h.site, css), before);
  b.report = good;
  h.goals.finish(h.goals.list[1]!.id, "done");
  h.clock.t += MIN;
  assert.equal((await m.runHealthCycle(p.id)).action, "repaired");
  assert.equal(b.calls.length, 4, "a repair is tested in the browser, not from an older look");
});

test("E-872: what was never tested, or only slow on a busy computer, is not something that broke", async () => {
  const h = harness();
  const b = standIn(() => ({ verification: "browser", findings: [f("form-not-exercised", "major"), f("pages-not-opened", "major"), f("slow-lcp", "major", { category: "performance" })], notes: [] }));
  const m = h.make({ openSite: b.open });
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages", browser: true }] });
  assert.equal((await m.runHealthCycle(p.id)).status, "healthy");
});

test("E-872: without a browser, or when it does not finish, the file check stands and the reason is recorded", async () => {
  const h = harness();
  const b = standIn(() => ({ verification: "static", findings: [], notes: ["No Chrome, Edge or Chromium on this computer (set IMPEX_BROWSER_PATH to one), so only the checks that need no browser can run."] }));
  const m = h.make({ openSite: b.open });
  const p = m.add({ name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", name: "pages", browser: true }] });
  assert.equal((await m.runHealthCycle(p.id)).status, "healthy");
  assert.match(m.state(p.id)!.last[0]!.note!, /^not opened in a browser: No Chrome, Edge or Chromium/);
  assert.match(m.statusLines(p.id).join("\n"), /pages: not opened in a browser: No Chrome/);
  // The files are still checked, and a broken link is still an outage.
  fs.rmSync(path.join(h.site, "menu.html"));
  h.clock.t += 15 * MIN;
  assert.equal((await m.runHealthCycle(p.id)).action, "suspect");

  // A site too large for the time limit: said, tried twice, then once a day.
  const h2 = harness();
  const slow = standIn(() => ({ verification: "browser", findings: [f("console-error", "major")], notes: [], stopped: true }));
  const m2 = h2.make({ openSite: slow.open });
  const q = m2.add({ name: "Big", kind: "site", folder: h2.site, checks: [{ type: "site", name: "pages", browser: true }] });
  for (let i = 0; i < 5; i++) { assert.equal((await m2.runHealthCycle(q.id)).status, "healthy"); h2.clock.t += 15 * MIN; }
  assert.equal(slow.calls.length, 2);
  assert.match(m2.state(q.id)!.last[0]!.note!, /not opened in a browser: it was not finished after 5 minutes/);
  // A browser that cannot start is not the site's fault either.
  slow.report = () => { throw new Error("spawn EACCES"); };
  h2.clock.t += DAY;
  assert.equal((await m2.runHealthCycle(q.id)).status, "healthy");
  assert.match(m2.state(q.id)!.last[0]!.note!, /spawn EACCES/);
});

test("E-872: maintenance_watch takes the browser and the flows of site_check, says when there is no browser here, and refuses a flow it cannot read", async () => {
  const h = harness(), b = standIn();
  const m = h.make({ openSite: b.open });
  const [watch] = maintenanceTools(m, { noBrowser: () => "No Chrome here" });
  const flow = { name: "opens the menu", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Starters" }] };
  const input = watch!.input.parse({ action: "add", name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", browser: true, flows: [flow] }] });
  const said = String(await watch!.run(input as never, {} as never));
  assert.match(said, /No Chrome here/);
  assert.match(said, /only its files are checked/);
  const p = m.list()[0]!;
  await m.runHealthCycle(p.id);
  assert.deepEqual(b.calls[0]!.flows, [flow]);
  m.remove(p.id);
  const bad = watch!.input.parse({ action: "add", name: "Olive", kind: "site", folder: h.site, checks: [{ type: "site", browser: true, flows: [{ name: "x", steps: [{ do: "fly" }] }] }] });
  await assert.rejects(async () => watch!.run(bad as never, {} as never), /flow "x" .*site_check/);
  assert.equal(m.list().length, 0);
});

test("E-872: the real browser finds a script error the file check cannot see", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 120_000 }, async () => {
  const h = harness();
  const dir = path.join(h.root, "sites", "small");
  fs.mkdirSync(dir, { recursive: true });
  const page = (script: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Olive and Thyme</title><meta name="description" content="A small neighbourhood restaurant with a short menu that changes every week."><link rel="icon" href="icon.svg"></head><body><main><h1>Olive and Thyme</h1><p>We cook a short menu that changes every week, from what the market has. Come and eat with us in the evening.</p><button id="more" type="button" style="min-height:48px;min-width:160px">Show the menu</button><p id="menu" hidden>Bean soup, roast chicken and lemon cake.</p></main><script src="app.js"></script></body></html>${script}`;
  fs.writeFileSync(path.join(dir, "index.html"), page(""));
  fs.writeFileSync(path.join(dir, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#264"/></svg>`);
  fs.writeFileSync(path.join(dir, "app.js"), `document.getElementById("more").addEventListener("click", () => { document.getElementById("menu").hidden = false; });\n`);
  const m = h.make();
  const flow = { name: "shows the menu", steps: [{ do: "click" as const, target: "Show the menu" }, { do: "expect" as const, text: "Bean soup" }] };
  const p = m.add({ name: "Small", kind: "site", folder: dir, checks: [{ type: "site", name: "pages", browser: true, flows: [flow] }] });
  const first = await m.runHealthCycle(p.id);
  assert.equal(first.status, "healthy", JSON.stringify(m.state(p.id)!.last));
  assert.equal(m.state(p.id)!.last[0]!.note, undefined);
  fs.writeFileSync(path.join(dir, "app.js"), `document.getElementById("mroe").addEventListener("click", () => {});\n`);
  h.clock.t += 15 * MIN;
  assert.equal((await m.runHealthCycle(p.id)).action, "suspect");
  const failing = m.state(p.id)!.last[0]!;
  assert.ok(failing.findings!.some((x) => x.startsWith("console-error")), failing.output);
  assert.ok(failing.findings!.some((x) => x.startsWith("flow-failed")), failing.output);
});
