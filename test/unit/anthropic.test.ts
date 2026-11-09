import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider } from "../../src/models/providers/anthropic.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { findModel } from "../../src/models/catalog.ts";
import type { AdapterRequest } from "../../src/models/types.ts";

const opus = findModel("anthropic", "claude-opus-5-5")!;

interface Captured { url: string; body: Record<string, any>; headers: Headers }

function stub(status: number, body: unknown, headers: Record<string, string> = {}) {
  const captured: Captured[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "request-id": "req_123", ...headers },
    });
  };
  return { fetch: fetch as typeof globalThis.fetch, captured };
}

const okBody = (over: Record<string, unknown> = {}) => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5",
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "text", text: "Hello " },
    { type: "text", text: "world" },
  ],
  stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 34, cache_read_input_tokens: null, cache_creation_input_tokens: 5 },
  ...over,
});

const req = (over: Partial<AdapterRequest> = {}): AdapterRequest => ({
  model: opus, system: "You are IMPEX.", messages: [{ role: "user", text: "hi" }], maxTokens: 1000,
  signal: new AbortController().signal, ...over,
});

const provider = (fetch: typeof globalThis.fetch) => new AnthropicProvider({ apiKey: "sk-ant-test", effort: "low", timeoutMs: 5000, fetch });

test("request mapping", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req());
  const { body, headers, url } = s.captured[0]!;
  assert.match(url, /\/v1\/messages/);
  assert.equal(body.model, "claude-opus-5-5");
  assert.equal(body.max_tokens, 1000);
  assert.equal(body.system, "You are IMPEX.");
  assert.deepEqual(body.messages, [{ role: "user", content: "hi" }]);
  assert.deepEqual(body.output_config, { effort: "low" });
  assert.deepEqual(body.cache_control, { type: "ephemeral" });
  assert.equal(body.fallbacks, "default");
  assert.match(headers.get("anthropic-beta") ?? "", /server-side-fallback-2026-07-01/);
  for (const absent of ["thinking", "temperature", "top_p", "top_k", "betas"]) assert.equal(body[absent], undefined, absent);
});

test("native replay: anthropic assistant turns sent unchanged; others as text", async () => {
  const s = stub(200, okBody());
  const nativeContent = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "earlier" }];
  await provider(s.fetch).complete(req({
    messages: [
      { role: "user", text: "q1" },
      { role: "assistant", text: "earlier", native: { provider: "anthropic", content: nativeContent } },
      { role: "user", text: "q2" },
      { role: "assistant", text: "from groq", native: { provider: "groq", content: { role: "assistant" } } },
      { role: "user", text: "q3" },
    ],
  }));
  assert.deepEqual(s.captured[0]!.body.messages, [
    { role: "user", content: "q1" },
    { role: "assistant", content: nativeContent },
    { role: "user", content: "q2" },
    { role: "assistant", content: "from groq" },
    { role: "user", content: "q3" },
  ]);
});

test("response mapping", async () => {
  const s = stub(200, okBody({ model: "claude-opus-5-5" }));
  const r = await provider(s.fetch).complete(req());
  assert.equal(r.text, "Hello world");
  assert.equal(r.model, "claude-opus-5-5");
  assert.equal(r.stopReason, "end");
  assert.deepEqual(r.tokens, { input: 12, output: 34, cacheRead: 0, cacheWrite: 5 });
  assert.ok(Array.isArray(r.native));
  assert.equal((r.native as unknown[]).length, 3);
});

test("stop reason mapping", async () => {
  const cases: Array<[string, string]> = [
    ["end_turn", "end"], ["stop_sequence", "end"], ["max_tokens", "max_tokens"],
    ["model_context_window_exceeded", "max_tokens"], ["refusal", "refusal"], ["pause_turn", "end"],
  ];
  for (const [api, ours] of cases) {
    const s = stub(200, okBody({ stop_reason: api }));
    const r = await provider(s.fetch).complete(req());
    assert.equal(r.stopReason, ours, api);
    assert.equal(r.warnings === undefined, api !== "pause_turn", `warnings for ${api}`);
  }
});

async function failure(p: Promise<unknown>): Promise<ProviderFailure> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ProviderFailure, `expected ProviderFailure, got ${String(e)}`);
    return e;
  }
  assert.fail("expected rejection");
}

test("429 with retry-after -> ProviderFailure with status, retryAfterMs, requestId", async () => {
  const s = stub(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, { "retry-after": "7" });
  const e = await failure(provider(s.fetch).complete(req()));
  assert.equal(e.status, 429);
  assert.equal(e.retryAfterMs, 7000);
  assert.equal(e.requestId, "req_123");
  assert.equal(s.captured.length, 1, "SDK must not retry");
});

test("529 overloaded -> status 529", async () => {
  const s = stub(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } });
  assert.equal((await failure(provider(s.fetch).complete(req()))).status, 529);
});

test("network failure -> transport connection", async () => {
  const fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof globalThis.fetch;
  assert.equal((await failure(provider(fetch).complete(req()))).transport, "connection");
});

test("aborted signal -> transport abort", async () => {
  const s = stub(200, okBody());
  const ac = new AbortController();
  ac.abort();
  assert.equal((await failure(provider(s.fetch).complete(req({ signal: ac.signal })))).transport, "abort");
});

test("API error message is extracted from the response body", async () => {
  const s = stub(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
  const e = await failure(provider(s.fetch).complete(req()));
  assert.equal(e.message, "invalid x-api-key");
});

const clockTool = { name: "get_datetime", description: "Current date and time", inputSchema: { type: "object", properties: {}, additionalProperties: false } };

test("tools are sent with input_schema", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({ tools: [clockTool] }));
  assert.deepEqual(s.captured[0]!.body.tools, [{ name: "get_datetime", description: "Current date and time", input_schema: clockTool.inputSchema }]);
});

test("tool_use blocks become tool calls", async () => {
  const s = stub(200, okBody({
    content: [{ type: "text", text: "Checking." }, { type: "tool_use", id: "toolu_1", name: "get_datetime", input: { tz: "UTC" } }],
    stop_reason: "tool_use",
  }));
  const r = await provider(s.fetch).complete(req({ tools: [clockTool] }));
  assert.equal(r.stopReason, "tool_use");
  assert.equal(r.text, "Checking.");
  assert.deepEqual(r.toolCalls, [{ id: "toolu_1", name: "get_datetime", input: { tz: "UTC" } }]);
});

test("non-native tool calls become tool_use blocks; consecutive tool results merge into one user turn", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({
    messages: [
      { role: "user", text: "time and fetch?" },
      { role: "assistant", text: "", toolCalls: [{ id: "a", name: "get_datetime", input: {} }, { id: "b", name: "fetch_url", input: { url: "x" } }] },
      { role: "tool", text: "now", toolCallId: "a" },
      { role: "tool", text: "boom", toolCallId: "b", isError: true },
    ],
  }));
  assert.deepEqual(s.captured[0]!.body.messages.slice(1), [
    { role: "assistant", content: [
      { type: "tool_use", id: "a", name: "get_datetime", input: {} },
      { type: "tool_use", id: "b", name: "fetch_url", input: { url: "x" } },
    ] },
    { role: "user", content: [
      { type: "tool_result", tool_use_id: "a", content: "now" },
      { type: "tool_result", tool_use_id: "b", content: "boom", is_error: true },
    ] },
  ]);
});

test("Haiku 5.5 has no server-side refusal fallback: no fallbacks parameter, no fallback beta", async () => {
  const haiku = findModel("anthropic", "claude-haiku-5-5")!;
  const s = stub(200, okBody({ model: "claude-haiku-5-5" }));
  await provider(s.fetch).complete(req({ model: haiku }));
  const { body, headers } = s.captured[0]!;
  assert.equal(body.model, "claude-haiku-5-5");
  assert.equal(body.fallbacks, undefined);
  assert.doesNotMatch(headers.get("anthropic-beta") ?? "", /server-side-fallback/);
  const sonnet = findModel("anthropic", "claude-sonnet-5-5")!;
  const s2 = stub(200, okBody({ model: "claude-sonnet-5-5" }));
  await provider(s2.fetch).complete(req({ model: sonnet }));
  assert.equal(s2.captured[0]!.body.fallbacks, "default");
});
