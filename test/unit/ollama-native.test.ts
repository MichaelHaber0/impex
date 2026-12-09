// E-129: the PC's local model (Ollama qwen3.5:4b) refused every private mail step as too long, because IMPEX spoke to it
// through Ollama's OpenAI-compatible API, which cannot set a context size, and Ollama's own default is 4,096 tokens.
// IMPEX now uses Ollama's own chat API with a context sized to each request. Mocked only: a stub fetch plays Ollama.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freeAdapter } from "../../src/app.ts";
import { loadConfig } from "../../src/config/index.ts";
import { findModel } from "../../src/models/catalog.ts";
import { ModelError, ProviderFailure } from "../../src/models/errors.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { autoContextCap, contextFor, nativeChatUrl, OllamaProvider, toNative } from "../../src/models/providers/ollama.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import type { AdapterRequest, CatalogEntry, ChatMessage, ModelRequest } from "../../src/models/types.ts";
import { createLogger } from "../../src/shared/logger.ts";

const GIB = 1024 ** 3;
const groqModel = findModel("groq", "openai/gpt-oss-120b")!;
const localModel: CatalogEntry = { ...groqModel, provider: "ollama", id: "qwen3.5:4b" };
const geminiModel: CatalogEntry = { ...groqModel, provider: "gemini", id: "gemini-2.5-flash" };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const signal = new AbortController().signal;
/** IMPEX's fixed part as measured on the PC: about 51,000 characters of instructions and tools. */
const FIXED = "Rules for how IMPEX works. ".repeat(1_900);
const MAIL: ChatMessage[] = [
  { role: "user", text: "Which of my emails need an answer today?" },
  { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "email_search", input: { query: "is:unread" } }] },
  { role: "tool", toolCallId: "c1", text: "From: dana@example.com | Invoice 4411 is overdue: $5,200", privateData: true },
];

/** A stand-in for Ollama: it refuses a prompt longer than the context it was given (4,096 unless num_ctx says more). */
function fakeOllama(reply: unknown = { model: "qwen3.5:4b", message: { role: "assistant", content: "Dana wants invoice 4411 paid." }, done: true, done_reason: "stop", prompt_eval_count: 21_000, eval_count: 9 }) {
  const seen: Array<{ url: string; body: Record<string, any> }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, any>;
    seen.push({ url: String(url), body });
    if (!String(url).endsWith("/api/chat")) return json({ error: "the input length exceeds the context length" }, 400);
    const ctx = body.options?.num_ctx ?? 4_096;
    const promptTokens = Math.ceil(JSON.stringify(body.messages).length / 3.5);
    if (promptTokens > ctx) return json({ error: "the input length exceeds the context length" }, 400);
    return json(reply);
  }) as typeof fetch;
  return { fetchFn, seen };
}

const request = (over: Partial<AdapterRequest> = {}): AdapterRequest => ({ model: localModel, system: FIXED, messages: MAIL, maxTokens: 4_096, signal, ...over });

test("E-129: the local Ollama is asked through its own API with a context that holds a mail step", async () => {
  const { fetchFn, seen } = fakeOllama();
  const ollama = freeAdapter({ id: "ollama", baseUrl: "http://127.0.0.1:11434/v1" }, fetchFn, 65_536);
  const r = await ollama.complete(request());
  assert.equal(r.text, "Dana wants invoice 4411 paid.");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, "http://127.0.0.1:11434/api/chat");
  assert.equal(seen[0]!.body.stream, false);
  // Sized to the request (about 21,000 tokens with room for the reply), not to the cap.
  assert.equal(seen[0]!.body.options.num_ctx, 32_768);
  assert.equal(seen[0]!.body.options.num_predict, 4_096);
});

test("E-129: a private mail step reaches the PC's local model and gets an answer, where it was refused as too long", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ollama-native-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const { fetchFn, seen } = fakeOllama();
  const gemini = new FakeProvider("gemini", [{ reply: "should not be asked" }]);
  const router = createRouter({
    candidates: [geminiModel, localModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}),
    registry: createRegistry([gemini, freeAdapter({ id: "ollama", baseUrl: "http://127.0.0.1:11434/v1" }, fetchFn, 32_768)]),
    maxRateLimitWaitMs: 180_000, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  const req: ModelRequest = { system: FIXED, messages: MAIL, maxTokens: 4_096, sessionId: "s" };
  const r = await router.complete(req);
  assert.equal(r.provider, "ollama");
  assert.match(r.text, /4411/);
  assert.equal(gemini.calls.length, 0, "the mail stays off Gemini");
  assert.equal(seen.length, 1);
});

test("E-129: the context asked for: none for a short request or with 0, the smallest step that holds it, never above the cap", () => {
  assert.equal(contextFor(2_000, 1_024, 65_536), undefined, "fits Ollama's own 4,096");
  assert.equal(contextFor(51_000, 4_096, 0), undefined, "0 leaves Ollama's own setting");
  assert.equal(contextFor(12_000, 1_024, 65_536), 8_192);
  assert.equal(contextFor(51_000, 4_096, 65_536), 32_768);
  assert.equal(contextFor(51_000, 4_096, 16_384), 16_384, "never above the cap");
  assert.equal(contextFor(2_000_000, 4_096, 1_000_000), 262_144);
  assert.equal(autoContextCap(1 * GIB), 0, "the 1 GB server keeps Ollama's own setting");
  assert.equal(autoContextCap(8 * GIB), 32_768);
  assert.equal(autoContextCap(32 * GIB), 65_536);
  assert.equal(nativeChatUrl("http://127.0.0.1:11434/v1/"), "http://127.0.0.1:11434/api/chat");
  assert.equal(nativeChatUrl("http://127.0.0.1:11434"), "http://127.0.0.1:11434/api/chat");
  const small = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", totalMemoryBytes: 1 * GIB });
  assert.ok(small);
});

test("E-129: the 1 GB server sends no context size, as before", async () => {
  const { fetchFn, seen } = fakeOllama();
  const ollama = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: fetchFn, totalMemoryBytes: 1 * GIB });
  await assert.rejects(ollama.complete(request()), (e: unknown) => e instanceof ProviderFailure && e.status === 413);
  assert.equal(seen[0]!.body.options.num_ctx, undefined);
});

test("E-129: tool calls and results go in Ollama's own form and come back as IMPEX's", async () => {
  const wire = toNative("sys", [
    { role: "user", text: "Look", images: [{ mediaType: "image/png", data: "aGVsbG8=" }] },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "email_search", input: { query: "is:unread" } }, { id: "c2", name: "web_read", input: "{bad" }] },
    { role: "tool", toolCallId: "c1", text: "two mails" },
    { role: "tool", toolCallId: "c2", text: "a page", images: [{ mediaType: "image/png", data: "cGFnZQ==" }] },
  ]);
  assert.deepEqual(wire[0], { role: "system", content: "sys" });
  assert.deepEqual(wire[1], { role: "user", content: "Look", images: ["aGVsbG8="] });
  assert.deepEqual(wire[2]!.tool_calls, [
    { type: "function", function: { name: "email_search", arguments: { query: "is:unread" } } },
    { type: "function", function: { name: "web_read", arguments: { _invalid_arguments: "{bad" } } },
  ]);
  assert.deepEqual(wire[3], { role: "tool", content: "two mails", tool_name: "email_search" });
  assert.deepEqual(wire[4], { role: "tool", content: "a page", tool_name: "web_read" });
  assert.deepEqual(wire[5], { role: "user", content: "(The picture returned by the tool call above.)", images: ["cGFnZQ=="] });

  const { fetchFn } = fakeOllama({
    model: "qwen3.5:4b", done: true, done_reason: "stop", prompt_eval_count: 900, prompt_eval_cached_count: 800, eval_count: 20,
    message: { role: "assistant", content: "", tool_calls: [{ function: { name: "email_read", arguments: { id: "m1" } } }] },
  });
  const r = await new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: fetchFn, totalMemoryBytes: 8 * GIB }).complete(request({ system: "s", tools: [{ name: "email_read", description: "Read one email", inputSchema: { type: "object", properties: { id: { type: "string" } } } }] }));
  assert.equal(r.stopReason, "tool_use");
  assert.equal(r.toolCalls![0]!.name, "email_read");
  assert.deepEqual(r.toolCalls![0]!.input, { id: "m1" });
  assert.deepEqual(r.tokens, { input: 100, output: 20, cacheRead: 800, cacheWrite: 0 });

  const { fetchFn: cut } = fakeOllama({ model: "qwen3.5:4b", done: true, done_reason: "length", message: { role: "assistant", content: "Dana wan" } });
  const long = await new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: cut, totalMemoryBytes: 8 * GIB }).complete(request({ system: "s" }));
  assert.equal(long.stopReason, "max_tokens");
});

test("E-129: Ollama's refusals keep their meaning: a missing model, a request too long, not enough memory, no connection", async () => {
  const answer = (status: number, error: string) => (async () => json({ error }, status)) as typeof fetch;
  const ask = (f: typeof fetch) => new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: f, totalMemoryBytes: 8 * GIB }).complete(request());
  await assert.rejects(ask(answer(404, 'model "qwen3.5:4b" not found, try pulling it first')), (e: unknown) => e instanceof ProviderFailure && e.status === 404);
  await assert.rejects(ask(answer(400, "the input length exceeds the context length")), (e: unknown) => e instanceof ProviderFailure && e.status === 413 && (e.sentChars ?? 0) > 40_000);
  await assert.rejects(ask(answer(500, "model requires more system memory (9.1 GiB) than is available (6.2 GiB)")), (e: unknown) =>
    e instanceof ProviderFailure && e.status === 413 && /asked for a context of 32768 tokens/.test(e.message));
  await assert.rejects(ask(answer(500, "llama runner process has terminated")), (e: unknown) => e instanceof ProviderFailure && e.status === 500);
  await assert.rejects(ask((async () => { throw new TypeError("fetch failed"); }) as typeof fetch), (e: unknown) => e instanceof ProviderFailure && e.transport === "connection");
  await assert.rejects(ask((async () => json({})) as typeof fetch), (e: unknown) => e instanceof ProviderFailure && e.status === 502);
});

test("E-129: IMPEX_OLLAMA_CONTEXT is auto by default, takes 0 or a size, and refuses anything else", () => {
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_test_000000000000000000000000000000000000000000000000" }).ollamaContext, "auto");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_test_000000000000000000000000000000000000000000000000", IMPEX_OLLAMA_CONTEXT: "0" }).ollamaContext, 0);
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_test_000000000000000000000000000000000000000000000000", IMPEX_OLLAMA_CONTEXT: "32768" }).ollamaContext, 32_768);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_test_000000000000000000000000000000000000000000000000", IMPEX_OLLAMA_CONTEXT: "100" }), /IMPEX_OLLAMA_CONTEXT/);
});

test("E-129: a failed step is still a ModelError naming Ollama when the context cannot hold it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ollama-native-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const { fetchFn } = fakeOllama();
  const router = createRouter({
    candidates: [geminiModel, localModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}),
    registry: createRegistry([new FakeProvider("gemini", []), freeAdapter({ id: "ollama", baseUrl: "http://127.0.0.1:11434/v1" }, fetchFn, 8_192)]),
    maxRateLimitWaitMs: 180_000, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  await assert.rejects(router.complete({ system: FIXED, messages: MAIL, maxTokens: 4_096, sessionId: "s" }), (e: unknown) =>
    e instanceof ModelError && /Ollama \(qwen3\.5:4b\) refused this request as too long/.test(e.message));
});

// Independent review of PR #91 (a fresh Claude reviewer; Codex does not review drafts and OpenCode timed out).
test("E-129 review: not enough memory without a context size asked is the model's trouble, not the request's length", async () => {
  const noMemory = (async () => json({ error: "model requires more system memory (2.1 GiB) than is available (0.6 GiB)" }, 500)) as typeof fetch;
  // The 1 GB server sends no size: a shorter request cannot fix this, so it is a server failure (benched, not "too long").
  const server = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: noMemory, totalMemoryBytes: 1 * GIB });
  await assert.rejects(server.complete(request()), (e: unknown) => e instanceof ProviderFailure && e.status === 500 && !/asked for a context/.test(e.message));
  // With a size asked for, the request needs more than this computer holds: a size refusal that names the size.
  const pc = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: noMemory, totalMemoryBytes: 8 * GIB });
  await assert.rejects(pc.complete(request()), (e: unknown) => e instanceof ProviderFailure && e.status === 413 && /asked for a context of 32768 tokens/.test(e.message));
});

test("E-129 review: pictures count toward the context asked for", async () => {
  const { fetchFn, seen } = fakeOllama();
  const ollama = new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: fetchFn, totalMemoryBytes: 32 * GIB });
  const pic = { mediaType: "image/png", data: "aGVsbG8=" } as const;
  await ollama.complete(request({ system: "s".repeat(60_000), messages: [{ role: "user", text: "What is in these?", images: [pic, pic, pic, pic, pic] }] }));
  // 60,000 characters and a 4,096-token reply fit 32K; with five pictures they do not.
  assert.equal(seen[0]!.body.options.num_ctx, 65_536);
});

test("E-129 review: a prompt longer than its context is refused, never cut silently", async () => {
  const { fetchFn, seen } = fakeOllama();
  await new OllamaProvider({ baseUrl: "http://127.0.0.1:11434/v1", fetch: fetchFn, totalMemoryBytes: 8 * GIB }).complete(request());
  assert.equal(seen[0]!.body.truncate, false);
});

test("E-129 review: auto sizes only an Ollama on this computer; another computer's keeps its own setting unless a size is set", async () => {
  const { fetchFn, seen } = fakeOllama();
  await assert.rejects(new OllamaProvider({ baseUrl: "http://192.168.1.20:11434/v1", fetch: fetchFn, totalMemoryBytes: 32 * GIB }).complete(request()));
  assert.equal(seen[0]!.body.options.num_ctx, undefined);
  await new OllamaProvider({ baseUrl: "http://192.168.1.20:11434/v1", fetch: fetchFn, maxContextTokens: 32_768 }).complete(request());
  assert.equal(seen[1]!.body.options.num_ctx, 32_768);
  await new OllamaProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchFn, totalMemoryBytes: 32 * GIB }).complete(request());
  assert.equal(seen[2]!.body.options.num_ctx, 32_768);
});
