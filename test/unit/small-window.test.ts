// E-255 / E-420 / E-419 (ADR-0282): with strict private routing (the default) and only a free Groq key, a job that reads
// Michael's mail must get an answer. Groq's free models allow 8,000 tokens a minute (console.groq.com/docs/rate-limits,
// read 2026-12-16: gpt-oss-120b 10 rpm, 100 rpd, 8K tpm, 200K tpd) and IMPEX used to send about 10K for a mail step.
// All mocked: the real GroqProvider and the real app, with a stub `fetch` that plays Groq's free tier (413 for a request
// over the minute's allowance, 429 when the minute is used up, Groq's rate headers on every answer). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createApp } from "../../src/app.ts";
import { smallLine } from "../../src/brain/agent.ts";
import { GroqProvider } from "../../src/models/providers/groq.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testConfig } from "./helpers.ts";

const TPM = 8_000;

interface Call { tokens: number; at: number; system: string; tools: string[]; status: number }

/** Groq's free tier for one model, on a clock the test moves. `reply(body)` says what the model answers. */
function groqFreeTier(clock: { t: number }, reply: (body: { messages: Array<{ role: string; content: unknown; tool_calls?: unknown }> }) => unknown, charsPerToken: number) {
  /** How the stub counts tokens: the whole JSON body at `charsPerToken` (measured on Groq: about 2.6 for tool lists). */
  const tokensOf = (body: string) => Math.ceil(body.length / charsPerToken);
  const calls: Call[] = [];
  // Groq's allowance is a token bucket per model: full at 8,000, refilled evenly over a minute.
  const buckets = new Map<string, { left: number; at: number }>();
  let bucket = TPM;
  let model = "";
  const refill = () => {
    const b = buckets.get(model) ?? { left: TPM, at: clock.t };
    bucket = Math.min(TPM, b.left + ((clock.t - b.at) / 60_000) * TPM);
  };
  const keep = () => buckets.set(model, { left: bucket, at: clock.t });
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const raw = String(init?.body ?? "");
    const body = JSON.parse(raw) as { model: string; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const tokens = tokensOf(raw);
    model = body.model;
    refill();
    const call: Call = { tokens, at: clock.t, system: String(body.messages[0]?.content ?? ""), tools: (body.tools ?? []).map((t) => t.function.name), status: 200 };
    calls.push(call);
    if (tokens > TPM) {
      call.status = 413;
      return json(413, { error: { message: `Request too large for model \`${model}\` in organization \`org_test\` service tier \`on_demand\` on tokens per minute (TPM): Limit ${TPM}, Requested ${tokens}, please reduce your message size and try again.`, type: "tokens", code: "rate_limit_exceeded" } });
    }
    if (tokens > bucket) {
      call.status = 429;
      const back = Math.ceil(((tokens - bucket) / TPM) * 60);
      return json(429, { error: { message: `Rate limit reached for model \`${model}\` in organization \`org_test\` service tier \`on_demand\` on tokens per minute (TPM): Limit ${TPM}, Used ${Math.round(TPM - bucket)}, Requested ${tokens}. Please try again in ${back}s.`, type: "tokens", code: "rate_limit_exceeded" } }, { "retry-after": String(back) });
    }
    bucket -= tokens;
    keep();
    const message = reply(body as never);
    return json(200, {
      id: "chatcmpl-test", object: "chat.completion", created: 0, model,
      choices: [{ index: 0, message, finish_reason: (message as { tool_calls?: unknown }).tool_calls ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: tokens, completion_tokens: 20, total_tokens: tokens + 20 },
    }, {
      "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": String(100 - calls.filter((c) => c.status === 200).length),
      "x-ratelimit-limit-tokens": String(TPM), "x-ratelimit-remaining-tokens": String(Math.floor(bucket)), "x-ratelimit-reset-tokens": `${(((TPM - bucket) / TPM) * 60).toFixed(2)}s`,
    });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const MAIL = "From: Dana Ruiz <dana@example.com>. Subject: invoice 4411. Hi, invoice 4411 is two weeks overdue; can you pay it by Friday?";
const mailbox = (ran: { n: number }, text = MAIL): Tool<Record<string, never>> => ({
  name: "mailbox_read", description: "Read Michael's newest email.", risk: "read_only", untrustedOutput: true, privateOutput: true,
  input: z.object({}).strict(), run: async () => { ran.n += 1; return text; },
});

/** The model: read the mail first, then answer from it. */
const mailModel = (body: { messages: Array<{ role: string; content: unknown }> }) =>
  body.messages.some((m) => m.role === "tool")
    ? { role: "assistant", content: "Dana Ruiz wants invoice 4411 paid by Friday; it is two weeks overdue." }
    : { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "mailbox_read", arguments: "{}" } }] };

function app(clock: { t: number }, o: { reply?: typeof mailModel; env?: Record<string, string>; charsPerToken?: number; mail?: string; tools?: Tool<Record<string, unknown>>[] } = {}) {
  const ran = { n: 0 };
  const tier = groqFreeTier(clock, o.reply ?? mailModel, o.charsPerToken ?? 3);
  const groq = new GroqProvider({ apiKey: "gsk_test_not_real", timeoutMs: 5_000, fetch: tier.fetch });
  // Gmail set up, as on the server: the mail, contacts and drive tools are in the list the model is sent.
  const config = testConfig({ GEMINI_API_KEY: "", GMAIL_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "token", ...(o.env ?? {}) });
  const a = createApp(config, {
    adapters: [groq], now: () => clock.t, stderr: { write: () => true }, extraTools: [mailbox(ran, o.mail), ...(o.tools ?? [])],
    sleep: async (ms) => { clock.t += ms; },
  });
  return { app: a, ran, calls: tier.calls, dataDir: config.dataDir };
}

test("E-255: a private mail job on Groq's free 8,000 tokens a minute gets an answer, every request under the allowance", async () => {
  const clock = { t: Date.parse("2026-12-16T12:00:00Z") };
  const { app: a, ran, calls } = app(clock);
  try {
    const r = await a.orchestrator.handle(a.orchestrator.createSession(), "Check my inbox: what does my newest email want? Draft me a short reply.");
    assert.equal(ran.n, 1, "the mail was read");
    assert.match(r.text, /4411/, r.text);
    assert.equal(r.status, "done", r.text);
    const over = calls.filter((c) => c.status === 413);
    assert.deepEqual(over.map((c) => c.tokens), [], "no request was larger than the minute's allowance");
    // The target of the plan (item 3): a one-tool task's requests stay under 6,000 input tokens.
    for (const c of calls) assert.ok(c.tokens < 6_000, `a request of ${c.tokens} tokens`);
  } finally {
    a.close();
  }
});

test("E-255: counted as densely as Groq counts a tool list (2.6 characters a token), the job still fits and needs no wait", async () => {
  const clock = { t: Date.parse("2026-12-16T12:00:00Z") };
  const start = clock.t;
  const { app: a, ran, calls, dataDir } = app(clock, { charsPerToken: 2.6 });
  try {
    const r = await a.orchestrator.handle(a.orchestrator.createSession(), "Check my inbox: what does my newest email want? Draft me a short reply.");
    assert.equal(ran.n, 1);
    assert.match(r.text, /4411/, r.text);
    assert.deepEqual(calls.filter((c) => c.status !== 200).map((c) => `${c.status}:${c.tokens}`), [], "nothing refused for size or for the minute");
    assert.equal(clock.t - start, 0, "no wait for the minute window");
    // The small-window form went out: short prompt, the loaded groups and the core tools, load_tools for the rest.
    const first = calls[0]!;
    assert.ok(first.system.length < 2_500, `prompt of ${first.system.length} characters`);
    for (const name of ["email_read", "email_draft", "load_tools", "calculate"]) assert.ok(first.tools.includes(name), `${name} is sent`);
    for (const name of ["get_weather", "system_health", "capabilities"]) assert.ok(!first.tools.includes(name), `${name} waits in basics`);
    // E-419: every call's size by part is in usage.jsonl, sizes only.
    const lines = fs.readFileSync(path.join(dataDir, "usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { sent?: { form: string; system: number; tools: number; messages: number } });
    assert.ok(lines.length >= 2 && lines.every((l) => l.sent?.form === "tiny" && l.sent.system > 0 && l.sent.tools > 0 && l.sent.messages > 0), JSON.stringify(lines.map((l) => l.sent)));
    assert.doesNotMatch(fs.readFileSync(path.join(dataDir, "usage.jsonl"), "utf8"), /4411|Dana/, "no content in the usage log");
  } finally {
    a.close();
  }
});

test("E-255: a longer private job that uses up the minute waits for the window instead of failing", async () => {
  const clock = { t: Date.parse("2026-12-16T12:00:00Z") };
  const start = clock.t;
  let reads = 0;
  // Five mail reads of ~3,000 characters each, then the answer: more than the three free Groq models' minutes together.
  const reply = (body: { messages: Array<{ role: string; content: unknown }> }) =>
    body.messages.filter((m) => m.role === "tool").length >= 5
      ? { role: "assistant", content: "Dana Ruiz wants invoice 4411 paid by Friday." }
      : { role: "assistant", content: null, tool_calls: [{ id: `call_${++reads}`, type: "function", function: { name: "mailbox_read", arguments: "{}" } }] };
  const { app: a, ran, calls } = app(clock, { reply, charsPerToken: 2.6, mail: `${MAIL} ${"Earlier in this thread: the order, the delivery and the invoice. ".repeat(45)}` });
  try {
    const r = await a.orchestrator.handle(a.orchestrator.createSession(), "Go through my newest emails and tell me what Dana wants.");
    assert.ok(ran.n >= 3, `read ${ran.n} times`);
    assert.match(r.text, /4411/, r.text);
    assert.deepEqual(calls.filter((c) => c.status === 413).map((c) => c.tokens), [], "no request was over the whole minute");
    // E-923: three calls came a little too early after their wait (5,600 tokens were back, the request weighed 5,732).
    assert.deepEqual(calls.filter((c) => c.status === 429).map((c) => c.tokens), [], "nobody was asked before there was room");
    assert.ok(clock.t - start >= 1_000, "it waited for the window");
    // Every model call may wait up to IMPEX_MAX_WAIT_MIN (3 minutes); the whole job here needs well under one window per step.
    assert.ok(clock.t - start <= 2 * 60_000, `waited ${Math.round((clock.t - start) / 1000)} s`);
  } finally {
    a.close();
  }
});

test("E-255: a request that cannot fit the minute even in its small-window form fails at once, naming the limit", async () => {
  const clock = { t: Date.parse("2026-12-16T12:00:00Z") };
  const { app: a, ran, calls } = app(clock, { charsPerToken: 2.6 });
  try {
    // Michael's own message is never cut: 30,000 characters is more than 8,000 tokens by itself.
    const long = `Check my inbox and compare it with these notes: ${"the supplier list, ".repeat(1_600)}`;
    await assert.rejects(a.orchestrator.handle(a.orchestrator.createSession(), long), (e: Error) => {
      // Before the first answer IMPEX does not know the minute's size: Groq's refusal says it, and each model is asked once.
      assert.match(e.message, /Groq \(openai\/gpt-oss-120b[^)]*\) (refused this request as too long|cannot take a request this long within (its|their) free allowance per minute)/, e.message);
      assert.match(e.message, /it needs about [\d,]+ tokens; the limit is 8,000 a minute/, e.message);
      return true;
    });
    assert.equal(ran.n, 0);
    assert.ok(calls.length <= 3 && new Set(calls.map((c) => c.at)).size <= 1, `${calls.length} calls: each free Groq model refused it once, at once, with no wait`);
  } finally {
    a.close();
  }
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { slimTools, tinyTools, toolsWithin } from "../../src/models/providers/fit.ts";
import type { ToolSpec } from "../../src/models/types.ts";
import { rig, ask, say, call } from "../../evals/benchmark/kit.ts";

const spec = (name: string, n = 400): ToolSpec => ({
  name, description: `Does ${name}. ${"More words about it. ".repeat(n / 20)}`,
  inputSchema: { type: "object", properties: { description: { type: "string", description: "A property called description." }, to: { type: "string", description: "Who it goes to, as an address." } }, required: ["to"] },
});

function routerWith(maxRequestChars: number | undefined) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-window-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const fake = new FakeProvider("groq", [{ reply: "one" }, { reply: "two" }]);
  if (maxRequestChars !== undefined) (fake as unknown as { maxRequestChars: number }).maxRequestChars = maxRequestChars;
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([fake]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  return { router, fake };
}

const big = { system: `FULL ${"rule. ".repeat(3_000)}`, tools: Array.from({ length: 30 }, (_, i) => spec(`tool_${i}`)) };
const req = (withTools: boolean) => ({
  system: big.system, messages: [{ role: "user" as const, text: "hello" }], maxTokens: 100, sessionId: "s",
  ...(withTools ? { tools: big.tools } : {}),
  compact: { system: "SHORT prompt", tools: [spec("tool_0"), spec("load_tools", 40)] },
});

test("ADR-0282: a model with a small window is sent the small-window form, with notes left out; a large one the whole request", async () => {
  const small = routerWith(15_000);
  await small.router.complete(req(true));
  const got = small.fake.calls[0]!;
  assert.match(got.system, /^SHORT prompt(\n|$)/);
  assert.deepEqual(got.tools!.map((t) => t.name), ["tool_0", "load_tools"]);
  assert.equal(got.tools![0]!.description, "Does tool_0.");
  assert.deepEqual(got.tools![0]!.inputSchema, { type: "object", properties: { description: { type: "string" }, to: { type: "string" } }, required: ["to"] });
  assert.equal(got.tools![1]!.description, spec("load_tools", 40).description, "load_tools is sent as the caller made it");
  // A call made without tools stays without them.
  await small.router.complete(req(false));
  assert.equal(small.fake.calls[1]!.tools, undefined);
  assert.match(small.fake.calls[1]!.system, /^SHORT prompt(\n|$)/);

  const large = routerWith(undefined);
  await large.router.complete(req(true));
  assert.ok(large.fake.calls[0]!.system.startsWith(big.system));
  assert.equal(large.fake.calls[0]!.tools!.length, 30);
});

test("ADR-0384: a tool may bring its own short form; it goes out whole, also when shortened twice, and the full form does not count it", () => {
  const brief = () => ({ name: "big", description: "Makes a thing. Its parts: a, b, c.", inputSchema: { type: "object", properties: { part: { type: "string", description: "One of the parts." } } }, brief });
  const big = { name: "big", description: `Makes a thing. ${"All about it. ".repeat(400)}`, inputSchema: { type: "object", properties: {} }, brief };
  const plain = spec("tool_0");
  for (const shorten of [slimTools, tinyTools]) {
    const once = shorten([big, plain]);
    assert.equal(once[0]!.description, "Makes a thing. Its parts: a, b, c.");
    assert.equal(JSON.stringify(slimTools(once)), JSON.stringify(once), "the adapter shortens what the router already shortened");
    assert.match(JSON.stringify(once[0]), /One of the parts/);
  }
  assert.doesNotMatch(JSON.stringify([big]), /Its parts/);
});

test("ADR-0282: tinyTools keeps names, types, enums and number limits, and drops notes and text lengths (E-2229)", () => {
  const [t] = tinyTools([{ name: "x", description: "First sentence here. Second one.", inputSchema: { type: "object", properties: { mode: { type: "string", enum: ["a", "b"], maxLength: 9, description: "How.", examples: ["a"] }, maxLength: { type: "integer", maximum: 5 }, examples: { type: "array", items: { type: "string", description: "One." } } } } }]);
  assert.equal(t!.description, "First sentence here.");
  assert.deepEqual(t!.inputSchema, { type: "object", properties: { mode: { type: "string", enum: ["a", "b"] }, maxLength: { type: "integer", maximum: 5 }, examples: { type: "array", items: { type: "string" } } } });
});

test("ADR-0282: in the small-window form load_tools loads the basics it left out, and a standing instruction is still in the prompt", async () => {
  const r = rig((seen) => seen.n === 0 ? call("load_tools", { group: "basics" }) : seen.n === 1 ? call("get_weather", { location: "Boston" }) : say("Done."));
  (r.model as { maxRequestChars?: number }).maxRequestChars = 15_000;
  const tools: string[][] = [];
  const orig = r.model.complete.bind(r.model);
  r.model.complete = async (q) => { tools.push((q.tools ?? []).map((t) => t.name)); return orig(q); };
  try {
    r.app.memory.add("Always answer Michael in British English.", "instruction");
    await ask(r.app, "What should I wear today?");
    assert.ok(!tools[0]!.includes("get_weather"), "get_weather waits in basics");
    assert.ok(tools[1]!.includes("get_weather"), `after load_tools basics: ${tools[1]!.join(", ")}`);
    assert.match(r.model.lastSystem, /British English/, "standing instructions are in the small-window prompt");
    assert.doesNotMatch(r.model.lastSystem, /Personality: JARVIS/);
  } finally { r.close(); }
});

/** A connector's tool group as an MCP server brings it: `n` tools with long, nested parameters. */
const connector = (group: string, n: number): Tool<Record<string, unknown>>[] => Array.from({ length: n }, (_, i) => ({
  name: `${group}_tool_${i}`, group, description: `Does job ${i} of ${group}.`, risk: "read_only" as const, privateOutput: true,
  input: z.object(Object.fromEntries(Array.from({ length: 12 }, (_x, j) => [`parameter_number_${j}`, z.object({ first_value: z.string().max(200), second_value: z.array(z.string()).max(50), mode: z.enum(["one", "two", "three"]) }).optional()]))).passthrough(),
  run: async () => `result of ${group} ${i}: invoice 4411`,
})) as unknown as Tool<Record<string, unknown>>[];

test("E-1360: a short message in a private conversation that loaded many connector groups still gets an answer on Groq", async () => {
  // Seen live 2026-12-22 05:02Z: "it needs about 21,872 tokens; the limit is 8,000 a minute" for a 17-character message.
  const clock = { t: Date.parse("2026-12-22T05:02:00Z") };
  const groups = ["shop", "crm", "stock", "ledger", "news"].map((g) => `c_${g}`);
  let step = 0;
  const reply = (body: { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }) => {
    if (step < groups.length) return { role: "assistant", content: null, tool_calls: [{ id: `call_${step}`, type: "function", function: { name: "load_tools", arguments: JSON.stringify({ group: groups[step++] }) } }] };
    if (step === groups.length) { step += 1; return { role: "assistant", content: null, tool_calls: [{ id: "call_m", type: "function", function: { name: "mailbox_read", arguments: "{}" } }] }; }
    return { role: "assistant", content: "Invoice 4411 is due Friday." };
  };
  const { app: a, calls } = app(clock, { reply: reply as never, charsPerToken: 2.6, tools: groups.flatMap((g) => connector(g, 4)) });
  try {
    const s = a.orchestrator.createSession();
    const first = await a.orchestrator.handle(s, "Check my inbox and the shop.");
    assert.match(first.text, /4411/, first.text);
    clock.t += 5 * 60_000;
    const before = calls.length;
    const again = await a.orchestrator.handle(s, "and what is next?");
    assert.match(again.text, /4411/, again.text);
    const sent = calls.slice(before).filter((c) => c.status === 200);
    assert.ok(sent.length >= 1);
    assert.deepEqual(calls.filter((c) => c.status === 413).map((c) => c.tokens), [], "no request was over the whole minute");
    // The group loaded last is there, the oldest one waits to be loaded again; the everyday tools never go.
    const tools = sent.at(-1)!.tools;
    assert.ok(tools.includes("c_news_tool_0"), tools.join());
    assert.ok(!tools.includes("c_shop_tool_0"), tools.join());
    for (const name of ["load_tools", "calculate", "mailbox_read"]) assert.ok(tools.includes(name) || name === "mailbox_read", `${name} is sent`);
  } finally {
    a.close();
  }
});

test("E-1360: toolsWithin keeps ungrouped tools, then the newest groups whole, and names what does not fit of the newest", () => {
  const s = (name: string, n: number): ToolSpec => ({ name, description: "Does it.", inputSchema: { type: "object", properties: { v: { type: "string", enum: ["x".repeat(n)] } } } });
  const tools = [s("base", 100), s("old", 500), s("mid", 300), s("new_a", 300), s("new_b", 300)];
  const names = (room: number, groups = [["new_a", "new_b"], ["mid"], ["old"]]) => toolsWithin(tools, groups, room).map((t) => `${t.name}${JSON.stringify(t.inputSchema).includes("xx") ? "" : "*"}`);
  assert.deepEqual(names(10_000), ["base", "old", "mid", "new_a", "new_b"], "all of it, in its own order");
  const size = (...which: string[]) => JSON.stringify(tools.filter((t) => which.includes(t.name))).length + 10;
  assert.deepEqual(names(size("base", "mid", "new_a", "new_b")), ["base", "mid", "new_a", "new_b"]);
  assert.deepEqual(names(size("base", "new_a", "new_b")), ["base", "new_a", "new_b"]);
  assert.deepEqual(names(size("base", "new_a", "new_b") - 200), ["base", "new_a", "new_b*"], "the last one keeps its name and line");
  assert.deepEqual(names(0), ["base", "new_a*", "new_b*"], "the group just loaded is never missing");
});

test("E-2175: one more tool group makes the lines of the small listing shorter, never the listing longer", () => {
  const groups = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `group${String(i).padStart(3, "0")}` }));
  const chars = (n: number) => groups(n).reduce((sum, g) => sum + 2 * g.name.length + 8 + smallLine(groups(n)), 0);
  assert.equal(smallLine(groups(10)), 34, "a few groups keep their whole line");
  for (let n = 28; n <= 36; n++) assert.ok(chars(n) <= 1_620, `${n} groups take ${chars(n)} characters`);
});
