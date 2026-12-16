import { test } from "node:test";
import assert from "node:assert/strict";
import { createProgress, stepPhrase } from "../../src/chat/progress.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import type { Plan } from "../../src/brain/plan.ts";

const step = (tool: string, ok = true): StepRecord => ({ tool, input: {}, ok, output: "SECRET page text", latencyMs: 1 });

test("a tool call becomes a short phrase and an unknown tool reads by its name", () => {
  assert.equal(stepPhrase("web_search"), "searching the web");
  assert.equal(stepPhrase("read_file"), "reading files");
  assert.equal(stepPhrase("xero_invoice_list"), "using xero invoice list");
});

test("progress says where the work stands without tool output, links or the model's long titles", () => {
  const p = createProgress();
  assert.equal(p.line(), "just getting started");
  p.onStep(step("web_search"));
  p.onStep(step("read_file", false));
  assert.equal(p.counts().steps, 2);
  assert.equal(p.counts().failed, 1);
  assert.doesNotMatch(p.line(), /SECRET/);
  const plan: Plan = { steps: [
    { title: "Find the invoices", status: "done" },
    { title: "Compare https://evil.example/x them with the bank export " + "x".repeat(200), status: "in_progress" },
    { title: "Write the summary", status: "pending" },
    { title: "Old idea", status: "superseded" },
  ] };
  p.onPlan(plan);
  const line = p.line();
  assert.match(line, /^1 of 3 steps done, now: Compare them with the bank export/);
  assert.doesNotMatch(line, /evil\.example/);
  assert.ok(line.length < 200);
  assert.match(line, /last: reading files/);
});

test("many actions are counted once there are more than three", () => {
  const p = createProgress();
  for (let i = 0; i < 5; i++) p.onStep(step("grep"));
  assert.match(p.line(), /\(5 actions so far\)/);
});
