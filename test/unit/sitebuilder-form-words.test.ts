// E-2054 (fourth review, 2026-12-24): a form in own markup became the builder's form and lost words on the way: the headings between
// its questions, notes that stood in a div, the link to the privacy policy, the size a choice belonged to. A long German consent line or
// a country list made the whole description refused, and a calculator that asks for a phone's model was taken for a form somebody has to
// answer. Every word of the form is on the page, or the form stays the model's own. No model, no network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deliverableNote, deliverableStatus } from "../../src/brain/deliverables.ts";
import { parseHtml, textOf } from "../../src/sitebuilder/html.ts";
import { ownForm, wantsAnswer } from "../../src/sitebuilder/own-form.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

type Obj = Record<string, any>;
const spec = (section: Obj, more: Obj = {}): Obj => ({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee", text: "Roasted every Tuesday in small batches and sold in the shop." }, section] }], ...more });
/** The page the form's markup gives. */
function built(html: string, more: Obj = {}) {
  const r = readSpec(spec({ type: "html", html }, more), "");
  assert.ok(r.spec?.kind === "site", JSON.stringify(r.problems));
  assert.deepEqual(readSpec(r.value, "").value, r.value, "read once more it is the same");
  const page = renderSite(r.spec, { now: new Date(0) } as never).files.get("index.html")!, form = parseHtml(page).all.find((e) => e.tag === "form");
  return { type: r.spec.pages[0]!.sections[1]!.type, section: r.spec.pages[0]!.sections[1] as Obj, html: page, form: form ? textOf(form) : "", page: textOf(parseHtml(page).all.find((e) => e.tag === "main")!), notes: r.notes.join("\n") };
}
const EMAIL = '<label for="e">Email</label><input id="e" name="e" type="email" required>';

test("E-2054: the headings between a form's questions stay where they stand", () => {
  const sets = built(`<form action="#"><fieldset><legend>Your details</legend><label for="n">Name</label><input id="n" name="n">${EMAIL}</fieldset><fieldset><legend>Your order</legend><label for="k">Kilos a week</label><input id="k" name="k" type="number"></fieldset><fieldset><legend>Delivery</legend><label for="d">Day</label><select id="d" name="d"><option>Monday</option><option>Thursday</option></select></fieldset><button>Ask</button></form>`);
  assert.equal(sets.type, "contact");
  assert.match(sets.html, /<fieldset class="group"><legend>Your details<\/legend>(?:(?!<\/fieldset>)[^])*Name(?:(?!<\/fieldset>)[^])*Email(?:(?!<\/fieldset>)[^])*<\/fieldset>\s*<fieldset class="group"><legend>Your order<\/legend>(?:(?!<\/fieldset>)[^])*Kilos a week(?:(?!<\/fieldset>)[^])*<\/fieldset>\s*<fieldset class="group"><legend>Delivery<\/legend>(?:(?!<\/fieldset>)[^])*Day/);
  assert.equal(sets.form.match(/Your details/g)!.length, 1, "a heading of three questions is not the form's title");
  const heads = built(`<form action="#"><h3>Book the room</h3><h4>1. Your details</h4><p><label>Name <input name="n"></label></p><p><label>Email <input name="e" type="email"></label></p><h4>2. About your event</h4><p><label>Guests <input name="g" type="number"></label></p><h4>3. Anything else</h4><p><label>Notes <textarea name="t"></textarea></label></p><button>Send</button></form>`);
  assert.equal(heads.section.formTitle, "Book the room");
  assert.deepEqual(heads.section.fields.map((f: Obj) => [f.label, f.group]), [["Name", "1. Your details"], ["Email", "1. Your details"], ["Guests", "2. About your event"], ["Notes", "3. Anything else"]]);
  // One heading above all questions is the title, as before; choices keep their own question.
  const one = built(`<form action="#"><fieldset><legend>Wholesale inquiry</legend>${EMAIL}<fieldset><legend>How often</legend><label><input type="radio" name="o" value="w"> Weekly</label><label><input type="radio" name="o" value="m"> Monthly</label></fieldset></fieldset><button>Ask</button></form>`);
  assert.equal(one.section.formTitle, "Wholesale inquiry");
  assert.deepEqual(one.section.fields.map((f: Obj) => [f.label, f.group, f.options]), [["Email", undefined, undefined], ["How often", undefined, ["Weekly", "Monthly"]]]);
});

test("E-2054: questions described in parts stand under the heading of their part", () => {
  const read = (fields: unknown, more: Obj = {}) => { const r = readSpec(spec({ type: "contact", title: "Book", fields, ...more }), ""); assert.ok(r.spec?.kind === "site", JSON.stringify(r.problems)); return (r.spec.pages[0]!.sections[1] as Obj).fields.map((f: Obj) => [f.label, f.group]); };
  const want = [["Name", "Your details"], ["Email", "Your details"], ["Guests", "Your event"]];
  assert.deepEqual(read([{ label: "Name", group: "Your details" }, { label: "Email", group: "Your details" }, { label: "Guests", group: "Your event" }]), want);
  assert.deepEqual(read([{ legend: "Your details", fields: [{ label: "Name" }, { label: "Email" }] }, { type: "fieldset", title: "Your event", fields: [{ label: "Guests", type: "number" }] }]), want);
  assert.deepEqual(read([{ label: "Topics", type: "checkbox", options: ["Prices", "Delivery"] }, { label: "Email" }]), [["Topics", undefined], ["Email", undefined]]);
});

test("E-2054: notes, choices, sizes and links of the form are not lost", () => {
  const html = `<form action="#"><div class="form-note">Minimum order: 5 kg. Delivery on Wednesdays.</div><div class="row"><label for="c">Cafe</label><input id="c" name="c"><div class="help">As it stands on the door.</div></div>${EMAIL} <span class="info">Prices are without VAT.</span><label for="r">Roast</label><select id="r" name="r"><option value="">No preference</option><option>Light</option></select><label for="s">Size</label><select id="s" name="s"><option value="" disabled selected>Choose a size</option><optgroup label="Whole beans"><option>250 g</option><option>1 kg</option></optgroup><optgroup label="Ground"><option>250 g</option><option>1 kg</option></optgroup></select><div class="check"><input id="p" type="checkbox" required><label for="p">I have read the <a href="privacy.html">privacy policy</a>.</label></div><button>Ask</button><small>We answer within two working days.</small><p>See also <a href="shop.html">the shop</a>.</p></form>`;
  const pages = [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee", text: "Roasted every Tuesday in small batches and sold in the shop." }, { type: "html", html }] }, { slug: "privacy", title: "Privacy", sections: [{ type: "text", body: "We keep what you send for as long as we need it to answer you." }] }, { slug: "shop", title: "Shop", sections: [{ type: "text", body: "Washed and natural coffees, whole or ground, in bags of 250 g and 1 kg." }] }];
  const r = built(html, { pages });
  assert.equal(r.type, "contact");
  for (const said of ["Minimum order: 5 kg. Delivery on Wednesdays.", "As it stands on the door.", "Prices are without VAT.", "We answer within two working days.", "I have read the privacy policy."]) assert.ok(r.page.includes(said), said);
  assert.match(r.html, /<a href="privacy\.html">privacy policy<\/a>/); assert.match(r.html, /<a href="shop\.html">the shop<\/a>/);
  const by = (label: string) => r.section.fields.find((f: Obj) => f.label === label) as Obj;
  assert.deepEqual(by("Roast").options, ["No preference", "Light"]);
  assert.deepEqual(by("Size").options, ["Whole beans: 250 g", "Whole beans: 1 kg", "Ground: 250 g", "Ground: 1 kg"]);
  assert.equal(by("Cafe").hint, "As it stands on the door.");
  // A label around its own box says its words once, and links to what it names once.
  for (const box of ['<label><input type="checkbox" name="p" required> I have read the <a href="privacy.html">privacy policy</a></label>', '<p><label><input type="checkbox" name="p"> <span>I have read the <a href="privacy.html">privacy policy</a></span></label></p>']) {
    const asked = { type: "html", html: `<form action="#">${EMAIL}${box}<button>Ask</button></form>` }, once = built("", { pages: [{ ...pages[0]!, sections: [pages[0]!.sections[0], asked] }, ...pages.slice(1)] });
    assert.equal(once.form.match(/I have read the/g)!.length, 1, once.form);
    assert.equal(once.html.match(/<form[^]*<\/form>/)![0].match(/href="privacy\.html"/g)!.length, 1);
  }
  // A prompt is no choice, however it is worded.
  for (const prompt of ["Please choose", "Select a roast", "--", "Bitte w\u00e4hlen", "Roast", "Your roast\u2026"]) assert.deepEqual((ownForm(`<form>${EMAIL}<label for="r">Roast</label><select id="r"><option value="">${prompt}</option><option>Light</option></select><button>Send</button></form>`)!.fields as Obj[])[1]!.options, ["Light"], prompt);
});

test("E-2054: a long form is built, and one the builder's form cannot hold stays as it is", () => {
  const consent = "Ich willige ein, dass meine Angaben aus dem Kontaktformular zur Beantwortung meiner Anfrage erhoben und verarbeitet werden. Die Daten werden nach abgeschlossener Bearbeitung gel\u00f6scht. Hinweis: Sie k\u00f6nnen Ihre Einwilligung jederzeit f\u00fcr die Zukunft per E-Mail widerrufen. Weiteres steht in der Erkl\u00e4rung.";
  assert.ok(consent.length > 270);
  const countries = Array.from({ length: 195 }, (_x, i) => `<option>Country ${i + 1}</option>`).join(""), story = "We roast in small batches and we like to know who drinks our coffee. ".repeat(34);
  const long: Array<[string, string, RegExp]> = [
    ["a consent line", `<form action="#">${EMAIL}<label><input type="checkbox" name="c" required> ${consent}</label><button>Senden</button></form>`, /Einwilligung jederzeit/],
    ["195 countries", `<form action="#">${EMAIL}<label for="l">Country</label><select id="l">${countries}</select><button>Send</button></form>`, /Country 195/],
    ["a story above the form", `<section><h2>Write to us</h2><p>${story}</p><form action="#">${EMAIL}<button>Send</button></form></section>`, /who drinks our coffee/],
    ["a privacy text in it", `<form action="#">${EMAIL}<button>Send</button><p>${"We keep what you send only as long as we need it. ".repeat(22)}</p></form>`, /only as long as we need it/],
  ];
  for (const [what, html, want] of long) { const r = built(html); assert.equal(r.type, "contact", what); assert.match(r.page, want, what); }
  const endless = built(`<form action="#">${EMAIL}<label><input type="checkbox" name="c"> ${"I agree to every single word of this. ".repeat(40)}</label><button>Send</button></form>`);
  assert.equal(endless.type, "html", "kept, not refused");
  assert.match(endless.page, /every single word/);
});

test("E-2054: a phone in a label is not always a phone number", () => {
  const asks = (type: string, label: string) => wantsAnswer([{ type, label }]);
  for (const [type, label] of [["select", "Phone model"], ["number", "How many headphones"], ["text", "Saxophone or trumpet"], ["text", "Microphone"], ["checkbox", "Phone case"], ["number", "Emails you send a week"], ["text", "Phone model"]] as const) assert.equal(asks(type, label), false, label);
  for (const [type, label] of [["text", "Phone"], ["text", "Phone number"], ["text", "Mobile phone (optional)"], ["", "Your e-mail"], ["text", "Email address"], ["tel", "Call me on"], ["email", "Where to"], ["textarea", "Notes"]] as const) assert.equal(asks(type, label), true, label);
  const repair = '<form id="repair"><label for="m">Phone model</label><select id="m"><option>P-1</option><option>P-2</option></select><label for="r">Repair</label><select id="r"><option>Screen</option></select><button>Show the price</button></form><p id="sum" role="status"></p>';
  assert.equal(built(repair).type, "html");
});

test("E-2054: a form nobody has to answer is not called unconnected, in the build's answer or at the end", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "form-words-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never };
  const tools = siteTools({ store: new WorkspaceStore({ root }), tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(root, "outputs") });
  const build = async (html: string): Promise<ToolOutput> => { const t = tools.find((x) => x.name === "site_build")! as Tool<unknown>, out = await t.run(t.input.parse({ spec: spec({ type: "html", title: "Prices", html }) }), ctx); return typeof out === "string" ? { text: out } : out; };
  const sizes = '<label for="w">Width in cm</label><input id="w" name="w" type="number"><label for="h">Height in cm</label><input id="h" name="h" type="number"><button>Work it out</button>';
  const calc = await build(`<form id="poster">${sizes}</form><p id="sum" role="status"></p>`);
  assert.match(calc.text, /^Built /); assert.doesNotMatch(calc.text, /Form not connected/);
  assert.doesNotMatch(deliverableNote(deliverableStatus("Build me a website for my print shop", [{ tool: "site_build", ok: true, input: {}, output: calc.text.slice(0, 500), record: calc.record, latencyMs: 1 }] as never)), /reaches nobody/);
  // One that asks who is writing still is.
  assert.match((await build(`<table><tr><th>Size</th><td>A4</td></tr></table><form id="poster">${EMAIL}${sizes}</form>`)).text, /Form not connected: index\.html/);
});

test("E-2054: a long or a deep form costs no time", () => {
  const forms = [`<form>${"<div>".repeat(1_800)}${EMAIL}${"</div>".repeat(1_800)}</form>`, `<form>${EMAIL}${"<label>a<input></label><p>b</p>".repeat(6_600)}</form>`, `<form>${EMAIL}<fieldset><legend>q</legend>${'<label><input type="radio" name="o">a</label>'.repeat(4_500)}</fieldset></form>`, `<form>${EMAIL}${"<h4>a</h4>".repeat(20_000)}</form>`, `<form>${EMAIL}<select>${"<option>a</option>".repeat(12_000)}</select></form>`];
  for (const [i, f] of forms.entries()) { const t0 = performance.now(); ownForm(f); const took = performance.now() - t0; assert.ok(took < 1_500, `form ${i}: ${Math.round(took)} ms`); }
});
