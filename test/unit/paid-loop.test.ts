// ADR-0402 in the real task loop: at which turn a paid Claude model answers instead of a free one, what that does to the
// task's own limits and record, and which runs never get it. The lane is a stand-in here: no Claude, no network, no money.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { createOrchestrator, type HandleOptions } from "../../src/orchestrator.ts";
import { GOAL_RUN } from "../../src/goals/store.ts";
import { ModelError } from "../../src/models/errors.ts";
import { findModel } from "../../src/models/catalog.ts";
import type { LaneClosed, PaidLane, PaidRequest } from "../../src/models/paid/lane.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import type { ChatMessage, ModelRequest, ModelResponse, ToolCall } from "../../src/models/types.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";

const free = findModel("groq", "openai/gpt-oss-120b")!;
let n = 0;
const call = (name: string, input: unknown = {}): ToolCall => ({ id: `c${++n}`, name, input });
const uses = (...toolCalls: ToolCall[]): FakeStep & { reply: string; toolCalls: ToolCall[] } => ({ reply: "", stopReason: "tool_use", toolCalls });
const plan = (...titles: string[]) => call("update_plan", { steps: titles.map((title) => ({ title, status: "in_progress" })) });
const done = (title: string) => call("update_plan", { steps: [{ title, status: "done", note: "the tests pass" }] });

/** A project whose tests pass once its file holds "right". */
function project() {
  let text = "";
  const edit: Tool<{ text: string }> = { name: "edit_code", description: "Edit", risk: "reversible", group: "code", input: z.object({ text: z.string() }).strict(), run: async (i) => { text = i.text; return "Edited a.ts"; } };
  const run: Tool<{ kind?: string }> = {
    name: "run_checks", description: "Run the tests", risk: "reversible", group: "code", input: z.object({ kind: z.string().optional() }).strict(),
    run: async () => (text === "right" ? "PASSED: npm test\n12 pass" : { text: `FAILED (exit code 1): npm test\n${text || "empty"} is wrong`, failed: true }),
  };
  const look: Tool<{ q: string }> = { name: "lookup", description: "Look", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async ({ q }) => `result for ${q}` };
  return [edit, run, look] as Tool<any>[];
}

type Paid = { text?: string; toolCalls?: ToolCall[]; stopReason?: ModelResponse["stopReason"]; costUsd?: number } | "nothing" | "stopped";
function lane(script: Paid[] = [], closed?: () => LaneClosed | undefined) {
  const asked: PaidRequest[] = [];
  const it: PaidLane = {
    closed: () => closed?.(),
    ask: async (r) => {
      asked.push({ ...r, messages: [...r.messages] });
      const s = script.shift() ?? "nothing";
      if (s === "stopped") throw new ModelError("CANCELLED", "Cancelled.");
      if (s === "nothing") return undefined;
      const model = r.helper === "opus" ? "claude-opus-5-6" : "claude-sonnet-5-6";
      return { text: s.text ?? "", ...(s.toolCalls ? { toolCalls: s.toolCalls } : {}), stopReason: s.stopReason ?? (s.toolCalls ? "tool_use" : "end"), provider: "anthropic", model, tokens: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, native: undefined, costUsd: s.costUsd ?? 0.03, latencyMs: 1, attempts: [{ provider: "anthropic", model, outcome: "ok", latencyMs: 1 }] } as ModelResponse;
    },
  };
  return { it, asked };
}

function setup(groq: FakeStep[], over: Partial<TaskOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-paid-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const provider = new FakeProvider("groq", groq);
  const router = createRouter({ candidates: [free], registry: createRegistry([provider]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0, sleep: async () => {} });
  const requests: ModelRequest[] = [];
  const opts: TaskOptions = {
    router: { ...router, complete: (r) => { requests.push(r); return router.complete(r); } }, tools: createToolRegistry(project()), logger, system: "THE WHOLE PROMPT", compactSystem: "THE SHORT PROMPT",
    maxTokens: 1000, sessionId: "s1", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 40, maxTimeMs: 0, maxCostUsd: 0.5 }, autonomy: "full", ...over,
  };
  return { opts, provider, router, requests, logger, dir };
}
/** Plan, then two tries that fail their tests. */
const twice = () => [uses(plan("Fix it")), uses(call("edit_code", { text: "one" }), call("run_checks")), uses(call("edit_code", { text: "two" }), call("run_checks"))];

test("paid loop: two failed tries, then Sonnet fixes it, then the free model answers", async () => {
  const l = lane([{ toolCalls: [call("edit_code", { text: "right" }), call("run_checks")], costUsd: 0.03 }]);
  const k = setup([...twice(), uses(done("Fix it")), { reply: "Fixed: the tests pass." }], { paid: { lane: l.it } });
  const r = await runTask(k.opts, [], "Fix the failing tests in a.ts");
  assert.equal(r.record.status, "done");
  assert.equal(r.text, "Fixed: the tests pass.");
  assert.deepEqual(r.record.steps.map((s) => `${s.tool}:${s.ok ? "ok" : "failed"}`), ["edit_code:ok", "run_checks:failed", "edit_code:ok", "run_checks:failed", "edit_code:ok", "run_checks:ok"]);
  assert.equal(l.asked.length, 1);
  const [q] = l.asked;
  assert.deepEqual([q!.helper, q!.why, q!.effort, q!.capUsd, q!.sessionId], ["sonnet", "checks", "medium", 0.5, "s1"]);
  assert.match(q!.system, /^THE SHORT PROMPT\n\nFree models do Michael's work\. /, "the short form of the prompt: it is paid by the word");
  assert.deepEqual(q!.tools.map((t) => t.name).sort(), ["edit_code", "load_tools", "run_checks", "update_plan"], "and the short list of tools: the rest can be loaded");
  assert.equal(q!.messages[0]!.text, "Fix the failing tests in a.ts");
  assert.match(q!.messages.at(-1)!.text, /two is wrong/);
  assert.deepEqual(r.record.models, ["groq/openai/gpt-oss-120b", "anthropic/claude-sonnet-5-6"]);
  assert.equal(r.costUsd, 0.03);
  assert.deepEqual(r.notices, ["Claude Sonnet 5.6 helped with this task (its checks kept failing): 1 call, $0.03 of your Claude credit."]);
  assert.equal(r.messages.filter((m) => m.role === "assistant" && m.toolCalls?.some((c) => c.name === "edit_code")).length, 3, "what Sonnet did is part of the conversation like anything else");
});

test("paid loop: without a lane, or with nothing to be had from it, the task runs exactly as before", async () => {
  const script = () => [...twice(), uses(call("edit_code", { text: "right" }), call("run_checks")), uses(done("Fix it")), { reply: "Fixed: the tests pass." }];
  for (const l of [undefined, lane(), lane([], () => "off")]) {
    const k = setup(script(), l ? { paid: { lane: l.it } } : {});
    const r = await runTask(k.opts, [], "Fix the failing tests in a.ts");
    assert.deepEqual([r.record.status, r.text, r.costUsd, r.notices, k.provider.calls.length], ["done", "Fixed: the tests pass.", 0, [], 6]);
  }
});

test("paid loop: what the help costs has a limit of its own and never ends the task", async () => {
  const pricey = (text: string): Paid => ({ toolCalls: [call("edit_code", { text }), call("run_checks")], costUsd: 0.4 });
  const l = lane([pricey("three"), pricey("four"), pricey("right")]);
  const k = setup([...twice(), uses(done("Fix it")), { reply: "Fixed: the tests pass." }], { paid: { lane: l.it } });
  const r = await runTask(k.opts, [], "Fix the failing tests in a.ts");
  assert.equal(r.record.status, "done");
  assert.equal(r.costUsd.toFixed(2), "1.20");
  assert.ok(k.requests.slice(1).every((q) => q.taskBudgetUsd === 0.5), "the free part of the task keeps its own limit whole");
});

test("paid loop: no free model answers in the middle of coding, so Claude does; a plain question waits as before", async () => {
  const down: FakeStep = { fail: { status: 500 } };
  const l = lane([{ toolCalls: [call("edit_code", { text: "right" }), call("run_checks")] }, { toolCalls: [done("Fix it")] }, { text: "Fixed: the tests pass." }]);
  const k = setup([uses(plan("Fix it")), uses(call("edit_code", { text: "one" })), ...Array.from({ length: 12 }, () => down)], { paid: { lane: l.it } });
  const r = await runTask(k.opts, [], "Fix the failing tests in a.ts");
  assert.deepEqual([r.record.status, r.text, l.asked.length], ["done", "Fixed: the tests pass.", 3]);
  assert.deepEqual([...new Set(l.asked.map((q) => `${q.why} ${q.effort}`))], ["free-down low"]);
  const l2 = lane([{ text: "Paris" }]);
  await assert.rejects(runTask(setup(Array.from({ length: 6 }, () => down), { paid: { lane: l2.it } }).opts, [], "What is the capital of France?"), (e) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
  assert.equal(l2.asked.length, 0);
});

test("paid loop: he stops the task while Claude answers: it is a stop, not a reason to ask somebody else", async () => {
  const stop = new AbortController();
  const l = lane(["stopped"]);
  const k = setup([...twice(), { reply: "never" }], { paid: { lane: l.it }, signal: stop.signal });
  await assert.rejects(runTask(k.opts, [], "Fix the failing tests in a.ts"), (e) => e instanceof ModelError && e.kind === "CANCELLED");
  assert.equal(k.provider.calls.length, 3);
});

test("paid loop: a very hard task: a claim nothing backs is given to Sonnet, a needless pause only sent back", async () => {
  const claims = lane([{ text: "I have not sent it: there is no mail tool here." }]);
  const a = setup([{ reply: "I sent the email to Bob." }, { reply: "never" }], { paid: { lane: claims.it }, mode: "ultracode" });
  assert.match((await runTask(a.opts, [], "Tell Bob by email that the release is out")).text, /I have not sent it/);
  assert.deepEqual(claims.asked.map((q) => q.why), ["answer"]);
  const pauses = lane([{ text: "never" }]);
  const b = setup([{ reply: "Step 1 is clear. Say continue and I will do step 2." }, { reply: "Both steps are done now: nothing had to change." }], { paid: { lane: pauses.it }, mode: "ultracode" });
  await runTask(b.opts, [], "Go through both steps of the release notes");
  assert.equal(pauses.asked.length, 0);
  assert.equal(b.provider.calls.length, 2, "the free model was sent back once");
  const asks = lane([{ text: "never" }]);
  const c = setup([{ reply: "The change to a.ts is ready. Shall I make it?" }, { reply: "a.ts needs no change after all: it is right as it is." }], { paid: { lane: asks.it }, mode: "ultracode" });
  await runTask(c.opts, [], "Edit a.ts so that the greeting is polite");
  assert.equal(asks.asked.length, 0, "a needless question is sent back for free as well");
  assert.equal(c.provider.calls.length, 2);
});

test("paid loop: a very hard task that goes in circles gets Sonnet before it is given up", async () => {
  const l = lane([{ text: "Here is what I found: nothing new." }]);
  const same = (): FakeStep => uses(...Array.from({ length: 8 }, () => call("lookup", { q: "same" })));
  const k = setup([same(), same(), same(), same(), same(), { reply: "never" }], { paid: { lane: l.it }, mode: "ultracode" });
  const r = await runTask(k.opts, [], "Find out why the numbers differ");
  assert.deepEqual(l.asked.map((q) => q.why), ["circles"]);
  assert.equal(r.text, "Here is what I found: nothing new.");
  assert.ok(k.provider.calls.length < 5);
});

test("paid loop: a greeting is never paid for, whatever he said before", async () => {
  const l = lane([{ text: "never" }]);
  const k = setup([{ reply: "Hello!" }], { paid: { lane: l.it } });
  const before: ChatMessage[] = [{ role: "user", text: "Use Opus for the parser" }, { role: "assistant", text: "Done." }];
  assert.equal((await runTask(k.opts, before, "thanks!")).text, "Hello!");
  assert.equal(l.asked.length, 0);
  const down = lane([{ text: "never" }]);
  await assert.rejects(runTask(setup(Array.from({ length: 6 }, (): FakeStep => ({ fail: { status: 500 } })), { paid: { lane: down.it }, mode: "ultracode" }).opts, [], "thanks!"), (e) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
  assert.equal(down.asked.length, 0, "not even while no free model answers, whatever mode is on");
});

test("paid loop: of the conversation before the task only words are sent; the steps of a task that is carried on belong to it", async () => {
  const before: ChatMessage[] = [
    { role: "user", text: "What is in b.ts?" }, { role: "assistant", text: "", toolCalls: [call("lookup", { q: "b" })] }, { role: "tool", text: "an older result", toolCallId: `c${n}` }, { role: "assistant", text: "Nothing much." },
  ];
  const l = lane([{ text: "Sonnet had a look." }]);
  await runTask(setup([...twice(), { reply: "never" }], { paid: { lane: l.it } }).opts, before, "Fix the failing tests in a.ts");
  assert.deepEqual(l.asked[0]!.messages.slice(0, 3).map((m) => [m.role, m.text]), [["user", "What is in b.ts?"], ["assistant", "Nothing much."], ["user", "Fix the failing tests in a.ts"]]);
  assert.ok(!JSON.stringify(l.asked[0]!.messages).includes("an older result"));

  const begun: ChatMessage[] = [...before, { role: "user", text: "Fix the failing tests in a.ts" }, { role: "assistant", text: "", toolCalls: [call("lookup", { q: "a" })] }, { role: "tool", text: "what a.ts holds", toolCallId: `c${n}` }, { role: "assistant", text: "I stopped here." }];
  const on = lane([{ text: "Sonnet had a look." }]);
  await runTask(setup([...twice(), { reply: "never" }], { paid: { lane: on.it }, continues: true, askedFor: "Fix the failing tests in a.ts" }).opts, begun, "continue");
  const sent = JSON.stringify(on.asked[0]!.messages);
  assert.ok(sent.includes("what a.ts holds"), "a step of this task from before the pause");
  assert.ok(!sent.includes("an older result"));
});

// --- which runs may be helped at all -------------------------------------------------------------------------------------

test("paid loop: his own message may be helped, a goal only while its checks fail, everything else IMPEX starts never", async () => {
  const ask = async (h: HandleOptions, script: FakeStep[], text = "Use Opus: fix the failing tests in a.ts") => {
    const l = lane([{ text: "From Claude." }]);
    const k = setup(script);
    const o = createOrchestrator({ router: k.router, tools: createToolRegistry(project()), logger: k.logger, maxTokens: 1000, limits: k.opts.limits, tasksFile: k.opts.tasksFile, autonomy: "full", paid: l.it });
    const r = await o.handle(o.createSession(), text, h);
    return { l, r };
  };
  const his = await ask({}, []);
  assert.deepEqual([his.r.text, his.l.asked[0]!.helper, his.l.asked[0]!.why], ["From Claude.", "opus", "asked"]);
  for (const h of [
    { unattended: "a scheduled task", job: "j1", request: "Use Opus" }, { unattended: "a scheduled task", mission: "m1", request: "Use Opus" }, { unattended: "a job handed over from Michael's computer" }, { unattended: GOAL_RUN, request: "Use Opus" },
    { onlyProvider: "groq" as const },
  ]) {
    const { l, r } = await ask(h, [...twice(), uses(call("lookup", { q: "x" })), uses(done("Fix it")), { reply: "Tried twice, the tests still fail." }, { reply: "Tried twice, the tests still fail." }, { reply: "Tried twice, the tests still fail." }]);
    assert.equal(l.asked.length, 0, JSON.stringify(h));
    assert.equal(r.provider, "groq");
  }
  const goal = await ask({ unattended: GOAL_RUN, mission: "goal-7", request: "Use Opus" }, [...twice(), { reply: "never" }]);
  assert.deepEqual([goal.l.asked[0]!.helper, goal.l.asked[0]!.why, goal.l.asked[0]!.task], ["sonnet", "checks", "goal-7"]);
});

test("paid loop: a task that is carried on is still the same task, with the same limit", async () => {
  const l = lane([{ text: "One." }, { text: "Two." }]);
  const k = setup([]);
  const o = createOrchestrator({ router: k.router, tools: createToolRegistry(project()), logger: k.logger, maxTokens: 1000, limits: k.opts.limits, tasksFile: k.opts.tasksFile, autonomy: "full", paid: l.it });
  const s = o.createSession();
  await o.handle(s, "Use Sonnet to look at a.ts");
  await o.handle(s, "continue");
  assert.equal(l.asked.length, 2);
  assert.equal(l.asked[0]!.task, l.asked[1]!.task);
  assert.match(l.asked[0]!.task, /^t-[0-9a-f]{16}$/, "a name without any of his words");
});
