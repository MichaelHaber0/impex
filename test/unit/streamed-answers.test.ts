// E-1464, ADR-0370: a free model that is writing its answer is not thrown away at the 20-second limit. The answer comes in
// pieces (server-sent events); each real piece is a sign of life, and only silence, or a very long answer, ends the attempt.
// In one live run of 20 everyday jobs (2026-12-22) 37 waits of 20 s ended that way, most of them on models that were writing.
// All offline: a stub fetch whose body is cut at odd places, and a router on a mocked clock.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { freeAdapter } from "../../src/app.ts";
import { ModelError, ProviderFailure } from "../../src/models/errors.ts";
import { FREE_PROVIDERS } from "../../src/models/free-providers.ts";
import { createLedger } from "../../src/models/limits.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import type { AdapterRequest, AdapterResult, CatalogEntry, ModelRequest, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";

const free = (provider: ProviderId, id: string, timeoutMs?: number): CatalogEntry => ({ provider, id, maxOutputTokens: 8192, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "free tier", ...(timeoutMs ? { timeoutMs } : {}) });

// ---------------------------------------------------------------- the adapter

const sse = (...chunks: unknown[]) => chunks.map((c) => (typeof c === "string" ? `${c}\n\n` : `data: ${JSON.stringify(c)}\n\n`)).join("");
const delta = (d: Record<string, unknown>, finish: string | null = null) => ({ id: "x", model: "served/model", choices: [{ index: 0, delta: d, finish_reason: finish }] });
const DONE = "data: [DONE]";

/** A body that arrives in pieces of `size` bytes, whatever they cut through. */
function body(text: string, size: number, end?: Error): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at < bytes.length) c.enqueue(bytes.slice(at, (at += size)));
      else if (end) c.error(end);
      else c.close();
    },
  });
}
const streamed = (text: string, size = 7, end?: Error) => new Response(body(text, size, end), { headers: { "content-type": "text/event-stream; charset=utf-8" } });

function adapter(answers: Array<() => Response>, stream = true) {
  const sent: Array<Record<string, unknown>> = [];
  const fetch = (async (_u: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return answers[Math.min(sent.length, answers.length) - 1]!();
  }) as unknown as typeof globalThis.fetch;
  let signs = 0;
  const provider = new OpenAiCompatProvider({ id: "kilo", baseUrl: "https://free.test/v1", fetch, ...(stream ? { stream: true } : {}) });
  const ask = (over: Partial<AdapterRequest> = {}) => provider.complete({ model: free("kilo", "some/model"), system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100, signal: new AbortController().signal, alive: () => { signs++; }, ...over });
  return { ask, sent, signs: () => signs, provider };
}
const failure = async (p: Promise<unknown>): Promise<ProviderFailure> => {
  try { await p; } catch (e) { assert.ok(e instanceof ProviderFailure, String(e)); return e; }
  throw new Error("it did not fail");
};

test("an answer that comes in pieces is the answer it would have been whole, however the pieces are cut", async () => {
  const wire = sse(
    ": OPENROUTER PROCESSING", delta({ role: "assistant", content: "" }), delta({ reasoning: "hm" }), delta({ content: "Grüße, " }), ": still here", delta({ content: "Zürich ✓ 日本" }), delta({}, "stop"),
    { id: "x", choices: [], usage: { prompt_tokens: 120, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 20 } } }, DONE,
  );
  for (const [size, text] of [[1, wire], [7, wire], [100_000, wire], [5, wire.replace(/\n/g, "\r\n")]] as const) {
    const a = adapter([() => streamed(text, size)]);
    const r = await a.ask();
    assert.equal(r.text, "Grüße, Zürich ✓ 日本", `pieces of ${size}`);
    assert.equal(r.stopReason, "end");
    assert.equal(r.model, "served/model");
    assert.deepEqual(r.tokens, { input: 100, output: 9, cacheRead: 20, cacheWrite: 0 });
    assert.equal(a.sent[0]!.stream, true);
    assert.deepEqual(a.sent[0]!.stream_options, { include_usage: true });
  }
});

test("only what the model writes is a sign of life: a gateway's 'still processing' lines are not", async () => {
  const quiet = adapter([() => streamed(sse(": OPENROUTER PROCESSING", ": OPENROUTER PROCESSING", delta({ role: "assistant", content: "" }), DONE))]);
  await quiet.ask();
  assert.equal(quiet.signs(), 0);
  const writing = adapter([() => streamed(sse(delta({ reasoning_content: "a" }), delta({ content: "b" }), delta({ tool_calls: [{ index: 0, id: "c", function: { name: "f", arguments: "{}" } }] }), delta({}, "tool_calls"), DONE))]);
  await writing.ask();
  assert.equal(writing.signs(), 3);
});

test("tool calls in pieces: by their number, by their id where a gateway gives none, and two under one number stay two", async () => {
  const call = (index: number | undefined, id: string | undefined, name: string | undefined, args: string) => ({ ...(index === undefined ? {} : { index }), ...(id ? { id } : {}), function: { ...(name ? { name } : {}), arguments: args } });
  const ask = async (...parts: unknown[][]) => (await adapter([() => streamed(sse(...parts.map((p) => delta({ tool_calls: p })), delta({}, "tool_calls"), DONE))]).ask()).toolCalls!.map((c) => [c.name, c.input]);
  assert.deepEqual(await ask([call(0, "a", "web_search", "")], [call(0, undefined, undefined, '{"query":')], [call(1, "b", "fetch_url", '{"url":"https://a.example"}')], [call(0, undefined, undefined, '"heat pump"}')]), [["web_search", { query: "heat pump" }], ["fetch_url", { url: "https://a.example" }]]);
  assert.deepEqual(await ask([call(undefined, "a", "one", '{"n":')], [call(undefined, "a", undefined, "1}")], [call(undefined, "b", "two", "{}")]), [["one", { n: 1 }], ["two", {}]]);
  assert.deepEqual(await ask([call(0, "a", "one", '{"n":1}')], [call(0, "b", "two", '{"n":2}')]), [["one", { n: 1 }], ["two", { n: 2 }]], "some gateways number every call 0");
  assert.deepEqual(await ask([call(0, "a", "one", '{"n":')], [call(0, "a", "one", "1}")]), [["one", { n: 1 }]], "a name said again with every piece is one name");
  const r = await adapter([() => streamed(sse(delta({ tool_calls: [call(0, "a", "one", "{}")] }), delta({}, "stop"), DONE))]).ask();
  assert.equal(r.stopReason, "tool_use", "a call is a call, whatever the reason given for stopping");
});

test("what goes wrong in the middle of an answer is that failure, never a short answer", async () => {
  const limit = await failure(adapter([() => streamed(sse(delta({ content: "Half an ans" }), { error: { message: "Rate limit exceeded", code: 429 } }))]).ask());
  assert.equal(limit.status, 429);
  const upstream = await failure(adapter([() => streamed(sse(delta({ content: "Half" }), { choices: [{ index: 0, delta: {}, finish_reason: "error", error: { message: "upstream died", code: 502 } }] }, DONE))]).ask());
  assert.equal(upstream.status, 502);
  const broken = await failure(adapter([() => streamed(sse(delta({ content: "Half" })), 7, new TypeError("terminated"))]).ask());
  assert.equal(broken.transport, "connection");
  const cutShort = await failure(adapter([() => streamed(sse(delta({ content: "Half an ans" })))]).ask());
  assert.equal(cutShort.transport, "connection", "it stopped without saying that it was done");
  const empty = await failure(adapter([() => streamed(sse(": nothing", DONE))]).ask());
  assert.equal(empty.status, 502);
  const stop = new AbortController();
  const hanging = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(sse(delta({ content: "Half" })))); stop.signal.addEventListener("abort", () => c.error(stop.signal.reason)); } }), { headers: { "content-type": "text/event-stream" } });
  const asked = failure(adapter([() => hanging]).ask({ signal: stop.signal }));
  setTimeout(() => stop.abort(), 5);
  assert.equal((await asked).transport, "abort");
});

test("an answer that comes whole although pieces were asked for is read as before, refusals too", async () => {
  const whole = await adapter([() => Response.json({ model: "m", choices: [{ finish_reason: "stop", message: { content: "whole" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } })]).ask();
  assert.equal(whole.text, "whole");
  const refused = await failure(adapter([() => Response.json({ error: { message: "Rate limit exceeded: free-models-per-hour", code: 429 } }, { status: 429, headers: { "retry-after": "30" } })]).ask());
  assert.equal(refused.status, 429);
  assert.equal(refused.retryAfterMs, 30_000);
});

test("a model that does not take pieces is asked whole, at once and from then on", async () => {
  const no = () => Response.json({ error: { message: "stream_options is not supported for this model" } }, { status: 400 });
  const yes = () => Response.json({ choices: [{ finish_reason: "stop", message: { content: "whole" } }] });
  const a = adapter([no, yes]);
  assert.equal((await a.ask()).text, "whole");
  assert.equal((await a.ask()).text, "whole");
  assert.deepEqual(a.sent.map((s) => s.stream), [true, undefined, undefined]);
  const other = adapter([() => Response.json({ error: { message: "messages: invalid role" } }, { status: 400 })]);
  assert.equal((await failure(other.ask())).status, 400);
  assert.equal(other.sent.length, 1, "any other refusal is not asked again");
});

test("pieces are asked for only where it was tried live: Kilo; every other provider gets the request it got before", async () => {
  assert.deepEqual(FREE_PROVIDERS.filter((p) => p.stream).map((p) => p.id), ["kilo"]);
  const bodies: Record<string, unknown> = {};
  for (const id of ["kilo", "openrouter"] as const) {
    const a = freeAdapter({ id, baseUrl: "https://free.test/v1" }, (async (_u: string, init: RequestInit) => { bodies[id] = JSON.parse(String(init.body)); return Response.json({ choices: [{ finish_reason: "stop", message: { content: "x" } }] }); }) as unknown as typeof fetch);
    await a.complete({ model: free(id, "m"), system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 10, signal: new AbortController().signal });
  }
  assert.equal((bodies.kilo as { stream?: boolean }).stream, true);
  assert.ok(!("stream" in (bodies.openrouter as object)) && !("stream_options" in (bodies.openrouter as object)));
});

// ---------------------------------------------------------------- the router, on a mocked clock

interface Way { everyMs?: number; pieces?: number; then: "answer" | "silence" }
/** A provider whose models write as told: a sign of life every so often, then the answer or silence. */
class Writer implements ProviderAdapter {
  readonly id: ProviderId;
  readonly streams = true;
  readonly calls: string[] = [];
  private readonly ways: Record<string, Way[]>;
  constructor(id: ProviderId, ways: Record<string, Way[]>) { this.id = id; this.ways = ways; }
  complete(req: AdapterRequest): Promise<AdapterResult> {
    const nth = this.calls.filter((c) => c === req.model.id).length;
    this.calls.push(req.model.id);
    const way = this.ways[req.model.id]![nth] ?? this.ways[req.model.id]!.at(-1)!;
    return new Promise((resolve, reject) => {
      req.signal.addEventListener("abort", () => reject(new ProviderFailure("Request was aborted.", { transport: "abort" })), { once: true });
      const go = (n: number): void => {
        if (n >= (way.pieces ?? 0)) {
          if (way.then === "answer") resolve({ text: `from ${req.model.id}`, model: req.model.id, stopReason: "end", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, native: null });
          return;
        }
        setTimeout(() => { req.alive?.(); go(n + 1); }, way.everyMs);
      };
      go(0);
    });
  }
}

function clocked(t: TestContext, ways: Record<string, Way[]>, candidates: CatalogEntry[]) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-stream-"));
  let clock = Date.UTC(2026, 11, 22, 12);
  const now = () => clock;
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const writer = new Writer("kilo", ways);
  const router = createRouter({
    candidates, logger, now, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now }), ledger: createLedger({ file: path.join(dir, "limits.json"), now }),
    timeoutMs: 120_000, quickTimeoutMs: 20_000, dailyBudgetUsd: 5, registry: createRegistry([writer]), sleep: async () => {},
  });
  /** Asks, lets time pass a second at a time, and says what came of it and after how many seconds. */
  const ask = async (over: Partial<ModelRequest> = {}): Promise<{ text?: string; error?: ModelError; seconds: number }> => {
    let out: { text?: string; error?: ModelError } | undefined;
    void router.complete({ system: "sys", messages: [{ role: "user", text: "hi" }], maxTokens: 600, sessionId: "s", ...over })
      .then((r) => { out = { text: r.text }; }, (e: unknown) => { out = { error: e as ModelError }; });
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
    let seconds = 0;
    await settle();
    while (!out && seconds < 1000) { clock += 1000; seconds++; t.mock.timers.tick(1000); await settle(); }
    return { ...out, seconds };
  };
  return { ask, writer };
}
const A = free("kilo", "a", 60_000);
const B = free("kilo", "b", 60_000);
const ANSWERS: Way[] = [{ everyMs: 1000, pieces: 2, then: "answer" }];

test("a model that is writing is heard out past the short limit", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ everyMs: 2000, pieces: 19, then: "answer" }], b: ANSWERS }, [A, B]);
  assert.deepEqual(await ask(), { text: "from a", seconds: 38 });
  assert.deepEqual(writer.calls, ["a"]);
});

test("a silent model is passed over at the short limit, as before", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ then: "silence" }], b: ANSWERS }, [A, B]);
  assert.deepEqual(await ask(), { text: "from b", seconds: 22 });
  assert.deepEqual(writer.calls, ["a", "b"]);
});

test("a model that starts and then falls silent is passed over ten seconds later, not at the end of its time", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ everyMs: 1000, pieces: 3, then: "silence" }], b: ANSWERS }, [A, B]);
  const r = await ask();
  assert.equal(r.text, "from b");
  assert.ok(r.seconds >= 14 && r.seconds <= 24, `${r.seconds} s: 3 s of writing, the silence, 2 s for the other one`);
  assert.deepEqual(writer.calls, ["a", "b"]);
});

test("writing without end stops at the model's own limit", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ everyMs: 1000, pieces: 10_000, then: "silence" }], b: ANSWERS }, [A, B]);
  assert.deepEqual(await ask(), { text: "from b", seconds: 62 });
  assert.deepEqual(writer.calls, ["a", "b"]);
});

test("a spoken answer keeps its short limit: nobody waits half a minute for a voice", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ everyMs: 1000, pieces: 30, then: "answer" }], b: ANSWERS }, [A, B]);
  assert.deepEqual(await ask({ fast: true }), { text: "from b", seconds: 10 });
  assert.deepEqual(writer.calls, ["a", "b"]);
});

test("a model that said nothing in all of its time is not asked the same again for twice as long; one that was writing is", async (t) => {
  const mute = clocked(t, { a: [{ then: "silence" }] }, [A]);
  const r = await mute.ask({ maxRateLimitWaitMs: 0 });
  assert.equal(r.text, undefined);
  assert.equal(r.seconds, 60);
  assert.deepEqual(mute.writer.calls, ["a"]);
  t.mock.timers.reset();
  const long = clocked(t, { a: [{ everyMs: 1000, pieces: 90, then: "answer" }] }, [A]);
  assert.deepEqual(await long.ask({ maxRateLimitWaitMs: 0 }), { text: "from a", seconds: 150 });
  assert.deepEqual(long.writer.calls, ["a", "a"]);
});

test("Michael's stop ends a model that is writing at once", async (t) => {
  const { ask, writer } = clocked(t, { a: [{ everyMs: 1000, pieces: 50, then: "answer" }], b: ANSWERS }, [A, B]);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 5000);
  const r = await ask({ signal: stop.signal });
  assert.equal(r.error?.kind, "CANCELLED");
  assert.equal(r.seconds, 5);
  assert.deepEqual(writer.calls, ["a"]);
});
