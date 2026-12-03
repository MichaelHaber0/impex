// Free-tier waste (bug B-18): a free provider refused for billing rests as a whole, across restarts; after a
// timeout or a too-large refusal the same provider's other models wait until the other providers were asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const oss120 = findModel("groq", "openai/gpt-oss-120b")!;
const qwen = findModel("groq", "qwen/qwen3.8-27b")!;
const cere1: CatalogEntry = { ...oss120, provider: "cerebras", id: "cere-big" };
const cere2: CatalogEntry = { ...oss120, provider: "cerebras", id: "cere-small" };
const req = () => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s" });

function setup(scripts: { cerebras: FakeStep[]; groq: FakeStep[] }, o: { ledgerFile?: string; timeoutMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-freetier-"));
  const clock = { t: new Date(2026, 11, 1, 12).getTime() };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const cerebras = new FakeProvider("cerebras", scripts.cerebras);
  const groq = new FakeProvider("groq", scripts.groq);
  const ledger = createLedger({ now: () => clock.t, ...(o.ledgerFile ? { file: o.ledgerFile } : {}) });
  const router = createRouter({
    candidates: [cere1, cere2, oss120, qwen], usage, logger, now: () => clock.t, timeoutMs: o.timeoutMs ?? 1000, dailyBudgetUsd: 0, ledger,
    registry: createRegistry([cerebras, groq]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async (ms) => void (clock.t += ms),
  });
  return { router, cerebras, groq, clock };
}

test("B-18: a free model refused for billing rests its whole provider, and the rest survives a restart", async () => {
  const ledgerFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ledger-")), "limits.json");
  const a = setup({ cerebras: [{ fail: { status: 402 } }, { reply: "should not be asked" }], groq: [{ reply: "g1" }, { reply: "g2" }] }, { ledgerFile });
  assert.equal((await a.router.complete(req())).text, "g1");
  assert.deepEqual(a.cerebras.calls.map((c) => c.model.id), ["cere-big"]); // its sibling was not asked
  assert.equal((await a.router.complete(req())).text, "g2");
  assert.equal(a.cerebras.calls.length, 1);
  // A restart (a new router on the same ledger file) still leaves Cerebras alone.
  const b = setup({ cerebras: [{ reply: "should not be asked" }], groq: [{ reply: "g3" }] }, { ledgerFile });
  assert.equal((await b.router.complete(req())).text, "g3");
  assert.equal(b.cerebras.calls.length, 0);
  // An hour on, it is asked again; an answer ends the rest.
  b.clock.t += 61 * 60_000;
  b.groq.calls.length = 0;
  assert.equal((await b.router.complete(req())).text, "should not be asked");
});

test("B-18: after a timeout the provider's other models go after the other providers", async () => {
  const { router, cerebras, groq } = setup({
    cerebras: [{ delayMs: 1000, then: { reply: "late" } }, { reply: "unused" }],
    groq: [{ reply: "from groq" }],
  }, { timeoutMs: 20 });
  const r = await router.complete(req());
  assert.equal(r.text, "from groq");
  assert.deepEqual(cerebras.calls.map((c) => c.model.id), ["cere-big"]);
  assert.equal(groq.calls.length, 1);
});

test("B-18: after a too-large refusal the provider's siblings are not sent the same request first", async () => {
  const { router, cerebras, groq } = setup({
    cerebras: [{ fail: { status: 413, message: "Request too large: Limit 8000, Requested 12304" } }, { reply: "unused" }],
    groq: [{ reply: "from groq" }],
  });
  assert.equal((await router.complete(req())).text, "from groq");
  assert.equal(cerebras.calls.length, 1);
  assert.equal(groq.calls.length, 1);
});

test("B-18: when no other provider answers, the deferred siblings still get their turn", async () => {
  const { router, cerebras } = setup({
    cerebras: [{ fail: { status: 413, message: "Request too large: Limit 8000, Requested 12304" } }, { reply: "the sibling" }],
    groq: [{ fail: { status: 500 } }, { fail: { status: 500 } }],
  });
  assert.equal((await router.complete(req())).text, "the sibling");
  assert.deepEqual(cerebras.calls.map((c) => c.model.id), ["cere-big", "cere-small"]);
});

test("E-42: a free model that ends a tool turn with an empty reply is a slip: the next model answers", async () => {
  const tools = [{ name: "calculate", description: "Add.", inputSchema: { type: "object", properties: {} } }];
  const a = setup({ cerebras: [{ reply: "", stopReason: "end" }, { reply: "", stopReason: "end" }], groq: [{ reply: "The total is 3,694.47." }] });
  const r = await a.router.complete({ ...req(), tools });
  assert.equal(r.text, "The total is 3,694.47.");
  assert.equal(r.provider, "groq");
  assert.ok(r.attempts.some((x) => x.outcome === "failed" && x.detail === "ended with an empty reply"));
  // Nobody does better: the empty reply is still given back (the agent reports it), not an error.
  const b = setup({ cerebras: [{ reply: "", stopReason: "end" }, { reply: "", stopReason: "end" }], groq: [{ reply: "", stopReason: "end" }, { reply: "", stopReason: "end" }] });
  assert.equal((await b.router.complete({ ...req(), tools })).text, "");
  // Without tools (a plain completion) an empty answer is left as it was.
  const c = setup({ cerebras: [{ reply: "", stopReason: "end" }], groq: [{ reply: "never asked" }] });
  assert.equal((await c.router.complete(req())).provider, "cerebras");
});
