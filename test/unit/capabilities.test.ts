// Capability self-check (ADR-0074): from the real setup, never a key's value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { capabilityReport, type CapabilityFacts } from "../../src/tools/builtin/capabilities.ts";
import { testApp } from "./helpers.ts";

const facts = (over: Partial<CapabilityFacts["has"]> = {}): CapabilityFacts => ({
  groups: [{ name: "data", description: "tables: CSV, Excel and JSON files", tools: 2 }, { name: "browser", description: "control a real Chrome browser", tools: 32 }],
  tools: 140,
  connections: [{ name: "brevo", status: "connected" }, { name: "canva", status: "sign_in" }],
  has: { gmail: true, telegram: true, sms: false, groq: true, openai: false, elevenlabs: false, calendarFeed: false, pcControl: false, dive: false, browser: true, selfEdit: true, publicServer: true, publishing: true, whatsapp: false, ...over },
});

test("the overview: groups, connections, sign-ins waiting, and only what is missing", () => {
  const r = capabilityReport(facts());
  assert.match(r, /^I have 140 tools in 2 groups/);
  assert.match(r, /- data: tables: CSV, Excel and JSON files \(2\)/);
  assert.match(r, /Connected services: brevo\. Waiting for Michael's sign-in: canva\./);
  assert.match(r, /Payments, invoices, accounting, bank data: Michael connects a service himself/);
  assert.match(r, /Controlling the PC .*IMPEX running on the PC/);
  assert.doesNotMatch(r, /Email \(read/, "Gmail is set up, so it is not listed as missing");
});

test("about one thing: what matches, and what is still needed", () => {
  assert.match(capabilityReport(facts(), "payments"), /Not yet: Payments, invoices, accounting, bank data/);
  assert.match(capabilityReport(facts(), "excel spreadsheet"), /I can: tables: CSV, Excel/);
  assert.match(capabilityReport(facts({ gmail: false }), "email"), /Not yet: Email .*Settings, Connectors, Google Account/);
  assert.match(capabilityReport(facts(), "juggling"), /build a tool for it/);
  assert.match(capabilityReport(facts({ dive: true }), "skydive"), /Set up: IMPEX Dive.*Ctrl\+Shift\+Space/);
  assert.match(capabilityReport(facts(), "skydive"), /Not yet: IMPEX Dive.*on the Windows PC.*A phone cannot do it/);
});

test("in the app the tool sees the real setup", async () => {
  const { app } = testApp({});
  const out = String(await app.tools.get("capabilities")!.run({}, { signal: new AbortController().signal } as never));
  assert.match(out, /^I have \d+ tools in \d+ groups/);
  assert.doesNotMatch(out, /sk-|key=|token=/i);
});
