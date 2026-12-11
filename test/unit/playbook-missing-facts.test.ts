// E-102: on free models the customer-inbox playbook either stopped mid-task on ask_michael (nothing drafted for up to 15
// minutes) or wrote a made-up delivery time into the customer's draft. A fact it cannot find is neither guessed nor asked
// mid-task: the draft says it will confirm, and the fact is listed for Michael at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAYBOOKS } from "../../src/playbooks/library.ts";

test("E-102: customer-inbox neither guesses nor asks mid-task for a fact it cannot find", () => {
  const steps = PLAYBOOKS.find((p) => p.name === "customer-inbox")!.steps;
  assert.match(steps, /delivery time/);
  assert.match(steps, /never guessed and never asked mid-task \(no ask_michael\)/);
  assert.match(steps, /saying you will confirm that point/);
  assert.match(steps, /'needs Michael' at the end/);
  assert.doesNotMatch(steps, /goes to Michael instead of into a reply/, "the old wording read as 'ask him now'");
});
