import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { engineeringSnapshotId, runEngineeringStage } from "../../src/engineering/engine.ts";
import { createEngineeringStore } from "../../src/engineering/store.ts";
import type { EngineeringModel, EngineeringModelRequest, NewEngineeringJob } from "../../src/engineering/types.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const checks: NewEngineeringJob["checks"] = [{ id: "result", kind: "contains", path: "output.txt", text: "verified" }];
const understanding = { requirements: ["Write the report."], assumptions: [], risks: [], complex: false };
const plan = { approach: "Write the report and check the expected text.", alternatives: ["Generate from a template."], decisions: [],
  milestones: [{ id: "report", title: "Write the report", dependsOn: [], checks: ["result"] }] };

async function invokeTool(request: EngineeringModelRequest, name: string, input: unknown) {
  return createToolRegistry(request.tools).execute({ id: "test-tool", name, input }, { now: Date.now, signal: request.signal, fetch });
}

function setup(t: TestContext, patch: Partial<NewEngineeringJob> = {}) {
  let clock = 10_000;
  const now = () => clock;
  const store = createEngineeringStore(":memory:", now);
  t.after(() => store.close());
  const { id } = store.add({
    objective: "Write a report", files: {}, checks, references: [], complex: false,
    deadlineAt: 1_000_000, maxAttempts: 40, maxCalls: 25, maxTokens: 1_000, maxCostUsd: 0, ...patch,
  });
  const read = () => store.get(id)!;
  const run = async (model: EngineeringModel, signal = new AbortController().signal) => {
    clock = Math.max(clock, read().nextRunAt);
    return runEngineeringStage({ store, model, now }, signal, id);
  };
  return { store, id, read, run, now };
}

test("a complex job retries a rejected plan, repairs a failed check, and independently reviews the verified snapshot", async (t) => {
  const { read, run } = setup(t, { complex: true, references: ["reference.md"], files: { "reference.md": "Write a report." } });
  let critiques = 0;
  const visited: string[] = [];
  const model: EngineeringModel = async (request) => {
    request.charge();
    request.charge({ inputTokens: 5, outputTokens: 2 });
    switch (request.stage) {
      case "understand":
        return understanding;
      case "research": {
        const read = await invokeTool(request, "workspace_read", { path: "reference.md" });
        assert.equal(read.isError, false);
        return { findings: [{ path: "reference.md", finding: "The report is required." }] };
      }
      case "plan":
        return plan;
      case "critique":
        return ++critiques === 1 ? { approved: false, feedback: ["Explicitly preserve the reference."] } : { approved: true, feedback: [] };
      case "execute": {
        const denial = await invokeTool(request, "workspace_write", { path: "reference.md", content: "changed" });
        assert.equal(denial.isError, true);
        await invokeTool(request, "workspace_write", { path: "output.txt", content: "draft" });
        return { summary: "Drafted the report." };
      }
      case "repair":
        await invokeTool(request, "workspace_write", { path: "output.txt", content: "verified" });
        return { summary: "Repaired the report." };
      case "review": {
        assert.ok(!request.tools.some((tool) => tool.risk !== "read_only"));
        const diff = await invokeTool(request, "workspace_diff", { path: "output.txt" });
        assert.match(diff.text, /\+ verified/);
        return { approved: true, findings: [] };
      }
      case "deliver":
        return { summary: "Verified the report.", limitations: [] };
      default:
        assert.fail(`Unexpected model stage ${request.stage}`);
    }
  };
  while (read().status === "queued") {
    visited.push(read().stage);
    assert.equal(await run(model), true);
  }
  const result = read();
  assert.deepEqual(visited, ["understand", "research", "plan", "critique", "plan", "critique", "execute", "test", "repair", "test", "review", "verify", "learn", "deliver"]);
  assert.equal(result.status, "done");
  assert.equal(result.files["reference.md"], "Write a report.");
  assert.deepEqual(result.modifiedFiles, ["output.txt"]);
  assert.deepEqual(result.checksRun.map(({ results }) => results[0]!.passed), [false, true, true]);
  assert.equal(result.verifiedSnapshot, engineeringSnapshotId(result.files));
  assert.equal(result.calls, 10);
  assert.equal(result.inputTokens + result.outputTokens, 70);
});

test("a dependency cycle prevents any write stage from being authorized", async (t) => {
  const { read, run } = setup(t);
  await run(async () => understanding);
  const impossible = { ...plan, milestones: [{ ...plan.milestones[0]!, dependsOn: ["report"] }] };
  for (let i = 0; i < 3; i++) await run(async () => impossible);
  assert.equal(read().status, "failed");
  assert.equal(read().stage, "plan");
  assert.match(read().error!, /dependency/);
  assert.deepEqual(read().files, {});
});

test("an interrupted or malformed execution cannot publish partial file writes", async (t) => {
  const { read, run } = setup(t);
  await run(async () => understanding);
  await run(async () => plan);
  const stop = new AbortController();
  await run(async (request) => {
    request.charge();
    await invokeTool(request, "workspace_write", { path: "output.txt", content: "interrupted" });
    stop.abort();
    return new Promise(() => {});
  }, stop.signal);
  assert.equal(read().stage, "execute");
  assert.equal(read().calls, 1);
  assert.equal(Object.hasOwn(read().files, "output.txt"), false);
  await run(async (request) => {
    await invokeTool(request, "workspace_write", { path: "output.txt", content: "malformed" });
    return { done: true };
  });
  assert.equal(read().stage, "execute");
  assert.deepEqual(read().files, {});
  assert.match(read().error!, /summary \(invalid_type\)/);
  await run(async (request) => {
    await invokeTool(request, "workspace_write", { path: "output.txt", content: "verified" });
    return { summary: "Wrote the report." };
  });
  assert.equal(read().stage, "test");
  assert.equal(read().files["output.txt"], "verified");
});

test("an over-budget response cannot publish writes and its reported usage remains durable", async (t) => {
  const { read, run } = setup(t);
  await run(async () => understanding);
  await run(async () => plan);
  await run(async (request) => {
    request.charge();
    await invokeTool(request, "workspace_write", { path: "output.txt", content: "verified" });
    request.charge({ inputTokens: 1_000, outputTokens: 1 });
    return { summary: "Wrote the report." };
  });
  assert.equal(read().stage, "execute");
  assert.equal(read().inputTokens, 1_000);
  assert.equal(read().outputTokens, 1);
  assert.deepEqual(read().files, {});
});

test("an unavailable validation backend blocks at the current checkpoint and can resume", async (t) => {
  const { store, id, read, run, now } = setup(t);
  await run(async () => understanding);
  await run(async () => plan);
  await run(async (request) => {
    await invokeTool(request, "workspace_write", { path: "output.txt", content: "verified" });
    return { summary: "Wrote the report." };
  });
  const signal = new AbortController().signal;
  const unused: EngineeringModel = async () => assert.fail("Validation cannot invoke a model.");
  await runEngineeringStage({
    store, now, model: unused,
    check: async (_files, check) => ({ id: check.id, passed: false, unavailable: true, detail: "Sandbox is unavailable." }),
  }, signal, id);
  assert.equal(read().status, "blocked");
  assert.equal(read().stage, "test");
  assert.equal(read().repairs, 0);
  assert.match(read().error!, /Sandbox is unavailable/);
  assert.equal(store.control(id, "resume")?.status, "queued");
  await run(unused);
  assert.equal(read().stage, "verify");
  assert.equal(read().error, undefined);
  assert.equal(read().files["output.txt"], "verified");
});
