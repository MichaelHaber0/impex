// Failed-call memory in the agent loop (ADR-0084, bug B-15 part 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createFailureMemory, errorKey, HARD_LIMIT, REPEAT_LIMIT } from "../../src/brain/failures.ts";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { CATALOG } from "../../src/models/catalog.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("errorKey ignores timings and ids, so the same failure reads the same", () => {
  assert.equal(errorKey("✖ adds (12.5ms)\n  tmp-3f9a2c1d8e"), errorKey("✖ adds (3.1ms)\n  tmp-a1b2c3d4e5"));
  assert.notEqual(errorKey("✖ adds"), errorKey("✖ subtracts"));
});

test("a blocked call may run once more after a change; a new error starts over; the same error ends at the hard limit", () => {
  const m = createFailureMemory();
  assert.equal(m.failed("t", "disk full"), 1);
  assert.equal(m.failed("t", "disk full"), REPEAT_LIMIT);
  assert.match(m.blocked("t")!, /already failed 2 times/);
  m.changed();
  assert.equal(m.blocked("t"), undefined);
  assert.equal(m.failed("t", "permission denied"), 1); // the change did something: a new problem
  assert.equal(m.blocked("t"), undefined);
  for (let i = 2; i <= HARD_LIMIT; i++) { m.changed(); m.failed("t", "permission denied"); }
  m.changed();
  assert.match(m.blocked("t")!, /same error, with changes in between/);
  m.succeeded("t");
  assert.equal(m.blocked("t"), undefined);
});

function harness(steps: FakeStep[], tools: Tool<any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-failures-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] });
  const provider = new FakeProvider("groq", steps);
  const router = createRouter({
    candidates: [CATALOG.find((m) => m.id === "openai/gpt-oss-120b")!], registry: createRegistry([provider]),
    usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 5000, dailyBudgetUsd: 100,
  });
  const opts: TaskOptions = { router, tools: createToolRegistry(tools), logger, system: "sys", maxTokens: 1000, sessionId: "s", grants: new Set(["note"]), limits: { maxSteps: 40, maxTimeMs: 60_000, maxCostUsd: 5 }, tasksFile: path.join(dir, "tasks.jsonl") };
  return { provider, opts };
}
const turn = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("B-15: alternating a failing call with harmless writes no longer runs it forever", async () => {
  let runs = 0;
  const check: Tool<Record<string, never>> = { name: "check", description: "x", risk: "read_only", input: z.object({}).strict(), run: async () => { runs++; throw new Error("1 test failed: adds"); } };
  const note: Tool<{ t: string }> = { name: "note", description: "x", risk: "reversible", input: z.object({ t: z.string() }).strict(), run: async ({ t }) => `noted ${t}` };
  const steps: FakeStep[] = [];
  for (let i = 0; i < 8; i++) steps.push(turn(`c${i}`, "check", {}), turn(`n${i}`, "note", { t: `n${i}` }));
  const { opts } = harness([...steps, { reply: "Stuck." }], [check, note]);
  await runTask(opts, [], "make the tests pass");
  assert.equal(runs, HARD_LIMIT); // was 8: every harmless write wiped the memory
});

test("B-15: fix-and-retest that makes progress (a different error each time) is never blocked", async () => {
  let runs = 0;
  const errors = ["3 failed: a, b, c", "2 failed: b, c", "1 failed: c", "1 failed: d", "1 failed: e"];
  const check: Tool<Record<string, never>> = { name: "check", description: "x", risk: "read_only", input: z.object({}).strict(), run: async () => { const e = errors[runs++]; if (e) throw new Error(e); return "all passed"; } };
  const edit: Tool<{ t: string }> = { name: "note", description: "x", risk: "reversible", input: z.object({ t: z.string() }).strict(), run: async ({ t }) => `edited ${t}` };
  const steps: FakeStep[] = [];
  for (let i = 0; i < 6; i++) steps.push(turn(`c${i}`, "check", {}), turn(`e${i}`, "note", { t: `fix ${i}` }));
  const { opts } = harness([...steps, { reply: "Done." }], [check, edit]);
  await runTask(opts, [], "make the tests pass");
  assert.equal(runs, 6);
});
