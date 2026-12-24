// Links that open the right site already filled in, on Michael's own line (E-1856, ADR-0400). The models are scripted and the
// network is a stand-in; which link is made for what is tested in one-tap.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const names = (c: { tools?: { name: string }[] }) => (c.tools ?? []).map((x) => x.name);
const TERMINAL = { name: "Grand Central Terminal", display_name: "Grand Central Terminal, New York, United States", lat: "40.75273", lon: "-73.97723", category: "railway", type: "station", addresstype: "railway", address: { city: "New York", country_code: "us" }, extratags: {} };

/** His line at the strictest setting, with nobody there to say yes. */
function owner(steps: FakeStep[]) {
  const asked: string[] = []; let questions = 0;
  const fetch = (async (u: string | URL) => {
    const url = String(u); asked.push(url);
    if (url.includes("flightstats.com")) return new Response(`<html><title>UA100</title><p>UA 100 United Airlines.</p><p>Departed 25 minutes late from gate 34.</p>${"<p>Flight details and history.</p>".repeat(20)}</html>`, { headers: { "content-type": "text/html" } });
    if (url.includes("nominatim")) return new Response(JSON.stringify([TERMINAL]), { headers: { "content-type": "application/json" } });
    return new Response("", { status: 404 });
  }) as typeof globalThis.fetch;
  const t = testApp({ gemini: steps }, { IMPEX_AUTONOMY: "ask" }, { fetch });
  return { ...t, asked, questions: () => questions, say: (text: string) => t.app.orchestrator.handle(t.app.orchestrator.createSession(), text, { approve: async () => { questions++; return false; } }) };
}

test("\"where is my package\" ends in the carrier's page for this number, without a question and without asking anybody", async () => {
  const link = "https://www.ups.com/track?tracknum=1Z5R89390357567127";
  const s = owner([call("1", "one_tap_link", { kind: "parcel", what: "1Z5R89390357567127" }), { reply: `UPS shows where it is right now, one tap:\n${link}` }]);
  const r = await s.say("where is my package 1Z5R89390357567127");
  assert.ok(names(s.gemini.calls[0]!).includes("one_tap_link"), "his words load it, no turn is spent on load_tools");
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /UPS: 1Z5R89390357567127\nhttps:\/\/www\.ups\.com\/track\?tracknum=1Z5R89390357567127/);
  assert.deepEqual([r.status, r.text, s.questions(), s.asked.filter((u) => /ups\.com|openstreetmap/.test(u))], ["done", `UPS shows where it is right now, one tap:\n${link}`, 0, []]);
});

test("a flight's status is read from the page the link opens, also after outside text", async () => {
  const s = owner([call("1", "one_tap_link", { kind: "flight_status", what: "United 100" }), call("2", "fetch_url", { url: "https://www.flightstats.com/v2/flight-tracker/UA/100" }), { reply: "UA100 left 25 minutes late from gate 34." }]);
  const r = await s.say("is united 100 on time?");
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /Read it now with fetch_url/);
  assert.match(s.gemini.calls[2]!.messages.at(-1)!.text, /25 minutes late/);
  assert.deepEqual([r.text, s.questions()], ["UA100 left 25 minutes late from gate 34.", 0]);
});

test("a ride opens at the place the map knows, and only this link counts as outside text", async () => {
  const s = owner([call("1", "one_tap_link", { kind: "ride", to: "Grand Central" }), { reply: "Tap to order it." }]);
  await s.say("get me an uber to grand central");
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /A ride to Grand Central Terminal[^]*Uber: https:\/\/m\.uber\.com\/ul\/\?[^]*Lyft: https:\/\/lyft\.com\/ride\?/);
  assert.equal(s.asked.filter((u) => u.includes("nominatim")).length, 1);
  const tool = s.app.tools.get("one_tap_link")!;
  assert.equal(tool.untrustedOutput, true); assert.equal(tool.untrustedFor!({ kind: "ride", to: "Grand Central" }), true);
  for (const kind of ["parcel", "flight", "shop", "whatsapp"]) assert.equal(tool.untrustedFor!({ kind }), false, kind);
  assert.equal(tool.risk, "read_only");
});

test("his words load the links, and a request about code does not", () => {
  const groups = ["links", "lookup", "code", "browser", "program"].map((name) => ({ name, description: "", tools: [] })) as never, wants = (t: string) => groupsFor(t, groups).includes("links");
  for (const t of ["track my package", "get me an uber to jfk", "flights from boston to miami jan 15", "book me a table for 2 at nobu", "order me a pizza", "where can i watch dune", "apartments for rent in boston"]) assert.ok(wants(t), t);
  for (const t of ["hey how are you", "what is on my calendar today", "write a poem about the sea", "fix the bug in src/order.ts that breaks the delivery tests", "refactor the booking function and run the unit tests"]) assert.ok(!wants(t), t);
});
