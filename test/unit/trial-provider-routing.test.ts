// E-250: NVIDIA's own free API is for testing and evaluation only (API Trial Terms 1.4, ADR-0089: verdict "trial").
// E-43 kept NVIDIA's endpoints out when a gateway resells them, but NVIDIA's own provider still joined the production
// chain whenever NVIDIA_API_KEY was set: on the owner's PC it served 2,210 calls between 27 Nov and 9 Dec 2026, more
// than any other provider. A provider whose terms verdict is "trial" now serves production only when the owner keeps
// trial models on purpose (IMPEX_SCOUT_TRIAL=keep). Offline: FakeProvider stands in for the providers, a stub fetch
// serves the model list.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/index.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";

const NVIDIA_LIST = { data: [{ id: "meta/llama-3.3-70b-instruct" }, { id: "openai/gpt-oss-120b" }] };
const listFetch = (async () => new Response(JSON.stringify(NVIDIA_LIST), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof globalThis.fetch;

function make(env: Record<string, string> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-provider-"));
  const config = loadConfig({ GROQ_API_KEY: "gsk_test_000000000000", NVIDIA_API_KEY: "nvapi-test-0000000000", IMPEX_KEYLESS: "off", IMPEX_DATA_DIR: dataDir, ...env });
  const groq = new FakeProvider("groq", [{ reply: "from groq" }]);
  const nvidia = new FakeProvider("nvidia", [{ reply: "from nvidia" }]);
  const app = createApp(config, { adapters: [groq, nvidia], stderr: { write: () => {} }, sleep: async () => {}, fetch: listFetch });
  return { app, groq, nvidia };
}

test("E-250 regression: NVIDIA's own trial-only API is not in the production chain by default, before or after its list is read", async () => {
  const { app, nvidia } = make({ IMPEX_MODEL_ORDER: "nvidia,groq" });
  assert.deepEqual(app.models().filter((m) => m.provider === "nvidia"), []);
  await app.discoverModels();
  assert.deepEqual(app.models().filter((m) => m.provider === "nvidia"), []);
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.equal(reply.provider, "groq");
  assert.equal(nvidia.calls.length, 0);
  app.close();
});

test("E-250: with IMPEX_SCOUT_TRIAL=keep the owner keeps NVIDIA's trial models in the chain on purpose", async () => {
  const { app } = make({ IMPEX_MODEL_ORDER: "nvidia,groq", IMPEX_SCOUT_TRIAL: "keep" });
  await app.discoverModels();
  assert.ok(app.models().some((m) => m.provider === "nvidia"));
  app.close();
});

test("E-251 regression: Gemini's agent products (deep-research, antigravity) never join the rotation by name, as the scout already knew", async () => {
  const { freeProvider, pickModels } = await import("../../src/models/free-providers.ts");
  const ids = ["models/gemini-3.8-flash", "models/gemini-3.5-flash-lite", "models/deep-research-max-preview-04-2026", "models/antigravity-preview", "models/gemini-3-decision-preview"];
  assert.deepEqual(pickModels(freeProvider("gemini")!, ids, 6).filter((id) => /deep-research|antigravity|decision/.test(id)), []);
});

test("E-253: Gemini's rotation takes every free model of its list (each has its own allowance) and none without a free quota", async () => {
  const { freeProvider, pickModels } = await import("../../src/models/free-providers.ts");
  // Gemini's list as the PC read it on 2026-12-09 (chat models only).
  const listed = "gemini-3.8-flash gemini-3-flash-preview gemini-flash-latest gemini-3.5-flash-lite gemini-3.7-flash gemini-pro-latest gemini-2.5-pro gemini-3.1-pro-preview gemini-3.1-pro-preview-customtools gemini-flash-lite-latest gemini-2.5-flash gemini-2.5-flash-lite gemini-3.1-flash-lite-preview gemini-3.1-flash-lite gemini-3.5-flash gemini-3.5-transcribe gemini-3.6-flash gemini-4-argon gemini-4-carbon gemini-4-hydrogen gemini-4-neon gemini-omni-flash-preview gemini-omni-1.2-flash gemma-4-31b-it gemma-4-26b-a4b-it gemma-3-27b-it".split(" ");
  const picked = pickModels(freeProvider("gemini")!, listed.map((id) => `models/${id}`));
  // Refused on the free tier or retired (404) in the scout's live test on the PC, 2026-12-09.
  assert.deepEqual(picked.filter((id) => /pro|argon|carbon|neon|omni|transcribe|customtools|2\.5|gemma-3/.test(id)), []);
  assert.ok(picked.includes("gemini-4-hydrogen"));
  assert.ok(picked.includes("gemma-4-31b-it"), "Gemma 4 passed the scout's tool-call test on Gemini");
  assert.equal(picked.length, 13); // 10 current Flash and Flash-Lite models, Gemini 4 Hydrogen, Gemma 4 (2)
});

test("E-257 regression: Gemini's model before its list is read is one that still answers (gemini-2.5-flash answers 404)", async () => {
  const { freeProvider } = await import("../../src/models/free-providers.ts");
  assert.doesNotMatch(freeProvider("gemini")!.fallbackModel, /2\.5/);
});
