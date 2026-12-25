// ADR-0175: more free capacity for the public line. Per-model allowances, rotation, a model resting on its own 429,
// a plain-text answer when every tool-capable model is resting, keyless endpoints only when named, the probe and the
// policy-file builder. All mocked: nothing here calls a provider (the live run is `npm run models:probe`).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { buildBrokerFile } from "../../src/billing/policy-builder.ts";
import { modelBroker, ModelPool, modelTransports } from "../../src/billing/model-broker.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { BROKER_PROVIDERS, FREE_PROVIDERS, TEXT_ONLY_PROVIDERS } from "../../src/models/free-providers.ts";
import { enumerateTargets, probeModel, runProbe, summarizeProbe, type ProbeResult } from "../../src/models/probe.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { ModelGate, providerPolicies, type Candidate, type ProviderPolicy } from "../../src/public/model-gate.ts";
import { createPlatform } from "../../src/public/platform.ts";

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const allowed = (provider: string, requestsPerDay = 1000): ProviderPolicy =>
  ({ provider, endUsers: "allowed", reviewedOn: "2026-12-09", trainsOnPrompts: false, pool: { requestsPerDay, tokensPerDay: 10_000_000 } });
const free = (provider: string, model: string, extra: Partial<Candidate> = {}): Candidate => ({ provider, model, price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true, ...extra });
const ok = (text = "hello"): AdapterResult => ({ text, model: "m", stopReason: "end", tokens: { input: 40, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

function gateOf(candidates: Candidate[], policies = [allowed("g")]) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  let now = T0;
  const gate = new ModelGate({ accounts, policies, candidates, user: { requestsPerDay: 1000, tokensPerDay: 10_000_000 }, settings: () => ({ inferenceOff: false, disabledProviders: new Set() }), now: () => now });
  return { gate, tick: (ms: number) => { now += ms; } };
}
const ask = (o: Record<string, unknown> = {}) => ({ account: "u1", text: "hi", estTokens: 500, needsTools: false, private: false, ...o });

test("a model's own daily allowance is used up alone: its siblings keep serving", () => {
  const { gate } = gateOf([free("g", "flash", { pool: { requestsPerDay: 2, tokensPerDay: 1_000_000 } }), free("g", "lite")]);
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) { const c = gate.choose(ask()); assert.ok(c.ok, `turn ${i}`); seen.push(c.ok ? c.candidate.model : ""); }
  assert.ok(seen.filter((m) => m === "flash").length <= 2, `flash served ${seen.filter((m) => m === "flash").length} times with a pool of 2 (0.9 safety = 1)`);
  assert.ok(seen.includes("lite"));
});

test("same-tier models rotate: the least used goes first, so no pool is emptied while another sits idle", () => {
  const { gate } = gateOf([free("g", "a", { pool: { requestsPerDay: 100, tokensPerDay: 10_000_000 } }), free("g", "b", { pool: { requestsPerDay: 100, tokensPerDay: 10_000_000 } }), free("g", "c", { pool: { requestsPerDay: 100, tokensPerDay: 10_000_000 } })]);
  const count: Record<string, number> = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 30; i++) { const c = gate.choose(ask()); if (c.ok) count[c.candidate.model]!++; }
  assert.deepEqual(Object.values(count).sort(), [10, 10, 10], JSON.stringify(count));
});

test("a model that answered 429 rests until its time, and 'provider/model' excludes only that model", () => {
  const { gate, tick } = gateOf([free("g", "a"), free("g", "b")]);
  gate.coolDown("g", "a", T0 + 60_000);
  for (let i = 0; i < 5; i++) { const c = gate.choose(ask()); assert.ok(c.ok && c.candidate.model === "b"); }
  tick(61_000);
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) { const c = gate.choose(ask()); if (c.ok) seen.add(c.candidate.model); }
  assert.deepEqual([...seen].sort(), ["a", "b"], "it is back after its rest");
  const only = gate.choose(ask({ exclude: new Set(["g/a"]) }));
  assert.ok(only.ok && only.candidate.model === "b");
  const none = gate.choose(ask({ exclude: new Set(["g/a", "g/b"]) }));
  assert.equal(none.ok, false);
});

test("the provider file's per-model pool is parsed, and unknown fields are still refused", () => {
  const raw = { providers: [{ provider: "g", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10, tokensPerDay: 1000 } }], models: [{ provider: "g", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 8000, tools: false, pool: { requestsPerDay: 5, tokensPerDay: 500 } }] };
  assert.deepEqual(providerPolicies(raw).candidates.find((c) => c.model === "m")?.pool, { requestsPerDay: 5, tokensPerDay: 500 });
  assert.throws(() => providerPolicies({ ...raw, models: [{ ...raw.models[0], pool: { requestsPerDay: 5, tokensPerDay: 500, extra: 1 } }] }));
});

function brokerOf(candidates: Candidate[], reply: (req: AdapterRequest) => Promise<AdapterResult>) {
  let now = T0;
  const calls: string[] = [];
  const pool = new ModelPool(new DatabaseSync(":memory:"));
  const broker = modelBroker({
    policies: () => ({ policies: [allowed("g", 100)], candidates }),
    transports: new Map([["g", { complete: async (req: AdapterRequest) => { calls.push(req.model.id); return reply(req); } }]]),
    pool, now: () => now,
  });
  return { broker, calls, pool, tick: (ms: number) => { now += ms; } };
}
const body = (model: string) => ({ provider: "g", model, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100 });

test("broker: a model whose own allowance is used up answers 'busy' for that model only, never 'pool-limit' for the provider", async () => {
  const { broker, calls } = brokerOf([free("g", "flash", { pool: { requestsPerDay: 2, tokensPerDay: 1_000_000 } }), free("g", "lite")], async () => ok());
  assert.equal((await broker.complete(body("flash"))).status, 200); // 0.9 * 2 floors to 1
  const second = await broker.complete(body("flash"));
  assert.equal(second.status, 429);
  assert.equal(!("text" in second.body) && second.body.error, "busy");
  assert.equal((await broker.complete(body("lite"))).status, 200, "its sibling is untouched");
  assert.deepEqual(calls, ["flash", "lite"], "the refused call never reached the provider");
  const usage = broker.usage().map((u) => `${u.provider}:${u.requests}`);
  assert.ok(usage.includes("g/flash:1") && usage.includes("g:2"), usage.join(" "));
});

test("broker: a provider 429 rests that model (a day quota for an hour at least) and spares the others", async () => {
  const { broker, calls, tick } = brokerOf([free("g", "flash"), free("g", "lite")], async (req) => {
    if (req.model.id === "flash") throw new ProviderFailure("rate limit (quotaId: GenerateRequestsPerDayPerProjectPerModel)", { status: 429, retryAfterMs: 20_000 });
    return ok();
  });
  assert.equal((await broker.complete(body("flash"))).status, 429);
  const again = await broker.complete(body("flash"));
  assert.equal(again.status, 429);
  assert.equal(calls.filter((c) => c === "flash").length, 1, "not asked again while it rests");
  assert.ok(!("text" in again.body) && (again.body.retryAfterMs ?? 0) > 3_000_000, "a per-day quota rests it about an hour, not 20 seconds");
  assert.equal((await broker.complete(body("lite"))).status, 200);
  tick(3_700_000);
  assert.equal((await broker.complete(body("flash"))).status, 429);
  assert.equal(calls.filter((c) => c === "flash").length, 2, "asked again after the rest");
});

test("broker: open endpoints are used only when the owner names them, with the service's own anonymous key", async () => {
  assert.equal(modelTransports({}).has("horde"), false);
  assert.equal(modelTransports({ IMPEX_BROKER_KEYLESS: "kilo" }).has("horde"), false);
  const seen: Array<{ url: string; auth: string | null }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
    return json({ id: "x", model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "hi" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } });
  }) as unknown as typeof fetch;
  const t = modelTransports({ IMPEX_BROKER_KEYLESS: "horde, kilo" }, fetchFn);
  assert.equal(t.has("horde"), true);
  assert.equal(t.has("kilo"), true);
  assert.equal(t.has("ovh"), false);
  await t.get("horde")!.complete({ model: { provider: "horde", id: "koboldcpp/x", maxOutputTokens: 100, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "t" }, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, signal: AbortSignal.timeout(5000) });
  assert.match(seen[0]!.url, /^https:\/\/oai\.aihorde\.net\/v1\/chat\/completions/);
  assert.equal(seen[0]!.auth, "Bearer 0000000000");
});

test("every provider the probe and broker know is typed, termed and free of paid hosts", () => {
  for (const p of BROKER_PROVIDERS) assert.match(p.baseUrl, /^https:\/\/|^http:\/\/127\.0\.0\.1/, p.id);
  assert.ok(TEXT_ONLY_PROVIDERS.every((p) => !FREE_PROVIDERS.some((f) => f.id === p.id)), "text-only providers never join the owner agent's rotation (it always sends tools)");
  assert.ok(FREE_PROVIDERS.some((p) => p.id === "zen") && FREE_PROVIDERS.some((p) => p.id === "meganova") && FREE_PROVIDERS.some((p) => p.id === "requesty"));
});

// ---- the probe

const list = (data: unknown[]) => json({ data });
function probeFetch(opts: { rateLimited?: Set<string>; noTools?: Set<string> } = {}) {
  const calls: string[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/models")) {
      if (u.includes("kilo.ai")) return list([{ id: "google/gemma-4-31b-it:free", isFree: true, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }, { id: "paid/model", isFree: false, pricing: { prompt: "1", completion: "1" } }, { id: "kilo-auto/free", isFree: true, pricing: { prompt: "0" } }]);
      if (u.includes("aihorde")) return list([{ id: "koboldcpp/gemma-4-E4B-it", context_length: 8192 }, { id: "koboldcpp/tiny", context_length: 1024 }]);
      return list([]);
    }
    const sent = JSON.parse(String(init?.body)) as { model: string; tools?: unknown[] };
    calls.push(`${sent.model}${sent.tools ? "+tools" : ""}`);
    if (opts.rateLimited?.has(sent.model)) return json({ error: { message: "Too many requests" } }, 429);
    const toolCall = sent.tools && !opts.noTools?.has(sent.model);
    return json({ id: "x", model: sent.model, choices: [{ index: 0, finish_reason: toolCall ? "tool_calls" : "stop", message: { role: "assistant", content: toolCall ? null : "OK", ...(toolCall ? { tool_calls: [{ id: "c1", type: "function", function: { name: "ping", arguments: "{\"value\":7}" } }] } : {}) } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test("the probe lists, filters to free chat models, and measures plain answers and tool calls", async () => {
  const { fn, calls } = probeFetch({ noTools: new Set(["koboldcpp/gemma-4-E4B-it"]) });
  const { results, listed } = await runProbe({
    providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], fetch: fn, sleep: async () => {}, now: () => Date.now(),
  });
  assert.equal(listed.kilo, 3);
  const by = Object.fromEntries(results.map((r) => [`${r.provider}/${r.model}`, r]));
  assert.deepEqual(Object.keys(by).sort(), ["horde/koboldcpp/gemma-4-E4B-it", "kilo/google/gemma-4-31b-it:free"], "no paid model, no router, no tiny-context model");
  assert.equal(by["kilo/google/gemma-4-31b-it:free"]!.tools, true);
  assert.equal(by["horde/koboldcpp/gemma-4-E4B-it"]!.status, "answered");
  assert.equal(by["horde/koboldcpp/gemma-4-E4B-it"]!.tools, false, "a model that answers in words when given a tool is measured text-only");
  assert.ok(calls.includes("google/gemma-4-31b-it:free+tools"));
  const s = summarizeProbe(results);
  assert.equal(s.verified, 2);
  assert.equal(s.withTools, 1);
  assert.equal(s.textOnly, 1);
  assert.equal(s.keyless, 2);
  assert.equal(s.privateOk, 0, "neither provider's terms rule out training");
});

test("a provider that keeps answering 429 is left alone for the rest of the run", async () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}:free`, isFree: true, pricing: { prompt: "0", completion: "0" } }));
  const calls: string[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return list(many);
    calls.push(JSON.parse(String(init?.body)).model);
    return json({ error: { message: "free usage limit reached" } }, 429);
  }) as unknown as typeof fetch;
  const { results } = await runProbe({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], only: ["kilo"], fetch: fn, sleep: async () => {} });
  assert.equal(calls.length, 3, "three refusals and it stops asking");
  assert.equal(results.filter((r) => r.status === "rate-limited").length, 3);
  assert.equal(results.filter((r) => r.status === "skipped").length, 5);
  assert.equal(summarizeProbe(results).verified, 0);
});

test("the probe never calls a router, a paid model or a model with no list entry; it does not count a skipped model as verified", async () => {
  const { fn } = probeFetch();
  const out = await enumerateTargets({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], only: ["kilo"], fetch: fn });
  assert.deepEqual(out.targets.map((t) => t.model), ["google/gemma-4-31b-it:free"]);
  const result = await probeModel(out.targets[0]!, { fetch: fn });
  assert.equal(result.status, "answered");
});

test("the probe carries the list's own context window into its result", async () => {
  const { fn } = probeFetch();
  const { results } = await runProbe({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], fetch: fn, sleep: async () => {} });
  assert.equal(results.find((r) => r.provider === "horde")!.context, 8192);
});

test("a tool call the provider refuses with 400 is text-only; a 429 on that call leaves tools unmeasured", async () => {
  const mk = (status: number) => (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return list([{ id: "m:free", isFree: true, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }]);
    const sent = JSON.parse(String(init?.body)) as { tools?: unknown[] };
    if (sent.tools) return json({ error: { message: "nope" } }, status);
    return json({ id: "x", model: "m:free", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "OK" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  }) as unknown as typeof fetch;
  const run = async (status: number) => (await runProbe({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], only: ["kilo"], fetch: mk(status), sleep: async () => {} })).results[0]!;
  assert.equal((await run(400)).tools, false);
  assert.equal((await run(429)).tools, null);
});

test("pacing and the call budget count every call a model costs, pictures included", async () => {
  const many = Array.from({ length: 4 }, (_, i) => ({ id: `m${i}-vl:free`, isFree: true, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"], architecture: { input_modalities: ["text", "image"] } }));
  const sleeps: number[] = [];
  const calls: number[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return list(many);
    const sent = JSON.parse(String(init?.body)) as { tools?: unknown[] };
    calls.push(1);
    return json({ id: "x", model: "m", choices: [{ index: 0, finish_reason: sent.tools ? "tool_calls" : "stop", message: { role: "assistant", content: sent.tools ? null : "OK", ...(sent.tools ? { tool_calls: [{ id: "c", type: "function", function: { name: "ping", arguments: "{\"value\":7}" } }] } : {}) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  }) as unknown as typeof fetch;
  const out = await runProbe({ providers: [{ id: "kilo", baseUrl: "https://api.kilo.ai/api/gateway" }], only: ["kilo"], fetch: fn, vision: true, sleep: async (ms) => { sleeps.push(ms); }, maxCalls: 6 });
  assert.ok(calls.length <= 6, `budget 6 but ${calls.length} calls were made`);
  assert.ok(out.results.some((r) => r.status === "skipped"), "the budget stopped the run");
  assert.ok(sleeps.every((ms) => ms >= 500));
  assert.equal(calls.length, 6, "two models at three calls each (plain, tools, picture) use the budget exactly");
});

// ---- the policy-file builder

const answered = (provider: string, model: string, tools: boolean | null = true): ProbeResult =>
  ({ provider, model, status: "answered", tools, vision: false, keyed: true, dataUse: "unknown", privateOk: false, ms: 10, at: "2026-12-09T00:00:00Z" });

test("the broker file builder adds new providers as unreviewed, keeps the owner's reviews, and measures tools", () => {
  const existing = {
    providers: [{ provider: "gemini", endUsers: "allowed", reviewedOn: "2026-12-05", source: "https://ai.google.dev/gemini-api/terms", trainsOnPrompts: true, pool: { requestsPerDay: 400, tokensPerDay: 500_000 } }],
    models: [{ provider: "gemini", model: "gemini-flash-latest", price: { input: 0, output: 0 }, tier: "strong", context: 1_000_000, tools: true, pool: { requestsPerDay: 99, tokensPerDay: 99_000 } }],
  };
  const { file, notes } = buildBrokerFile([
    answered("gemini", "gemini-flash-latest", true), answered("gemini", "gemma-4-31b-it", true), answered("gemini", "gemma-3-27b-it", false),
    answered("meganova", "mistralai/Mistral-Small-3.2-24B-Instruct-2506", true),
  ], { existing, today: "2026-12-09" });
  const gemini = file.providers.find((p) => p.provider === "gemini")!;
  assert.equal(gemini.endUsers, "allowed");
  assert.equal(gemini.pool.requestsPerDay, 400, "the owner's pool is untouched");
  const mega = file.providers.find((p) => p.provider === "meganova")!;
  assert.equal(mega.endUsers, "unreviewed");
  assert.equal(mega.trainsOnPrompts, "unknown");
  assert.ok(notes.some((n) => /meganova.*unreviewed/.test(n)));
  const m = (id: string) => file.models.find((c) => c.model === id)!;
  assert.deepEqual(m("gemini-flash-latest").pool, { requestsPerDay: 99, tokensPerDay: 99_000 }, "the file's own pool wins");
  assert.equal(m("gemma-3-27b-it").tools, false, "measured text-only");
  // an unmeasured tool test leaves the file's own value; a model new to the file takes the probe's listed context window
  const kept = buildBrokerFile([answered("gemini", "gemini-flash-latest", null)], { existing, today: "2026-12-09" });
  assert.equal(kept.file.models.find((c) => c.model === "gemini-flash-latest")!.tools, true, "tools: null does not overwrite");
  const ctx = buildBrokerFile([{ ...answered("horde", "koboldcpp/x", false), context: 4096 }, answered("horde", "koboldcpp/y", false)], { today: "2026-12-09" });
  assert.equal(ctx.file.models.find((c) => c.model === "koboldcpp/x")!.context, 4096, "the listed window, not a guess");
  assert.equal(m("gemma-4-31b-it").pool?.requestsPerDay, 5_000, "Gemma has its own, larger allowance");
  // every model is $0 and the whole file parses as the broker's own format
  assert.ok(file.models.every((c) => c.price?.input === 0 && c.price?.output === 0));
  assert.ok(providerPolicies(file).candidates.length >= file.models.length);
  // a provider is "allowed" only when the owner names it
  const named = buildBrokerFile([answered("kilo", "x:free")], { allow: ["kilo"], today: "2026-12-09" });
  assert.equal(named.file.providers[0]!.endUsers, "allowed");
});

// ---- the public turn: a model's own 429 and the plain-text fallback

function turnSetup(candidates: Candidate[], complete: (req: AdapterRequest) => Promise<unknown>, policies = [allowed("g")]) {
  const dir = mkdtempSync(join(tmpdir(), "impex-capacity-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const at = Date.now();
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => at,
    policies, candidates, sendCode: async () => true, providers: () => ({ complete: complete as never }),
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", at)!;
  platform.store.provision(account, at);
  const conversation = platform.store.tenant(account).createConversation("c", at).id;
  return { platform, account, conversation, done: () => { accounts.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const reply = (text: string) => ({ text, model: "m", stopReason: "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null });

test("a model that answers 429 rests alone: the same provider's other model answers the same turn", async () => {
  const tried: string[] = [];
  const s = turnSetup([free("g", "a"), free("g", "b")], async (req) => {
    tried.push(req.model.id);
    if (req.model.id === "a") throw new ProviderFailure("rate limit", { status: 429, retryAfterMs: 120_000 });
    return reply("from b");
  });
  const r = await s.platform.chat.turn(s.account, s.conversation, "hello");
  assert.equal(r.reply, "from b");
  const r2 = await s.platform.chat.turn(s.account, s.conversation, "again");
  assert.equal(r2.reply, "from b");
  assert.equal(tried.filter((m) => m === "a").length <= 1, true, `a was tried ${tried.filter((m) => m === "a").length} times`);
  s.done();
});

test("every model that takes tools is resting: a text-only model answers in plain words, without tools", async () => {
  const seen: Array<{ model: string; tools: number }> = [];
  const s = turnSetup([free("g", "withtools"), free("h", "textonly", { tools: false })], async (req) => {
    seen.push({ model: req.model.id, tools: req.tools?.length ?? 0 });
    if (req.model.id === "withtools") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 3_600_000 });
    return reply("plain answer");
  }, [allowed("g"), allowed("h")]);
  const r = await s.platform.chat.turn(s.account, s.conversation, "hello there");
  assert.equal(r.reply, "plain answer");
  const last = seen.at(-1)!;
  assert.equal(last.model, "textonly");
  assert.equal(last.tools, 0, "a model that cannot take tools is sent none");
  assert.ok(seen.filter((x) => x.model === "withtools").every((x) => x.tools > 0), "the tool-capable model was asked with tools");
  s.done();
});

// ---- last-resort providers (open endpoints, owner's choice 2026-12-09: "Allow, no private data")

const lastResort = (provider: string): ProviderPolicy =>
  ({ provider, endUsers: "allowed", reviewedOn: "2026-12-09", trainsOnPrompts: true, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 }, lastResort: true });

test("a last-resort provider is chosen only when no other provider can answer, whatever its tier or load", () => {
  const { gate } = gateOf([free("g", "busy", { tier: "efficient" }), free("k", "open", { tier: "strong" })], [allowed("g"), lastResort("k")]);
  for (let i = 0; i < 10; i++) {
    const c = gate.choose(ask({ text: "please analyze and compare these plans" })); // asks for the strong tier, which only "open" has
    assert.ok(c.ok && c.candidate.provider === "g", `turn ${i} went to ${c.ok ? c.candidate.provider : "none"}`);
  }
  const fallback = gate.choose(ask({ exclude: new Set(["g"]) }));
  assert.ok(fallback.ok && fallback.candidate.provider === "k");
  assert.equal(gate.choose(ask({ private: true, exclude: new Set(["g"]) })).ok, false, "a private request never reaches it");
});

test("the provider file refuses a last-resort provider that claims not to train on prompts", () => {
  const raw = (trainsOnPrompts: boolean | "unknown") => ({ providers: [{ provider: "k", endUsers: "allowed", trainsOnPrompts, pool: { requestsPerDay: 10, tokensPerDay: 1000 }, lastResort: true }], models: [] });
  assert.throws(() => providerPolicies(raw(false)));
  assert.equal(providerPolicies(raw("unknown")).policies[0]!.lastResort, true);
});

test("a last-resort provider gets only this message's words: no saved memory, earlier messages or tools", async () => {
  const seen: Array<{ provider: string; text: string; tools: number }> = [];
  const s = turnSetup([free("g", "main"), free("k", "open")], async (req) => {
    const provider = req.model.id === "main" ? "g" : "k";
    seen.push({ provider, text: JSON.stringify(req.messages), tools: req.tools?.length ?? 0 });
    if (provider === "g") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 3_600_000 });
    return reply("open answer");
  }, [allowed("g"), lastResort("k")]);
  const t = s.platform.store.tenant(s.account);
  t.remember({ layer: "rule", text: "My locker code is PINEAPPLE42", source: "user" });
  t.addMessage(s.conversation, "user", "an earlier private message MANGO77");
  const r = await s.platform.chat.turn(s.account, s.conversation, "what is a good name for a cat");
  assert.equal(r.reply, "open answer");
  const g = seen.find((x) => x.provider === "g")!, k = seen.find((x) => x.provider === "k")!;
  assert.ok(g.text.includes("PINEAPPLE42"), "the regular provider was given the saved context (the test would prove nothing otherwise)");
  assert.ok(!k.text.includes("PINEAPPLE42") && !k.text.includes("MANGO77"), "nothing saved or earlier reaches the open endpoint");
  assert.ok(k.text.includes("good name for a cat"));
  assert.equal(k.tools, 0, "no tools go to it, so it cannot read memory or mail through them");
  s.done();
});

test("E-1524: a message that says nothing without the talk before it never goes to a provider that cannot see that talk", async () => {
  const seen: { model: string; system: string }[] = [];
  const s = turnSetup([free("g", "main"), free("k", "open")], async (req) => {
    seen.push({ model: req.model.id, system: req.system });
    if (req.model.id === "main") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 3_600_000 });
    return reply("something made up");
  }, [allowed("g"), lastResort("k")]);
  const t = s.platform.store.tenant(s.account);
  t.addMessage(s.conversation, "user", "tell me a story about a fox");
  t.addMessage(s.conversation, "assistant", "Once there was a fox who lived by the river.");
  for (const text of ["continue", "no", "what about the second one", "make it shorter"]) {
    assert.notEqual((await s.platform.chat.turn(s.account, s.conversation, text)).reply, "something made up", text);
  }
  assert.ok(!seen.some((x) => x.model === "open"));
  await s.platform.chat.turn(s.account, s.conversation, "what is a good name for a cat");
  assert.match(seen.find((x) => x.model === "open")!.system, /You cannot see the earlier messages of this chat/);
  s.done();
});

test("a turn that has already used a tool never moves to a last-resort provider", async () => {
  const seen: string[] = [];
  let first = true;
  const s = turnSetup([free("g", "main"), free("k", "open")], async (req) => {
    seen.push(req.model.id);
    if (req.model.id === "main" && first) { first = false; return { ...reply(""), toolCalls: [{ id: "1", name: "search_memory", input: { query: "code" } }] }; }
    if (req.model.id === "main") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 3_600_000 });
    return reply("open answer");
  }, [allowed("g"), lastResort("k")]);
  const r = await s.platform.chat.turn(s.account, s.conversation, "what did I save about my code");
  assert.ok(!seen.includes("open"), `the open endpoint was asked: ${seen.join(",")}`);
  assert.notEqual(r.reply, "open answer");
  s.done();
});

test("the file builder marks named providers last resort and never as not training", () => {
  const r = buildBrokerFile([{ provider: "kilo", model: "x:free", status: "answered", tools: true, ms: 10 } as ProbeResult], { allow: ["kilo"], lastResort: ["kilo"], today: "2026-12-09" });
  const k = r.file.providers.find((p) => p.provider === "kilo")!;
  assert.equal(k.lastResort, true);
  assert.notEqual(k.trainsOnPrompts, false);
});

test("broker: a last-resort provider gets the long time limit its slow endpoints need; the others keep the short one", async () => {
  const slow = (req: AdapterRequest) => new Promise<AdapterResult>((resolve, reject) => {
    const t = setTimeout(() => resolve(ok("late")), 120);
    req.signal?.addEventListener("abort", () => { clearTimeout(t); reject(new ProviderFailure("timed out", { status: 504 })); });
  });
  const make = (policy: ProviderPolicy) => modelBroker({
    policies: () => ({ policies: [policy], candidates: [free(policy.provider, "m")] }),
    transports: new Map([[policy.provider, { complete: slow }]]), pool: new ModelPool(new DatabaseSync(":memory:")), timeoutMs: 40,
  });
  const req = (provider: string) => ({ provider, model: "m", system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 100 });
  assert.equal((await make(lastResort("k")).complete(req("k"))).status, 200);
  assert.notEqual((await make(allowed("g")).complete(req("g"))).status, 200);
});

test("the namespace relay's idle limit outlasts the broker's longest model call", async () => {
  const { readFileSync } = await import("node:fs");
  const relay = readFileSync(new URL("../../src/billing/broker-relay.ts", import.meta.url), "utf8");
  const idle = Number(/client\.setTimeout\(([\d_]+)/.exec(relay)?.[1]?.replace(/_/g, ""));
  assert.ok(idle > 110_000, `relay idle limit ${idle} ms cuts off a 110 s last-resort call`);
});
