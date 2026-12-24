// Defects the first live run of the website builder found on the owner's PC (2026-12-13, E-881, E-883, E-884, E-885): a build
// that silently lost the wholesale form, a form no flow ever tested, custom CSS whose undefined colour names made product names
// invisible in dark mode, and a spec sent as a JSON string six times in a row. Static checks only: no browser needed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { bistro } from "../fixtures/site-specs.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never };
const roots: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "site-live-")); roots.push(d); return d; };
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

function kit(o: { said?: string } = {}) {
  const store = new WorkspaceStore({ root: tmp() });
  const tools = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs"), ...(o.said ? { ownerWords: () => ({ said: o.said! }) } : {}) });
  const byName = new Map(tools.map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolOutput> => {
    const tool = byName.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  return { store, call };
}
const wsOf = (text: string) => /w-[a-z0-9]{12}/.exec(text)![0];
const withForm = () => structuredClone(bistro()) as any; // the bistro's contact page holds a real form; eslint-disable-line @typescript-eslint/no-explicit-any
const withoutForm = () => { const s = withForm(); s.pages = s.pages.map((p: any) => (p.slug === "contact" ? { ...p, sections: [{ type: "text", title: "Call us", body: "Phone us to book a table." }] } : p)); return s; }; // eslint-disable-line @typescript-eslint/no-explicit-any

test("E-885: a spec sent as a JSON string is read, not rejected", async () => {
  const k = kit();
  const out = await k.call("site_build", { spec: JSON.stringify(bistro()) });
  assert.match(out.text, /^Built /);
});

test("E-881: a rebuild that loses the form the last build had says so, site_check fails it, and putting it back (or saying why it went) clears it", async () => {
  const k = kit();
  const first = await k.call("site_build", { spec: withForm() });
  const ws = wsOf(first.text);
  assert.doesNotMatch(first.text, /LOST/);
  const second = await k.call("site_build", { workspace: ws, spec: withoutForm() });
  assert.match(second.text, /WARNING: this build LOST what the last build had: a form/);
  const check = await k.call("site_check", { workspace: ws, staticOnly: true });
  assert.match(check.text, /feature-dropped/);
  assert.match(check.text, /Result: FAIL/);
  const again = await k.call("site_build", { workspace: ws, spec: withoutForm() });
  assert.match(again.text, /LOST/, "building the same loss again does not make it go away");
  const back = await k.call("site_build", { workspace: ws, spec: withForm() });
  assert.doesNotMatch(back.text, /LOST/);
  assert.doesNotMatch((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /feature-dropped/);
  const gone = await k.call("site_build", { workspace: ws, spec: withoutForm(), removed: "the owner asked to take the form out" });
  assert.match(gone.text, /Removed on purpose, as you said: the owner asked/);
  assert.doesNotMatch(gone.text, /LOST/);
  assert.doesNotMatch((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /feature-dropped/);
});

test("E-1987: what nobody asked for may go with a reason; a form the owner asked for may not", async () => {
  // Run live: two pages the owner never asked for were gone, and the model was told to put them back "unless the owner asked for it to go".
  const said = "A website for the Bistro, with a menu page and a table booking form", k = kit({ said });
  const extra = () => { const s = withForm(); s.pages.push({ slug: "why-us", title: "Why us", sections: [{ type: "text", body: "Two cooks, one oven and a short menu that changes with the season. Nothing on it travels far." }] }); return s; };
  const ws = wsOf((await k.call("site_build", { spec: extra() })).text);
  const less = await k.call("site_build", { workspace: ws, spec: withForm() });
  assert.match(less.text, /WARNING: this build LOST what the last build had: the page why-us\.html\. If the owner asked for it, put it back\. If it was your own idea or a mistake, call site_build with nothing but removed: "why it went"/, less.text);
  assert.match((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /feature-dropped[^\n]*If the owner asked for it, put it back/);
  const said1 = await k.call("site_build", { workspace: ws, removed: "a page of my own that says nothing new" });
  assert.doesNotMatch(said1.text, /LOST/);
  assert.match(said1.text, /Removed on purpose, as you said: a page of my own/);
  const check = (await k.call("site_check", { workspace: ws, staticOnly: true })).text;
  assert.doesNotMatch(check, /feature-dropped/);
  assert.match(check, /feature-removed: Taken out on purpose: the page why-us\.html\. The reason given: "a page of my own that says nothing new"/, check);
  // The booking form is what they asked for: no reason of the model's own does.
  const none = await k.call("site_build", { workspace: ws, spec: withoutForm(), removed: "a phone number is enough" });
  assert.match(none.text, /WARNING: this build LOST what the last build had: a form/, none.text);
  assert.match(none.text, /form they asked for is not there yet/);
  assert.match((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /feature-dropped/);
});

// Live run 6 (2026-12-24): a page had a "Get in touch" form and the wholesale form they asked for. The model made one of the two, the build
// called that a loss, and two checks failed the finished site for nothing else.
const CAFES = "Build me a website for a small coffee roaster: a shop page, an about page, and a wholesale inquiry form for cafes.";
const ask = (title: string, more: Record<string, unknown> = {}) => ({ type: "contact", title, fields: [{ label: "Business name", required: true }, { label: "Email", type: "email", required: true }, { label: "What do you need", type: "textarea" }], ...more });
const roaster = (sections: unknown[], pages: unknown[] = []) => ({ name: "Northfield Coffee", contact: { email: "hello@example.com", source: "sample" }, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee roasted on Tuesdays", text: "Small batches for homes and cafes, packed the same day and sent the next morning." }] }, { slug: "contact", title: "Contact", sections: [{ type: "text", body: "Write to us about coffee, a visit or an order for your cafe. We read every message and answer it within two days." }, ...sections] }, ...pages] });

test("E-2051: two forms made one lose nothing while the form they asked for is still there", async () => {
  const k = kit({ said: CAFES }), ws = wsOf((await k.call("site_build", { spec: roaster([ask("Get in touch"), ask("Wholesale inquiry")]) })).text);
  const one = await k.call("site_build", { workspace: ws, spec: roaster([ask("Wholesale inquiry")]) });
  assert.doesNotMatch(one.text, /LOST/, one.text);
  assert.match(one.text, /One form fewer than before \(it was on contact\.html, contact\.html; the new build has 1 on contact\.html\)\. The one the owner asked for is there, so nothing has to be put back\./);
  assert.doesNotMatch((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /feature-dropped|feature-removed/);
  // What was let go is not held against the next build either.
  assert.doesNotMatch((await k.call("site_build", { workspace: ws, spec: roaster([ask("Wholesale inquiry")]) })).text, /LOST|One form fewer/);
});

test("E-2051: the form they asked for is a loss in every other case, whatever is said about it", async () => {
  const both = [ask("Get in touch about anything, wholesale too"), ask("Wholesale inquiry")];
  // The other form stays, and talks about wholesale: the one they asked for went.
  const k = kit({ said: CAFES }), ws = wsOf((await k.call("site_build", { spec: roaster(both) })).text);
  assert.match((await k.call("site_build", { workspace: ws, spec: roaster([both[0]]) })).text, /LOST what the last build had: a form/);
  assert.match((await k.call("site_build", { workspace: ws, spec: roaster([both[0]]) })).text, /LOST what the last build had: a form/, "the same loss again does not make it go away");
  // No form at all.
  const n = kit({ said: CAFES }), empty = wsOf((await n.call("site_build", { spec: roaster([ask("Wholesale inquiry")]) })).text);
  assert.match((await n.call("site_build", { workspace: empty, spec: roaster([]) })).text, /LOST what the last build had: a form/);
  // They asked for two by name: one form is one too few.
  const t = kit({ said: `${CAFES} Also a contact form.` }), two = wsOf((await t.call("site_build", { spec: roaster([ask("Get in touch"), ask("Wholesale inquiry")]) })).text);
  assert.match((await t.call("site_build", { workspace: two, spec: roaster([ask("Wholesale inquiry")]) })).text, /LOST what the last build had: a form/);
  // They named no form, or nobody knows what they said: the model has to give its reason, as before.
  for (const said of ["A website for a coffee roaster where cafes can get in touch.", undefined]) {
    const u = kit(said ? { said } : {}), id = wsOf((await u.call("site_build", { spec: roaster([ask("Get in touch"), ask("Wholesale inquiry")]) })).text);
    assert.match((await u.call("site_build", { workspace: id, spec: roaster([ask("Wholesale inquiry")]) })).text, /LOST what the last build had: a form/, String(said));
  }
});

test("E-883: a form the model wrote and no flow ever filled in fails the check (major); the generated contact form is only a minor note", async () => {
  const k = kit();
  const ws = wsOf((await k.call("site_build", { spec: withForm() })).text);
  const none = await k.call("site_check", { workspace: ws, staticOnly: true });
  assert.match(none.text, /\[minor\] form-not-exercised/);
  assert.doesNotMatch(none.text, /\[major\] form-not-exercised/);
  const own = structuredClone(withForm());
  own.pages.push({ slug: "wholesale", title: "Wholesale", sections: [{ type: "hero", title: "Wholesale", text: "For cafes" }, { type: "html", title: "Inquiry", html: '<form id="wholesale-form" method="post" action="https://forms.acme-roasters.net/f"><label for="biz">Business</label><input id="biz" name="biz"><button type="submit">Send</button></form>' }] });
  const b2 = await k.call("site_build", { spec: own }); assert.match(b2.text, /^Built/, b2.text);
  const w2 = wsOf(b2.text);
  const major = await k.call("site_check", { workspace: w2, staticOnly: true });
  assert.match(major.text, /\[major\] form-not-exercised/);
  assert.match(major.text, /wholesale\.html/);
  const nothing = kit();
  const plain = wsOf((await nothing.call("site_build", { spec: withoutForm() })).text);
  assert.doesNotMatch((await nothing.call("site_check", { workspace: plain, staticOnly: true })).text, /form-not-exercised/);
});

test("E-884: custom CSS that uses a colour name the design system does not define is a major finding; the system's own names are fine", async () => {
  const k = kit();
  const ws = wsOf((await k.call("site_build", { spec: bistro() })).text);
  const store = k.store.forTenant("owner").get(ws)!;
  store.write("site/assets/custom.css", ".product-card h3{color:var(--heading-missing,#111111)}.product-card{background:var(--bg,#fff);color:var(--text,#111)}");
  const bad = await k.call("site_check", { workspace: ws, staticOnly: true });
  assert.match(bad.text, /undefined-token/);
  assert.match(bad.text, /--heading-missing/);
  assert.doesNotMatch(bad.text, /var\(--bg\b/, "--bg is defined, only the unknown name is blamed");
  store.write("site/assets/custom.css", ".product-card h3{color:var(--heading,#111111)}.product-card{background:var(--card);color:var(--fg)}.badge2{background:var(--primary);color:var(--on-primary)}");
  assert.doesNotMatch((await k.call("site_check", { workspace: ws, staticOnly: true })).text, /undefined-token/, "--heading, --card, --fg, --primary and --on-primary are defined for both schemes");
});

import { exercisesForm, type Flow } from "../../src/sitebuilder/flows.ts";

test("a form counts as tested only by a flow that types, submits and expects something, on that page (review of 47998cb)", () => {
  const good: Flow = { name: "contact", steps: [{ do: "goto", path: "/contact.html" }, { do: "type", target: "Email", text: "a@b.co" }, { do: "click", target: "Send" }, { do: "expect", text: "Thanks" }] };
  assert.equal(exercisesForm(good, "contact.html"), true);
  assert.equal(exercisesForm(good, "wholesale.html"), false, "another page's form is not covered");
  assert.equal(exercisesForm({ name: "look", steps: [{ do: "goto", path: "/contact.html" }, { do: "expect", text: "Contact" }] }, "contact.html"), false, "an expect alone");
  assert.equal(exercisesForm({ name: "type only", steps: [{ do: "type", target: "Email", text: "x" }, { do: "expect", text: "x" }] }, "index.html"), false, "typed but never submitted");
  assert.equal(exercisesForm({ name: "no check", steps: [{ do: "type", target: "Email", text: "x", submit: true }] }, "index.html"), false, "submitted but nothing expected");
  assert.equal(exercisesForm({ name: "todo", steps: [{ do: "type", target: "New task", text: "milk", submit: true }, { do: "expect", text: "milk" }] }, "index.html"), true);
});

import { htmlProblem } from "../../src/sitebuilder/spec.ts";
import { checkStatic, } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { scanSite } from "../../src/sitebuilder/check-static.ts";

test("a model cannot dress its own form as the generated one, or hide it with a search input (review of 47998cb)", () => {
  assert.match(htmlProblem(`<form class="form" data-impex-form="contact"></form>`) ?? "", /data-impex/);
  const dir = tmp();
  const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contact us today please</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Hi</h1>${body}</main></body></html>`;
  fs.writeFileSync(path.join(dir, "index.html"), page(`<form class="form" aria-labelledby="x-form-title" method="post" action="https://f.test/x"><h3 id="x-form-title">Hi</h3><label for="a">A</label><input id="a" name="a"><label for="s">S</label><input id="s" type="search" name="s"><button>Go</button></form>`));
  const r = checkStatic(scanSite(dir), new Findings());
  assert.deepEqual(r.forms, ["index.html"], "own markup, with a search input added: still a form to test");
  assert.deepEqual(r.readyForms, []);
});

test("a removal said to be on purpose is not silent: site_check lists it in every report (review of 47998cb)", async () => {
  const k = kit();
  const ws = wsOf((await k.call("site_build", { spec: withForm() })).text);
  const second = await k.call("site_build", { workspace: ws, spec: withoutForm(), removed: "the owner closed the wholesale form" });
  assert.match(second.text, /Removed on purpose/);
  const check = await k.call("site_check", { workspace: ws, staticOnly: true });
  assert.match(check.text, /feature-removed/);
  assert.match(check.text, /closed the wholesale form/);
});

test("E-894: an undefined token is flagged only where it is a colour; @property names count as defined and names are case-sensitive", () => {
  const dir = tmp();
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contact us today please</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="a.css"></head><body><main><h1>Hi</h1></main></body></html>`;
  fs.writeFileSync(path.join(dir, "index.html"), page);
  const run = (css: string) => { fs.writeFileSync(path.join(dir, "a.css"), css); const f = new Findings(); checkStatic(scanSite(dir), f); return f.list.filter((x) => x.id === "undefined-token").map((x) => x.message); };
  assert.equal(run(":root{--gap:1rem} .a{margin:var(--space-9, 3px);padding:var(--nope, 2px)}").length, 0, "spacing tokens are not colours");
  assert.equal(run(".a{color:var(--heading, #111)}").length, 1);
  assert.equal(run("@property --heading { syntax: '<color>'; inherits: true; initial-value: #111; } .a{color:var(--heading, #111)}").length, 0, "@property defines it");
  assert.equal(run(":root{--Heading:#111} .a{color:var(--heading, #111)}").length, 1, "--Heading is not --heading");
});

import { featuresOf, lostFeatures } from "../../src/sitebuilder/spec.ts";
test("E-894: a rebuild that drops one of two forms on a page is a lost form; a search box is not a form", () => {
  const two = withForm();
  const html = (h: string) => ({ type: "html" as const, title: "Forms", html: h });
  const before = structuredClone(two); before.pages[0]!.sections.push(html('<form id="a"></form><form id="b"></form><form role="search"></form>'));
  const after = structuredClone(two); after.pages[0]!.sections.push(html('<form id="a"></form><form role="search"></form>'));
  const lost = lostFeatures(featuresOf(before), featuresOf(after));
  assert.equal(lost.length, 1, lost.join("; "));
  assert.match(lost[0]!, /a form/);
});
