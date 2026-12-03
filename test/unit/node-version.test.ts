import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeVersionProblem } from "../node-version.ts";

test("the test runner refuses a Node older than 24 with one clear message, and accepts 24 and newer", () => {
  for (const old of ["22.23.5", "v22.23.5", "20.11.0", "18.0.0"]) {
    const problem = nodeVersionProblem(old);
    assert.ok(problem, `Node ${old} must be refused`);
    assert.match(problem!, /Node 24 or newer/);
    assert.match(problem!, /scripts\/codex-setup\.sh/);
  }
  for (const fine of ["24.0.0", "v24.23.0", "25.1.0", "30.0.0"]) assert.equal(nodeVersionProblem(fine), undefined, `Node ${fine} must be accepted`);
  assert.ok(nodeVersionProblem("not-a-version"), "an unreadable version is not trusted");
});
