// Free-model resilience (ADR-0102): a refusal is never for good, one allowance shared by a provider's free models
// rests them all, a provider that is down is not asked model by model, and a model's record fades with time and is
// kept per kind of work.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import type { CatalogEntry, ModelRequest } from "../../src/models/types.ts";
import { createLedger, sharedAllowance } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const oss120 = findModel("groq", "openai/gpt-oss-120b")!;
const qwen = findModel("groq", "qwen/qwen3.8-27b")!;
const cere = (id: string): CatalogEntry => ({ ...oss120, provider: "cerebras", id });
const MIN = 60_000;
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100, sessionId: "s", ...over });
const withTools = (): Partial<ModelRequest> => ({ tools: [{ name: "t", description: "a tool", inputSchema: { type: "object", properties: {} } }] });

function setup(candidates: CatalogEntry[], scripts: { cerebras?: FakeStep[]; groq?: FakeStep[] }, o: { ledgerFile?: string; timeoutMs?: number; clock?: { t: number } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-resilience-"));
  const clock = o.clock ?? { t: new Date(2026, 11, 1, 12).getTime() };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const cerebras = new FakeProvider("cerebras", scripts.cerebras ?? []);
  const groq = new FakeProvider("groq", scripts.groq ?? []);
  const registry = createRegistry([cerebras, groq]);
  const ledger = createLedger({ now: () => clock.t, ...(o.ledgerFile ? { file: o.ledgerFile } : {}) });
  const router = createRouter({
    candidates, usage, logger, now: () => clock.t, timeoutMs: o.timeoutMs ?? 1000, dailyBudgetUsd: 0, ledger,
    registry, maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async (ms) => void (clock.t += ms),
  });
  return { router, cerebras, groq, registry, clock };
}

const ledgerPath = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-resilience-ledger-")), "limits.json");

test("a refused key is not written off for good: the provider rests, then is asked again, and an answer ends it", async () => {
  const { router, cerebras, groq, clock } = setup([cere("a"), oss120], {
    cerebras: [{ fail: { status: 401 } }, { fail: { status: 401 } }, { reply: "back" }],
    groq: [{ reply: "g1" }, { reply: "g2" }, { reply: "g3" }, { reply: "g4" }],
  });
  assert.equal((await router.complete(req())).text, "g1");
  assert.equal(router.providerStatus().cerebras, "disabled");
  clock.t += 30 * MIN;
  assert.equal((await router.complete(req())).text, "g2");
  assert.equal(cerebras.calls.length, 1, "still resting after half an hour");
  clock.t += 31 * MIN; // an hour has passed
  assert.equal((await router.complete(req())).text, "g3");
  assert.equal(cerebras.calls.length, 2, "asked again, refused again");
  clock.t += 61 * MIN; // the second rest is two hours
  assert.equal((await router.complete(req())).text, "g4");
  assert.equal(cerebras.calls.length, 2, "the rest doubled");
  clock.t += 2 * 60 * MIN;
  assert.equal((await router.complete(req())).text, "back");
  assert.equal(router.providerStatus().cerebras, "ok");
});

test("a refused request (403 from a gateway) rests the provider and the model for a while, not until a restart", async () => {
  const { router, cerebras, clock } = setup([cere("a"), oss120], {
    cerebras: [{ fail: { status: 403 } }, { reply: "fine now" }],
    groq: [{ reply: "g1" }, { reply: "g2" }],
  });
  assert.equal((await router.complete(req())).text, "g1");
  clock.t += 11 * MIN;
  assert.equal((await router.complete(req())).text, "g2"); // the model itself is benched for half an hour
  assert.equal(cerebras.calls.length, 1);
  clock.t += 20 * MIN;
  assert.equal((await router.complete(req())).text, "fine now");
  assert.equal(cerebras.calls.length, 2);
});

test("a key added while IMPEX runs lifts what was held against the old one", async () => {
  const { router, registry, groq } = setup([cere("a"), oss120], {
    cerebras: [{ fail: { status: 401 } }],
    groq: [{ reply: "g1" }, { reply: "g2" }],
  });
  assert.equal((await router.complete(req())).text, "g1");
  assert.equal(router.providerStatus().cerebras, "disabled");
  const fresh = new FakeProvider("cerebras", [{ reply: "new key works" }]);
  registry.add(fresh); // what pasting a key on the Models page does
  assert.equal(router.providerStatus().cerebras, "ok");
  assert.equal((await router.complete(req())).text, "new key works");
  assert.equal(groq.calls.length, 1);
});

test("sharedAllowance reads the wordings that name one allowance for all free models", () => {
  assert.equal(sharedAllowance("Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day"), true);
  assert.equal(sharedAllowance("Quota exceeded for metric: GenerateRequestsPerDayPerProject-FreeTier"), true);
  assert.equal(sharedAllowance("Quota exceeded for metric: GenerateRequestsPerDayPerProjectPerModel-FreeTier"), false);
  assert.equal(sharedAllowance("Rate limit reached for model x on tokens per minute (TPM): Limit 8000"), false);
});

test("an allowance shared by a provider's free models rests all of them, and the rest survives a restart", async () => {
  const ledgerFile = ledgerPath();
  const shared = { fail: { status: 429, retryAfterMs: 60 * 60_000, message: "Rate limit exceeded: free-models-per-day" } } as const;
  const a = setup([cere("a"), cere("b"), oss120], { cerebras: [shared, { reply: "must not be asked" }], groq: [{ reply: "g1" }, { reply: "g2" }] }, { ledgerFile });
  assert.equal((await a.router.complete(req())).text, "g1");
  assert.deepEqual(a.cerebras.calls.map((c) => c.model.id), ["a"], "its sibling was not asked");
  assert.equal(a.router.providerStatus().cerebras, "cooling");
  // A restart (new router, same ledger file, fresh adapters) still leaves the provider alone.
  const b = setup([cere("a"), cere("b"), oss120], { cerebras: [{ reply: "must not be asked" }], groq: [{ reply: "g2" }] }, { ledgerFile, clock: a.clock });
  assert.equal((await b.router.complete(req())).text, "g2");
  assert.equal(b.cerebras.calls.length, 0);
  // An hour on it is asked again.
  b.clock.t += 61 * MIN;
  assert.equal((await b.router.complete(req())).text, "must not be asked");
});

test("a limit on one model alone leaves the provider's other models in play", async () => {
  const { router, cerebras } = setup([cere("a"), cere("b"), oss120], {
    cerebras: [{ fail: { status: 429, retryAfterMs: 30_000, message: "Rate limit reached for model a on tokens per minute (TPM): Limit 8000" } }, { reply: "b answers" }],
    groq: [],
  });
  assert.equal((await router.complete(req())).text, "b answers");
  assert.deepEqual(cerebras.calls.map((c) => c.model.id), ["a", "b"]);
});

test("a provider that is down is not asked model by model: two models failing together rest it", async () => {
  const down = { fail: { status: 503 } } as const;
  const { router, cerebras, groq, clock } = setup([cere("a"), cere("b"), cere("c"), oss120], {
    cerebras: [down, down, { reply: "back" }],
    groq: [{ reply: "g1" }, { reply: "g2" }, { reply: "g3" }],
  });
  assert.equal((await router.complete(req())).text, "g1");
  assert.deepEqual(cerebras.calls.map((c) => c.model.id), ["a"], "after one failure its siblings wait behind the other providers");
  assert.equal((await router.complete(req())).text, "g2");
  assert.deepEqual(cerebras.calls.map((c) => c.model.id), ["a", "b"], "a second model failed: the provider rests");
  assert.equal((await router.complete(req())).text, "g3");
  assert.equal(cerebras.calls.length, 2, "its third model is not asked while the provider rests");
  assert.equal(groq.calls.length, 3);
  clock.t += 2 * MIN;
  assert.equal((await router.complete(req())).text, "back");
});

test("connection failures rest the provider longer each time in a row", async () => {
  const lost = { fail: { transport: "connection" as const } } as const;
  const { router, cerebras, clock } = setup([cere("a"), oss120], {
    cerebras: [lost, lost, { reply: "up" }],
    groq: [{ reply: "g1" }, { reply: "g2" }, { reply: "g3" }, { reply: "g4" }],
  });
  assert.equal((await router.complete(req())).text, "g1"); // rests 15 s
  clock.t += 16_000;
  assert.equal((await router.complete(req())).text, "g2"); // asked again, down again: rests 30 s
  assert.equal(cerebras.calls.length, 2);
  clock.t += 20_000;
  assert.equal((await router.complete(req())).text, "g3");
  assert.equal(cerebras.calls.length, 2, "still resting 20 s into a 30 s rest");
  clock.t += 11_000;
  assert.equal((await router.complete(req())).text, "up");
});

async function failFour(r: ReturnType<typeof setup>, over: Partial<ModelRequest> = {}) {
  for (let i = 0; i < 4; i++) {
    r.clock.t += 3 * MIN;
    await r.router.complete(req(over));
  }
}

test("a model that keeps failing goes last, and is trusted again after half an hour without tries", async () => {
  const bad = { fail: { status: 500 } } as const;
  const r = setup([oss120, qwen], { groq: [bad, { reply: "q" }, bad, { reply: "q" }, bad, { reply: "q" }, bad, { reply: "q" }, { reply: "q again" }, { reply: "o" }] });
  await failFour(r);
  assert.equal(r.router.models().find((m) => m.model === oss120.id)?.health, "unreliable");
  r.groq.calls.length = 0;
  r.clock.t += 3 * MIN;
  assert.equal((await r.router.complete(req())).text, "q again");
  assert.deepEqual(r.groq.calls.map((c) => c.model.id), [qwen.id], "the failing model is asked after the others");
  // No tries for half an hour: the record fades and the model is first again.
  r.clock.t += 31 * MIN;
  assert.equal(r.router.models().find((m) => m.model === oss120.id)?.health, undefined);
  r.groq.calls.length = 0;
  assert.equal((await r.router.complete(req())).text, "o");
  assert.deepEqual(r.groq.calls.map((c) => c.model.id), [oss120.id]);
});

test("a rate limit says nothing about a model's quality: refusals for it never put the model last", async () => {
  const limited = { fail: { status: 429, retryAfterMs: 1000, message: "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 7900, Requested 500" } } as const;
  const r = setup([oss120, qwen], { groq: [limited, { reply: "q" }, limited, { reply: "q" }, limited, { reply: "q" }, limited, { reply: "q" }, { reply: "back first" }] });
  for (let i = 0; i < 4; i++) {
    r.clock.t += 2 * MIN;
    await r.router.complete(req());
  }
  assert.equal(r.router.models().find((m) => m.model === oss120.id)?.health, undefined);
  r.clock.t += 2 * MIN;
  assert.equal((await r.router.complete(req())).text, "back first");
  assert.equal(r.groq.calls.at(-1)?.model.id, oss120.id);
});

test("a model that chats well but fails on tool calls goes last for tool requests only", async () => {
  const bad = { fail: { status: 500 } } as const;
  const r = setup([oss120, qwen], {
    groq: [
      ...Array.from({ length: 6 }, () => ({ reply: "chat ok" }) as FakeStep), // six chats answered by the first model
      bad, { reply: "q" }, bad, { reply: "q" }, bad, { reply: "q" }, bad, { reply: "q" }, // four tool requests it fails
      { reply: "tools: other model first" }, { reply: "chat: first model again" },
    ],
  });
  for (let i = 0; i < 6; i++) await r.router.complete(req());
  await failFour(r, withTools());
  r.groq.calls.length = 0;
  r.clock.t += 3 * MIN;
  await r.router.complete(req(withTools()));
  assert.equal(r.groq.calls[0]!.model.id, qwen.id, "tool requests go to the other model first");
  r.groq.calls.length = 0;
  await r.router.complete(req());
  assert.equal(r.groq.calls[0]!.model.id, oss120.id, "plain chat still goes to it first");
});

test("a model benched for hanging stays benched across a restart", async () => {
  const ledgerFile = ledgerPath();
  const hang = { delayMs: 1000, then: { reply: "late" } } as const;
  const a = setup([oss120, qwen], { groq: [hang, { reply: "q1" }, hang, { reply: "q2" }] }, { ledgerFile, timeoutMs: 20 });
  assert.equal((await a.router.complete(req())).text, "q1");
  a.clock.t += 4 * MIN; // its short rest is over
  assert.equal((await a.router.complete(req())).text, "q2"); // it hung twice in a row: benched for twenty minutes
  const b = setup([oss120, qwen], { groq: [{ reply: "q3" }] }, { ledgerFile, clock: a.clock });
  a.clock.t += 5 * MIN;
  assert.equal((await b.router.complete(req())).text, "q3");
  assert.deepEqual(b.groq.calls.map((c) => c.model.id), [qwen.id], "still benched after the restart");
});
