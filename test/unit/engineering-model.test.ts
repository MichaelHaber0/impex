import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { createEngineeringModel } from "../../src/engineering/model.ts";
import type { EngineeringModelRequest, EngineeringUsage } from "../../src/engineering/types.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import type { CatalogEntry, ProviderId } from "../../src/models/types.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { Tool } from "../../src/tools/registry.ts";

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const SECRET = "example-test-secret-value";
const free = (provider: ProviderId, id: string): CatalogEntry => ({
  provider, id, maxOutputTokens: 8192, priceUsdPerMTok: ZERO, pricesCheckedOn: "test",
});
const reply = (value: unknown): FakeStep => ({ reply: JSON.stringify(value) });
const toolTurn = (id: string, name: string, input: unknown): FakeStep => ({
  reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }],
});

function rig(t: TestContext, scripts: Partial<Record<ProviderId, FakeStep[]>>, candidates?: CatalogEntry[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-engineering-model-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [SECRET] });
  const providers = Object.entries(scripts).map(([id, steps]) => new FakeProvider(id as ProviderId, steps));
  const router = createRouter({
    candidates: candidates ?? providers.map((p) => free(p.id, `sample-${p.id}`)),
    registry: createRegistry(providers),
    usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }),
    logger,
    dailyBudgetUsd: 5,
    timeoutMs: 1000,
  });
  const logs = () => ["log.jsonl", "usage.jsonl"].map((file) => fs.readFileSync(path.join(dir, file), "utf8")).join("\n");
  return { model: createEngineeringModel(router, logger), providers, logs };
}

function request(overrides: Partial<EngineeringModelRequest> = {}) {
  const events: Array<EngineeringUsage | undefined> = [];
  const value: EngineeringModelRequest = {
    stage: "execute",
    objective: "Implement the application",
    context: { acceptance: ["acceptance check"], complex: true },
    tools: [],
    freeOnly: false,
    signal: new AbortController().signal,
    charge: (usage) => events.push(usage),
    ...overrides,
  };
  return { value, events };
}

test("engineering model runs only stage tools and passes redacted data through user and tool messages", async (t) => {
  const writes: string[] = [];
  const write: Tool<{ content: string }> = {
    name: "workspace_write", description: "Write a staged file.", risk: "reversible",
    input: z.object({ content: z.string() }).strict(),
    async run({ content }) { writes.push(content); return `Updated. ${SECRET}`; },
  };
  const result = { summary: "Updated the file" };
  const { model, providers: [provider] } = rig(t, { groq: [
    toolTurn("write", "workspace_write", { content: "test content" }),
    toolTurn("secret-args", "workspace_write", { content: SECRET }),
    toolTurn("forbidden", "server_shell", {}),
    reply(result),
  ] });
  const { value, events } = request({ tools: [write], context: { notes: [`Untrusted ${SECRET}`] } });
  assert.deepEqual(await model(value), result);
  assert.deepEqual(writes, ["test content"]);
  const calls = provider!.calls;
  assert.deepEqual(calls[0]!.tools?.map((tool) => tool.name), ["workspace_write"]);
  assert.equal(calls[0]!.messages[0]!.role, "user");
  assert.match(calls[0]!.messages[0]!.text, /Untrusted \[REDACTED\]/);
  assert.doesNotMatch(calls[0]!.system, /Untrusted \[REDACTED\]|Implement the application/);
  assert.equal(calls[1]!.messages[2]!.text, "Updated. [REDACTED]");
  assert.match(calls[2]!.messages.at(-1)!.text, /contained a credential/);
  assert.match(calls[3]!.messages.at(-1)!.text, /Unknown tool: server_shell/);
  assert.doesNotMatch(JSON.stringify(calls), new RegExp(SECRET));
  assert.deepEqual(events, Array.from({ length: 4 }, () => [undefined, { inputTokens: 10, outputTokens: 20, costUsd: 0 }]).flat());
});

test("router counts fallbacks and discarded response usage without sending to open or paid endpoints", async (t) => {
  const keyless = free("ovh", "sample-keyless");
  const paid = { ...free("anthropic", "sample-paid"), priceUsdPerMTok: { ...ZERO, output: 1 } };
  const longPaid = { ...free("groq", "sample-long-paid"), longPrompt: { aboveTokens: 2, priceUsdPerMTok: { ...ZERO, cacheWrite: 1 } } };
  const result = { summary: "Delivered", limitations: [] };
  const { model, providers: [open, premium, first, second] } = rig(t, {
    ovh: [reply({ summary: "open endpoint" })],
    anthropic: [reply({ summary: "paid endpoint" })],
    groq: [{ reply: "partial", stopReason: "max_tokens", tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } }],
    nvidia: [reply(result)],
  }, [keyless, paid, longPaid, free("groq", "sample-groq"), free("nvidia", "sample-nvidia")]);
  const { value, events } = request({ stage: "deliver", freeOnly: true });
  assert.deepEqual(await model(value), result);
  assert.equal(open!.calls.length, 0);
  assert.equal(premium!.calls.length, 0);
  assert.deepEqual(first!.calls.map((call) => call.model.id), ["sample-groq"]);
  assert.equal(second!.calls.length, 1);
  assert.deepEqual(events, [
    undefined, { inputTokens: 8, outputTokens: 2, costUsd: 0 },
    undefined, { inputTokens: 10, outputTokens: 20, costUsd: 0 },
  ]);
});

test("attempt reservation failure stops provider fallback before the next adapter", async (t) => {
  const { model, providers: [first, second] } = rig(t, {
    groq: [{ fail: { status: 503 } }],
    nvidia: [reply({ summary: "must not run" })],
  });
  const budgetError = new Error("Attempt budget exhausted");
  let reservations = 0;
  const { value } = request({ charge(usage) { if (!usage && ++reservations > 1) throw budgetError; } });
  await assert.rejects(model(value), (error: unknown) => error === budgetError);
  assert.equal(first!.calls.length, 1);
  assert.equal(second!.calls.length, 0);
});

test("private provider diagnostics omit tool and source text echoed by providers", async (t) => {
  const echo = "unrecognized-private-repository-source";
  const { model, logs } = rig(t, {
    groq: [{ fail: { status: 503, message: echo } }],
    nvidia: [{ ...reply({ summary: "Delivered" }), model: echo, warnings: [echo] }],
  });
  const { value } = request();
  assert.deepEqual(await model(value), { summary: "Delivered" });
  assert.match(logs(), /model_attempt_failed/);
  assert.doesNotMatch(logs(), new RegExp(echo));
});

test("incomplete replies cannot execute tool calls or produce stage results", async (t) => {
  const complete = { summary: "A model claim", limitations: [] };
  const { model } = rig(t, { groq: [
    { ...toolTurn("x", "workspace_write", {}), reply: JSON.stringify(complete), stopReason: "max_tokens" },
    { reply: JSON.stringify(complete), stopReason: "refusal" },
    { reply: JSON.stringify(complete), warnings: ['unmapped finish_reason "unknown" treated as end'] },
    { reply: "The result is not JSON." },
  ] });
  const write: Tool<Record<string, never>> = {
    name: "workspace_write", description: "Write a staged file.", risk: "reversible",
    input: z.object({}).strict(),
    async run() { assert.fail("an incomplete tool call executed"); },
  };
  const { value } = request({ tools: [write] });
  await assert.rejects(model(value), /incomplete response \(max_tokens\)/);
  await assert.rejects(model(value), /incomplete response \(refusal\)/);
  await assert.rejects(model(value), /incomplete response \(end\)/);
  await assert.rejects(model(value), /did not return valid JSON/);
  await assert.rejects(model({ ...value, stage: "review" }), /Invalid tool permissions/);
});

test("context recovery retains the objective and whole recent tool exchanges", async (t) => {
  const { model, providers: [provider] } = rig(t, { groq: [
    toolTurn("older", "workspace_read", { path: "first.js" }),
    toolTurn("newer", "workspace_read", { path: "second.js" }),
    { reply: "An incomplete response that hit the context limit.", stopReason: "max_tokens" },
    reply({ approved: true, findings: [] }),
  ] });
  const read: Tool<{ path: string }> = {
    name: "workspace_read", description: "Read from the staged workspace.", risk: "read_only",
    input: z.object({ path: z.string() }).strict(),
    async run({ path: file }) { return `Read ${file}`; },
  };
  const { value } = request({ stage: "review", tools: [read] });
  assert.deepEqual(await model(value), { approved: true, findings: [] });
  const retry = provider!.calls.at(-1)!;
  assert.equal(retry.messages.length, 3);
  assert.deepEqual(JSON.parse(retry.messages[0]!.text), { objective: value.objective, context: value.context });
  assert.equal(retry.messages[1]!.toolCalls?.[0]?.id, "newer");
  assert.equal(retry.messages[2]!.toolCallId, "newer");
  assert.equal(retry.messages[2]!.text, "Read second.js");
});
