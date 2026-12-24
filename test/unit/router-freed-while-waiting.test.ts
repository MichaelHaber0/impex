// E-1431 (ADR-0364): a model that comes back while the others are asked or waited for is asked, not forgotten.
// Played again from the live long goal of 2026-12-22, 23:23:57Z (docs/evals/live-goals-2026-12-22.md): the one model that
// always answered was a second from the end of its own pace. IMPEX waited twice for a model that cannot take the request, failed,
// and the goal slept 38 minutes while the good model was free.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ModelError, ProviderFailure } from "../../src/models/errors.ts";
import { createLedger } from "../../src/models/limits.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import type { AdapterResult, CatalogEntry, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const MIN = 60_000;
const free = (provider: ProviderId, id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 8_192, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });
const req = (more: object = {}) => ({ system: "s", messages: [{ role: "user" as const, text: "hello" }], maxTokens: 4_096, sessionId: "s", ...more });
const answers = (): string => "done";
const refuses = (status: number, message: string, retryAfterMs?: number) => (): string => { throw new ProviderFailure(message, { status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) }); };

/** Models that answer or refuse, each taking its time on a clock that only moves when they or a wait do. */
function rig(models: Record<string, { does: () => string; ms: number; rpm?: number }>, maxWaitMs = 3 * MIN, mayCall?: (e: CatalogEntry) => boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1431-"));
  const clock = { t: Date.parse("2026-12-22T23:20:00Z") };
  const asked: string[] = [];
  const waits: number[] = [];
  const entries = Object.keys(models).map((k) => free(k.slice(0, k.indexOf("/")) as ProviderId, k.slice(k.indexOf("/") + 1)));
  const adapter = (id: ProviderId): ProviderAdapter => ({
    id,
    async complete(r): Promise<AdapterResult> {
      const name = `${id}/${r.model.id}`;
      asked.push(name);
      clock.t += models[name]!.ms;
      return { text: models[name]!.does(), model: r.model.id, stopReason: "end", tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }, native: null };
    },
  });
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const ledger = createLedger({ now: () => clock.t, defaults: (k) => (models[k]?.rpm ? { limits: { rpm: models[k]!.rpm! } } : undefined) });
  const router = createRouter({
    candidates: entries, registry: createRegistry([...new Set(entries.map((e) => e.provider))].map(adapter)), ledger, logger,
    usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), timeoutMs: 120_000, dailyBudgetUsd: 0, now: () => clock.t, ...(mayCall ? { mayCall } : {}),
    maxRateLimitWaitMs: maxWaitMs, retry: { attempts: 0, delayMs: 0 }, sleep: async (ms) => { waits.push(ms); clock.t += ms; },
  });
  return { router, ledger, clock, asked, waits };
}

test("E-1431: the model that became free while others were refused is asked before any longer wait", async () => {
  const k = rig({
    "kilo/particle": { does: refuses(429, "temporarily rate-limited upstream"), ms: 800 },
    "kilo/intellect": { does: refuses(429, "temporarily rate-limited upstream"), ms: 700 },
    "kilo/beam": { does: answers, ms: 2_000, rpm: 3 },
    "pollinations/openai-fast": { does: refuses(413, "Prompt too long for the free Classic API: 16,000 characters max"), ms: 300, rpm: 1 },
    "llm7/gemma": { does: refuses(429, "Daily limit reached", 40 * MIN), ms: 300 },
  });
  // The two that always refuse have done so for a while, so they rest for minutes. Then three answers inside a minute use up the
  // good model's pace, and the next request comes a second before it may be asked again.
  for (let i = 0; i < 5; i++) { k.clock.t += 6 * MIN; await k.router.complete(req()); }
  for (let i = 0; i < 2; i++) assert.equal((await k.router.complete(req())).text, "done");
  k.clock.t += k.ledger.waitMs("kilo/beam", 10) - 1_000;
  k.asked.length = 0;
  k.waits.length = 0;
  const from = k.clock.t;
  assert.equal((await k.router.complete(req())).text, "done");
  assert.equal(k.asked.at(-1), "kilo/beam");
  assert.ok(k.clock.t - from < 15_000, `took ${(k.clock.t - from) / 1000} s, waits ${k.waits}`);
});

test("E-1431: of two models due back within a second of each other, the second is asked too when the first refuses again", async () => {
  let second = 0;
  const k = rig({
    "groq/a": { does: refuses(429, "Rate limit reached", 8_000), ms: 1_000 },
    "cerebras/b": { does: () => { if (second++ === 0) refuses(429, "Rate limit reached", 8_500)(); return "done"; }, ms: 100 },
  });
  assert.equal((await k.router.complete(req())).text, "done");
  assert.deepEqual(k.asked, ["groq/a", "cerebras/b", "groq/a", "cerebras/b"]);
  assert.equal(k.waits.length, 1, "it was free by then: no second wait");
});

test("E-1431: nothing is asked for ever: a model that may not be called, one that hung and one that keeps refusing end the request", async () => {
  const k = rig({
    "groq/gone": { does: answers, ms: 0 },
    "kilo/hangs": { does: () => { throw new ProviderFailure("timed out", { transport: "timeout" }); }, ms: 0 },
    "kilo/refuses": { does: refuses(429, "Rate limit reached", 1_000), ms: 0 },
  }, 5_000, (e) => e.id !== "gone");
  await assert.rejects(k.router.complete(req()), (e: unknown) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
  assert.equal(k.asked.filter((m) => m === "kilo/hangs").length, 1);
  assert.equal(k.asked.filter((m) => m === "groq/gone").length, 0);
  assert.ok(k.asked.length <= 8, k.asked.join(", "));
});

// E-1709, seen live 2026-12-23, 09:37:43: two models behind one gateway answered with a server error, so the gateway rested for a minute.
// IMPEX waited 32 seconds for a small model that cannot take the request, and gave up 27 seconds before the gateway was back.
const TOO_LONG = "Prompt too long for the free Classic API: 16,000 characters max";
const waited = (k: ReturnType<typeof rig>) => k.waits.reduce((a, b) => a + b, 0);

test("E-1709: a provider that failed as a whole a moment ago is waited for, and its other models are asked", async () => {
  const k = rig({
    "kilo/glyph": { does: refuses(503, "The stealth model could not complete the request."), ms: 500 },
    "kilo/toolcall": { does: refuses(502, "Provider returned error: error code: 502"), ms: 27_000 },
    "kilo/beam": { does: answers, ms: 2_000 },
    "pollinations/openai-fast": { does: refuses(413, TOO_LONG), ms: 300, rpm: 1 },
    "llm7/gemma": { does: refuses(429, "Daily limit reached", 48 * MIN), ms: 300 },
  });
  assert.equal((await k.router.complete(req())).text, "done");
  assert.equal(k.asked.at(-1), "kilo/beam");
  assert.ok(waited(k) > 0 && waited(k) <= MIN, `waited ${waited(k)} ms`);
});

test("E-1709: one that stays broken is not waited for longer than a request may wait, and without a connection nothing is waited for", async () => {
  const k = rig({
    "kilo/a": { does: refuses(503, "upstream error"), ms: 200 },
    "kilo/b": { does: refuses(502, "upstream error"), ms: 200 },
    "kilo/c": { does: refuses(503, "upstream error"), ms: 200 },
    "llm7/gemma": { does: refuses(429, "Daily limit reached", 48 * MIN), ms: 300 },
  });
  // The time in the error is still one that a provider named, not our guess: a goal tells an outage from a used-up allowance by it.
  await assert.rejects(k.router.complete(req()), (e: unknown) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED" && e.retryAfterMs! > 40 * MIN);
  assert.ok(waited(k) > 0 && waited(k) <= 3 * MIN, `waited ${waited(k)} ms`);
  assert.ok(k.asked.length <= 12, k.asked.join(", "));
  const none = rig({ "kilo/a": { does: refuses(503, "x"), ms: 1 }, "kilo/b": { does: refuses(503, "x"), ms: 1 }, "kilo/c": { does: answers, ms: 1 } }, 0);
  await none.router.complete(req()).catch(() => {});
  assert.equal(waited(none), 0, "a request that may not wait does not");
  const away = (): string => { throw new ProviderFailure("fetch failed", { transport: "connection" }); };
  const offline = rig({ "kilo/a": { does: away, ms: 5 }, "kilo/b": { does: away, ms: 5 }, "kilo/c": { does: away, ms: 5 }, "llm7/d": { does: away, ms: 5 } });
  await assert.rejects(offline.router.complete(req()), (e: unknown) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED" && e.retryAfterMs === undefined);
  assert.equal(waited(offline), 0, `he is told at once: ${offline.waits}`);
});
