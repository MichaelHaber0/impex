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

function kit() {
  const store = new WorkspaceStore({ root: tmp() });
  const tools = siteTools({ store, tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(tmp(), "outputs") });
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
