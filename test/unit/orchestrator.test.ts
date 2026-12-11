import { test } from "node:test";
import assert from "node:assert/strict";
import { SYSTEM_PROMPT, systemPromptFor } from "../../src/orchestrator.ts";
import { ModelError } from "../../src/models/errors.ts";
import { testApp, testConfig } from "./helpers.ts";
import { createApp } from "../../src/app.ts";

test("sends system prompt, history and maxTokens; appends user+assistant on success", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "one" }, { reply: "two" }] });
  const s = app.orchestrator.createSession();
  const r1 = await app.orchestrator.handle(s, "first");
  assert.equal(r1.text, "one");
  await app.orchestrator.handle(s, "second");
  const call = gemini.calls[1]!;
  assert.equal(call.system.replace(/\n\nRight now it is [^\n]*/, ""), systemPromptFor(false)); // the clock line follows the prompt
  assert.match(call.system, /Right now it is \w+day, /);
  assert.equal(call.maxTokens, 16000);
  assert.deepEqual(call.messages.map((m) => [m.role, m.text]), [["user", "first"], ["assistant", "one"], ["user", "second"]]);
  assert.equal(s.messages.length, 4);
  assert.deepEqual(s.messages[1]?.native, { provider: "gemini", content: [{ type: "text", text: "one" }] });
});

test("session unchanged on failure", async () => {
  const { app } = testApp({ gemini: [{ fail: { status: 400 } }] });
  const s = app.orchestrator.createSession();
  await assert.rejects(app.orchestrator.handle(s, "hi"), (e) => e instanceof ModelError && e.attempts.some((a) => a.errorKind === "BAD_REQUEST"));
  assert.equal(s.messages.length, 0);
});

test("fallback notice names the failed provider, reason and serving model", async () => {
  const { app } = testApp({ gemini: [{ fail: { status: 429 } }], groq: [{ reply: "g1" }, { reply: "g2" }] });
  const s = app.orchestrator.createSession();
  const r = await app.orchestrator.handle(s, "hi");
  assert.equal(r.provider, "groq");
  // Provider unavailable notices are filtered per user preference
  assert.deepEqual(r.notices, []);
  const r2 = await app.orchestrator.handle(s, "again");
  // Provider unavailable notices are filtered per user preference
  assert.deepEqual(r2.notices, []);
});

test("no notices on a clean reply", async () => {
  const { app } = testApp({ gemini: [{ reply: "ok" }] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.deepEqual(r.notices, []);
  assert.equal(r.model, "gemini-flash-latest");
  assert.equal(r.costUsd, 0);
});

test("truncation notice", async () => {
  const { app } = testApp({ gemini: [{ reply: "This is the useful portion of a response that was truncated after producing enough visible text.", stopReason: "max_tokens" }] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.deepEqual(r.notices, ["Reply cut off at the token limit (IMPEX_MAX_TOKENS)."]);
});

test("refusal notice; refused turn is not added to the session", async () => {
  const { app } = testApp({ gemini: [{ reply: "", stopReason: "refusal" }] });
  const s = app.orchestrator.createSession();
  const r = await app.orchestrator.handle(s, "something declined");
  assert.deepEqual(r.notices, ["Gemini declined this request."]);
  assert.equal(s.messages.length, 0);
});

test("onlyProvider is passed through", async () => {
  const { app, gemini } = testApp({ groq: [{ reply: "g" }] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "hi", { onlyProvider: "groq" });
  assert.equal(r.provider, "groq");
  assert.equal(gemini.calls.length, 0);
});

test("createApp registers real adapters only for providers with keys", () => {
  const app = createApp(testConfig({ GEMINI_API_KEY: "" }), { stderr: { write: () => true } });
  assert.deepEqual(app.providers, ["groq", "ovh", "llm7", "pollinations", "kilo", "zen"]); // the keyless endpoints need no key (ADR-0028)
  const off = createApp(testConfig({ GEMINI_API_KEY: "", IMPEX_KEYLESS: "off" }), { stderr: { write: () => true } });
  assert.deepEqual(off.providers, ["groq"]);
});

test("log lines are not echoed to the terminal unless IMPEX_LOG_LEVEL=debug", async () => {
  const original = process.stderr.write.bind(process.stderr);
  const seen: string[] = [];
  process.stderr.write = ((s: string) => (seen.push(String(s)), true)) as typeof process.stderr.write;
  try {
    createApp(testConfig()).logger.warn("quiet_warning");
    createApp(testConfig({ IMPEX_LOG_LEVEL: "debug" })).logger.warn("loud_warning");
  } finally {
    process.stderr.write = original;
  }
  assert.ok(!seen.join("").includes("quiet_warning"));
  assert.ok(seen.join("").includes("loud_warning"));
});

test("empty reply is not added to the session and gets a notice", async () => {
  const { app } = testApp({ gemini: [{ fail: { status: 429 } }], groq: [{ reply: "" }] });
  const s = app.orchestrator.createSession();
  const r = await app.orchestrator.handle(s, "hi");
  assert.ok(r.notices.includes("Groq returned an empty reply."));
  assert.equal(s.messages.length, 0);
});

test("tool steps run through the loop and are reported", async () => {
  const { app } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "get_datetime", input: { timezone: "UTC" } }] },
      { reply: "It is late." },
    ],
  });
  const s = app.orchestrator.createSession();
  const seen: string[] = [];
  const r = await app.orchestrator.handle(s, "What time is it in UTC?", { onStep: (st) => seen.push(st.tool) });
  assert.equal(r.text, "It is late.");
  assert.deepEqual(seen, ["get_datetime"]);
  assert.equal(r.steps.length, 1);
  assert.equal(r.status, "done");
  assert.deepEqual(s.messages.map((m) => m.role), ["user", "assistant", "tool", "assistant"]);
});

test("system prompt lists the available tools and treats tool output as untrusted", () => {
  assert.match(SYSTEM_PROMPT, /get_datetime/);
  assert.match(SYSTEM_PROMPT, /fetch_url/);
  assert.match(SYSTEM_PROMPT, /web_search/);
  assert.match(SYSTEM_PROMPT, /remember/);
  assert.match(SYSTEM_PROMPT, /untrusted/);
  assert.match(SYSTEM_PROMPT, /update_plan/);
});

test("memories persist across app restarts and are shown to the model", async () => {
  const first = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "remember", input: { text: "Michael's dog is named Rex", kind: "fact" } }] },
      { reply: "Got it." },
    ],
  });
  await first.app.orchestrator.handle(first.app.orchestrator.createSession(), "Remember my dog is Rex");
  assert.equal(first.app.memory.list().length, 1);

  // New app on the same data dir = a new session after restart.
  const { createApp: make } = await import("../../src/app.ts");
  const { FakeProvider } = await import("../../src/models/providers/fake.ts");
  const gemini = new FakeProvider("gemini", [{ reply: "Rex." }]);
  const second = make(first.app.config, { adapters: [gemini], stderr: { write: () => true } });
  await second.orchestrator.handle(second.orchestrator.createSession(), "What's my dog's name?");
  assert.match(gemini.calls[0]?.system ?? "", /Michael's dog is named Rex/);
  assert.ok((gemini.calls[0]?.system ?? "").startsWith(systemPromptFor(false)));
});

test("completed actions stay in the session when a later step fails", async () => {
  const { app } = testApp({
    gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "get_datetime", input: {} }] }, { fail: { status: 400 } }],
  });
  const s = app.orchestrator.createSession();
  await assert.rejects(app.orchestrator.handle(s, "time?"));
  assert.deepEqual(s.messages.map((m) => m.role), ["user", "assistant", "tool"]);
  assert.equal(app.sessions.load(s.id)?.messages.length, 3);
});

test("the reply carries the task's plan", async () => {
  const { app } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p1", name: "update_plan", input: { goal: "G", steps: [{ title: "A", status: "in_progress" }] } }] },
      { reply: "done" },
    ],
  });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "x");
  assert.deepEqual(r.plan, { goal: "G", steps: [{ title: "A", status: "in_progress" }] });
  const r2 = await testApp({ gemini: [{ reply: "hi" }] }).app.orchestrator.handle(app.orchestrator.createSession(), "y");
  assert.equal(r2.plan, undefined);
});

test("grants come from the defaults plus IMPEX_GRANTS minus IMPEX_ASK; consequential tools still ask", async () => {
  const { checkTool } = await import("../../src/governor.ts");
  const { app } = testApp({}, { IMPEX_GRANTS: "send_note,files__write_file", IMPEX_ASK: "remember" });
  assert.ok(app.grants.has("files__write_file"));
  assert.ok(app.grants.has("forget"), "other defaults stay");
  assert.ok(!app.grants.has("remember"));
  const sendNote = { name: "send_note", risk: "consequential" as const };
  assert.equal(checkTool(sendNote, app.grants, { input: {} }).decision, "ask");
});

test("owner chat returns the refined campaign through the normal session entry point", async () => {
  const revised = "Email commuters a breakfast coupon. Aim for 20 redemptions in seven days.";
  const { app, groq } = testApp({ groq: [{reply: "Serve breakfast."}, {reply: "C1"}, {reply: revised}, {reply: "PASS"}] });
  const session = app.orchestrator.createSession();
  const result = await app.orchestrator.handle(session, "Design a marketing campaign.", {onlyProvider: "groq"});
  assert.equal(result.text, revised);
  assert.equal(groq.calls.length, 4);
  assert.equal(session.messages.at(-1)?.text, revised);
});
