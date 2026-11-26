// Routing fixes from the Nov 25 audit: Groq sizing, poisoned tool-call history, non-chat models, slow models,
// small output caps on reasoning models, and an out-of-credit Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { ModelError } from "../../src/models/errors.ts";
import { parseToolArgs, toolArguments } from "../../src/models/providers/tool-args.ts";
import { toWire } from "../../src/models/providers/openai-compat.ts";
import { freeProvider, pickModels } from "../../src/models/free-providers.ts";
import { findModel } from "../../src/models/catalog.ts";
import type { CatalogEntry, ModelRequest, ProviderId } from "../../src/models/types.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-routing-"));
const free = (provider: ProviderId, id: string, maxOutputTokens = 8192): CatalogEntry => ({ provider, id, maxOutputTokens, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "free tier" });
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ system: "sys", messages: [{ role: "user", text: "hi" }], maxTokens: 600, sessionId: "s", ...over });

function make(scripts: Partial<Record<ProviderId, FakeStep[]>>, candidates: CatalogEntry[], o: { dir?: string; quickTimeoutMs?: number; timeoutMs?: number; clock?: { t: number } } = {}) {
  const dir = o.dir ?? tmp();
  const clock = o.clock ?? { t: Date.UTC(2026, 10, 25, 12) };
  const logFile = path.join(dir, "log.jsonl");
  const logger = createLogger({ file: logFile, level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const fakes = Object.fromEntries(Object.entries(scripts).map(([id, steps]) => [id, new FakeProvider(id as ProviderId, steps!)])) as Record<string, FakeProvider>;
  const ledger = createLedger({ file: path.join(dir, "model-limits.json"), now: () => clock.t });
  const router = createRouter({
    candidates, usage, logger, ledger, now: () => clock.t, timeoutMs: o.timeoutMs ?? 1000, dailyBudgetUsd: 5, registry: createRegistry(Object.values(fakes)),
    ...(o.quickTimeoutMs ? { quickTimeoutMs: o.quickTimeoutMs } : {}),
  });
  const events = () => fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { event?: string; msg?: string }) : [];
  return { router, fakes, ledger, clock, dir, events };
}

test("tool arguments: lenient JSON is repaired, and what goes on the wire is always a JSON object", () => {
  assert.deepEqual(parseToolArgs('{"a": 1,}'), { a: 1 });
  assert.deepEqual(parseToolArgs('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(parseToolArgs(JSON.stringify(JSON.stringify({ cmd: "ls" }))), { cmd: "ls" });
  assert.deepEqual(parseToolArgs('{"script": "line1\nline2"}'), { script: "line1\nline2" });
  assert.deepEqual(parseToolArgs(""), {});
  assert.equal(parseToolArgs('{"a": "unterminated'), '{"a": "unterminated'); // still broken: the raw text, for the tool layer
  assert.equal(toolArguments({ a: 1 }), '{"a":1}');
  assert.equal(toolArguments(undefined), "{}");
  assert.equal(toolArguments('{"a":1,}'), '{"a":1}');
  const broken = JSON.parse(toolArguments('{"cmd": "echo "hi""}')) as Record<string, unknown>;
  assert.equal(typeof broken._invalid_arguments, "string");
  assert.ok(JSON.parse(toolArguments([1, 2])) && !Array.isArray(JSON.parse(toolArguments([1, 2]))));
  const wire = toWire("s", [{ role: "assistant", text: "", toolCalls: [{ id: "c1", name: "server_shell", input: '{"command": "ls" "x"}' }] }, { role: "tool", text: "err", toolCallId: "c1" }]);
  const args = wire[1]!.tool_calls![0]!.function.arguments;
  const parsed = JSON.parse(args) as unknown;
  assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed));
});

test("Groq: a request whose fixed part is over the model's allowance is skipped up front, and a 413 teaches the limit", async () => {
  const g = free("groq", "openai/gpt-oss-120b");
  const n = free("nvidia", "big");
  const big = { system: "s".repeat(30_000) }; // a prompt no fitting can shrink
  const { router, fakes, ledger } = make({
    groq: [{ fail: { status: 413, message: "Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 12304, please reduce your message size" } }],
    nvidia: [{ reply: "n1" }, { reply: "n2" }],
  }, [g, n]);
  const r1 = await router.complete(req(big));
  assert.equal(r1.text, "n1");
  assert.equal(ledger.limitsOf("groq/openai/gpt-oss-120b").tpm, 8000);
  // The next big turn never reaches Groq: it is skipped as larger than its allowance, with no cooldown of its own.
  const r2 = await router.complete(req(big));
  assert.equal(r2.text, "n2");
  assert.equal(fakes.groq!.calls.length, 1);
  assert.match(r2.attempts[0]!.detail ?? "", /larger than this model's allowance/);
  // A 413 is not unreliability: the model is still ready for a small request.
  assert.equal(router.models().find((m) => m.provider === "groq")!.state, "ready");
});

test("ledger: the old 4,000-char ceilings are ignored at load, a 413 never cuts below the fixed size, and a bigger success lifts it", () => {
  const dir = tmp();
  const file = path.join(dir, "model-limits.json");
  fs.writeFileSync(file, JSON.stringify({ version: 1, models: { "groq/a": { limits: {}, charsPerToken: 2.7, maxChars: 4000, day: {}, restUntil: 0, calls: 1, refusals: 0 } } }));
  const ledger = createLedger({ file });
  assert.equal(ledger.budgetChars("groq/a"), undefined);
  ledger.tooLarge("groq/a", 10_000, { floor: 9_500 });
  assert.equal(ledger.budgetChars("groq/a"), 9_500);
  ledger.begin("groq/a", 100);
  ledger.settled("groq/a", { tokens: 100, chars: 12_000 });
  assert.equal(ledger.budgetChars("groq/a"), undefined);
});

test("the same 400 from two models in one request is the request's fault: it is thrown, and nobody is benched", async () => {
  const msg = (m: string) => `Validation: messages[85].tool_calls[0].function.arguments must be a valid JSON object string (model ${m})`;
  const a = free("nvidia", "m-a");
  const b = free("nvidia", "m-b");
  const c = free("nvidia", "m-c");
  const { router, fakes } = make({ nvidia: [{ fail: { status: 400, message: msg("m-a") } }, { fail: { status: 400, message: msg("m-b") } }, { reply: "fine" }] }, [a, b, c]);
  const e = await router.complete(req()).then(() => undefined, (x: unknown) => x);
  assert.ok(e instanceof ModelError && e.kind === "BAD_REQUEST");
  assert.equal(fakes.nvidia!.calls.length, 2); // stopped instead of going down the whole list
  assert.deepEqual(router.models().map((m) => m.state), ["ready", "ready", "ready"]);
  assert.equal((await router.complete(req())).text, "fine");
});

test("non-chat NVIDIA models are never chosen, and NVIDIA joins with about a dozen models", () => {
  const nv = freeProvider("nvidia")!;
  assert.ok(nv.count >= 8 && nv.count <= 12);
  const junk = ["fastino/gliner2-pii", "nvidia/nemotron-3.5-content-safety", "nvidia/nvclip", "nvidia/ising-calibration-1.5-31b", "bigcode/starcoder2-15b", "nvidia/riva-translate-4b-instruct-v2", "nvidia/cosmos-reason2-8b", "nvidia/llama-nemoretriever-v2", "x/model-base"];
  assert.deepEqual(pickModels(nv, [...junk, "meta/llama-3.3-70b-instruct"], 5), ["meta/llama-3.3-70b-instruct"]);
  assert.equal(pickModels(freeProvider("ovh")!, ["Olala-v1.0-summarise", "gpt-oss-120b"], 5).join(), "gpt-oss-120b");
});

test("a model its provider does not serve (404) stays off after a restart", async () => {
  const dir = tmp();
  const gone = free("nvidia", "gone");
  const ok = free("nvidia", "ok");
  const first = make({ nvidia: [{ fail: { status: 404, message: "Function not found" } }, { reply: "a" }] }, [gone, ok], { dir });
  assert.equal((await first.router.complete(req())).text, "a");
  const second = make({ nvidia: [{ reply: "b" }] }, [gone, ok], { dir, clock: first.clock });
  const r = await second.router.complete(req());
  assert.equal(second.fakes.nvidia!.calls[0]!.model.id, "ok");
  assert.match(r.attempts[0]!.detail ?? "", /disabled after CONFIG/);
  first.clock.t += 8 * 86_400_000; // a week later it is looked at again
  const third = make({ nvidia: [{ reply: "c" }] }, [gone, ok], { dir, clock: first.clock });
  await third.router.complete(req());
  assert.equal(third.fakes.nvidia!.calls[0]!.model.id, "gone");
});

test("a model that timed out on 2 of its last tries goes to the back for every request, and big prompts get more time", async () => {
  const slowM = free("nvidia", "slow");
  const fast = free("nvidia", "fast");
  const { router, fakes, clock } = make({
    nvidia: [{ delayMs: 300, then: { reply: "late" } }, { reply: "f1" }, { delayMs: 300, then: { reply: "late" } }, { reply: "f2" }, { reply: "f3" }],
  }, [slowM, fast], { quickTimeoutMs: 30, timeoutMs: 2000 });
  assert.equal((await router.complete(req())).text, "f1");
  clock.t += 200_000; // past its rest after the hang
  assert.equal((await router.complete(req())).text, "f2");
  clock.t += 200_000;
  assert.equal((await router.complete(req())).text, "f3");
  assert.deepEqual(fakes.nvidia!.calls.map((c) => c.model.id), ["slow", "fast", "slow", "fast", "fast"]);
  // About 40k tokens of prompt: the short limit grows, so a model reading it is not cut off at 30 ms.
  const big = make({ nvidia: [{ delayMs: 150, then: { reply: "read it all" } }, { reply: "unused" }] }, [free("nvidia", "x"), free("nvidia", "y")], { quickTimeoutMs: 30, timeoutMs: 5000 });
  assert.equal((await big.router.complete(req({ system: "s".repeat(140_000) }))).text, "read it all");
});

test("free models get room to think: a small cap is raised, and a reply cut off before any text moves to the next model", async () => {
  const a = free("nvidia", "thinker");
  const b = free("nvidia", "other");
  const { router, fakes } = make({ nvidia: [{ reply: "", stopReason: "max_tokens" }, { reply: "a real answer" }] }, [a, b]);
  const r = await router.complete(req({ maxTokens: 600 }));
  assert.equal(r.text, "a real answer");
  assert.equal(fakes.nvidia!.calls[0]!.maxTokens, 4096);
  assert.match(fakes.nvidia!.calls[0]!.system, /within about 600 tokens/);
  assert.equal(r.attempts[0]!.errorKind, "BAD_OUTPUT");
  assert.deepEqual(router.models().map((m) => m.state), ["ready", "ready"]); // nobody benched
  // The only model: its cut-off reply is still given back rather than an error.
  const only = make({ nvidia: [{ reply: "", stopReason: "max_tokens" }] }, [a]);
  const r2 = await only.router.complete(req());
  assert.equal(r2.stopReason, "max_tokens");
  assert.equal(only.fakes.nvidia!.calls.length, 1);
});

test("an out-of-credit Claude is kept out across restarts, and skipping it is not logged as a fallback", async () => {
  const dir = tmp();
  const opus = findModel("anthropic", "claude-opus-5-5")!;
  const g = free("groq", "openai/gpt-oss-120b");
  const first = make({ anthropic: [{ fail: { status: 402, message: "Your credit balance is too low" } }], groq: [{ reply: "g1" }] }, [opus, g], { dir });
  assert.equal((await first.router.complete(req())).text, "g1");
  const fallbacks = () => first.events().filter((e) => JSON.stringify(e).includes("model_fallback")).length;
  assert.equal(fallbacks(), 1); // a real failure is a fallback
  const second = make({ anthropic: [{ reply: "unused" }], groq: [{ reply: "g2" }] }, [opus, g], { dir, clock: first.clock });
  const r = await second.router.complete(req());
  assert.equal(r.text, "g2");
  assert.equal(second.fakes.anthropic!.calls.length, 0);
  assert.match(r.attempts[0]!.detail ?? "", /out of credit/);
  assert.equal(fallbacks(), 1); // passing over an empty account is not
  // A request for Claude alone still asks it (the "ask Claude" tool), and an answer lifts the hold.
  const probe = await second.router.complete(req({ onlyProvider: "anthropic" }));
  assert.equal(probe.text, "unused");
});

test("Groq alone: a 413 that teaches the limit is followed by the same request fitted smaller, not a failure", async () => {
  const g = free("groq", "m");
  const { router, fakes } = make({
    groq: [{ fail: { status: 413, message: "Request too large for model `m` on tokens per minute (TPM): Limit 8000, Requested 12304" } }, { reply: "ok" }],
  }, [g]);
  const messages: ModelRequest["messages"] = [];
  for (let i = 0; i < 20; i++) messages.push({ role: "user", text: "u".repeat(1000) }, { role: "assistant", text: "a".repeat(1000) });
  messages.push({ role: "user", text: "now" });
  const r = await router.complete(req({ messages }));
  assert.equal(r.text, "ok");
  assert.equal(fakes.groq!.calls.length, 2);
  assert.ok((fakes.groq!.calls[1]!.budgetChars ?? Infinity) < 40_000, "the second request is fitted to the learned allowance");
});
