// The site builder in the task's own record (ADR-0206, ADR-0246): what counts as a website or app that was made and tested,
// from the tool answers and never from the model's words, and which words load the site tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deliverableNote, deliverableNudge, deliverableStatus } from "../../src/brain/deliverables.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import { groupsFor } from "../../src/brain/intent.ts";

const step = (tool: string, input: Record<string, unknown>, output = "ok", ok = true): StepRecord => ({ tool, input, ok, output, latencyMs: 1, risk: "reversible" });
const WS = "w-aaaaaaaaaaaa";
const chk = (input: Record<string, unknown>, output: string, ok = true): StepRecord => step("site_check", { workspace: WS, ...input }, output, ok);
const ASK = "Build me a website for my bakery";
const build = (sample = false) => step("site_build", { spec: { name: "Bakery", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Bread", ...(sample ? { sample: true } : {}) }] }] } }, `Built 3 page(s) of "Bakery" in workspace w-aaaaaaaaaaaa${sample ? "\nSample content on: Home: Bread. The site is not publish-ready until the owner gives the real information." : ""}`);
const PASS = "Result: PASS (0 blocker, 0 major, 2 minor, 1 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, wide 1920, dark mode and keyboard, 3 page(s), 0 flow(s), 24s.";
const FAIL = "Result: FAIL (1 blocker, 2 major, 0 minor, 0 info). Tested in headless Chrome";
const STATIC = "Result: PASS (0 blocker, 0 major, 0 minor, 1 info). NOT tested in a browser: only the files were read.";

test("a site built and never tested is a problem that sends the model back once", () => {
  const s = deliverableStatus(ASK, [build()])[0]!;
  assert.equal(s.made, true);
  assert.ok(s.problems.some((p) => /never tested/.test(p)), JSON.stringify(s));
  assert.ok(deliverableNudge([s]));
});

test("a site whose last test failed is not finished, however the model puts it", () => {
  const s = deliverableStatus(ASK, [build(), chk({}, FAIL, false)])[0]!;
  assert.ok(s.problems.some((p) => /still fails/.test(p)));
  const note = deliverableNote([s]);
  assert.match(note, /not finished/);
});

test("a passing test in a real browser counts as checked, and the note stays quiet", () => {
  const s = deliverableStatus(ASK, [build(), chk({}, PASS)])[0]!;
  assert.deepEqual(s.problems, []);
  assert.ok(s.checked.some((c) => /real browser at four widths/.test(c)));
  assert.equal(deliverableNudge([s]), undefined);
});

test("a test that only read the files is said to be unverified, not passed off as a browser test", () => {
  const s = deliverableStatus(ASK, [build(), chk({}, STATIC)])[0]!;
  assert.deepEqual(s.problems, []);
  assert.ok(s.unchecked.some((u) => /no browser ran/.test(u)));
  assert.equal(s.checked.length, 0);
});

test("a build after the last test makes that test stale: the site changed since it was checked", () => {
  const s = deliverableStatus(ASK, [build(), chk({}, PASS), build()])[0]!;
  assert.ok(s.problems.some((p) => /never tested/.test(p)));
});

test("sample content that is still on the site is named in the note", () => {
  const s = deliverableStatus(ASK, [build(true), chk({}, PASS)])[0]!;
  assert.ok(s.unchecked.some((u) => /sample content/.test(u)));
  assert.match(deliverableNote([s]), /sample content/);
});

test("an app is not called tested until its behaviour was clicked through", () => {
  const ask = "build me an app that tracks my habits";
  const build = () => step("site_build", { spec: { kind: "app", name: "Habits", views: [{ slug: "home", title: "Habits", html: "" }] } }, "Built the app of \"Habits\" in workspace w-aaaaaaaaaaaa, folder site/ (5 files)");
  const noFlows = deliverableStatus(ask, [build(), chk({}, PASS)])[0]!;
  assert.ok(noFlows.unchecked.some((u) => /behaviour/.test(u)), JSON.stringify(noFlows));
  const flows = deliverableStatus(ask, [build(), chk({ flows: [{ name: "add", steps: [] }] }, PASS)])[0]!;
  assert.ok(!flows.unchecked.some((u) => /behaviour/.test(u)));
});

test("a site made without the site builder is still judged as before (a page written and never opened)", () => {
  const s = deliverableStatus(ASK, [step("workspace_write", { path: "index.html", content: "<!doctype html><title>x</title>" }, "Wrote index.html")])[0]!;
  assert.equal(s.made, true);
  assert.ok(s.unchecked.some((u) => /never opened|not opened in a browser/.test(u)));
});

test("words that mean building or testing a site load the site tools with the workspace and browser; everyday words do not", () => {
  const groups = ["site", "workspace", "web", "code", "browser", "data", "schedule"].map((name) => ({ name, description: "", tools: [] }));
  const load = (t: string) => groupsFor(t, groups as never);
  for (const t of ["build me a website for my bakery", "make a simple todo web app", "create a landing page for my saas", "test my website on mobile", "run lighthouse on my site", "make me a responsive portfolio site"]) {
    const got = load(t);
    assert.ok(got.includes("site"), `${t} -> ${got}`);
    assert.ok(got.includes("workspace") && got.includes("web"), `${t} needs workspace and web: ${got}`);
  }
  for (const t of ["what's the weather", "make a note on the site map of the office", "fix the bug in parse.ts and run npm test", "remind me to call Dana"]) assert.ok(!load(t).includes("site"), t);
});

test("a partial check, a check of another folder, files edited after the check, and a script are not passed off as a tested site", () => {
  const partial = deliverableStatus(ASK, [build(), chk({ pages: ["index.html"] }, PASS)])[0]!;
  assert.equal(partial.checked.length, 0);
  assert.ok(partial.unchecked.some((u) => /only some pages or widths/.test(u)));
  const narrow = deliverableStatus(ASK, [build(), chk({ viewports: ["desktop"] }, PASS)])[0]!;
  assert.equal(narrow.checked.length, 0);
  const other = deliverableStatus(ASK, [build(), chk({ dir: "other" }, PASS)])[0]!;
  assert.ok(other.problems.some((p) => /never tested/.test(p)), "a check of another folder is no check of this one");
  const edited = deliverableStatus(ASK, [build(), chk({}, PASS), step("workspace_write", { path: "site/index.html", content: "x" })])[0]!;
  assert.equal(edited.checked.length, 0);
  assert.ok(edited.unchecked.some((u) => /changed after the last site_check/.test(u)));
  const staticOnly = deliverableStatus(ASK, [build(), chk({ staticOnly: true }, PASS)])[0]!;
  assert.equal(staticOnly.checked.length, 0);
  // A bot or command-line "app" is not a site, whatever else the task built.
  const script = deliverableStatus("write me a python app that renames my files", [build(), chk({}, PASS)]);
  assert.ok(script.every((s) => !s.checked.some((c) => /real browser/.test(c))));
});

test("a check in another workspace, a write to an unrelated folder, and an old sample build do not decide this site's status", () => {
  // The build named no workspace (its answer does): a passing check of the same folder in another workspace is no evidence.
  const other = deliverableStatus(ASK, [build(), step("site_check", { workspace: "w-bbbbbbbbbbbb" }, PASS)])[0]!;
  assert.ok(other.problems.some((p) => /never tested/.test(p)), JSON.stringify(other));
  // A write to a different folder or workspace after the check leaves the check standing.
  const elsewhere = deliverableStatus(ASK, [build(), chk({}, PASS), step("workspace_write", { workspace: WS, path: "notes/readme.md", content: "x" }), step("workspace_write", { workspace: "w-bbbbbbbbbbbb", path: "site/index.html", content: "x" })])[0]!;
  assert.ok(elsewhere.checked.length > 0 && elsewhere.unchecked.length === 0, JSON.stringify(elsewhere));
  // A write inside the site folder still makes it stale.
  const inside = deliverableStatus(ASK, [build(), chk({}, PASS), step("workspace_edit", { workspace: WS, path: "site/assets/custom.css", old: "a", new: "b" })])[0]!;
  assert.ok(inside.unchecked.some((u) => /changed after the last site_check/.test(u)));
  // Sample content in an earlier build does not follow a rebuild that has the real facts.
  const rebuilt = deliverableStatus(ASK, [build(true), chk({}, PASS), build(), chk({}, PASS)])[0]!;
  assert.ok(!rebuilt.unchecked.some((u) => /sample content/.test(u)), JSON.stringify(rebuilt));
});

test("E-881/E-861: a last build that lost the form, a stopped check, and a picture added after the check are all caught from the tool answers", () => {
  const lost = { ...build(), output: "Built 3 page(s) of \"Bakery\" in workspace w-aaaaaaaaaaaa.\nWARNING: this build LOST what the last build had: a form (it was on wholesale.html; the new build has none). Put it back." };
  const a = deliverableStatus(ASK, [lost, chk({}, PASS)])[0]!;
  assert.ok(a.problems.some((p) => /lost what the build before it had/.test(p) && /form/.test(p)), JSON.stringify(a));
  assert.ok(deliverableNudge([a]));
  const stopped = deliverableStatus(ASK, [build(), chk({}, "Stopped: the task was stopped during the site check, so the browser was closed and nothing is called tested.", false)])[0]!;
  assert.ok(stopped.problems.some((p) => /stopped before it finished/.test(p)), JSON.stringify(stopped));
  const stale = deliverableStatus(ASK, [build(), chk({}, PASS), step("site_image", { workspace: WS, query: "coffee beans", alt: "Beans" }, "Saved assets/img/beans.jpg")])[0]!;
  assert.ok(stale.unchecked.some((u) => /changed after the last site_check/.test(u)), JSON.stringify(stale));
  const stock = deliverableStatus(ASK, [build(), chk({}, `${PASS}\nStock pictures: assets/img/beans.jpg come from Wikimedia Commons and are NOT photographs of the business.`)])[0]!;
  assert.ok(stock.unchecked.some((u) => /stock pictures/.test(u)), JSON.stringify(stock));
});

// E-898: the live site test (2026-12-16) built contact details marked sample, but IMPEX's reply never said they were made up.
const withContact = (contact: Record<string, unknown>) => step("site_build", { spec: { name: "Roast", contact, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee" }] }] } },
  `Built 3 page(s) of "Roast" in workspace w-aaaaaaaaaaaa${contact.source === "sample" ? `\nSample content on: Contact details (${["email", "phone", "address"].filter((f) => contact[f]).join(", ")} made up as an example). The site is not publish-ready until the owner gives the real information.` : ""}`);

test("E-898: contact details marked sample are named in IMPEX's note as made up, in the owner's words", () => {
  const s = deliverableStatus(ASK, [withContact({ email: "hello@example.com", phone: "(415) 555-0123", address: "1 Dock Rd", source: "sample" }), chk({}, PASS)])[0]!;
  assert.ok(s.unchecked.some((u) => /contact details/.test(u) && /made up|example/.test(u) && /email, phone, address/.test(u)), JSON.stringify(s.unchecked));
  assert.match(deliverableNote([s]), /made up/);
});

test("E-898: contact details the owner gave add no caveat line to a tested site", () => {
  const s = deliverableStatus(ASK, [withContact({ phone: "+44 20 7946 0958", source: "owner" }), chk({}, PASS)])[0]!;
  assert.ok(!s.unchecked.some((u) => /contact details/.test(u)), JSON.stringify(s.unchecked));
  assert.equal(deliverableNote([s]), "");
});

test("E-898: a site with no contact details says nothing about them", () => {
  const s = deliverableStatus(ASK, [build(), chk({}, PASS)])[0]!;
  assert.ok(!s.unchecked.some((u) => /contact details/.test(u)));
});

test("E-899: made-up contact details are named even when the site was never tested, or its last test failed or was stopped", () => {
  const contact = { email: "hello@example.com", phone: "(415) 555-0123", source: "sample" };
  for (const steps of [[withContact(contact)], [withContact(contact), chk({}, FAIL, false)], [withContact(contact), chk({}, "Stopped: out of time")]]) {
    const s = deliverableStatus(ASK, steps)[0]!;
    assert.ok(s.problems.length > 0, "the site is still not finished");
    assert.ok(s.unchecked.some((u) => /contact details/.test(u) && /made up/.test(u)), JSON.stringify(s));
    assert.match(deliverableNote([s]), /made up/);
  }
});

test("E-1413: a form that sends to a service is named as never seen to arrive, and a build made from corrections is judged like any other", () => {
  const fixed = step("site_build", { fix: [{ at: "pages.0.title", value: "Home" }] }, `Built 3 page(s) of "Bakery" in workspace ${WS}, folder site/ (9 files): index.html.\nSample content on: Home: Reviews. The site is not publish-ready until the owner gives the real information.`);
  const s = deliverableStatus(ASK, [build(), fixed, chk({}, `${PASS}\nform-delivery-unknown: A form sends to https://formspree.io/f/mqkvyzzo. This check stops the message before it leaves this computer, so nobody has seen one arrive.`)])[0]!;
  assert.deepEqual(s.problems, []);
  assert.ok(s.checked.some((c) => /real browser/.test(c)));
  assert.ok(s.unchecked.some((u) => /sample content[^\n]*Reviews/.test(u)), s.unchecked.join("\n"));
  assert.ok(s.unchecked.some((u) => /nobody has seen a message/.test(u)), s.unchecked.join("\n"));
  const app = deliverableStatus("build me an app that tracks my habits", [step("site_build", { fix: [{ at: "views.0.title", value: "Habits" }] }, `Built the app of "Habits" in workspace ${WS}, folder site/ (5 files)`), chk({}, PASS)])[0]!;
  assert.ok(app.unchecked.some((u) => /behaviour/.test(u)), "the answer says that it is an app");
});
