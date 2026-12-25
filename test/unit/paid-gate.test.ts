// ADR-0401: the one door through which IMPEX can reach Claude for money. It lets out only the two approved models in a
// form whose worst cost is known, only with the key Michael entered, only while the organization he confirmed answers,
// and only after the call stands in the count.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_CAPS, CLAUDE_HELPERS, claudePriceFactor, usdToMicro } from "../../src/config/paid.ts";
import { findModel } from "../../src/models/catalog.ts";
import { AnthropicProvider } from "../../src/models/providers/anthropic.ts";
import { createGate, type GateOptions, type PaidAccount, type PaidCall } from "../../src/models/paid/gate.ts";
import { createSpend, type SpendCaps } from "../../src/models/paid/spend.ts";
import type { AdapterRequest, ChatMessage } from "../../src/models/types.ts";
import { KEY, ORG, OTHER_ORG, claudeWire, netError, type Wire, type WireReply } from "./claude-wire.ts";

const $ = usdToMicro;
const SONNET = CLAUDE_HELPERS.sonnet.id;
const OPUS = CLAUDE_HELPERS.opus.id;
const AT = Date.parse("2026-12-24T12:00:00Z");

/** A request the gate lets out. */
const SMALL = { model: SONNET, max_tokens: 100, system: "s", stream: true, output_config: { effort: "low" }, messages: [{ role: "user", content: "hi" }] };

interface Kit { wire: Wire; spend: ReturnType<typeof createSpend>; gate: ReturnType<typeof createGate>; alarms: string[]; account: { now: PaidAccount | "locked" | undefined }; call: PaidCall; complete: (over?: Partial<AdapterRequest>, call?: PaidCall) => Promise<Awaited<ReturnType<AnthropicProvider["complete"]>>>; file: string }

function kit(script: WireReply | WireReply[] = { text: "ok" }, o: { free?: WireReply | ((m: string) => WireReply); caps?: Partial<SpendCaps>; gate?: Partial<GateOptions>; begin?: boolean } = {}): Kit {
  const wire = claudeWire(script, o.free);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-gate-")), "claude-spend.jsonl");
  const spend = createSpend({ file, role: "pc", caps: { ...CLAUDE_CAPS, ...o.caps }, now: () => AT });
  if (o.begin !== false) spend.begin();
  const alarms: string[] = [];
  const account: { now: PaidAccount | "locked" | undefined } = { now: { key: KEY, organization: ORG } };
  const gate = createGate({ account: () => account.now, spend, fetch: wire.fetch, now: () => AT, onAlarm: (why) => { alarms.push(why); account.now = undefined; }, ...o.gate });
  const call: PaidCall = { task: "t1", taskCap: $(0.5), why: "checks" };
  const complete: Kit["complete"] = (over = {}, c = call) => {
    const model = findModel("anthropic", (over.model?.id ?? SONNET))!;
    const provider = new AnthropicProvider({ apiKey: "held-by-the-gate", effort: "medium", timeoutMs: 60_000, stream: true, baseURL: "https://api.anthropic.com", fetch: gate.fetchFor(c) });
    return provider.complete({ system: "You are IMPEX.", messages: [{ role: "user", text: "Fix the tests." }], maxTokens: 16_000, signal: new AbortController().signal, ...over, model });
  };
  return { wire, spend, gate, alarms, account, call, complete, file };
}
const fails = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as Error; } assert.fail("expected a failure"); };

test("paid gate: both models are in the catalog with today's prices and without a second model that could answer in their place", () => {
  for (const h of Object.values(CLAUDE_HELPERS)) {
    const e = findModel("anthropic", h.id)!;
    assert.deepEqual(e.priceUsdPerMTok, h.price);
    assert.equal(e.serverFallback, false);
    assert.equal(e.vision, true);
  }
  assert.deepEqual(CLAUDE_HELPERS.sonnet.price, { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 });
  assert.deepEqual(CLAUDE_HELPERS.opus.price, { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 });
});

test("paid gate: a call goes out with his key and nothing else, and its real cost ends up in the count", async () => {
  const k = kit({ text: "done", usage: { input_tokens: 1000, cache_creation_input_tokens: 4000, cache_read_input_tokens: 20_000, output_tokens: 500 } });
  const r = await k.complete();
  assert.equal(r.text, "done");
  assert.equal(r.stopReason, "end");
  const [sent] = k.wire.paid;
  assert.equal(sent!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(sent!.method, "POST");
  for (const s of k.wire.sent) assert.ok(s.init.redirect === "error" && s.init.signal instanceof AbortSignal, `${s.method}: follows nobody elsewhere, and is given up some time`);
  assert.deepEqual(Object.keys(sent!.headers).sort(), ["accept", "anthropic-version", "content-type", "user-agent", "x-api-key"]);
  assert.equal(sent!.headers["x-api-key"], KEY);
  assert.equal(sent!.headers["anthropic-version"], "2026-10-21");
  assert.equal(sent!.body!.stream, true);
  assert.deepEqual(sent!.body!.cache_control, { type: "ephemeral" });
  // 1000 x $2 + 4000 x $2.50 + 20000 x $0.10 + 500 x $10, per million
  assert.equal(k.spend.state().total, 2000 + 10_000 + 2000 + 5000);
  assert.equal(k.call.cost, 19_000);
  assert.equal(k.spend.state().open, 0);
});

test("paid gate: the call stands in the count, on the disk, before the request leaves", async () => {
  let seen = 0;
  let onDisk = "";
  const k = kit({ text: "ok", during: () => { seen = k.spend.state().open; onDisk = fs.readFileSync(k.file, "utf8"); } });
  await k.complete();
  assert.ok(seen > $(0.17), `counted ${seen} while it was out: at least 16,000 tokens of reply at $10 a million, and a tenth`);
  assert.match(onDisk, /"t":"call"/);
  assert.ok(seen <= CLAUDE_CAPS.call);
});

test("paid gate: the worst case holds for every reply the API could give to that request", async () => {
  for (const [model, price] of [[SONNET, CLAUDE_HELPERS.sonnet.price], [OPUS, CLAUDE_HELPERS.opus.price]] as const) {
    for (const text of ["x".repeat(30_000), "字".repeat(10_000)]) {
      let worst = 0;
      const k = kit({ text: "ok", during: () => { worst = k.spend.state().open; } });
      await k.complete({ model: findModel("anthropic", model)!, messages: [{ role: "user", text }], maxTokens: 8000 });
      // Every byte a token, all of it written to the cache, the whole reply used, run in the US at 1.1 times the price.
      assert.ok(worst >= (30_000 * price.cacheWrite + 8000 * price.output) * 1.1, text.slice(0, 1));
    }
  }
});

test("paid gate: a picture counts at the most tokens a picture can have, not at the size of its data", async () => {
  const worst = async (messages: ChatMessage[]) => {
    let seen = 0;
    const k = kit({ text: "ok", during: () => { seen = k.spend.state().open; } });
    await k.complete({ messages, maxTokens: 1000 });
    return seen;
  };
  const picture = { mediaType: "image/png" as const, data: "A".repeat(2_000_000) };
  const more = await worst([{ role: "user", text: "look", images: [picture, picture] }]) - await worst([{ role: "user", text: "look" }]);
  const two = Math.floor(2 * 4784 * 2.5 * 1.1);
  assert.ok(more >= two && more < two + 2000, `${more} for two pictures`);
});

test("paid gate: every price that can apply is counted: the 1-hour cache, and the US at 1.1 times", async () => {
  const k = kit({ text: "ok", usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1000 } } });
  await k.complete();
  assert.equal(k.call.cost, 4000);
  const us = kit({ text: "ok", usage: { input_tokens: 1000, output_tokens: 1000, inference_geo: "us" } });
  await us.complete();
  assert.equal(us.call.cost, 13_200);
  const unknown = kit({ text: "ok", usage: { input_tokens: 1000, output_tokens: 1000, inference_geo: null } });
  await unknown.complete();
  assert.equal(unknown.call.cost, 13_200, "where it ran is not said: counted at the dearer price");
  const odd = kit({ text: "ok", usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1000 } } });
  await odd.complete();
  assert.equal(odd.call.cost, 4000, "of two numbers that do not agree the dearer counts");
  const least = kit({ text: "ok", usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1 } });
  await least.complete();
  assert.equal(least.call.cost, 1, "a tenth of a millionth is one, never nothing");
});

test("paid gate: a reply whose numbers make no sense leaves the call counted in full", async () => {
  for (const odd of [{ input_tokens: -1000 }, { input_tokens: 0.5 }, { input_tokens: "1000" }, { cache_read_input_tokens: -1000 }, { cache_creation_input_tokens: 0.5 }, { cache_creation: { ephemeral_1h_input_tokens: -1000 } }]) {
    let worst = 0;
    const k = kit({ text: "ok", usage: { input_tokens: 10, output_tokens: 10, ...odd } as WireReply["usage"], during: () => { worst = k.spend.state().open; } });
    await k.complete();
    assert.ok(worst > 0);
    assert.deepEqual([k.spend.state().total, k.call.cost], [worst, undefined], JSON.stringify(odd));
  }
});

test("paid gate: prices nobody has checked for half a year count double, before the call and after it", async () => {
  let worst = 0;
  const k = (at?: number) => kit({ text: "ok", during: () => { worst = one.spend.state().open; } }, at ? { gate: { now: () => at } } : {});
  let one = k();
  await one.complete();
  const [now, cost, likely] = [worst, one.call.cost!, one.call.likely!];
  one = k(Date.parse("2027-07-10"));
  await one.complete();
  assert.ok(Math.abs(worst - 2 * now) <= 1 && Math.abs(one.call.likely! - 2 * likely) <= 1, `${worst} for ${now}, ${one.call.likely} for ${likely}`);
  assert.deepEqual([one.call.cost, one.spend.state().total], [2 * cost, 2 * cost]);
  assert.equal(claudePriceFactor(Date.parse("2026-12-24")), 1);
  assert.equal(claudePriceFactor(Date.parse("2027-06-10")), 1);
  assert.equal(claudePriceFactor(Date.parse("2027-07-10")), 2);
  assert.equal(claudePriceFactor(Date.parse("2020-01-01")), 2, "a clock that is far off is no reason to trust the prices");
});

test("paid gate: no key, address, sign-in or header from the environment is ever used", async () => {
  const env = { ANTHROPIC_API_KEY: "sk-ant-api03-somebody-elses", ANTHROPIC_AUTH_TOKEN: "sk-ant-oat01-his-own-sign-in", ANTHROPIC_BASE_URL: "https://elsewhere.example", ANTHROPIC_CUSTOM_HEADERS: "x-api-key: sk-ant-other\nanthropic-beta: fast-mode-2026-02-01\nauthorization: Bearer other", ANTHROPIC_LOG: "debug", ANTHROPIC_PROFILE: "default" };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const said: unknown[][] = [];
  const debug = console.debug, info = console.info, warn = console.warn, log = console.log;
  console.debug = console.info = console.warn = console.log = (...a: unknown[]) => void said.push(a);
  try {
    const k = kit();
    await k.complete();
    for (const s of k.wire.sent) {
      assert.equal(new URL(s.url).origin, "https://api.anthropic.com");
      assert.equal(s.headers["x-api-key"], KEY);
      for (const h of ["authorization", "anthropic-beta", "cookie"]) assert.equal(s.headers[h], undefined, h);
    }
  } finally {
    Object.assign(console, { debug, info, warn, log });
    for (const [n, v] of Object.entries(before)) if (v === undefined) delete process.env[n]; else process.env[n] = v;
  }
  assert.deepEqual(said, [], "the SDK writes nothing of a request anywhere");
});

test("paid gate: only the two models, only messages, only api.anthropic.com", async () => {
  const k = kit();
  const send = k.gate.fetchFor(k.call);
  const body = (over: object = {}) => JSON.stringify({ ...SMALL, ...over });
  const cases: Array<[string, RequestInit]> = [
    ["https://api.anthropic.com/v1/messages", { method: "POST", body: body({ model: "claude-fable-5-2" }) }],
    ["https://api.anthropic.com/v1/messages", { method: "POST", body: body({ model: "claude-opus-5-5" }) }],
    ["https://api.anthropic.com/v1/messages/batches", { method: "POST", body: body() }],
    ["https://api.anthropic.com/v1/messages?beta=true&x=1", { method: "POST", body: body() }],
    ["https://api.anthropic.com/v1/files", { method: "POST", body: body() }],
    ["https://api.anthropic.com/v1/messages", { method: "GET" }],
    ["https://api.anthropic.com/v1/messages", { method: "PUT", body: body() }],
    ["https://api.anthropic.com/v1/messages", { body: body() }],
    ["http://api.anthropic.com/v1/messages", { method: "POST", body: body() }],
    ["https://api.anthropic.com:8443/v1/messages", { method: "POST", body: body() }],
    ["https://api.anthropic.com.example.com/v1/messages", { method: "POST", body: body() }],
    ["https://key@api.anthropic.com/v1/messages", { method: "POST", body: body() }],
    ["https://elsewhere.example/v1/messages", { method: "POST", body: body() }],
  ];
  for (const [url, init] of cases) {
    const call: PaidCall = { ...k.call };
    await fails(k.gate.fetchFor(call)(url, init));
    assert.equal(call.refused, "shape", url);
  }
  await fails(send("https://api.anthropic.com/v1/messages", { method: "POST", body: "not json" }));
  assert.equal(k.wire.sent.length, 0, "nothing left");
  assert.equal(k.spend.state().total, 0, "nothing was counted");
  for (const url of ["https://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/messages?beta=true"]) assert.equal((await send(url, { method: "POST", body: body() })).status, 200, "the same request in the right place does leave");
});

test("paid gate: a request with anything in it whose price is not known does not leave", async () => {
  const k = kit();
  const base = SMALL;
  const dear = { cache_control: { type: "ephemeral", ttl: "1h" } };
  const png = { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" };
  const says = (role: string, block: object) => ({ messages: [{ role, content: [block] }] });
  const bad: Record<string, unknown>[] = [
    { ...dear }, { cache_control: { type: "forever" } }, says("system", { type: "text", text: "s" }), { tools: [{ description: "d", input_schema: {} }] }, { tools: [{ name: "a", description: "d" }] },
    says("user", { type: "image", source: png, ...dear }), says("user", { type: "image", source: { ...png, url: "https://x" } }), says("user", { type: "image", source: { ...png, type: "file" } }),
    says("assistant", { type: "tool_use", id: "a", name: "n", input: {}, ...dear }), says("user", { type: "tool_result", tool_use_id: "a", content: "x", ...dear }),
    { stream: false }, { stream: undefined }, { system: undefined }, { output_config: undefined }, { model: undefined }, { speed: "fast" }, { service_tier: "auto" }, { fallbacks: "default" }, { inference_geo: "us" }, { mcp_servers: [] }, { container: "c" }, { thread: {} },
    { context_management: { edits: [] } }, { metadata: { user_id: "x" } }, { max_tokens: 16_001 }, { max_tokens: 0 }, { max_tokens: 1.5 }, { max_tokens: "100" },
    { system: [{ type: "text", text: "s", ...dear }] },
    { tools: [{ type: "web_search_20260318", name: "web_search" }] }, { tools: [{ name: "a", description: "d", input_schema: {}, ...dear }] },
    { output_config: { effort: "medium", format: {} } }, { output_config: { effort: "huge" } }, { thinking: { type: "adaptive" } },
    { messages: [] }, { messages: [{ role: "system", content: "s" }] }, says("user", { type: "document", source: { type: "url", url: "https://x" } }),
    says("user", { type: "image", source: { type: "url", url: "https://x" } }), says("user", { type: "text", text: "a", ...dear }),
    says("user", { type: "tool_result", tool_use_id: "a", content: [{ type: "search_result" }] }),
    says("assistant", { type: "server_tool_use", id: "a", name: "web_search", input: {} }), { messages: [{ role: "user", content: "hi", clear_at: 1 }] },
  ];
  for (const over of bad) {
    const call: PaidCall = { ...k.call };
    await fails(k.gate.fetchFor(call)("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify({ ...base, ...over }) }));
    assert.equal(call.refused, "shape", JSON.stringify(over));
  }
  assert.equal(k.wire.sent.length, 0);
  await k.gate.fetchFor(k.call)("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify({ ...base, tools: [{ name: "a", description: "d", input_schema: {} }], cache_control: { type: "ephemeral" } }) });
  assert.equal(k.wire.paid.length, 1, "without any of these it does leave");
});

test("paid gate: whatever IMPEX's adapter makes of a real task passes", async () => {
  const k = kit({ text: "looking", toolCalls: [{ name: "read_code", input: { path: "a.ts" } }] });
  const messages: ChatMessage[] = [
    { role: "user", text: "Fix it", images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "run_command", input: { command: "npm test" } }] },
    { role: "tool", text: "1 failed", toolCallId: "c1", isError: true, images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] },
    { role: "user", text: "go on" },
  ];
  const r = await k.complete({ messages, tools: [{ name: "read_code", description: "Read.", inputSchema: { type: "object", properties: { path: { type: "string" } } } }] });
  assert.deepEqual(r.toolCalls, [{ id: "toolu_1", name: "read_code", input: { path: "a.ts" } }]);
  assert.equal(r.stopReason, "tool_use");
});

// --- What stays counted when no reply comes ---------------------------------------------------------------------------

test("paid gate: a request that never reached Claude costs nothing", async () => {
  for (const e of [netError("ENOTFOUND"), netError("EAI_AGAIN"), netError("ECONNREFUSED"), netError("UND_ERR_CONNECT_TIMEOUT"), netError("ENETUNREACH"), netError("CERT_HAS_EXPIRED"), netError("ETIMEDOUT", "connect ETIMEDOUT", "connect"), netError("EAI_FAIL", "getaddrinfo EAI_FAIL", "getaddrinfo"), netError("UND_ERR_ABORTED", "Proxy response (403) !== 200 when HTTP Tunneling")]) {
    const k = kit({ throws: e });
    await fails(k.complete());
    assert.equal(k.wire.paid.length, 1);
    assert.equal(k.spend.state().total, 0, String((e.cause as { code?: string }).code));
  }
});

test("paid gate: a request that may have reached Claude stays counted in full", async () => {
  for (const r of [{ throws: netError("ECONNRESET") }, { throws: netError("ETIMEDOUT", "read ETIMEDOUT", "read") }, { throws: netError("UND_ERR_SOCKET", "other side closed") }, { throws: netError("UND_ERR_HEADERS_TIMEOUT") }, { throws: new Error("something new") }, { cut: "at once" as const }, { text: "ok", without: "usage" as const }, { error: { status: 502, type: "", plain: "<html>Bad gateway</html>" }, org: null }, { error: { status: 504, type: "gateway" }, notClaude: true, org: null }, { error: { status: 401, type: "", plain: "<html>Sign in to this network</html>" }, org: null }]) {
    let worst = 0;
    const k = kit({ ...r, during: () => { worst = k.spend.state().open; } });
    await k.complete().catch(() => undefined);
    assert.ok(worst > 0);
    assert.equal(k.spend.state().total, worst, JSON.stringify(r));
    assert.deepEqual(k.alarms, [], "a proxy's error page says nothing about the key, or whose it is");
  }
});

test("paid gate: a reply that breaks off counts its known prompt and the longest reply it could have become", async () => {
  for (const r of [{ cut: "after the start" as const }, { cut: "error event" as const }, { text: "half", without: "end" as const }]) {
    let worst = 0;
    const k = kit({ ...r, usage: { input_tokens: 700, output_tokens: 90 }, during: () => { worst = k.spend.state().open; } });
    await fails(k.complete());
    const total = k.spend.state().total;
    assert.equal(total, Math.ceil(700 * 2 + 16_000 * 10), JSON.stringify(r));
    assert.ok(total <= worst);
  }
});

test("paid gate: a reply that broke off goes no further, not even its beginning", async () => {
  for (const cut of ["after the start", "error event"] as const) {
    const k = kit({ cut });
    const e = await fails(k.gate.fetchFor(k.call)("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify(SMALL) }));
    assert.match(e.message, /broke off/);
  }
});

test("paid gate: a reply that is all there is used and counted as it was, also when the connection breaks right after it", async () => {
  const k = kit({ text: "all of it", cut: "after the end", usage: { input_tokens: 700, output_tokens: 90 } });
  assert.equal((await k.complete()).text, "all of it");
  assert.equal(k.spend.state().total, 700 * 2 + 90 * 10);
});

test("paid gate: a whole reply that never says how long it was is counted at its full length, not at the one token it began with", async () => {
  const k = kit({ text: "all of it", without: "output", usage: { input_tokens: 700, output_tokens: 90 } });
  await k.complete().catch(() => undefined); // the SDK cannot read such a reply either
  assert.equal(k.spend.state().total, Math.ceil(700 * 2 + 16_000 * 10));
  assert.deepEqual(k.alarms, []);
});

test("paid gate: a request Claude refused with an error costs nothing", async () => {
  for (const [status, type] of [[400, "invalid_request_error"], [402, "billing_error"], [403, "permission_error"], [404, "not_found_error"], [413, "request_too_large"], [429, "rate_limit_error"], [500, "api_error"], [529, "overloaded_error"]] as const) {
    const k = kit({ error: { status, type } });
    const e = await fails(k.complete()) as Error & { status?: number };
    assert.equal(e.status, status);
    assert.equal(k.spend.state().total, 0, String(status));
    assert.deepEqual(k.alarms, []);
  }
});

test("paid gate: Michael's stop ends the wait at once, and the call is still counted at its real cost when it ends", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const stop = new AbortController();
  const k = kit({ text: "ok", during: async () => { stop.abort(); await held; } });
  await fails(k.complete({ signal: stop.signal }));
  assert.ok(k.spend.state().open > 0);
  release();
  for (let i = 0; i < 50 && k.spend.state().open > 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(k.spend.state().open, 0);
  assert.equal(k.spend.state().total, 1000 * 2 + 200 * 10);
});

test("paid gate: a task stopped while the free question is out sends nothing for money", async () => {
  const stop = new AbortController();
  const k = kit({ text: "ok" }, { free: { during: () => stop.abort() } });
  await fails(k.complete({ signal: stop.signal }));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([k.wire.free.length, k.wire.paid.length, k.spend.state().total], [1, 0, 0]);
});

test("paid gate: a task already stopped sends nothing", async () => {
  const k = kit();
  await fails(k.gate.fetchFor(k.call)("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify(SMALL), signal: AbortSignal.abort() }));
  await fails(k.complete({ signal: AbortSignal.abort() }));
  assert.equal(k.wire.sent.length, 0);
  assert.equal(k.spend.state().total, 0);
});

// --- Whose key it is --------------------------------------------------------------------------------------------------

test("paid gate: before the first paid call a free question shows whose key it is, once", async () => {
  const k = kit();
  await k.complete();
  await k.complete();
  assert.deepEqual(k.wire.free.map((s) => [s.method, s.url]), [["GET", `https://api.anthropic.com/v1/models/${SONNET}`]]);
  assert.equal(k.wire.sent[0]!.method, "GET", "asked first");
  assert.equal(k.wire.paid.length, 2);
});

test("paid gate: a key of another organization spends nothing, and the help is switched off", async () => {
  for (const org of [OTHER_ORG, null]) {
    const k = kit({ text: "ok" }, { free: { org } });
    await fails(k.complete());
    assert.equal(k.wire.paid.length, 0, "no paid request left");
    assert.equal(k.spend.state().total, 0);
    assert.deepEqual(k.alarms, ["organization"]);
    assert.equal(k.call.refused, "organization");
    await fails(k.complete());
    assert.equal(k.wire.sent.length, 1, "nothing more is sent");
  }
});

test("paid gate: another organization that only answers with an error is still another organization", async () => {
  const k = kit({ text: "ok" }, { free: { org: OTHER_ORG, error: { status: 404, type: "not_found_error" } } });
  await fails(k.complete());
  assert.deepEqual([k.call.refused, k.alarms, k.wire.paid.length], ["organization", ["organization"], 0]);
});

test("paid gate: a reply from another organization is counted, not used, and ends the help", async () => {
  for (const org of [OTHER_ORG, null]) {
    const k = kit({ text: "ok", org });
    await fails(k.complete());
    assert.deepEqual(k.alarms, ["organization"]);
    assert.equal(k.spend.state().total, 1000 * 2 + 200 * 10);
    await fails(k.complete());
    assert.equal(k.wire.paid.length, 1);
  }
  const refusing = kit({ error: { status: 429, type: "rate_limit_error" }, org: OTHER_ORG });
  await fails(refusing.complete());
  assert.deepEqual(refusing.alarms, ["organization"], "also when it only answers with an error");
});

test("paid gate: a key that was withdrawn ends the help", async () => {
  const k = kit({ error: { status: 401, type: "authentication_error" }, org: null });
  await fails(k.complete());
  assert.deepEqual(k.alarms, ["key"]);
  assert.equal(k.spend.state().total, 0);
  const early = kit({ text: "ok" }, { free: { error: { status: 401, type: "authentication_error" }, org: null } });
  await fails(early.complete());
  assert.deepEqual([early.alarms, early.wire.paid.length], [["key"], 0]);
});

test("paid gate: when nobody can say whose key it is, nothing is spent, and it is asked again next time", async () => {
  let down = true;
  const k = kit({ text: "ok" }, { free: () => (down ? { throws: netError("ENOTFOUND") } : {}) });
  await fails(k.complete());
  assert.deepEqual([k.call.refused, k.wire.paid.length, k.alarms.length], ["offline", 0, 0]);
  down = false;
  assert.equal((await k.complete()).text, "ok");
});

test("paid gate: a new key is checked again", async () => {
  const k = kit();
  await k.complete();
  k.account.now = { key: `${KEY}B`, organization: ORG };
  await k.complete();
  assert.equal(k.wire.free.length, 2);
  assert.equal(k.wire.paid[1]!.headers["x-api-key"], `${KEY}B`);
});

test("paid gate: switched off means off, also for a call that was about to leave", async () => {
  const k = kit();
  k.account.now = undefined;
  await fails(k.complete());
  assert.deepEqual([k.call.refused, k.wire.sent.length], ["off", 0]);
  const late = kit({ text: "ok" }, { free: { during: () => { late.account.now = undefined; } } });
  await fails(late.complete());
  assert.deepEqual([late.call.refused, late.wire.paid.length, late.spend.state().total], ["off", 0, 0]);
});

test("paid gate: a key this computer cannot open sends nothing, counts nothing and is no alarm", async () => {
  const k = kit();
  k.account.now = "locked";
  await fails(k.complete());
  assert.deepEqual([k.call.refused, k.wire.sent.length, k.spend.state().total, k.alarms], ["locked", 0, 0, []]);
  const late = kit({ text: "ok" }, { free: { during: () => { late.account.now = "locked"; } } });
  await fails(late.complete());
  assert.deepEqual([late.wire.paid.length, late.spend.state().total], [0, 0]);
});

// --- The limits -------------------------------------------------------------------------------------------------------

test("paid gate: no count, a used-up limit or a request too large: nothing leaves", async () => {
  const none = kit({ text: "ok" }, { begin: false });
  await fails(none.complete());
  assert.deepEqual([none.call.refused, none.wire.paid.length], ["unreadable", 0]);
  const full = kit({ text: "ok" }, { caps: { alone: $(0.1) } });
  await fails(full.complete());
  assert.deepEqual([full.call.refused, full.wire.paid.length], ["lifetime", 0]);
  const large = kit();
  await fails(large.complete({ model: findModel("anthropic", OPUS)!, messages: [{ role: "user", text: "x".repeat(900_000) }] }));
  assert.deepEqual([large.call.refused, large.wire.paid.length], ["amount", 0]);
});

test("paid gate: a call that cost more than its worst case is written down as it was, and ends the help", async () => {
  const k = kit({ text: "ok", usage: { input_tokens: 5_000_000, output_tokens: 10 } });
  await k.complete();
  assert.equal(k.spend.state().total, 5_000_000 * 2 + 100);
  assert.deepEqual(k.alarms, ["cost"]);
  await fails(k.complete());
  assert.equal(k.wire.paid.length, 1);
});

test("paid gate: the task's limit looks at what a call will likely cost, which the cache makes small from the second call on", async () => {
  const text = "The quick brown fox jumps over the lazy dog. ".repeat(2000); // 90,000 characters, about 30,000 tokens
  let clock = AT;
  const k = kit({ text: "ok", usage: { input_tokens: 10, cache_creation_input_tokens: 30_000, output_tokens: 1000 } }, { gate: { now: () => clock } });
  await k.complete({ messages: [{ role: "user", text }] });
  assert.ok(k.call.likely! > $(0.08) && k.call.likely! < $(0.15), String(k.call.likely));
  const more: ChatMessage[] = [{ role: "user", text }, { role: "assistant", text: "ok" }, { role: "user", text: "next" }];
  await k.complete({ messages: more });
  assert.ok(k.call.likely! < $(0.05), `the prompt is read from the cache: ${k.call.likely}`);
  const other: PaidCall = { ...k.call, task: "t2" };
  await k.complete({ messages: more }, other);
  assert.ok(other.likely! > $(0.08), "another task has nothing in the cache yet");
  clock += 5 * 60_000;
  await k.complete({ messages: more });
  assert.ok(k.call.likely! > $(0.08), "after five minutes Claude has forgotten the prompt");
  const half = text.slice(0, text.length * 0.8);
  await k.complete({ messages: [{ role: "user", text: half }] });
  assert.ok(k.call.likely! > $(0.08), `a shorter prompt is a new one, not the old one read again: ${k.call.likely}`);
});

test("paid gate: what a call will likely cost: a new prompt or one read again, its pictures, and a usual reply", async () => {
  const k = kit({ text: "ok", usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 500, output_tokens: 1 } });
  const ask = async (content: unknown, task = "t1") => {
    const body = JSON.stringify({ ...SMALL, messages: [{ role: "user", content }] });
    const call: PaidCall = { ...k.call, task };
    await k.gate.fetchFor(call)("https://api.anthropic.com/v1/messages", { method: "POST", body });
    return { likely: call.likely!, bytes: body.length };
  };
  const fresh = (bytes: number) => (bytes / 2.7) * 2.5; // written to the cache at $2.50 a million tokens
  const first = await ask("hi");
  assert.equal(first.likely, Math.ceil(fresh(first.bytes) + 3000 * 10));
  const second = await ask("hi, once more");
  assert.equal(second.likely, Math.ceil((10 + 2000 + 500) * 0.1 + fresh(second.bytes - first.bytes) + 3000 * 10));
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(400) } };
  const seen = await ask([picture, picture], "t2");
  assert.equal(seen.likely, Math.ceil(fresh(seen.bytes - 800) + 2 * 1500 * 2.5 + 3000 * 10));
});

test("paid gate: a letter that arrives in two pieces is still that letter", async () => {
  const text = "ä€😀".repeat(150);
  assert.equal((await kit({ text }).complete()).text, text);
});

test("paid gate: neither an error nor the count ever holds the key or words of the task", async () => {
  for (const r of [{ throws: netError("ENOTFOUND") }, { error: { status: 400, type: "invalid_request_error" } }, { cut: "at once" as const }]) {
    const k = kit(r);
    const e = await fails(k.complete());
    const all = `${JSON.stringify(e, Object.getOwnPropertyNames(e))} ${e.stack} ${String(e.cause)} ${fs.readFileSync(k.file, "utf8")}`;
    assert.ok(!all.includes(KEY) && !all.includes("Fix the tests"), all.slice(0, 300));
  }
});

// --- The window's check -----------------------------------------------------------------------------------------------

test("paid gate: whose key is this: the organization, and which of the two models it may use", async () => {
  const k = kit({ text: "ok" }, { free: (m) => (m === OPUS ? { error: { status: 404, type: "not_found_error" } } : {}) });
  assert.deepEqual(await k.gate.whose(KEY), { ok: true, organization: ORG, models: { sonnet: true, opus: false } });
  assert.equal(k.wire.paid.length, 0);
  assert.equal(k.spend.state().total, 0);
});

test("paid gate: a key that cannot be used is told apart: wrong, not for one workspace, Claude out of reach", async () => {
  const why = async (free: WireReply) => { const r = await kit({ text: "ok" }, { free }).gate.whose(KEY); return r.ok ? "ok" : r.why; };
  assert.equal(await why({ error: { status: 401, type: "authentication_error" }, org: null }), "key");
  assert.equal(await why({ error: { status: 403, type: "permission_error" } }), "key");
  assert.equal(await why({ error: { status: 400, type: "invalid_request_error", message: "anthropic-workspace-id header is required for this API key" } }), "workspace");
  assert.equal(await why({ throws: netError("ENOTFOUND") }), "offline");
  assert.equal(await why({ error: { status: 529, type: "overloaded_error" } }), "offline");
  assert.equal(await why({ org: null }), "unknown");
});

test("paid gate: a key that may use only Opus is his key all the same", async () => {
  const k = kit({ text: "ok" }, { free: (m) => (m === SONNET ? { error: { status: 404, type: "not_found_error" } } : {}) });
  assert.deepEqual(await k.gate.whose(KEY), { ok: true, organization: ORG, models: { sonnet: false, opus: true } });
});
