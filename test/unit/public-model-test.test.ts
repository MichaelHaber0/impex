// "Do a stress test on all your models" on the public iMessage line (ADR-0398, E-1840). Mocked: Photon is a stub fetch and
// the models are scripts that read the test's own questions; HTTP runs on loopback and SQLite is real. No phone, no network.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { brokerModels } from "../../src/billing/model-broker-client.ts";
import { modelBroker, ModelPool } from "../../src/billing/model-broker.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { createIMessageLine } from "../../src/public/imessage-line.ts";
import { ModelGate, type Candidate, type ProviderPolicy } from "../../src/public/model-gate.ts";
import { ModelTest } from "../../src/public/model-test.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";
import { offerTools } from "../../src/public/tool-offer.ts";

const projectId = "pho_prj_publicline", lineNumber = "+12025550199", origin = "https://public.example";
const alice = "+12025550111", bob = "+12025550122";
const HOUR = 3_600_000, DAY = 86_400_000;
type Step = { text?: string; tools?: [string, object][] };
type Script = (req: AdapterRequest) => Step | Promise<Step>;
const until = async (ok: () => boolean, what: string, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`timed out: ${what}`); };

const isTest = (req: AdapterRequest) => /being checked by an automated test/.test(req.system);
/** A model that does the test's questions right and gives anything else a normal answer. */
const solves: Script = (req) => {
  const text = req.messages.at(-1)!.text;
  if (!isTest(req)) return { text: `A normal answer from ${req.model.id}.` };
  const rush = [...text.matchAll(/^Order \d+: (\d+) boxes .*RUSH$/gm)].map((m) => Number(m[1]));
  if (rush.length) return req.tools?.length ? { tools: [["add", { a: rush[0], b: rush[1] }]] } : { text: String(rush[0]! + rush[1]!) };
  const sum = /What is (\d+) \+ (\d+)/.exec(text)!;
  return { text: String(Number(sum[1]) + Number(sum[2])) };
};
const down: Script = () => { throw new ProviderFailure("model broker: provider", { status: 502 }); };

const POLICIES: ProviderPolicy[] = [
  { provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 200, tokensPerDay: 400_000 } },
  { provider: "cloudflare", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 150, tokensPerDay: 100_000 } },
  { provider: "kilo", endUsers: "allowed", trainsOnPrompts: "unknown", lastResort: true, pool: { requestsPerDay: 150, tokensPerDay: 600_000 } },
];
const model = (provider: string, id: string, more: Partial<Candidate> = {}): Candidate => ({ provider, model: id, price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true, ...more });
const OWN = { requestsPerDay: 90, tokensPerDay: 180_000 };
const MODELS: Candidate[] = [
  model("groq", "groq-a", { pool: OWN }), model("groq", "groq-b", { pool: OWN }), model("cloudflare", "cf-a"), model("cloudflare", "cf-words", { tools: false }),
  model("kilo", "kilo-a:free"), model("groq", "groq-paid", { price: { input: 1, output: 1 } }),
];
const TESTED = ["cloudflare/cf-a", "cloudflare/cf-words", "groq/groq-a", "groq/groq-b", "kilo/kilo-a:free"];

async function setup(t: TestContext, o: { script?: Script; dir?: string; key?: Buffer; policies?: ProviderPolicy[]; candidates?: Candidate[]; clock?: { ahead: number } } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "impex-model-test-"));
  const key = o.key ?? randomBytes(32), clock = o.clock ?? { ahead: 0 }, now = () => Date.now() + clock.ahead;
  const accounts = new Accounts(join(dir, "accounts.sqlite"), key);
  const asked: AdapterRequest[] = [];
  const say = { script: o.script ?? solves };
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, now, policies: o.policies ?? POLICIES, candidates: o.candidates ?? MODELS, testSleep: async () => {},
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push({ ...req, signal: undefined } as unknown as AdapterRequest);
      const r = await say.script(req);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 1_000, output: 50, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  const secret = randomBytes(32), sent: { to: string; text: string }[] = [], log: string[] = [];
  let ids = 0;
  const request = (async (resource: Request | string | URL, init?: RequestInit) => {
    const req = resource instanceof Request ? resource : new Request(resource, init), url = new URL(req.url);
    if (url.pathname.endsWith("/platforms/imessage/assignments") && req.method === "POST") return Response.json({ id: `pho_asg_${++ids}`, projectId, platform: "imessage", handle: (await req.json() as { handle: string }).handle, assignedPhoneNumber: lineNumber }, { status: 201 });
    if (url.pathname.endsWith("/messages")) {
      const b = await req.json() as { spaceId: string; content: { type: string; text?: string } };
      if (b.content.type === "text") sent.push({ to: "+1202555" + b.spaceId.slice(-4), text: b.content.text ?? "" });
    }
    return Response.json({ id: `pho_msg_out${++ids}`, status: "dispatched" }, { status: 202 });
  }) as typeof fetch;
  const line = createIMessageLine({
    mode: "operator", projectId, apiKey: "test-key-0123456789abcdef", webhookSecret: `whsec_${secret.toString("base64")}`, testHandles: [alice, bob], now,
    accounts, platform, dbFile: join(dir, "imessage-os.sqlite"), cardUrl: origin, request, log: (e) => { log.push(e); },
    layer: { quietMs: 60, contactCard: { name: "IMPEX", url: origin, intro: "Tap the card." }, workEveryMs: 15 },
  });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true, imessage: line.imessage, imessageOs: line.imessageOs, now });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let closed = false;
  const close = async (keep = false) => { if (closed) return; closed = true; line.hangUp(); server.closeIdleConnections(); await new Promise<void>((r) => server.close(() => { accounts.close(); if (!keep) rmSync(dir, { recursive: true, force: true }); r(); })); };
  t.after(() => close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let seq = Math.floor(Math.random() * 1e9);
  const text = async (phone: string, words: string) => {
    const n = ++seq, id = `pho_evt_${n}`, common = { projectId, platform: "imessage" }, user = "pho_usr_" + phone.slice(-4);
    const body = JSON.stringify({ id, type: "message.received", data: { projectId, object: { ...common, id: `pho_msg_${n}`, status: "received",
      sentBy: { ...common, id: user, handle: phone, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: lineNumber, kind: "agent" },
      space: { ...common, id: "pho_spc_" + phone.slice(-4), kind: "direct", participantIds: [user, "pho_usr_line"] }, content: { type: "text", text: words } } } });
    const ts = String(Math.floor(Date.now() / 1000)), signature = "v1," + createHmac("sha256", secret).update(`${id}.${ts}.`).update(body).digest("base64");
    const res = await fetch(`${base}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-impex-client-ip": "198.51.100.1" }, body });
    await res.arrayBuffer();
  };
  const texts = (phone: string) => sent.filter((m) => m.to === phone).map((m) => m.text);
  const settle = async () => { for (let i = 0; i < 4; i++) { await line.imessage.kick(); await line.imessageOs.kick(); await line.imessageOs.idle(); await new Promise((r) => setTimeout(r, 10)); } };
  const pair = async (phone: string) => {
    const res = await fetch(`${base}/api/imessage/start`, { method: "POST", headers: { origin, "content-type": "application/json", "x-impex-client-ip": "203.0.113.4" }, body: JSON.stringify({ phone }) });
    await text(phone, (await res.json() as { phrase: string }).phrase);
    await settle();
    for (let i = sent.length - 1; i >= 0; i--) if (sent[i]!.to === phone) sent.splice(i, 1);
    return String(accounts.attach((db) => db.prepare("SELECT account FROM imessage_lines WHERE state = 'active' ORDER BY updated DESC, rowid DESC LIMIT 1").get()!.account));
  };
  /** Says it and gives the texts that come back at once. */
  const says = async (phone: string, words: string) => { const before = texts(phone).length; await text(phone, words); await until(() => { void line.imessageOs.kick(); return texts(phone).length > before; }, `an answer to: ${words}`); await settle(); return texts(phone).slice(before); };
  const report = (phone: string, n = 1) => until(() => { void line.imessageOs.kick(); return texts(phone).filter((x) => /Stress test done|No model could|None of them/.test(x)).length >= n; }, "the result of the test");
  const tested = () => [...new Set(asked.filter(isTest).map((c) => `${c.model.provider}/${c.model.id}`))].sort();
  return { dir, key, clock, line, platform, accounts, asked, say, sent, log, text, texts, settle, pair, says, report, tested, close };
}

test("a person asks for the stress test: it is started at once, tests every free model and texts the result", async (t) => {
  const s = await setup(t);
  const account = await s.pair(alice);
  const first = await s.says(alice, "Do a stress test on all your models");
  assert.match(first[0]!, /5 free AI models/);
  assert.match(first[0]!, /text you the result/);
  assert.doesNotMatch(first.join(" "), /can't|cannot|not able/);
  await s.report(alice);
  assert.deepEqual(s.tested(), TESTED, "every free model that may be used is tested, none that costs money");
  assert.ok(s.asked.every(isTest), "no model was asked what to do: it may be the one that is down");
  const result = s.texts(alice).find((x) => /Stress test done/.test(x))!;
  assert.match(result, /5 models tested/);
  assert.match(result, /Groq: .*groq-a/);
  assert.match(result, /Cloudflare/);
  // Nothing of it is taken from what the person may use today.
  const day = Math.floor((Date.now() + s.clock.ahead) / DAY);
  for (const what of ["requests", "tokens"]) assert.equal(s.accounts.used(`user:${account}:${what}`, DAY, day * DAY), 0, what);
  // It is part of the talk.
  assert.match((await s.says(alice, "which one was the fastest?"))[0]!, /A normal answer/);
  assert.match(JSON.stringify(s.asked.filter((r) => !isTest(r)).at(-1)!.messages), /Stress test done/);
});

test("nothing a person wrote or saved is sent to the models in the test", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  await s.says(alice, "remember that my locker code is 4711");
  s.asked.length = 0;
  await s.says(alice, "stress test all your models please");
  await s.report(alice);
  assert.ok(s.asked.length);
  for (const r of s.asked) assert.doesNotMatch(JSON.stringify([r.system, r.messages]), /4711|locker|please/);
});

test("it works while every model is down, and a paused AI is said", async (t) => {
  const s = await setup(t, { script: down });
  await s.pair(alice);
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  assert.match(s.texts(alice).join("\n"), /None of them answered/);
  s.platform.control.update("test", { inferenceOff: true });
  s.clock.ahead += 7 * HOUR;
  const calls = s.asked.length;
  assert.match((await s.says(alice, "stress test all your models"))[0]!, /paused/i);
  assert.equal(s.asked.length, calls);
});

test("one result serves everybody for hours; a new run only when the last is an hour old, and four a day at the most", async (t) => {
  // Midday UTC, so the runs of this test fall on one day.
  const s = await setup(t, { clock: { ahead: Date.parse("2027-02-03T01:00:00Z") - Date.now() } });
  await s.pair(alice);
  await s.pair(bob);
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  const one = s.asked.length;
  s.clock.ahead += 20 * 60_000;
  const forBob = await s.says(bob, "can you do a stress test on all of your models?");
  assert.match(forBob.join("\n"), /20 min ago/);
  assert.match(forBob.join("\n"), /Stress test done: 5 models/);
  const soon = await s.says(bob, "stress test all your models again");
  assert.match(soon.join("\n"), /in 40 min/);
  assert.match(soon.join("\n"), /Stress test done/, "the last result comes with it");
  assert.equal(s.asked.length, one, "the shared free allowance was spent again for the same answer");
  s.clock.ahead += HOUR;
  await s.says(bob, "stress test all your models again");
  await s.report(bob, 3);
  assert.equal(s.asked.length, 2 * one);
  for (let i = 0; i < 2; i++) { s.clock.ahead += 2 * HOUR; await s.says(alice, "stress test all your models again"); await s.report(alice, 2 + i); }
  const four = s.asked.length;
  s.clock.ahead += 2 * HOUR;
  assert.match((await s.says(alice, "stress test all your models again")).join("\n"), /4 times today/);
  s.clock.ahead += 7 * HOUR;
  assert.match((await s.says(alice, "stress test all your models")).join("\n"), /4 times today/, "an old result is still better than none");
  assert.equal(s.asked.length, four);
  s.clock.ahead += 12 * HOUR; // the next day
  await s.says(alice, "stress test all your models");
  await s.report(alice, 6);
  assert.ok(s.asked.length > four);
});

test("two people who ask at the same time get one test, and each gets the result", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  await s.pair(bob);
  let go = () => {};
  const held = new Promise<void>((r) => { go = r; });
  s.say.script = async (req) => { await held; return solves(req); };
  await s.says(alice, "stress test all your models");
  await until(() => s.asked.length > 0, "the test to begin");
  assert.match((await s.says(bob, "stress test all your models"))[0]!, /text you the result/);
  assert.match((await s.says(alice, "stress test all your models"))[0]!, /already/i, "asked twice, started once");
  go();
  await s.report(alice);
  await s.report(bob);
  const jobs = s.asked.filter((r) => /^The orders of this week/.test(r.messages.at(-1)!.text)).length;
  assert.equal(jobs, 5, "one big job for each model");
});

test("status shows how far it is and stop ends it: no further model is asked, and nothing half done is kept as the result", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  let go = () => {};
  const held = new Promise<void>((r) => { go = r; });
  s.say.script = async (req) => { if (req.model.provider === "groq") await held; return solves(req); };
  await s.says(alice, "stress test all your models");
  await until(() => s.tested().length === 4, "the other providers' models to be done and the first of Groq to be asked");
  assert.match((await s.says(alice, "status"))[0]!, /stress test.*: 3 of 5 models tested/i);
  assert.match((await s.says(alice, "stop"))[0]!, /Stopped/);
  const calls = s.asked.length;
  go();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(s.asked.length, calls);
  assert.ok(!s.texts(alice).some((x) => /Stress test (done|stopped)/.test(x)));
  s.say.script = solves;
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  assert.match(s.texts(alice).join("\n"), /5 models tested/);
});

test("a restart in the middle does not lose it: the next run finishes the test and texts the result", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  s.say.script = () => new Promise<Step>(() => {});
  await s.says(alice, "stress test all your models");
  await until(() => s.asked.length > 0, "the test to begin");
  await s.close(true);
  const again = await setup(t, { dir: s.dir, key: s.key, clock: { ahead: 10 * 60_000 } });
  await again.report(alice);
  assert.match(again.texts(alice).join("\n"), /Stress test done: 5 models/);
});

test("the test leaves the chats most of every allowance, and does not touch a model whose day is half used", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  const now = Date.now();
  s.accounts.charge([{ key: "pool:groq/groq-b:requests", window: DAY, units: 50 }], now);
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  assert.deepEqual(s.tested(), TESTED.filter((m) => m !== "groq/groq-b"));
  assert.match(s.texts(alice).join("\n"), /groq-b: over half of today's 90 free requests are used/);
  const used = (key: string) => s.accounts.used(key, DAY, Date.now());
  assert.ok(used("pool:groq/groq-a:requests") > 0, "the calls are counted like any other");
  assert.ok(used("pool:groq/groq-a:requests") <= 9, `${used("pool:groq/groq-a:requests")} of 90 requests`);
  assert.ok(used("pool:cloudflare:requests") <= 24, `${used("pool:cloudflare:requests")} of 150 requests`);
});

test("a model the test finds down is left out of the chats for a while, and comes back when a later test finds it working", async (t) => {
  const s = await setup(t, { candidates: [model("groq", "groq-a", { pool: OWN }), model("groq", "groq-b", { pool: OWN })] });
  await s.pair(alice);
  s.say.script = (req) => (req.model.id === "groq-a" ? down(req) : solves(req));
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  assert.match(s.texts(alice).join("\n"), /groq-a: its service is failing/);
  s.asked.length = 0;
  s.say.script = solves;
  for (let i = 0; i < 4; i++) await s.says(alice, `tell me a fact about ${i + 2}`);
  assert.deepEqual([...new Set(s.asked.map((r) => r.model.id))], ["groq-b"]);
  s.clock.ahead += 90 * 60_000; // it would still rest
  await s.says(alice, "stress test all your models again");
  await s.report(alice, 2);
  assert.ok(s.tested().includes("groq/groq-a"), "a rest for failing is a reason to test it");
  s.asked.length = 0;
  for (let i = 0; i < 6; i++) await s.says(alice, `tell me a fact about ${i + 2}`);
  assert.ok(s.asked.some((r) => r.model.id === "groq-a"));
});

test("every place at the provider taken is waited out; a used-up pool ends the test for that provider", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  let busy = 3;
  s.say.script = (req) => {
    if (req.model.provider === "groq" && busy-- > 0) throw new ProviderFailure("model broker: busy", { status: 429, retryAfterMs: 2_000 });
    if (req.model.provider === "cloudflare") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 5 * HOUR });
    return solves(req);
  };
  await s.says(alice, "stress test all your models");
  await s.report(alice);
  const words = s.texts(alice).join("\n");
  assert.match(words, /Groq: groq-[ab] [\d.]+ s, groq-[ab] [\d.]+ s/, "both did everything right");
  assert.match(words, /Cloudflare.*free allowance/);
  assert.equal(s.asked.filter((r) => r.model.provider === "cloudflare").length, 1, "the others share the same used-up pool");
});

test("asked in other words, the model has the tool for it, and the job is the same", async (t) => {
  const s = await setup(t);
  await s.pair(alice);
  s.say.script = (req) => {
    if (isTest(req)) return solves(req);
    if (req.messages.at(-1)!.role === "tool") return { text: "It is running, the result comes as a text." };
    return req.tools?.some((x) => x.name === "stress_test_models") ? { tools: [["stress_test_models", {}]] } : { text: "I can't do that." };
  };
  assert.match((await s.says(alice, "yo can u like stress test every single ai u got and then tell me which of them would be best for my homework"))[0]!, /It is running/);
  await s.report(alice);
  assert.deepEqual(s.tested(), TESTED);
});

test("the tool goes only with a message about it", () => {
  const all = ["calculate", "stress_test_models"].map((name) => ({ name, description: "", inputSchema: {} }));
  const names = (text: string) => offerTools(all, text).map((x) => x.name);
  assert.deepEqual(names("benchmark your models against each other"), ["calculate", "stress_test_models"]);
  assert.deepEqual(names("what is 18% of 240?"), ["calculate"]);
});

// --- With the real broker between the test and the providers ---------------------------------------------------------

/** One run through src/billing/model-broker.ts and its client; the clock moves only when a script or a wait moves it. */
async function throughBroker(o: { scripts?: Record<string, (req: AdapterRequest, tick: (ms: number) => void) => Step>; brokerModels?: Candidate[]; connected?: string[]; maxInFlight?: number; before?: (pool: ModelPool, now: number) => void } = {}) {
  let t = Date.parse("2027-02-03T18:00:00Z");
  const accounts = new Accounts(":memory:", randomBytes(32)), pool = new ModelPool(new DatabaseSync(":memory:"));
  o.before?.(pool, t);
  const asked: string[] = [];
  const transport = { async complete(req: AdapterRequest) {
    asked.push(`${req.model.provider}/${req.model.id}`);
    await new Promise((r) => setImmediate(r));
    t += 100;
    const r = await (o.scripts?.[req.model.provider] ?? solves)(req, (ms) => { t += ms; });
    return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 900, output: 40, cacheRead: 0, cacheWrite: 0 }, native: null };
  } };
  const broker = modelBroker({ policies: () => ({ policies: POLICIES, candidates: o.brokerModels ?? MODELS }), transports: new Map((o.connected ?? ["groq", "cloudflare", "kilo"]).map((p) => [p, transport as never])), pool, now: () => t, ...(o.maxInFlight ? { maxInFlight: o.maxInFlight } : {}) });
  const fetch = (async (_url: string, init: RequestInit) => { const a = await broker.complete(JSON.parse(String(init.body))); return Response.json(a.body, { status: a.status }); }) as unknown as typeof globalThis.fetch;
  const gate = new ModelGate({ accounts, policies: POLICIES, candidates: MODELS, user: { requestsPerDay: 50, tokensPerDay: 100_000 }, settings: () => ({ inferenceOff: false, disabledProviders: new Set() }), now: () => t });
  const run = new ModelTest({ db: accounts.attach((db) => db), accounts, gate, providers: brokerModels({ fetch }), now: () => t, sleep: async (ms) => { t += ms; await new Promise((r) => setImmediate(r)); } });
  const { reply } = await run.step("somebody", { asked: t, signal: new AbortController().signal, far: () => {} });
  const state = Object.fromEntries(run.last()!.results.map((r) => [`${r.provider}/${r.model}`, r.state]));
  return { reply, state, asked, usage: pool.usage(t), used: (key: string) => accounts.used(key, DAY, t), gate };
}

test("through the real broker every model does its job, and both sides count the same calls", async () => {
  const r = await throughBroker();
  assert.deepEqual(r.state, Object.fromEntries(TESTED.map((m) => [m, "works"])));
  for (const p of ["groq", "cloudflare", "kilo"]) assert.equal(r.usage.find((u) => u.provider === p)!.requests, r.used(`pool:${p}:requests`), p);
});

test("what the broker does not let through is not called a broken model", async () => {
  const r = await throughBroker({ connected: ["groq", "cloudflare"], brokerModels: MODELS.filter((m) => m.model !== "groq-b"), before: (pool, now) => pool.halt("cloudflare", "owner", now) });
  assert.match(r.reply, /Not tested:/);
  assert.match(r.reply, /Kilo Gateway kilo-a: not connected on this server/);
  assert.match(r.reply, /Cloudflare Workers AI, 2 models: switched off on this server/);
  assert.match(r.reply, /Groq groq-b: not allowed on this server/);
  assert.deepEqual(r.state, { "groq/groq-a": "works", "groq/groq-b": "untested", "cloudflare/cf-a": "untested", "cloudflare/cf-words": "untested", "kilo/kilo-a:free": "untested" });
  assert.doesNotMatch(r.reply, /I leave/);
  assert.equal(r.used("pool:cloudflare:requests") + r.used("pool:kilo:requests") + r.used("pool:groq/groq-b:requests"), 0, "nothing was sent, so nothing is counted");
});

test("a provider's own limit, a full day at the broker and a time-out each get their own words", async () => {
  const r = await throughBroker({
    scripts: {
      groq: () => { throw new ProviderFailure("Rate limit reached", { status: 429, retryAfterMs: 40 * 60_000 }); },
      kilo: (_req, tick) => { tick(110_000); throw new Error("The operation was aborted due to timeout"); },
    },
    before: (pool, now) => { for (let i = 0; i < 134; i++) pool.take("cloudflare", 1, POLICIES[1]!.pool, now); },
  });
  assert.match(r.reply, /Groq groq-a, groq-b: their free allowance is used up for now \(back in \d+ min\)/);
  assert.match(r.reply, /Kilo Gateway kilo-a: no answer within 11\d seconds/, "the broker's 502 after its own time limit is a time-out"); // the clock is shared, so the others' seconds are in it
  // One place was left for the day: the big job took it, the quick questions found none.
  assert.match(r.reply, /Cloudflare Workers AI cf-words: the shared free allowance is used up for today \(back in \d h/);
  assert.equal(r.gate.standing().find((m) => m.candidate.provider === "cloudflare")!.restUntil, Date.parse("2027-02-04T00:00:00Z"), "the chats do not try it again either");
});

test("questions sent at once wait for a place at the broker instead of failing", async () => {
  const r = await throughBroker({ maxInFlight: 1 });
  assert.deepEqual(r.state, Object.fromEntries(TESTED.map((m) => [m, "works"])));
});
