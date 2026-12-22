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
function line(policies: ProviderPolicy[], candidates: Candidate[], answer: (model: string, body: Record<string, unknown>, chars: number) => Response) {
  const dir = mkdtempSync(join(tmpdir(), "impex-public-limits-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: Array<{ model: string; chars: number }> = [];
  const net = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    asked.push({ model: String(body.model), chars: init.body.length });
    return answer(String(body.model), body, init.body.length);
  }) as unknown as typeof fetch;
  const poolStore = new ModelPool(new DatabaseSync(":memory:"));
  const broker = modelBroker({ policies: () => ({ policies, candidates }), transports: modelTransports({ IMPEX_BROKER_GROQ_API_KEY: "test-only", IMPEX_BROKER_GEMINI_API_KEY: "test-only" }, net), pool: poolStore });
  const toBroker = (async (_url: string, init: { body: string }) => { const r = await broker.complete(JSON.parse(init.body)); return Response.json(r.body, { status: r.status }); }) as unknown as typeof fetch;
  const at = Date.now();
  const platform = createPlatform({ accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => at, sendCode: async () => true, policies, candidates, providers: brokerModels({ url: "http://broker.invalid", fetch: toBroker }), mail: { domain: "example.test" } });
  const account = accounts.createPasswordAccount("u@example.com", "hash", at)!;
  platform.store.provision(account, at);
  const tenant = platform.store.tenant(account);
  const conversation = tenant.createConversation("c", at).id;
  return { platform, account, tenant, conversation, asked, close: () => { accounts.close(); rmSync(dir, { recursive: true, force: true }); } };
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
