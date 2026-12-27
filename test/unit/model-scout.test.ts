// The model scout (ADR-0089): what counts as a free, allowed, usable model, the live test, the daily budget,
// models joining and leaving, and the rotation it gives the router.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { dailyModelScout } from "../../src/cli/boot.ts";
import { loadConfig } from "../../src/config/index.ts";
import { FREE_PROVIDERS, freeProvider } from "../../src/models/free-providers.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { judge, runScout, scoutChoice, summarize, testModel, type ProbeCall, type ProbeReply, type ScoutSource } from "../../src/models/scout.ts";
import { testApp } from "./helpers.ts";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const add = (a: unknown = 17, b: unknown = 25) => ({ id: "c1", name: "add", input: { a, b } });
const ok = (over: Partial<Extract<ProbeReply, { ok: true }>> = {}): ProbeReply => ({ ok: true, text: "", ms: 100, ...over });
const fail = (kind: Extract<ProbeReply, { ok: false }>["kind"], status?: number, message = "refused"): ProbeReply => ({ ok: false, kind, message, ms: 50, ...(status ? { status } : {}) });
/** A model that passes: the tool call, then "42". */
const passes = [ok({ toolCalls: [add()] }), ok({ text: "The result is 42." })];

/** A probe that answers from a script per model; records every call. */
function scripted(scripts: Record<string, ProbeReply[]>) {
  const calls: string[] = [];
  const call: ProbeCall = async (provider, model) => {
    calls.push(`${provider}/${model}`);
    const next = scripts[`${provider}/${model}`]?.shift();
    if (!next) throw new Error(`no script for ${provider}/${model}`);
    return next;
  };
  return { call, calls };
}
const source = (id: string, records: Array<Record<string, unknown>> | (() => Array<Record<string, unknown>>), budget = 50): ScoutSource =>
  ({ id, list: async () => (typeof records === "function" ? records() : records), budget, gapMs: 0 });
const day = (n: number) => () => Date.parse("2026-12-02T03:00:00Z") + n * 86_400_000;

test("judge: only free chat models with tool calls, room for a task and terms that allow the use", () => {
  const j = (provider: string, r: Record<string, unknown>, trial: "skip" | "keep" = "skip") => {
    const v = judge(provider, r, trial);
    return v?.status ? `${v.status}: ${v.reason}` : "candidate";
  };
  assert.equal(j("groq", { id: "openai/gpt-oss-120b", context_window: 131072 }), "candidate");
  assert.equal(j("groq", { id: "whisper-large-v3" }), "unsuitable: not a chat model");
  assert.equal(j("groq", { id: "openai/gpt-oss-safeguard-20b" }), "unsuitable: not a chat model");
  assert.equal(j("groq", { id: "allam-2-7b", context_window: 4096 }), "unsuitable: not a chat model");
  assert.equal(j("ovh", { id: "Olala-v1.0-translate", context_length: 8192 }), "unsuitable: not a chat model");
  assert.equal(j("ovh", { id: "Qwen2.5-VL-72B-Instruct", context_length: 16000 }), "unsuitable: context 16000 tokens");
  assert.equal(j("gemini", { id: "models/deep-research-max-preview-04-2026" }), "unsuitable: an agent product, not a chat model");
  assert.equal(j("gemini", { id: "models/gemini-3.8-flash" }), "candidate");
  assert.equal(j("gemini", { id: "models/gemini-3.8-flash-tts" }), "unsuitable: not a chat model");
  assert.equal(j("openrouter", { id: "a/b:free", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["temperature"] }), "unsuitable: no tool calls");
  assert.equal(j("openrouter", { id: "a/b", pricing: { prompt: "0", completion: "0" } }), "not-free: not a free model");
  assert.equal(j("openrouter", { id: "a/b:free", pricing: { prompt: "0", completion: "0.0001" } }), "not-free: its listed price is not zero");
  assert.equal(j("openrouter", { id: "a/b:free", pricing: { prompt: "0", completion: "0", discount: 0.5 }, supported_parameters: ["tools"] }), "candidate");
  assert.equal(j("openrouter", { id: "anthropic/claude-opus-5-5:free", pricing: { prompt: "0", completion: "0" } }), "unsuitable: Claude is never used through a free provider");
  assert.equal(j("kilo", { id: "x/y:free", isFree: false, pricing: { prompt: "0", completion: "0" } }), "not-free: not a free model");
  assert.equal(j("kilo", { id: "x/y:free", isFree: true, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }), "candidate");
  assert.equal(j("llm7", { id: "gpt-oss:20b", tier: "turbo", model_type: "chat", pricing: { input: 1 } }), "candidate"); // keyless: nothing to bill
  assert.equal(j("llm7", { id: "deepseek-v4-pro", tier: "pro", model_type: "chat" }), "unsuitable: not served without a key");
  assert.equal(j("llm7", { id: "mistral-nemo", tier: "turbo", model_type: "chat", tools_calling: false }), "unsuitable: no tool calls");
  // NVIDIA's free use is for evaluation only, also when another gateway resells it.
  assert.equal(j("nvidia", { id: "meta/llama-3.3-70b-instruct" }), "terms: trial / evaluation use only");
  assert.equal(j("nvidia", { id: "meta/llama-3.3-70b-instruct" }, "keep"), "candidate");
  assert.equal(j("openrouter", { id: "nvidia/nemotron-3-ultra:free", pricing: { prompt: "0", completion: "0" } }), "terms: trial / evaluation use only");
  assert.equal(j("kilo", { id: "x/y:free", isFree: true, pricing: { prompt: "0", completion: "0" }, description: "Trial use only - do not submit personal data" }), "terms: trial / evaluation use only");
  assert.equal(j("someone-new", { id: "great-model" }), "terms: terms not reviewed");
});

test("the live test: one tool call with the right arguments, then the answer; refusals sorted by what they mean", async () => {
  const run = async (replies: ProbeReply[], full = true) => {
    const { call, calls } = scripted({ "p/m": replies });
    const v = await testModel(call, "p", "m", full);
    return [v.status, v.reason ?? "", calls.length].join(" | ");
  };
  assert.equal(await run([...passes]), "verified |  | 2");
  assert.equal(await run([ok({ toolCalls: [add("17", "25")] }), ok({ text: "42" })]), "verified |  | 2"); // numbers as strings are fine
  assert.equal(await run([ok({ toolCalls: [{ id: "c", name: "add", input: '{"a":25,"b":17}' }] }), ok({ text: "42" })]), "verified |  | 2");
  assert.equal(await run([ok({ toolCalls: [add()] })], false), "verified |  | 1"); // a recheck is one call
  assert.equal(await run([ok({ text: "17 + 25 = 42" })]), "failed | did not call the tool | 1");
  assert.equal(await run([ok({ toolCalls: [add(17, 52)] })]), "failed | called the tool with the wrong arguments | 1");
  assert.equal(await run([ok({ toolCalls: [add()] }), ok({ text: "done" })]), "failed | did not give the answer after the tool | 2");
  assert.equal(await run([fail("RATE_LIMIT", 429, "Quota exceeded for metric: generate_content_free_tier_requests, limit: 0")]), "not-free | refused on the free tier | 1");
  assert.equal(await run([fail("BILLING", 402)]), "not-free | refused on the free tier | 1");
  assert.equal(await run([fail("RATE_LIMIT", 429, "Rate limit reached, try again in 20s")]), "busy | rate limit | 1");
  assert.equal(await run([fail("TIMEOUT")]), "busy | timeout | 1");
  assert.equal(await run([fail("CONFIG", 404)]), "unavailable | refused (404) | 1");
  assert.equal(await run([fail("BAD_REQUEST", 400)]), "failed | request refused (400) | 1");
  assert.equal(await run([ok({ toolCalls: [add()] }), fail("SERVER", 503)]), "busy | server | 2");
});

test("a scan tests new models strongest first within the provider's budget, and keeps the rest for the next day", async () => {
  const records = ["tiny-1b", "big-405b", "mid-70b"].map((id) => ({ id, supported_parameters: ["tools"], pricing: { prompt: "0", completion: "0" } }))
    .map((r) => ({ ...r, id: `${r.id}:free` }));
  const { call, calls } = scripted({ "openrouter/big-405b:free": [...passes], "openrouter/mid-70b:free": [...passes], "openrouter/tiny-1b:free": [...passes] });
  const first = await runScout({ sources: [source("openrouter", records, 5)], call, now: day(0), sleep: async () => {} });
  assert.deepEqual(calls, ["openrouter/big-405b:free", "openrouter/big-405b:free", "openrouter/mid-70b:free", "openrouter/mid-70b:free"]); // 5 calls allowed, a full test takes 2
  assert.deepEqual(first.report.added.sort(), ["openrouter/big-405b:free", "openrouter/mid-70b:free"]);
  assert.equal(first.state.models["openrouter/tiny-1b:free"]!.status, "unchecked");
  assert.deepEqual(first.report.providers.openrouter!.probes, 4);
  const second = await runScout({ sources: [source("openrouter", records, 5)], call, state: first.state, now: day(1), sleep: async () => {} });
  assert.deepEqual(second.report.added, ["openrouter/tiny-1b:free"]); // the verified ones are not tested again within a week
  assert.equal(calls.length, 6);
  assert.match(summarize(second.report), /^Model scout: 3 free models pass the test \(OpenRouter 3\)\. New: openrouter: tiny-1b:free\.$/);
});

test("a model the list prices or rules out is never tested, not even once (the sweep of 2026-12-02 called four paid ones)", async () => {
  const records = [
    { id: "a/free-one:free", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] },
    { id: "qwen/qwen3.5-397b-a17b", pricing: { prompt: "0.0000005", completion: "0.0000036" }, supported_parameters: ["tools"] },
    { id: "nvidia/nemotron-3-ultra:free", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] },
    { id: "b/small-context:free", pricing: { prompt: "0", completion: "0" }, context_length: 8192 },
  ];
  const { call, calls } = scripted({ "openrouter/a/free-one:free": [...passes, ok({ toolCalls: [add()] })] });
  const first = await runScout({ sources: [source("openrouter", records)], call, now: day(0), sleep: async () => {} });
  const later = await runScout({ sources: [source("openrouter", records)], call, state: first.state, now: day(30), sleep: async () => {} }); // week-old results are rechecked
  assert.deepEqual([...new Set(calls)], ["openrouter/a/free-one:free"]);
  assert.equal(later.state.models["openrouter/qwen/qwen3.5-397b-a17b"]!.status, "not-free");
});

test("a provider that wants payment for every model is held out, and comes back the day its free tier does", async () => {
  const records = [{ id: "gpt-oss-120b" }, { id: "qwen-3.8-27b" }];
  const pay = () => fail("BILLING", 402, "Payment required to access this resource.");
  const { call, calls } = scripted({ "cerebras/gpt-oss-120b": [pay(), pay(), ...passes], "cerebras/qwen-3.8-27b": [pay(), pay(), pay()] });
  const opts = { call, sleep: async () => {} };
  let r = await runScout({ ...opts, sources: [source("cerebras", records)], now: day(0) });
  assert.deepEqual(scoutChoice(r.state, "cerebras", "skip"), []); // held: not in the rotation at all
  r = await runScout({ ...opts, sources: [source("cerebras", records)], state: r.state, now: () => day(0)() + 3_600_000 });
  assert.equal(calls.length, 2); // not asked again within the day
  r = await runScout({ ...opts, sources: [source("cerebras", records)], state: r.state, now: day(1) });
  assert.deepEqual(scoutChoice(r.state, "cerebras", "skip"), []);
  r = await runScout({ ...opts, sources: [source("cerebras", records)], state: r.state, now: day(2) });
  assert.deepEqual(scoutChoice(r.state, "cerebras", "skip"), ["gpt-oss-120b"]);
  assert.deepEqual(r.report.added, ["cerebras/gpt-oss-120b"]);
});

test("the sweep tries again, once and after a rest, what a rate limit stopped", async () => {
  const { call, calls } = scripted({ "groq/a": [fail("RATE_LIMIT", 429, "slow down"), ...passes], "groq/b": [fail("TIMEOUT"), fail("TIMEOUT")] });
  const rests: number[] = [];
  const r = await runScout({ sources: [source("groq", [{ id: "a" }, { id: "b" }])], call, now: day(0), retryBusy: true, sleep: async (ms) => void rests.push(ms) });
  assert.deepEqual([r.state.models["groq/a"]!.status, r.state.models["groq/b"]!.status], ["verified", "busy"]);
  assert.equal(calls.length, 5);
  assert.ok(rests.includes(60_000));
});

test("the scout never calls an OpenRouter model that is not free, whatever the list said", async () => {
  const listing = { data: [{ id: "x/paid", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }] };
  const openrouter = new FakeProvider("openrouter", []);
  const { app } = testApp({}, { OPENROUTER_API_KEY: "or-key", IMPEX_MODEL_SCOUT: "on", IMPEX_KEYLESS: "off", IMPEX_SCOUT_TRIAL: "skip" }, {
    adapters: [openrouter, new FakeProvider("groq", [])],
    fetch: (async () => json(listing)) as typeof globalThis.fetch,
  });
  await app.runModelScout();
  assert.equal(openrouter.calls.length, 0);
});

test("models leave when they disappear or fail twice; a rate limit or an unreadable list removes nothing", async () => {
  let listed = ["a", "b"];
  const records = () => listed.map((id) => ({ id }));
  const { call } = scripted({
    "groq/a": [...passes, fail("RATE_LIMIT", 429, "slow down"), ok({ text: "no" }), ok({ text: "no" })],
    "groq/b": [...passes],
  });
  const opts = { call, sleep: async () => {} };
  let r = await runScout({ ...opts, sources: [source("groq", records)], now: day(0) });
  assert.deepEqual(r.report.added.sort(), ["groq/a", "groq/b"]);
  // b is gone from the list: out of the rotation at once, forgotten after two scans.
  listed = ["a"];
  r = await runScout({ ...opts, sources: [source("groq", records)], state: r.state, now: day(8) }); // a is a week old: rechecked, rate-limited
  assert.deepEqual([r.report.added, r.report.gone], [[], ["groq/b"]]);
  assert.equal(r.state.models["groq/a"]!.status, "verified");
  assert.ok(r.state.models["groq/b"]);
  r = await runScout({ ...opts, sources: [source("groq", records)], state: r.state, now: day(9) });
  assert.equal(r.state.models["groq/b"], undefined);
  // a fails once: still in; fails again a week later: out.
  r = await runScout({ ...opts, sources: [source("groq", records)], state: r.state, now: day(16) });
  assert.deepEqual([r.state.models["groq/a"]!.status, r.report.gone], ["verified", []]);
  r = await runScout({ ...opts, sources: [source("groq", records)], state: r.state, now: day(24) });
  assert.deepEqual([r.state.models["groq/a"]!.status, r.report.gone], ["failed", ["groq/a"]]);
  // A list that cannot be read changes nothing.
  const down: ScoutSource = { id: "groq", list: async () => { throw new Error("HTTP 503"); }, budget: 10, gapMs: 0 };
  const before = r.state;
  r = await runScout({ ...opts, sources: [down], state: before, now: day(25) });
  assert.deepEqual([r.report.added, r.report.gone, r.report.providers.groq!.listError], [[], [], "HTTP 503"]);
  assert.deepEqual(r.state.models, before.models);
});

test("scoutChoice: verified models, none for a trial-only provider, no opinion before anything is verified", async () => {
  const { call } = scripted({ "groq/a": [fail("TIMEOUT")] });
  const r = await runScout({ sources: [source("groq", [{ id: "a" }]), source("nvidia", [{ id: "meta/llama-3.3-70b-instruct" }])], call, now: day(0), sleep: async () => {} });
  assert.equal(scoutChoice(r.state, "groq", "skip"), undefined); // a timeout proves nothing: the old choice stands
  assert.deepEqual(scoutChoice(r.state, "nvidia", "skip"), []);
  assert.equal(scoutChoice(r.state, "mistral", "skip"), undefined); // never scanned
  assert.equal(r.state.models["nvidia/meta/llama-3.3-70b-instruct"]!.status, "terms");
});

test("Kilo is a keyless provider whose choice by name never takes a paid or trial-only model", () => {
  const kilo = freeProvider("kilo")!;
  assert.equal(kilo.keyless, true);
  assert.equal(kilo.avoid.test("nvidia/nemotron-3-ultra-550b-a55b:free"), true);
  assert.equal(kilo.usable!({ id: "a:free", isFree: true, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }), true);
  assert.equal(kilo.usable!({ id: "a", isFree: false, pricing: { prompt: "0.1" } }), false);
  assert.ok(loadConfig({ GROQ_API_KEY: "k" }).freeProviders.some((p) => p.id === "kilo"));
  assert.ok(!loadConfig({ GROQ_API_KEY: "k", IMPEX_KEYLESS: "off" }).freeProviders.some((p) => p.id === "kilo"));
  assert.ok(FREE_PROVIDERS.every((p) => !p.avoid.test(p.fallbackModel)));
});

test("with the scout on, the rotation is what passed the test; off, nothing changes", async () => {
  const listing = { data: [{ id: "models/gemini-3.8-flash" }, { id: "models/gemini-3.5-flash-lite" }, { id: "models/gemini-3.1-pro-preview" }, { id: "models/gemini-3.8-flash-tts" }] };
  const groqList = { data: [{ id: "openai/gpt-oss-120b", context_window: 131072 }, { id: "qwen/qwen3.8-27b", context_window: 131072 }] };
  const fetch = (async (url: string) => json(String(url).includes("groq") ? groqList : listing)) as typeof globalThis.fetch;
  const pass: FakeStep[] = [{ reply: "", toolCalls: [add()] }, { reply: "42" }];
  const geminiSteps: FakeStep[] = [...pass, ...pass, { fail: { status: 429, message: "Quota exceeded for metric: free_tier_requests, limit: 0" } }];
  const groqSteps: FakeStep[] = [...pass, { reply: "I can't use tools" }];
  const env = { IMPEX_MODEL_SCOUT: "on", IMPEX_KEYLESS: "off" };
  const { app, dataDir } = testApp({ gemini: geminiSteps, groq: groqSteps }, env, { fetch });
  await app.discoverModels();
  const r = await app.runModelScout();
  assert.equal(r.verified, 3);
  assert.deepEqual(app.models().filter((m) => m.provider === "gemini").map((m) => m.model).sort(), ["gemini-3.1-pro-preview", "gemini-3.8-flash"]);
  assert.deepEqual(app.models().filter((m) => m.provider === "groq").map((m) => m.model), ["openai/gpt-oss-120b"]);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "model-scout.json"), "utf8"));
  assert.equal(saved.models["gemini/gemini-3.5-flash-lite"].status, "not-free");
  assert.equal(saved.models["groq/qwen/qwen3.8-27b"].status, "failed");
  assert.ok(!JSON.stringify(saved).includes("SECRET")); // never a key in the file
  assert.match(r.summary, /3 free models pass the test \(Gemini 2, Groq 1\)/);
  // A restart reads the file: the verified models are the rotation from the first moment.
  const again = testApp({}, { ...env, IMPEX_DATA_DIR: dataDir });
  assert.deepEqual(again.app.models().filter((m) => m.provider === "gemini").map((m) => m.model).sort(), ["gemini-3.1-pro-preview", "gemini-3.8-flash"]);

  // Off: the same file is ignored and the choice by name stands.
  const off = testApp({}, { IMPEX_KEYLESS: "off" }, { fetch });
  fs.copyFileSync(path.join(dataDir, "model-scout.json"), path.join(off.dataDir, "model-scout.json"));
  await off.app.discoverModels();
  assert.ok(off.app.models().some((m) => m.provider === "gemini" && m.model === "gemini-3.5-flash-lite"));
});

test("the daily scout runs only when on, once a day, and speaks only when the rotation changed", async () => {
  const timers: Array<() => void> = [];
  const fake = { setTimeout: ((fn: () => void) => (timers.push(fn), { unref() {} })) as unknown as typeof setTimeout, clearTimeout: (() => {}) as typeof clearTimeout };
  const said: string[] = [];
  const closers: Array<() => void> = [];
  let runs = 0;
  const sweeps: boolean[] = [];
  let change = true;
  const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? process.env.TEMP ?? ".", "scout-"));
  const a = (on: boolean) => ({
    config: { ...loadConfig({ GROQ_API_KEY: "k", IMPEX_DATA_DIR: dataDir }), modelScout: on },
    logger: { warn() {} } as never,
    notifier: { notify: async (text: string) => (said.push(text), {} as never) } as never,
    runModelScout: async (o?: { sweep?: boolean }) => {
      runs++;
      sweeps.push(Boolean(o?.sweep));
      fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify({ lastRunAt: new Date().toISOString() }));
      return { at: "", added: change ? ["groq/a"] : [], gone: [], verified: 1, providers: {}, summary: "Model scout: 1 free model." };
    },
    onClose: (fn: () => void) => void closers.push(fn),
  });
  dailyModelScout(a(false), fake);
  assert.equal(timers.length, 0);
  dailyModelScout(a(true), fake);
  await timers.shift()!();
  assert.deepEqual([runs, said], [1, ["Model scout: 1 free model."]]);
  change = false;
  await timers.shift()!(); // an hour later: ran today already
  assert.equal(runs, 1);
  fs.writeFileSync(path.join(dataDir, "model-scout.json"), JSON.stringify({ lastRunAt: "2026-01-01T00:00:00Z" }));
  await timers.shift()!();
  assert.deepEqual([runs, said.length], [2, 1]); // nothing changed: nothing said
  assert.deepEqual(sweeps, [true, false]); // the first run ever is the big sweep
  for (const c of closers) c();
});
