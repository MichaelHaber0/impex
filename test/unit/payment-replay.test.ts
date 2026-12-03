// E-25 (P0, OpenCode audit 2026-12-02): a money-moving action ran twice after an HTTP 503, because 503 was classed
// "transient" (certainly did nothing) and that freed the model's identical retry. These tests fail on the old
// classification. The first one is OpenCode's expected-red test from `test/regressions/reliability.test.ts` (PR #29,
// "P0-1"), copied unchanged so `npm run check` holds it too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { testApp } from "./helpers.ts";
import { apiBaseTools, apiTool, noAnswer } from "../../src/connections/api.ts";
import { certainlyNotDone, classifyError, guidance, outcomeUnknown, retryable } from "../../src/tools/outcome.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const toolCall = (id: string, name: string, input: Record<string, unknown>): FakeStep => ({
  reply: "",
  stopReason: "tool_use",
  toolCalls: [{ id, name, input }],
});

test("P0-1: a consequential noReplay action is not run twice after HTTP 503", async () => {
  let runs = 0;
  const pay: Tool<{ to: string; amount: number }> = {
    name: "send_money",
    description: "Send money to a payee.",
    risk: "consequential",
    noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }),
    run: async () => {
      runs += 1;
      throw new Error("HTTP 503 Service Unavailable");
    },
  };
  const t = testApp(
    {
      gemini: [
        toolCall("m1", "send_money", { to: "ACME", amount: 250 }),
        toolCall("m2", "send_money", { to: "ACME", amount: 250 }),
        { reply: "The payment did not go through." },
      ],
    },
    { IMPEX_AUTONOMY: "full" },
    { extraTools: [pay] },
  );
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Pay ACME $250.");
  t.app.close();

  assert.equal(runs, 1, "a lost answer to a payment must never let the same payment run again");
  assert.notEqual(r.status, "done");
});

test("E-25: after a 503 the payment is reported as an unknown outcome, never as 'did not go through'", async () => {
  const pay: Tool<{ to: string; amount: number }> = {
    name: "send_money", description: "Send money to a payee.", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }),
    run: async () => { throw new Error("Payments API answered HTTP 503: upstream connect error or disconnect/reset before headers"); },
  };
  const t = testApp({ gemini: [toolCall("m1", "send_money", { to: "ACME", amount: 250 }), { reply: "The payment did not go through." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [pay] });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Pay ACME $250.");
  t.app.close();
  assert.notEqual(r.status, "done");
  assert.match(r.steps[0]!.output, /Outcome unknown.*Do not send it again/s);
  assert.match(r.text, /outcome unknown/i, "the answer names the payment whose outcome is unknown");
});

test("E-25: what frees an action to run again, and what keeps a read retrying", () => {
  // May have acted: never sent again blindly.
  for (const text of ["HTTP 503 Service Unavailable", "Stripe answered HTTP 503", "503 Service Temporarily Unavailable", "upstream connect error or disconnect/reset before headers. reset reason: connection termination", "HTTP 500", "HTTP 502 Bad Gateway", "HTTP 504 Gateway Timeout"]) {
    const c = classifyError(text);
    assert.equal(c, "ambiguous", text);
    assert.equal(certainlyNotDone(c), false, text);
    assert.equal(outcomeUnknown(c, "consequential"), true, text);
    assert.equal(outcomeUnknown(c, "reversible"), true, text);
    assert.equal(retryable(c), true, `a read that met "${text}" is still retried`);
    assert.match(guidance(c, "consequential"), /Do not send it again/);
    assert.match(guidance(c, "read_only"), /temporary failure/, "a read keeps the advice it had");
  }
  // Turned away before the service took it: free to try again.
  for (const text of ["HTTP 429 Too Many Requests", "rate limit exceeded", "fetch failed: connect ECONNREFUSED 10.0.0.1:443", "getaddrinfo ENOTFOUND api.example.test", "Google API 403: rateLimitExceeded"])
    assert.equal(certainlyNotDone(classifyError(text)), true, text);
  assert.equal(classifyError("Order #503 was refunded"), "permanent", "a bare number is still not a status code");
});

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const call = (name: string, input: unknown) => ({ id: "c1", name, input });

test("E-25: the registry still retries a read-only call that met a 503, and never repeats an action that did", async () => {
  let reads = 0;
  let writes = 0;
  const read: Tool<Record<string, never>> = { name: "balance", description: "x", risk: "read_only", input: z.object({}), run: async () => { if (++reads === 1) throw new Error("HTTP 503 Service Unavailable"); return "42"; } };
  const write: Tool<Record<string, never>> = { name: "refund", description: "x", risk: "consequential", noReplay: true, input: z.object({}), run: async () => { writes++; throw new Error("HTTP 503 Service Unavailable"); } };
  const registry = createToolRegistry([read, write]);
  const r = await registry.execute(call("balance", {}), ctx());
  assert.equal(r.isError, false);
  assert.equal(reads, 2);
  const w = await registry.execute(call("refund", {}), ctx());
  assert.equal(writes, 1);
  assert.equal(w.unknown, true);
  assert.equal(w.errorClass, "ambiguous");
});

// ---- The API connection tools (Stripe, Square, Wise...): the words of a lost answer decide its class.

const fetchFails = (error: unknown): typeof globalThis.fetch => async () => { throw error; };
const lost = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 1.2.3.4:443"), { code: "ECONNREFUSED" }) });
const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

test("E-25: an API write whose answer was lost is an unknown outcome; one that never connected is certainly not done", async () => {
  for (const [error, expected] of [[lost, "ambiguous"], [timeout, "ambiguous"], [refused, "transient"]] as const) {
    const message = noAnswer("Stripe", error).message;
    assert.equal(classifyError(message), expected, message);
  }
  assert.match(noAnswer("Stripe", refused).message, /could not be reached \(ECONNREFUSED\)/);
  assert.match(noAnswer("Stripe", timeout).message, /did not answer \(timed out\)/);
  assert.match(noAnswer("Stripe", new Error("Public HTTP requires an allowed destination without URL credentials.")).message, /^Stripe: Public HTTP requires/);

  for (const make of [
    (f: typeof globalThis.fetch) => apiBaseTools({ name: "stripe", title: "Stripe", base: "https://api.stripe.com", api: { money: true, probe: "/v1/balance" }, fetch: f })[1],
    (f: typeof globalThis.fetch) => apiTool({ name: "pay", title: "Pay", url: "https://api.pay.example/v1/transfers", method: "POST", fetch: f }),
  ]) {
    let sent = 0;
    const tool = make(async (...args) => { sent++; return fetchFails(lost)(...args); }) as Tool<any>;
    const input = tool.name.endsWith("__write") ? { method: "POST", path: "/v1/refunds", body: { charge: "ch_1" } } : { body: { amount: 250 } };
    const registry = createToolRegistry([tool]);
    const r = await registry.execute(call(tool.name, input), ctx());
    assert.equal(sent, 1, tool.name);
    assert.equal(r.unknown, true, `${tool.name}: ${r.text}`);
    assert.match(r.text, /did not answer.*may have reached it/s, tool.name);
  }
});

test("E-25: an API write answered 2xx whose body was cut off happened; a 503 from the API is an unknown outcome", async () => {
  const cut: typeof globalThis.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{\"id\":")); c.error(new Error("other side closed")); } }), { status: 200 });
  const write = apiBaseTools({ name: "stripe", title: "Stripe", base: "https://api.stripe.com", api: { probe: "/v1/balance" }, fetch: cut })[1];
  const out = await write.run({ method: "POST", path: "/v1/refunds" }, ctx());
  assert.match(String(out), /^HTTP 200\n\[The connection ended before the whole response arrived\.\]/);

  const busy: typeof globalThis.fetch = async () => new Response("upstream connect error or disconnect/reset before headers", { status: 503 });
  for (const tool of [
    apiBaseTools({ name: "stripe", title: "Stripe", base: "https://api.stripe.com", api: { probe: "/v1/balance" }, fetch: busy })[1] as Tool<any>,
    apiTool({ name: "pay", title: "Pay", url: "https://api.pay.example/v1/transfers", method: "POST", fetch: busy }) as Tool<any>,
  ]) {
    const input = tool.name.endsWith("__write") ? { method: "POST", path: "/v1/refunds" } : { body: { amount: 250 } };
    const r = await createToolRegistry([tool]).execute(call(tool.name, input), ctx());
    assert.equal(r.errorClass, "ambiguous", r.text);
    assert.equal(r.unknown, true, r.text);
  }
});
