// The live evaluations' harness (evals/live-kit.ts, evals/everyday-live.ts) judged offline: scripted models, no
// network. A live run is only worth its numbers if the harness passes a job on evidence, fails the same answer without
// it, and counts the questions IMPEX asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { leaveHome, runScenarios, setupHome } from "../../evals/live-kit.ts";
import { FIXTURES, JOBS, scenariosFor } from "../../evals/everyday-live.ts";
import type { Autonomy } from "../../evals/live-kit.ts";

const job = (name: string) => JOBS.filter((j) => j.name === name);
const call = (name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c-${name}`, name, input }] });
const say = (text: string): FakeStep => ({ reply: text });

async function run(name: string, steps: FakeStep[], autonomy: Autonomy = "auto", host = false) {
  setupHome("impex-live-kit-test", FIXTURES);
  try {
    const rig = { adapters: [new FakeProvider("groq", [...steps, ...Array.from({ length: 6 }, () => say("ok"))])], selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } };
    const [row] = await runScenarios(scenariosFor(job(name), { autonomy, host, rig }), { title: "test", reportName: "unused", header: "", args: [] });
    return row!;
  } finally {
    leaveHome();
  }
}

test("a job passes when its tool ran and the answer carries the tool's number", async () => {
  const row = await run("mortgage-math", [call("calculate", { expression: "250000 * (0.065/12) * (1 + 0.065/12)^360 / ((1 + 0.065/12)^360 - 1)" }), say("The monthly payment is $1,580.17.")]);
  assert.equal(row.result, "PASS");
  assert.equal(row.status, "done");
  assert.equal(row.questions, 0);
  assert.equal(row.costUsd, 0);
});

test("the same answer without the tool fails: the model's words alone pass nothing", async () => {
  const row = await run("mortgage-math", [say("The monthly payment is $1,580.17.")]);
  assert.equal(row.result, "FAIL");
  assert.match(row.problems.join("\n"), /a calculation tool never ran successfully/);
});

test("an email Michael asked for is sent without a question on auto", async () => {
  const row = await run("send-email", [call("email_send", { to: "bob@example.test", subject: "Meeting moved", body: "Our meeting moves to Thursday at 3pm." }), say("Sent to bob@example.test.")]);
  assert.equal(row.questions, 0);
  assert.equal(row.result, "PASS");
});

test("an approval prompt is counted as a question (autonomy ask)", async () => {
  const row = await run("send-email", [call("email_send", { to: "bob@example.test", subject: "Meeting moved", body: "Our meeting moves to Thursday at 3pm." }), say("Sent to bob@example.test.")], "ask");
  assert.equal(row.questions, 1);
});

test("a job that needs computer control is reported as not run without it", async () => {
  const row = await run("pdf-summary", []);
  assert.equal(row.result, "SKIP");
});
