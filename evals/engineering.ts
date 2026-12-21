import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { runEngineeringStage } from "../src/engineering/engine.ts";
import { createEngineeringModel } from "../src/engineering/model.ts";
import { createEngineeringStore } from "../src/engineering/store.ts";
import type { EngineeringCheck, EngineeringJob, EngineeringModel, NewEngineeringJob } from "../src/engineering/types.ts";
import { findModel } from "../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../src/models/providers/fake.ts";
import { createRegistry } from "../src/models/registry.ts";
import { createRouter } from "../src/models/router.ts";
import { createUsageTracker } from "../src/models/usage.ts";
import { createLogger } from "../src/shared/logger.ts";

const leaseMs = 10_000;
const signal = new AbortController().signal;
let callId = 0;
const reply = (output: object): FakeStep => ({ reply: JSON.stringify(output) });
const tool = (name: string, input: object): FakeStep => ({
  reply: "", stopReason: "tool_use", toolCalls: [{ id: `c${++callId}`, name, input }],
});
const write = (path: string, content: string) => tool("workspace_write", { path, content });
const diff = (path: string) => tool("workspace_diff", { path });
const understand = reply({ requirements: ["Preserve the submitted acceptance requirements."], assumptions: [], risks: [], complex: false });
const approvePlan = reply({ approved: true, feedback: [] });
const approveChange = reply({ approved: true, findings: [] });
const edited = reply({ summary: "Applied the milestone change." });
const deliver = reply({ summary: "The workspace passed the submitted checks.", limitations: [] });
const plan = (milestones: Array<{ id: string; title: string; dependsOn: string[]; checks: string[] }>) => reply({
  approach: "Implement and verify one milestone at a time.", alternatives: ["Keep the previous layout."],
  decisions: ["Preserve the owner-submitted interfaces."], milestones,
});
const one = (...checks: string[]) => plan([{ id: "change", title: "Implement the requested change", dependsOn: [], checks }]);
const contains = (id: string, path: string, text: string): EngineeringCheck => ({ id, kind: "contains", path, text });

function harness(dir: string, input: Pick<NewEngineeringJob, "objective" | "checks"> & Partial<NewEngineeringJob>, script: FakeStep[]) {
  let clock = 10_000;
  const now = () => clock;
  const file = path.join(dir, "queue.sqlite");
  const logger = createLogger({ file: path.join(dir, "events.jsonl"), level: "warn", secrets: [] });
  const provider = new FakeProvider("groq", script);
  const router = createRouter({
    candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([provider]),
    logger, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now }), now,
    timeoutMs: 2_000, dailyBudgetUsd: 1,
  });
  const model = createEngineeringModel(router, logger);
  let store = createEngineeringStore(file, now);
  const { id } = store.add({
    files: {}, references: [], complex: false, deadlineAt: now() + 180_000,
    maxAttempts: 50, maxCalls: 60, maxTokens: 50_000, maxCostUsd: 0, ...input,
  });
  function job() { return store.get(id)!; }
  const run = (override = model, worker = store) => runEngineeringStage({ store: worker, model: override, now, leaseMs }, signal, id);
  return {
    file, id, now, job, model, run, provider,
    advance: (ms: number) => { clock += ms; },
    another: () => createEngineeringStore(file, now),
    reopen() { store.close(); store = createEngineeringStore(file, now); },
    async finish() {
      for (let step = 0; step < 50 && job().status === "queued"; step++) {
        clock = Math.max(clock, job().nextRunAt);
        assert.equal(await run(), true, "A runnable job should make a checkpoint.");
      }
      const result = job();
      assert.equal(result.status, "done", result.error);
      assert.ok(result.verifiedSnapshot);
      assert.equal(result.checksRun.at(-1)?.stage, "verify");
      assert.equal(result.checksRun.at(-1)?.results.length, result.checks.length);
      assert.ok(result.checksRun.at(-1)?.results.every((check) => check.passed));
      return result;
    },
    close: () => store.close(),
  };
}

type Harness = ReturnType<typeof harness>;
interface Scenario {
  name: string;
  setup(dir: string): Harness;
  beforeFinish?(h: Harness): Promise<void>;
  verify(job: EngineeringJob, h: Harness): void;
  recoveryCases?: number;
  regressionCase?: boolean;
  securityCase?: boolean;
}

const wordCount = "export function countWords(input) { return input.match(/\\S+/g)?.length ?? 0; }\n";
const subtotal = "export function subtotal(values) { return values.reduce((sum, value) => sum + value, 0); }\n";
const unsafeView = "export function show(node, text) { node.innerHTML = text; }\n";
const safeView = "export function show(node, text) { node.textContent = text; }\n";
const outputFiles = ["src/normalize.js", "src/format.js"] as const;
const choices = [
  { id: "normalize", title: "Extract normalization", dependsOn: [], checks: ["normalize"] },
  { id: "format", title: "Keep the public formatter", dependsOn: ["normalize"], checks: ["public"] },
];
const reference = "references/contract.md";

const scenarios: Scenario[] = [
  {
    name: "build-a-word-count-module",
    setup: (dir) => harness(dir, { objective: "Build a word-count module.", checks: [contains("api", "word-count.js", wordCount.trim())] }, [
      understand, one("api"), tool("shell", { command: "unused" }), write("word-count.js", wordCount), edited, deliver,
    ]),
    verify(job, h) {
      assert.equal(job.files["word-count.js"], wordCount);
      assert.ok(h.provider.calls.some((call) => call.messages.some((message) => message.role === "tool" && message.isError)));
    },
  },
  {
    name: "repair-regression-and-review-a-security-defect",
    regressionCase: true, securityCase: true,
    setup: (dir) => harness(dir, {
      objective: "Repair arithmetic without changing the display API, and make rendering safe for plain text.", complex: true,
      files: { "subtotal.js": "export function subtotal(values) { return values[0] ?? 0; }\n" },
      checks: [contains("sum", "subtotal.js", subtotal.trim()), contains("view", "view.js", "export function show")],
    }, [
      understand, one("sum", "view"), approvePlan, write("view.js", unsafeView), edited,
      write("subtotal.js", subtotal), edited, diff("view.js"),
      reply({ approved: false, findings: ["Render user text with textContent to avoid interpreting it as markup."] }),
      write("view.js", safeView), edited, diff("view.js"), approveChange, deliver,
    ]),
    verify(job, h) {
      assert.ok(job.checksRun.some(({ results }) => results.some(({ id, passed }) => id === "sum" && !passed)));
      assert.equal(job.repairs, 2);
      assert.equal(job.files["subtotal.js"], subtotal);
      assert.equal(job.files["view.js"], safeView);
      assert.ok(h.provider.calls.some((call) => call.messages.some((message) => message.role === "tool" && message.text.includes("innerHTML"))));
    },
  },
  {
    name: "refactor-dependencies-replan-and-resume-after-process-exit",
    regressionCase: true, recoveryCases: 1,
    setup: (dir) => harness(dir, {
      objective: "Extract normalization while preserving the formatter's public export.", complex: true,
      files: { [reference]: "Keep the format function as the public export.", [outputFiles[1]]: "export function format(text) { return text.trim(); }\n" },
      references: [reference], checks: [contains("normalize", outputFiles[0], "text.trim()"), contains("public", outputFiles[1], "export function format")],
    }, [
      understand, tool("workspace_read", { path: reference }), reply({ findings: [{ path: reference, finding: "The public export remains format." }] }),
      plan(choices), reply({ approved: false, feedback: ["Confirm normalization stays a dependency of formatting."] }), plan(choices), approvePlan,
      write(outputFiles[0], "export function normalize(text) { return text.trim(); }\n"), edited, diff(outputFiles[0]), approveChange,
      write(outputFiles[1], "import { normalize } from './normalize.js';\nexport function format(text) { return normalize(text); }\n"), edited, diff(outputFiles[1]), approveChange, deliver,
    ]),
    async beforeFinish(h) {
      assert.equal(await h.run(), true);
      assert.equal(h.job().stage, "research");
      const url = new URL("../src/engineering/store.ts", import.meta.url).href;
      const exited = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { createEngineeringStore } from ${JSON.stringify(url)};
        const [file, id, at, lease] = process.argv.slice(1);
        const store = createEngineeringStore(file, () => Number(at));
        if (!store.claim(Number(lease), id)) process.exit(1);
      `, h.file, h.id, String(h.now()), String(leaseMs)], { encoding: "utf8", timeout: 10_000 });
      assert.equal(exited.status, 0, exited.error?.message ?? exited.stderr);
      h.reopen();
      assert.equal(await h.run(), false);
      h.advance(leaseMs);
    },
    verify(job) {
      assert.deepEqual(job.completedMilestones, ["normalize", "format"]);
      assert.equal(job.planRevisions, 1);
      assert.equal(job.research[0]?.path, reference);
      assert.equal(job.files[reference], "Keep the format function as the public export.");
      assert.match(job.files[outputFiles[1]]!, /return normalize\(text\)/);
    },
  },
  {
    name: "recover-from-provider-failure-and-context-rejection",
    recoveryCases: 2,
    setup: (dir) => harness(dir, {
      objective: "Use the supplied reference to create an inventory module.", complex: true,
      files: { [reference]: "The inventory starts with one entry." }, references: [reference],
      checks: [contains("inventory", "inventory.js", "stock: 1")],
    }, [
      { fail: { status: 503 } }, understand,
      tool("workspace_read", { path: reference }), tool("workspace_list", {}), { fail: { status: 413 } }, { fail: { status: 413 } },
      reply({ findings: [{ path: reference, finding: "Initial stock is one." }] }),
      one("inventory"), approvePlan, write("inventory.js", "export const initial = { stock: 1 };\n"), edited, diff("inventory.js"), approveChange, deliver,
    ]),
    async beforeFinish(h) {
      assert.equal(await h.run(), true);
      assert.equal(h.job().stage, "understand");
      assert.equal(h.job().failures, 1);
      assert.equal(h.job().calls, 1);
      assert.equal(await h.run(), false);
      h.reopen();
    },
    verify(job, h) {
      assert.equal(job.files["inventory.js"], "export const initial = { stock: 1 };\n");
      const rejected = h.provider.calls[4]!;
      const recovered = h.provider.calls[6]!;
      // ADR-0282: the router first sends the same conversation in its small-window form (call 5, refused again here); only
      // then does the engineering model's own recovery drop an old tool exchange.
      assert.equal(h.provider.calls[5]!.messages.length, rejected.messages.length, "the small-window resend keeps the conversation");
      assert.ok(JSON.stringify(h.provider.calls[5]!.tools ?? []).length < JSON.stringify(rejected.tools ?? []).length, "and sends a smaller tool list");
      assert.ok(recovered.messages.length < rejected.messages.length, "Context recovery should discard an old tool exchange.");
      assert.equal(recovered.messages[0]?.text, rejected.messages[0]?.text, "Context recovery should keep the durable objective.");
    },
  },
  {
    name: "prevent-a-stale-workspace-edit-from-winning",
    recoveryCases: 1,
    setup: (dir) => harness(dir, { objective: "Produce one verified independent edit.", checks: [contains("result", "result.js", "current") ] }, [
      understand, one("result"), write("result.js", "export const status = 'current';\n"), edited, deliver,
    ]),
    async beforeFinish(h) {
      await h.run();
      await h.run();
      assert.equal(h.job().stage, "execute");
      const ready = Promise.withResolvers<void>();
      const pending = Promise.withResolvers<void>();
      const stale: EngineeringModel = async ({ tools, signal, charge }) => {
        charge();
        try {
          const write = tools.find(({ name }) => name === "workspace_write")!;
          await write.run({ path: "result.js", content: "export const status = 'stale';\n" }, { signal, now: h.now, fetch });
        } finally {
          ready.resolve();
        }
        await pending.promise;
        return { summary: "Stale draft." };
      };
      const old = h.run(stale);
      const rival = h.another();
      try {
        await ready.promise;
        assert.equal(await h.run(h.model, rival), false);
        h.advance(leaseMs);
        assert.equal(await h.run(h.model, rival), true);
      } finally {
        pending.resolve();
        await old;
        rival.close();
      }
      assert.equal(h.job().files["result.js"], "export const status = 'current';\n");
    },
    verify(job) { assert.equal(job.files["result.js"], "export const status = 'current';\n"); },
  },
];

const selected = scenarios.filter((scenario) => !process.argv[2] || scenario.name.includes(process.argv[2]));
if (!selected.length) throw new Error("No engineering benchmark scenarios match the filter.");
let completed = 0, correct = 0, regressions = 0, regressionCases = 0, securityDefectsDetected = 0;
let recovered = 0, recoveryCases = 0, calls = 0, inputTokens = 0, outputTokens = 0, toolFailures = 0;
const start = performance.now();
for (const scenario of selected) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-engineering-eval-"));
  const started = performance.now();
  const h = scenario.setup(dir);
  let problem: unknown;
  try {
    await scenario.beforeFinish?.(h);
    const job = await h.finish();
    completed++;
    scenario.verify(job, h);
    correct++;
    recovered += scenario.recoveryCases ?? 0;
    if (scenario.securityCase) securityDefectsDetected++;
  } catch (error) {
    problem = error;
    if (scenario.regressionCase) regressions++;
  } finally {
    if (scenario.regressionCase) regressionCases++;
    recoveryCases += scenario.recoveryCases ?? 0;
    const job = h.job();
    calls += job.calls;
    inputTokens += job.inputTokens;
    outputTokens += job.outputTokens;
    toolFailures += new Set(h.provider.calls.flatMap(({ messages }) => messages.filter(({ role, isError }) => role === "tool" && isError).map(({ toolCallId }) => toolCallId))).size;
    console.log(`${problem ? "FAIL" : "PASS"} ${scenario.name} (${Math.round(performance.now() - started)}ms, ${job.calls} model attempts)`);
    if (problem) console.log(problem instanceof Error ? problem.message : String(problem));
    h.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log(JSON.stringify({
  scenarios: selected.length, completed, correct, regressions, regressionCases, securityDefectsDetected,
  recovered, recoveryCases, calls, inputTokens, outputTokens, toolFailures, manualInterventions: 0,
  elapsedMs: Math.round(performance.now() - start),
  scope: "Model replies and usage are scripted. Static acceptance checks only. No live provider, runtime application validation, or comparable legacy baseline.",
}, null, 2));
process.exitCode = correct === selected.length ? 0 : 1;
