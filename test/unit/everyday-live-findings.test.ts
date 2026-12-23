// What the live runs of the everyday jobs on free models showed in the loop itself (2026-12-23, ISSUES E-1592 on).
// Each test failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createArtifactTool } from "../../src/tools/builtin/artifacts.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";

/** One job in the real loop with a scripted model. */
async function job(request: string, toolsOf: (dir: string) => Tool<any>[], replies: FakeStep[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-everyday-live-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const model = new FakeProvider("groq", replies);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const opts: TaskOptions = { router, tools: createToolRegistry(toolsOf(dir)), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 40, maxCostUsd: 1, maxTimeMs: 300_000 }, autonomy: "auto" };
  const r = await runTask(opts, [], request);
  return { r, calls: model.calls, dir };
}
const uses = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

// ---------------------------------------------------------------- E-1597: three of nine file links came back under another address

test("E-1597: a file link the model wrote under another address is the file's own link again", async () => {
  // The three addresses as the free models wrote them, each around the right id.
  for (const [wrote, sent] of [
    ["The budget is ready: [monthly-budget.csv](https://v1/artifacts/ID)", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)"],
    ["The budget is ready: [monthly-budget.csv](https://v1.artifacts/ID).", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)."],
    ["The budget is ready: [ID](https://v1-artifacts.../v1/artifacts/ID)", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)"],
    ["The budget is ready: `sandbox:/v1/artifacts/ID/monthly-budget.csv`.", "The budget is ready: `/v1/artifacts/ID`."],
    ["The budget is ready: [monthly-budget.csv](/v1/artifacts/ID), four rows.", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID), four rows."],
  ] as const) {
    let folder = "";
    const id = () => fs.readdirSync(path.join(folder, "chat-artifacts"))[0]!;
    const { r } = await job("Make me a monthly budget as a spreadsheet file.", (dir) => [createArtifactTool(folder = dir)], [
      uses("a", "create_artifact", { name: "monthly-budget.csv", format: "csv", rows: [["Item", "Amount"], ["Rent", "1200"]] }),
      { get reply() { return wrote.replaceAll("ID", id()); } },
    ]);
    assert.equal(r.text, sent.replaceAll("ID", id()));
    assert.equal(r.messages.at(-1)!.text, r.text);
  }
});
