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
    ["stop", "end", false], ["length", "max_tokens", false], ["content_filter", "refusal", false], ["tool_calls", "end", true],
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
