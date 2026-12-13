// E-610 (ADR-0221) in the whole app: on a machine with no model that keeps business data private, a task that is about
// to read the mailbox is stopped first, plainly; it used to read the mail, hold it, and fail at the next model call.
// All mocked (FakeProvider, a stub mailbox tool); no provider is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { createApp } from "../../src/app.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { testApp, testConfig } from "./helpers.ts";

/** An app whose only model is the unpaid Gemini one (it may train on what it is sent): no Groq, nothing else. */
function geminiOnly(script: FakeStep[], tool: Tool<Record<string, never>>) {
  const gemini = new FakeProvider("gemini", script);
  const app = createApp(testConfig({ GROQ_API_KEY: "" }), { adapters: [gemini], stderr: { write: () => true }, sleep: async () => {}, extraTools: [tool] });
  return { app, gemini };
}

const call = (id: string, name: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input: {} }] });
const mailbox = (ran: { n: number }): Tool<Record<string, never>> => ({
  name: "mailbox_read", description: "Read Michael's newest email.", risk: "read_only", untrustedOutput: true, privateOutput: true,
  input: z.object({}).strict(), run: async () => { ran.n += 1; return "From: Dana Ruiz. Invoice 4411 is overdue."; },
});

test("E-610: with only a model that may train on it, mail is not read, and the answer says what to add", async () => {
  const ran = { n: 0 };
  // No Groq key: Gemini (unpaid, may train) is the only model. Strict routing is the default.
  const { app, gemini } = geminiOnly(
    [call("g1", "mailbox_read"), { reply: "I could not read your mail: no model that keeps it private is set up. Install Ollama or add a free Groq key." }],
    mailbox(ran),
  );
  try {
    const report = app.privateRoutes();
    assert.equal(report.blocked, true, JSON.stringify(report.routes.map((r) => [r.id, r.state])));
    const session = app.orchestrator.createSession();
    await app.orchestrator.handle(session, "What does my newest email want?");
    assert.equal(ran.n, 0, "the mailbox tool never ran");
    const result = session.messages.find((m) => m.role === "tool")!;
    assert.match(result.text, /^Not run: No model that keeps your business data private can answer/);
    assert.match(result.text, /ollama pull/);
    assert.match(result.text, /Groq key/);
    assert.equal(result.privateData, undefined, "nothing was read, so nothing is marked private");
    // Gemini only ever saw the held text and the question, never mail.
    assert.equal(gemini.calls.length, 2);
    assert.doesNotMatch(JSON.stringify(gemini.calls), /Invoice 4411/);
  } finally {
    app.close();
  }
});

test("E-610: with a Groq key set up the same task reads the mail as before (short steps still fit)", async () => {
  const ran = { n: 0 };
  const { app, groq } = testApp(
    { gemini: [call("g1", "mailbox_read")], groq: [{ reply: "Dana wants invoice 4411 paid." }] },
    {}, { extraTools: [mailbox(ran)] },
  );
  try {
    assert.equal(app.privateRoutes().blocked, false);
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), "What does my newest email want?");
    assert.equal(ran.n, 1);
    assert.match(r.text, /4411/);
    assert.equal(groq.calls.length >= 1, true);
  } finally {
    app.close();
  }
});

test("E-610: with private routing switched off the mail is read and the report says so", async () => {
  const ran = { n: 0 };
  const { app } = geminiOnly([call("g1", "mailbox_read"), { reply: "Dana wants invoice 4411 paid." }], mailbox(ran));
  try {
    app.settings.set({ privateRouting: "off" });
    assert.equal(app.privateRoutes().blocked, false);
    assert.match(app.privateRoutes().summary, /Private routing is off/);
    await app.orchestrator.handle(app.orchestrator.createSession(), "What does my newest email want?");
    assert.equal(ran.n, 1);
  } finally {
    app.close();
  }
});
