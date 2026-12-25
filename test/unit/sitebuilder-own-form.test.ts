// E-1988 (live run 5, 2026-12-24): a model wrote the wholesale form as its own markup with action="#". That cost three findings, a
// script and styles written by hand, a made-up address at a form service, and an hour of the free models. Such a form says what it asks,
// and the builder has a form for exactly that: labelled, readable in both colour schemes, marked as not connected, sent to the owner's
// address once there is one. So it is read as that. A form that goes somewhere, or that the site's own code handles, stays. No model, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownForm } from "../../src/sitebuilder/own-form.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";

type Obj = Record<string, any>;
const FIELDS = `<div class="field"><label for="cafe">Cafe or shop name <span aria-hidden="true">*</span></label><input id="cafe" name="cafeName" type="text" autocomplete="organization" required aria-required="true"></div>
<div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
<div class="field"><label for="phone">Phone (optional)</label><input id="phone" name="phone" type="tel"></div>
<div class="field"><label for="cups">Cups a day</label><input id="cups" name="cupsPerDay" type="number" min="1" max="5000"><p class="hint">A guess is fine.</p></div>
<div class="field"><label for="coffee">Coffee you&#39;re interested in</label><select id="coffee" name="coffeeInterest"><option value="">Choose one</option><option value="any">Not sure yet</option><option value="house">House Blend</option></select></div>
<fieldset><legend>How often</legend><label><input type="radio" name="often" value="w"> Every week</label><label><input type="radio" name="often" value="m"> Every month</label></fieldset>
<fieldset><legend>You also need</legend><label><input type="checkbox" name="also" value="g"> Grinding</label><label><input type="checkbox" name="also" value="t"> Training</label></fieldset>
<div class="field"><label for="notes">Anything else?</label><textarea id="notes" name="notes" rows="5" placeholder="Equipment, delivery area"></textarea></div>
<div class="check"><input id="consent" name="consent" type="checkbox" required><label for="consent">I agree to be contacted about this inquiry.</label></div>`;
const LIVE = `<form class="form" id="wholesale-form" action="#" method="post" novalidate><p class="eyebrow">Wholesale inquiry</p><p class="sample-banner" role="note"><strong>Demo form:</strong> This form is not connected to a real inbox yet.</p>${FIELDS}<input type="hidden" name="src" value="site"><button class="btn" type="submit">Send inquiry</button><p class="muted" role="status" aria-live="polite" id="form-status"></p></form>`;
const WANT = [
  { label: "Cafe or shop name", type: "text", required: true }, { label: "Email", type: "email", required: true }, { label: "Phone (optional)", type: "tel" }, { label: "Cups a day", type: "number", hint: "A guess is fine." },
  { label: "Coffee you're interested in", type: "select", options: ["Not sure yet", "House Blend"] }, { label: "How often", type: "select", options: ["Every week", "Every month"] }, { label: "You also need", type: "checkbox", options: ["Grinding", "Training"] },
  { label: "Anything else?", type: "textarea", hint: "Equipment, delivery area" }, { label: "I agree to be contacted about this inquiry.", type: "checkbox", required: true },
];

test("E-1988: a form in own markup that goes nowhere is read as the builder's form, question by question", () => {
  const f = ownForm(LIVE)!;
  assert.deepEqual(f.fields, WANT);
  assert.equal(f.submitLabel, "Send inquiry"); assert.equal(f.formTitle, "Wholesale inquiry");
  assert.equal(f.formNote, undefined, "the builder says itself that it is not connected");
  assert.equal(f.id, "wholesale-form", "a link to the form still arrives");
  // With its heading and the words around it, and an address nobody has.
  const wrapped = ownForm(`<section class="section section-alt" id="wholesale"><div class="wrap"><h2>Wholesale for cafes</h2><p class="lead">Weekly delivery and custom blends.</p><ul><li>No minimum</li></ul><form method="post" action="mailto:hello@example.com"><h3>Ask for prices</h3><label>Your name <input name="n" required></label><label>Message<textarea name="m"></textarea></label><p>We answer within two days.</p><button>Ask</button></form></div></section>`)!;
  assert.deepEqual(wrapped, { id: "wholesale", title: "Wholesale for cafes", intro: "Weekly delivery and custom blends.\n\n- No minimum", formTitle: "Ask for prices", formNote: "We answer within two days.", fields: [{ label: "Your name", type: "text", required: true }, { label: "Message", type: "textarea" }], submitLabel: "Ask" });
});

test("E-1988: a form that works some other way, or holds what the builder's form cannot, stays as it is", () => {
  const form = (attrs: string, inner = '<label>Email <input type="email" name="e"></label><button>Send</button>') => `<form ${attrs}>${inner}</form>`;
  const stays: Array<[string, string, string?]> = [
    ["a real address", form('method="post" action="https://formspree.io/f/xdoqkzab"')], ["the owner's email", form('action="mailto:orders@northfield.test"')], ["its host takes it", form('data-netlify="true" name="wholesale" method="post"')],
    ["the site's own code sends it", form('id="wholesale-form" action="#"'), 'document.getElementById("wholesale-form").addEventListener("submit", send)'], ["any form handled by code", form('action="#"'), 'document.addEventListener("submit", (e) => save(e))'],
    ["a password", form('action="#"', '<label>Password <input type="password" name="p"></label><button>Log in</button>')], ["a file", form('action="#"', '<label>Photo <input type="file" name="p"></label><button>Send</button>')],
    ["a search box", '<form role="search" action="#"><input type="search" aria-label="Search" name="q"></form>'], ["two forms", form('action="#"') + form('action="#"')], ["a table beside it", `<table><tr><th>Size</th></tr></table>${form('action="#"')}`],
    ["a button with a job of its own", form('action="#"', '<label>Cups <input name="c" type="number"></label><button type="button">Work it out</button><button>Send</button>')], ["a field without any name", form('action="#"', "<input type=\"text\"><button>Send</button>")], ["no form", "<p>Write to us.</p>"], ["a calculator: nobody has to answer it", form('id="quote" action="#"', '<label>Cups a day <input name="c" type="number"></label><label>Size <select name="s"><option>1 kg</option><option>5 kg</option></select></label><button>Work it out</button>')], ["no question", form('action="#"', "<button>Send</button>")],
  ];
  for (const [why, html, code] of stays) assert.equal(ownForm(html, code), undefined, why);
});

test("E-1988: in a description it becomes a contact section that is labelled, marked as not connected and says so in the answer", () => {
  const spec = (section: Obj, more: Obj = {}) => ({ name: "Northfield Coffee", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee" }] }, { slug: "wholesale", title: "Wholesale", sections: [section] }], ...more });
  const r = readSpec(spec({ type: "html", title: "For cafes", html: LIVE }), "");
  assert.ok(r.spec?.kind === "site", JSON.stringify(r.problems));
  const s = r.spec.pages[1]!.sections[0] as Obj;
  assert.equal(s.type, "contact"); assert.equal(s.title, "For cafes"); assert.equal(s.fields.length, WANT.length);
  assert.match(r.notes.join("\n"), /pages\.1\.sections\.0: .*form.*contact section/i);
  const html = renderSite(r.spec, { now: new Date(0) } as never).files.get("wholesale.html")!;
  assert.match(html, /data-impex-form="contact"/); assert.match(html, /This form is not connected yet/); assert.doesNotMatch(html, /action="#"/);
  // The same from a text section, and it stays what it is when the description is read again.
  const t = readSpec(spec({ type: "text", body: LIVE }), "");
  assert.equal((t.spec as Obj).pages[1].sections[0].type, "contact");
  assert.deepEqual(readSpec(t.value, "").value, t.value);
  // The site's own code sends it: it is the model's form.
  const own = readSpec(spec({ type: "html", html: LIVE }), "", undefined, () => 'document.querySelector("#wholesale-form").addEventListener("submit", send);');
  assert.equal((own.spec as Obj).pages[1].sections[0].type, "html");
});

/** The finding about a form without an address, on a page written by hand. */
function noAddress(markup: string, script = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-form-"));
  try {
    fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><title>Northfield Coffee</title><script src="main.js" defer></script></head><body><main><h1>Wholesale</h1>${markup}</main></body></html>`);
    fs.writeFileSync(path.join(dir, "main.js"), script);
    const out = new Findings();
    checkStatic(scanSite(dir), out);
    return out.list.find((x) => x.id === "form-action");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("E-1988: a page written by hand with such a form is told about the builder's form first, not about an address it would have to make up", () => {
  const f = noAddress(LIVE)!;
  assert.equal(f.severity, "major");
  assert.match(f.fix!, /^Build it with site_build as a contact section with fields/);
  assert.match(f.fix!, /Do not make up an address/);
  // A script that only says thank you still loses the message.
  assert.equal(noAddress(LIVE, 'document.getElementById("wholesale-form").addEventListener("submit", (e) => { e.preventDefault(); say("Thank you"); });')?.severity, "major");
});

test("E-1988: a calculator is answered by the site's own script, and then it needs no address", () => {
  const calc = '<form id="quote"><label for="c">Cups a day</label><input id="c" type="number"><button>Work it out</button></form><p id="sum" role="status"></p>';
  const without = noAddress(calc)!;
  assert.equal(without.severity, "major");
  assert.match(without.fix!, /submit listener in assets\/main\.js/); assert.doesNotMatch(without.fix!, /contact section|form service/);
  assert.equal(noAddress(calc, 'document.getElementById("quote").addEventListener("submit", (e) => { e.preventDefault(); sum.textContent = c.value * 18; });'), undefined);
});
