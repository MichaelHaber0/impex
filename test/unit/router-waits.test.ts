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
import { createLedger } from "../../src/models/limits.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, CatalogEntry, ProviderAdapter } from "../../src/models/types.ts";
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

// E-1543, seen live 2026-12-24: all 12 checks of a coding task passed, but it ended with "All model providers failed ... free
// again in about 53 minutes". The router had waited 8 s for one model, which then hung for 60 s; the two that had answered all
// along were free again by then, and only models that still rested were looked at.
function hourglass(answers: Record<string, Array<"ok" | "hang" | number | "crash">>, limits: Record<string, { rpm?: number; rpd?: number }>, maxWaitMs = 60_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1543-")), clock = { t: Date.parse("2026-12-24T05:00:00Z") }, asked: string[] = [], waits: number[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const candidates = Object.keys(answers).map((id): CatalogEntry => ({ provider: "kilo", id, maxOutputTokens: 4_096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" }));
  const adapter: ProviderAdapter = {
    id: "kilo",
    async complete({ model }: AdapterRequest): Promise<AdapterResult> {
      asked.push(model.id);
      const what = answers[model.id]!.shift();
      if (what === "hang") { clock.t += 60_000; throw new ProviderFailure("hung", { transport: "timeout" }); }
      if (what === "crash") throw new ProviderFailure("who knows", { status: 418 });
      if (typeof what === "number") throw new ProviderFailure("429", { status: 429, retryAfterMs: what });
      assert.equal(what, "ok", `${model.id} was asked more often than planned`);
      clock.t += 1_000;
      return { text: model.id, model: model.id, stopReason: "end", tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    },
  };
  const ledger = createLedger({ now: () => clock.t, defaults: (key) => ({ limits: limits[key.slice("kilo/".length)] ?? {} }) });
  const router = createRouter({
    candidates, registry: createRegistry([adapter]), ledger, logger, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t }), now: () => clock.t,
    timeoutMs: 60_000, dailyBudgetUsd: 0, maxRateLimitWaitMs: maxWaitMs, retry: { attempts: 0, delayMs: 0 }, sleep: async (ms) => { waits.push(ms); clock.t += ms; },
  });
  return { ask: () => router.complete(req()), asked, waits, clock };
}

test("E-1543: a model that became free while another one hung is asked, not only those that still rest", async () => {
  // One request a minute each: "steady" and "slow" have answered, "spent" is out for the day.
  const w = hourglass({ spent: ["ok"], slow: ["ok", "hang"], steady: ["ok", "ok"] }, { spent: { rpd: 1 }, slow: { rpm: 1 }, steady: { rpm: 1 } });
  for (const by of ["spent", "slow", "steady"]) assert.equal((await w.ask()).text, by);
  assert.equal((await w.ask()).text, "steady");
  assert.deepEqual([w.asked.slice(3), w.waits], [["slow", "steady"], [58_000]]);
});

test("E-1543: also one that refused this very request, once the time it named is over; each is asked once without a wait, so it ends", async () => {
  const w = hourglass({ slow: ["ok", "hang"], busy: [20_000, "ok"] }, { slow: { rpm: 1 } });
  assert.equal((await w.ask()).text, "slow");
  assert.equal((await w.ask()).text, "busy");
  assert.deepEqual([w.asked.slice(1), w.waits], [["busy", "busy"], [20_000]]);
  const both = hourglass({ slow: ["ok", "hang"], busy: [59_500, "ok"] }, { slow: { rpm: 1 } });
  assert.equal((await both.ask()).text, "slow");
  assert.equal((await both.ask()).text, "busy");
  assert.deepEqual([both.asked.slice(1), both.waits], [["busy", "slow", "busy"], [59_000]]);
  // One that fails in another way ends neither the search nor the task: the next one is asked.
  const third = hourglass({ slow: ["ok", "hang"], odd: ["ok", "crash"], steady: ["ok", "ok"] }, { slow: { rpm: 1 }, odd: { rpm: 1 }, steady: { rpm: 1 } });
  for (const by of ["slow", "odd", "steady"]) assert.equal((await third.ask()).text, by);
  assert.equal((await third.ask()).text, "steady");
  assert.deepEqual(third.asked.slice(3), ["slow", "odd", "steady"]);
  const never = hourglass({ slow: ["ok", "hang"], busy: [59_500, 1, 90_000, 90_000] }, { slow: { rpm: 1 } });
  assert.equal((await never.ask()).text, "slow");
  await assert.rejects(never.ask(), /All model providers failed/);
  assert.ok(never.asked.length <= 6, never.asked.join());
});
