import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeCost, createUsageTracker } from "../../src/models/usage.ts";
import { findModel } from "../../src/models/catalog.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { ModelResponse } from "../../src/models/types.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const NOW = new Date(2026, 10, 9, 14, 0, 0).getTime(); // local time

function setup(existing?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-usage-"));
  const file = path.join(dir, "nested", "usage.jsonl");
  if (existing !== undefined) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, existing);
  }
  const warnings: string[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [], stderr: { write: (s) => warnings.push(s) } });
  const usage = createUsageTracker({ file, logger, now: () => NOW });
  return { file, usage, warnings };
}

function response(over: Partial<ModelResponse> = {}): ModelResponse {
  return {
    text: "hi",
    model: "claude-opus-5-5",
    stopReason: "end",
    tokens: { input: 120, output: 300, cacheRead: 0, cacheWrite: 0 },
    native: [],
    provider: "anthropic",
    costUsd: 0.00648,
    priceEstimated: false,
    latencyMs: 2140,
    attempts: [{ provider: "anthropic", model: "claude-opus-5-5", outcome: "ok", latencyMs: 2140 }],
    ...over,
  };
}

const line = (iso: string, cost: number) => JSON.stringify({ ts: iso, costUsd: cost, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });

test("computeCost: 120 in / 300 out on opus-5-5 = 0.00648", () => {
  assert.equal(computeCost({ input: 120, output: 300, cacheRead: 0, cacheWrite: 0 }, opus), 0.00648);
});

test("cache tokens priced", () => {
  assert.equal(computeCost({ input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }, opus), 0.2);
  assert.equal(computeCost({ input: 0, output: 0, cacheRead: 0, cacheWrite: 1_000_000 }, opus), 5);
});

test("record appends a spec-shaped line and creates the directory", () => {
  const { file, usage } = setup();
  usage.record(response(), "sess-1");
  const rec = JSON.parse(fs.readFileSync(file, "utf8").trim());
  assert.deepEqual(Object.keys(rec), [
    "ts", "sessionId", "provider", "model", "tokens", "costUsd", "priceEstimated", "latencyMs", "stopReason", "fallbackFrom",
  ]);
  assert.equal(rec.sessionId, "sess-1");
  assert.equal(rec.costUsd, 0.00648);
  assert.equal(rec.fallbackFrom, null);
  assert.equal(rec.ts, new Date(NOW).toISOString());
});

test("fallbackFrom is the provider that failed before the serving one", () => {
  const { file, usage } = setup();
  usage.record(
    response({
      provider: "groq",
      attempts: [
        { provider: "anthropic", model: "claude-opus-5-5", outcome: "failed", errorKind: "RATE_LIMIT", latencyMs: 5 },
        { provider: "groq", model: "openai/gpt-oss-120b", outcome: "ok", latencyMs: 9 },
      ],
    }),
    "s",
  );
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8").trim()).fallbackFrom, "anthropic");
});

test("todaySpentUsd sums only today's lines from an existing file", () => {
  const today = new Date(2026, 10, 9, 9, 30).toISOString();
  const yesterday = new Date(2026, 10, 8, 23, 59).toISOString();
  const { usage } = setup([line(yesterday, 1), line(today, 0.25), line(today, 0.5)].join("\n") + "\n");
  assert.equal(usage.todaySpentUsd(), 0.75);
  usage.record(response({ costUsd: 0.25 }), "s");
  assert.equal(usage.todaySpentUsd(), 1);
});

test("the paid Claude help stands in the record of the day, not in what the daily budget is held against, also after a restart", () => {
  const today = new Date(2026, 10, 9, 9, 30).toISOString();
  const paid = JSON.stringify({ ...JSON.parse(line(today, 0.4)), provider: "anthropic", model: "claude-sonnet-5-6" });
  const { usage } = setup(`${line(today, 0.25)}\n${paid}\n`);
  assert.equal(usage.todaySpentUsd(), 0.25);
  assert.equal(usage.today().costUsd, 0.65);
  usage.record(response({ provider: "anthropic", model: "claude-opus-5-6", costUsd: 0.1 }), "s");
  assert.equal(usage.todaySpentUsd(), 0.25);
  assert.equal(usage.today().costUsd, 0.75);
});

test("a new day begins with the whole daily budget", () => {
  let now = new Date(2026, 10, 9, 23, 0).getTime();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-usage-")), "usage.jsonl");
  const usage = createUsageTracker({ file, logger: { warn: () => {} } as never, now: () => now });
  usage.record(response({ costUsd: 0.25 }), "s");
  assert.equal(usage.todaySpentUsd(), 0.25);
  now += 2 * 3_600_000;
  assert.equal(usage.todaySpentUsd(), 0);
  assert.equal(usage.today().costUsd, 0);
});

test("malformed line warns with its line number and is skipped", () => {
  const today = new Date(2026, 10, 9, 9, 30).toISOString();
  const { usage, warnings } = setup(`${line(today, 0.5)}\n{"ts": broken\n${line(today, 0.25)}\n`);
  assert.equal(usage.todaySpentUsd(), 0.75);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /usage_line_malformed line=2/);
});

test("session and today totals", () => {
  const { usage } = setup();
  usage.record(response(), "a");
  usage.record(response(), "a");
  usage.record(response(), "b");
  assert.deepEqual(usage.session("a"), { calls: 2, inputTokens: 240, outputTokens: 600, costUsd: 0.01296 });
  assert.equal(usage.today().calls, 3);
  assert.deepEqual(usage.session("unknown"), { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
});

test("price uses the catalog entry, or the primary with estimated=true for unknown models", () => {
  const { usage } = setup();
  assert.deepEqual(usage.price("claude-opus-5-5", opus), { entry: opus, estimated: false });
  assert.deepEqual(usage.price("claude-some-fallback", opus), { entry: opus, estimated: true });
});

test("Sonnet 5.5 and Haiku 5.5 are in the catalog; Haiku's price rises for prompts over 100K tokens", () => {
  const sonnet = findModel("anthropic", "claude-sonnet-5-5")!;
  assert.deepEqual(sonnet.priceUsdPerMTok, { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 });
  const haiku = findModel("anthropic", "claude-haiku-5-5")!;
  const small = computeCost({ input: 50_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 }, haiku);
  assert.equal(small.toFixed(4), (0.05 * 0.1 + 0.5).toFixed(4)); // 50K in at $0.10/M + 1M out at $0.50/M
  const big = computeCost({ input: 60_000, output: 1_000_000, cacheRead: 50_000, cacheWrite: 0 }, haiku); // 110K-token prompt
  assert.equal(big.toFixed(4), (0.06 * 0.5 + 2.5 + 0.05 * 0.05).toFixed(4));
});
