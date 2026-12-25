// What a gateway's own model list says beside the price: that an entry is only a second name of another model on it,
// and that a model only calls tools and never writes. The live runs of the everyday jobs (2026-12-22 and 12-23) lost
// minutes a run to both (ISSUES E-1731, E-1732). Entries as Kilo and OpenRouter sent them on 2026-12-23. Everything
// here is offline: a stub fetch serves the lists and FakeProvider stands in for the providers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { checkServices } from "../../src/cli/doctor.ts";
import { loadConfig } from "../../src/config/index.ts";
import { enumerateTargets } from "../../src/models/probe.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { TERMS, judge, runScout, type ScoutState } from "../../src/models/scout.ts";
import { testApp } from "./helpers.ts";

const FREE = { prompt: "0", completion: "0" };
const PAID = { prompt: "0.000001", completion: "0.000002" };
const TOOLS = { supported_parameters: ["tools", "tool_choice"] };
const FLINT = "recursive/flint-v1.1:free";
const FLINT_AGAIN = "~recursive/flint-latest:free";
const PARTICLE = "particle-ai/particle-1:free";
const TOOLCALL = "scaledown/toolcall:free";

const kiloFlintAgain = { id: FLINT_AGAIN, alias_target: FLINT, isFree: true, pricing: FREE, ...TOOLS };
const kiloFlint = { id: FLINT, isFree: true, pricing: FREE, ...TOOLS };
const kiloParticle = { id: PARTICLE, isFree: true, pricing: FREE, ...TOOLS };
const kiloToolcall = {
  id: TOOLCALL, isFree: true, pricing: FREE, ...TOOLS,
  description: "Toolcall is a Constrained Decoding Model (CDM) from ScaleDown. ScaleDown Toolcall is constrained to the tools you supply, so it never generates text or content: it only returns the tool...",
};
const KILO = [kiloFlintAgain, kiloFlint, kiloParticle];
// OpenRouter names the model without its ":free", and lists the paid one and its second name beside the free ones.
const OPENROUTER = [
  { id: "~z-ai/glm-latest", alias_target: { slug: "z-ai/glm-5.3", name: "Z.ai: GLM 5.3" }, pricing: PAID, ...TOOLS },
  { id: "~z-ai/glm-latest:free", alias_target: { slug: "z-ai/glm-5.3", name: "Z.ai: GLM 5.3" }, pricing: FREE, ...TOOLS },
  { id: "z-ai/glm-5.3", pricing: PAID, ...TOOLS },
  { id: "z-ai/glm-5.3:free", pricing: FREE, ...TOOLS },
];

const lists = (kilo: unknown[], openrouter: unknown[] = []): typeof globalThis.fetch => (async (url: string) => {
  const data = String(url).includes("kilo.ai") ? kilo : String(url).includes("openrouter.ai") ? openrouter : undefined;
  return new Response(JSON.stringify(data ? { data } : { error: "unavailable" }), { status: data ? 200 : 503, headers: { "content-type": "application/json" } });
}) as typeof globalThis.fetch;

function make(o: { kilo: unknown[]; openrouter?: unknown[]; steps?: FakeStep[]; env?: Record<string, string> }) {
  const kilo = new FakeProvider("kilo", o.steps ?? []);
  const { app, dataDir } = testApp({}, { IMPEX_MODEL_ORDER: "kilo,openrouter", ...(o.openrouter ? { OPENROUTER_API_KEY: "or-key-0000000000" } : {}), ...o.env },
    { adapters: [kilo, new FakeProvider("openrouter", [])], fetch: lists(o.kilo, o.openrouter) });
  const chain = (provider: string) => app.models().filter((m) => m.provider === provider).map((m) => m.model);
  return { app, kilo, chain, dataDir };
}
/** What the scout saved on an earlier day: these models of Kilo's passed its test. */
const verified = (...models: string[]): ScoutState => ({
  version: 1,
  models: Object.fromEntries(models.map((model, i) => [`kilo/${model}`, { provider: "kilo", model, status: "verified" as const, firstSeen: "2026-12-22T03:00:00Z", lastSeen: "2026-12-22T03:00:00Z", lastChecked: "2026-12-22T03:00:00Z", latencyMs: 100 + i, misses: 0, fails: 0 }])),
  providers: { kilo: { listed: models.length, candidates: models.length, verified: models.length, probes: models.length, terms: TERMS.kilo!, at: "2026-12-22T03:00:00Z" } },
});

test("E-1731: a model listed under two names is in the rotation once, and after it did not answer another model is asked", async () => {
  const m = make({ kilo: KILO, openrouter: OPENROUTER, steps: [{ fail: { transport: "timeout" } }, { reply: "from another model" }] });
  await m.app.discoverModels();
  assert.deepEqual(m.chain("kilo").sort(), [PARTICLE, FLINT].sort());
  assert.deepEqual(m.chain("openrouter"), ["z-ai/glm-5.3:free"]);
  const reply = await m.app.orchestrator.handle(m.app.orchestrator.createSession(), "hi");
  assert.equal(reply.text, "from another model");
  assert.equal(new Set(m.kilo.calls.map((c) => c.model.id.replace(FLINT_AGAIN, FLINT))).size, 2, "two calls, two models");
  m.app.close();
});

test("E-1731: a second name whose own model is not on the list stays, and so does one fixed in .env", async () => {
  const alone = make({ kilo: [kiloFlintAgain, kiloParticle, { ...kiloFlint, isFree: false, pricing: PAID }] });
  await alone.app.discoverModels();
  assert.deepEqual(alone.chain("kilo").sort(), [PARTICLE, FLINT_AGAIN].sort());
  alone.app.close();
  const fixed = make({ kilo: KILO, env: { IMPEX_KILO_MODEL: FLINT_AGAIN } });
  await fixed.app.discoverModels();
  assert.deepEqual(fixed.chain("kilo"), [FLINT_AGAIN]);
  fixed.app.close();
});

test("E-1731: the model scout does not test a second name, and one it saved earlier leaves the rotation", async () => {
  const asked: string[] = [];
  const { state } = await runScout({
    sources: [{ id: "kilo", list: async () => KILO, budget: 50, gapMs: 0 }], sleep: async () => {},
    call: async (_provider, model) => { asked.push(model); return { ok: false, kind: "TIMEOUT", message: "no answer", ms: 1 }; },
  });
  assert.deepEqual([...new Set(asked)].sort(), [PARTICLE, FLINT].sort());
  assert.deepEqual([state.models[`kilo/${FLINT_AGAIN}`]!.status, state.models[`kilo/${FLINT_AGAIN}`]!.reason], ["unsuitable", `another name of ${FLINT}`]);

  const m = make({ kilo: KILO, env: { IMPEX_MODEL_SCOUT: "on" } });
  fs.writeFileSync(path.join(m.dataDir, "model-scout.json"), JSON.stringify(verified(FLINT_AGAIN, FLINT, PARTICLE)), "utf8");
  m.app.close();
  const later = make({ kilo: KILO, env: { IMPEX_MODEL_SCOUT: "on", IMPEX_DATA_DIR: m.dataDir } });
  await later.app.discoverModels();
  assert.deepEqual(later.chain("kilo"), [FLINT, PARTICLE]);
  later.app.close();
});

test("E-1731: the setup check and the capacity probe name a model once too", async () => {
  const config = loadConfig({ GROQ_API_KEY: "k" });
  const only = { ...config, secrets: {}, freeProviders: config.freeProviders.filter((p) => p.id === "kilo") } as typeof config;
  const line = (await checkServices(only, lists(KILO))).find((f) => f.id === "kilo")!;
  assert.match(line.title, /recursive\/flint-v1\.1:free/);
  assert.doesNotMatch(line.title, /~recursive/);
  const fixed = { ...only, freeProviders: only.freeProviders.map((p) => ({ ...p, model: FLINT_AGAIN })) };
  assert.equal((await checkServices(fixed, lists(KILO))).find((f) => f.id === "kilo")!.level, "ok", "a name fixed in .env is on the list");
  const { targets } = await enumerateTargets({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], only: ["kilo"], fetch: lists(KILO) });
  assert.deepEqual(targets.map((t) => t.model).sort(), [PARTICLE, FLINT].sort());
});

test("E-1732: a model that only calls tools and never writes is not asked to do a job", async () => {
  const m = make({ kilo: [...KILO, kiloToolcall], openrouter: [...OPENROUTER, { ...kiloToolcall, isFree: undefined }], env: { IMPEX_MODEL_SCOUT: "on" } });
  fs.writeFileSync(path.join(m.dataDir, "model-scout.json"), JSON.stringify(verified(TOOLCALL, FLINT)), "utf8");
  await m.app.discoverModels();
  assert.ok(!m.chain("kilo").includes(TOOLCALL));
  assert.deepEqual(m.chain("openrouter"), ["z-ai/glm-5.3:free"]);
  m.app.close();
  const later = make({ kilo: [...KILO, kiloToolcall], env: { IMPEX_MODEL_SCOUT: "on", IMPEX_DATA_DIR: m.dataDir } });
  await later.app.discoverModels();
  assert.deepEqual(later.chain("kilo"), [FLINT], "also when the scout's small test had passed it");
  later.app.close();
  for (const provider of ["kilo", "openrouter"]) {
    const j = judge(provider, kiloToolcall, "skip")!;
    assert.deepEqual([j.status, j.reason], ["unsuitable", "only calls tools, never writes"], provider);
  }
  // A model that writes and can call tools says so too, and stays a candidate.
  assert.equal(judge("kilo", { ...kiloParticle, description: "A model for agents. It returns the tool calls and generates text in 40 languages." }, "skip")!.status, undefined);
});
