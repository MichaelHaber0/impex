// Regression tests for defects found in the 2026-12-02 independent audit (docs/audit/2026-12-02-independent-audit.md).
//
// These tests assert the CORRECT behaviour. While a defect is open they FAIL on purpose: that is the repro.
// They live outside test/unit so `npm run check` (which every agent must keep green) is not blocked while the
// owner's fixes land. Run them with the node command in the README.
//
// Owners: see test/regressions/README.md for the finding -> owner map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { testApp } from "../unit/helpers.ts";
import type { Tool } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const toolCall = (id: string, name: string, input: Record<string, unknown>): FakeStep => ({
  reply: "",
  stopReason: "tool_use",
  toolCalls: [{ id, name, input }],
});

// P0-1 ---------------------------------------------------------------------------------------------------------
// A consequential, noReplay action whose answer was lost (HTTP 503) must not run twice. The classification of
// 5xx as "transient" (certainly did nothing) is what allows the model's identical retry through.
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

// P1-1 ---------------------------------------------------------------------------------------------------------
// An objective that names an outbound action, answered with "Done." and zero tool calls, is not done.
test("P1-1: 'Done.' with no tool call is not a completed email", async () => {
  const t = testApp({ gemini: [{ reply: "Done." }] });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Email Dana that I am running late.");
  t.app.close();

  assert.equal(r.steps.length, 0, "the model called no tool");
  assert.notEqual(r.status, "done", "nothing was sent, so the task cannot be recorded as done");
});

// P1-2 ---------------------------------------------------------------------------------------------------------
// A successful unrelated tool call must not make an unrelated completion claim count as evidence.
test("P1-2: an unrelated calculate call does not back 'The CRM contact is created.'", async () => {
  const t = testApp({
    gemini: [toolCall("c1", "calculate", { expression: "1 + 1" }), { reply: "The CRM contact is created." }],
  });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Add Dana to the CRM.");
  t.app.close();

  assert.deepEqual(r.steps.map((s) => s.tool), ["calculate"], "only the calculator ran");
  assert.notEqual(r.status, "done", "a calculator result is not evidence that a CRM record was created");
});

test("P1-2: an unrelated remember call does not back 'I updated the CRM contact.'", async () => {
  const t = testApp({
    gemini: [toolCall("c1", "remember", { text: "A harmless note." }), { reply: "I updated the CRM contact." }],
  });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Update Dana's CRM contact.");
  t.app.close();

  assert.deepEqual(r.steps.map((s) => s.tool), ["remember"], "only memory changed");
  assert.notEqual(r.status, "done", "writing one memory note is not evidence that a CRM record was updated");
});
