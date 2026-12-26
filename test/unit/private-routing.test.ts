// S-02: Michael's private business data (mail, contacts, calendar, customer records) never goes to a model provider
// whose free terms allow training on it or human review. Decided by code: tools mark their results, the mark is kept
// in the conversation and its summaries, a task that read such data holds it for every call, and the router enforces it.
// All mocked (FakeProvider); no live provider is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { FREE_PROVIDERS, PROVIDER_TERMS, keepsDataPrivate } from "../../src/models/free-providers.ts";
import { TERMS } from "../../src/models/scout.ts";
import { findModel } from "../../src/models/catalog.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { ModelError } from "../../src/models/errors.ts";
import { holdPrivate, inTaskScope, taskHoldsPrivate } from "../../src/models/private-data.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { compactHistory, SUMMARY_TAG } from "../../src/brain/compact.ts";
import { businessComposer, recentElsewhere } from "../../src/app.ts";
import { proposeSkill } from "../../src/brain/reflect.ts";
import { proposeLesson } from "../../src/brain/postmortem.ts";
import type { TaskRecord } from "../../src/brain/agent.ts";
import { startEmailWatch } from "../../src/automations/email-watch.ts";
import { createSettings } from "../../src/config/settings.ts";
import { emailTools } from "../../src/email/tools.ts";
import { contactTools, createContactStore } from "../../src/memory/contacts.ts";
import { driveTools, googleCalendarTools } from "../../src/tools/builtin/extras.ts";
import type { CatalogEntry, ChatMessage, ModelRequest, ProviderId } from "../../src/models/types.ts";
import { resultIsPrivate, type Tool } from "../../src/tools/registry.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

// ---- the terms table ----------------------------------------------------------------------------------------------

test("S-02: every provider has terms read from its own page; Gemini's unpaid tier may train, Groq's and Cerebras's may not", () => {
  const ids: ProviderId[] = ["anthropic", "groq", "custom", ...FREE_PROVIDERS.map((p) => p.id)];
  for (const id of ids) {
    const t = PROVIDER_TERMS[id];
    assert.ok(t, `${id} has no terms row`);
    assert.match(t.dataUse, /^(no-training|may-train|unknown)$/);
    if (id !== "custom") {
      assert.match(t.url, /^https:\/\//, `${id}: the address of its own terms page`);
      assert.match(t.checked, /^\d{4}-\d{2}-\d{2}$/, `${id}: the date it was read`);
    }
  }
  assert.equal(PROVIDER_TERMS.gemini.dataUse, "may-train");
  assert.match(PROVIDER_TERMS.gemini.url, /^https:\/\/ai\.google\.dev\/gemini-api\/terms$/);
  for (const id of ["gemini", "mistral", "openrouter", "llm7"] as const) assert.equal(keepsDataPrivate(id), false, id);
  for (const id of ["groq", "cerebras", "ovh", "ollama", "anthropic"] as const) assert.equal(keepsDataPrivate(id), true, id);
  // Unknown counts as may-train.
  for (const id of ["kilo", "pollinations", "custom", "nvidia", "not-a-provider"]) assert.equal(keepsDataPrivate(id), false, id);
  // A local Ollama keeps it here; its -cloud models run on ollama.com.
  assert.equal(keepsDataPrivate("ollama", "qwen3.5:4b"), true);
  assert.equal(keepsDataPrivate("ollama", "gpt-oss:120b-cloud"), false);
  assert.equal(keepsDataPrivate("ollama", "qwen3.5:4b-cloud"), false);
  assert.equal(keepsDataPrivate("ollama", "kimi-k2:1t-cloud"), false);
  // One table: the scout reads the same rows (its terms notes moved here).
  assert.equal(TERMS.gemini, PROVIDER_TERMS.gemini);
  assert.equal(TERMS.nvidia!.verdict, "trial");
});

// ---- the router ---------------------------------------------------------------------------------------------------

const groqModel = findModel("groq", "openai/gpt-oss-120b")!;
const geminiModel: CatalogEntry = { ...groqModel, provider: "gemini", id: "gemini-2.5-flash" };
const mistralModel: CatalogEntry = { ...groqModel, provider: "mistral", id: "mistral-small-latest" };
const MAIL = "From: dana@example.com | Invoice 4411 is overdue: $5,200";
const plain = (): ModelRequest => ({ system: "s", messages: [{ role: "user", text: "What is the capital of France?" }], maxTokens: 100, sessionId: "s" });
const withMail = (): ModelRequest => ({
  system: "s", maxTokens: 100, sessionId: "s",
  messages: [
    { role: "user", text: "What does Dana want?" },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "email_read", input: { id: "m1" } }] },
    { role: "tool", toolCallId: "c1", text: MAIL, privateData: true },
  ],
});

function setup(scripts: Partial<Record<ProviderId, FakeStep[]>>, o: { candidates?: CatalogEntry[]; privateRouting?: "strict" | "off" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const fakes = Object.fromEntries((["gemini", "mistral", "groq"] as const).map((id) => [id, new FakeProvider(id, scripts[id] ?? [])])) as Record<"gemini" | "mistral" | "groq", FakeProvider>;
  const router = createRouter({
    candidates: o.candidates ?? [geminiModel, groqModel], usage, logger, timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}),
    registry: createRegistry(Object.values(fakes)), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
    ...(o.privateRouting ? { privateRouting: () => o.privateRouting! } : {}),
  });
  return { router, ...fakes };
}
const sentText = (p: FakeProvider) => JSON.stringify(p.calls.map((c) => [c.system, c.messages]));

test("S-02: a request that carries a private result never reaches a provider that may train on it; a plain one still does", async () => {
  const { router, gemini, groq } = setup({ gemini: [{ reply: "Paris." }], groq: [{ reply: "Dana wants the invoice paid." }] });
  assert.equal((await router.complete(withMail())).provider, "groq");
  assert.equal(gemini.calls.length, 0);
  assert.equal((await router.complete(plain())).provider, "gemini"); // Gemini is first in the order and still serves public work
  assert.equal(sentText(gemini).includes("Invoice 4411"), false);
  assert.equal(groq.calls.length, 1);
});

test("S-02: inside a task that has read private data, every model call is private, marked or not", async () => {
  const { router, gemini } = setup({ groq: [{ reply: "checked" }] });
  const r = await inTaskScope(false, async () => {
    holdPrivate();
    return router.complete(plain()); // e.g. the task's evidence review, which sends excerpts and no marked message
  });
  assert.equal(r.provider, "groq");
  assert.equal(gemini.calls.length, 0);
});

test("S-02: with only providers that may train left, nothing is sent and the message names them", async () => {
  const { router, gemini, mistral } = setup({}, { candidates: [geminiModel, mistralModel] });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.equal(e.kind, "NO_PROVIDER");
    assert.match(e.message, /No model that keeps business data private is switched on/);
    assert.match(e.message, /kept off Gemini and Mistral/);
    assert.match(e.message, /Groq, Cerebras, Ollama, OVHcloud AI Endpoints and Cloudflare Workers AI keep it private/);
    assert.match(e.message, /Models page/);
    return true;
  });
  assert.equal(gemini.calls.length + mistral.calls.length, 0);
});

test("S-02: when the private-safe models all fail, Gemini is still not asked and the failure says why", async () => {
  const { router, gemini } = setup({ groq: [{ fail: { status: 503 } }] });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
    assert.match(e.message, /kept off Gemini/);
    return true;
  });
  assert.equal(gemini.calls.length, 0);
});

test("S-02: Michael's setting 'off' lets every model have it", async () => {
  const { router, gemini } = setup({ gemini: [{ reply: "Dana wants the invoice paid." }] }, { privateRouting: "off" });
  assert.equal((await router.complete(withMail())).provider, "gemini");
  assert.equal(gemini.calls.length, 1);
});

test("S-02: switching the setting back to strict holds the next model of a call already under way", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  let mode: "strict" | "off" = "off";
  const gemini = new FakeProvider("gemini", [{ reply: "Dana wants the invoice paid." }]);
  const groqFake = new FakeProvider("groq", [{ fail: { status: 500 } }]);
  // Groq is tried first (the list was made while the setting was off); Michael switches it back while it runs.
  const groq = { id: "groq" as const, complete: (req: Parameters<FakeProvider["complete"]>[0]) => { mode = "strict"; return groqFake.complete(req); } };
  const router = createRouter({
    candidates: [groqModel, geminiModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}), registry: createRegistry([gemini, groq]),
    maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {}, privateRouting: () => mode,
  });
  await assert.rejects(router.complete(withMail()), (e: unknown) => e instanceof ModelError);
  assert.equal(groqFake.calls.length, 1);
  assert.equal(gemini.calls.length, 0, "the mail reached Gemini after the setting was strict again");
});

test("S-02: the rotation says which models may be sent business data", () => {
  const { router } = setup({});
  assert.deepEqual(router.models().map((m) => [m.provider, m.keepsPrivate]), [["gemini", false], ["groq", true]]);
});

test("S-02: a nested task (a sub-agent) shares its parent's scope; tasks one after another do not", async () => {
  await inTaskScope(false, async () => {
    await inTaskScope(false, async () => holdPrivate()); // the sub-agent read mail
    assert.equal(taskHoldsPrivate(), true); // its parent sends what it was told on to a model next
  });
  await inTaskScope(false, async () => assert.equal(taskHoldsPrivate(), false)); // the next task starts clean
  assert.equal(taskHoldsPrivate(), false); // outside any task
});

// ---- compaction, other conversations, settings ----------------------------------------------------------------------

function recordingRouter() {
  const seen: ModelRequest[] = [];
  const router = {
    complete: async (req: ModelRequest) => {
      seen.push(req);
      return { text: "A summary.", stopReason: "end" as const, model: "fake", provider: "groq", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, latencyMs: 0, attempts: [] };
    },
  };
  return { router: router as never, seen };
}
const turns = (privateData: boolean): ChatMessage[] => [
  { role: "user", text: "What does Dana want?" },
  { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "email_read", input: {} }] },
  { role: "tool", toolCallId: "c1", text: MAIL, ...(privateData ? { privateData: true } : {}) },
  { role: "assistant", text: "She wants invoice 4411 paid." },
  { role: "user", text: "Second." }, { role: "assistant", text: "A." },
  { role: "user", text: "Third." }, { role: "assistant", text: "B." },
];

test("S-02: compaction writes a private part's summary on a private model, and the summary keeps the mark", async () => {
  const { router, seen } = recordingRouter();
  const first = (await compactHistory({ router, sessionId: "s" }, turns(true)))!;
  assert.equal(seen[0]!.privateData, true);
  const summary = first.find((m) => m.text.startsWith(SUMMARY_TAG))!;
  assert.equal(summary.privateData, true);
  // Compacted again with nothing new that is private: the old summary still carries it on.
  const later: ChatMessage[] = [...first, { role: "user", text: "Fourth." }, { role: "assistant", text: "C." }, { role: "user", text: "Fifth." }, { role: "assistant", text: "D." }];
  const again = (await compactHistory({ router, sessionId: "s" }, later))!;
  assert.equal(seen[1]!.privateData, true);
  assert.equal(again.find((m) => m.text.startsWith(SUMMARY_TAG))!.privateData, true);
});

test("S-02: nothing private was read, nothing is marked", async () => {
  const { router, seen } = recordingRouter();
  const out = (await compactHistory({ router, sessionId: "s" }, turns(false)))!;
  assert.equal(seen[0]!.privateData, undefined);
  assert.equal(out.find((m) => m.text.startsWith(SUMMARY_TAG))!.privateData, undefined);
});

test("S-02: a conversation that holds private data is not quoted into another one", () => {
  const now = Date.now();
  const stamp = new Date(now - 60_000).toISOString();
  const store = {
    list: () => [{ id: "mail", updatedAt: stamp }, { id: "trip", updatedAt: stamp }],
    load: (id: string) => ({ messages: id === "mail" ? turns(true).slice(0, 4) : [{ role: "user", text: "Plan a trip to Lisbon." }, { role: "assistant", text: "Lisbon in May is mild." }] }),
  };
  const block = recentElsewhere(store, "current", now);
  assert.match(block, /Lisbon/);
  assert.doesNotMatch(block, /4411|Dana/);
});

test("S-02: the setting takes strict or off, and nothing else", () => {
  const settings = createSettings(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-settings-")), "settings.json"));
  assert.equal(settings.get().privateRouting, undefined); // unset is strict
  assert.equal(settings.set({ privateRouting: "off" }).privateRouting, "off");
  assert.throws(() => settings.set({ privateRouting: "loose" }));
  assert.equal(settings.set({ privateRouting: null }).privateRouting, undefined);
});

// ---- the tools that read private data -------------------------------------------------------------------------------

test("S-02: mail, contacts, calendar, Drive and Business OS results are marked private; the web is not", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-tools-"));
  const marked = (tools: Tool<any>[], names: string[]) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const n of names) assert.equal(tools.find((t) => t.name === n)?.privateOutput, true, n);
  };
  marked(emailTools({} as never), ["email_search", "email_read", "email_draft", "email_send"]);
  marked(contactTools(createContactStore(path.join(dir, "contacts.json"))), ["contact_find", "contact_save", "contact_note", "contact_link", "contact_forget"]);
  marked(googleCalendarTools(async () => "t"), ["google_calendar_events"]);
  marked(driveTools(async () => "t"), ["drive_search", "drive_read"]);
  const { app } = testApp({});
  try {
    for (const n of ["business_overview", "business_report", "business_customers"]) assert.equal(app.tools.get(n)?.privateOutput, true, n);
    for (const n of ["web_search", "fetch_url"]) assert.notEqual(app.tools.get(n)?.privateOutput, true, n);
  } finally {
    app.close();
  }
});

// ---- the whole app: a task that reads a mailbox --------------------------------------------------------------------

const mailbox: Tool<Record<string, never>> = {
  name: "mailbox_read", description: "Read Michael's newest email.", risk: "read_only", untrustedOutput: true, privateOutput: true,
  input: z.object({}).strict(), run: async () => MAIL,
};
const call = (id: string, name: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input: {} }] });

test("S-02: a task that read the mailbox never sends it to Gemini, the next request in that conversation neither, and after a restart neither", async () => {
  const { app, gemini, groq, dataDir } = testApp(
    { gemini: [call("g1", "mailbox_read")], groq: [{ reply: "Dana wants invoice 4411 paid." }, { reply: "You could offer her a payment plan." }] },
    {}, { extraTools: [mailbox] },
  );
  const session = app.orchestrator.createSession();
  try {
    const first = await app.orchestrator.handle(session, "What does my newest email want?");
    assert.match(first.text, /4411/);
    // Gemini was asked first, before anything private was read; never after.
    assert.equal(gemini.calls.length, 1);
    assert.equal(sentText(gemini).includes("Invoice 4411"), false);
    assert.equal(session.messages.find((m) => m.role === "tool")?.privateData, true);
    const record = fs.readFileSync(path.join(dataDir, "tasks.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { private?: boolean }).at(-1)!;
    assert.equal(record.private, true);
    // A follow-up reads nothing new, but its request carries the conversation: still private.
    await app.orchestrator.handle(session, "What should I tell her?");
    assert.equal(gemini.calls.length, 1);
    assert.equal(groq.calls.length, 2);
  } finally {
    app.close();
  }
  // A restart: the saved conversation keeps the mark.
  const again = testApp({ gemini: [{ reply: "should not be asked" }], groq: [{ reply: "Send the reminder today." }] }, { IMPEX_DATA_DIR: dataDir });
  try {
    const saved = again.app.sessions.load(session.id)!;
    assert.equal(saved.messages.some((m) => m.privateData === true), true);
    await again.app.orchestrator.handle(saved, "And when?");
    assert.equal(again.gemini.calls.length, 0);
    assert.equal(again.groq.calls.length, 1);
  } finally {
    again.app.close();
  }
});

test("S-02: a public task in a fresh conversation still goes to Gemini", async () => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Paris." }] }, {}, { extraTools: [mailbox] });
  try {
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), "What is the capital of France?");
    assert.match(r.text, /Paris/);
    assert.equal(gemini.calls.length, 1);
    assert.equal(groq.calls.length, 0);
  } finally {
    app.close();
  }
});

test("S-02: with the setting off, the mailbox task may use Gemini", async () => {
  const { app, gemini } = testApp({ gemini: [call("g1", "mailbox_read"), { reply: "Dana wants invoice 4411 paid." }] }, {}, { extraTools: [mailbox] });
  try {
    app.settings.set({ privateRouting: "off" });
    await app.orchestrator.handle(app.orchestrator.createSession(), "What does my newest email want?");
    assert.equal(gemini.calls.length, 2);
  } finally {
    app.close();
  }
});

test("S-02: a private tool's error is private too (it can name the person or invoice it did not find)", async () => {
  const failing: Tool<Record<string, never>> = { ...mailbox, run: async () => { throw new Error("No contact named Dana Ruiz (invoice 4411)."); } };
  const { app, gemini, groq } = testApp({ gemini: [call("g1", "mailbox_read")], groq: [{ reply: "I could not find Dana." }] }, {}, { extraTools: [failing] });
  try {
    const session = app.orchestrator.createSession();
    await app.orchestrator.handle(session, "What does my newest email want?");
    const result = session.messages.find((m) => m.role === "tool")!;
    assert.equal(result.isError, true);
    assert.equal(result.privateData, true);
    assert.equal(sentText(gemini).includes("Dana Ruiz"), false);
    assert.equal(groq.calls.length, 1);
  } finally {
    app.close();
  }
});

test("S-02: the important-email watch judges his mail on a private model only", async () => {
  const { router, gemini, groq } = setup({ groq: [{ reply: JSON.stringify({ items: [{ id: "m1", important: true, title: "Invoice", teaser: "Dana asks about 4411" }] }) }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    if (!/\/messages\/m1\?format/.test(String(url))) return Response.json({ messages: [{ id: "m1" }] });
    return Response.json({ snippet: MAIL, payload: { headers: [{ name: "From", value: "Dana Ruiz <dana@example.com>" }, { name: "Subject", value: "Invoice 4411" }, { name: "Date", value: "d" }] } });
  }) as typeof fetch;
  const told: string[] = [];
  const app = { gmail: { token: async () => "t" }, config: { email: {} }, logger: { warn: () => {}, info: () => {} }, router, notifier: { notify: async (t: string) => { told.push(t); } } };
  try {
    const stop = startEmailWatch(app as never, { seen: { old: new Date().toISOString() } }, () => {});
    for (let i = 0; i < 50 && told.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    stop();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(told, ["Dana asks about 4411"]);
  assert.equal(gemini.calls.length, 0);
  assert.equal(groq.calls.length, 1);
});

test("S-02: a Business OS support reply is written on a private model only", async () => {
  const { router, gemini, groq } = setup({ groq: [{ reply: "Hi Dana, your order ships Monday." }] });
  const reply = await businessComposer(router)({ system: "You answer for the shop.", user: "Customer Dana Ruiz (order 4411): when does it ship?" });
  assert.match(reply, /ships Monday/);
  assert.equal(gemini.calls.length, 0);
  assert.equal(groq.calls.length, 1);
});

test("S-02: mail read only by a sub-agent marks the parent's result too, so the conversation stays private after a restart", async () => {
  const delegate: FakeStep = { reply: "", stopReason: "tool_use", toolCalls: [{ id: "d1", name: "delegate", input: { task: "Read Michael's newest email and report what it asks for." } }] };
  const { app, gemini, groq, dataDir } = testApp(
    { gemini: [delegate, call("s1", "mailbox_read")], groq: [{ reply: "The email asks to pay invoice 4411." }, { reply: "Dana wants invoice 4411 paid." }] },
    {}, { extraTools: [mailbox] },
  );
  const session = app.orchestrator.createSession();
  try {
    const r = await app.orchestrator.handle(session, "Have a sub-agent find out what my newest email wants.");
    assert.match(r.text, /4411/);
    assert.equal(gemini.calls.length, 2, "the parent's first turn and the sub-agent's first turn, both before any mail was read");
    assert.equal(sentText(gemini).includes("4411"), false);
    const report = session.messages.find((m) => m.role === "tool" && m.toolCallId === "d1");
    assert.match(report?.text ?? "", /4411/);
    assert.equal(report?.privateData, true, "the sub-agent's report carries the mail: it is private");
  } finally {
    app.close();
  }
  const again = testApp({ gemini: [{ reply: "should not be asked" }], groq: [{ reply: "Pay it this week." }] }, { IMPEX_DATA_DIR: dataDir });
  try {
    await again.app.orchestrator.handle(again.app.sessions.load(session.id)!, "When should I pay it?");
    assert.equal(again.gemini.calls.length, 0);
    assert.equal(again.groq.calls.length, 1);
  } finally {
    again.app.close();
  }
});

test("S-02: the skill and lesson reviews of a task that held private data are written on a private model only", async () => {
  const record = {
    id: "t1", sessionId: "s", objective: "What does my newest email want? (Dana, invoice 4411)", status: "failed", private: true,
    steps: [{ tool: "email_read", input: { id: "m1" }, ok: false, output: "Invoice 4411 from Dana Ruiz", latencyMs: 1 }],
  } as unknown as TaskRecord;
  const { router, gemini, groq } = setup({ groq: [{ reply: JSON.stringify({ skill: null }) }, { reply: JSON.stringify({ lesson: null }) }] });
  await proposeSkill({ router }, record, []);
  await proposeLesson({ router, trusted: () => true }, record, []);
  assert.equal(gemini.calls.length, 0);
  assert.equal(groq.calls.length, 2);
  // The same reviews of a task that held nothing private keep the usual order (Gemini first).
  const plainRun = setup({ gemini: [{ reply: JSON.stringify({ skill: null }) }] });
  await proposeSkill({ router: plainRun.router }, { ...record, private: undefined } as TaskRecord, []);
  assert.equal(plainRun.gemini.calls.length, 1);
});

// ---- when the private-safe models are all resting (the server, 2026-12-06) -------------------------------------------

const ovhModel: CatalogEntry = { ...groqModel, provider: "ovh", id: "Meta-Llama-3_3-70B-Instruct" };
const tinyLocal: CatalogEntry = { ...groqModel, provider: "ollama", id: "lfm2:350m" };

/** The server's setup: Gemini (may train), OVH keyless and a tiny local model; `groq` adds a Groq key. */
function restingSetup(scripts: Partial<Record<"gemini" | "ovh" | "ollama" | "groq", FakeStep[]>>, maxWaitMs = 180_000, withGemini = true, prep: (ledger: ReturnType<typeof createLedger>) => void = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-wait-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const ids = scripts.groq ? (["gemini", "ovh", "ollama", "groq"] as const) : (["gemini", "ovh", "ollama"] as const);
  const fakes = Object.fromEntries(ids.map((id) => [id, new FakeProvider(id, scripts[id] ?? [])])) as Record<"gemini" | "ovh" | "ollama", FakeProvider>;
  const clock = { t: 1_000_000 };
  const slept: number[] = [];
  const ledger = createLedger({ now: () => clock.t });
  prep(ledger);
  const router = createRouter({
    candidates: [...(withGemini ? [geminiModel] : []), ovhModel, tinyLocal, ...(scripts.groq ? [groqModel] : [])], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger, registry: createRegistry(Object.values(fakes)),
    maxRateLimitWaitMs: maxWaitMs, retry: { attempts: 0, delayMs: 0 }, now: () => clock.t,
    sleep: async (ms) => { slept.push(ms); clock.t += ms; },
  });
  return { router, slept, ...fakes };
}

test("S-02: when every private-safe model is resting, a private request waits for the first one to free up", async () => {
  // Seen on the server: OVH's keyless model said 429 with no Retry-After and the tiny local model timed out. Nothing else
  // may have the mail, so the request waits for OVH (within IMPEX_MAX_WAIT_MIN) instead of failing the task.
  const { router, slept, gemini, ovh, ollama } = restingSetup({
    ovh: [{ fail: { status: 429, message: "Too Many Requests" } }, { reply: "Dana wants invoice 4411 paid." }],
    ollama: [{ fail: { transport: "timeout" } }],
  });
  const r = await router.complete(withMail());
  assert.equal(r.provider, "ovh");
  assert.match(r.text, /4411/);
  assert.equal(gemini.calls.length, 0);
  assert.equal(ollama.calls.length, 1);
  assert.equal(slept.length, 1, "one wait, for the model that frees up first");
  assert.ok(slept[0]! > 0 && slept[0]! <= 180_000, `waited ${slept[0]} ms`);
});

test("S-02: with only private-safe models configured (no Gemini key), a private request waits for them too", async () => {
  // Nothing was held back, so the request's own models are all it has; OpenCode review of PR #79.
  const { router, slept, ovh } = restingSetup({
    ovh: [{ fail: { status: 429, message: "Too Many Requests" } }, { reply: "Dana wants invoice 4411 paid." }],
    ollama: [{ fail: { transport: "timeout" } }],
  }, 180_000, false);
  const r = await router.complete(withMail());
  assert.equal(r.provider, "ovh");
  assert.equal(ovh.calls.length, 2);
  assert.equal(slept.length, 1);
});

test("S-02: a public request on the same setup still goes to Gemini at once; no wait", async () => {
  const { router, slept, gemini } = restingSetup({ gemini: [{ reply: "Paris." }] });
  assert.equal((await router.complete(plain())).provider, "gemini");
  assert.equal(gemini.calls.length, 1);
  assert.deepEqual(slept, []);
});

test("S-02: when no private-safe model frees up within the wait, the failure says so plainly and names the way out", async () => {
  const { router, gemini, slept } = restingSetup({
    ovh: [{ fail: { status: 429, message: "Too Many Requests" } }],
    ollama: [{ fail: { transport: "timeout" } }],
  }, 0);
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
    assert.match(e.message, /kept off Gemini/);
    assert.match(e.message, /add a free Groq or Cloudflare Workers AI key on the Models page/, "the way out that keeps the data private");
    assert.match(e.message, /switch private routing off/);
    return true;
  });
  assert.equal(gemini.calls.length, 0);
  assert.deepEqual(slept, [], "no wait beyond the allowance (0 here)");
});

test("S-02: with a Groq key already added, the failure does not ask for it again", async () => {
  const { router } = restingSetup({
    ovh: [{ fail: { status: 429, message: "Too Many Requests" } }],
    ollama: [{ fail: { transport: "timeout" } }],
    groq: [{ fail: { status: 429, message: "Too Many Requests" } }],
  }, 0);
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.match(e.message, /add a free Cloudflare Workers AI key/);
    assert.doesNotMatch(e.message, /Groq or Cloudflare Workers AI key/);
    return true;
  });
});

// The PC (seen 2026-12-06 after deploying 7bd11ab): the only private-safe model was a small local Ollama model, which
// refused the mail request as too long, and the task failed at once.
const localModel: CatalogEntry = { ...groqModel, provider: "ollama", id: "qwen3.5:4b" };
const LONG_MAIL = `From: dana@example.com | Invoice 4411 is overdue. ${"Line of the thread quoted again. ".repeat(1_200)}`;
const withLongMail = (): ModelRequest => {
  const r = withMail();
  return { ...r, messages: r.messages.map((m) => (m.role === "tool" ? { ...m, text: LONG_MAIL } : m)) };
};
function localSetup(ollama: FakeStep[], geminiSteps: FakeStep[] = [{ reply: "should not be asked" }]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-local-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const fakes = { gemini: new FakeProvider("gemini", geminiSteps), ollama: new FakeProvider("ollama", ollama) };
  const slept: number[] = [];
  const router = createRouter({
    candidates: [geminiModel, localModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}), registry: createRegistry(Object.values(fakes)),
    maxRateLimitWaitMs: 180_000, retry: { attempts: 0, delayMs: 0 }, sleep: async (ms) => { slept.push(ms); },
  });
  return { router, slept, ...fakes };
}
const tooLong = { fail: { status: 413, message: "the input length exceeds the context length" } } as const;

test("S-02: a private request the local model refuses as too long is sent again at once, smaller, until it fits", async () => {
  const { router, slept, gemini, ollama } = localSetup([tooLong, tooLong, { reply: "Dana wants invoice 4411 paid." }]);
  const r = await router.complete(withLongMail());
  assert.equal(r.provider, "ollama");
  assert.equal(ollama.calls.length, 3);
  assert.equal(gemini.calls.length, 0);
  assert.deepEqual(slept, [], "no waiting for a size refusal");
  const budgets = ollama.calls.map((c) => c.budgetChars ?? Infinity);
  assert.ok(budgets[1]! < budgets[0]! && budgets[2]! < budgets[1]!, `each try is fitted smaller: ${budgets.join(", ")}`);
});

test("S-02: when the local model cannot take the request at any size, the task fails at once and says why", async () => {
  // A short request cannot be fitted smaller: one refusal, no wait, a plain reason and the way out.
  const short = localSetup([tooLong, tooLong, tooLong, tooLong, tooLong, tooLong]);
  await assert.rejects(short.router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
    assert.match(e.message, /Ollama \(qwen3\.5:4b\) refused this request as too long/);
    assert.match(e.message, /add a free Groq or Cloudflare Workers AI key on the Models page/);
    return true;
  });
  assert.equal(short.ollama.calls.length, 1);
  assert.deepEqual(short.slept, []);
  assert.equal(short.gemini.calls.length, 0);
  // A long one shrinks a few times, then stops: bounded, still no wait.
  const long = localSetup(Array.from({ length: 20 }, () => tooLong));
  await assert.rejects(long.router.complete(withLongMail()), /refused this request as too long/);
  assert.ok(long.ollama.calls.length > 1 && long.ollama.calls.length <= 5, `tries: ${long.ollama.calls.length}`);
  assert.deepEqual(long.slept, []);
});

test("S-02: a public request refused for size moves on to the next model", async () => {
  const { router, ollama, gemini } = localSetup([{ reply: "from the local model" }], [tooLong, tooLong, tooLong]);
  const r = await router.complete({ ...plain(), messages: [{ role: "user", text: LONG_MAIL }] });
  assert.equal(r.provider, "ollama");
  assert.equal(gemini.calls.length, 1);
  assert.equal(ollama.calls.length, 1);
});

test("S-02: a public request refused for size by every model is sent to each at most once more, smaller", async () => {
  const many = Array.from({ length: 6 }, () => tooLong);
  const { router, ollama, gemini, slept } = localSetup([...many], [...many]);
  await assert.rejects(router.complete({ ...plain(), messages: [{ role: "user", text: LONG_MAIL }] }));
  assert.ok(gemini.calls.length <= 2 && ollama.calls.length <= 2, `gemini ${gemini.calls.length}, ollama ${ollama.calls.length}`);
  assert.deepEqual(slept, []);
});

test("S-02: a model sent the same size twice (the provider cannot cut it shorter) is not asked again in that request", async () => {
  // Independent review of PR #79: the provider keeps the newest steps whole, so what it sends can stay above the router's
  // guess of the smallest fit; the same size refused twice ends it, with the plain reason.
  const same = { fail: { status: 413, message: "the input length exceeds the context length", sentChars: 8_510 } } as const;
  const { router, ollama, slept } = localSetup(Array.from({ length: 6 }, () => same));
  await assert.rejects(router.complete(withLongMail()), /Ollama \(qwen3\.5:4b\) refused this request as too long/);
  assert.equal(ollama.calls.length, 2);
  assert.deepEqual(slept, []);
});

test("S-02: a private request refused as a bad request is not waited for and sent again", async () => {
  // Independent review of PR #79: waiting does not fix a refused request, so its guessed pause is not waited out.
  const bad = { fail: { status: 400, message: "tool_call_id c1 is not valid" } } as const;
  const gone = { fail: { status: 404, message: "model not found" } } as const;
  const { router, ovh, slept } = restingSetup({ ovh: Array.from({ length: 12 }, () => bad), ollama: [gone, gone] }, 600_000, false);
  await assert.rejects(router.complete(withMail()));
  assert.deepEqual(slept, []);
  assert.equal(ovh.calls.length, 1);
});

test("S-02: with free Groq and Cloudflare keys both added (Cerebras needs a card since late 2026, ADR-0160), the failure says how to get an answer instead of asking for a key", async () => {
  // OpenCode review of PR #79: the other branch of the way out.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-keys-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const busy = { fail: { status: 429, message: "Too Many Requests" } } as const;
  const cerebrasModel: CatalogEntry = { ...groqModel, provider: "cloudflare", id: "@cf/openai/gpt-oss-120b" };
  const fakes = [new FakeProvider("gemini", [{ reply: "should not be asked" }]), new FakeProvider("groq", [busy]), new FakeProvider("cloudflare", [busy])];
  const router = createRouter({
    candidates: [geminiModel, groqModel, cerebrasModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger: createLedger({}), registry: createRegistry(fakes),
    maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.match(e.message, /kept off Gemini/);
    assert.match(e.message, /To get an answer now, switch private routing off on the Models page; otherwise try again later\./);
    assert.doesNotMatch(e.message, /add a free/);
    return true;
  });
  assert.equal(fakes[0]!.calls.length, 0);
});

// Field results after deploying e8de710 (2026-12-06): the server waited three minutes for its small local model, which
// hung again; the PC's failure led with "Every model is at its limit; ... 1334 minutes" for a size refusal.
test("S-02: a small local model that hung on this private request is not waited for; the task fails at once with the way out", async () => {
  const gone = { fail: { status: 404, message: "model not found" } } as const;
  const { router, slept, ollama } = restingSetup({ ovh: [gone], ollama: [{ fail: { transport: "timeout" } }, { reply: "too late to matter" }] });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.equal(e.kind, "ALL_PROVIDERS_FAILED");
    assert.match(e.message, /add a free Groq or Cloudflare Workers AI key on the Models page/);
    return true;
  });
  assert.deepEqual(slept, [], "no three-minute wait for a model that just hung");
  assert.equal(ollama.calls.length, 1);
});

test("S-02: a local model benched for hanging (kept across a restart) is not waited for when its bench is nearly over", async () => {
  // OpenCode review of PR #81: a bench is a hard rest, so the wait for hard rests still waited out a hung model's bench
  // and asked it again, the three-minute hang this change removes. Its bench says when it may be asked, not that it answers.
  const gone = { fail: { status: 404, message: "model not found" } } as const;
  const { router, slept, ollama } = restingSetup({ ovh: [gone], ollama: [{ fail: { transport: "timeout" } }] }, 180_000, true, (ledger) => {
    ledger.hold("ollama/lfm2:350m#bench", "benched after timeout", 2 * 60_000);
  });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.match(e.message, /add a free Groq or Cloudflare Workers AI key on the Models page/);
    assert.doesNotMatch(e.message, /free again/);
    return true;
  });
  assert.deepEqual(slept, [], "no wait for the end of a hung model's bench");
  assert.equal(ollama.calls.length, 0);
});

test("S-02: a model that hung on the last request is not waited for on the next, even with a long wait allowed", async () => {
  // The same path in one run: hung twice in a row, the model is benched for 20 minutes (a hard rest), and an owner who
  // set IMPEX_MAX_WAIT_MIN to 30 would wait it out on the next private step.
  const gone = { fail: { status: 404, message: "model not found" } } as const;
  const hang = { fail: { transport: "timeout" } } as const;
  const { router, slept, ollama } = restingSetup({ ovh: [gone], ollama: [hang, hang, { reply: "too late to matter" }] }, 30 * 60_000);
  await assert.rejects(router.complete(withMail()));
  await assert.rejects(router.complete(withMail()));
  const asked = ollama.calls.length;
  await assert.rejects(router.complete(withMail()));
  assert.deepEqual(slept, [], "no wait for a model resting because it hung");
  assert.equal(ollama.calls.length, asked, "not asked again while its bench lasts");
});

test("S-02: a size refusal is said first; another model's long bench is not called a limit and is said in hours", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-bench-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const benched: CatalogEntry = { ...groqModel, provider: "ollama", id: "lfm2:1.2b" };
  const ledger = createLedger({});
  ledger.hold("ollama/lfm2:1.2b#bench", "benched after config", 1_334 * 60_000);
  const ollama = new FakeProvider("ollama", [tooLong, tooLong]);
  const router = createRouter({
    candidates: [geminiModel, localModel, benched], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger, registry: createRegistry([new FakeProvider("gemini", []), ollama]),
    maxRateLimitWaitMs: 180_000, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  await assert.rejects(router.complete(withMail()), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    assert.match(e.message, /^All model providers failed\. Ollama \(qwen3\.5:4b\) refused this request as too long\. Another model is free again in about 22 hours\./);
    assert.doesNotMatch(e.message, /at its limit/);
    return true;
  });
  assert.equal(ollama.calls.length, 1);
});

test("S-02: a private step bigger than Groq's whole free minute is named in the failure, not passed over in silence", async () => {
  // Seen on the server 2026-12-06: a mail step of about 13,500 tokens against Groq's free 8,000 tokens a minute. Groq was
  // skipped without a call and the failure said "try again in a few minutes".
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-tpm-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const groq = new FakeProvider("groq", [{ reply: "should not be asked" }]);
  const ledger = createLedger({ defaults: (k) => (k.startsWith("groq/") ? { charsPerToken: 2.6, limits: { tpm: 800 } } : undefined) });
  const router = createRouter({
    candidates: [geminiModel, groqModel], usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger,
    timeoutMs: 1000, dailyBudgetUsd: 0, ledger, registry: createRegistry([new FakeProvider("gemini", []), groq, new FakeProvider("cerebras", []), new FakeProvider("cloudflare", [])]),
    maxRateLimitWaitMs: 180_000, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  const big: ModelRequest = { ...withLongMail(), system: "s".repeat(6_000) };
  await assert.rejects(router.complete(big), (e: unknown) => {
    assert.ok(e instanceof ModelError);
    // E-255 (ADR-0282): with the limit that was hit, in numbers.
    assert.match(e.message, /Groq \(openai\/gpt-oss-120b\) cannot take a request this long within its free allowance per minute \(it needs about [\d,]+ tokens; the limit is 800 a minute\)\./);
    assert.match(e.message, /switch private routing off on the Models page/);
    return true;
  });
  assert.equal(groq.calls.length, 0);
});

// ---- E-1463: writing a mail he dictated is not reading his mailbox --------------------------------------------------

const toolCall = (id: string, name: string, input: Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const BOB = { to: "bob@example.com", subject: "Our meeting", body: "It moves to Thursday at 3pm." };
const SAID = "Email bob@example.com that our meeting moves to Thursday at 3pm.";

test("E-1463: an email he dictated goes out where no model keeps business data private; an answer to a mail there does not", async () => {
  for (const [input, blocked] of [[BOB, false], [{ ...BOB, replyTo: "m1" }, true]] as const) {
    const box = fakeGmail();
    const gemini = new FakeProvider("gemini", [toolCall("a", "email_send", input), { reply: blocked ? "I could not send it." : "Sent to bob@example.com." }]);
    const { app } = testApp({}, { IMPEX_AUTONOMY: "auto" }, { gmail: box.gmail, adapters: [gemini] });
    try {
      assert.equal(app.privateRoutes().blocked, true, "nothing here keeps business data private");
      const session = app.orchestrator.createSession();
      await app.orchestrator.handle(session, blocked ? "Answer Bob's email m1: our meeting moves to Thursday at 3pm." : SAID);
      assert.equal(box.calls.sent.length, blocked ? 0 : 1);
      const result = session.messages.find((m) => m.role === "tool")!;
      assert.match(result.text, blocked ? /^Not run: No model that keeps your business data private/ : /^Sent from /);
      assert.equal(result.privateData === true, false);
      if (!blocked) assert.equal(gemini.calls.length, 2, "the model that wrote the mail may write the last line too");
    } finally {
      app.close();
    }
  }
});

test("E-1463: a result that shows more than the call said stays private: an answer in a thread, and any mail once the task has read his mailbox", async () => {
  for (const steps of [[toolCall("a", "email_draft", { ...BOB, replyTo: "m1" })], [toolCall("r", "email_read", { id: "m1" }), toolCall("a", "email_draft", BOB)]]) {
    const box = fakeGmail();
    const { app, gemini, groq } = testApp({ gemini: [steps[0]!], groq: [...steps.slice(1), { reply: "The draft is in your mailbox." }] }, { IMPEX_AUTONOMY: "auto" }, { gmail: box.gmail });
    try {
      const session = app.orchestrator.createSession();
      await app.orchestrator.handle(session, "Draft an answer to bob@example.com's email: our meeting moves to Thursday at 3pm.");
      assert.equal(box.calls.drafts.length, 1);
      assert.deepEqual(session.messages.filter((m) => m.role === "tool").map((m) => m.privateData), steps.map(() => true));
      assert.equal(gemini.calls.length, 1, "nothing after it goes to a model that may train on it");
      assert.equal(groq.calls.length, steps.length);
    } finally {
      app.close();
    }
  }
});

test("E-1477: a held read names the part of the request that still runs, so the mail he dictated goes out", async () => {
  // Seen live: "Email Bob that our meeting moves" looked at the calendar and the mailbox first, was told to stop, and sent nothing.
  for (const [words, steps, named] of [
    [SAID, [toolCall("a", "email_search", { query: "to:bob@example.com" }), toolCall("b", "email_send", BOB)], true],
    ["Which of my emails need an answer from me today?", [toolCall("a", "email_search", { query: "is:unread" })], false],
  ] as const) {
    const box = fakeGmail();
    const gemini = new FakeProvider("gemini", [...steps, { reply: "That is what I could do." }]);
    const { app } = testApp({}, { IMPEX_AUTONOMY: "auto" }, { gmail: box.gmail, adapters: [gemini] });
    try {
      const session = app.orchestrator.createSession();
      await app.orchestrator.handle(session, words);
      const held = session.messages.find((m) => m.role === "tool")!.text;
      assert.match(held, /^Not run: No model that keeps your business data private/);
      assert.equal(/email_send/.test(held), named, "sending is named only when he gave an address");
      assert.match(held, /Do the rest of his request if it needs none of this data/);
      assert.doesNotMatch(held, /and stop\b/);
      assert.equal(box.calls.sent.length, named ? 1 : 0);
    } finally {
      app.close();
    }
  }
});

test("E-1477: somebody new he tells it about is saved, and a name nobody has is looked up, where no model keeps business data private; a contact that is there is not shown", async () => {
  const gemini = new FakeProvider("gemini", [
    // "Remember that ..." is a fact for the memory as well (E-1608), and his own words are nobody's private file.
    toolCall("a", "contact_save", { name: "Dana Fox", phones: ["555-0142"], role: "accountant" }), toolCall("a2", "remember", { text: "Michael's accountant is Dana Fox, 555-0142." }), { reply: "Saved." },
    toolCall("b", "contact_find", { query: "Bob Stone" }), { reply: "I have nobody by that name." },
    toolCall("c", "contact_save", { name: "Dana Fox", role: "lawyer" }), { reply: "I could not change it." },
    toolCall("d", "contact_find", { query: "Dana" }), { reply: "I could not look." },
  ]);
  const { app } = testApp({}, { IMPEX_AUTONOMY: "auto" }, { adapters: [gemini] });
  try {
    const answers: Array<{ text: string; privateData?: boolean }> = [];
    const kept: string[] = [];
    for (const words of ["Remember that my accountant is Dana Fox and her phone number is 555-0142.", "What is Bob Stone's number?", "Dana Fox is my lawyer now.", "What is Dana's number?"]) {
      const session = app.orchestrator.createSession();
      await app.orchestrator.handle(session, words);
      answers.push(session.messages.find((m) => m.role === "tool")!);
      kept.push(...session.messages.filter((m) => m.role === "tool" && m.toolCallId === "a2").map((m) => m.text));
    }
    assert.match(answers[0]!.text, /^Added:\n\[c_\w+\] Dana Fox \(person, accountant\)/);
    assert.deepEqual([kept.length, /^Not run/.test(kept[0]!)], [1, false], kept[0]);
    assert.match(answers[1]!.text, /^No contact matches "Bob Stone"/);
    for (const held of answers.slice(2)) assert.match(held.text, /^Not run: No model that keeps your business data private/);
    assert.deepEqual(answers.map((a) => a.privateData === true), [false, false, false, false]);
    assert.equal(gemini.calls.length, 9, "nothing private was shown, so the same model goes on");
  } finally {
    app.close();
  }
});

test("E-1477: a contact that is shown keeps the task on models that do not train on it, a new one does not", async () => {
  const { app, gemini, groq } = testApp({
    gemini: [toolCall("a", "contact_save", { name: "Dana Fox", phones: ["555-0142"] }), toolCall("b", "contact_find", { query: "Dana Fox" })],
    groq: [{ reply: "Dana Fox: 555-0142." }],
  }, { IMPEX_AUTONOMY: "auto" });
  try {
    const session = app.orchestrator.createSession();
    await app.orchestrator.handle(session, "Add Dana Fox, 555-0142, to my contacts and show me the entry.");
    assert.deepEqual(session.messages.filter((m) => m.role === "tool").map((m) => m.privateData === true), [false, true]);
    assert.deepEqual([gemini.calls.length, groq.calls.length], [2, 1]);
  } finally {
    app.close();
  }
});

test("E-1463: a tool that cannot say whether a call is private counts as private", () => {
  const tool = { ...mailbox, privateFor: () => { throw new Error("no idea"); } } as Tool<Record<string, never>>;
  assert.equal(resultIsPrivate(tool, {}), true);
  assert.equal(resultIsPrivate({ ...mailbox, privateFor: () => false }, {}), false);
  assert.equal(resultIsPrivate(mailbox, {}), true);
  assert.equal(resultIsPrivate({ ...mailbox, privateOutput: false, privateFor: () => true }, {}), false, "it only narrows the mark");
  assert.equal(resultIsPrivate(undefined, {}), false);
});
