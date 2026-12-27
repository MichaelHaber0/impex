// E-1399 (second part), E-1405: site_check remembers the site's flows between checks, also over a restart; it knows which
// site a call means when the workspace is left out; a flow needs no name.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import { deliverableStatus } from "../../src/brain/deliverables.ts";
import { codeGate, taskEvidence } from "../../src/brain/evidence.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { bistro } from "../fixtures/site-specs.ts";

const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-memory-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const opts = { skip: findChrome() ? false : "no browser here", timeout: 300_000 };
const wsOf = (text: string) => { const m = /w-[a-z0-9]{12}/.exec(text); assert.ok(m, text); return m[0]; };

/** One running IMPEX: `again` on the same folder is the same data after a restart. */
function impex(root: string) {
  const store = new WorkspaceStore({ root });
  const tools = new Map(siteTools({ store, tenant: "owner", previewPorts: [], closers: [] }).map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>, sessionId = "talk"): Promise<ToolOutput> => {
    const ctx = { signal: new AbortController().signal, now: Date.now, sessionId, fetch: (() => { throw new Error("no network in unit tests"); }) as never } as ToolContext;
    const tool = tools.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { call, tools, files: (id: string) => store.forTenant("owner").get(id)! };
}
const spec = () => {
  const s = structuredClone(bistro()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  s.pages = [{ slug: "", title: "Olive and Thyme", sections: [{ type: "hero", title: "Olive and Thyme", text: "Slow food in the old town." }, { type: "html", title: "When we are open", html: '<p><button type="button" class="btn" id="show">Show the hours</button></p><p id="hours">Ask us</p>' }] }];
  s.headerAction = { label: "Open hours", href: "index.html" };
  return s;
};
const script = (says: string) => `document.getElementById("show").addEventListener("click", () => { document.getElementById("hours").textContent = ${JSON.stringify(says)}; });`;

test("E-1399: a flow that failed belongs to the site: left out of the next check, after a restart too, it runs again until it passes", opts, async () => {
  const root = tmp(), first = impex(root);
  const ws = wsOf((await first.call("site_build", { spec: spec() })).text);
  first.files(ws).write("site/assets/main.js", script("Closed"));
  const flow = { name: "opening hours", steps: [{ do: "click", target: "Show the hours" }, { do: "expect", text: "Open from 8" }] };
  const failed = await first.call("site_check", { workspace: ws, flows: [flow] });
  assert.match(failed.text, /^Result: FAIL \(0 blocker, 1 major/);

  const later = impex(root);
  const without = await later.call("site_check", { workspace: ws });
  assert.match(without.text, /^Result: FAIL \(0 blocker, 1 major/, without.text);
  assert.match(without.text, /Flow "opening hours" \(desktop, from an earlier check\): FAILED at step 2/);
  assert.match(without.text, /\[major\] flow-failed[^\n]*failed at an earlier check, was left out of this one, and still fails/);
  assert.equal(without.failed, true);

  later.files(ws).write("site/assets/main.js", script("Open from 8"));
  const fixed = await later.call("site_check", { workspace: ws });
  assert.match(fixed.text, /^Result: PASS \(0 blocker, 0 major/, fixed.text);
  assert.match(fixed.text, /^For your answer, this is what the pages hold; say of nothing else that it is there: Olive and Thyme: a headline, a text of 6 words, markup of its own\./m, "the last word before an answer that is written without a package (E-1981)");
  assert.doesNotMatch(without.text, /this is what the pages hold/, "a site that failed gets worked on first");
  assert.match(fixed.text, /Flow "opening hours" \(desktop, from an earlier check\): passed/);
  assert.match((await later.call("site_package", { workspace: ws })).text, /^Packaged/);
  assert.equal(later.files(ws).read("dist/site.zip").includes("flows.json"), false, "what the check remembers is not part of the site");

  // Asking again about the very same files takes the page part of the last check, flows given or not.
  const same = await later.call("site_check", { workspace: ws });
  assert.match(same.text, /The files are the same as at the last complete check/);
  assert.match(same.text, /^Result: PASS/);

  // What cannot be read is no memory; the check runs all the same.
  later.files(ws).write("site/.site/flows.json", '{"flows":[{"flow":{"name":"x","steps":[{"do":"run","code":"1"}]},"passed":true}]}');
  assert.match((await later.call("site_check", { workspace: ws })).text, /^Result: PASS \(0 blocker, 0 major[^\n]* 0 flow\(s\)/);
});

test("E-1399: a check of one page or of the files only neither runs nor forgets the flows", async () => {
  const k = impex(tmp());
  const ws = wsOf((await k.call("site_build", { spec: spec() })).text);
  const kept = { flows: [{ flow: { name: "opening hours", steps: [{ do: "click", target: "Show the hours" }, { do: "expect", text: "Open" }] }, passed: false }] };
  k.files(ws).write("site/.site/flows.json", JSON.stringify(kept));
  await k.call("site_check", { workspace: ws, staticOnly: true });
  assert.deepEqual(JSON.parse(k.files(ws).read("site/.site/flows.json").toString("utf8")), kept);
  // The owner asked for something to go: what worked with it is no longer owed.
  const passed = { flows: [{ ...kept.flows[0], passed: true }] };
  k.files(ws).write("site/.site/flows.json", JSON.stringify(passed));
  await k.call("site_build", { workspace: ws, spec: spec() });
  assert.deepEqual(JSON.parse(k.files(ws).read("site/.site/flows.json").toString("utf8")), passed, "a rebuild keeps them");
  await k.call("site_build", { workspace: ws, spec: spec(), removed: "the owner wants no hours on the site" });
  assert.deepEqual(JSON.parse(k.files(ws).read("site/.site/flows.json").toString("utf8")), kept);
});

test("E-1405: without a workspace a call means the site this conversation built last; another conversation is told which sites exist", async () => {
  const k = impex(tmp());
  await assert.rejects(k.call("site_check", { staticOnly: true }), /No site was built in this conversation yet: run site_build first/);
  const ws = wsOf((await k.call("site_build", { spec: spec() })).text);
  const checked = await k.call("site_check", { staticOnly: true });
  assert.match(checked.text.split("\n")[1]!, new RegExp(`^Checked: site/ in workspace ${ws}\\.$`));
  assert.match((await k.call("site_preview", { action: "status" })).text, /No preview running/);
  await assert.rejects(k.call("site_package", {}), /not a complete test/);
  await assert.rejects(k.call("site_check", { staticOnly: true }, "other"), new RegExp(`Say which one with workspace: ${ws} \\("Site: [^"]+"\\)`));
  await assert.rejects(k.call("site_check", { dir: "shop", staticOnly: true }), /No site was built in shop\/ in this conversation/);
  await assert.rejects(k.call("site_check", { workspace: "w-aaaaaaaaaaaa" }), /No workspace w-aaaaaaaaaaaa here/);
  // Whether the pages of that site come from outside is asked of the same workspace.
  const check = k.tools.get("site_check")!;
  assert.equal(check.untrustedFor!({ dir: "site" }), false);
  k.files(ws).markUntrusted(["site/quote.html"]);
  assert.equal(check.untrustedFor!({ dir: "site" }), true);
});

test("E-1983, live 2026-12-24: a workspace that cannot be an id is none: the description is built, not refused, and the calls after it find the site", async () => {
  // A model that knows no id yet makes one up from the site's name; its whole description came back as "Invalid input" for that.
  const k = impex(tmp()), made = "w-coffee-roaster";
  await assert.rejects(k.call("site_check", { workspace: made, staticOnly: true }), /No site was built in this conversation yet: run site_build first/);
  const built = await k.call("site_build", { workspace: made, spec: spec() }), ws = wsOf(built.text);
  assert.match(built.text, /^Built 1 page/);
  assert.equal(wsOf((await k.call("site_build", { workspace: "Olive & Thyme", fix: [{ at: "tagline", value: "Slow food" }] })).text), ws, "a correction goes to the site this conversation built");
  assert.match((await k.call("site_check", { workspace: made, staticOnly: true })).text.split("\n")[1]!, new RegExp(`^Checked: site/ in workspace ${ws}\\.$`));
  await assert.rejects(k.call("site_package", { workspace: "" }), /not a complete test/);
  assert.match((await k.call("site_preview", { workspace: made, action: "status" })).text, /No preview running/);
  k.files(ws).markUntrusted(["site/quote.html"]);
  assert.equal(k.tools.get("site_check")!.untrustedFor!({ workspace: made, dir: "site" }), true, "and whose pages came from outside is asked of the same site");
  // One that could be an id may be a slip of the pen in one of several: nothing is guessed there.
  await assert.rejects(k.call("site_build", { workspace: "w-aaaaaaaaaaaa", spec: spec() }), /No workspace w-aaaaaaaaaaaa here/);
});

test("E-1405: the record knows the site of a check whose workspace was left out", () => {
  const w = "w-abcdefghijkl", other = "w-zzzzzzzzzzzz";
  const step = (tool: string, input: object, output: string, ok = true): StepRecord => ({ tool, input, output, ok, latencyMs: 0, risk: "reversible" });
  const build = step("site_build", { spec: { name: "Olive" } }, `Built 1 page(s) of "Olive" in workspace ${w}, folder site/ (9 files): index.html.`);
  const pass = (at: string) => step("site_check", { dir: "site" }, `Result: PASS (0 blocker, 0 major, 0 minor, 0 info). Tested in headless Chrome at mobile 360, 1 page(s), 0 flow(s), 9s.\nChecked: site/ in workspace ${at}.`);
  const fail = step("site_check", { workspace: w }, `Result: FAIL (0 blocker, 1 major, 0 minor, 0 info). Tested in headless Chrome at mobile 360, 1 page(s), 0 flow(s), 9s.\nChecked: site/ in workspace ${w}.`, false);
  const site = (steps: StepRecord[]) => deliverableStatus("Build me a website for a restaurant", steps)[0]!;
  assert.deepEqual(site([build, pass(w)]).problems, []);
  assert.ok(site([build, pass(w)]).checked.length > 0);
  assert.match(site([build, pass(other)]).problems.join(), /never tested/, "a check of another site is no test of this one");
  assert.equal(taskEvidence([build, fail, pass(w)], "The site is built and tested.").ok, true);
  assert.equal(taskEvidence([build, fail, pass(other)], "The site is built and tested.").ok, false);
  // The same when a call named one that cannot be an id (E-1983): what counts is the workspace its answer names.
  const named = (x: StepRecord): StepRecord => ({ ...x, input: { ...(x.input as object), workspace: "w-coffee-roaster" } });
  assert.deepEqual(site([named(build), pass(w)]).problems, []);
  assert.deepEqual(site([build, named(pass(w))]).problems, []);
  assert.match(site([named(build), named(pass(other))]).problems.join(), /never tested/);
  assert.equal(taskEvidence([named(build), fail, named(pass(w))], "The site is built and tested.").ok, true);
  assert.equal(taskEvidence([named(build), fail, named(pass(other))], "The site is built and tested.").ok, false);
  // A script of the site that was changed, and a picture that did not come, belong to that site as well.
  const wrote = step("workspace_write", { workspace: w, path: "site/assets/main.js", content: "x" }, `Wrote site/assets/main.js (1 bytes) in workspace ${w}.`);
  for (const check of [pass, (at: string) => named(pass(at))]) {
    assert.equal(codeGate([build, wrote, check(w)]).ok, true, codeGate([build, wrote, check(w)]).why);
    assert.equal(codeGate([build, wrote, check(other)]).ok, false);
  }
  const noPicture = step("site_image", { workspace: "w-coffee-roaster", query: "beans", alt: "Beans" }, "Tool site_image failed: Wikimedia Commons refused the search.", false);
  assert.equal(taskEvidence([noPicture, build, pass(w)], "The site is built and tested, without a picture.").ok, true);
});

test("E-1405: a flow without a name is named after what it does", opts, async () => {
  const k = impex(tmp());
  const ws = wsOf((await k.call("site_build", { spec: spec() })).text);
  k.files(ws).write("site/assets/main.js", script("Open from 8"));
  const r = await k.call("site_check", { flows: [{ steps: [{ do: "goto", path: "/" }, { do: "click", target: "Show the hours" }, { do: "expect", text: "Open from 8" }] }, { name: "x".repeat(90), steps: [{ do: "expect", text: "Slow food" }] }] });
  assert.match(r.text, /Flow "goto \/, click Show the hours" \(desktop\): passed/, r.text);
  assert.match(r.text, new RegExp(`Flow "x{60}" \\(desktop\\): passed`));
});
