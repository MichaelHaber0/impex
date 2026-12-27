// What free endpoints answered in the live run of 2026-12-22 and what IMPEX makes of it (E-1282, E-1283). Stub fetch only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLedger } from "../../src/models/limits.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import type { AdapterRequest } from "../../src/models/types.ts";

test("E-1282: 'come back in a second' said again after that second rests the model longer each time, until it answers", () => {
  let t = 1_000_000;
  const l = createLedger({ now: () => t });
  const refuse = () => { l.begin("kilo/x", 100); return l.limited("kilo/x", { retryAfterMs: 1000, message: "Provider returned error" }); };
  l.begin("kilo/x", 100);
  l.settled("kilo/x", { tokens: 10 }); // it answers now and then, as the model seen live did; one that never answered: model-ceilings-e1544.test.ts
  t += 1000;
  assert.deepEqual(refuse(), { ms: 1000, hard: true, window: "minute" }, "the first time the provider's word counts");
  t += 200;
  assert.equal(refuse().ms, 1000, "a second request refused in the same second says nothing new");
  const rests: number[] = [];
  for (let i = 0; i < 5; i++) { t += 400_000; const r = refuse(); rests.push(r.ms); assert.equal(r.hard, false); }
  assert.deepEqual(rests, [60_000, 120_000, 240_000, 300_000, 300_000]);
  l.settled("kilo/x", { tokens: 10 });
  t += 1000;
  assert.equal(refuse().ms, 1000, "an answer ends it");
});

test("E-1282: a longer word of the provider is still kept as it is", () => {
  let t = 1_000_000;
  const l = createLedger({ now: () => t });
  for (let i = 0; i < 2; i++) { assert.deepEqual(l.limited("a/b", { retryAfterMs: 120_000 }), { ms: 120_000, hard: true, window: "minute" }); t += 130_000; }
});

const request = (over: Partial<AdapterRequest> = {}): AdapterRequest => ({
  model: { id: "gpt-oss:20b" }, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100, effort: "high", signal: new AbortController().signal, ...over,
}) as unknown as AdapterRequest;
const ok = { choices: [{ finish_reason: "stop", message: { content: "hello" } }] };

function endpoint(refusal: string): { provider: OpenAiCompatProvider; efforts: unknown[] } {
  const efforts: unknown[] = [];
  const f = (async (_u: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { reasoning_effort?: string };
    efforts.push(body.reasoning_effort);
    return body.reasoning_effort ? new Response(JSON.stringify({ message: refusal, error: { message: refusal } }), { status: 400 }) : new Response(JSON.stringify(ok), { status: 200 });
  }) as unknown as typeof fetch;
  return { provider: new OpenAiCompatProvider({ baseUrl: "https://free.test/v1", fetch: f }), efforts };
}

for (const words of ["Model 'gpt-oss:20b' does not support reasoning.", "feature 'reasoning_effort for this model' is not currently supported"]) {
  test(`E-1283: a model that takes no reasoning effort answers the same request without it: ${words}`, async () => {
    const { provider, efforts } = endpoint(words);
    assert.equal((await provider.complete(request())).text, "hello");
    assert.equal((await provider.complete(request())).text, "hello");
    assert.deepEqual(efforts, ["high", undefined, undefined], "learned: it is not asked with one again");
  });
}

test("E-1283: any other refusal is not sent twice", async () => {
  const { provider, efforts } = endpoint("the message history is broken");
  await assert.rejects(provider.complete(request()), /history is broken/);
  assert.equal(efforts.length, 1);
});
