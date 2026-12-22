// Stress test of the free-model fallback (ISSUES E-60 to E-65): answers no adapter foresaw, a gateway's errors said
// with HTTP 200, "Retry-After: 0", a busy server's own Retry-After, connections that never reached the provider, a
// stalled connection, and a seeded run of every kind of failure at once. All offline: FakeProvider, stub `fetch`
// and scripted adapters; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findModel } from "../../src/models/catalog.ts";
import { ModelError, ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, CatalogEntry, ModelRequest, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const oss120 = findModel("groq", "openai/gpt-oss-120b")!;
const on = (provider: ProviderId, id: string): CatalogEntry => ({ ...oss120, provider, id });
const MIN = 60_000;
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100, sessionId: "s", ...over });

function setup(candidates: CatalogEntry[], adapters: ProviderAdapter[], o: { timeoutMs?: number; maxWaitMs?: number; retries?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-stress-"));
  const clock = { t: new Date(2026, 11, 1, 12).getTime() };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const ledger = createLedger({ now: () => clock.t });
  const router = createRouter({
    candidates, usage, logger, now: () => clock.t, timeoutMs: o.timeoutMs ?? 1000, dailyBudgetUsd: 0, ledger,
    registry: createRegistry(adapters), maxRateLimitWaitMs: o.maxWaitMs ?? 0, retry: { attempts: o.retries ?? 0, delayMs: 0 },
    sleep: async (ms) => void (clock.t += ms),
  });
  return { router, clock, ledger };
}

const replies = (id: ProviderId, n = 30) => new FakeProvider(id, Array.from({ length: n }, (_, i): FakeStep => ({ reply: `${id}-${i}` })));
/** An OpenAI-compatible endpoint on a stub `fetch`; `calls.n` counts requests. */
function endpoint(id: ProviderId, answer: () => Response | Promise<Response>) {
  const calls = { n: 0 };
  const adapter = new OpenAiCompatProvider({ id, baseUrl: "https://stub.invalid/v1", fetch: (async () => (calls.n++, answer())) as typeof globalThis.fetch });
  return { adapter, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

// ---------- E-60: an answer nobody foresaw goes to the next model ----------

test("E-60 an HTTP status nobody foresaw (451, 405, 418, 425) from one model: the next model answers", async () => {
  for (const status of [451, 405, 406, 418, 423, 425]) {
    const { router } = setup([on("cerebras", "a"), oss120], [new FakeProvider("cerebras", [{ fail: { status } }]), replies("groq")]);
    const r = await router.complete(req());
    assert.equal(r.text, "groq-0", `status ${status}`);
    assert.equal(r.attempts[0]?.errorKind, "UNKNOWN");
  }
});

test("E-60 the model that answered strangely sits out a minute, then is asked again", async () => {
  const cerebras = new FakeProvider("cerebras", [{ fail: { status: 451 } }, { reply: "back" }]);
  const { router, clock } = setup([on("cerebras", "a"), oss120], [cerebras, replies("groq")]);
  await router.complete(req());
  clock.t += 10_000;
  assert.equal((await router.complete(req())).text, "groq-1");
  assert.equal(cerebras.calls.length, 1, "not asked again within the minute");
  clock.t += MIN;
  assert.equal((await router.complete(req())).text, "back");
});

test("E-60 when every model answers strangely the task fails as 'all providers failed', each attempt listed", async () => {
  const { router } = setup([on("cerebras", "a"), oss120], [new FakeProvider("cerebras", [{ fail: { status: 451 } }]), new FakeProvider("groq", [{ crash: "boom" }])]);
  const e = await router.complete(req()).then(() => undefined, (x: unknown) => x);
  assert.ok(e instanceof ModelError);
  assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
  assert.deepEqual(e.attempts.map((a) => a.errorKind), ["UNKNOWN", "UNKNOWN"]);
});

test("E-60 410 Gone retires that model like a 404: its provider's other models go on", async () => {
  const cerebras = new FakeProvider("cerebras", [{ fail: { status: 410 } }, { reply: "b1" }, { reply: "b2" }]);
  const { router, clock } = setup([on("cerebras", "a"), on("cerebras", "b")], [cerebras]);
  assert.equal((await router.complete(req())).text, "b1");
  clock.t += 2 * 60 * MIN;
  assert.equal((await router.complete(req())).text, "b2");
  assert.equal(router.models().find((m) => m.model === "a")?.state, "off");
});

test("E-60 a reply that breaks off while its body arrives is a failed connection: the next model answers", async () => {
  const broken = { ok: true, status: 200, headers: new Headers(), text: async () => { throw new TypeError("terminated"); } } as unknown as Response;
  const { adapter } = endpoint("cerebras", () => broken);
  const { router } = setup([on("cerebras", "a"), oss120], [adapter, replies("groq")]);
  const r = await router.complete(req());
  assert.equal(r.text, "groq-0");
  assert.equal(r.attempts[0]?.errorKind, "NETWORK");
});

// ---------- E-62: HTTP 200 that is not an answer ----------

test("E-62 a 200 with no answer in it (a proxy's HTML page, {}, no choices, null) is a server failure, not an empty reply", async () => {
  for (const body of ["<html>Bad gateway</html>", "{}", '{"choices":[]}', "null", ""]) {
    const { adapter } = endpoint("cerebras", () => new Response(body, { status: 200 }));
    const { router } = setup([on("cerebras", "a"), oss120], [adapter, replies("groq")]);
    const r = await router.complete(req());
    assert.equal(r.provider, "groq", JSON.stringify(body));
    assert.equal(r.attempts[0]?.errorKind, "SERVER", JSON.stringify(body));
  }
});

test("E-62 a gateway's error said with HTTP 200 keeps its own code: 429 is a rate limit that rests the provider's free models", async () => {
  const { adapter, calls } = endpoint("openrouter", () => json({ error: { code: 429, message: "Rate limit exceeded: free-models-per-day" } }));
  const { router } = setup([on("openrouter", "a:free"), on("openrouter", "b:free"), oss120], [adapter, replies("groq")]);
  const r = await router.complete(req());
  assert.equal(r.text, "groq-0");
  assert.equal(r.attempts[0]?.errorKind, "RATE_LIMIT");
  assert.equal(calls.n, 1, "the sibling shares the allowance and is not asked");
  await router.complete(req());
  assert.equal(calls.n, 1, "and the model is not asked again by the next request");
});

test("E-62 two models' upstream failures said with HTTP 200 (code 502) do not read as 'the request is at fault'", async () => {
  // Before: both were a 400 in the same words, so the router gave the request up as broken and no other model was asked.
  const { adapter } = endpoint("openrouter", () => json({ error: { code: 502, message: "Provider returned error" } }));
  const { router } = setup([on("openrouter", "a:free"), on("openrouter", "b:free"), oss120], [adapter, replies("groq")]);
  const r = await router.complete(req());
  assert.equal(r.text, "groq-0");
  assert.equal(r.attempts[0]?.errorKind, "SERVER");
});

test("E-62 an error on the choice (finish_reason error) is the upstream's failure; a code 402 in a 200 is billing", async () => {
  const onChoice = endpoint("openrouter", () => json({ choices: [{ finish_reason: "error", error: { code: 502, message: "upstream died" }, message: { content: "" } }] }));
  const a = setup([on("openrouter", "a:free"), oss120], [onChoice.adapter, replies("groq")]);
  assert.equal((await a.router.complete(req())).attempts[0]?.errorKind, "SERVER");
  const bare = endpoint("openrouter", () => json({ choices: [{ finish_reason: "error", message: { content: "" } }] }));
  const b = setup([on("openrouter", "a:free"), oss120], [bare.adapter, replies("groq")]);
  assert.equal((await b.router.complete(req())).attempts[0]?.errorKind, "SERVER");
  const paid = endpoint("openrouter", () => json({ error: { code: 402, message: "This request requires more credits" } }));
  const c = setup([on("openrouter", "a:free"), oss120], [paid.adapter, replies("groq")]);
  assert.equal((await c.router.complete(req())).attempts[0]?.errorKind, "BILLING");
});

test("E-62 a 200 error without a usable code stays a refused request, and a real answer is untouched", async () => {
  const { adapter } = endpoint("cerebras", () => json({ error: { message: "messages[3] is malformed", code: "invalid_request_error" } }));
  const { router } = setup([on("cerebras", "a"), oss120], [adapter, replies("groq")]);
  assert.equal((await router.complete(req())).attempts[0]?.errorKind, "BAD_REQUEST");
  const fine = endpoint("cerebras", () => json({ model: "a", choices: [{ finish_reason: "stop", message: { content: "hello" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
  const ok = setup([on("cerebras", "a")], [fine.adapter]);
  assert.equal((await ok.router.complete(req())).text, "hello");
});

// ---------- E-61: Retry-After: 0 ----------

test("E-61 'Retry-After: 0' on a 429 is no word at all: the model backs off instead of being asked by every request", async () => {
  const { adapter, calls } = endpoint("cerebras", () => json({ error: { message: "slow down" } }, 429, { "retry-after": "0" }));
  const { router, clock } = setup([on("cerebras", "a"), oss120], [adapter, replies("groq")]);
  for (let i = 0; i < 5; i++) {
    assert.equal((await router.complete(req())).provider, "groq");
    clock.t += 1000;
  }
  assert.equal(calls.n, 1, "asked once in five seconds, not five times");
  const ledger = createLedger({ now: () => 1_000_000 });
  ledger.begin("m", 10);
  assert.deepEqual(ledger.limited("m", { retryAfterMs: 0 }), { ms: 30_000, hard: false, window: "minute" });
  assert.equal(ledger.limited("m", { retryAfterMs: 2_000 }).ms, 2_000, "a real wait is still the provider's word");
});

// ---------- E-63: a busy server's own Retry-After ----------

test("E-63 a 503 with Retry-After is kept: the model is not asked again until then (at most 15 minutes)", async () => {
  const { adapter, calls } = endpoint("cerebras", () => new Response("busy", { status: 503, headers: { "retry-after": "600" } }));
  const { router, clock } = setup([on("cerebras", "a"), oss120], [adapter, replies("groq")]);
  for (let i = 0; i < 9; i++) {
    await router.complete(req());
    clock.t += MIN;
  }
  assert.equal(calls.n, 1, "nine minutes: still resting");
  clock.t += 2 * MIN;
  await router.complete(req());
  assert.equal(calls.n, 2, "asked again after its ten minutes");
});

test("E-63 a nonsense Retry-After on a 503 is capped at 15 minutes, and one alone is not retried at once", async () => {
  const { adapter, calls } = endpoint("cerebras", () => new Response("busy", { status: 503, headers: { "retry-after": "86400" } }));
  const { router, clock } = setup([on("cerebras", "a")], [adapter], { retries: 1 });
  await assert.rejects(router.complete(req()), /All model providers failed/);
  assert.equal(calls.n, 1, "the provider said when: no second try a moment later");
  clock.t += 16 * MIN;
  await assert.rejects(router.complete(req()));
  assert.equal(calls.n, 2);
});

// ---------- E-64: a connection that never reached the provider ----------

test("E-64 failed connections use none of a model's daily allowance", async () => {
  const steps: FakeStep[] = [...Array.from({ length: 3 }, (): FakeStep => ({ fail: { transport: "connection" } })), { reply: "up", rate: { limits: { rpd: 3 } } }, { reply: "again" }];
  const { router, clock, ledger } = setup([on("cerebras", "a")], [new FakeProvider("cerebras", steps)]);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(router.complete(req()));
    clock.t += 10 * MIN;
  }
  assert.equal(ledger.snapshot().find((s) => s.key === "cerebras/a")?.day.requests, 0);
  assert.equal((await router.complete(req())).text, "up"); // and learns: 3 requests a day
  clock.t += MIN;
  // Before: the three failed connections counted, so the model was "out for the day" after its first real answer.
  assert.equal((await router.complete(req())).text, "again");
});

// ---------- E-65: a stalled connection ----------

test("E-65 models of three providers timing out together is a stalled connection: nobody is benched for it", async () => {
  const hang = (id: ProviderId) => new FakeProvider(id, [
    { delayMs: 500, then: { reply: "late" } }, { delayMs: 500, then: { reply: "late" } }, { reply: `${id} back` },
  ]);
  const { router, clock } = setup([on("cerebras", "a"), oss120, on("mistral", "m")], [hang("cerebras"), hang("groq"), hang("mistral")], { timeoutMs: 25 });
  await assert.rejects(router.complete(req()), /All model providers failed/);
  clock.t += 4 * MIN; // the short rest after a timeout is over
  await assert.rejects(router.complete(req()), /All model providers failed/); // each model's second timeout in a row
  clock.t += 4 * MIN; // the connection is back
  // Before: every model was on the bench for 20 minutes (then 2 hours, then 6), kept across restarts.
  assert.equal((await router.complete(req())).text, "cerebras back");
  assert.ok(router.models().every((m) => m.state === "ready" || m.readyInMs < 4 * MIN));
});

test("E-65 one model hanging while another provider answers is still benched", async () => {
  const cerebras = new FakeProvider("cerebras", [{ delayMs: 500, then: { reply: "late" } }, { delayMs: 500, then: { reply: "late" } }, { reply: "unused" }]);
  const { router, clock } = setup([on("cerebras", "a"), oss120], [cerebras, replies("groq")], { timeoutMs: 25 });
  assert.equal((await router.complete(req())).provider, "groq");
  clock.t += 4 * MIN;
  assert.equal((await router.complete(req())).provider, "groq");
  clock.t += 10 * MIN; // benched for 20 minutes after its second timeout in a row
  assert.equal((await router.complete(req())).provider, "groq");
  assert.equal(cerebras.calls.length, 2);
});

// ---------- every kind of failure at once ----------

/** A small seeded generator (mulberry32), so a failure can be replayed from its seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FAULTS: Array<(n: number) => AdapterResult | Error> = [
  () => new ProviderFailure("rate limited", { status: 429, retryAfterMs: 0 }),
  () => new ProviderFailure("Rate limit reached on requests per minute (RPM): Limit 30. Please try again in 2s.", { status: 429 }),
  () => new ProviderFailure("Rate limit exceeded: free-models-per-day", { status: 429, retryAfterMs: 20_000 }),
  () => new ProviderFailure("internal error", { status: 500 }),
  () => new ProviderFailure("busy", { status: 503, retryAfterMs: 30_000 }),
  () => new ProviderFailure("overloaded", { status: 529 }),
  () => new ProviderFailure("bad key", { status: 401 }),
  () => new ProviderFailure("forbidden", { status: 403 }),
  () => new ProviderFailure("no such model", { status: 404 }),
  () => new ProviderFailure("gone", { status: 410 }),
  () => new ProviderFailure("unavailable for legal reasons", { status: 451 }),
  () => new ProviderFailure("teapot", { status: 418 }),
  (n) => new ProviderFailure(`refused in its own words ${n}`, { status: 400 }),
  () => new ProviderFailure("Request too large", { status: 413 }),
  () => new ProviderFailure("payment required", { status: 402 }),
  () => new ProviderFailure("fetch failed", { transport: "connection" }),
  () => new ProviderFailure("timed out", { transport: "timeout" }),
  () => new ProviderFailure("malformed tool call", { status: 400, badOutput: true }),
  () => new TypeError("cannot read properties of undefined"),
  () => ({ text: "", model: "x", stopReason: "end", tokens: { input: 5, output: 0, cacheRead: 0, cacheWrite: 0 }, native: null }),
  () => ({ text: "", model: "x", stopReason: "max_tokens", tokens: { input: 5, output: 9, cacheRead: 0, cacheWrite: 0 }, native: null }),
];

test("stress: 400 requests against providers failing in every way, with one healthy model last: every request is answered", async () => {
  for (const seed of [1, 7, 20261204]) {
    const random = rng(seed);
    let n = 0;
    const calls = { flaky: 0, healthy: 0 };
    const flaky = (id: ProviderId): ProviderAdapter => ({
      id,
      async complete(r: AdapterRequest): Promise<AdapterResult> {
        calls.flaky += 1;
        if (random() < 0.15) return { text: `${id} ok`, model: r.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
        const out = FAULTS[Math.floor(random() * FAULTS.length)]!(++n);
        if (out instanceof Error) throw out;
        return out;
      },
    });
    const healthy: ProviderAdapter = {
      id: "ovh",
      async complete(r: AdapterRequest): Promise<AdapterResult> {
        calls.healthy += 1;
        return { text: "healthy", model: r.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
      },
    };
    const candidates = [
      on("cerebras", "c1"), on("cerebras", "c2"), on("cerebras", "c3"), oss120, on("groq", "g2"),
      on("openrouter", "o1:free"), on("openrouter", "o2:free"), on("mistral", "m1"), on("ovh", "healthy"),
    ];
    const { router, clock } = setup(candidates, [flaky("cerebras"), flaky("groq"), flaky("openrouter"), flaky("mistral"), healthy], { maxWaitMs: 3 * MIN, retries: 1 });
    const REQUESTS = 400;
    for (let i = 0; i < REQUESTS; i++) {
      const before = calls.flaky + calls.healthy;
      const tools = random() < 0.5 ? { tools: [{ name: "t", description: "a tool", inputSchema: { type: "object", properties: {} } }] } : {};
      const r = await router.complete(req(tools)).catch((e: unknown) => e);
      assert.ok(!(r instanceof Error), `seed ${seed}, request ${i}: ${r instanceof Error ? `${(r as ModelError).kind} ${r.message}` : ""}`);
      // (A plain completion's empty answer is left as it is by design, E-42; with tools it must never be handed on.)
      if ("tools" in tools) assert.ok((r as { text: string }).text.length > 0, `seed ${seed}, request ${i}: an empty answer was handed on`);
      // Never more than each model once, plus one retry for each: a failing provider is not hammered.
      assert.ok(calls.flaky + calls.healthy - before <= candidates.length * 2, `seed ${seed}, request ${i}: ${calls.flaky + calls.healthy - before} calls`);
      clock.t += Math.floor(random() * 90_000);
    }
    // Failing models rest: far fewer calls than "every model, every request".
    assert.ok(calls.flaky < REQUESTS * 4, `seed ${seed}: ${calls.flaky} calls to failing providers`);
  }
});

// ---------- E-1288: a gateway's stock words for any failure are not proof that the request is at fault ----------

const gatewayRefusal = (raw?: string) => json({ error: { message: "Provider returned error", code: 400, ...(raw ? { metadata: { raw, provider_name: "Host" } } : {}) } }, 400);

test("E-1288 two models behind one gateway refusing with 'Provider returned error': the next model still answers", async () => {
  const gate = endpoint("openrouter", () => gatewayRefusal());
  const { router } = setup([on("openrouter", "maker-a/x:free"), on("openrouter", "maker-b/y:free"), oss120], [gate.adapter, replies("groq")]);
  assert.equal((await router.complete(req())).text, "groq-0");
  assert.equal(gate.calls.n, 2);
});

test("E-1288 two models of one maker refusing alike share a backend: another maker's model is still asked", async () => {
  const gate = endpoint("openrouter", () => json({ error: { message: "tools is required", code: 400 } }, 400));
  const { router } = setup([on("openrouter", "maker/x:free"), on("openrouter", "maker/y:free"), oss120], [gate.adapter, replies("groq")]);
  assert.equal((await router.complete(req())).text, "groq-0");
});

test("E-1288 the reason the model's own host gave is kept, and the same reason twice still means the request is at fault", async () => {
  const gate = endpoint("openrouter", () => gatewayRefusal(JSON.stringify({ error: { message: "messages[3]: tool result without a tool call" } })));
  const { router } = setup([on("openrouter", "maker-a/x:free"), on("openrouter", "maker-b/y:free"), oss120], [gate.adapter, replies("groq")]);
  await assert.rejects(router.complete(req()), (e) => e instanceof ModelError && e.kind === "BAD_REQUEST" && /tool result without a tool call/.test(e.message));
  const long = endpoint("openrouter", () => gatewayRefusal("This model's maximum context length is 8192 tokens. However, you requested 9000 tokens"));
  const r = await setup([on("openrouter", "maker-a/x:free"), oss120], [long.adapter, replies("groq")]).router.complete(req());
  assert.equal(r.attempts[0]?.errorKind, "TOO_LARGE");
});
