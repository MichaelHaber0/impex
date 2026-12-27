// Requests a model can never take, and models that never answered (E-1544, E-1545). The refusals are copied from the four live
// coding tasks of 2026-12-22 (keyless models, isolated container); here they are answered by FakeProvider-like adapters or a
// stub fetch behind the real OpenAI-compatible adapter. No network, no real model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLedger, parseCeiling, sharedAllowance, type Ledger } from "../../src/models/limits.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { freeProvider } from "../../src/models/free-providers.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import { wireChars } from "../../src/models/providers/fit.ts";
import type { AdapterRequest, AdapterResult, CatalogEntry, ChatMessage, ModelRequest, ProviderAdapter, ProviderId, ToolSpec } from "../../src/models/types.ts";

const MINUTE = 60_000, HOUR = 3_600_000;
const POLLINATIONS = "Prompt too long for the free Classic API: 16,000 characters max (about 4,000 tokens), counting messages and tools. Shorten it, or use long prompts and every model with a Pollinations API key at https://enter.pollinations.ai/?";
const OVH = '{"message":"Prompt too long, max size allowed for unauthenticated users is 1000 characters","info":{"given":53265,"max":1000}}';
const SCALEDOWN = 'Provider returned error: {"detail":"At most 64 tools are supported per request."}';
const UPSTREAM = "Provider returned error: prime-intellect/intellect-4:free is temporarily rate-limited upstream. Please retry shortly, or add your own provider key to use your own limits: https://openrouter.ai/workspaces/default/byok";

const free = (provider: ProviderId, id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 4_096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });
const tool = (n: number, notes = 60): ToolSpec => ({ name: `tool_${n}`, description: `Does the job number ${n}. ${"More about it. ".repeat(Math.ceil(notes / 15))}`, inputSchema: { type: "object", properties: { path: { type: "string", description: "Where" }, text: { type: "string" } }, required: ["path"] } });
const tools = (n: number, notes?: number) => Array.from({ length: n }, (_, i) => tool(i, notes));
const request = (more: Partial<ModelRequest> = {}): ModelRequest => ({ system: "You are IMPEX. ".repeat(100), messages: [{ role: "user", text: "Fix the failing test." }], maxTokens: 4_096, sessionId: "s", ...more });

/** A router over adapters, with a clock that only moves when told to (or when the router waits). */
function rig(entries: CatalogEntry[], adapters: ProviderAdapter[], opts: { clock?: { t: number }; file?: string; ledger?: Ledger; maxWaitMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1544-"));
  const clock = opts.clock ?? { t: Date.parse("2026-12-22T23:00:00Z") };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const ledger = opts.ledger ?? createLedger({ now: () => clock.t, ...(opts.file ? { file: opts.file } : {}), defaults: (key) => { const p = freeProvider(key.slice(0, key.indexOf("/"))); return p?.ceiling ? { ceiling: p.ceiling } : undefined; } });
  const router = createRouter({
    candidates: entries, registry: createRegistry(adapters), ledger, logger, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }),
    timeoutMs: 1000, dailyBudgetUsd: 0, now: () => clock.t, sleep: async (ms) => { clock.t += ms; },
    ...(opts.maxWaitMs !== undefined ? { maxRateLimitWaitMs: opts.maxWaitMs } : {}),
  });
  return { router, ledger, clock };
}
/** Scripted models: `answer` returns the text or throws; every call is noted as `provider/model`. */
function scripted(answer: (key: string, req: AdapterRequest) => string, ...ids: ProviderId[]) {
  const asked: Array<{ key: string; tools: number }> = [];
  const adapters = ids.map((id): ProviderAdapter => ({
    id,
    async complete(req): Promise<AdapterResult> {
      const key = `${id}/${req.model.id}`;
      asked.push({ key, tools: req.tools?.length ?? 0 });
      return { text: answer(key, req), model: req.model.id, stopReason: "end", tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }, native: null };
    },
  }));
  return { adapters, asked, of: (key: string) => asked.filter((a) => a.key === key).length };
}
/** The real OpenAI-compatible adapter over a stub fetch that counts as Pollinations says it does: the JSON of messages and tools. */
function counting(id: ProviderId, most: number, words: string, status = 413, heavier = 1) {
  const sent: number[] = [];
  const fetchFn = (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(init!.body!) as { messages: unknown; tools?: unknown };
    const chars = Math.round((JSON.stringify(body.messages).length + (body.tools ? JSON.stringify(body.tools).length : 0)) * heavier);
    sent.push(chars);
    if (chars > most) return new Response(JSON.stringify({ error: { message: words } }), { status });
    return new Response(JSON.stringify({ choices: [{ message: { content: "done" }, finish_reason: "stop" }], usage: { prompt_tokens: 4_000, completion_tokens: 5 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { adapter: new OpenAiCompatProvider({ baseUrl: "https://x.test/v1", id, maxHistoryChars: freeProvider(id)?.requestChars ?? 60_000, fetch: fetchFn }), sent };
}
/** A coding conversation: `steps` calls whose results are source text, full of quotes and line breaks. */
function coding(steps: number, chars = 2_000): ChatMessage[] {
  const line = 'const a = require("./b.js");\n\tif (a["x"] === "\\n") return "y";\n';
  const out: ChatMessage[] = [{ role: "user", text: "Fix the failing test in this project and run it again." }];
  for (let i = 0; i < steps; i++) {
    out.push({ role: "assistant", text: "", toolCalls: [{ id: `call_${i}`, name: "tool_1", input: { path: `src/file${i}.js` } }] });
    out.push({ role: "tool", toolCallId: `call_${i}`, text: line.repeat(Math.ceil(chars / line.length)) });
  }
  return out;
}

test("E-1544: a refusal's stated ceiling is read, in characters or tools; other numbers are not taken for one", () => {
  assert.deepEqual(parseCeiling(`413: ${POLLINATIONS}`), { chars: 16_000 });
  assert.deepEqual(parseCeiling(`400: ${OVH}`), { chars: 1_000 });
  assert.deepEqual(parseCeiling(`400: ${SCALEDOWN}`), { tools: 64 });
  assert.deepEqual(parseCeiling("Invalid 'tools': array too long. Expected an array with maximum length 128, but got an array with length 140 instead."), { tools: 128 });
  assert.deepEqual(parseCeiling("This model supports a maximum of 32 tools."), { tools: 32 });
  for (const other of [
    "This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens. Please reduce the length of the messages.",
    "Request too large for model `x` on tokens per minute (TPM): Limit 8000, Used 0, Requested 12304.",
    "String should have at most 64 characters", // one field, not the request
    "tools.3.name: String should match pattern '^[a-zA-Z0-9_-]{1,64}$'",
    "Prompt too long",
    "Your prompt is too long. Tool names may have at most 64 characters.", // the number is about a name
    "Rate limit exceeded: at most 20 requests per minute",
    "At most 1 image is supported",
  ]) assert.equal(parseCeiling(other), undefined, other);
});

test("E-1544: a refused request (400) that states a ceiling is a size, not a bad request", async () => {
  const kind = async (status: number, message: string) => {
    const p = new OpenAiCompatProvider({ baseUrl: "https://x.test/v1", id: "kilo", fetch: (async () => new Response(JSON.stringify({ error: { message } }), { status })) as unknown as typeof fetch });
    try { await p.complete({ model: free("kilo", "m"), system: "s", messages: [{ role: "user", text: "x" }], maxTokens: 10, signal: new AbortController().signal }); } catch (e) { return (e as ProviderFailure).status; }
    return 0;
  };
  assert.equal(await kind(400, SCALEDOWN), 413);
  assert.equal(await kind(400, "Prompt too long, max size allowed for unauthenticated users is 1000 characters"), 413);
  assert.equal(await kind(422, "At most 64 tools are supported per request."), 413);
  assert.equal(await kind(400, "messages.3: tool_call_id not found"), 400);
  assert.equal(await kind(429, "Rate limit exceeded"), 429);
});

test("E-1544: a model that takes at most 64 tools is asked once with more, then only with 64 or fewer; asked anew after a day", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1544-")), "limits.json");
  const s = scripted((key, r) => { if (key === "kilo/scaledown/toolcall:free" && (r.tools?.length ?? 0) > 64) throw new ProviderFailure(SCALEDOWN, { status: 413 }); return "ok"; }, "kilo", "ovh");
  const entries = [free("kilo", "scaledown/toolcall:free"), free("ovh", "gpt-oss-120b")];
  const a = rig(entries, s.adapters, { file });
  for (let i = 0; i < 12; i++) { assert.equal((await a.router.complete(request({ tools: tools(70) }))).model, "gpt-oss-120b"); a.clock.t += 2 * MINUTE; }
  assert.equal(s.of("kilo/scaledown/toolcall:free"), 1, "one refusal says it");
  assert.equal((await a.router.complete(request({ tools: tools(64) }))).model, "scaledown/toolcall:free", "a request it can take still goes to it: it was never benched");
  const b = rig(entries, s.adapters, { file, clock: { t: a.clock.t + HOUR } }); // after a restart
  const before = s.of("kilo/scaledown/toolcall:free");
  const r = await b.router.complete(request({ tools: tools(70) }));
  assert.equal(s.of("kilo/scaledown/toolcall:free"), before, "kept across a restart");
  assert.match(r.attempts.find((x) => x.model === "scaledown/toolcall:free")?.detail ?? "", /at most 64 tools/);
  b.clock.t += 25 * HOUR; // what a provider allows can change
  await b.router.complete(request({ tools: tools(70) }));
  assert.equal(s.of("kilo/scaledown/toolcall:free"), before + 1);
});

test("E-1544: a model that takes 1,000 characters is asked once with IMPEX's prompt, and still answers a request that small", async () => {
  const s = scripted((key, r) => { if (key === "ovh/Qwen3.8-27B" && r.system.length + JSON.stringify(r.messages).length > 1_000) throw new ProviderFailure(OVH, { status: 413 }); return "ok"; }, "ovh", "kilo");
  const { router, clock } = rig([free("ovh", "Qwen3.8-27B"), free("kilo", "other")], s.adapters);
  for (let i = 0; i < 10; i++) { await router.complete(request()); clock.t += 2 * MINUTE; }
  assert.equal(s.of("ovh/Qwen3.8-27B"), 1);
  assert.equal((await router.complete(request({ system: "Say hello.", messages: [{ role: "user", text: "hi" }] }))).model, "Qwen3.8-27B");
});

test("E-1544: what Pollinations is sent stays under its 16,000 characters, counted as the JSON it receives", async () => {
  assert.deepEqual(freeProvider("pollinations")?.ceiling, { chars: 16_000 }, "known before the first call");
  for (const [steps, chars, count] of [[0, 0, 10], [1, 1_500, 20], [6, 2_000, 20], [12, 3_000, 25], [30, 900, 25]] as const) {
    const p = counting("pollinations", 16_000, POLLINATIONS);
    const { router } = rig([free("pollinations", "openai-fast")], [p.adapter]);
    const r = await router.complete(request({ messages: coding(steps, chars), tools: tools(count, 200) }));
    assert.equal(r.text, "done");
    assert.equal(p.sent.length, 1, `asked once, taken (${steps} steps, ${count} tools): ${p.sent}`);
    assert.ok(p.sent[0]! <= 16_000);
  }
});

test("E-1544: a request that cannot be made small enough for a ceiling is never sent, and the failure names the ceiling", async () => {
  const p = counting("pollinations", 16_000, POLLINATIONS);
  const { router } = rig([free("pollinations", "openai-fast")], [p.adapter]);
  const big = request({ system: "x".repeat(9_000), tools: tools(60, 200), messages: coding(3) });
  await assert.rejects(router.complete(big), (e: Error) => { assert.match(e.message, /Pollinations \(openai-fast\) takes? at most 16,000 characters in one request/); return true; });
  assert.deepEqual(p.sent, []);
  const s = scripted(() => "ok", "kilo");
  const two = rig([free("pollinations", "openai-fast"), free("kilo", "roomy")], [p.adapter, ...s.adapters]);
  assert.equal((await two.router.complete(big)).model, "roomy");
  assert.deepEqual(p.sent, []);
});

test("E-1544: refused although it was under the ceiling by IMPEX's count, a model is sent less from then on, not the same again", async () => {
  const p = counting("pollinations", 16_000, POLLINATIONS, 413, 1.12); // it counts 12% more than the JSON
  const s = scripted(() => "ok", "kilo");
  const { router, clock } = rig([free("pollinations", "openai-fast"), free("kilo", "roomy")], [p.adapter, ...s.adapters]);
  for (let i = 0; i < 10; i++) { await router.complete(request({ messages: coding(8 + i), tools: tools(20, 200) })); clock.t += 2 * MINUTE; }
  const refused = p.sent.filter((n) => n > 16_000).length;
  assert.ok(refused <= 3, `${refused} refusals: ${p.sent}`);
  assert.ok(p.sent.at(-1)! <= 16_000 && p.sent.length >= 8, `it answers again: ${p.sent}`);
});

test("E-1544: IMPEX's count of a request as JSON is the size really sent", async () => {
  const p = counting("pollinations", 10_000_000, "");
  const messages = coding(5);
  await p.adapter.complete({ model: free("pollinations", "m"), system: 'Say "hi".\nThen stop.', messages, tools: tools(12, 200), maxTokens: 10, signal: new AbortController().signal, budgetChars: 14_000 });
  const plain = wireChars('Say "hi".\nThen stop.', messages, tools(12, 200));
  const q = counting("kilo", 10_000_000, "");
  await q.adapter.complete({ model: free("kilo", "m"), system: 'Say "hi".\nThen stop.', messages, tools: tools(12, 200), maxTokens: 10, signal: new AbortController().signal, budgetChars: 100_000 });
  assert.ok(Math.abs(plain - q.sent[0]!) <= q.sent[0]! * 0.01, `${plain} against ${q.sent[0]}`);
});

test("E-1545: a model that has never answered is asked less and less often; one that did keeps today's pace", () => {
  const tries = (answeredBefore: boolean) => {
    const clock = { t: Date.parse("2026-12-22T23:00:00Z") };
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1545-")), "limits.json");
    let ledger = createLedger({ now: () => clock.t, file });
    const key = "kilo/prime-intellect/intellect-4:free";
    if (answeredBefore) { ledger.begin(key, 10); ledger.settled(key, { tokens: 10 }); }
    let n = 0, soft = 0;
    for (const end = clock.t + HOUR; clock.t < end; clock.t += 20_000) { // a coding task: a request every 20 s for an hour
      if (ledger.waitMs(key, 10) > 0 || soft > clock.t) continue;
      ledger.begin(key, 10);
      const rest = ledger.limited(key, { message: `429: ${UPSTREAM}` });
      n += 1;
      if (!rest.hard) soft = clock.t + rest.ms;
      if (n % 2 === 0) ledger = createLedger({ now: () => clock.t, file }); // restarts in between forget nothing
    }
    return n;
  };
  assert.ok(tries(false) <= 5, `${tries(false)} tries in an hour without one answer`);
  assert.ok(tries(true) >= 8, `${tries(true)} tries of a model that answers now and then`);
});

test("E-1545: a new model that was busy for ten minutes is asked again when nobody else can answer, not an hour later", async () => {
  for (const word of [undefined, 20_000]) {
    const clock = { t: Date.parse("2026-12-22T23:00:00Z") }, back = clock.t + 10 * MINUTE;
    const s = scripted(() => { if (clock.t < back) throw new ProviderFailure(UPSTREAM, { status: 429, ...(word ? { retryAfterMs: word } : {}) }); return "ok"; }, "kilo");
    const { router } = rig([free("kilo", "only")], s.adapters, { clock });
    for (let i = 0; i < 5; i++) { await assert.rejects(router.complete(request())); clock.t = Math.max(clock.t, back - (4 - i) * 2 * MINUTE); }
    assert.ok(s.of("kilo/only") >= 5, `${s.of("kilo/only")} tries`);
    assert.equal((await router.complete(request())).model, "only", word ? "it says 20 seconds each time" : "no word when");
  }
});

test("E-1545: a wait the provider worked out is believed, also from a model that never answered", () => {
  const clock = { t: Date.parse("2026-12-22T23:00:00Z") };
  const ledger = createLedger({ now: () => clock.t });
  for (let i = 0; i < 6; i++) {
    ledger.begin("groq/x", 10);
    assert.equal(ledger.limited("groq/x", { message: "on tokens per minute (TPM): Limit 8000, Used 7405, Requested 1890. Please try again in 9.71s." }).ms, 9_710);
    clock.t += 10_000;
  }
});

test("E-1545: LLM7's used-up token allowance is one for all of its models", async () => {
  const words = "429: Your free token allowance has been reached. Please retry in 3600 seconds. To continue with pay-as-you-go, add funds to your account and use your API key: [REDACTED]";
  assert.equal(sharedAllowance(words), true);
  assert.equal(sharedAllowance(`429: ${UPSTREAM}`), false);
  const s = scripted((key) => { if (key.startsWith("llm7/")) throw new ProviderFailure(words.slice(5), { status: 429 }); return "ok"; }, "llm7", "kilo");
  const { router, clock } = rig([free("llm7", "gpt-oss:20b"), free("llm7", "gemma4:31b"), free("kilo", "other")], s.adapters);
  await router.complete(request());
  clock.t += 30 * MINUTE;
  await router.complete(request());
  assert.deepEqual(s.asked.map((a) => a.key), ["llm7/gpt-oss:20b", "kilo/other", "kilo/other"]);
});

/**
 * An hour of a goal, a request every 4 s, on two models of one gateway: "gone" answered its first request and refuses every
 * other one, "steady" always answers but is paced to `rpm` requests a minute.
 */
async function anHour(rpm: number, more: { failing?: () => Error; maxWaitMs?: number } = {}) {
  const clock = { t: Date.parse("2026-12-22T23:00:00Z") };
  let first = true;
  const s = scripted((key) => {
    if (key !== "kilo/gone" || first) { first = false; return "ok"; }
    throw more.failing?.() ?? new ProviderFailure(UPSTREAM, { status: 429 });
  }, "kilo");
  const ledger = createLedger({ now: () => clock.t, defaults: (key) => (key === "kilo/steady" ? { limits: { rpm } } : undefined) });
  const { router } = rig([free("kilo", "gone"), free("kilo", "steady")], s.adapters, { clock, ledger, maxWaitMs: more.maxWaitMs ?? 5 * MINUTE });
  let served = 0, waited = 0;
  for (const end = clock.t + HOUR; clock.t < end; clock.t += 4_000) {
    const before = clock.t;
    if ((await router.complete(request())).model === "steady") served += 1;
    waited += clock.t - before;
  }
  return { gone: s.of("kilo/gone"), served, waited };
}

test("E-1545: before a short wait for a model that answers, one that failed its last three tries is not asked again and again", async () => {
  const { gone, served } = await anHour(3);
  assert.ok(served >= 150, `${served} answers`);
  assert.ok(gone <= 25, `asked ${gone} times in an hour, answered once`); // its own rest ends every five minutes at most
});

test("E-1545: with the model that answers minutes away the failing one is still asked first, and once it answers again it is used", async () => {
  const clock = { t: Date.parse("2026-12-22T23:00:00Z") };
  const start = clock.t;
  let back = Infinity, steadyRests = false;
  const s = scripted((key) => {
    if (key === "kilo/gone" && clock.t > start && clock.t < back) throw new ProviderFailure(UPSTREAM, { status: 429 });
    if (key === "kilo/steady" && steadyRests) { steadyRests = false; throw new ProviderFailure("Too many requests", { status: 429, retryAfterMs: 3 * MINUTE }); }
    return "ok";
  }, "kilo");
  const { router } = rig([free("kilo", "gone"), free("kilo", "steady")], s.adapters, { clock, maxWaitMs: 5 * MINUTE });
  for (let i = 0; i < 40; i++) { await router.complete(request()); clock.t += 15_000; } // ten minutes: "gone" fails time after time
  const before = s.of("kilo/gone");
  steadyRests = true;
  assert.equal((await router.complete(request())).model, "steady"); // refused with "back in three minutes", then waited for
  assert.equal(s.of("kilo/gone"), before + 1, "three minutes are worth one more try of the other one");
  back = clock.t;
  for (let i = 0; i < 24 && s.asked.at(-1)!.key !== "kilo/gone"; i++) { clock.t += 15_000; await router.complete(request()); }
  assert.equal(s.asked.at(-1)!.key, "kilo/gone", "asked again when its own rest is over, and it answers");
  clock.t += 15_000;
  assert.equal((await router.complete(request())).model, "gone");
});
