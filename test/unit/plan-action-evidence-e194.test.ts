import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPlanUpdate } from "../../src/brain/plan.ts";

// E-194: one successful tool step of any kind backed one plan step, so a READ backed "Send the update" and the plan said
// done. A step that names an outward action needs a successful tool step that changes something (not read-only).

const step = (title: string, status: string, note?: string) => ({ title, status, ...(note ? { note } : {}) });
const ev = (okSteps: number, okChanges: number, opened = 0) => ({
  okSteps, okChanges,
  openedAt: new Map<string, number>([["send the update to the team", opened], ["check the inbox", opened]]),
  changeOpenedAt: new Map<string, number>([["send the update to the team", opened], ["check the inbox", opened]]),
});

test("E-194: a read does not back a step that sends something", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Send the update to the team", "in_progress")] });
  assert.ok(open.ok);
  const done = { steps: [step("Send the update to the team", "done", "sent")] };
  const refused = applyPlanUpdate(open.plan, done, ev(3, 0));
  assert.equal(refused.ok, false);
  assert.match(!refused.ok ? refused.error : "", /Step 1 cannot be marked done/);
  assert.match(!refused.ok ? refused.error : "", /changes something|send|post/i);
  assert.ok(applyPlanUpdate(open.plan, done, ev(3, 1)).ok, "a successful changing tool step backs it");
  assert.equal(applyPlanUpdate(open.plan, done, ev(5, 1, 0)).ok, true);
  assert.equal(applyPlanUpdate(open.plan, done, ev(5, 1, 1)).ok, false, "a change made before the step opened does not count");
});

test("E-194: steps that read, or only sound like actions, are not held to it", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Check the inbox", "in_progress"), step("Order the results by date", "pending")] });
  assert.ok(open.ok);
  const done = { steps: [step("Check the inbox", "done", "3 new"), step("Order the results by date", "pending")] };
  assert.ok(applyPlanUpdate(open.plan, done, ev(1, 0)).ok);
  const two = applyPlanUpdate(undefined, { steps: [step("Post office opening hours", "in_progress")] });
  assert.ok(two.ok);
  assert.ok(applyPlanUpdate(two.plan, { steps: [step("Post office opening hours", "done", "9 to 5")] }, { okSteps: 1, okChanges: 0, openedAt: new Map([["post office opening hours", 0]]), changeOpenedAt: new Map([["post office opening hours", 0]]) }).ok);
});

test("E-194: without change counts (a saved plan replayed, older callers) nothing new is refused", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Send the update to the team", "in_progress")] });
  assert.ok(open.ok);
  assert.ok(applyPlanUpdate(open.plan, { steps: [step("Send the update to the team", "done", "sent")] }, { okSteps: 2, openedAt: new Map([["send the update to the team", 0]]) }).ok);
});
