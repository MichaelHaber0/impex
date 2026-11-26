// Credit-aware model choice (ADR-0015): tiers by what is left of today's budget, free Groq models when
// Claude is out of credit or the budget is spent, and a fixed model/effort when Michael chose one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { autoTier, findModel, freeModels } from "../../src/models/catalog.ts";
import { classifyError, cooldownMs, ModelError, ProviderFailure, routerAction } from "../../src/models/errors.ts";
import { fromSdkError } from "../../src/models/providers/sdk-errors.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { loadConfig } from "../../src/config/index.ts";
import { testApp } from "./helpers.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const oss120 = findModel("groq", "openai/gpt-oss-120b")!;
const qwen = findModel("groq", "qwen/qwen3.8-27b")!;
const req = () => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s" });

function setup(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, dailyBudgetUsd = 5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-credit-"));
  const clock = { t: new Date(2026, 10, 9, 12).getTime() };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const anthropic = scripts.anthropic ? new FakeProvider("anthropic", scripts.anthropic) : undefined;
  const groq = scripts.groq ? new FakeProvider("groq", scripts.groq) : undefined;
  const router = createRouter({
    candidates: [opus, oss120, qwen], usage, logger, now: () => clock.t, timeoutMs: 1000, dailyBudgetUsd,
    registry: createRegistry([anthropic, groq].filter((p): p is FakeProvider => p !== undefined)),
  });
  return { router, anthropic, groq, clock };
}

test("autoTier: best model while credit is plentiful, cheaper ones as it runs down, free models at the end", () => {
  assert.deepEqual(autoTier(1), { model: "claude-opus-5-5", effort: "medium" });
  assert.deepEqual(autoTier(0.6), { model: "claude-opus-5-5", effort: "medium" });
  assert.deepEqual(autoTier(0.59), { model: "claude-sonnet-5-5", effort: "medium" });
  assert.deepEqual(autoTier(0.3), { model: "claude-sonnet-5-5", effort: "medium" });
  assert.deepEqual(autoTier(0.29), { model: "claude-haiku-5-5", effort: "low" });
  assert.deepEqual(autoTier(0.1), { model: "claude-haiku-5-5", effort: "low" });
  assert.equal(autoTier(0.09), undefined);
  assert.equal(autoTier(-1), undefined);
});

test("the catalog lists Groq's free chat models (console.groq.com/docs/rate-limits, 2026-11-09)", () => {
  assert.deepEqual(freeModels("groq").map((m) => m.id), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]);
  assert.equal(qwen.maxOutputTokens, 16_384);
  assert.equal(freeModels("anthropic").length, 0);
});

test("daily budget spent: paid models are skipped and a free model answers", async () => {
  const { router, anthropic, groq } = setup({ anthropic: [{ reply: "paid", tokens: { input: 1000, output: 1000 } }], groq: [{ reply: "free answer" }] }, 0.01);
  await router.complete(req()); // $0.024 on Claude: over the $0.01 budget
  const r = await router.complete(req());
  assert.equal(r.text, "free answer");
  assert.equal(r.costUsd, 0);
  assert.equal(anthropic?.calls.length, 1);
  assert.equal(groq?.calls[0]?.model.id, "openai/gpt-oss-120b");
  assert.deepEqual(r.attempts[0], { provider: "anthropic", model: "claude-opus-5-5", outcome: "skipped", detail: "daily budget reached", latencyMs: 0 });
});

test("a rate-limited Groq model falls through to the next free Groq model in the same call", async () => {
  const { router, groq } = setup({ groq: [{ fail: { status: 429, retryAfterMs: 60_000 } }, { reply: "from qwen" }, { reply: "qwen again" }] });
  const r = await router.complete(req());
  assert.equal(r.text, "from qwen");
  assert.deepEqual(groq?.calls.map((c) => c.model.id), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  await router.complete(req()); // gpt-oss-120b is still cooling down: straight to qwen
  assert.equal(groq?.calls[2]?.model.id, "qwen/qwen3.8-27b");
  assert.equal(router.providerStatus().groq, "ok");
});

test("Claude out of credit: Groq answers now, and Claude is tried again six hours later", async () => {
  const { router, anthropic, clock } = setup({
    anthropic: [{ fail: { status: 402, message: "billing" } }, { reply: "claude is back" }],
    groq: [{ reply: "g1" }, { reply: "g2" }, { reply: "g3" }],
  });
  const first = await router.complete(req());
  assert.equal(first.provider, "groq");
  assert.equal(first.attempts[0]?.errorKind, "BILLING");
  assert.equal(router.providerStatus().anthropic, "cooling");
  assert.equal((await router.complete(req())).text, "g2");
  assert.equal(anthropic?.calls.length, 1);
  clock.t += 31 * 60_000;
  assert.equal((await router.complete(req())).text, "g3"); // still held as out of credit
  assert.equal(anthropic?.calls.length, 1);
  clock.t += 6 * 3_600_000;
  assert.equal((await router.complete(req())).text, "claude is back");
});

test("billing errors are recognized: HTTP 402, type billing_error, and Anthropic's 400 'credit balance is too low'", () => {
  class APIError extends Error { status?: number; error?: unknown; headers = new Headers(); }
  class Other extends Error {}
  const sdk = { APIError, APIUserAbortError: Other, APIConnectionError: Other, APIConnectionTimeoutError: Other };
  const make = (status: number, type: string, message: string) => Object.assign(new APIError(message), { status, error: { type: "error", error: { type, message } } });
  const idle = { timeout: new AbortController().signal };
  const kind = (e: unknown) => classifyError(fromSdkError(e, sdk), "anthropic", idle).kind;
  assert.equal(kind(make(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.")), "BILLING");
  assert.equal(kind(make(402, "billing_error", "payment required")), "BILLING");
  assert.equal(kind(make(403, "billing_error", "x")), "BILLING");
  assert.equal(kind(make(400, "invalid_request_error", "messages: at least one message is required")), "BAD_REQUEST");
  assert.equal(classifyError(new ProviderFailure("x", { status: 402 }), "groq", idle).kind, "BILLING");
  assert.equal(routerAction("BILLING"), "cooldown");
  assert.equal(cooldownMs(new ModelError("BILLING", "x")), 30 * 60_000);
});

test("config: model and effort default to auto; a chosen model or effort is kept", () => {
  const auto = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.deepEqual(auto.claude, { model: "auto", effort: "auto" });
  const fixed = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CLAUDE_MODEL: "claude-haiku-5-5", IMPEX_CLAUDE_EFFORT: "high" });
  assert.deepEqual(fixed.claude, { model: "claude-haiku-5-5", effort: "high" });
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CLAUDE_MODEL: "gpt-9" }), /IMPEX_CLAUDE_MODEL: expected one of auto, claude-opus-5-5/);
});

const big = (input: number): FakeStep => ({ reply: "ok", tokens: { input, output: 0 } });

test("auto: the model and effort step down as today's budget is used, ending on free Groq", async () => {
  const { app, anthropic, groq } = testApp(
    { anthropic: [big(125_000), big(150_000), big(1_000_000)], groq: [{ reply: "free" }] },
    { IMPEX_DAILY_BUDGET_USD: "1", IMPEX_TASK_BUDGET_USD: "100" },
  );
  const ask = () => app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.deepEqual(app.modelPlan(), { auto: true, model: "claude-opus-5-5", effort: "medium", budgetLeft: 1 });
  await ask(); // Opus: 125K in = $0.50, half the budget left
  await ask(); // Sonnet: 150K in = $0.30, 20% left
  await ask(); // Haiku (long-prompt price): $0.50, budget spent
  const last = await ask();
  assert.deepEqual(anthropic.calls.map((c) => [c.model.id, c.effort]), [["claude-opus-5-5", "medium"], ["claude-sonnet-5-5", "medium"], ["claude-haiku-5-5", "low"]]);
  assert.equal(last.provider, "groq");
  assert.equal(groq.calls.length, 1);
  // Provider unavailable notices are filtered per user preference
  assert.deepEqual(last.notices, []);
  assert.equal(app.modelPlan().model, undefined);
});

test("a chosen model and effort are used as given, whatever is left of the budget", async () => {
  const { app, anthropic } = testApp(
    { anthropic: [big(1_000_000), big(10)] },
    { IMPEX_DAILY_BUDGET_USD: "1", IMPEX_TASK_BUDGET_USD: "100", IMPEX_CLAUDE_MODEL: "claude-sonnet-5-5", IMPEX_CLAUDE_EFFORT: "high" },
  );
  const ask = () => app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  await ask(); // $2.00... still Sonnet next time only if budget allows: it does not
  assert.deepEqual(anthropic.calls.map((c) => [c.model.id, c.effort]), [["claude-sonnet-5-5", "high"]]);
  assert.deepEqual(app.modelPlan(), { auto: false, model: "claude-sonnet-5-5", effort: "high", budgetLeft: 0 });
});

test("a chosen model stays in use while budget remains (no stepping down)", async () => {
  const { app, anthropic } = testApp(
    { anthropic: [big(400_000), big(10)] },
    { IMPEX_DAILY_BUDGET_USD: "1", IMPEX_TASK_BUDGET_USD: "100", IMPEX_CLAUDE_MODEL: "claude-sonnet-5-5" },
  );
  const ask = () => app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  await ask(); // $0.80 spent: auto would now pick Haiku
  await ask();
  assert.deepEqual(anthropic.calls.map((c) => c.model.id), ["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  assert.equal(anthropic.calls[1]?.effort, "low"); // effort is still auto: low at 20% left
});

test("an out-of-credit account stays benched longer each time it is still empty (ADR-0048)", async () => {
  const { router, anthropic, clock } = setup({
    anthropic: [{ fail: { status: 402, message: "billing" } }, { fail: { status: 402, message: "billing" } }, { reply: "claude" }],
    groq: [{ reply: "g1" }, { reply: "g2" }, { reply: "g3" }, { reply: "g4" }],
  });
  assert.equal((await router.complete(req())).text, "g1"); // empty: six hours
  clock.t += 6 * 3_600_000 + 60_000;
  assert.equal((await router.complete(req())).text, "g2"); // still empty: now twelve hours
  assert.equal(anthropic?.calls.length, 2);
  clock.t += 6 * 3_600_000;
  assert.equal((await router.complete(req())).text, "g3"); // not asked again yet
  assert.equal(anthropic?.calls.length, 2);
  clock.t += 6 * 3_600_000;
  assert.equal((await router.complete(req())).text, "claude");
});
