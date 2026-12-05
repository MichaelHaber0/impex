// E-85: a tool that bills per use (ask_chatgpt through an OpenAI API key) must be impossible while the daily budget is
// $0, unless Michael named the service in IMPEX_PAID_SERVICES. Every test here is offline: the OpenAI API is a stub
// fetch, and the global fetch is replaced so any real call to api.openai.com fails the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { loadConfig } from "../../src/config/index.ts";
import { PAID_SERVICES, paidAllowed, parsePaidServices } from "../../src/config/paid.ts";
import { createToolRegistry, inheritedLimits, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { assistantTools } from "../../src/tools/builtin/extras.ts";
import { childEnv } from "../../src/executive/agents.ts";
import { testApp } from "./helpers.ts";

const KEY = "sk-unit-only-E85-not-a-real-key";
const ctx = (fetch: typeof globalThis.fetch = globalThis.fetch): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch });

/** Replaces the global fetch for one test: every call is recorded, and none reaches the network. */
async function noNetwork<T>(body: (calls: string[]) => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    calls.push(String(url instanceof Request ? url.url : url));
    throw new Error("unit tests never reach the network");
  }) as typeof globalThis.fetch;
  try {
    return await body(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test("E-85 config: openai is a paid service Michael can name; at $0 an OpenAI key alone warns that ask_chatgpt is off", () => {
  assert.deepEqual([...PAID_SERVICES].sort(), ["elevenlabs", "openai", "sms"]);
  assert.deepEqual(parsePaidServices(" OpenAI, sms,stripe,, "), ["openai", "sms"], "known names only, lower case");
  const base = { GROQ_API_KEY: "gsk_x", OPENAI_API_KEY: KEY };
  const off = loadConfig(base);
  assert.deepEqual(off.paidServices, []);
  assert.match(off.warnings.join(" "), /ask_chatgpt is off: OpenAI bills every call and IMPEX spends nothing\. IMPEX_PAID_SERVICES=openai would allow it/);
  assert.ok(!off.warnings.join(" ").includes(KEY), "a warning never carries the key");
  const named = loadConfig({ ...base, IMPEX_PAID_SERVICES: "openai" });
  assert.deepEqual(named.paidServices, ["openai"]);
  assert.doesNotMatch(named.warnings.join(" "), /ask_chatgpt is off/);
  assert.match(loadConfig({ ...base, IMPEX_DAILY_BUDGET_USD: "1" }).warnings.join(" "), /ask_chatgpt is off/, "E-89: a budget does not switch it on");
  assert.doesNotMatch(loadConfig({ GROQ_API_KEY: "gsk_x" }).warnings.join(" "), /ask_chatgpt/, "no key, nothing to say");
});

test("E-85, E-89 rule: a paid service runs only when Michael named it; a budget above $0 never opens one", () => {
  assert.equal(paidAllowed({ paidServices: [] }, "openai"), false);
  assert.equal(paidAllowed({ paidServices: ["sms"] }, "openai"), false, "naming one service allows only that one");
  assert.equal(paidAllowed({ paidServices: ["openai"] }, "openai"), true);
  // Owner, 2026-12-05: "Nothing goes above $0". The budget meters paid models; nothing meters these services.
  for (const service of PAID_SERVICES) assert.equal(paidAllowed(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_DAILY_BUDGET_USD: "25" }), service), false, service);
});

test("E-85 registry: a paid tool is refused unless the registry is told the service may bill, and it never runs", async () => {
  let ran = 0;
  const paid: Tool<{ q: string }> = { name: "paid_lookup", description: "x", risk: "read_only", paid: "openai", input: z.object({ q: z.string() }).strict(), run: async () => ((ran += 1), "billed") };
  const call = { id: "1", name: "paid_lookup", input: { q: "hi" } };

  // Fail closed: a registry that was told nothing (a sub-agent's, a test's, a future one) refuses.
  const bare = await createToolRegistry([paid]).execute(call, ctx());
  assert.equal(bare.isError, true);
  assert.equal(bare.errorClass, "invalid", "a refusal is not retried");
  assert.match(bare.text, /paid_lookup bills openai per use .*IMPEX spends nothing, so it did not run and nothing was charged/);
  assert.doesNotMatch(bare.text, /IMPEX_PAID_SERVICES/, "the model is not told how to switch spending on, so it does not ask Michael to");

  // A call that cannot run fails validation, so nobody is asked to approve it.
  const checked = createToolRegistry([paid]).validate(call);
  assert.equal(checked.ok, false);
  assert.match(checked.ok ? "" : checked.error, /bills openai per use/);
  assert.equal(createToolRegistry([paid], { paid: () => true }).validate(call).ok, true);
  // A check that throws is a no.
  assert.equal((await createToolRegistry([paid], { paid: () => { throw new Error("x"); } }).execute(call, ctx())).isError, true);

  const seen: string[] = [];
  const held = await createToolRegistry([paid], { paid: (s) => (seen.push(s), false) }).execute(call, ctx());
  assert.equal(held.isError, true);
  assert.deepEqual(seen, ["openai"]);
  assert.equal(ran, 0, "a refused paid call never reaches the service");

  // A hook or a grant cannot open it: the budget check comes first.
  const hooked = createToolRegistry([paid], { paid: () => false, hooks: { before: async () => undefined, after: () => {} } });
  assert.equal((await hooked.execute(call, ctx())).isError, true);
  assert.equal(ran, 0);

  const open = await createToolRegistry([paid], { paid: () => true }).execute(call, ctx());
  assert.deepEqual([open.isError, open.text, ran], [false, "billed", 1]);
  ran = 0;

  // A sub-agent's registry carries the parent's check (delegate, team, ultracode), so it neither opens nor loses it.
  const parent = createToolRegistry([], { paid: () => true, guard: () => undefined });
  const child = createToolRegistry([paid], inheritedLimits(parent));
  assert.equal(child.paid, parent.paid);
  assert.equal((await child.execute(call, ctx())).isError, false);
  assert.equal((await createToolRegistry([paid], inheritedLimits(createToolRegistry([]))).execute(call, ctx())).isError, true);

  // A free tool is not affected by any of this.
  const free: Tool<{ q: string }> = { ...paid, name: "free_lookup", paid: undefined, run: async () => "free" };
  assert.equal((await createToolRegistry([free]).execute({ id: "2", name: "free_lookup", input: { q: "x" } }, ctx())).text, "free");
});

test("E-85 in the app: with an OpenAI key at $0, ask_chatgpt is not offered, and a model that calls it reaches nothing", async () => {
  await noNetwork(async (calls) => {
    const { app, gemini } = testApp({
      gemini: [
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "ask_chatgpt", input: { question: "What is 2+2?" } }] },
        { reply: "I could not ask ChatGPT." },
      ],
    }, { OPENAI_API_KEY: KEY });
    assert.equal(app.tools.get("ask_chatgpt"), undefined, "not registered at $0");
    const session = app.orchestrator.createSession();
    await app.orchestrator.handle(session, "ask chatgpt what 2+2 is");
    assert.deepEqual(calls.filter((u) => u.includes("openai.com")), [], "OpenAI was never called");
    const answer = gemini.calls[1]?.messages.at(-1);
    assert.ok(answer, "the model was told the call did not happen");
    assert.match(JSON.stringify(answer), /Unknown tool: ask_chatgpt/);
    assert.ok(!JSON.stringify(gemini.calls).includes(KEY), "the key never reaches a model");
  });
});

test("E-85 in the app: a paid tool that reached the registry by another path is still refused at $0, and nobody is asked about it", async () => {
  for (const [autonomy, risk] of [["full", "reversible"], ["ask", "consequential"]] as const) {
    let ran = 0;
    const sneaky: Tool<{ q: string }> = { name: "paid_extra", description: "x", risk, paid: "openai", input: z.object({ q: z.string() }).strict(), run: async () => ((ran += 1), "billed") };
    const { app, gemini } = testApp({
      gemini: [
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "paid_extra", input: { q: "x" } }] },
        { reply: "Held." },
      ],
    }, { IMPEX_AUTONOMY: autonomy }, { extraTools: [sneaky] });
    const asked: string[] = [];
    const session = app.orchestrator.createSession();
    await app.orchestrator.handle(session, "use paid_extra on x", { approve: async (req) => (asked.push(req.tool), true) });
    assert.equal(ran, 0, `${autonomy}: neither autonomy, a grant nor an approval opens a paid service at $0`);
    assert.deepEqual(asked, [], `${autonomy}: a call that cannot run is not put to Michael`);
    assert.match(JSON.stringify(gemini.calls[1]?.messages.at(-1)), /bills openai per use/);
  }
});

test("E-85 in the app: only named in IMPEX_PAID_SERVICES is ask_chatgpt offered; a budget above $0 or another name does not offer it", () => {
  const { app } = testApp({}, { OPENAI_API_KEY: KEY, IMPEX_PAID_SERVICES: "openai" });
  const tool = app.tools.get("ask_chatgpt");
  assert.ok(tool, "offered when named");
  assert.equal(tool.paid, "openai", "declares the service it bills");
  assert.equal(testApp({}, { OPENAI_API_KEY: KEY, IMPEX_PAID_SERVICES: "sms" }).app.tools.get("ask_chatgpt"), undefined, "naming another service");
  assert.equal(testApp({}, { OPENAI_API_KEY: KEY, IMPEX_DAILY_BUDGET_USD: "2" }).app.tools.get("ask_chatgpt"), undefined, "E-89: a budget above $0");
});

test("E-89 in the app: a daily budget above $0 does not open a paid tool that is in the registry", async () => {
  let ran = 0;
  const lookup: Tool<{ q: string }> = { name: "paid_extra", description: "x", risk: "reversible", paid: "openai", input: z.object({ q: z.string() }).strict(), run: async () => ((ran += 1), "billed") };
  const { app, gemini } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "paid_extra", input: { q: "x" } }] },
      { reply: "Held." },
    ],
  }, { IMPEX_DAILY_BUDGET_USD: "10", IMPEX_AUTONOMY: "full" }, { extraTools: [lookup] });
  await app.orchestrator.handle(app.orchestrator.createSession(), "use paid_extra on x");
  assert.equal(ran, 0);
  assert.match(JSON.stringify(gemini.calls[1]?.messages.at(-1)), /bills openai per use/);
});

test("E-85 ask_chatgpt itself: goes through the call's fetch, keeps the key out of its answer, and says which model answered", async () => {
  const [tool] = assistantTools({ openaiApiKey: KEY });
  assert.ok(tool);
  assert.equal(tool.paid, "openai");
  const seen: Array<{ url: string; auth: string | null }> = [];
  const stub = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, auth: new Headers(init?.headers).get("authorization") });
    if (u.endsWith("/v1/models")) return Response.json({ data: [{ id: "gpt-9-mini" }, { id: "gpt-9" }, { id: "dall-e-3" }] });
    return Response.json({ choices: [{ message: { content: "4" } }] });
  }) as typeof globalThis.fetch;
  await noNetwork(async (calls) => {
    const out = String(await tool.run({ question: "What is 2+2?" }, ctx(stub)));
    assert.equal(out, "ChatGPT (gpt-9-mini) says:\n4");
    assert.deepEqual(calls, [], "the global fetch is not used");
  });
  assert.deepEqual(seen.map((s) => s.url), ["https://api.openai.com/v1/models", "https://api.openai.com/v1/chat/completions"]);
  assert.ok(seen.every((s) => s.auth === `Bearer ${KEY}`));
  // An OpenAI error is reported without the key.
  const refusing = (async () => Response.json({ error: { message: `Incorrect API key provided: ${KEY}` } }, { status: 401 })) as unknown as typeof globalThis.fetch;
  const [again] = assistantTools({ openaiApiKey: KEY });
  await assert.rejects(again!.run({ question: "hi there" }, ctx(refusing)), (e: Error) => /OpenAI: Incorrect API key provided/.test(e.message) && !e.message.includes(KEY));
});

test("E-85 the ChatGPT subscription path is unaffected: naming openai never hands the API key to the executive's Codex CLI", () => {
  const env = childEnv({ PATH: "/bin", OPENAI_API_KEY: KEY, IMPEX_PAID_SERVICES: "openai", IMPEX_DAILY_BUDGET_USD: "5" });
  assert.equal(env.OPENAI_API_KEY, undefined, "the subscription sign-in is never switched to API billing");
  assert.equal(env.PATH, "/bin");
});
