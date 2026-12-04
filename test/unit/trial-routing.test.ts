// E-43: Kilo and OpenRouter resell other hosts' free endpoints. Their routers (openrouter/free, openrouter/auto,
// kilo-auto/...) pick the model per request and were seen live answering from NVIDIA's trial-only endpoints, and
// their nvidia/ models are those endpoints themselves. None of them may reach the production chain by any path:
// the choice by name from the provider's list, the model used before the list is read, what the scout saved on an
// earlier day, or a model fixed in .env. Everything here is offline: a stub fetch serves the model lists and
// FakeProvider stands in for the providers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type App } from "../../src/app.ts";
import { loadConfig, type Config } from "../../src/config/index.ts";
import * as freeProviders from "../../src/models/free-providers.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { TERMS, judge, runScout, scoutChoice, type ScoutState } from "../../src/models/scout.ts";

// A namespace import, so that on a version without the rule each test fails by itself instead of the whole file.
const { freeProvider, isFreeOpenRouterModel, pickModels } = freeProviders;
const eligibleModel = (provider: string, id: string): boolean => freeProviders.eligibleModel(provider, id);

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const FREE = { prompt: "0", completion: "0" };
const GOOD = "openai/gpt-oss-120b:free";
const KILO_GOOD = "baidu/ernie-5.5-flash-preview:free";
/** What must never be in either provider's chain. */
const BANNED = /(?:^|\/)nvidia\/|^kilo-auto\/|^kilo\/auto|^openrouter\/(?:free|auto)(?:$|:)/i;

// OpenRouter's list: its routers and NVIDIA's trial endpoints priced at zero beside real free models, and models
// whose price is missing or not zero.
const OR_INELIGIBLE = [
  { id: "openrouter/free", pricing: FREE, supported_parameters: ["tools"] },
  { id: "openrouter/auto", pricing: FREE, supported_parameters: ["tools"] },
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", pricing: FREE, supported_parameters: ["tools"] },
  { id: "vendor/unpriced:free", supported_parameters: ["tools"] },
  { id: "vendor/costly:free", pricing: { prompt: "0", completion: "0.01" }, supported_parameters: ["tools"] },
  { id: "vendor/paid", pricing: FREE, supported_parameters: ["tools"] },
];
const OR_MIXED = [...OR_INELIGIBLE, { id: GOOD, pricing: FREE, supported_parameters: ["tools"] }];
// Kilo's list as served on 2026-12-03, with the auto router that answered from nvidia/nemotron-3-ultra.
const KILO_INELIGIBLE = [
  { id: "kilo-auto/free", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "kilo-auto/balanced", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "kilo/auto", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "openrouter/free", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "nvidia/nemotron-3.5-super-vl:free", isFree: true, pricing: FREE, supported_parameters: ["tools"] },
  { id: "vendor/trial-hosted:free", isFree: true, pricing: FREE, supported_parameters: ["tools"], description: "Trial use only - do not submit personal data" },
  { id: "vendor/paid", isFree: false, pricing: { prompt: "0.1", completion: "0.2" } },
];
const KILO_MIXED = [...KILO_INELIGIBLE, { id: KILO_GOOD, isFree: true, pricing: FREE, supported_parameters: ["tools"] }, { id: "recursive/flint-v1.1:free", isFree: true, pricing: FREE, supported_parameters: ["tools"] }];

type Lists = { openrouter?: unknown[] | "down"; kilo?: unknown[] | "down" };
/** A stub fetch for the two model lists; `lists` can be changed between two refreshes. Anything else is refused. */
function listsFetch(lists: Lists): typeof globalThis.fetch {
  return (async (url: string) => {
    const which = String(url).includes("openrouter.ai") ? lists.openrouter : String(url).includes("kilo.ai") ? lists.kilo : undefined;
    if (!which || which === "down") return json({ error: "unavailable" }, 503);
    return json({ data: which });
  }) as typeof globalThis.fetch;
}

interface Made { app: App; openrouter: FakeProvider; kilo: FakeProvider; dataDir: string; config: Config }
function make(lists: Lists, env: Record<string, string> = {}, opts: { steps?: FakeStep[]; kiloSteps?: FakeStep[]; config?: (c: Config) => Config; fetch?: typeof globalThis.fetch } = {}): Made {
  const dataDir = env.IMPEX_DATA_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-"));
  const loaded = loadConfig({ OPENROUTER_API_KEY: "or-key-0000000000", IMPEX_MODEL_ORDER: "openrouter,kilo", IMPEX_DATA_DIR: dataDir, ...env });
  const config = opts.config ? opts.config(loaded) : loaded;
  const openrouter = new FakeProvider("openrouter", opts.steps ?? []);
  const kilo = new FakeProvider("kilo", opts.kiloSteps ?? []);
  const app = createApp(config, { adapters: [openrouter, kilo], stderr: { write: () => {} }, sleep: async () => {}, fetch: opts.fetch ?? listsFetch(lists) });
  return { app, openrouter, kilo, dataDir, config };
}
/** The production chain: what the router may ask, and what the Models page shows. They must agree. */
function chain(app: App, provider: "openrouter" | "kilo"): string[] {
  const routed = app.models().filter((m) => m.provider === provider).map((m) => m.model);
  assert.deepEqual(app.modelProviders().find((p) => p.id === provider)!.models, routed);
  return routed;
}
function assertClean(app: App, when: string): void {
  for (const provider of ["openrouter", "kilo"] as const) {
    assert.deepEqual(chain(app, provider).filter((id) => BANNED.test(id)), [], `${provider} ${when}`);
  }
}

test("E-43 regression: OpenRouter's choice by name never takes its own router beside a concrete free model", () => {
  const openrouter = freeProvider("openrouter")!;
  assert.deepEqual(pickModels(openrouter, ["openrouter/free", GOOD], 5), [GOOD]);
});

test("E-43: one rule says which model ids Kilo and OpenRouter may serve production from", () => {
  for (const provider of ["openrouter", "kilo"]) {
    for (const id of ["openrouter/free", "openrouter/auto", "OpenRouter/Free", "kilo-auto/free", "kilo-auto/frontier", "kilo/auto", "kilo/auto-free", "nvidia/nemotron-3-ultra-550b-a55b:free", "NVIDIA/nemotron:free", " nvidia/x:free", "openrouter/nvidia/nemotron-3-ultra:free"]) {
      assert.equal(eligibleModel(provider, id), false, `${provider} ${id}`);
    }
    assert.equal(eligibleModel(provider, GOOD), true);
    assert.equal(eligibleModel(provider, KILO_GOOD), true);
    assert.equal(eligibleModel(provider, ""), false);
    const p = freeProvider(provider)!;
    assert.equal(eligibleModel(provider, p.fallbackModel), true, "the model named for before discovery is a concrete one");
    assert.deepEqual(pickModels(p, [...KILO_MIXED, ...OR_MIXED].map((m) => m.id), 30).filter((id) => BANNED.test(id)), []);
  }
  // A model on OpenRouter is free only by its :free id; a concrete model is not a router because of its vendor.
  assert.equal(eligibleModel("openrouter", "vendor/paid"), false);
  assert.equal(eligibleModel("openrouter", "openrouter/sonoma-sky:free"), true);
  assert.equal(isFreeOpenRouterModel("openrouter/free"), false);
  assert.equal(isFreeOpenRouterModel(GOOD), true);
  // The rule is the gateways' own: NVIDIA's direct provider is held by its terms verdict, others are not touched.
  assert.equal(eligibleModel("nvidia", "nvidia/nemotron-3-ultra"), true);
  assert.equal(eligibleModel("gemini", "gemini-3.8-flash"), true);
  // The lists' own entries: a router or trial endpoint is not usable, whatever its price says.
  const openrouter = freeProvider("openrouter")!;
  const kilo = freeProvider("kilo")!;
  assert.deepEqual(OR_MIXED.filter((m) => openrouter.usable!(m)).map((m) => m.id), [GOOD]);
  assert.deepEqual(KILO_MIXED.filter((m) => kilo.usable!(m)).map((m) => m.id), [KILO_GOOD, "recursive/flint-v1.1:free"]);
});

test("E-43 start-up and refresh, mixed catalog: only the concrete free models join; a router or trial model that appears later stays out", async () => {
  const lists: Lists = { openrouter: OR_MIXED, kilo: KILO_MIXED };
  const { app, openrouter } = make(lists, {}, { steps: [{ reply: "from a concrete model" }] });
  // Before any list is read: OpenRouter has no model whose zero price is verified; Kilo has its concrete fallback.
  assert.deepEqual(chain(app, "openrouter"), []);
  assert.deepEqual(chain(app, "kilo"), [KILO_GOOD]);
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter"), [GOOD]);
  assert.deepEqual(chain(app, "kilo"), [KILO_GOOD, "recursive/flint-v1.1:free"]);
  assertClean(app, "after start-up discovery");
  // The concrete model is really the one asked.
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.deepEqual([reply.text, reply.provider, reply.model, reply.costUsd], ["from a concrete model", "openrouter", GOOD, 0]);
  assert.equal(openrouter.calls[0]!.model.id, GOOD);
  // Refresh: a second concrete model and more routers appear.
  lists.openrouter = [...OR_MIXED, { id: "qwen/qwen3-coder:free", pricing: FREE, supported_parameters: ["tools"] }, { id: "openrouter/auto:free", pricing: FREE, supported_parameters: ["tools"] }];
  lists.kilo = [...KILO_MIXED, { id: "kilo-auto/small", isFree: true, pricing: FREE, supported_parameters: ["tools"] }];
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter").sort(), [GOOD, "qwen/qwen3-coder:free"].sort());
  assert.deepEqual(chain(app, "kilo"), [KILO_GOOD, "recursive/flint-v1.1:free"]);
  assertClean(app, "after a refresh");
  app.close();
});

test("E-43 ineligible-only catalog: at start-up and on a refresh both gateways are left with no model rather than a router or trial one", async () => {
  const lists: Lists = { openrouter: OR_INELIGIBLE, kilo: KILO_INELIGIBLE };
  const started = make(lists);
  assert.deepEqual(await started.app.discoverModels(), []);
  assert.deepEqual(chain(started.app, "openrouter"), []);
  assert.deepEqual(chain(started.app, "kilo"), [], "Kilo's list was read and offers nothing eligible: its unlisted fallback is not used either");
  started.app.close();
  // A refresh that loses every eligible model empties the chain; the next one with an eligible model fills it again.
  const live: Lists = { openrouter: OR_MIXED, kilo: KILO_MIXED };
  const { app } = make(live);
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter"), [GOOD]);
  live.openrouter = OR_INELIGIBLE;
  live.kilo = KILO_INELIGIBLE;
  await app.discoverModels();
  assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[], []]);
  live.openrouter = OR_MIXED;
  live.kilo = KILO_MIXED;
  await app.discoverModels();
  assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[GOOD], [KILO_GOOD, "recursive/flint-v1.1:free"]]);
  app.close();
});

test("E-43 discovery failure: at start-up and on a refresh no router or trial model is put in place of the list", async () => {
  const down = make({ openrouter: "down", kilo: "down" });
  assert.deepEqual(await down.app.discoverModels(), []);
  assert.deepEqual(chain(down.app, "openrouter"), [], "no OpenRouter model without a list that shows its price is zero");
  assert.deepEqual(chain(down.app, "kilo"), [KILO_GOOD], "Kilo keeps its concrete fallback");
  assertClean(down.app, "with both lists unreadable at start-up");
  down.app.close();
  // The lists go away after a good start: OpenRouter is emptied (its prices can no longer be checked), Kilo keeps
  // the concrete models it had.
  const lists: Lists = { openrouter: OR_MIXED, kilo: KILO_MIXED };
  const { app } = make(lists);
  await app.discoverModels();
  lists.openrouter = "down";
  lists.kilo = "down";
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter"), []);
  assert.deepEqual(chain(app, "kilo"), [KILO_GOOD, "recursive/flint-v1.1:free"]);
  assertClean(app, "with both lists unreadable on a refresh");
  app.close();
});

test("E-43 configured overrides: a router or trial model set in .env is dropped with a warning; a concrete free one is kept", async () => {
  for (const id of ["openrouter/free", "openrouter/auto", "nvidia/nemotron-3-ultra-550b-a55b:free"]) {
    const config = loadConfig({ OPENROUTER_API_KEY: "or-key-0000000000", IMPEX_OPENROUTER_MODEL: id });
    assert.equal(config.freeProviders.find((p) => p.id === "openrouter")!.model, undefined, id);
    assert.ok(config.warnings.some((w) => w.includes("IMPEX_OPENROUTER_MODEL") && w.includes(id)), id);
  }
  for (const id of ["kilo-auto/free", "kilo/auto", "openrouter/free", "nvidia/nemotron-3.5-super-vl:free"]) {
    const config = loadConfig({ GROQ_API_KEY: "k", IMPEX_KILO_MODEL: id });
    assert.equal(config.freeProviders.find((p) => p.id === "kilo")!.model, undefined, id);
    assert.ok(config.warnings.some((w) => w.includes("IMPEX_KILO_MODEL") && w.includes(id)), id);
  }
  const kept = loadConfig({ OPENROUTER_API_KEY: "or-key-0000000000", IMPEX_OPENROUTER_MODEL: GOOD, IMPEX_KILO_MODEL: KILO_GOOD });
  assert.deepEqual([kept.freeProviders.find((p) => p.id === "openrouter")!.model, kept.freeProviders.find((p) => p.id === "kilo")!.model], [GOOD, KILO_GOOD]);
  assert.ok(!kept.warnings.some((w) => /IMPEX_(OPENROUTER|KILO)_MODEL/.test(w)));
  // A paid OpenRouter model is still a configuration error, as before.
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: "or-key-0000000000", IMPEX_OPENROUTER_MODEL: "vendor/paid-model" }), /IMPEX_OPENROUTER_MODEL: choose a :free model/);

  // Through the app: start-up, the list read, and the list unreadable.
  const env = { IMPEX_OPENROUTER_MODEL: "openrouter/free", IMPEX_KILO_MODEL: "kilo-auto/free" };
  const mixed = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, env);
  assertClean(mixed.app, "at start-up with router overrides");
  assert.deepEqual(chain(mixed.app, "kilo"), [KILO_GOOD]);
  await mixed.app.discoverModels();
  assert.deepEqual([chain(mixed.app, "openrouter"), chain(mixed.app, "kilo")], [[GOOD], [KILO_GOOD, "recursive/flint-v1.1:free"]]);
  mixed.app.close();
  const down = make({ openrouter: "down", kilo: "down" }, env);
  await down.app.discoverModels();
  assert.deepEqual([chain(down.app, "openrouter"), chain(down.app, "kilo")], [[], [KILO_GOOD]]);
  down.app.close();
  const none = make({ openrouter: OR_INELIGIBLE, kilo: KILO_INELIGIBLE }, { IMPEX_OPENROUTER_MODEL: "nvidia/nemotron-3-ultra-550b-a55b:free", IMPEX_KILO_MODEL: "nvidia/nemotron-3.5-super-vl:free" });
  await none.app.discoverModels();
  assert.deepEqual([chain(none.app, "openrouter"), chain(none.app, "kilo")], [[], []]);
  none.app.close();

  // A concrete override on either gateway is used only once its list shows it free and not a trial endpoint.
  const fixed = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_OPENROUTER_MODEL: GOOD, IMPEX_KILO_MODEL: "recursive/flint-v1.1:free" });
  assert.deepEqual([chain(fixed.app, "openrouter"), chain(fixed.app, "kilo")], [[], []]);
  await fixed.app.discoverModels();
  assert.deepEqual([chain(fixed.app, "openrouter"), chain(fixed.app, "kilo")], [[GOOD], ["recursive/flint-v1.1:free"]]);
  fixed.app.close();
  const costly = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_OPENROUTER_MODEL: "vendor/costly:free" });
  await costly.app.discoverModels();
  assert.deepEqual(chain(costly.app, "openrouter"), [], "a :free id whose listed price is not zero stays out");
  costly.app.close();

  // A configuration that did not come through loadConfig (another caller of createApp) is held by the same rule.
  const forced = make({ openrouter: "down", kilo: "down" }, {}, {
    config: (c) => ({ ...c, freeProviders: c.freeProviders.map((p) => (p.id === "kilo" ? { ...p, model: "kilo-auto/free" } : p.id === "openrouter" ? { ...p, model: "openrouter/free" } : p)) }),
  });
  assertClean(forced.app, "at start-up with a hand-made configuration");
  await forced.app.discoverModels();
  assertClean(forced.app, "after a failed refresh with a hand-made configuration");
  forced.app.close();
});

/** A scout file as an earlier version could have left it: routers and NVIDIA's endpoints marked verified. */
function staleScout(): ScoutState {
  const at = "2026-12-02T03:00:00.000Z";
  const row = (provider: string, model: string, latencyMs: number) => ({ provider, model, status: "verified" as const, firstSeen: at, lastSeen: at, lastChecked: at, verifiedAt: at, latencyMs, misses: 0, fails: 0 });
  const models: ScoutState["models"] = {};
  for (const [provider, ids] of Object.entries({
    openrouter: ["openrouter/free", "nvidia/nemotron-3-ultra-550b-a55b:free", GOOD, "openrouter/auto"],
    kilo: ["kilo-auto/free", "openrouter/free", "nvidia/nemotron-3.5-super-vl:free", KILO_GOOD, "kilo/auto"],
  })) ids.forEach((id, i) => (models[`${provider}/${id}`] = row(provider, id, 100 + i)));
  const scan = (provider: string) => ({ listed: 5, candidates: 5, verified: 5, probes: 0, terms: TERMS[provider]!, at });
  return { version: 1, lastRunAt: at, models, providers: { openrouter: scan("openrouter"), kilo: scan("kilo") } };
}

test("E-43 cached scout choices: routers and trial models an older scout file calls verified never join, at start-up, on a refresh or when the list fails", async () => {
  for (const trial of ["skip", "keep"] as const) {
    assert.deepEqual(scoutChoice(staleScout(), "openrouter", trial), [GOOD], trial);
    assert.deepEqual(scoutChoice(staleScout(), "kilo", trial), [KILO_GOOD], trial);
    const seed = () => {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-scout-"));
      fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify(staleScout()), "utf8");
      return { IMPEX_MODEL_SCOUT: "on", IMPEX_SCOUT_TRIAL: trial, IMPEX_DATA_DIR: dataDir };
    };
    const lists: Lists = { openrouter: OR_MIXED, kilo: KILO_MIXED };
    const { app } = make(lists, seed());
    // Before today's list is read the file from an earlier day gives OpenRouter no model: only the list shows a zero price.
    assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[], [KILO_GOOD]], `start-up, ${trial}`);
    await app.discoverModels();
    assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[GOOD], [KILO_GOOD]], `refresh, ${trial}`);
    lists.openrouter = "down";
    lists.kilo = "down";
    await app.discoverModels();
    assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[], [KILO_GOOD]], `list unreadable, ${trial}`);
    app.close();
    // Only ineligible models are still listed: the scout's concrete ones are gone, the rest never count.
    const none = make({ openrouter: OR_INELIGIBLE, kilo: KILO_INELIGIBLE }, seed());
    await none.app.discoverModels();
    assert.deepEqual([chain(none.app, "openrouter"), chain(none.app, "kilo")], [[], []], `ineligible-only, ${trial}`);
    none.app.close();
  }
  // A model the scout verified on an earlier day leaves when today's list prices it or marks it a trial endpoint:
  // on a gateway only what the list itself shows as free counts, also with IMPEX_SCOUT_TRIAL=keep.
  const changed = staleScout();
  const at = changed.lastRunAt!;
  for (const [provider, id] of [["openrouter", "vendor/costly:free"], ["openrouter", "vendor/unpriced:free"], ["kilo", "vendor/trial-hosted:free"], ["kilo", "vendor/paid"]] as const) {
    changed.models[`${provider}/${id}`] = { provider, model: id, status: "verified", firstSeen: at, lastSeen: at, lastChecked: at, verifiedAt: at, latencyMs: 50, misses: 0, fails: 0 };
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-scout-"));
  fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify(changed), "utf8");
  const repriced = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_MODEL_SCOUT: "on", IMPEX_SCOUT_TRIAL: "keep", IMPEX_DATA_DIR: dataDir });
  await repriced.app.discoverModels();
  assert.deepEqual([chain(repriced.app, "openrouter"), chain(repriced.app, "kilo")], [[GOOD], [KILO_GOOD]]);
  repriced.app.close();
  // A file in which nothing eligible was ever verified gives no opinion: the choice by name (also held) stands.
  const only = staleScout();
  for (const key of Object.keys(only.models)) if (key.endsWith(GOOD) || key.endsWith(KILO_GOOD)) delete only.models[key];
  assert.deepEqual([scoutChoice(only, "openrouter", "keep"), scoutChoice(only, "kilo", "keep")], [undefined, undefined]);
});

test("E-43 the scout never tests a gateway's router or NVIDIA-hosted model, so none can become verified again", async () => {
  const j = (provider: string, r: Record<string, unknown>, trial: "skip" | "keep" = "skip") => {
    const v = judge(provider, r, trial)!;
    return v.status ? `${v.status}: ${v.reason}` : "candidate";
  };
  for (const trial of ["skip", "keep"] as const) {
    assert.equal(j("openrouter", { id: "openrouter/free", pricing: FREE, supported_parameters: ["tools"] }, trial), "unsuitable: a router that picks the model per request");
    assert.equal(j("kilo", { id: "kilo-auto/free", isFree: true, pricing: FREE, supported_parameters: ["tools"] }, trial), "unsuitable: a router that picks the model per request");
    assert.equal(j("kilo", { id: "openrouter/free", isFree: true, pricing: FREE }, trial), "unsuitable: a router that picks the model per request");
    assert.equal(j("openrouter", { id: "nvidia/nemotron-3-ultra:free", pricing: FREE }, trial), "terms: trial / evaluation use only");
    assert.equal(j("kilo", { id: "nvidia/nemotron-3-ultra:free", isFree: true, pricing: FREE }, trial), "terms: trial / evaluation use only");
    assert.equal(j("kilo", { id: "vendor/trial-hosted:free", isFree: true, pricing: FREE, description: "Trial use only - do not submit personal data" }, trial), "terms: trial / evaluation use only");
    assert.equal(j("openrouter", { id: "vendor/trial-hosted:free", pricing: FREE, description: "Trial use only" }, trial), "terms: trial / evaluation use only");
    assert.equal(j("openrouter", { id: GOOD, pricing: FREE, supported_parameters: ["tools"] }, trial), "candidate");
    assert.equal(j("kilo", { id: KILO_GOOD, isFree: true, pricing: FREE, supported_parameters: ["tools"] }, trial), "candidate");
  }
  // IMPEX_SCOUT_TRIAL still speaks for NVIDIA's own provider.
  assert.deepEqual([j("nvidia", { id: "meta/llama-3.3-70b-instruct" }, "skip"), j("nvidia", { id: "meta/llama-3.3-70b-instruct" }, "keep")], ["terms: trial / evaluation use only", "candidate"]);
  // The scout through the app: with the stale file and a mixed list, only the concrete models are ever called.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-scout-"));
  fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify(staleScout()), "utf8");
  const pass: FakeStep[] = [{ reply: "", toolCalls: [{ id: "c1", name: "add", input: { a: 17, b: 25 } }] }, { reply: "42" }];
  const { app, openrouter, kilo } = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_MODEL_SCOUT: "on", IMPEX_SCOUT_TRIAL: "keep", IMPEX_DATA_DIR: dataDir }, { steps: [...pass, ...pass], kiloSteps: [...pass, ...pass, ...pass, ...pass] });
  await app.discoverModels();
  await app.runModelScout({ sweep: true });
  const asked = [...openrouter.calls, ...kilo.calls].map((c) => c.model.id);
  assert.ok(asked.length > 0);
  assert.deepEqual(asked.filter((id) => BANNED.test(id)), []);
  assertClean(app, "after a scout run");
  assert.ok(chain(app, "openrouter").includes(GOOD));
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "model-scout.json"), "utf8")) as ScoutState;
  assert.equal(saved.models["openrouter/openrouter/free"]!.status, "unsuitable");
  assert.equal(saved.models["kilo/kilo-auto/free"]!.status, "unsuitable");
  assert.equal(saved.models["kilo/nvidia/nemotron-3.5-super-vl:free"]!.status, "terms");
  app.close();
});

// --- The independent audit's findings on the first version (Codex, 2026-12-04) ------------------------------------

const QWEN = "qwen/qwen3-coder:free";
const PASS: FakeStep[] = [{ reply: "", toolCalls: [{ id: "c1", name: "add", input: { a: 17, b: 25 } }] }, { reply: "42" }];
function seedScout(state: ScoutState): string {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trial-scout-"));
  fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify(state), "utf8");
  return dataDir;
}

test("E-43 audit, cached models before the price check: a scout file never puts an OpenRouter model in the chain before today's list is read, and no call is made", async () => {
  const env = { IMPEX_MODEL_SCOUT: "on", IMPEX_DATA_DIR: seedScout(staleScout()), IMPEX_MODEL_ORDER: "openrouter" };
  // The model the file calls verified has a price today.
  const priced = OR_MIXED.map((m) => (m.id === GOOD ? { ...m, pricing: { prompt: "0.000001", completion: "0.000002" } } : m));
  const { app, openrouter } = make({ openrouter: priced, kilo: KILO_MIXED }, env, { steps: [{ reply: "billed" }] });
  assert.deepEqual(chain(app, "openrouter"), [], "before the list is read");
  await assert.rejects(app.router.complete({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, sessionId: "t" }));
  assert.equal(openrouter.calls.length, 0, "no OpenRouter model is called on the word of an old file");
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter"), [], "the list prices it: it stays out");
  assert.equal(openrouter.calls.length, 0);
  app.close();
});

test("E-43 audit, Kilo override: a model fixed in .env is held by the list like any other (trial-marked, priced, unlisted or unreadable: not used)", async () => {
  for (const id of ["vendor/trial-hosted:free", "vendor/paid", "vendor/not-listed:free"]) {
    const { app, kilo } = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_KILO_MODEL: id, IMPEX_MODEL_ORDER: "kilo" }, { kiloSteps: [{ reply: "from a trial endpoint" }] });
    assert.deepEqual(chain(app, "kilo"), [], `${id} before the list is read`);
    await app.discoverModels();
    assert.deepEqual(chain(app, "kilo"), [], `${id} after the list is read`);
    await assert.rejects(app.router.complete({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, sessionId: "t" }));
    assert.equal(kilo.calls.length, 0, id);
    app.close();
  }
  // The list cannot be read: nothing shows the fixed model is free there, so it waits.
  const down = make({ openrouter: "down", kilo: "down" }, { IMPEX_KILO_MODEL: "recursive/flint-v1.1:free" });
  await down.app.discoverModels();
  assert.deepEqual(chain(down.app, "kilo"), []);
  down.app.close();
  // The scout does not take a fixed Kilo model's place, and still checks the provider's list.
  const fixed = make({ openrouter: OR_MIXED, kilo: KILO_MIXED }, { IMPEX_KILO_MODEL: "recursive/flint-v1.1:free", IMPEX_MODEL_SCOUT: "on", IMPEX_DATA_DIR: seedScout(staleScout()) });
  assert.deepEqual(chain(fixed.app, "kilo"), []);
  await fixed.app.discoverModels();
  assert.deepEqual(chain(fixed.app, "kilo"), ["recursive/flint-v1.1:free"]);
  fixed.app.close();
});

test("E-43 audit, conflicting price records: a model listed twice, free and priced (or free and trial), is not free in either order", async () => {
  const orPaid = { id: GOOD, pricing: { prompt: "0.000001", completion: "0" }, supported_parameters: ["tools"] };
  const orFree = { id: GOOD, pricing: FREE, supported_parameters: ["tools"] };
  const other = { id: QWEN, pricing: FREE, supported_parameters: ["tools"] };
  const kiloFree = { id: KILO_GOOD, isFree: true, pricing: FREE, supported_parameters: ["tools"] };
  const kiloPaid = { id: KILO_GOOD, isFree: false, pricing: { prompt: "0.1", completion: "0.2" }, supported_parameters: ["tools"] };
  const kiloTrial = { ...kiloFree, description: "Trial use only - do not submit personal data" };
  const flint = { id: "recursive/flint-v1.1:free", isFree: true, pricing: FREE, supported_parameters: ["tools"] };
  for (const [openrouter, kilo] of [
    [[orFree, orPaid, other], [kiloFree, kiloPaid, flint]],
    [[orPaid, orFree, other], [kiloPaid, kiloFree, flint]],
    [[orFree, other, orPaid, orFree], [kiloFree, flint, kiloTrial, kiloFree]],
  ]) {
    const { app } = make({ openrouter: openrouter!, kilo: kilo! });
    await app.discoverModels();
    assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[QWEN], ["recursive/flint-v1.1:free"]]);
    app.close();
    // The same list with a fixed model and with the scout's word for it.
    const fixed = make({ openrouter: openrouter!, kilo: kilo! }, { IMPEX_OPENROUTER_MODEL: GOOD, IMPEX_KILO_MODEL: KILO_GOOD });
    await fixed.app.discoverModels();
    assert.deepEqual([chain(fixed.app, "openrouter"), chain(fixed.app, "kilo")], [[], []]);
    fixed.app.close();
    const scouted = make({ openrouter: openrouter!, kilo: kilo! }, { IMPEX_MODEL_SCOUT: "on", IMPEX_DATA_DIR: seedScout(staleScout()) });
    await scouted.app.discoverModels();
    assert.deepEqual([chain(scouted.app, "openrouter"), chain(scouted.app, "kilo")], [[], []]);
    scouted.app.close();
    // The scout itself never tests such a model, so it cannot become verified.
    const asked: string[] = [];
    const { state } = await runScout({
      sources: [{ id: "openrouter", list: async () => openrouter!, budget: 10, gapMs: 0 }, { id: "kilo", list: async () => kilo!, budget: 10, gapMs: 0 }],
      call: async (provider, model) => (asked.push(`${provider}/${model}`), { ok: false, kind: "SERVER", message: "down", ms: 1 }),
      sleep: async () => {},
    });
    assert.deepEqual(asked.filter((k) => k.endsWith(GOOD) || k.endsWith(KILO_GOOD)), []);
    assert.equal(state.models[`openrouter/${GOOD}`]!.status, "not-free");
    assert.notEqual(state.models[`kilo/${KILO_GOOD}`]!.status, "unchecked");
  }
});

test("E-43 audit, refresh races: an older list that arrives after a newer one does not put back what the newer list dropped", async () => {
  // Each read of a list waits for its own release, so the test decides the order in which they arrive.
  const waiting: Array<{ url: string; release: (data: unknown[] | "down") => void }> = [];
  const gated = ((url: string) => new Promise<Response>((resolve) => waiting.push({ url: String(url), release: (data) => resolve(data === "down" ? json({ error: "unavailable" }, 503) : json({ data })) }))) as typeof globalThis.fetch;
  const take = (host: string) => {
    const at = waiting.findIndex((w) => w.url.includes(host));
    assert.ok(at >= 0, `a read of ${host} is waiting`);
    return waiting.splice(at, 1)[0]!.release;
  };
  const tick = () => new Promise((r) => setImmediate(r));
  const { app } = make({}, {}, { fetch: gated });
  const repriced = { id: QWEN, pricing: { prompt: "0.5", completion: "0.5" }, supported_parameters: ["tools"] };
  const older = app.discoverModels();
  await tick();
  const [oldOr, oldKilo] = [take("openrouter.ai"), take("kilo.ai")];
  const newer = app.discoverModels();
  await tick();
  // The newer read answers first: QWEN has a price now and Kilo's flint is gone. Then the older read arrives.
  take("openrouter.ai")([...OR_MIXED, repriced]);
  take("kilo.ai")(KILO_MIXED.filter((m) => m.id !== "recursive/flint-v1.1:free"));
  await newer;
  assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[GOOD], [KILO_GOOD]]);
  oldOr([...OR_MIXED, { ...repriced, pricing: FREE }]);
  oldKilo(KILO_MIXED);
  await older;
  assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[GOOD], [KILO_GOOD]], "the late, older lists changed nothing");
  // An older read that fails late does not empty what the newer read chose either.
  const failing = app.discoverModels();
  await tick();
  const [failOr, failKilo] = [take("openrouter.ai"), take("kilo.ai")];
  const good = app.discoverModels();
  await tick();
  take("openrouter.ai")(OR_MIXED);
  take("kilo.ai")(KILO_MIXED);
  await good;
  failOr("down");
  failKilo("down");
  await failing;
  assert.deepEqual([chain(app, "openrouter"), chain(app, "kilo")], [[GOOD], [KILO_GOOD, "recursive/flint-v1.1:free"]]);
  app.close();
});

test("E-43 audit, refresh races: two scout runs at once are one run (one set of test calls, one file written)", async () => {
  const lists: Lists = { openrouter: OR_MIXED, kilo: [] };
  const { app, openrouter } = make(lists, { IMPEX_MODEL_SCOUT: "on", IMPEX_MODEL_ORDER: "openrouter" }, { steps: [...PASS, ...PASS] });
  await app.discoverModels();
  const [a, b] = await Promise.all([app.runModelScout(), app.runModelScout()]);
  assert.equal(a, b);
  assert.equal(openrouter.calls.length, 2, "the one candidate was tested once");
  // The next run is a new one.
  assert.notEqual(await app.runModelScout(), a);
  app.close();
});

test("E-43 audit, dispatch-time eligibility: a model a refresh removed while a request was under way is not called by that request", async () => {
  const lists: Lists = { openrouter: [...OR_MIXED, { id: QWEN, pricing: FREE, supported_parameters: ["tools"] }], kilo: [] };
  // The first model is slow and then fails; the others would answer.
  const { app, openrouter } = make(lists, { IMPEX_MODEL_ORDER: "openrouter" }, { steps: [{ delayMs: 60, then: { fail: { status: 500 } } }, { reply: "from a model that was removed" }, { reply: "from a model that was removed" }] });
  await app.discoverModels();
  assert.equal(chain(app, "openrouter").length, 2);
  const request = app.router.complete({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, sessionId: "t" });
  request.catch(() => {});
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(openrouter.calls.length, 1, "the first call is under way");
  // Meanwhile the list changes: every OpenRouter model now has a price or is a router.
  lists.openrouter = OR_INELIGIBLE;
  await app.discoverModels();
  assert.deepEqual(chain(app, "openrouter"), []);
  await assert.rejects(request, /All model providers failed/);
  assert.equal(openrouter.calls.length, 1, "no model that left the rotation was called afterwards");
  // A model that is back on the list is called again.
  lists.openrouter = OR_MIXED;
  await app.discoverModels();
  const reply = await app.router.complete({ system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, sessionId: "t" });
  assert.equal(reply.model, GOOD);
  app.close();
});
