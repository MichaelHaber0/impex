// E-2200, live on the owner's PC 2026-12-26: Chrome was there and did not start. The check failed the site for it ("flows could not run"),
// the package refused it ("run site_check again"), and the model built and read the same pages until every free model was used up.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyFixes } from "../../src/sitebuilder/fix.ts";
import { findChrome } from "../../src/browser/internal.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { bistro } from "../fixtures/site-specs.ts";

const roots: string[] = [], before = process.env.IMPEX_BROWSER_PATH;
after(() => { if (before === undefined) delete process.env.IMPEX_BROWSER_PATH; else process.env.IMPEX_BROWSER_PATH = before; for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

function impex() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-no-browser-")); roots.push(root);
  const store = new WorkspaceStore({ root });
  const tools = new Map(siteTools({ store, tenant: "owner", previewPorts: [], closers: [] }).map((t) => [t.name, t]));
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolOutput> => {
    const tool = tools.get(name)! as Tool<unknown>;
    const out = await tool.run(tool.input.parse(input), { signal: new AbortController().signal, now: Date.now, sessionId: "talk", fetch: (() => { throw new Error("no network"); }) as never } as ToolContext);
    return typeof out === "string" ? { text: out } : out;
  };
  return { call, files: (id: string) => store.forTenant("owner").get(id)! };
}
const flows = [{ name: "open the menu", steps: [{ do: "goto", path: "menu.html" }, { do: "expect", text: "Menu" }] }];

test("a browser that does not start fails no site: the check says so once, and the site is packed as not tested in one", async () => {
  process.env.IMPEX_BROWSER_PATH = process.execPath; // a program that is there and is no browser: it ends at once
  const x = impex();
  await x.call("site_build", { spec: bistro() });
  for (const input of [{}, { flows }]) {
    const checked = await x.call("site_check", input);
    assert.match(checked.text, /^Result: PASS [^\n]*NOT tested in a browser/, checked.text);
    assert.equal(checked.failed, undefined);
    assert.match(checked.text, /No browser works on this computer now[^\n]*exited while starting[^\n]*checking or building again changes nothing[^\n]*site_package/i, checked.text);
  }
  const packed = await x.call("site_package", {});
  assert.match(packed.text, /^Packaged [^\n]*Not publish-ready: it was not tested in a browser/, packed.text);
  const ws = /w-[a-z0-9]{12}/.exec(packed.text)![0], zip = x.files(ws).read("dist/site.zip").toString("latin1");
  assert.match(zip, /TEST-REPORT\.md/);
});

test("a check of the files that was asked for is no reason to pack an untested site, and a site with faults is never packed", async () => {
  process.env.IMPEX_BROWSER_PATH = process.execPath;
  const x = impex();
  const ws = /w-[a-z0-9]{12}/.exec((await x.call("site_build", { spec: bistro() })).text)![0];
  const asked = await x.call("site_check", { staticOnly: true, flows });
  assert.match(asked.text, /^Result: FAIL[^]*flows-not-run/, "the flows were left out by the call itself");
  await x.call("site_check", { staticOnly: true });
  await assert.rejects(x.call("site_package", {}), /not a complete test/);
  await x.call("site_check", { pages: ["index.html"] });
  await assert.rejects(x.call("site_package", {}), /not a complete test/, "one page of several");
  x.files(ws).write("site/index.html", "<!doctype html><title>x</title><a href=\"gone.html\">Gone</a>");
  assert.match((await x.call("site_check", {})).text, /^Result: FAIL/);
  await assert.rejects(x.call("site_package", {}), /The last site_check failed/);
});

test("E-2201: the form uses the example address of the contact details, and a correction that shows nowhere says so", async () => {
  // Live on the owner's PC 2026-12-26: the form kept hello@example.com whatever the model put into contact.email, and every build said "Built".
  const x = impex(), spec = { ...bistro(), contact: { email: "hello@example.com", source: "sample" } };
  const first = await x.call("site_build", { spec }), ws = /w-[a-z0-9]{12}/.exec(first.text)![0];
  const form = () => /<form[^>]*>/.exec(x.files(ws).read("site/contact.html").toString("utf8"))![0];
  assert.match(form(), /action="mailto:hello@example\.com"/);
  assert.doesNotMatch(first.text, /NOTHING CHANGED/);
  const changed = await x.call("site_build", { fix: [{ at: "contact.email", value: "hello@oliveandthyme.example" }] });
  assert.match(form(), /action="mailto:hello@oliveandthyme\.example"/);
  assert.doesNotMatch(changed.text, /NOTHING CHANGED/);
  assert.match(changed.text, /Form not connected: contact\.html[^\n]*names hello@oliveandthyme\.example, an example address: that is right/);
  const page = JSON.parse(x.files(ws).read("site/.site/spec.json").toString("utf8")).pages.findIndex((p: { slug: string }) => p.slug === "contact");
  const at = JSON.parse(x.files(ws).read("site/.site/spec.json").toString("utf8")).pages[page].sections.findIndex((s: { type: string }) => s.type === "contact");
  for (const key of ["formAction", "action"]) {
    const same = await x.call("site_build", { fix: [{ at: `pages.${page}.sections.${at}.${key}`, value: "mailto:orders@oliveandthyme.example" }] });
    assert.match(same.text, /^Built[^\n]*\nNOTHING CHANGED on the site/, `${key}: ${same.text}`);
    assert.match(same.text, /Not used: [^\n]*the form's own address orders@oliveandthyme\.example/, key);
  }
});

test("E-2202: a correction aimed at the form inside a contact section reaches it", () => {
  // Live on free models 2026-12-26: "sections.2.form.fields" was answered "there is no such place" three times.
  const base = { name: "Olive", pages: [{ slug: "", title: "Home", sections: [{ type: "contact", title: "Write", fields: [{ label: "Your name", type: "text" }, { label: "Cafe", type: "text" }] }] }] };
  const after = (at: string, value: unknown) => { const r = applyFixes(base, [{ at: `pages.0.sections.0.${at}`, value }]); assert.ok("value" in r, JSON.stringify(r)); return (r.value as typeof base).pages[0]!.sections[0]!; };
  assert.equal(after("form.fields.1.label", "Company").fields[1]!.label, "Company");
  assert.deepEqual(after("form.fields", [{ label: "Email", type: "email" }]).fields, [{ label: "Email", type: "email" }]);
  const sent = after("form.submitLabel", "Send it") as { submitLabel?: string };
  assert.equal(sent.submitLabel, "Send it");
  assert.equal(Object.hasOwn(sent, "form"), false);
});

test("E-2202: words for the form's own title reach formTitle, and its type is not the section's", () => {
  const base = { name: "Olive", pages: [{ slug: "", title: "Home", sections: [{ type: "contact", title: "Write", form: true }] }] };
  const r = applyFixes(base, [{ at: "pages.0.sections.0.form.title", value: "Cafe orders" }]);
  assert.ok("value" in r);
  assert.deepEqual((r.value as typeof base).pages[0]!.sections[0], { type: "contact", title: "Write", form: true, formTitle: "Cafe orders" });
  assert.ok("problems" in applyFixes(base, [{ at: "pages.0.sections.0.form.type", value: "html" }]));
});

const pages = () => (bistro() as unknown as { pages: Array<{ slug: string; title: string }> }).pages;
const contactSpec = (section: Record<string, unknown>, contact: Record<string, unknown> | undefined = { email: "hello@olive-bistro.com", source: "owner" }) =>
  ({ ...bistro(), contact, pages: pages().map((p) => (p.slug === "contact" ? { ...p, sections: [{ type: "contact", title: "Write to us", ...section }] } : p)) });
const built = async (spec: unknown) => { const x = impex(), b = await x.call("site_build", { spec }); return { text: b.text, page: x.files(/w-[a-z0-9]{12}/.exec(b.text)![0]).read("site/contact.html").toString("utf8") }; };

test("E-2201: a button in a contact section stays a button, and an unusable mail address refuses no build", async () => {
  for (const s of [{ cta: "Book a table", target: "https://tables.example.org/olive" }, { button: "Book a table", action: "https://tables.example.org/olive" }]) {
    const { page } = await built(contactSpec(s));
    assert.match(/<form[^>]*>/.exec(page)![0], /action="mailto:hello@olive-bistro\.com"/, JSON.stringify(s));
  }
  assert.match((await built(contactSpec({ cta: "Book a table", target: "https://tables.example.org/olive" }))).page, /<a[^>]*href="https:\/\/tables\.example\.org\/olive"[^>]*>Book a table/);
  assert.match((await built(contactSpec({ sample: true, action: "mailto:a@real.example,b@real.example" }, undefined))).text, /^Built/);
  assert.match(/<form[^>]*>/.exec((await built(contactSpec({ action: "https://formspree.io/f/abcdwxyz" }))).page)![0], /action="https:\/\/formspree\.io\/f\/abcdwxyz"/);
});

test("E-2201: a correction that brings back a missing style file is no \"NOTHING CHANGED\"", async () => {
  const x = impex(), ws = /w-[a-z0-9]{12}/.exec((await x.call("site_build", { spec: bistro() })).text)![0], fix = [{ at: "pages.0.title", value: pages()[0]!.title }];
  assert.match((await x.call("site_build", { fix })).text, /NOTHING CHANGED/);
  x.files(ws).remove("site/assets/custom.css");
  assert.doesNotMatch((await x.call("site_build", { fix })).text, /NOTHING CHANGED/);
});

const chrome = findChrome();
test("E-2200: what a browser found wrong stays wrong when no browser works later, and a page the browser cannot load is no missing browser", { skip: chrome ? false : "no Chrome here" }, async () => {
  const x = impex(), ws = /w-[a-z0-9]{12}/.exec((await x.call("site_build", { spec: bistro() })).text)![0];
  x.files(ws).write("site/assets/custom.css", "main{min-width:2400px}");
  process.env.IMPEX_BROWSER_PATH = chrome!;
  assert.match((await x.call("site_check", {})).text, /^Result: FAIL[^\n]*Tested in headless Chrome/);
  process.env.IMPEX_BROWSER_PATH = process.execPath;
  await x.call("site_check", { staticOnly: true });
  for (let i = 0; i < 2; i++) assert.match((await x.call("site_check", {})).text, /^Result: FAIL[^\n]*NOT tested in a browser/);
  await assert.rejects(x.call("site_package", {}), /The last site_check failed/);
  x.files(ws).write("site/assets/custom.css", "");
  x.files(ws).write("site/_headers", "/*\n  Content-Disposition: attachment\n");
  process.env.IMPEX_BROWSER_PATH = chrome!;
  assert.doesNotMatch((await x.call("site_check", {})).text, /No browser works on this computer/);
  await assert.rejects(x.call("site_package", {}), /not a complete test|The last site_check failed/);
});
