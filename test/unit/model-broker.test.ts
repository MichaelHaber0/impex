import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { billingBroker } from "../../src/billing/broker.ts";
import { BillingFirewall } from "../../src/billing/firewall.ts";
import { brokerModels, toBrokerRequest } from "../../src/billing/model-broker-client.ts";
import { modelBroker, ModelPool, modelTransports } from "../../src/billing/model-broker.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { ModelGate, providerPolicies, type Candidate, type ProviderPolicy } from "../../src/public/model-gate.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const allowed = (provider: string, requestsPerDay = 100): ProviderPolicy =>
  ({ provider, endUsers: "allowed", reviewedOn: "2026-12-02", trainsOnPrompts: false, pool: { requestsPerDay, tokensPerDay: 1_000_000 } });
const free = (provider: string, model: string): Candidate => ({ provider, model, price: { input: 0, output: 0 }, tier: "efficient", context: 32_000, tools: true });
const ok = (text = "hello"): AdapterResult => ({ text, model: "m", stopReason: "end", tokens: { input: 40, output: 10, cacheRead: 0, cacheWrite: 0 }, native: { secret: "raw provider answer" } });
const ask = (o: Record<string, unknown> = {}) => ({ provider: "p1", model: "m", system: "be brief", messages: [{ role: "user", text: "hi" }], maxTokens: 200, ...o });

function setup(o: { policies?: ProviderPolicy[]; candidates?: Candidate[]; transports?: string[]; reply?: (req: AdapterRequest) => Promise<AdapterResult>; maxInFlight?: number; timeoutMs?: number; log?: (line: string) => void } = {}) {
  let now = T0;
  const calls: AdapterRequest[] = [];
  const db = new DatabaseSync(":memory:");
  const pool = new ModelPool(db);
  const transport = { complete: async (req: AdapterRequest) => { calls.push(req); return (o.reply ?? (async () => ok()))(req); } };
  const broker = modelBroker({
    policies: () => ({ policies: o.policies ?? [allowed("p1")], candidates: o.candidates ?? [free("p1", "m")] }),
    transports: new Map((o.transports ?? ["p1"]).map((id) => [id, transport])), pool, now: () => now, ...(o.maxInFlight ? { maxInFlight: o.maxInFlight } : {}), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}), ...(o.log ? { log: o.log } : {}),
  });
  return { broker, calls, pool, tick: (ms: number) => { now += ms; } };
}

test("the broker forwards only $0 models of providers reviewed for end users, from its own provider file", async () => {
  const { broker, calls } = setup({
    policies: [allowed("p1"), { ...allowed("p2"), endUsers: "unreviewed" }],
    candidates: [free("p1", "m"), { ...free("p1", "paid"), price: { input: 0.1, output: 0 } }, { ...free("p1", "unpriced"), price: undefined }, free("p2", "m")],
  });
  for (const [o, reason] of [[{ model: "paid" }, "not free"], [{ model: "unpriced" }, "price unknown"], [{ model: "absent" }, "model not listed"], [{ provider: "p2" }, "terms not reviewed for end users"]] as const) {
    const r = await broker.complete(ask(o));
    assert.equal(r.status, 403, JSON.stringify(o));
    assert.equal("reason" in r.body && r.body.reason, reason);
  }
  assert.equal(calls.length, 0, "nothing refused reached a provider");
  const r = await broker.complete(ask());
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.model.priceUsdPerMTok, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  assert.equal(r.status === 200 && r.body.text, "hello");
  assert.ok(!("native" in r.body), "the provider's raw answer never leaves the broker");
});

test("a provider the broker has no key for is refused, and so is anything outside the request shape", async () => {
  const { broker, calls } = setup({ policies: [allowed("p1"), allowed("p3")], candidates: [free("p1", "m"), free("p3", "m")] });
  assert.equal((await broker.complete(ask({ provider: "p3" }))).status, 503);
  for (const bad of [undefined, "x", ask({ maxTokens: 100_000 }), ask({ baseUrl: "https://evil.example" }), ask({ messages: [{ role: "user", text: "hi", images: [{ mediaType: "image/svg+xml", data: "AA" }] }] }), ask({ messages: [{ role: "system", text: "hi" }] }), ask({ messages: [] })]) {
    assert.equal((await broker.complete(bad)).status, 400, JSON.stringify(bad));
  }
  // Pictures are allowed since ADR-0170, but only to a model listed with vision (this one is not).
  assert.equal((await broker.complete(ask({ messages: [{ role: "user", text: "hi", images: [{ mediaType: "image/png", data: "AA" }] }] }))).status, 403);
  assert.equal(calls.length, 0);
});

test("the provider account's daily pool is kept below its allowance and resets the next UTC day", async () => {
  const { broker, tick } = setup({ policies: [allowed("p1", 10)] });
  for (let i = 0; i < 9; i++) assert.equal((await broker.complete(ask())).status, 200, `call ${i}`); // 90% of 10
  const r = await broker.complete(ask());
  assert.equal(r.status, 429);
  assert.equal("error" in r.body && r.body.error, "pool-limit");
  tick(DAY);
  assert.equal((await broker.complete(ask())).status, 200);
});

test("tokens are reserved before the call and corrected to what the provider reported", async () => {
  const { broker, pool } = setup();
  await broker.complete(ask());
  assert.deepEqual(pool.usage(T0).map((u) => [u.provider, u.requests, u.tokens]), [["p1", 1, 50]]);
});

test("a provider that reports a billing problem is stopped for the rest of the day; a failed call keeps its reservation", async () => {
  let fail: ProviderFailure | undefined = new ProviderFailure("insufficient_quota", { status: 402, billing: true });
  const { broker, pool, calls, tick } = setup({ reply: async () => { if (fail) throw fail; return ok(); } });
  assert.equal((await broker.complete(ask())).status, 502);
  assert.equal(pool.usage(T0)[0]!.tokens, Math.ceil(("be brief".length + 2) / 3.5) + 200);
  fail = undefined;
  const r = await broker.complete(ask());
  assert.equal(r.status, 503);
  assert.equal("error" in r.body && r.body.error, "stopped");
  assert.equal(calls.length, 1);
  tick(DAY);
  assert.equal((await broker.complete(ask())).status, 200);
});

test("provider errors map to statuses the conversation already understands", async () => {
  const cases: [ProviderFailure | Error, number][] = [
    [new ProviderFailure("slow down", { status: 429, retryAfterMs: 5000 }), 429],
    [new ProviderFailure("bad request", { status: 400 }), 400],
    [new ProviderFailure("bad key", { status: 401 }), 502],
    [new ProviderFailure("malformed tool call", { status: 400, badOutput: true }), 502],
    [new ProviderFailure("down", { status: 503 }), 502],
    [new Error("socket hang up"), 502],
  ];
  for (const [err, status] of cases) {
    const { broker } = setup({ reply: async () => { throw err; } });
    assert.equal((await broker.complete(ask())).status, status, err.message);
  }
});

test("E-2185: a failed call says why, in the answer and in one line of the log, without a word of what was said", async () => {
  const said: string[] = [];
  const why = async (reply: (req: AdapterRequest) => Promise<AdapterResult>) => {
    const { broker } = setup({ reply, timeoutMs: 40, log: (l: string) => { said.push(l); } });
    const r = await broker.complete(ask());
    return "reason" in r.body && r.body.reason;
  };
  assert.equal(await why(async () => { throw new ProviderFailure("overloaded: SECRET TEXT", { status: 503 }); }), "the provider said 503");
  assert.equal(await why((req) => new Promise((_, no) => { req.signal.addEventListener("abort", () => no(new ProviderFailure("SECRET TEXT", { transport: "abort" }))); })), "no answer in 0.04 s");
  assert.deepEqual(said, ["model call failed: p1/m: the provider said 503", "model call failed: p1/m: no answer in 0.04 s"]);
});

test("calls in flight per provider are limited", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { broker } = setup({ maxInFlight: 1, reply: async () => { await gate; return ok(); } });
  const first = broker.complete(ask());
  const second = await broker.complete(ask());
  assert.equal(second.status, 429);
  assert.equal("error" in second.body && second.body.error, "busy");
  release();
  assert.equal((await first).status, 200);
  assert.equal((await broker.complete(ask())).status, 200, "the slot is freed afterwards");
});

test("E-1617: a model may take longer over a step of a background job than while somebody waits", async () => {
  const slow = (req: AdapterRequest) => new Promise<AdapterResult>((done, fail) => { const t = setTimeout(() => done(ok("the report")), 150); req.signal.addEventListener("abort", () => { clearTimeout(t); fail(new Error("cut off")); }); });
  const { broker } = setup({ reply: slow, timeoutMs: 40 });
  assert.equal((await broker.complete(ask())).status, 502);
  const { model, ...job } = { ...ask(), model: { provider: "p1", id: "m" }, signal: AbortSignal.timeout(5_000), patient: true } as unknown as AdapterRequest;
  const r = await broker.complete(toBrokerRequest({ ...job, model }));
  assert.equal(r.status === 200 && r.body.text, "the report");
  assert.ok(!("patient" in toBrokerRequest({ ...job, model, patient: undefined } as unknown as AdapterRequest)), "a broker of the release before gets nothing new in a chat");
});

test("E-1620: a model that thinks first gets room for the report besides, as much as its provider takes in one request", async () => {
  // Live: 2,000 tokens were all thought away, and four models in a row handed in an empty report.
  const providers = ["kilo", "groq", "pollinations"], job = { patient: true, maxTokens: 2_000 };
  const { broker, calls, pool } = setup({ policies: providers.map((p) => allowed(p)), candidates: [...providers.map((p) => ({ ...free(p, "m"), context: 128_000 })), { ...free("kilo", "small"), context: 8_000 }], transports: [...providers] });
  for (const provider of providers) assert.equal((await broker.complete(ask({ provider, ...job }))).status, 200);
  assert.deepEqual(calls.map((c) => [c.model.provider, c.maxTokens]), [["kilo", 8_000], ["groq", 2_000], ["pollinations", 4_096]], "Groq counts the room for the answer against 8,000 tokens a minute and refuses more");
  await broker.complete(ask({ provider: "kilo", maxTokens: 2_000 }));
  assert.equal(calls.at(-1)!.maxTokens, 2_000, "in a chat somebody waits: there the time ends it first");
  await broker.complete(ask({ provider: "kilo", model: "small", ...job, messages: [{ role: "user", text: "a b c d ".repeat(1_750) }] }));
  assert.equal(calls.at(-1)!.maxTokens, 3_997, "never more than fits into the model beside what it is asked");
  assert.equal(pool.usage(T0).find((x) => x.provider === "kilo")?.tokens, 150, "and it is charged by what was used");
});

test("transports exist only for keys given to the broker, with base URLs fixed in code and no keyless endpoints", async () => {
  const urls: string[] = [];
  const stub = (async (url: string) => { urls.push(String(url)); return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), { status: 200 }); }) as unknown as typeof fetch;
  const t = modelTransports({ IMPEX_BROKER_GROQ_API_KEY: "k1", GEMINI_API_KEY: "not-for-the-broker", IMPEX_BROKER_CEREBRAS_API_KEY: "k2" }, stub);
  assert.deepEqual([...t.keys()].sort(), ["cerebras", "groq"]);
  await t.get("groq")!.complete({ model: { provider: "groq", id: "m", maxOutputTokens: 10, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "x" }, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 10, signal: AbortSignal.timeout(1000) });
  assert.deepEqual(urls, ["https://api.groq.com/openai/v1/chat/completions"]);
  assert.equal(modelTransports({}).size, 0);
});

test("the client sends only what the broker accepts: pictures (ADR-0170), no provider-native content", () => {
  const body = toBrokerRequest({
    model: { provider: "groq", id: "m", maxOutputTokens: 10, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "x" },
    system: "s", maxTokens: 10, signal: AbortSignal.timeout(10),
    messages: [{ role: "user", text: "hi", images: [{ mediaType: "image/png", data: "AA" }], native: { provider: "groq", content: 1 }, internal: true }],
  });
  assert.deepEqual(body, { provider: "groq", model: "m", system: "s", maxTokens: 10, messages: [{ role: "user", text: "hi", images: [{ mediaType: "image/png", data: "AA" }] }] });
});

async function platformThroughBroker(t: TestContext, policies: { gate: ProviderPolicy[]; broker: ProviderPolicy[] }) {
  const dir = mkdtempSync(join(tmpdir(), "impex-broker-"));
  const billing = new BillingFirewall(":memory:", () => []);
  const seen: AdapterRequest[] = [];
  const models = modelBroker({
    policies: () => ({ policies: policies.broker, candidates: [free("p1", "m")] }),
    transports: new Map([["p1", { complete: async (req: AdapterRequest) => { seen.push(req); return ok(`echo: ${req.messages.at(-1)!.text}`); } }]]),
    pool: new ModelPool(new DatabaseSync(":memory:")),
  });
  const server = billingBroker({ billing, subjectKey: "k", models, claimMetaMessage: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const accounts = new Accounts(":memory:", randomBytes(32));
  t.after(() => new Promise<void>((r) => server.close(() => { billing.close(); accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, policies: policies.gate, candidates: [free("p1", "m")],
    providers: brokerModels({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}` }),
  });
  const account = accounts.createPasswordAccount("a@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  platform.store.provision(account);
  const conversation = platform.store.tenant(account).createConversation("t").id;
  return { turn: (text: string) => platform.chat.turn(account, conversation, text), seen };
}

test("a public chat turn reaches the provider through the broker socket protocol and back", async (t) => {
  const { turn, seen } = await platformThroughBroker(t, { gate: [allowed("p1")], broker: [allowed("p1")] });
  const r = await turn("what is 2+2?");
  assert.equal(r.reply, "echo: what is 2+2?");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.model.id, "m");
});

test("when the broker's own file has not reviewed the provider, nothing reaches it even if the public gate allows it", async (t) => {
  const { turn, seen } = await platformThroughBroker(t, { gate: [allowed("p1")], broker: [] });
  const r = await turn("hello");
  assert.equal(seen.length, 0);
  assert.match(r.reply, /^My free AI models didn't answer just now\./); // it said "couldn't produce an answer" after six useless rounds (E-1366)
});

test("the owner's emergency stop holds past midnight UTC and covers providers keyed later", async () => {
  const { broker, pool, calls, tick } = setup();
  assert.equal((await broker.complete(ask())).status, 200);
  broker.stopAll();
  for (const wait of [0, DAY, 7 * DAY]) {
    tick(wait);
    const r = await broker.complete(ask());
    assert.equal(r.status, 503, `after ${wait} ms`);
    assert.equal("error" in r.body && r.body.error, "stopped");
  }
  assert.equal(calls.length, 1, "nothing reached a provider after the stop");
  // A provider whose key is added after the stop is stopped too ("*").
  assert.equal(pool.take("p9", 1, { requestsPerDay: 100, tokensPerDay: 1000 }, T0 + 9 * DAY), "stopped");
});

test("a model the owner's provider file prices is never also offered as the catalog's free entry", () => {
  const raw = {
    providers: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10, tokensPerDay: 1000 } }],
    models: [{ provider: "groq", model: "openai/gpt-oss-120b", price: { input: 0.15, output: 0.6 }, tier: "strong", context: 128_000, tools: true }],
  };
  const { candidates, policies } = providerPolicies(raw);
  const matches = candidates.filter((c) => c.provider === "groq" && c.model === "openai/gpt-oss-120b");
  assert.equal(matches.length, 1);
  assert.equal(ModelGate.refusal(matches[0]!, policies[0], false), "not free");
  assert.ok(candidates.some((c) => c.provider === "groq" && c.model !== "openai/gpt-oss-120b"), "other catalog models stay");
});

test("the broker refuses a catalog-free model the owner's file marks as paid", async () => {
  const raw = {
    providers: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10, tokensPerDay: 100_000 } }],
    models: [{ provider: "groq", model: "openai/gpt-oss-120b", price: { input: 0.15, output: 0.6 }, tier: "strong", context: 128_000, tools: true }],
  };
  const calls: AdapterRequest[] = [];
  const broker = modelBroker({
    policies: () => providerPolicies(raw),
    transports: new Map([["groq", { complete: async (req: AdapterRequest) => { calls.push(req); return ok(); } }]]),
    pool: new ModelPool(new DatabaseSync(":memory:")), now: () => T0,
  });
  const r = await broker.complete(ask({ provider: "groq", model: "openai/gpt-oss-120b" }));
  assert.equal(r.status, 403);
  assert.equal("reason" in r.body && r.body.reason, "not free");
  assert.equal(calls.length, 0);
});
