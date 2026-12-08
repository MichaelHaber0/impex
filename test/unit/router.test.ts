import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findModel } from "../../src/models/catalog.ts";
import { ModelError } from "../../src/models/errors.ts";
import type { ModelRequest } from "../../src/models/types.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const groqModel = findModel("groq", "openai/gpt-oss-120b")!;

function setup(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, opts: { timeoutMs?: number; dailyBudgetUsd?: number; maxRateLimitWaitMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-router-"));
  const clock = { t: new Date(2026, 10, 9, 12).getTime() };
  const now = () => clock.t;
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now });
  const anthropic = scripts.anthropic ? new FakeProvider("anthropic", scripts.anthropic) : undefined;
  const groq = scripts.groq ? new FakeProvider("groq", scripts.groq) : undefined;
  const registry = createRegistry([anthropic, groq].filter((p): p is FakeProvider => p !== undefined));
  const router = createRouter({
    candidates: [opus, groqModel], registry, usage, logger, now,
    timeoutMs: opts.timeoutMs ?? 1000,
    dailyBudgetUsd: opts.dailyBudgetUsd ?? 5,
    ...(opts.maxRateLimitWaitMs !== undefined ? { maxRateLimitWaitMs: opts.maxRateLimitWaitMs } : {}),
  });
  return { router, anthropic, groq, clock, usage, logFile: path.join(dir, "log.jsonl") };
}

const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  system: "sys", messages: [{ role: "user", text: "hi" }], maxTokens: 1000, sessionId: "s", ...over,
});

async function rejection(p: Promise<unknown>): Promise<ModelError> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ModelError, `expected ModelError, got ${String(e)}`);
    return e;
  }
  assert.fail("expected rejection");
}

test("first provider succeeds; second not called; usage recorded", async () => {
  const { router, groq, usage } = setup({ anthropic: [{ reply: "hello" }], groq: [{ reply: "unused" }] });
  const r = await router.complete(req());
  assert.equal(r.text, "hello");
  assert.equal(r.provider, "anthropic");
  assert.deepEqual(r.attempts.map((a) => a.outcome), ["ok"]);
  assert.equal(groq?.calls.length, 0);
  assert.equal(usage.today().calls, 1);
  assert.ok(r.costUsd > 0);
});

test("429 falls back to groq", async () => {
  const { router } = setup({ anthropic: [{ fail: { status: 429 } }], groq: [{ reply: "from groq" }] });
  const r = await router.complete(req());
  assert.equal(r.provider, "groq");
  assert.equal(r.text, "from groq");
  assert.deepEqual(r.attempts.map((a) => [a.provider, a.outcome, a.errorKind]), [
    ["anthropic", "failed", "RATE_LIMIT"],
    ["groq", "ok", undefined],
  ]);
});

test("cooldown honored, then expires", async () => {
  const { router, anthropic, clock } = setup({
    anthropic: [{ fail: { status: 429, retryAfterMs: 10_000 } }, { reply: "back" }],
    groq: [{ reply: "g1" }, { reply: "g2" }],
  });
  await router.complete(req());
  clock.t += 5_000;
  const second = await router.complete(req());
  assert.equal(second.provider, "groq");
  assert.equal(second.attempts[0]?.outcome, "skipped");
  assert.match(second.attempts[0]?.detail ?? "", /cooling down/);
  assert.equal(anthropic?.calls.length, 1);
  assert.equal(router.providerStatus().anthropic, "cooling");
  clock.t += 6_000;
  const third = await router.complete(req());
  assert.equal(third.provider, "anthropic");
  assert.equal(third.text, "back");
});

test("401 disables the provider for the process", async () => {
  const { router, anthropic } = setup({ anthropic: [{ fail: { status: 401 } }], groq: [{ reply: "g1" }, { reply: "g2" }] });
  await router.complete(req());
  const second = await router.complete(req());
  assert.equal(second.attempts[0]?.outcome, "skipped");
  assert.match(second.attempts[0]?.detail ?? "", /disabled/);
  assert.equal(anthropic?.calls.length, 1);
  assert.equal(router.providerStatus().anthropic, "disabled");
});

test("400 stops without fallback", async () => {
  const { router, groq } = setup({ anthropic: [{ fail: { status: 400 } }], groq: [{ reply: "unused" }] });
  const e = await rejection(router.complete(req()));
  assert.equal(e.kind, "BAD_REQUEST");
  assert.equal(e.attempts.length, 1);
  assert.equal(groq?.calls.length, 0);
});

// Was "stops without fallback" until E-60: one adapter's bug (or an answer it could not read) failed the whole task
// while another model could have answered. The failure is still recorded as an UNKNOWN attempt and logged.
test("code bug in one adapter (UNKNOWN) is recorded and the next model answers", async () => {
  const { router, groq } = setup({ anthropic: [{ crash: "boom" }], groq: [{ reply: "from groq" }] });
  const r = await router.complete(req());
  assert.equal(r.text, "from groq");
  assert.equal(r.attempts[0]?.errorKind, "UNKNOWN");
  assert.equal(groq?.calls.length, 1);
});

test("all fail -> ALL_PROVIDERS_FAILED listing both attempts", async () => {
  const { router } = setup({ anthropic: [{ fail: { status: 529 } }], groq: [{ fail: { transport: "connection" } }] });
  const e = await rejection(router.complete(req()));
  assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
  assert.deepEqual(e.attempts.map((a) => a.errorKind), ["OVERLOADED", "NETWORK"]);
});

test("user cancel -> CANCELLED; no further attempts", async () => {
  const { router, groq } = setup({ anthropic: [{ delayMs: 1000, then: { reply: "late" } }], groq: [{ reply: "unused" }] });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 10);
  const e = await rejection(router.complete(req({ signal: ac.signal })));
  assert.equal(e.kind, "CANCELLED");
  assert.equal(groq?.calls.length, 0);
});

test("timeout -> TIMEOUT, then fallback", async () => {
  const { router } = setup({ anthropic: [{ delayMs: 1000, then: { reply: "late" } }], groq: [{ reply: "fast" }] }, { timeoutMs: 20 });
  const r = await router.complete(req());
  assert.equal(r.text, "fast");
  assert.equal(r.attempts[0]?.errorKind, "TIMEOUT");
});

test("onlyProvider skips the others; unregistered onlyProvider -> NO_PROVIDER", async () => {
  const both = setup({ anthropic: [{ reply: "unused" }], groq: [{ reply: "g" }] });
  const r = await both.router.complete(req({ onlyProvider: "groq" }));
  assert.equal(r.provider, "groq");
  assert.equal(r.attempts.length, 1);
  assert.equal(both.anthropic?.calls.length, 0);

  const groqOnly = setup({ groq: [{ reply: "g" }] });
  const e = await rejection(groqOnly.router.complete(req({ onlyProvider: "anthropic" })));
  assert.equal(e.kind, "NO_PROVIDER");
});

test("only registered providers are candidates", async () => {
  const { router } = setup({ groq: [{ reply: "g" }] });
  const r = await router.complete(req());
  assert.equal(r.provider, "groq");
  assert.equal(r.attempts.length, 1);
});

test("budget reached -> BUDGET before any adapter call", async () => {
  const { router, anthropic } = setup(
    { anthropic: [{ reply: "a", tokens: { input: 1000, output: 1000 } }, { reply: "never" }] },
    { dailyBudgetUsd: 0.01 },
  );
  await router.complete(req()); // costs $0.024
  const e = await rejection(router.complete(req()));
  assert.equal(e.kind, "BUDGET");
  assert.equal(anthropic?.calls.length, 1);
});

test("a zero budget disables paid retries and provider-side fallback", async () => {
  const { router, groq, anthropic } = setup({
    anthropic: [{ reply: "paid" }], groq: [{ fail: { status: 401 } }],
  }, { dailyBudgetUsd: 0 });
  await assert.rejects(router.complete(req()), ModelError);
  assert.equal(groq?.calls[0]?.model.serverFallback, false);
  assert.equal(anthropic?.calls.length, 0);
});

test("maxTokens clamped to the model's max output", async () => {
  const { router, anthropic } = setup({ anthropic: [{ reply: "a" }] });
  await router.complete(req({ maxTokens: 500_000 }));
  assert.equal(anthropic?.calls[0]?.maxTokens, 128_000);
});

test("failed attempt detail and error message are redacted", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-router-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: ["sk-ant-SECRET"] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const anthropic = new FakeProvider("anthropic", [{ fail: { status: 400, message: "bad key sk-ant-SECRET" } }]);
  const router = createRouter({ candidates: [opus], registry: createRegistry([anthropic]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const e = await rejection(router.complete(req()));
  assert.doesNotMatch(e.message, /SECRET/);
  assert.doesNotMatch(e.attempts[0]?.detail ?? "", /SECRET/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "log.jsonl"), "utf8"), /SECRET/);
});

test("adapter warnings are logged at warn", async () => {
  const { router, logFile } = setup({ anthropic: [{ reply: "a", warnings: ["odd stop"] }] });
  await router.complete(req());
  assert.match(fs.readFileSync(logFile, "utf8"), /"event":"adapter_warning".*odd stop/);
});

test("registry rejects duplicate provider ids", () => {
  assert.throws(() => createRegistry([new FakeProvider("groq", []), new FakeProvider("groq", [])]), /Duplicate provider/);
});

test("billing error (402) rests Claude (credit can be topped up) and falls back", async () => {
  const { router } = setup({ anthropic: [{ fail: { status: 402 } }], groq: [{ reply: "g" }] });
  const r = await router.complete(req());
  assert.equal(r.provider, "groq");
  assert.equal(router.providerStatus().anthropic, "no_credit");
});

test("a bookkeeping failure after a successful call does not discard the reply", async () => {
  const { router, usage, groq } = setup({ anthropic: [{ reply: "paid answer" }], groq: [{ reply: "unused" }] });
  usage.record = () => {
    throw new Error("EBUSY: resource busy");
  };
  const r = await router.complete(req());
  assert.equal(r.text, "paid answer");
  assert.equal(r.attempts.at(-1)?.outcome, "ok");
  assert.equal(groq?.calls.length, 0);
});

test("when every provider is cooling down (no explicit Retry-After), the soonest one is tried", async () => {
  const { router, clock } = setup({ groq: [{ fail: { status: 500 } }, { reply: "recovered" }] });
  await assert.rejects(router.complete(req()));
  clock.t += 1_000;
  const r = await router.complete(req());
  assert.equal(r.text, "recovered");
});

test("an explicit Retry-After is still honored when every provider is cooling", async () => {
  const { router, groq, clock } = setup({ groq: [{ fail: { status: 429, retryAfterMs: 60_000 } }, { reply: "never" }] });
  await assert.rejects(router.complete(req()));
  clock.t += 1_000;
  await assert.rejects(router.complete(req()), (e) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
  assert.equal(groq?.calls.length, 1);
});

function retrySetup(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-retry-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const anthropic = new FakeProvider("anthropic", scripts.anthropic ?? []);
  const groq = new FakeProvider("groq", scripts.groq ?? []);
  const slept: number[] = [];
  const router = createRouter({
    candidates: [opus, groqModel], registry: createRegistry([anthropic, groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5,
    retry: { attempts: 1, delayMs: 1000 },
    sleep: async (ms) => void slept.push(ms),
  });
  return { router, anthropic, groq, slept };
}

test("transient error (529) is retried once on the same provider after a backoff", async () => {
  const { router, anthropic, groq, slept } = retrySetup({ anthropic: [{ fail: { status: 529 } }, { reply: "second try" }], groq: [{ reply: "unused" }] });
  const r = await router.complete(req());
  assert.equal(r.text, "second try");
  assert.deepEqual(r.attempts.map((a) => [a.provider, a.outcome]), [["anthropic", "failed"], ["anthropic", "ok"]]);
  assert.deepEqual(slept, [1000]);
  assert.equal(anthropic.calls.length, 2);
  assert.equal(groq.calls.length, 0);
});

test("still failing after the retry -> fall back", async () => {
  const { router, anthropic } = retrySetup({ anthropic: [{ fail: { status: 500 } }, { fail: { status: 500 } }], groq: [{ reply: "groq" }] });
  const r = await router.complete(req());
  assert.equal(r.provider, "groq");
  assert.equal(anthropic.calls.length, 2);
});

test("rate limits and timeouts are not retried on the same provider", async () => {
  const { router, anthropic, slept } = retrySetup({ anthropic: [{ fail: { status: 429 } }], groq: [{ reply: "groq" }] });
  await router.complete(req());
  assert.equal(anthropic.calls.length, 1);
  assert.deepEqual(slept, []);
});

function waitSetup(groqSteps: FakeStep[], maxWaitMs: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-wait-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const groq = new FakeProvider("groq", groqSteps);
  const clock = { t: 1_000_000 };
  const slept: number[] = [];
  const router = createRouter({
    candidates: [opus, groqModel], registry: createRegistry([groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5,
    now: () => clock.t, maxRateLimitWaitMs: maxWaitMs,
    sleep: async (ms) => { slept.push(ms); clock.t += ms; },
  });
  return { router, groq, slept };
}

test("rate limited everywhere with a short Retry-After: wait, then retry", async () => {
  const { router, slept } = waitSetup([{ fail: { status: 429, retryAfterMs: 2_000 } }, { reply: "after waiting" }], 30_000);
  const r = await router.complete(req());
  assert.equal(r.text, "after waiting");
  assert.deepEqual(slept, [2_000]);
});

test("a Retry-After longer than the max wait fails fast", async () => {
  const { router, slept } = waitSetup([{ fail: { status: 429, retryAfterMs: 120_000 } }, { reply: "never" }], 30_000);
  await assert.rejects(router.complete(req()), (e) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
  assert.deepEqual(slept, []);
});

test("a request can shorten the configured quota wait", async () => {
  const { router, slept } = waitSetup([{ fail: { status: 429, retryAfterMs: 60_000 } }], 900_000);
  await assert.rejects(router.complete(req({ maxRateLimitWaitMs: 5_000 })), (e) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED" && e.retryAfterMs === 60_000);
  assert.deepEqual(slept, []);
});

test("no-wait routing skips a model with a 60-second Retry-After and uses the next provider", async () => {
  const { router, anthropic } = setup({
    anthropic: [{ fail: { status: 429, retryAfterMs: 60_000 } }],
    groq: [{ reply: "fallback" }],
  }, { maxRateLimitWaitMs: 0 });
  const waits: number[] = [];
  const result = await router.complete(req({ onWait: (_provider, ms) => waits.push(ms) }));
  assert.equal(result.provider, "groq");
  assert.equal(anthropic?.calls.length, 1);
  assert.deepEqual(waits, []);
});

test("no-wait routing reports quota exhaustion without sleeping when all models are limited", async () => {
  const { router, groq, slept } = waitSetup([{ fail: { status: 429, retryAfterMs: 60_000 } }], 0);
  const error = await rejection(router.complete(req()));
  assert.equal(error.retryAfterMs, 60_000);
  assert.equal(groq.calls.length, 1);
  assert.deepEqual(slept, []);
});

test("the caller is told when the router waits out a rate limit", async () => {
  const { router } = waitSetup([{ fail: { status: 429, retryAfterMs: 3_000 } }, { reply: "ok" }], 30_000);
  const waits: string[] = [];
  await router.complete(req({ onWait: (provider, ms) => waits.push(`${provider}:${ms}`) }));
  assert.deepEqual(waits, ["groq:3000"]);
});
