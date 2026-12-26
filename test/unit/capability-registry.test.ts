// ADR-0250: the capability registry is a view over the real tool manifest, and a need is matched to it, or routed, never dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ADAPTER_RULES, capabilityEntries, describeRoute, operationsOf, routeFor, searchCapabilities, words, type CapabilityEntry, type Reliability } from "../../src/capabilities/registry.ts";
import { testApp } from "./helpers.ts";

const none: Reliability = { calls: 0, failures: 0, failureRate: null };
const entry = (over: Partial<CapabilityEntry> & { name: string }): CapabilityEntry => ({
  kind: "builtin", group: null, summary: "", operations: [over.name], permission: "runs", risk: "read_only", sideEffects: "none", environment: "process",
  cost: "free", availability: "ok", security: [], reliability: none, alternatives: [], ...over,
});

test("operations come from an action-like enum argument", () => {
  const schema = { type: "object", properties: { action: { enum: ["list", "add", "done"] }, text: { type: "string" }, mode: { anyOf: [{ const: "fast" }, { const: "slow" }] } } };
  assert.deepEqual(operationsOf(schema), ["list", "add", "done", "fast", "slow"]);
  assert.deepEqual(operationsOf({ type: "object", properties: { text: { type: "string" } } }), []);
});

test("words: lower case, no stop words, a crude plural folded", () => {
  assert.deepEqual(words("Convert the spreadsheets and PDFs, please"), ["convert", "spreadsheet", "pdf"]);
});

test("a need finds the tool that does it, usable tools first, free before paid, the proven before the flaky", () => {
  const entries = [
    entry({ name: "convert_pdf", summary: "Convert a PDF to text." }),
    entry({ name: "pdf_cloud", summary: "Convert a PDF with a paid cloud service.", cost: "paid:elevenlabs", availability: "ok" }),
    entry({ name: "pdf_held", summary: "Convert a PDF.", availability: "held: failed several times" }),
    entry({ name: "pdf_flaky", summary: "Convert a PDF.", reliability: { calls: 20, failures: 15, failureRate: 0.75 } }),
    entry({ name: "send_email", summary: "Send an email." }),
  ];
  const r = searchCapabilities(entries, "convert a PDF to text").map((m) => m.entry.name);
  assert.equal(r[0], "convert_pdf");
  assert.ok(r.indexOf("pdf_flaky") < r.indexOf("pdf_cloud"), "a flaky free tool still comes before a paid one at the same fit");
  assert.equal(r.at(-1), "pdf_held", "a held tool is listed last, with its reason");
  assert.ok(!r.includes("send_email"));
});

test("the route: use an existing tool, else a service to connect, else build an adapter, else say so", () => {
  const entries = [entry({ name: "get_weather", summary: "Weather forecast for a place." })];
  const connectable = [{ name: "notion", description: "Notion pages and databases", status: "sign_in" }];
  assert.equal(routeFor("weather forecast for Haifa", entries, connectable, true).route.route, "use-existing");
  const c = routeFor("add a row to my Notion database", entries, connectable, true).route;
  assert.equal(c.route, "connect-service");
  assert.match(describeRoute("x", routeFor("add a row to my Notion database", entries, connectable, true)), /only Michael can sign in/);
  const b = routeFor("track a parcel with the carrier's API", entries, connectable, true).route;
  assert.equal(b.route, "build-adapter");
  assert.deepEqual(b.route === "build-adapter" ? b.rules : [], ADAPTER_RULES);
  assert.equal(routeFor("track a parcel with the carrier's API", entries, connectable, false).route.route, "ask-michael");
});

test("a need that matches only an unavailable tool is not answered by it", () => {
  const entries = [entry({ name: "get_weather", summary: "Weather forecast.", availability: "held: failed several times in a row" })];
  const r = routeFor("weather forecast", entries, [], true);
  assert.equal(r.route.route, "build-adapter");
  assert.match(describeRoute("weather forecast", r), /held: failed several times/);
});

test("over the real app: every tool becomes an entry, with where it runs and what it asks", () => {
  const { app } = testApp({});
  const entries = capabilityEntries(app.tools.manifest(), () => none);
  assert.equal(entries.length, app.tools.manifest().length);
  const weather = searchCapabilities(entries, "weather forecast")[0]!;
  assert.equal(weather.entry.name, "get_weather");
  assert.equal(weather.entry.permission, "runs");
  assert.equal(weather.entry.environment, "process");
  const shell = entries.find((e) => e.name === "pc_do");
  if (shell) assert.equal(shell.environment, "pc");
  for (const e of entries) assert.ok(e.summary.length > 0, `${e.name} has a summary`);
});

// E-763: the route compared a need with the connected services only, and one shared word was enough ("API" made it Stripe). A
// service IMPEX knows how to connect was never named, so "a row in my Notion database" was told to build a program for it.
test("E-763: a need that names a service goes to that service, and a common word in its description does not", async () => {
  const { app } = testApp({});
  const route = async (about: string) => {
    const r = await app.tools.get("capabilities")!.run({ about }, { signal: new AbortController().signal, fetch: globalThis.fetch, now: Date.now });
    return /^Route: (.*)$/m.exec(String(typeof r === "object" && r && "text" in r ? r.text : r))?.[1] ?? "";
  };
  for (const [need, id] of [["add a row to my Notion database", "notion"], ["make a task in Asana for Dana", "asana"], ["create a customer in Stripe", "stripe"], ["read the messages of a Discord channel", "discord"],
    ["my notion", "notion"], ["file a Jira ticket", "atlassian"], ["take a payment with Square", "square"], ["boards in monday.com", "monday"], ["Notion", "notion"]] as const) {
    const said = await route(need);
    assert.match(said, new RegExp(`^connect ${id}\\b`), `${need}: ${said}`);
    assert.match(said, new RegExp(`connect_service \\{"name":"${id}"\\}`), need);
  }
  assert.match(await route("list my open GitHub issues"), /^use github_read/, "a tool that is there and names the service comes first");
  // "send" alone made "send a fax" a job for `authorize`: a word that says only what is done, not to what, is no fit.
  for (const need of ["send a fax", "order a pizza"]) assert.doesNotMatch(await route(need), /^use /, need);
  assert.match(await route("get a flight's status"), /^use one_tap_link /, "there is a tool for it since ADR-0400: a link that opens on that flight");
  // A need made of such words alone is answered by a tool that has them all; "news" is no plural of "new".
  for (const [need, tool] of [["write a file", "workspace_write"], ["show my list", "list_show"], ["add to my list", "list_add"], ["find a book", "find_books"], ["list my last goals", "list_goals"], ["read the news", "news"]] as const) {
    assert.match(await route(need), new RegExp(`^use ${tool} `), need);
  }
  for (const need of ["track a parcel with the carrier's API", "remind me on Monday to pay rent", "make a square table of numbers", "linear regression over my sales", "a wise old saying about customers", "print the labels through my own printer"]) {
    assert.doesNotMatch(await route(need), /^connect /, need);
  }
});

test("E-763: a connected service whose description fits is offered, one shared word is not a fit", () => {
  const stripe = { name: "stripe", description: "Stripe payments, customers, invoices and balance through Stripe's own API", status: "connected" };
  const crm = { name: "acme-crm", description: "Acme CRM contacts, companies and deals", status: "connected" };
  assert.equal(routeFor("track a parcel with the carrier's own API", [], [stripe, crm], true).route.route, "build-adapter");
  const r = routeFor("move a deal of one of the companies", [], [stripe, crm], true).route;
  assert.deepEqual(r.route === "connect-service" ? r.service : r.route, "acme-crm");
});
