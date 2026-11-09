// Live tests against real provider APIs. Run with: npm run test:live
// Each provider's tests skip when its key is not set. Total cost: about $0.01.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "../../src/config/env-file.ts";
import { AnthropicProvider } from "../../src/models/providers/anthropic.ts";
import { GroqProvider } from "../../src/models/providers/groq.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findModel, DEFAULT_CLAUDE_MODEL, DEFAULT_GROQ_MODEL } from "../../src/models/catalog.ts";
import { ModelError } from "../../src/models/errors.ts";
import type { CatalogEntry, ProviderAdapter } from "../../src/models/types.ts";

loadEnvFile(".env"); // shell variables take precedence

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY?.trim();
const GROQ_KEY = process.env.GROQ_API_KEY?.trim();

function routerFor(adapter: ProviderAdapter, entry: CatalogEntry, secrets: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-live-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets });
  const usageFile = path.join(dir, "usage.jsonl");
  const usage = createUsageTracker({ file: usageFile, logger });
  const router = createRouter({ candidates: [entry], registry: createRegistry([adapter]), usage, logger, timeoutMs: 60_000, dailyBudgetUsd: 1 });
  return { router, usageFile };
}

const pong = { system: "Follow instructions exactly.", messages: [{ role: "user" as const, text: "Reply with exactly: pong" }], maxTokens: 512, sessionId: "live" };

export async function expectAuth(p: Promise<unknown>): Promise<void> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ModelError);
    assert.equal(e.attempts[0]?.errorKind, "AUTH", e.attempts[0]?.detail);
    return;
  }
  assert.fail("expected an auth failure");
}

const claude = findModel("anthropic", DEFAULT_CLAUDE_MODEL)!;
const noClaude = ANTHROPIC_KEY ? false : "ANTHROPIC_API_KEY not set";

test("claude replies pong", { skip: noClaude }, async () => {
  const { router, usageFile } = routerFor(new AnthropicProvider({ apiKey: ANTHROPIC_KEY!, effort: "low", timeoutMs: 60_000 }), claude, [ANTHROPIC_KEY!]);
  const r = await router.complete(pong);
  assert.match(r.text.toLowerCase(), /pong/);
  assert.ok(r.tokens.input > 0 && r.tokens.output > 0);
  assert.ok(r.costUsd > 0);
  assert.equal(fs.readFileSync(usageFile, "utf8").trim().split("\n").length, 1);
});

test("invalid claude key -> AUTH (no key needed, nothing billed)", async () => {
  const { router } = routerFor(new AnthropicProvider({ apiKey: "sk-ant-invalid-key", effort: "low", timeoutMs: 60_000 }), claude, []);
  await expectAuth(router.complete(pong));
});

const groqModel = findModel("groq", DEFAULT_GROQ_MODEL)!;
const noGroq = GROQ_KEY ? false : "GROQ_API_KEY not set";

test("groq replies pong", { skip: noGroq }, async () => {
  const { router, usageFile } = routerFor(new GroqProvider({ apiKey: GROQ_KEY!, reasoningEffort: "low", timeoutMs: 60_000 }), groqModel, [GROQ_KEY!]);
  const r = await router.complete(pong);
  assert.match(r.text.toLowerCase(), /pong/);
  assert.ok(r.tokens.input > 0 && r.tokens.output > 0);
  assert.equal(r.model, DEFAULT_GROQ_MODEL);
  assert.equal(fs.readFileSync(usageFile, "utf8").trim().split("\n").length, 1);
});

test("invalid groq key -> AUTH (no key needed, nothing billed)", async () => {
  const { router } = routerFor(new GroqProvider({ apiKey: "gsk_invalid", timeoutMs: 60_000 }), groqModel, []);
  await expectAuth(router.complete(pong));
});
