// ADR-0415: five more keyed free tiers (AIHubMix, Inferaft, Vaaya, OrcaRouter, Zro). Offline: a stub fetch serves lists in the
// shape the real ones had on 2026-12-26; nothing here proves that a model answers (that needs the owner's keys).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODEL_ORDER } from "../../src/config/registry.ts";
import { FREE_PROVIDERS, PROVIDER_TERMS, eligibleModel, freeProvider, keepsDataPrivate, keyRefused, listModelRecords, pickModels } from "../../src/models/free-providers.ts";
import { judge } from "../../src/models/scout.ts";
import { modelTransports } from "../../src/billing/model-broker.ts";
import { buildBrokerFile } from "../../src/billing/policy-builder.ts";
import { testApp } from "./helpers.ts";
import type { ProbeResult } from "../../src/models/probe.ts";

const NEW = ["aihubmix", "inferaft", "vaaya", "orcarouter", "zro"] as const;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const stub = (fn: (url: string, init?: RequestInit) => Response) => (async (url: string, init?: RequestInit) => fn(String(url), init)) as unknown as typeof globalThis.fetch;
const chosen = (id: string, records: Array<Record<string, unknown>>) => pickModels(freeProvider(id)!, records.filter((m) => freeProvider(id)!.usable!(m)).map((m) => String(m.id)));

const hub = (model_id: string, more: Record<string, unknown> = {}) => ({ model_id, types: "llm", features: "tools", tool_call: true, retire_stage: "active", context_length: 200_000, input_modalities: "text", pricing: { input: 0, output: 0 }, desc: "", ...more });

test("ADR-0415: from AIHubMix only models priced at zero that take tools are chosen", async () => {
  let asked = ""; let auth: string | null = "";
  const records = await listModelRecords("https://aihubmix.com/v1", "sk-hub-000000000000", stub((url, init) => {
    asked = url; auth = new Headers(init?.headers).get("authorization");
    return json({ data: [
      hub("coding-glm-5.4-free"), hub("coding-glm-5.4", { pricing: { input: 1, output: 3 } }), hub("coding-glm-5.3-free"),
      hub("meta-llama/llama-3.1-405b-instruct:free", { pricing: { input: 0.02, output: 0.02 } }), // "free" in the name, priced all the same
      hub("sly-model-free", { pricing: { input: 0.01, output: 0 } }),
      hub("span-01-lite-free", { types: "decision" }), hub("agents-a1-free", { features: "", tool_call: null }),
      hub("nemotron-3-ultra-550b-a55b-free"), hub("glm-latest-free"), hub("lfm-2.5-2.6b-free"),
      hub("qwen3.6-plus-preview-free", { desc: "This model has been removed from the platform." }), hub("claude-opus-5-6-free"), hub("old-free", { retire_stage: "retired" }),
    ] });
  }));
  assert.equal(asked, "https://aihubmix.com/api/v1/models");
  assert.equal(auth, null, "the list is public: the key is not sent");
  assert.deepEqual(chosen("aihubmix", records).filter((id) => !/claude/.test(id)), ["coding-glm-5.4-free", "coding-glm-5.3-free"]);
  const verdict = Object.fromEntries(records.map((r) => [String(r.id), judge("aihubmix", r, "skip")?.status]));
  assert.equal(verdict["coding-glm-5.4-free"], undefined, "tested by the scout");
  assert.equal(verdict["coding-glm-5.4"], "not-free");
  assert.equal(verdict["sly-model-free"], "not-free");
  assert.equal(verdict["meta-llama/llama-3.1-405b-instruct:free"], "not-free");
  assert.equal(verdict["nemotron-3-ultra-550b-a55b-free"], "terms", "NVIDIA's free endpoints are for trial use only, whatever name a gateway gives them");
  assert.equal(verdict["agents-a1-free"], "unsuitable");
  assert.equal(verdict["claude-opus-5-6-free"], "unsuitable");
});

test("ADR-0415: a key that also reaches paid models is only ever used for the free ids", () => {
  const free: Array<[string, string]> = [["aihubmix", "coding-glm-5.4-free"], ["inferaft", "deepseek-v4.1-flash"], ["vaaya", "openai/gpt-oss-120b:free"], ["orcarouter", "z-ai/glm-5.3-flash-free"], ["zro", "deepseek-v4.1-flash"]];
  const paid: Array<[string, string]> = [["aihubmix", "coding-glm-5.4"], ["aihubmix", "mistralai/mistral-7b-instruct:free"], ["inferaft", "kimi-k3.1-pro"], ["vaaya", "vaaya/free"], ["vaaya", "openrouter/free"], ["vaaya", "openai/gpt-oss-120b"], ["orcarouter", "z-ai/glm-5.3-flash"], ["orcarouter", "orcarouter/free"], ["zro", "glm-5.4"]];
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

test("ADR-0415: none of the five gets private data, none serves the public line, all are in the order", () => {
  const env = Object.fromEntries(NEW.map((id) => [`IMPEX_BROKER_${freeProvider(id)!.keyEnv}`, "key-000000000000"]));
  for (const id of NEW) {
    assert.equal(keepsDataPrivate(id), false, id);
    assert.equal(PROVIDER_TERMS[id].verdict, "ok", id);
    assert.equal(freeProvider(id)!.ownerOnly, true, id);
    assert.equal(modelTransports(env).has(id), false, id);
    assert.ok(DEFAULT_MODEL_ORDER.includes(id), id);
  }
  const r: ProbeResult = { provider: "aihubmix", model: "coding-glm-5.4-free", status: "answered", tools: true, vision: false, keyed: true, dataUse: "unknown", privateOk: false, ms: 1, at: "2026-12-26T00:00:00Z" };
  const { file, notes } = buildBrokerFile([r], { today: "2026-12-26", allow: ["aihubmix"] });
  assert.equal(file.providers.some((p) => p.provider === "aihubmix") || file.models.some((m) => m.provider === "aihubmix"), false);
  assert.match(notes.join("\n"), /aihubmix: left out/);
  assert.ok(FREE_PROVIDERS.filter((p) => p.ownerOnly).every((p) => NEW.includes(p.id as (typeof NEW)[number])));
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
  assert.equal(await keyRefused("https://aihubmix.com/v1", "sk-wrong-0000000", answer(401)), true);
  assert.equal(await keyRefused("https://aihubmix.com/v1", "sk-right-0000000", answer(400)), false);
  assert.equal(await keyRefused("https://aihubmix.com/v1", "sk-right-0000000", stub(() => { throw new Error("offline"); })), false);
  assert.deepEqual([...new Set(sent)], ["https://aihubmix.com/v1/chat/completions {}"], "an empty request: nothing runs, nothing is used up");
  assert.deepEqual(FREE_PROVIDERS.filter((p) => p.openList).map((p) => p.id).sort(), ["aihubmix", "openrouter", "vaaya"]);
});

test("E-2181: the Models page takes a right AIHubMix key and switches its free models on, and says so when the key is wrong", async () => {
  const RIGHT = "sk-hub-right-000111222333";
  const fetchFn = stub((url, init) => {
    if (url === "https://aihubmix.com/api/v1/models") return json({ data: [hub("coding-glm-5.4-free"), hub("coding-glm-5.4", { pricing: { input: 1, output: 3 } })] });
    if (url === "https://aihubmix.com/v1/chat/completions") return json({ error: {} }, new Headers(init?.headers).get("authorization") === `Bearer ${RIGHT}` ? 400 : 401);
    return json({ data: [] });
  });
  const { app } = testApp({}, {}, { fetch: fetchFn });
  const add = (key: string) => app.tools.execute({ id: "1", name: "add_model_key", input: { provider: "aihubmix", key } }, { signal: new AbortController().signal, now: Date.now, fetch: fetchFn });
  const wrong = await add("sk-hub-wrong-000111222333");
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /refused that key/);
  assert.equal(app.providers.includes("aihubmix"), false);
  const right = await add(RIGHT);
  assert.match(right.text, /in the rotation with: coding-glm-5\.4-free\. The key/);
  app.close();
});
