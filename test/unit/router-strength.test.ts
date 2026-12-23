// Bug B-17: 78% of calls went to two small models (gemini flash-lite, laguna-xs) because the router ordered by
// speed and room only. Hard requests (high effort, code) now ask the stronger free models first.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import { isWeakModel } from "../../src/models/free-providers.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const base = findModel("groq", "openai/gpt-oss-120b")!;
const lite: CatalogEntry = { ...base, provider: "gemini", id: "gemini-3.5-flash-lite" };
const xs: CatalogEntry = { ...base, provider: "nvidia", id: "poolside/laguna-xs-2.1" };
const big: CatalogEntry = { ...base, provider: "groq", id: "openai/gpt-oss-120b" };
const req = (extra: Record<string, unknown> = {}) => ({ system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s", ...extra });

function setup(scripts: { gemini: FakeStep[]; nvidia: FakeStep[]; groq: FakeStep[] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-strength-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const gemini = new FakeProvider("gemini", scripts.gemini);
  const nvidia = new FakeProvider("nvidia", scripts.nvidia);
  const groq = new FakeProvider("groq", scripts.groq);
  const router = createRouter({
    candidates: [lite, xs, big], usage, logger, timeoutMs: 1000, dailyBudgetUsd: 0,
    registry: createRegistry([gemini, nvidia, groq]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  return { router, gemini, nvidia, groq };
}

test("which models count as small", () => {
  for (const id of ["gemini-3.5-flash-lite", "poolside/laguna-xs-2.1", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "mistral-small-latest", "gemma4:e4b", "qwen3.5:4b", "gpt-5-mini", "nvidia/nemotron-3.5-lightning-30b-a3b"]) {
    assert.equal(isWeakModel(id), true, id);
  }
  for (const id of ["gemini-3.8-flash", "gemini-3-flash-preview", "openai/gpt-oss-120b", "nvidia/nemotron-3-ultra-550b-a55b:free", "meta/llama-3.3-70b-instruct", "qwen3-coder-480b", "mistral-large-latest", "deepseek-v3.2", "private/nvidia/nemotron-3.5-super-120b-a12b"]) {
    assert.equal(isWeakModel(id), false, id);
  }
});

test("B-17: an ordinary request keeps the configured order; a hard one asks the stronger model first", async () => {
  const easy = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [] });
  assert.equal((await easy.router.complete(req())).text, "lite");
  assert.equal(easy.groq.calls.length, 0);

  const hard = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ reply: "big" }] });
  assert.equal((await hard.router.complete(req({ effort: "high" }))).text, "big");
  assert.equal(hard.gemini.calls.length, 0);

  const code = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ reply: "big" }] });
  assert.equal((await code.router.complete(req({ task: "code" }))).text, "big");
});

test("E-1521: a message a person typed asks the stronger model first, at the effort it had", async () => {
  const typed = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ reply: "big" }] });
  assert.equal((await typed.router.complete(req({ strongFirst: true }))).text, "big");
  assert.equal(typed.gemini.calls.length, 0);
  assert.notEqual(typed.groq.calls[0]!.effort, "high");
  const down = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ fail: { status: 429 } }] });
  assert.equal((await down.router.complete(req({ strongFirst: true }))).text, "lite", "the small one still answers when the strong one cannot");
});

test("B-17: the small models are still the fallback when the strong one cannot answer, and a spoken answer stays fast", async () => {
  const down = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ fail: { status: 429 } }] });
  assert.equal((await down.router.complete(req({ effort: "high" }))).text, "lite");
  assert.equal(down.groq.calls.length, 1);

  const spoken = setup({ gemini: [{ reply: "lite" }], nvidia: [], groq: [{ reply: "big" }] });
  assert.equal((await spoken.router.complete(req({ effort: "high", fast: true }))).text, "lite");
});
