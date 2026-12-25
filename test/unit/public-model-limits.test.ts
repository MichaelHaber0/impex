// Model limits on the public line (ADR-0355): a model that refuses a request is left and the next one answers, and what
// goes to Groq fits its 8,000 tokens a minute. Mocked: stub models and a stub fetch, no network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { modelBroker, modelTransports, ModelPool } from "../../src/billing/model-broker.ts";
import { brokerModels } from "../../src/billing/model-broker-client.ts";
import { modelPool } from "../../src/billing/policy-builder.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";
import type { Candidate, ProviderPolicy } from "../../src/public/model-gate.ts";

const price = { input: 0, output: 0 };
const pool = { requestsPerDay: 1_000, tokensPerDay: 5_000_000 };
const provider = (name: string): ProviderPolicy => ({ provider: name, endUsers: "allowed", trainsOnPrompts: false, pool });
const model = (p: string, m: string, tier: Candidate["tier"] = "efficient", context = 128_000): Candidate => ({ provider: p, model: m, price, tier, context, tools: true });

/** The real public turn, the real broker client, the real broker and its real adapters; only the providers' servers are stubs. */
function line(policies: ProviderPolicy[], candidates: Candidate[], answer: (model: string, body: Record<string, unknown>, chars: number) => Response, clock = { at: Date.now() }) {
  const dir = mkdtempSync(join(tmpdir(), "impex-public-limits-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: Array<{ model: string; chars: number }> = [];
  const net = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    asked.push({ model: String(body.model), chars: init.body.length });
    return answer(String(body.model), body, init.body.length);
  }) as unknown as typeof fetch;
  const poolStore = new ModelPool(new DatabaseSync(":memory:"));
  const broker = modelBroker({ policies: () => ({ policies, candidates }), transports: modelTransports({ IMPEX_BROKER_GROQ_API_KEY: "test-only", IMPEX_BROKER_GEMINI_API_KEY: "test-only" }, net), pool: poolStore, now: () => clock.at });
  const toBroker = (async (_url: string, init: { body: string }) => { const r = await broker.complete(JSON.parse(init.body)); return Response.json(r.body, { status: r.status }); }) as unknown as typeof fetch;
  const at = clock.at;
  const platform = createPlatform({ accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => clock.at, sendCode: async () => true, policies, candidates, providers: brokerModels({ url: "http://broker.invalid", fetch: toBroker }), mail: { domain: "example.test" } });
  const person = (name: string) => {
    const account = accounts.createPasswordAccount(`${name}@example.com`, "hash", at)!;
    platform.store.provision(account, at);
    const tenant = platform.store.tenant(account);
    const conversation = tenant.createConversation("c", at).id;
    return { account, tenant, conversation, say: async (text: string) => (await platform.chat.turn(account, conversation, text)).reply };
  };
  const { account, tenant, conversation } = person("u");
  return { platform, accounts, account, tenant, conversation, person, asked, close: () => { accounts.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const ok = (text: string) => Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

for (const status of [400, 404, 413]) test(`E-1366: a model that refuses the request (HTTP ${status}) is asked once, and another one answers`, async () => {
  const l = line([provider("groq")], [model("groq", "refuses"), model("groq", "works", "strong")], (m) => (m === "refuses" ? Response.json({ error: { message: "Request too large for this model" } }, { status }) : ok("Here you go.")));
  const r = await l.platform.chat.turn(l.account, l.conversation, "hello");
  assert.equal(r.reply, "Here you go.");
  assert.deepEqual(l.asked.map((a) => a.model), ["refuses", "works"]);
  l.close();
});

test("E-1366: when every model refuses the request, each is asked once and the user gets a plain answer about it", async () => {
  const l = line([provider("groq")], [model("groq", "one"), model("groq", "two")], () => Response.json({ error: { message: "bad" } }, { status: 400 }));
  const r = await l.platform.chat.turn(l.account, l.conversation, "hello");
  assert.equal(l.asked.length, 2);
  assert.match(r.reply, /try again/i);
  l.close();
});

test("E-1367: a long conversation is fitted to Groq's 8,000 tokens a minute instead of being refused", async () => {
  // As Groq answers: the request's tokens (about 3.6 characters each) and the reply's together, above 8,000 refused.
  const l = line([provider("groq")], [model("groq", "openai/gpt-oss-120b", "strong", 131_072)], (_m, body, chars) => (chars / 3.6 + Number(body.max_tokens ?? body.max_completion_tokens) > 8_000 ? Response.json({ error: { message: "Request too large ... on tokens per minute (TPM): Limit 8000" } }, { status: 413 }) : ok("Fitted.")));
  for (let i = 0; i < 12; i++) l.tenant.addMessage(l.conversation, i % 2 ? "assistant" : "user", `message ${i} ${"words and more words ".repeat(200)}`);
  assert.equal((await l.platform.chat.turn(l.account, l.conversation, "And what did I ask you just now?")).reply, "Fitted.");
  assert.equal(l.asked.length, 1);
  l.close();
});

test("E-1367: the tool list counts when a model is picked, so a small one is not asked for what it cannot hold", async () => {
  const l = line([provider("groq"), provider("gemini")], [model("groq", "tiny", "efficient", 5_000), model("gemini", "big", "strong")], () => ok("Done."));
  assert.equal((await l.platform.chat.turn(l.account, l.conversation, "hello")).reply, "Done.");
  assert.deepEqual(l.asked.map((a) => a.model), ["big"]);
  l.close();
});

test("E-1368: the proposed Groq allowance stays under what its page says (100 requests and 200,000 tokens a day for each model)", () => {
  for (const m of ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "llama-3.1-8b-instant"]) {
    const p = modelPool("groq", m)!;
    assert.ok(p.requestsPerDay <= 100 && p.tokensPerDay <= 200_000, m);
  }
});

// What one Groq model and all of Groq have for the public line in a day (the file on the server, 2026-12-22): a call reserves
// about 6,500 tokens, so a model answers a dozen texts a day and every wasted reservation is a text nobody can send.
const groq: ProviderPolicy = { provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 200, tokensPerDay: 300_000 } };
const daily = (m: string): Candidate => ({ ...model("groq", m), pool: { requestsPerDay: 45, tokensPerDay: 90_000 } });
const MORNING = Date.UTC(2026, 11, 22, 8); // the allowances start again at 00:00 UTC
const tooMany = (message: string, seconds: number) => Response.json({ error: { message } }, { status: 429, headers: { "retry-after": String(seconds) } });

test("E-1503: calls the provider turned away for its rate limit do not use up the day's tokens for everybody", async () => {
  const clock = { at: MORNING };
  let full = true;
  const l = line([groq], [daily("one")], () => (full ? tooMany("Rate limit reached on tokens per minute (TPM): Limit 8000", 20) : ok("Here you go.")), clock);
  for (let i = 0; i < 20; i++) { await l.platform.chat.turn(l.account, l.conversation, "hello"); clock.at += 60_000; }
  assert.equal(l.asked.length, 20, "each text asked the model once and was turned away: no token was used");
  full = false;
  assert.equal((await l.platform.chat.turn(l.account, l.conversation, "hello")).reply, "Here you go.");
  l.close();
});

test("E-1503: a call the broker turned away without asking the provider costs nothing at all", async () => {
  const clock = { at: MORNING };
  // The provider's day is used up. It says to come back in 20 seconds; the broker knows better and rests the model for an hour.
  const l = line([groq], [daily("one")], () => tooMany("Quota exceeded for quota metric: requests per day", 20), clock);
  const used = () => ["groq", "groq/one"].flatMap((k) => [`pool:${k}:requests`, `pool:${k}:tokens`]).map((k) => l.accounts.used(k, 86_400_000, clock.at));
  await l.platform.chat.turn(l.account, l.conversation, "hello");
  const before = used();
  clock.at += 31_000;
  await l.platform.chat.turn(l.account, l.conversation, "hello");
  assert.equal(l.asked.length, 1, "the second text did not reach the provider");
  assert.deepEqual(used(), before);
  l.close();
});

test("E-1503: a rate limit while research is planned rests that model only; it is not a failure of the whole provider", async () => {
  const clock = { at: MORNING };
  const l = line([groq], ["one", "two", "three", "four"].map(daily), () => tooMany("Rate limit reached on tokens per minute (TPM)", 40), clock);
  const chat = l.platform.chat as unknown as { plan(account: string, isPrivate: boolean, question: string, signal: AbortSignal): Promise<string> };
  for (let i = 0; i < 3; i++) await assert.rejects(chat.plan(l.account, false, "what does a kiln cost", new AbortController().signal));
  assert.equal(new Set(l.asked.map((a) => a.model)).size, 3, "each try went to a model that was not resting");
  assert.deepEqual(l.platform.gate.health().map((h) => h.open), [false], "three rate limits did not stop Groq for everybody");
  assert.equal(l.accounts.used("pool:groq:tokens", 86_400_000, clock.at), 0);
  l.close();
});

test("E-1504: one busy person cannot use up the day's free AI: who has had little of it is still answered", async () => {
  const clock = { at: MORNING };
  // What a call really costs: nearly all of it is the instructions and the tools that go with every text.
  const l = line([groq], ["one", "two", "three"].map(daily), () => Response.json({ choices: [{ message: { content: "Here you go." }, finish_reason: "stop" }], usage: { prompt_tokens: 6_000, completion_tokens: 200 } }), clock);
  const busy = l.person("busy"), other = l.person("other");
  let answered = 0, last = "";
  for (let i = 0; i < 60; i++) { last = await busy.say("hello"); clock.at += 60_000; if (last === "Here you go.") answered++; }
  assert.ok(answered >= 25, `a busy person still gets most of a quiet day: ${answered}`);
  assert.match(last, /your part of today's free AI/i, "and is told why it ends");
  for (let i = 0; i < 3; i++) assert.equal(await other.say("hello"), "Here you go.");
  l.close();
});

test("E-1506: a model that asks for ten tools at once sees a result for every call that is kept, so no provider refuses the next request", async () => {
  type Sent = { role: string; tool_calls?: { id: string }[]; tool_call_id?: string };
  const l = line([groq], [model("groq", "one")], (_m, body) => {
    const sent = body.messages as Sent[], calls = sent.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? []), results = sent.filter((m) => m.role === "tool").map((m) => m.tool_call_id);
    if (!calls.length) return Response.json({ choices: [{ message: { content: null, tool_calls: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, type: "function", function: { name: "calculate", arguments: JSON.stringify({ expression: `${i} + 1` }) } })) }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    return calls.some((id) => !results.includes(id)) ? Response.json({ error: { message: "An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'." } }, { status: 400 }) : ok(`${results.length} sums done.`);
  });
  assert.match((await l.platform.chat.turn(l.account, l.conversation, "calculate ten sums")).reply, /^[1-9]\d* sums done\.$/);
  l.close();
});
