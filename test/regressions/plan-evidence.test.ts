// P1-3: plan steps marked done without evidence belonging to that step.
// See docs/audit/2026-12-02-independent-audit.md. Expected-red until the plan evidence is per step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPlanUpdate, unbackedDone, type Plan } from "../../src/brain/plan.ts";

const twoSteps: Plan = {
  steps: [
    { title: "Read the file", status: "pending" },
    { title: "Send the invoice", status: "pending" },
  ],
};

test("P1-3: one successful tool step cannot back two steps marked done", () => {
  const openedAt = new Map([
    ["read the file", 0],
    ["send the invoice", 0],
  ]);
  // One success has happened since both steps opened. Both are then declared done.
  const result = applyPlanUpdate(
    twoSteps,
    {
      steps: [
        { title: "Read the file", status: "done", note: "read it" },
        { title: "Send the invoice", status: "done", note: "sent it" },
      ],
    },
    { okSteps: 1, openedAt },
  );

  assert.equal(
    result.ok,
    false,
    "a single success cannot be the evidence for both reading a file and sending an invoice",
  );
});

test("P1-3: a step marked done with no success since it opened is rejected", () => {
  const openedAt = new Map([
    ["read the file", 1],
    ["send the invoice", 1],
  ]);
  // okSteps == openedAt: nothing succeeded after the steps opened.
  const unbacked = unbackedDone(
    [
      { title: "Read the file", status: "done", note: "read it" },
      { title: "Send the invoice", status: "done", note: "sent it" },
    ],
    twoSteps,
    { okSteps: 1, openedAt },
  );
  assert.deepEqual(unbacked, [1, 2], "both done steps have no success behind them");

  const result = applyPlanUpdate(
    twoSteps,
    {
      steps: [
        { title: "Read the file", status: "done", note: "read it" },
        { title: "Send the invoice", status: "done", note: "sent it" },
      ],
    },
    { okSteps: 1, openedAt },
  );
  assert.equal(result.ok, false);
});
