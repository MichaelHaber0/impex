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
