// Model limits as they were met on 2026-12-18..22 (ADR-0355): refusals copied from the server's and the PC's logs, answered
// here by FakeProvider or a stub fetch. No network, no real model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLedger, parseRateMessage, sharedAllowance } from "../../src/models/limits.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { freeProvider } from "../../src/models/free-providers.ts";
import { GroqProvider } from "../../src/models/providers/groq.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import type { AdapterRequest, AdapterResult, CatalogEntry, ProviderAdapter, ProviderId } from "../../src/models/types.ts";

const HOUR = 3_600_000;
const free = (provider: ProviderId, id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 8_192, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });
const OTPM = "Rate limit reached for model `qwen/qwen3.8-27b` in organization `org_x` service tier `on_demand` on output tokens per minute (OTPM): Limit 1000, Used 0, Requested 2121. Please reduce max_tokens and try again.";

/** A router over scripted models: `answer(model, req)` returns text or throws. */
function rig(entries: CatalogEntry[], answer: (model: string, req: AdapterRequest) => string, clock = { t: Date.parse("2026-12-22T05:00:00Z") }, file?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1360-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const asked: Array<{ model: string; maxTokens: number }> = [];
  const adapter = (id: ProviderId): ProviderAdapter => ({
    id,
    async complete(req): Promise<AdapterResult> {
      asked.push({ model: `${id}/${req.model.id}`, maxTokens: req.maxTokens });
      return { text: answer(`${id}/${req.model.id}`, req), model: req.model.id, stopReason: "end", tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }, native: null };
    },
  });
  const ledger = createLedger({ now: () => clock.t, ...(file ? { file } : {}) });
  const router = createRouter({
    candidates: entries, registry: createRegistry([...new Set(entries.map((e) => e.provider))].map(adapter)), ledger,
    usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0, now: () => clock.t, sleep: async (ms) => { clock.t += ms; },
  });
  return { router, ledger, asked, clock };
}
const req = (more: object = {}) => ({ system: "s", messages: [{ role: "user" as const, text: "hello" }], maxTokens: 4_096, sessionId: "s", ...more });

test("E-1361: a limit on OUTPUT tokens a minute is not read as the limit on the whole request", () => {
  const said = parseRateMessage(OTPM);
  assert.equal(said.output, true);
  assert.equal(said.meter, undefined);
  assert.equal(said.limit, 1000);
  assert.equal(parseRateMessage("on tokens per minute (TPM): Limit 8000, Used 1, Requested 2").output, undefined);
  assert.equal(parseRateMessage("on input tokens per minute (ITPM): Limit 8000, Used 1, Requested 2").meter, "tpm");
});

for (const status of [413, 429]) test(`E-1361: refused for its reply's length (HTTP ${status}), the same model is asked again at once for a shorter reply, and remembers it`, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1361-")), "limits.json");
  const answer = (_m: string, r: AdapterRequest) => { if (r.maxTokens > 1000) throw new ProviderFailure(OTPM, { status }); return "short answer"; };
  const a = rig([free("groq", "qwen/qwen3.8-27b")], answer, undefined, file);
  assert.equal((await a.router.complete(req())).text, "short answer");
  assert.deepEqual(a.asked.map((x) => x.maxTokens), [4_096, 1_000]);
  assert.equal(a.ledger.limitsOf("groq/qwen/qwen3.8-27b").tpm, undefined, "its allowance for the whole request is untouched");
  const b = rig([free("groq", "qwen/qwen3.8-27b")], answer, { t: a.clock.t + 120_000 }, file); // after a restart
  await b.router.complete(req());
  assert.deepEqual(b.asked.map((x) => x.maxTokens), [1_000], "asked right the first time");
});

test("E-1362: a model that refuses for days without one answer is asked once a day, not every hour; an answer ends it", () => {
  const clock = { t: Date.parse("2026-12-18T00:00:00Z") };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1362-")), "limits.json");
  let ledger = createLedger({ now: () => clock.t, file });
  const key = "zen/big-pickle";
  let asked = 0;
  const perDay: number[] = [];
  for (let day = 0; day < 5; day++) {
    const before = asked;
    for (let i = 0; i < 48; i++) { // a request every half hour, as on the server
      if (ledger.waitMs(key, 100) === 0) { asked += 1; ledger.begin(key, 100); ledger.limited(key, { message: "429: Free usage limit reached. Free models work in OpenCode" }); }
      clock.t += HOUR / 2;
    }
    perDay.push(asked - before);
    ledger = createLedger({ now: () => clock.t, file }); // a restart does not forget it
  }
  assert.ok(perDay[4]! <= 1, perDay.join());
  assert.ok(asked <= 22, `${asked} calls in five days (was 240)`);
  clock.t += 25 * HOUR;
  assert.equal(ledger.waitMs(key, 100), 0);
  ledger.begin(key, 100);
  ledger.settled(key, { tokens: 100 });
  ledger.begin(key, 100);
  assert.equal(ledger.limited(key, { message: "Free usage limit reached" }).hard, false, "starts from the beginning after an answer");
});

test("E-1362: a model that answered today and then used up its day is asked again soon after its reset, whenever it ran out", () => {
  const reset = Date.parse("2026-12-19T08:00:00Z");
  const key = "gemini/gemini-3.5-flash";
  const late: string[] = [];
  for (let ranOut = 2; ranOut <= 22; ranOut++) { // hours before the reset
    const clock = { t: reset - ranOut * HOUR };
    const ledger = createLedger({ now: () => clock.t });
    ledger.begin(key, 100);
    ledger.settled(key, { tokens: 100 });
    let back = 0;
    for (; clock.t < reset + 24 * HOUR && !back; clock.t += HOUR / 4) {
      if (ledger.waitMs(key, 100) > 0) continue;
      if (clock.t >= reset) back = clock.t;
      else { ledger.begin(key, 100); ledger.limited(key, { message: "429: quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier" }); }
    }
    if (!back || back - reset > 1.5 * HOUR) late.push(`${ranOut} h before: ${back ? (back - reset) / HOUR : "over 24"} h late`);
  }
  assert.deepEqual(late, []);
});

test("E-1362: a burst of refusals in a busy hour is not a dead model", () => {
  const clock = { t: Date.parse("2026-12-18T00:00:00Z") };
  const ledger = createLedger({ now: () => clock.t });
  let last = 0;
  for (let i = 0; i < 20; i++) { ledger.begin("groq/x", 10); last = ledger.limited("groq/x", { message: "on tokens per minute (TPM): Limit 8000, Used 7405, Requested 1890. Please try again in 9.71s." }).ms; clock.t += 60_000; }
  assert.equal(last, 9_710);
});

test("E-1362: OpenCode Zen's refusal is one allowance for all of its free models", async () => {
  assert.equal(sharedAllowance("429: Free usage limit reached. Free models work in OpenCode (https://opencode.ai)"), true);
  const a = rig([free("zen", "one"), free("zen", "two"), free("zen", "three"), free("kilo", "good")], (m) => { if (m.startsWith("zen")) throw new ProviderFailure("Free usage limit reached. Free models work in OpenCode", { status: 429 }); return "ok"; });
  await a.router.complete(req());
  assert.deepEqual(a.asked.map((x) => x.model), ["zen/one", "kilo/good"]);
});

test("E-1363: Pollinations' 16,000 characters and LLM7's refusal of reasoning_effort are respected up front", async () => {
  assert.ok(freeProvider("pollinations")!.requestChars < 16_000);
  const sent: Array<Record<string, unknown>> = [];
  const fetch = (async (_u: unknown, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }) as typeof globalThis.fetch;
  for (const id of ["llm7", "openrouter"] as const) {
    await new OpenAiCompatProvider({ id, baseUrl: "https://x.test/v1", fetch }).complete({ model: free(id, "gpt-oss:20b"), system: "s", messages: [{ role: "user", text: "x" }], maxTokens: 10, effort: "high", signal: AbortSignal.timeout(1000) });
  }
  assert.equal("reasoning_effort" in sent[0]!, false);
  assert.equal(sent[1]!.reasoning_effort, "high");
});

test("E-1364: what Groq read from its cache is reported as such and does not count against the day's allowance", async () => {
  const fetch = (async () => new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "openai/gpt-oss-120b", choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 5_000, completion_tokens: 20, total_tokens: 5_020, prompt_tokens_details: { cached_tokens: 3_000 } } }), { headers: { "content-type": "application/json" } })) as typeof globalThis.fetch;
  const groq = new GroqProvider({ apiKey: "gsk_test_not_real", timeoutMs: 1000, fetch });
  const r = await groq.complete({ model: free("groq", "openai/gpt-oss-120b"), system: "s", messages: [{ role: "user", text: "x" }], maxTokens: 10, signal: AbortSignal.timeout(1000) });
  assert.deepEqual(r.tokens, { input: 2_000, output: 20, cacheRead: 3_000, cacheWrite: 0 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1364-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const ledger = createLedger({});
  await createRouter({ candidates: [free("groq", "openai/gpt-oss-120b")], registry: createRegistry([groq]), ledger, usage: createUsageTracker({ file: path.join(dir, "u.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 }).complete(req());
  assert.equal(ledger.snapshot()[0]!.day.tokens, 2_020);
});

test("E-1365: background work leaves half of a small daily allowance to Michael's own messages, and still uses it when nothing else answers", async () => {
  const strong = free("gemini", "gemini-3.5-flash"), plenty = free("kilo", "stealth/glyph-cluster");
  let kiloUp = true;
  const a = rig([strong, plenty], (m) => { if (m.startsWith("kilo") && !kiloUp) throw new ProviderFailure("no", { status: 503 }); return m; });
  a.ledger.limited("gemini/gemini-3.5-flash", { message: "GenerateRequestsPerDayPerProjectPerModel-FreeTier limit: 20", retryAfterMs: 1 });
  a.clock.t += HOUR;
  const run = async (n: number, more: object) => { let strongAnswers = 0; for (let i = 0; i < n; i++) { if ((await a.router.complete(req({ effort: "high", ...more }))).provider === "gemini") strongAnswers += 1; a.clock.t += 60_000; } return strongAnswers; };
  assert.equal(await run(30, { background: true }), 10, "half of the 20 a day");
  assert.ok(await run(5, {}) === 5, "Michael's own messages still get the strong model");
  kiloUp = false;
  assert.equal(await run(1, { background: true }), 1, "never a failure while an allowance is left");
});

test("E-1365: OpenRouter's 50 a day is counted over all its models", async () => {
  const a = rig([free("openrouter", "a:free"), free("openrouter", "b:free"), free("kilo", "k")], (m) => m);
  let used = 0;
  for (let i = 0; i < 60; i++) { if ((await a.router.complete(req({ background: true }))).provider === "openrouter") used += 1; a.clock.t += 60_000; }
  assert.equal(used, 25);
});
