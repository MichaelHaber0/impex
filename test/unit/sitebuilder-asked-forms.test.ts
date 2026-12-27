// E-1416, second round (an independent reviewer, 2026-12-23): "a website for our book club" was read as a request for a booking form,
// "no booking form, people should just phone us" too, and a patient intake form was handed over with "Business name" and "How much do
// you need". A small model copies what it is given, so a hint nobody asked for, or one with the wrong questions, is worse than none.
// No model, no network, no browser.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { askedFormsStay, formsAskedFor, owedForm } from "../../src/sitebuilder/asked-forms.ts";
import { describePlan, planSite } from "../../src/sitebuilder/kinds.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import { readSpec } from "../../src/sitebuilder/spec-read.ts";
import { sectionSchema, type Spec } from "../../src/sitebuilder/spec.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { atMost } from "./speed.ts";

const names = (request: string) => formsAskedFor(request).map((f) => f.name);
const labels = (request: string) => formsAskedFor(request)[0]?.section.fields.map((f) => f.label).join(", ") ?? "";

test("E-1416: a word that only looks like a form asks for none", () => {
  for (const r of [
    "Build a website for our book club, with the reading list and how to join", "A site for my new children's book, with a page about me", "Website for my second hand book shop in York",
    "Website for my bakery with two customer quotes on the home page", "An app with inspirational quotes", "Site for the nature reserve on our island", "a site for our martial art form school",
    "a page about dance as an art form", "long form articles about ordering systems", "show the prices in table form", "make sure every form works on phones", "a site in the form of a story",
    "a website with a contact form", "a simple inquiry form", "a customer feedback form", "please fill out the form", "a platform for poems", "a shop that takes orders by phone", "In order to look good it needs pictures",
    "Guests can book through Resy, link to it", "people can order on Uber Eats", "customers can book by phone", "I want to book more clients", "We can book speakers for you", "a shop with a booking fee of $5", "Users can register an account and log in", "a login form and a registration form", "a restaurant with reservations by phone only", "the terms apply to everyone", "a Google form", "a search form", "",
  ]) assert.deepEqual(names(r), [], r);
});

test("E-1416: a form the owner does not want is not offered, and their last word counts", () => {
  for (const r of [
    "No booking form, people should just phone us", "I don't want a booking form on it, only the phone number", "Site for my barber shop. No appointments, just walk in.", "without an order form please", "Please remove the booking form",
    "We do not need a quote request form", "we don't want a shop or a booking form", "a phone number instead of a booking form", "People can't book online, they have to call", "No contact or booking forms.",
    "Add a booking form. Actually, take out the booking form again.",
  ]) assert.deepEqual(names(r), [], r);
  assert.deepEqual(names("We have no website yet and want a booking form"), ["Booking"]);
  assert.deepEqual(names("Don't forget the booking form"), ["Booking"]);
  assert.deepEqual(names("No shop, but a booking form"), ["Booking"]);
  assert.deepEqual(names("I don't want a booking form. OK, add the booking form after all."), ["Booking"]);
});

test("E-1416: each kind of form gets questions that fit it", () => {
  for (const [r, name, want, not] of [
    ["a shop page and a wholesale inquiry form for cafes", "Wholesale inquiry", /Business name.*How much/, /Date/], ["a website for my clinic with a patient intake form", "Patient intake", /Name.*Phone.*been here before.*help you/, /Business|How much/],
    ["Website for our rowing club with a membership form", "Membership", /Name.*join/, /Business|How much/], ["Website for a plumber with a quote request form", "Quote request", /Name.*need done.*When/, /Business|How much/],
    ["a site with a newsletter signup form", "Newsletter signup", /^Name, Email$/, /Phone/], ["a landing page with a waitlist form", "Waitlist", /Email/, /Business|Phone/], ["a job application form for our kitchen staff page", "Job application", /Which job.*experience/, /Business/],
    ["an online order form for cakes", "Order", /like to order.*When/, /Business/], ["an RSVP form for our wedding", "RSVP", /Will you come.*How many/, /Business|Phone/], ["a volunteer sign-up form for the charity", "Volunteer sign-up", /When can you help/, /Business/],
    ["Add a table reservation form.", "Table reservation", /Date.*How many people/, /Business/], ["an event registration form", "Event registration", /signing up for/, /Business/], ["a lesson booking form", "Lesson booking", /Which day/, /How many people/],
    ["a wholesale page with an inquiry form for cafes", "Wholesale inquiry", /Business name.*How much/, /Date/], ["a landing page for my app with a sign up form", "Sign up", /^Name, Email$/, /Phone/], ["a survey form about lunch", "Survey", /Survey/, /Business/],
    ["a lost pet report form", "Lost pet report", /Lost pet report/, /Business/], ["a multi-step wedding inquiry form", "Wedding inquiry", /Date.*How many people/, /Business/],
  ] as const) {
    assert.deepEqual(names(r), [name], r);
    assert.match(labels(r), want, r);
    assert.doesNotMatch(labels(r), not, r);
    assert.ok(sectionSchema.safeParse(formsAskedFor(r)[0]!.section).success, r);
  }
});

test("E-1416: a form asked for in other words is found, too", () => {
  for (const [r, name] of [
    ["let people book a table online", "Booking request"], ["a page where cafes can ask for a quote", "Quote request"], ["Site for a plumber where people can ask for an estimate", "Quote request"], ["customers should be able to order cakes on the site", "Order"],
    ["a page where guests can RSVP", "RSVP"], ["with a newsletter sign-up at the bottom", "Newsletter sign-up"], ["landing page with email signup", "Email signup"], ["my gym with a class schedule and trial class sign up", "Class sign up"], ["with online booking for my salon", "Booking request"], ["a form to book a table", "Booking request"], ["a form where members can register for a class", "Registration"],
    ["clients can request a consultation", "Appointment request"], ["people can apply for a job", "Job application"], ["a button to join the waiting list", "Waitlist"], ["a form for wholesale orders", "Wholesale inquiry"], ["cafes can send us wholesale inquiries", "Wholesale inquiry"],
    ["Guests should be able to check availability and book a room.", "Booking request"], ["restaurant site with menu, reservations and photos", "Booking request"], ["a hotel site with a booking system", "Booking request"], ["a page for our food drive where people can sign up to volunteer", "Volunteer sign-up"],
  ] as const) assert.deepEqual(names(r), [name], r);
  assert.deepEqual(names("The site should have an intake form and a booking form"), ["Intake", "Booking"]);
  assert.deepEqual(names("a booking form so that people can book a table, and online reservations"), ["Booking"], "one form named three times is one");
});

test("E-1416: reading a long request takes no time", () => {
  for (const s of ["a", "a-", "a ", "\u05d0", "form ", "book ", "can book ", "no ", "let a "]) {
    const long = `Make a website with a form ${s.repeat(Math.ceil(200_000 / s.length))}`, from = performance.now();
    formsAskedFor(long);
    const took = performance.now() - from;
    assert.ok(took < atMost(1_500), `${JSON.stringify(s)}: ${Math.round(took)} ms`);
  }
});

const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never, sessionId: "s1" };
function kit(said: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "asked-forms-"));
  roots.push(root);
  const build = siteTools({ store: new WorkspaceStore({ root }), tenant: "owner", previewPorts: [], closers: [], outputsDir: path.join(root, "outputs"), ownerWords: () => ({ said }) }).find((t) => t.name === "site_build") as Tool<unknown>;
  return async (input: Record<string, unknown>) => {
    const out = await build.run(build.input.parse(input), ctx);
    return typeof out === "string" ? { text: out, failed: false } : { failed: false, ...out };
  };
}
const pages = (...sections: unknown[]) => ({ name: "Alder Physio", contact: { email: "hello@alder-physio.test" }, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Alder Physio" }, ...sections] }] });

test("E-1416: the build says which asked-for form is still missing, with a correction that works, and is quiet where none is", async () => {
  const intake = { type: "contact", title: "New patients", fields: ["Name", "Email", "Have you been here before?"] };
  const build = kit("A site for Alder Physio, hello@alder-physio.test, with a patient intake form and an appointment form");
  const one = await build({ spec: pages(intake) });
  const fix = /"Appointment"[^\n]*fix: (\[.*\])/.exec(one.text);
  assert.ok(fix, one.text);
  assert.doesNotMatch(one.text, /"Patient intake"/, "that one is there");
  const both = await build({ fix: JSON.parse(fix[1]!) });
  assert.ok(!both.failed, both.text);
  assert.doesNotMatch(both.text, /they asked for/);
  assert.doesNotMatch((await kit("A site for Alder Physio, hello@alder-physio.test. No booking form, people should just write.")({ spec: pages({ type: "contact", title: "Write to us" }) })).text, /they asked for/);
});

test("E-1416: a site without any form is told of the one they asked for, too, and where it goes", async () => {
  const said = "A site for Alder Physio, hello@alder-physio.test: a page about us and a wholesale inquiry form for clinics", about = { slug: "about", title: "About us", sections: [{ type: "text", body: "We treat backs, knees and shoulders. Come by without an appointment on weekday mornings." }] };
  const build = kit(said), home = pages({ type: "text", title: "What we do", body: "Backs, knees and shoulders." });
  const none = await build({ spec: { ...home, pages: [...home.pages, about] } });
  const fix = /The "Wholesale inquiry" form they asked for is not there yet[^\n]*fix: (\[.*\])/.exec(none.text);
  assert.ok(fix, none.text);
  const then = await build({ fix: JSON.parse(fix[1]!) });
  assert.match(then.text, /^Built 3 page\(s\)[^\n]*wholesale-inquiry\.html/, then.text);
  assert.doesNotMatch(then.text, /they asked for/);
  // A page that is there for it takes it.
  const page = await kit(said)({ spec: { ...home, pages: [...home.pages, about, { slug: "wholesale", title: "Wholesale", sections: [{ type: "text", body: "Clinics order tape and bands from us by the box. Tell us what you need and how often." }] }] } });
  const there = /not there yet[^\n]*fix: (\[.*\])/.exec(page.text);
  assert.equal((JSON.parse(there?.[1] ?? "[{}]") as Array<{ at?: string }>)[0]!.at, "pages.2.sections.+", page.text);
  // Nobody asked for one: nothing is said.
  assert.doesNotMatch((await kit("A site for Alder Physio, hello@alder-physio.test, with a page about us")({ spec: { ...home, pages: [...home.pages, about] } })).text, /they asked for/);
});

test("E-2055: a contact form beside another one is owed like that one, and is not turned into it", async () => {
  const said = "A site for Alder Physio, hello@alder-physio.test, with a contact form and a newsletter form", usual = { type: "contact", title: "Write to us" }, news = { type: "contact", title: "Newsletter", fields: ["Email"] };
  const follow = async (first: unknown, name: string) => {
    const build = kit(said), one = await build({ spec: pages(first) }), fix = new RegExp(`"${name}"[^\\n]*fix: (\\[.*\\])`).exec(one.text);
    assert.ok(fix, one.text);
    assert.match(fix[1]!, /"at": "pages\.0\.sections\.\+"/, "added, not put in place of the other one");
    const both = await build({ fix: JSON.parse(fix[1]!) });
    assert.doesNotMatch(both.text, /they asked for/, both.text);
  };
  await follow(usual, "Newsletter");
  await follow(news, "Contact");
  // One of its own with a message is the contact form; one form named with its use is one form.
  const owes = (text: string, ...sections: unknown[]) => owedForm(readSpec(pages(...sections), "").spec!, text)?.name;
  const wholesale = { type: "contact", title: "Wholesale", fields: ["Business name", "Email", "What do you need"] };
  assert.equal(owes(said, news, { type: "contact", title: "Say hello", fields: ["Name", "Email", { label: "Message", type: "textarea" }] }), undefined);
  assert.equal(owes("a site with a contact form for wholesale orders", wholesale), undefined);
  assert.equal(owes("a site with a contact form where cafes can ask for a quote", { type: "contact", title: "Ask for a quote", fields: ["Name", "Email", "What do you need"] }), undefined);
  assert.equal(owes("a site with a wholesale form, no contact form", wholesale), undefined);
  // Nobody asked for the usual one: it is turned into the one they want, as before.
  assert.match(owedForm(readSpec(pages(usual), "").spec!, "a site with a wholesale form")!.fix[0]!.at, /^pages\.0\.sections\.1\.fields$/);
});

test("E-2055: reading a long request for other wishes takes no time", () => {
  const one: Spec = readSpec(pages({ type: "contact", title: "Wholesale", fields: ["Email"] }), "").spec!;
  for (const s of ["a", "a ", "can ", "collect ", "let a ", "contact ", "their ", "newsletter ", "contact form ", "wholesale form ", "\u05d0"]) {
    const long = `Make a website with a wholesale form ${s.repeat(Math.ceil(100_000 / s.length))}`, from = performance.now();
    askedFormsStay(one, one, long); owedForm(one, long);
    assert.ok(performance.now() - from < 2_500, `${JSON.stringify(s)}: ${Math.round(performance.now() - from)} ms`);
  }
});

test("E-1416: the plan hands over every form that was asked for", () => {
  const plan = (r: string) => describePlan(planSite(r), r);
  assert.match(plan("a clinic site with a patient intake form and an appointment form"), /"formTitle": "Patient intake".*"formTitle": "Appointment"/);
  assert.doesNotMatch(plan("a website for our book club"), /form they asked for/);
});
