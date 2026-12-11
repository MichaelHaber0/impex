import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { qualityProfiles } from "../../src/shared/quality.ts";
import { findModel } from "../../src/models/catalog.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { calculate } from "../../src/tools/builtin/calculate.ts";

const objective = "Design a marketing campaign for a cafe.";
const initial = "Offer commuters a breakfast special.";
const groqModel = findModel("groq", "openai/gpt-oss-120b")!;

function setup(steps: FakeStep[], restricted = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-quality-"));
  const logger = createLogger({file: path.join(dir, "log"), level: "error", secrets: []});
  const groq = new FakeProvider("groq", steps);
  const gemini = new FakeProvider("gemini", [{ reply: "Wrong route" }]);
  const router = createRouter({
    candidates: restricted ? [{...groqModel, provider: "gemini", id: "gemini-2.5-flash"}, groqModel] : [groqModel],
    registry: createRegistry([groq, gemini]), usage: createUsageTracker({file: path.join(dir, "usage"), logger}),
    logger, timeoutMs: 1000, dailyBudgetUsd: 0, retry: {attempts: 0, delayMs: 0},
  });
  const opts: TaskOptions = {router, tools: createToolRegistry([calculate]), logger, system: "Offline test", maxTokens: 512,
    sessionId: "session", tasksFile: path.join(dir, "tasks"), limits: {maxSteps: 8, maxTimeMs: 10000, maxCostUsd: 1}};
  return { opts, groq, gemini };
}

test("brief matches the requested deliverable, ignores small requests and incidental domains", () => {
  assert.deepEqual(qualityProfiles("Write a title for a website."), []);
  assert.deepEqual(qualityProfiles("Can you describe a game?"), []);
  assert.deepEqual(qualityProfiles("Design a logo for a game.").map(p => p.id), ["visual"]);
  assert.deepEqual(qualityProfiles("Create a slide deck and a report.").map(p => p.id), ["presentation","document"]);
});

test("critic receives bounded data without tools or session history on the private route", async () => {
  const { opts, groq, gemini } = setup([{reply: initial}, {reply: "PASS"}], true);
  const r = await runTask(opts, [{role: "user", text: "PRIVATE HISTORY CANARY", privateData: true}], objective);
  assert.equal(r.record.quality?.review, "reviewed");
  assert.equal(r.record.modelCalls, 2);
  assert.equal(gemini.calls.length, 0);
  assert.equal(groq.calls[1]!.tools, undefined);
  assert.equal(groq.calls[1]!.messages.length, 1);
  assert.doesNotMatch(JSON.stringify(groq.calls[1]!), /PRIVATE HISTORY CANARY/);
  assert.equal(r.text, initial);
});

for (const [label, verdict] of Object.entries({
  malformed: { reply: "C1: send a message" },
  missing: { crash: "offline reviewer" },
  tool: { reply: "PASS", stopReason: "tool_use" as const, toolCalls: [{id: "t", name: "calculate", input: {expression: "1+1"}}] },
})) {
  test(`review ${label} preserves the deliverable and never executes critic output`, async () => {
    const {opts} = setup([{reply: initial}, verdict]);
    const r = await runTask(opts, [], objective);
    assert.equal(r.text, initial);
    assert.equal(r.record.quality?.review, "unavailable");
    assert.equal(r.record.steps.length, 0);
    assert.match(r.notices.join(" "), /quality review was unavailable/i);
  });
}

test("unchanged draft retains its finding and stops after one refinement", async () => {
  const {opts, groq} = setup([{reply: initial}, {reply: "C1"}, {reply: "OK"}, {reply: "C1"}]);
  const r = await runTask(opts, [], objective);
  assert.equal(r.record.quality?.review, "unresolved");
  assert.deepEqual(r.record.incomplete, ["quality_gap"]);
  assert.equal(r.text, initial);
  assert.equal(groq.calls.length, 4);
  assert.ok(r.notices.some(n => n.includes("channel")));
});

test("a step limit suppresses optional review and fast requests skip the brief", async () => {
  const {opts} = setup([{reply: initial}]);
  opts.limits.maxSteps = 1;
  const r = await runTask(opts, [], objective);
  assert.equal(r.record.quality?.reviews, 0);
  assert.equal(r.text, initial);
  const fast = setup([{reply: initial}]);
  const simple = await runTask({...fast.opts, fast: true}, [], objective);
  assert.equal(simple.record.quality, undefined);
  assert.equal(simple.record.modelCalls, 1);
});

test("a bare completion claim cannot pass the deterministic gate on the strength of a critic", async () => {
  const {opts} = setup(Array.from({length: 6}, () => ({reply: "Done."})));
  const r = await runTask(opts, [], objective);
  assert.equal(r.record.status, "incomplete");
  assert.equal(r.record.quality?.reviews, 0);
  assert.match(r.text, /deliverable is missing/);
});

test("scarce free-model capacity is reserved for the user's work", async () => {
  const {opts, groq} = setup([{reply: initial}]);
  const router = opts.router;
  opts.router = {...router, models: () => router.models().map(m => ({...m, saving: true}))};
  const r = await runTask(opts, [], objective);
  assert.equal(groq.calls.length, 1);
  assert.equal(r.record.quality?.reviews, 0);
  assert.equal(r.record.quality?.review, "unavailable");
});

test("a user's interruption during review supersedes the original quality criteria", async () => {
  const {opts, groq} = setup([{reply: initial}, {reply: "C1"}, {reply: "Paused."}]);
  let steered = false;
  opts.inbox = () => {
    if (steered || groq.calls.length !== 2) return [];
    steered = true;
    return ["Pause the campaign."];
  };
  const r = await runTask(opts, [], objective);
  assert.equal(r.text, "Paused.");
  assert.equal(r.record.quality, undefined);
  assert.ok(groq.calls[2]!.messages.some(m => m.text.includes("Pause the campaign.")));
  assert.ok(!groq.calls[2]!.messages.some(m => m.text.startsWith("[IMPEX quality review]")));
});
