// ADR-0210 (E-520..E-523): the tool contract. What a tool hands back is checked against one output shape, a tool that
// returns garbage never reads as a plain success or a plain failure of an action that may have run, every tool can
// be described by one manifest (schemas, permission, cost, timeout, retry, side effects, idempotency, alternatives),
// and a failing tool names other registered tools that can do the same job (never runs them itself).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { auditManifest, toolOutputSchema } from "../../src/tools/manifest.ts";
import { testApp } from "./helpers.ts";

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const tool = (name: string, run: (...a: any[]) => Promise<any>, extra: Partial<Tool<any>> = {}): Tool<any> =>
  ({ name, description: `A test tool called ${name} that does one thing.`, risk: "read_only", input: z.object({}).passthrough(), run, ...extra }) as Tool<any>;
const call = (name: string) => ({ id: "c1", name, input: {} });

describe("E-520: a tool's result is checked against one output shape", () => {
  const broken: Array<[string, unknown]> = [
    ["nothing at all", undefined],
    ["null", null],
    ["a number", 42],
    ["text that is not a string", { text: 42 }],
    ["no text", { urls: [] }],
    ["urls that are not a list of strings", { text: "x", urls: "https://a.example" }],
    ["an artifact without a path", { text: "x", artifact: { name: "a.txt" } }],
  ];
  for (const [what, value] of broken) {
    it(`a read-only tool that returns ${what} fails plainly, naming the tool`, async () => {
      const reg = createToolRegistry([tool("t", async () => value)]);
      const r = await reg.execute(call("t"), ctx());
      assert.equal(r.isError, true);
      assert.match(r.text, /Tool t returned a malformed result/);
      assert.doesNotMatch(r.text, /Cannot read properties|is not a function/, "not a raw TypeError");
      assert.equal(r.errorClass, "permanent");
      assert.equal(r.unknown, undefined);
    });
  }

  it("an action that returned garbage may have run: its outcome is unknown, not a plain failure", async () => {
    const reg = createToolRegistry([tool("send_it", async () => ({ text: 7 }), { risk: "consequential", noReplay: true })]);
    const r = await reg.execute(call("send_it"), ctx());
    assert.equal(r.isError, true);
    assert.equal(r.errorClass, "ambiguous");
    assert.equal(r.unknown, true);
    assert.match(r.text, /Outcome unknown/);
  });

  it("a repeat-safe action that returned garbage is not marked unknown", async () => {
    const reg = createToolRegistry([tool("make_file", async () => undefined, { risk: "reversible", repeatSafe: true })]);
    const r = await reg.execute(call("make_file"), ctx());
    assert.equal(r.isError, true);
    assert.equal(r.unknown, undefined);
  });

  // E-1414: the builder's lines for the record grow with the site (its sample sections, its pictures). A long one is no broken result.
  it("what a tool states for the task's record is passed on, and a very long one is cut at the end of a line", async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `Line ${i}: ${"x".repeat(40)}.`);
    const reg = createToolRegistry([tool("short", async () => ({ text: "hello", record: "Result: PASS" })), tool("long", async () => ({ text: "hello", record: lines.join("\n") }))]);
    assert.equal((await reg.execute(call("short"), ctx())).record, "Result: PASS");
    const r = await reg.execute(call("long"), ctx());
    assert.deepEqual([r.isError, r.text], [false, "hello"]);
    const kept = r.record!.split("\n");
    assert.ok(kept.length > 50 && r.record!.length <= 8_000, `${kept.length} lines, ${r.record!.length} characters`);
    assert.deepEqual(kept, lines.slice(0, kept.length), "whole lines, from the first");
    const one = createToolRegistry([tool("one", async () => ({ text: "hello", record: "y".repeat(9_000) }))]);
    assert.equal((await one.execute(call("one"), ctx())).record!.length, 8_000);
  });

  it("a good structured result passes unchanged", async () => {
    const reg = createToolRegistry([tool("ok", async () => ({ text: "hello", urls: ["https://a.example"], artifact: { name: "a.txt", path: "/w/a.txt" } }))]);
    const r = await reg.execute(call("ok"), ctx());
    assert.equal(r.isError, false);
    assert.equal(r.text, "hello");
    assert.deepEqual(r.urls, ["https://a.example"]);
    assert.deepEqual(r.artifact, { name: "a.txt", path: "/w/a.txt" });
  });

  it("an empty answer is said to be empty, so the model never reads a blank as a result", async () => {
    const reg = createToolRegistry([tool("quiet", async () => "")]);
    const r = await reg.execute(call("quiet"), ctx());
    assert.equal(r.isError, false);
    assert.equal(r.text, "(the tool returned no output)");
  });

  it("a tool that returns a malformed result counts against its service like any other temporary failure", async () => {
    const reg = createToolRegistry([tool("flaky", async () => ({ text: 1 }), { risk: "consequential", noReplay: true })]);
    for (let i = 0; i < 3; i++) await reg.execute(call("flaky"), ctx());
    const held = await reg.execute(call("flaky"), ctx());
    assert.match(held.text, /^Not run: flaky failed 3 times/);
  });
});

describe("E-521: one manifest describes every tool", () => {
  const reg = createToolRegistry([
    tool("look", async () => "x", { group: "g" }),
    tool("send", async () => "x", { risk: "consequential", noReplay: true, timeoutMs: 5_000, paid: "sms", untrustedOutput: true }),
    tool("note", async () => "x", { risk: "reversible", repeatSafe: true, contained: true, input: z.object({ text: z.string() }).strict() }),
  ], { paid: () => false });

  it("states what the tool takes, gives, may do and costs", () => {
    const m = Object.fromEntries(reg.manifest().map((e) => [e.name, e]));
    assert.equal(m.look!.permission, "runs");
    assert.equal(m.look!.sideEffects, "none");
    assert.equal(m.look!.idempotency, "read-only");
    assert.deepEqual(m.look!.retry, { automatic: true, attempts: 2 });
    assert.equal(m.look!.group, "g");
    assert.equal(m.look!.cost, "free");

    assert.equal(m.send!.permission, "always-asks");
    assert.equal(m.send!.sideEffects, "external");
    assert.equal(m.send!.idempotency, "no-replay");
    assert.deepEqual(m.send!.retry, { automatic: false, attempts: 0 });
    assert.equal(m.send!.timeoutMs, 5_000);
    assert.equal(m.send!.cost, "paid:sms");
    assert.equal(m.send!.available, "refused at $0: sms is not named in IMPEX_PAID_SERVICES");
    assert.equal(m.send!.untrustedOutput, true);

    assert.equal(m.note!.permission, "asks-unless-granted");
    assert.equal(m.note!.sideEffects, "internal");
    assert.equal(m.note!.idempotency, "repeat-safe");
    assert.equal((m.note!.inputSchema as any).properties.text.type, "string");
    assert.deepEqual(m.note!.outputSchema, toolOutputSchema());
  });

  it("shows a service the circuit breaker is holding", async () => {
    const r2 = createToolRegistry([tool("down", async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:9"); })]);
    for (let i = 0; i < 3; i++) await r2.execute(call("down"), ctx());
    assert.match(String(r2.manifest()[0]!.available), /^held: /);
  });

  it("the audit reports a consequential tool that says nothing about repeating it, and a too-short description", () => {
    const entries = createToolRegistry([
      tool("pay", async () => "x", { risk: "consequential" }),
      tool("ok_send", async () => "x", { risk: "consequential", noReplay: true }),
      { ...tool("short", async () => "x"), description: "Hi." } as Tool<any>,
    ]).manifest();
    const found = auditManifest(entries).map((f) => `${f.tool}:${f.problem}`).sort();
    assert.deepEqual(found, ["pay:idempotency-undeclared", "short:description-too-short"]);
  });
});

describe("E-522: a failing tool names the registered tools that can do the same job", () => {
  const down = async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:9"); };
  it("names only registered alternatives, and never runs them", async () => {
    let ran = 0;
    const reg = createToolRegistry([
      tool("primary", down, { alternatives: ["backup", "ghost"] }),
      tool("backup", async () => { ran++; return "x"; }),
    ]);
    const r = await reg.execute(call("primary"), ctx());
    assert.equal(r.isError, true);
    assert.match(r.text, /Other tools that can do this job: backup\./);
    assert.doesNotMatch(r.text, /ghost/);
    assert.equal(ran, 0);
  });

  it("says nothing when the failure is about the input, not the service", async () => {
    const reg = createToolRegistry([
      tool("primary", async () => { throw new Error("HTTP 404 not found"); }, { alternatives: ["backup"] }),
      tool("backup", async () => "x"),
    ]);
    const r = await reg.execute(call("primary"), ctx());
    assert.doesNotMatch(r.text, /Other tools/);
  });

  it("also names them when the breaker holds the service", async () => {
    const reg = createToolRegistry([tool("primary", down, { alternatives: ["backup"] }), tool("backup", async () => "x")]);
    for (let i = 0; i < 3; i++) await reg.execute(call("primary"), ctx());
    const held = await reg.execute(call("primary"), ctx());
    assert.match(held.text, /^Not run: primary/);
    assert.match(held.text, /Other tools that can do this job: backup\./);
  });
});

describe("E-523: every real tool honours the contract", () => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on" });
  const entries = app.tools.manifest();

  it("the app registers a real set of tools", () => {
    assert.ok(entries.length > 100, `only ${entries.length} tools`);
  });

  it("no audit finding: every consequential tool says whether repeating it is safe, every description says what it does", () => {
    assert.deepEqual(auditManifest(entries), []);
  });

  it("every declared alternative is a tool that exists", () => {
    const names = new Set(entries.map((e) => e.name));
    const bad = entries.flatMap((e) => (e.declaredAlternatives ?? []).filter((a) => !names.has(a)).map((a) => `${e.name} -> ${a}`));
    assert.deepEqual(bad, []);
  });

  it("every entry is complete and its input schema is an object schema", () => {
    for (const e of entries) {
      assert.equal(e.inputSchema.type, "object", e.name);
      assert.ok(e.description.length >= 25, e.name);
      assert.ok(["runs", "asks-unless-granted", "always-asks"].includes(e.permission), e.name);
      assert.ok(["none", "internal", "external"].includes(e.sideEffects), e.name);
    }
  });
});
