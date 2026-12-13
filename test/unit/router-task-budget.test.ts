// ADR-0211 (E-524): `ModelRequest.taskBudgetUsd` was documented as "the router will prefer models that fit within this
// budget" and nothing read it; the task's cost limit was only checked after a call had been paid for. A paid model whose
// worst case for this request is more than what is left for the task is not asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!; // $4 / $20 per million tokens
const haiku = findModel("anthropic", "claude-haiku-5-5")!; // $0.1 / $0.5
const free = findModel("groq", "openai/gpt-oss-120b")!;
const req = (extra: Record<string, unknown> = {}) => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 4_000, sessionId: "s", ...extra });

function setup(candidates: CatalogEntry[], scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, dailyBudgetUsd = 5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-taskbudget-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const anthropic = new FakeProvider("anthropic", scripts.anthropic ?? []);
  const groq = new FakeProvider("groq", scripts.groq ?? []);
  const router = createRouter({
    candidates, usage, logger, timeoutMs: 1000, dailyBudgetUsd,
    registry: createRegistry([anthropic, groq]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  return { router, anthropic, groq };
}

test("E-524: a paid model that could cost more than what is left for the task is not asked; the next one is", async () => {
  // Opus at 4,000 output tokens can cost up to $0.08 + the prompt; Haiku up to about $0.002.
  const s = setup([opus, haiku], { anthropic: [{ reply: "from haiku" }] });
  const r = await s.router.complete(req({ taskBudgetUsd: 0.01 }));
  assert.equal(r.text, "from haiku");
  assert.equal(r.model, haiku.id);
  const skipped = r.attempts.find((a) => a.model === opus.id);
  assert.equal(skipped?.outcome, "skipped");
  assert.match(skipped?.detail ?? "", /could cost up to \$0\.\d+, over the \$0\.01 left for this task/);
  assert.equal(s.anthropic.calls.length, 1, "only the cheaper model was called");
});

test("E-524: free models are never held back by a task budget, even a budget of nothing", async () => {
  const s = setup([opus, free], { groq: [{ reply: "free answer" }] });
  const r = await s.router.complete(req({ taskBudgetUsd: 0 }));
  assert.equal(r.text, "free answer");
  assert.equal(s.anthropic.calls.length, 0);
});

test("E-524: with only paid models left over the cap, the request fails and says why; no paid call is made", async () => {
  const s = setup([opus], { anthropic: [{ reply: "should not be asked" }] });
  await assert.rejects(
    () => s.router.complete(req({ taskBudgetUsd: 0.001 })),
    (e: Error) => /left for this task/.test(e.message) && /not used/.test(e.message),
  );
  assert.equal(s.anthropic.calls.length, 0);
});

test("E-524: no task budget, no change: the paid model is asked as before", async () => {
  const s = setup([opus], { anthropic: [{ reply: "opus answer" }] });
  assert.equal((await s.router.complete(req())).text, "opus answer");
});
