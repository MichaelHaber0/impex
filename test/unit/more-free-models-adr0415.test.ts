// ADR-0415: three more keyed free tiers (Vaaya, OrcaRouter, Zro). Offline: a stub fetch serves lists in the
// shape the real ones had on 2026-12-26; nothing here proves that a model answers (that needs the owner's keys).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODEL_ORDER } from "../../src/config/registry.ts";
import { FREE_PROVIDERS, PROVIDER_TERMS, eligibleModel, freeProvider, freePricing, keepsDataPrivate, keyRefused, pickModels } from "../../src/models/free-providers.ts";
import { judge } from "../../src/models/scout.ts";
import { modelTransports } from "../../src/billing/model-broker.ts";
import { buildBrokerFile } from "../../src/billing/policy-builder.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";
import type { ProbeResult } from "../../src/models/probe.ts";

const NEW = ["vaaya", "orcarouter", "zro"] as const;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const stub = (fn: (url: string, init?: RequestInit) => Response) => (async (url: string, init?: RequestInit) => fn(String(url), init)) as unknown as typeof globalThis.fetch;
const chosen = (id: string, records: Array<Record<string, unknown>>) => pickModels(freeProvider(id)!, records.filter((m) => freeProvider(id)!.usable!(m)).map((m) => String(m.id)));

test("ADR-0415: only a stated price of zero is free: no price, or one side of a pair, is not", () => {
  for (const free of [{ prompt: "0", completion: "0", request: "0" }, { input: 0, output: 0 }, { request: "0.000000" }, { prompt: "0", completion: "0", discount: 1 }]) assert.equal(freePricing(free), true, JSON.stringify(free));
  for (const not of [undefined, null, {}, [], [0], "0", { discount: 0 }, { input: 0 }, { output: 0 }, { prompt: "0" }, { prompt: "0", completion: "0.0000003" }, { input: 0.02, output: 0 }, { prompt: "", completion: "" }]) assert.equal(freePricing(not), false, JSON.stringify(not));
  const listed = { id: "z-ai/glm-5.3-flash-free" };
  assert.equal(judge("orcarouter", { ...listed, pricing: {} }, "skip")?.status, "not-free");
  assert.equal(judge("orcarouter", { ...listed, pricing: { request: "0.000000" } }, "skip")?.status, undefined, "tested by the scout");
});

test("ADR-0415: a key that also reaches paid models is only ever used for the free ids", () => {
  const free: Array<[string, string]> = [["vaaya", "openai/gpt-oss-120b:free"], ["orcarouter", "z-ai/glm-5.3-flash-free"], ["zro", "deepseek-v4.1-flash"]];
  const paid: Array<[string, string]> = [["vaaya", "vaaya/free"], ["vaaya", "openrouter/free"], ["vaaya", "openai/gpt-oss-120b"], ["orcarouter", "z-ai/glm-5.3-flash"], ["orcarouter", "orcarouter/free"], ["zro", "glm-5.4"]];
  for (const [p, m] of free) assert.equal(eligibleModel(p, m), true, `${p}/${m}`);
  for (const [p, m] of paid) assert.equal(eligibleModel(p, m), false, `${p}/${m}`);
  for (const id of NEW) assert.equal(eligibleModel(id, freeProvider(id)!.fallbackModel), true, id);
});

test("ADR-0415: Vaaya and OrcaRouter: chat models at zero only, no router, voice or embedding", () => {
  const zero = { prompt: "0", completion: "0", request: "0" };
  assert.deepEqual(chosen("vaaya", [
    { id: "vaaya/free", pricing: zero, context_length: 131_072 }, { id: "deepseek/deepseek-v4.1-flash:free", pricing: zero, context_length: 1_048_576 }, { id: "openai/gpt-oss-120b:free", pricing: zero, context_length: 131_072 },
    { id: "hexgrad/kokoro-82m:free", pricing: zero }, { id: "openai/whisper-large-v3-turbo:free", pricing: zero }, { id: "qwen/qwen3-embedding-8b:free", pricing: zero, context_length: 8_192 }, { id: "openrouter/free", context_length: 200_000 },
  ]), ["deepseek/deepseek-v4.1-flash:free", "openai/gpt-oss-120b:free"]);
  assert.deepEqual(chosen("orcarouter", [
    { id: "orcarouter/free" }, { id: "z-ai/glm-5.3-flash-free", pricing: { request: "0.000000" } }, { id: "z-ai/glm-5.3-flash", pricing: { prompt: "0.0000003", completion: "0.000001" } }, { id: "deepseek/deepseek-v4.1-flash-1214-free", pricing: { request: "0.000000" } },
  ]), ["deepseek/deepseek-v4.1-flash-1214-free", "z-ai/glm-5.3-flash-free"]);
});

test("ADR-0415: none of the three gets private data, only Zro is kept from the public line, all are in the order, and their texts ask for no card", () => {
  const env = Object.fromEntries(NEW.map((id) => [`IMPEX_BROKER_${freeProvider(id)!.keyEnv}`, "key-000000000000"]));
  for (const id of NEW) {
    assert.equal(keepsDataPrivate(id), false, id);
    assert.equal(PROVIDER_TERMS[id].verdict, "ok", id);
    assert.equal(freeProvider(id)!.ownerOnly === true, id === "zro", id);
    assert.equal(modelTransports(env).has(id), id !== "zro", id);
    assert.ok(DEFAULT_MODEL_ORDER.includes(id), id);
    assert.match(freeProvider(id)!.keyUrl!, /no card/, id);
  }
  const r = (provider: string, model: string): ProbeResult => ({ provider, model, status: "answered", tools: true, vision: false, keyed: true, dataUse: "unknown", privateOk: false, ms: 1, at: "2026-12-27T00:00:00Z" });
  const { file, notes } = buildBrokerFile([r("zro", "deepseek-v4.1-flash"), r("vaaya", "openai/gpt-oss-120b:free"), r("orcarouter", "z-ai/glm-5.3-flash-free")], { today: "2026-12-27", allow: ["zro", "vaaya", "orcarouter"] });
  assert.deepEqual(file.providers.map((p) => [p.provider, p.endUsers, p.trainsOnPrompts]), [["orcarouter", "allowed", "unknown"], ["vaaya", "allowed", "unknown"]]);
  assert.equal(file.models.some((m) => m.provider === "zro"), false);
  assert.match(notes.join("\n"), /zro: left out/);
  // Both lines use one account: the public one takes at most about half of its day.
  assert.ok(file.providers.find((p) => p.provider === "orcarouter")!.pool.requestsPerDay <= 30 && file.providers.find((p) => p.provider === "vaaya")!.pool.tokensPerDay <= 120_000);
  // Zro's free and paid use share one model name: only an account without credit keeps it at $0.
  assert.match(`${freeProvider("zro")!.keyUrl} ${freeProvider("zro")!.free}`, /no credit.*without card and credit/);
  assert.ok(FREE_PROVIDERS.filter((p) => p.ownerOnly && !p.outside).every((p) => p.id === "zro"));
});

test("E-2180: OpenCode Zen's scoring model and the one with another API are left out", () => {
  const chat = { type: "chat", api: { "chat-completions": {} } };
  assert.deepEqual(chosen("zen", [
    { id: "jev-1.13-free", type: "decision", api: { systemone: {} } }, { id: "muse-ember-1.1-free", type: "chat", api: { responses: {} } },
    { id: "hy4-flash-free", ...chat }, { id: "big-pickle", ...chat }, { id: "mimo-v2-flash-free" },
  ]).sort(), ["big-pickle", "hy4-flash-free", "mimo-v2-flash-free"]);
});

test("E-2181: a wrong key is noticed where the model list is open to anyone, and no model is asked for it", async () => {
  const sent: string[] = [];
  const answer = (status: number) => stub((url, init) => { sent.push(`${url} ${String(init?.body)}`); return json({ error: {} }, status); });
  assert.equal(await keyRefused("https://vaaya.ai/api/llm/v1", "sk-wrong-0000000", answer(401)), true);
  assert.equal(await keyRefused("https://vaaya.ai/api/llm/v1", "sk-right-0000000", answer(400)), false);
  assert.equal(await keyRefused("https://vaaya.ai/api/llm/v1", "sk-right-0000000", stub(() => { throw new Error("offline"); })), false);
  assert.deepEqual([...new Set(sent)], ['https://vaaya.ai/api/llm/v1/chat/completions {"model":"impex-key-check","messages":[]}'], "a model that does not exist and no message: nothing can run");
  assert.equal(FREE_PROVIDERS.some((p) => p.fallbackModel === "impex-key-check"), false);
  assert.equal(await keyRefused("https://vaaya.ai/api/llm/v1", "sk-right-0000000", answer(403)), false, "a right key that may not use the made-up model");
  assert.deepEqual(FREE_PROVIDERS.filter((p) => p.openList).map((p) => p.id).sort(), ["openrouter", "orcarouter", "vaaya", "zro"]);
});

// Each with the list its service has: the names are read without a key (seen for OrcaRouter and Vaaya on 2026-12-27; Zro's asks for one, and is
// tried the same way in case that changes).
const LISTS: Array<[(typeof NEW)[number], Record<string, unknown>, RegExp]> = [
  ["vaaya", { id: "openai/gpt-oss-120b:free", pricing: { prompt: "0", completion: "0" }, context_length: 131_072 }, /in the rotation with: openai\/gpt-oss-120b:free\. The key/],
  ["orcarouter", { id: "z-ai/glm-5.3-flash-free", pricing: { request: "0.000000" } }, /in the rotation with: z-ai\/glm-5\.3-flash-free\. The key/],
  ["zro", { id: "deepseek-v4.1-flash" }, /in the rotation with: deepseek-v4\.1-flash\. The key/],
];
for (const [provider, model, ready] of LISTS) {
  test(`E-2181: the Models page refuses a wrong ${freeProvider(provider)!.name} key although its list is open, and takes a right one`, async () => {
    const RIGHT = "sk-right-000111222333"; const base = freeProvider(provider)!.baseUrl;
    const fetchFn = stub((url, init) => {
      if (url === `${base}/models`) return json({ data: [model] });
      if (url === `${base}/chat/completions`) return json({ error: {} }, new Headers(init?.headers).get("authorization") === `Bearer ${RIGHT}` ? 400 : 401);
      return json({ data: [] });
    });
    const { app } = testApp({}, {}, { fetch: fetchFn });
    const add = (key: string) => app.tools.execute({ id: "1", name: "add_model_key", input: { provider, key } }, { signal: new AbortController().signal, now: Date.now, fetch: fetchFn });
    const wrong = await add("sk-wrong-000111222333");
    assert.equal(wrong.isError, true);
    assert.match(wrong.text, /refused that key/);
    assert.equal(app.providers.includes(provider), false);
    assert.match((await add(RIGHT)).text, ready);
    app.close();
  });
}

test("ADR-0415: a paid model fixed in .env never gets into the rotation of the three new providers; a free one does", async () => {
  for (const [name, id, model, stays] of [
    ["ZRO", "zro", "glm-5.4", false], ["ORCAROUTER", "orcarouter", "z-ai/glm-5.3-flash", false], ["VAAYA", "vaaya", "openai/gpt-oss-120b", false], ["VAAYA", "vaaya", "openai/gpt-oss-120b:free", true],
  ] as const) {
    const price = stays ? "0" : "0.1";
    const list = (async () => new Response(JSON.stringify({ data: [{ id: model, context_length: 131_072, pricing: { prompt: price, completion: price } }] }), { status: 200 })) as never;
    const { app } = testApp({}, { [`${name}_API_KEY`]: "sk-right-000111222333", [`IMPEX_${name}_MODEL`]: model }, { fetch: list, adapters: [new FakeProvider(id, [])] });
    const mine = () => app.models().filter((m) => m.provider === id).map((m) => m.model);
    assert.equal(mine().includes(model) && !stays, false, `${model} before the list is read`);
    await app.discoverModels();
    assert.equal(mine().includes(model), stays, `${model} after the list is read`);
    app.close();
  }
});
