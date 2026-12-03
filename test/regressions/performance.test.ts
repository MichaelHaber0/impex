// Performance regressions from the 2026-12-02 independent audit. Run with the node command in the README.
// The numbers are measured here, not copied from a document; test/benchmarks/benchmarks.ts prints them in full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FREE_PROVIDERS } from "../../src/models/free-providers.ts";
import { testApp } from "../unit/helpers.ts";

const jsonChars = (v: unknown) => JSON.stringify(v).length;

/** A plain question, which is not chit-chat: the router sends the always-on tool set with it. */
async function firstRequest(text: string) {
  const t = testApp({ gemini: [{ reply: "An answer." }] });
  await t.app.orchestrator.handle(t.app.orchestrator.createSession(), text);
  const call = t.gemini.calls[0];
  t.app.close();
  assert.ok(call, "the model was called");
  return {
    system: call!.system.length,
    tools: jsonChars(call!.tools ?? []),
    toolCount: call!.tools?.length ?? 0,
    messages: jsonChars(call!.messages),
  };
}

// P2-3 ---------------------------------------------------------------------------------------------------------
// The smallest request ceiling in the free catalog is Pollinations' 24,000 characters (src/models/free-providers.ts).
// Every provider is tried after another fails, so an ordinary turn has to fit the smallest one, not only the best.
// 2,000 characters is the room this test leaves for Michael's question and the model's answer.
test("P2-3: an ordinary turn's fixed payload fits the smallest free-provider request ceiling", async () => {
  const fixed = await firstRequest("What is the capital of France?");
  const ceiling = Math.min(...FREE_PROVIDERS.map((p) => p.requestChars));
  const payload = fixed.system + fixed.tools;

  assert.ok(
    payload + 2_000 <= ceiling,
    `fixed payload is ${payload} chars (${fixed.system} system + ${fixed.tools} for ${fixed.toolCount} tools); ` +
      `the smallest free-provider ceiling is ${ceiling}, leaving ${ceiling - payload} chars for the conversation`,
  );
});

// Guard: a chit-chat turn already sends no tools, so the fast lane must not regress into sending the catalog.
test("guard: a chit-chat turn sends no tool definitions", async () => {
  const chat = await firstRequest("Hi");
  assert.deepEqual(chat.toolCount, 0, "the fast lane pays for no tool schemas");
});
