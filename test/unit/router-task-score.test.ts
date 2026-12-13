// ADR-0252 (review finding): what past tasks showed may reorder free models, but never a paid model against a free one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;
const gptOss = findModel("groq", "openai/gpt-oss-120b")!;
const other = findModel("groq", "llama-3.3-70b-versatile") ?? findModel("groq", "openai/gpt-oss-20b")!;
const req = (category: string) => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 200, sessionId: "s", category });

function setup(candidates: CatalogEntry[], taskScore: (key: string, category: string) => number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-taskscore-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const anthropic = new FakeProvider("anthropic", [{ reply: "from-claude" }]);
  const groq = new FakeProvider("groq", [{ reply: "from-groq" }, { reply: "from-groq" }]);
  const router = createRouter({
    candidates, usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5, taskScore,
    registry: createRegistry([anthropic, groq]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  return { router, anthropic, groq };
}

test("a good record for a free model does not put it ahead of paid Claude", async () => {
  const s = setup([opus, gptOss], (k) => (k.includes("gpt-oss") ? 3 : 0));
  const r = await s.router.complete(req("research"));
  assert.equal(r.text, "from-claude");
  assert.equal(s.groq.calls.length, 0);
});

test("a poor record for a free model does not pull paid Claude up over it", async () => {
  const s = setup([gptOss, opus], (k) => (k.includes("gpt-oss") ? -3 : 0));
  const r = await s.router.complete(req("research"));
  assert.equal(r.text, "from-groq", "the free model keeps its place before the paid one: nothing is spent because of a score");
  assert.equal(s.anthropic.calls.length, 0);
});

test("between two free models the better record goes first", async () => {
  const s = setup([gptOss, other], (k) => (k.includes(other.id) ? 2 : 0));
  const r = await s.router.complete(req("research"));
  assert.equal(r.model, other.id);
});
