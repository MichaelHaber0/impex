// E-897: a site made up a phone number, an address and opening hours and the check still said "publish-ready, no sample
// content", because the fake-data check knew a few patterns and nothing asked where a fact came from. Now every
// contact detail (email, phone, address, hours) must say where it came from: the owner, research (with its address), or
// sample (shown with a "Sample content" notice, never publish-ready). No network, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { checkStatic } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { specProblems, specSchema, type Spec } from "../../src/sitebuilder/spec.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanSite } from "../../src/sitebuilder/check-static.ts";

const NOW = new Date("2026-12-14T12:00:00Z");
const site = (contact: Record<string, unknown>): Spec => specSchema.parse({
  kind: "site", name: "Ember Roast",
  contact,
  pages: [
    { slug: "", title: "Home", sections: [{ type: "hero", title: "Small-batch coffee", text: "Roasted in the mornings." }] },
    { slug: "contact", title: "Contact", sections: [{ type: "contact", title: "Say hello", form: false }] },
  ],
});
const say = (spec: Spec) => specProblems(spec).map((p) => `${p.at}: ${p.message}`).join("\n");

test("a phone, address or hours without a stated source is refused, naming the three honest answers", () => {
  const text = say(site({ phone: "+44 20 7946 0958", address: "12 Dock Road, Oakland", hours: ["Mon-Fri 7-15"] }));
  assert.match(text, /contact/);
  assert.match(text, /owner/);
  assert.match(text, /research/);
  assert.match(text, /sample/);
  // An email counts too: an invented address is as wrong as an invented phone number.
  assert.match(say(site({ email: "hello@emberroast.example" })), /contact/);
});

test("a stated source passes; research needs the address it came from; sample is accepted", () => {
  assert.equal(say(site({ phone: "+44 20 7946 0958", source: "owner" })), "");
  assert.match(say(site({ phone: "+44 20 7946 0958", source: "research" })), /sourceUrl/);
  assert.equal(say(site({ phone: "+44 20 7946 0958", source: "research", sourceUrl: "https://emberroast.com/contact" })), "");
  assert.equal(say(site({ phone: "+44 20 7946 0958", source: "sample" })), "");
});

test("a made-up looking number is refused unless it is declared as sample", () => {
  for (const phone of ["(415) 555-0123", "+1 206 555 0142", "415-555-1234", "123-456-7890", "(123) 456-7890", "555-0100", "+44 1234 567 890"]) {
    assert.match(say(site({ phone, source: "owner" })), /invented|made-up|example/i, phone);
    assert.equal(say(site({ phone, source: "sample" })), "", phone);
  }
});

const filesOf = (spec: Spec) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-facts-"));
  const out = renderSite(spec, { now: NOW });
  for (const [f, c] of [...out.files, ...out.starters]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  return scanSite(dir);
};

test("sample contact details show a visible notice on every page, are listed as sample, and keep the site from publish-ready", () => {
  const spec = site({ phone: "+44 20 7946 0958", address: "12 Dock Road, Oakland", source: "sample" });
  const out = renderSite(spec, { now: NOW });
  assert.ok(out.sample.some((s) => /contact/i.test(s)), out.sample.join("; "));
  for (const [file, html] of out.files) if (file.endsWith(".html") && file !== "404.html" && file !== "credits.html") assert.match(html, /Sample content\./, file);
  // Invented facts do not go into the machine-readable data search engines read.
  const home = out.files.get("index.html")!;
  assert.doesNotMatch(home, /"telephone"/);
  assert.doesNotMatch(home, /"address"/);
  const f = new Findings();
  checkStatic(filesOf(spec), f, {});
  assert.ok(f.list.some((x) => x.id === "sample-content"), f.list.map((x) => x.id).join(","));
});

test("owner-given details are shown plainly, with no sample notice, and the report says they are the owner's to confirm", () => {
  const spec = site({ phone: "+44 20 7946 0958", source: "owner" });
  const out = renderSite(spec, { now: NOW });
  assert.equal(out.sample.length, 0);
  assert.doesNotMatch(out.files.get("index.html")!, /Sample content\./);
  const f = new Findings();
  checkStatic(filesOf(spec), f, {});
  assert.ok(!f.list.some((x) => x.id === "sample-content"));
});

test("E-898: a sample email must be on a reserved example domain, so it can never reach a real company", () => {
  assert.match(say(site({ email: "hello@emberroast.com", source: "sample" })), /example/i);
  for (const email of ["hello@example.com", "hello@example.org", "info@shop.test", "x@mysite.example", "a@b.invalid"]) assert.equal(say(site({ email, source: "sample" })), "", email);
  // The owner's own address is not touched.
  assert.equal(say(site({ email: "hello@emberroast.com", source: "owner" })), "");
});

test("E-899: a sample contact on an example domain does not fail site_check as placeholder text (it is the declared sample)", () => {
  const spec = site({ email: "hello@example.com", phone: "(415) 555-0123", address: "1 Dock Rd", source: "sample" });
  assert.equal(say(spec), "");
  const f = new Findings();
  checkStatic(filesOf(spec), f, {});
  assert.deepEqual(f.list.filter((x) => x.id === "placeholder-text").map((x) => x.message), []);
  assert.ok(f.list.some((x) => x.id === "sample-content"));
});

test("E-1398: a section the builder accepted as 'sample: true' is not reported as placeholder text; the same words without the mark are", () => {
  const spec = (sample: boolean): Spec => specSchema.parse({
    kind: "site", name: "Ember Roast", contact: { email: "hello@example.com", source: "sample" },
    pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Small-batch coffee", text: "Roasted in the mornings." }, { type: "info", title: "Wholesale", groups: [{ label: "Contact", lines: ["hello@example.com"] }], sample }] }],
  });
  const found = (s: Spec) => { const f = new Findings(); checkStatic(filesOf(s), f, {}); return f.list.map((x) => x.id); };
  assert.equal(say(spec(true)), "");
  assert.ok(!found(spec(true)).includes("placeholder-text"));
  assert.ok(found(spec(true)).includes("sample-content"), "it still keeps the site from being publish-ready");
  assert.ok(found(spec(false)).includes("placeholder-text"));
});

test("E-2166, live 2026-12-25: a made-up address goes from every text of the site, not only from the contact details", () => {
  const spec = (contact: object) => ({
    name: "Tiny Roaster Co.", contact,
    pages: [{ slug: "", title: "Home", sections: [{ type: "text", title: "Contact", body: "Email hello@tinyroaster.com or Wholesale@TinyRoaster.com. Our supplier: beans@supplier.example.org." }, { type: "cta", title: "Write to us", text: "Any time.", action: { label: "Write", href: "mailto:hello@tinyroaster.com" } }] }],
  });
  const made = readSpec(spec({ email: "hello@tinyroaster.com", phone: "(555) 000-0000", source: "sample" }), "Build a site for a coffee roaster.");
  const text = JSON.stringify(made.spec);
  assert.doesNotMatch(text, /tinyroaster\.com/i, text);
  assert.match(text, /beans@supplier\.example\.org/);
  // What the owner gave stays everywhere.
  const his = readSpec(spec({ email: "hello@tinyroaster.com" }), "Build a site for a coffee roaster. Our mail is hello@tinyroaster.com.");
  assert.match(JSON.stringify(his.spec), /Email hello@tinyroaster\.com/);
});
