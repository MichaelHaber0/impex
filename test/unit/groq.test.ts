import { test } from "node:test";
import assert from "node:assert/strict";
import { GroqProvider } from "../../src/models/providers/groq.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { findModel, DEFAULT_GROQ_MODEL } from "../../src/models/catalog.ts";
import type { AdapterRequest } from "../../src/models/types.ts";

const model = findModel("groq", DEFAULT_GROQ_MODEL)!;

function stub(status: number, body: unknown, headers: Record<string, string> = {}) {
  const captured: Array<{ url: string; body: Record<string, any> }> = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "req_g1", ...headers } });
  };
  return { fetch: fetch as typeof globalThis.fetch, captured };
}

const okBody = (message: Record<string, unknown> = { role: "assistant", content: "Hi there" }, finish = "stop") => ({
  id: "chatcmpl-1", object: "chat.completion", created: 1, model: DEFAULT_GROQ_MODEL,
  choices: [{ index: 0, message, finish_reason: finish, logprobs: null }],
  usage: { prompt_tokens: 15, completion_tokens: 25, total_tokens: 40 },
});

const req = (over: Partial<AdapterRequest> = {}): AdapterRequest => ({
  model, system: "You are IMPEX.", messages: [{ role: "user", text: "hi" }], maxTokens: 900,
  signal: new AbortController().signal, ...over,
});

const provider = (fetch: typeof globalThis.fetch) => new GroqProvider({ apiKey: "gsk_test", reasoningEffort: "low", timeoutMs: 5000, fetch });

test("request mapping: system first, history as text, output tokens and reasoning effort", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({
    messages: [
      { role: "user", text: "q1" },
      { role: "assistant", text: "a1", native: { provider: "anthropic", content: [{ type: "thinking" }] } },
      { role: "user", text: "q2" },
    ],
  }));
  const { body, url } = s.captured[0]!;
  assert.match(url, /\/openai\/v1\/chat\/completions/);
  assert.equal(body.model, DEFAULT_GROQ_MODEL);
  assert.deepEqual(body.messages, [
    { role: "system", content: "You are IMPEX." },
    { role: "user", content: "q1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "q2" },
  ]);
  assert.equal(body.max_completion_tokens, 900);
  assert.equal(body.reasoning_effort, "low");
  assert.equal(body.temperature, undefined);
});

test("response mapping", async () => {
  const r = await provider(stub(200, okBody()).fetch).complete(req());
  assert.equal(r.text, "Hi there");
  assert.equal(r.model, DEFAULT_GROQ_MODEL);
  assert.equal(r.stopReason, "end");
  assert.deepEqual(r.tokens, { input: 15, output: 25, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(r.native, { role: "assistant", content: "Hi there" });
});

test("null content -> empty text, no crash", async () => {
  const r = await provider(stub(200, okBody({ role: "assistant", content: null })).fetch).complete(req());
  assert.equal(r.text, "");
});

test("finish reason mapping", async () => {
  const cases: Array<[string, string, boolean]> = [
    ["stop", "end", false], ["length", "max_tokens", false], ["content_filter", "refusal", false], ["tool_calls", "tool_use", false], ["function_call", "end", true],
  ];
  for (const [api, ours, warns] of cases) {
    const r = await provider(stub(200, okBody(undefined, api)).fetch).complete(req());
    assert.equal(r.stopReason, ours, api);
    assert.equal(r.warnings !== undefined, warns, api);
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

test("429 with retry-after -> status and retryAfterMs; no SDK retry", async () => {
  const s = stub(429, { error: { message: "Rate limit reached", type: "tokens" } }, { "retry-after": "3" });
  const e = await failure(provider(s.fetch).complete(req()));
  assert.equal(e.status, 429);
  assert.equal(e.retryAfterMs, 3000);
  assert.equal(s.captured.length, 1);
});

test("401 -> status 401", async () => {
  const e = await failure(provider(stub(401, { error: { message: "Invalid API Key" } }).fetch).complete(req()));
  assert.equal(e.status, 401);
});

test("network failure -> transport connection", async () => {
  const fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof globalThis.fetch;
  assert.equal((await failure(provider(fetch).complete(req()))).transport, "connection");
});

test("API error message is extracted from the response body", async () => {
  const e = await failure(provider(stub(401, { error: { message: "Invalid API Key", type: "invalid_request_error" } }).fetch).complete(req()));
  assert.equal(e.message, "Invalid API Key");
});

const clockTool = { name: "get_datetime", description: "Current date and time", inputSchema: { type: "object", properties: {}, additionalProperties: false } };

test("tools are sent as functions", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({ tools: [clockTool] }));
  assert.deepEqual(s.captured[0]!.body.tools, [
    { type: "function", function: { name: "get_datetime", description: "Current date and time", parameters: clockTool.inputSchema } },
  ]);
});

test("tool calls are parsed; invalid JSON arguments are passed through as a string", async () => {
  const s = stub(200, okBody({
    role: "assistant", content: null,
    tool_calls: [
      { id: "call_1", type: "function", function: { name: "get_datetime", arguments: "{\"tz\":\"UTC\"}" } },
      { id: "call_2", type: "function", function: { name: "get_datetime", arguments: "{oops" } },
    ],
  }, "tool_calls"));
  const r = await provider(s.fetch).complete(req({ tools: [clockTool] }));
  assert.equal(r.stopReason, "tool_use");
  assert.deepEqual(r.toolCalls, [
    { id: "call_1", name: "get_datetime", input: { tz: "UTC" } },
    { id: "call_2", name: "get_datetime", input: "{oops" },
  ]);
});

test("assistant tool calls and tool results are replayed in OpenAI format", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({
    messages: [
      { role: "user", text: "time?" },
      { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "get_datetime", input: {} }] },
      { role: "tool", text: "2026-11-09T02:00:00Z", toolCallId: "t1" },
    ],
  }));
  assert.deepEqual(s.captured[0]!.body.messages.slice(1), [
    { role: "user", content: "time?" },
    { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "get_datetime", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "t1", content: "2026-11-09T02:00:00Z" },
  ]);
});

test("long history is trimmed to the newest turns that fit, starting at a user message", async () => {
  const s = stub(200, okBody());
  const big = "x".repeat(3000);
  const p = new GroqProvider({ apiKey: "gsk_test", timeoutMs: 5000, fetch: s.fetch, maxHistoryChars: 7000 });
  await p.complete(req({
    messages: [
      { role: "user", text: `old question ${big}` },
      { role: "assistant", text: `old answer ${big}` },
      { role: "user", text: "q2" },
      { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "get_datetime", input: {} }] },
      { role: "tool", text: `now ${big}`, toolCallId: "t1" },
      { role: "assistant", text: "a2" },
      { role: "user", text: "q3" },
    ],
  }));
  const sent = s.captured[0]!.body.messages as Array<{ role: string; content: string }>;
  assert.equal(sent[0]?.role, "system");
  assert.equal(sent[1]?.role, "user");
  assert.equal(sent[1]?.content, "q2");
  assert.equal(sent.at(-1)?.content, "q3");
  assert.ok(!sent.some((m) => String(m.content).startsWith("old")));
});

test("the newest user message is always kept, even if it alone is over budget", async () => {
  const s = stub(200, okBody());
  const p = new GroqProvider({ apiKey: "gsk_test", timeoutMs: 5000, fetch: s.fetch, maxHistoryChars: 100 });
  await p.complete(req({ messages: [{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "user", text: "y".repeat(500) }] }));
  const sent = s.captured[0]!.body.messages as Array<{ role: string; content: string }>;
  assert.deepEqual(sent.map((m) => m.role), ["system", "user"]);
});

test("trimming never starts at an internal turn (the verifier's nudge): it keeps from Michael's message", async () => {
  const s = stub(200, okBody());
  const big = "x".repeat(3000);
  const p = new GroqProvider({ apiKey: "gsk_test", timeoutMs: 5000, fetch: s.fetch, maxHistoryChars: 2000 });
  await p.complete(req({
    messages: [
      { role: "user", text: "the objective" },
      { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "get_datetime", input: {} }] },
      { role: "tool", text: `now ${big}`, toolCallId: "t1" },
      { role: "assistant", text: "draft" },
      { role: "user", text: "[IMPEX verifier] finish step 2", internal: true },
    ],
  }));
  const sent = s.captured[0]!.body.messages as Array<{ role: string; content: string }>;
  assert.equal(sent[1]?.content, "the objective");
  assert.equal(sent.length, 6);
  assert.ok(!sent.some((m) => "internal" in m));
});

// E-2226: the one free provider that keeps private data to itself has a model that takes pictures (console.groq.com/docs/vision).
const QWEN = findModel("groq", "qwen/qwen3.8-27b")!, pic = (n: number) => ({ mediaType: "image/png" as const, data: `p${n}` });
const urls = (body: Record<string, any>) => (body.messages as Array<{ content: unknown }>).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p) => p.type === "image_url").map((p) => p.image_url.url);

test("a picture goes out with its words, without thinking when little effort is asked, and counts in what was sent", async () => {
  const s = stub(200, okBody());
  const r = await provider(s.fetch).complete(req({ model: QWEN, effort: "low", messages: [{ role: "user", text: "Copy out this page.", images: [pic(1)] }] }));
  const { body } = s.captured[0]!;
  assert.deepEqual(body.messages[1], { role: "user", content: [{ type: "text", text: "Copy out this page." }, { type: "image_url", image_url: { url: "data:image/png;base64,p1" } }] });
  assert.equal(body.reasoning_effort, "none");
  assert.ok(r.sentChars! > 5_000, "2,048 tokens for the picture");
  await provider(s.fetch).complete(req({ model: QWEN, effort: "low" }));
  assert.equal(s.captured[1]!.body.reasoning_effort, undefined);
});

test("a tool's picture comes after the answers of all its calls", async () => {
  const s = stub(200, okBody());
  await provider(s.fetch).complete(req({ model: QWEN, messages: [
    { role: "user", text: "look" }, { role: "assistant", text: "", toolCalls: [{ id: "a", name: "x", input: {} }, { id: "b", name: "x", input: {} }] },
    { role: "tool", toolCallId: "a", text: "done", images: [pic(1)] }, { role: "tool", toolCallId: "b", text: "done" },
  ] }));
  const sent = s.captured[0]!.body.messages as Array<{ role: string }>;
  assert.deepEqual(sent.map((m) => m.role), ["system", "user", "assistant", "tool", "tool", "user"]);
  assert.deepEqual(urls(s.captured[0]!.body), ["data:image/png;base64,p1"]);
});

test("a picture too far back to be sent takes no room from the talk", async () => {
  const talk = (images: ReturnType<typeof pic>[]) => Array.from({ length: 32 }, (_, n) => ({ role: n % 2 ? "assistant" as const : "user" as const, text: `${n} ${"word ".repeat(80)}`, ...(n === 0 && images.length ? { images } : {}) }));
  const s = stub(200, okBody());
  const withOne = await provider(s.fetch).complete(req({ model: QWEN, messages: talk([pic(1)]), budgetChars: 9_000 }));
  const without = await provider(s.fetch).complete(req({ model: QWEN, messages: talk([]), budgetChars: 9_000 }));
  assert.deepEqual(urls(s.captured[0]!.body), []);
  assert.equal(s.captured[0]!.body.messages.length, s.captured[1]!.body.messages.length);
  assert.equal(withOne.sentChars, without.sentChars, "counted as sent only when it was");
});

test("only the newest pictures go out, three at most and one when the rest of the request is large", async () => {
  const s = stub(200, okBody());
  const messages = [1, 2, 3, 4].map((n) => ({ role: "user" as const, text: `picture ${n}`, images: [pic(n)] }));
  await provider(s.fetch).complete(req({ model: QWEN, messages, budgetChars: 60_000 }));
  assert.deepEqual(urls(s.captured[0]!.body).map((u: string) => u.slice(-2)), ["p2", "p3", "p4"]);
  assert.match(JSON.stringify(s.captured[0]!.body.messages[1]), /picture 1\\n\[An earlier picture was here\.\]/);
  await provider(s.fetch).complete(req({ model: QWEN, system: "s".repeat(8_000), messages }));
  assert.deepEqual(urls(s.captured[1]!.body).map((u: string) => u.slice(-2)), ["p4"]);
});
