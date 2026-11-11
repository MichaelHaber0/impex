// Router behaviour found by the live evals (ADR-0017): patient with per-minute rate limits, never
// re-tries an out-of-credit account early, and treats a model's malformed tool call as a slip, not a stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import { classifyError, routerAction } from "../../src/models/errors.ts";
import { fromSdkError } from "../../src/models/providers/sdk-errors.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const oss120 = findModel("groq", "openai/gpt-oss-120b")!;
const qwen = findModel("groq", "qwen/qwen3.8-27b")!;
const req = () => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s" });
const limited = (retryAfterMs: number): FakeStep => ({ fail: { status: 429, retryAfterMs } });

function setup(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, retryAttempts = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-waits-"));
  const clock = { t: new Date(2026, 10, 11, 12).getTime() };
  const waits: number[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const anthropic = scripts.anthropic ? new FakeProvider("anthropic", scripts.anthropic) : undefined;
  const groq = scripts.groq ? new FakeProvider("groq", scripts.groq) : undefined;
  const router = createRouter({
    candidates: [opus, oss120, qwen], usage, logger, now: () => clock.t, timeoutMs: 1000, dailyBudgetUsd: 5,
    registry: createRegistry([anthropic, groq].filter((p): p is FakeProvider => p !== undefined)),
    maxRateLimitWaitMs: 60_000, retry: { attempts: retryAttempts, delayMs: 1000 },
    sleep: async (ms) => void (waits.push(ms), (clock.t += ms)),
  });
  return { router, anthropic, groq, waits };
}

test("every model rate-limited: the router keeps waiting for whichever frees up next, within its allowance", async () => {
  const { router, groq, waits } = setup({ groq: [limited(5_000), limited(8_000), limited(10_000), { reply: "at last" }] });
  const r = await router.complete(req());
  assert.equal(r.text, "at last");
  assert.deepEqual(waits, [5_000, 3_000]); // gpt-oss-120b after 5s (limited again), then qwen, due 3s later
  assert.deepEqual(groq?.calls.map((c) => c.model.id), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
});

test("waiting stops once the allowance is used or the wait would exceed it", async () => {
  const tooLong = setup({ groq: [limited(5_000), limited(8_000), limited(70_000), limited(70_000)] });
  await assert.rejects(tooLong.router.complete(req()), /All model providers failed/);
  assert.deepEqual(tooLong.waits, [5_000, 3_000]);
});

test("an out-of-credit provider is not re-tried early when the other models are briefly rate-limited", async () => {
  const { router, anthropic, waits } = setup({
    anthropic: [{ fail: { status: 402 } }],
    groq: [{ reply: "g1" }, limited(4_000), limited(6_000), { reply: "g2" }],
  });
  assert.equal((await router.complete(req())).text, "g1");
  assert.equal((await router.complete(req())).text, "g2"); // waited for Groq instead of calling Claude again
  assert.equal(anthropic?.calls.length, 1);
  assert.deepEqual(waits, [4_000]);
});

test("a malformed tool call from the model is retried on the same model, then on the next, and rests nobody", async () => {
  const bad: FakeStep = { fail: { status: 400, message: "Failed to parse tool call arguments as JSON", badOutput: true } };
  const retried = setup({ groq: [bad, { reply: "second try" }] }, 1);
  assert.equal((await retried.router.complete(req())).text, "second try");
  assert.deepEqual(retried.groq?.calls.map((c) => c.model.id), ["openai/gpt-oss-120b", "openai/gpt-oss-120b"]);

  const next = setup({ groq: [bad, { reply: "from qwen" }] });
  const r = await next.router.complete(req());
  assert.equal(r.text, "from qwen");
  assert.equal(r.attempts[0]?.errorKind, "BAD_OUTPUT");
  assert.equal(next.router.providerStatus().groq, "ok");
  assert.equal(routerAction("BAD_OUTPUT"), "next");
});

test("Groq's 400 tool_use_failed is recognized as the model's slip; other 400s stay bad requests", () => {
  class APIError extends Error { status?: number; error?: unknown; headers = new Headers(); }
  class Other extends Error {}
  const sdk = { APIError, APIUserAbortError: Other, APIConnectionError: Other, APIConnectionTimeoutError: Other };
  const make = (code: string, message: string) => Object.assign(new APIError(message), { status: 400, error: { error: { type: "invalid_request_error", code, message } } });
  const kind = (e: unknown) => classifyError(fromSdkError(e, sdk), "groq", { timeout: new AbortController().signal }).kind;
  assert.equal(kind(make("tool_use_failed", "Failed to call a function. Please adjust your prompt.")), "BAD_OUTPUT");
  assert.equal(kind(make("", "Failed to parse tool call arguments as JSON")), "BAD_OUTPUT");
  assert.equal(kind(make("invalid_request", "messages must not be empty")), "BAD_REQUEST");
});
