// The status report (ADR-0103): what works, what is missing, and how sure we are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStatus, recommendedProvider, type ProviderInfo, type StatusInput } from "../../src/setup/status.ts";
import { resetStatusCache, runChecks, setupStatus } from "../../src/setup/from-app.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { loadConfig } from "../../src/config/index.ts";
import type { DiveStatus } from "../../src/dive/dive.ts";
import { testApp } from "./helpers.ts";

const P = (id: string, name: string, o: Partial<ProviderInfo> = {}): ProviderInfo => ({ id, name, on: false, keyless: false, takesKey: true, keyUrl: `${id}.example.com/keys (free plan)`, free: "free", models: [], ...o });
const providers = (on: string[] = []): ProviderInfo[] => [
  P("groq", "Groq", { keyUrl: "console.groq.com/keys" }), P("gemini", "Gemini", { keyUrl: "aistudio.google.com/apikey" }), P("cerebras", "Cerebras"),
  P("ovh", "OVHcloud", { keyless: true, takesKey: false, keyUrl: "ovh.example.com" }), P("llm7", "LLM7", { keyless: true, takesKey: false }),
].map((p) => (on.includes(p.id) ? { ...p, on: true, models: ["m1"] } : p));
const base = (o: Partial<StatusInput> = {}): StatusInput => ({
  config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), GROQ_API_KEY: "gsk_SECRET_KEY_VALUE", IMPEX_DATA_DIR: "/tmp/x" }),
  platform: "win32", nodeVersion: "24.1.0", providers: providers(["groq", "ovh"]), models: [{ provider: "groq", model: "m1", state: "ready", calls: 0 }],
  autonomy: "auto", pcControl: true, gmail: false, voice: { transcribe: true, speech: "browser voice", problem: null }, channels: ["desktop"], dataWritable: true, ...o,
});
const item = (r: ReturnType<typeof buildStatus>, id: string) => r.items.find((i) => i.id === id)!;

test("a key that has never been used is assumed; once a model answered, or a live check passed, it is verified", () => {
  const assumed = buildStatus(base());
  assert.equal(item(assumed, "brain").state, "assumed");
  assert.match(item(assumed, "brain").detail, /Check now/);
  assert.equal(assumed.ready, true);
  assert.match(assumed.headline, /press Check now/);
  const used = buildStatus(base({ models: [{ provider: "groq", model: "m1", state: "ready", calls: 3 }] }));
  assert.equal(item(used, "brain").state, "verified");
  assert.equal(used.headline, "IMPEX is ready.");
  assert.equal(used.next, undefined);
  const probed = buildStatus(base({ probes: [{ id: "groq", level: "ok", title: "Groq answers" }], checkedAt: "2026-12-03T00:00:00.000Z" }));
  assert.equal(item(probed, "brain").state, "verified");
  assert.equal(probed.checkedAt, "2026-12-03T00:00:00.000Z");
});

test("a refused key is broken, says so plainly, and offers to replace it", () => {
  const r = buildStatus(base({ probes: [{ id: "groq", level: "fail", title: "Groq: the key was rejected", detail: "Incorrect API key provided: gsk_SECRET_KEY_VALUE" }] }));
  const b = item(r, "brain");
  assert.equal(b.state, "broken");
  assert.equal(b.fix?.provider, "groq");
  assert.equal(JSON.stringify(r).includes("SECRET"), false); // provider text is never repeated
});

test("with no key, IMPEX works on the open endpoints and walks to the best free key, Gemini first", () => {
  const r = buildStatus(base({ config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), IMPEX_DATA_DIR: "/tmp/x" }), providers: providers(["ovh", "llm7"]), models: [{ provider: "ovh", model: "m", state: "ready", calls: 0 }] }));
  assert.equal(r.ready, true);
  assert.equal(item(r, "brain").state, "assumed");
  assert.match(item(r, "brain").title, /open endpoints only/);
  assert.match(item(r, "brain").detail, /do not put private things in/);
  assert.equal(r.next?.provider, "gemini");
  assert.equal(r.next?.url, "https://aistudio.google.com/apikey");
  assert.match(r.headline, /One free key makes it reliable/);
  assert.equal(recommendedProvider(providers(["ovh"]))?.id, "gemini");
  assert.equal(recommendedProvider(providers(["gemini"]))?.id, "groq");
  assert.equal(recommendedProvider(providers(["gemini", "groq", "cerebras"])), undefined);
});

test("nothing to think with, an unwritable data folder and a missing sign-in code are not ready", () => {
  const none = buildStatus(base({ providers: providers([]), models: [] }));
  assert.equal(item(none, "brain").state, "missing");
  assert.equal(none.ready, false);
  assert.equal(none.next?.provider, "gemini");
  const ro = buildStatus(base({ dataWritable: false }));
  assert.equal(item(ro, "data").state, "broken");
  assert.equal(ro.ready, false);
  const noToken = buildStatus(base({ config: loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_DATA_DIR: "/tmp/x" }) }));
  assert.equal(item(noToken, "window").state, "broken");
  assert.equal(noToken.ready, false);
});

test("optional things that are off never become the next step; safety facts are stated, not claimed as proven", () => {
  const r = buildStatus(base({ models: [{ provider: "groq", model: "m1", state: "ready", calls: 1 }] }));
  assert.equal(item(r, "reach").optional, true);
  assert.equal(item(r, "email").state, "off");
  assert.equal(r.next, undefined);
  assert.equal(item(r, "autonomy").state, "fact");
  assert.match(item(r, "autonomy").detail, /asks again once a task has read outside text/);
  assert.equal(item(r, "budget").title, "Spending limit: $0");
  assert.match(item(r, "budget").detail, /No paid model or service is used/);
  assert.equal(item(buildStatus(base({ platform: "linux" })), "pc").state, "off");
  const sum = Object.values(r.counts).reduce((a, b) => a + b, 0);
  assert.equal(sum, r.items.length);
});

test("E-89: with a budget above $0 the page says paid models may run, and per-use services still only when named", () => {
  const env = { IMPEX_API_TOKEN: "t".repeat(32), GROQ_API_KEY: "gsk_SECRET_KEY_VALUE", IMPEX_DATA_DIR: "/tmp/x", IMPEX_DAILY_BUDGET_USD: "5" };
  const budget = item(buildStatus(base({ config: loadConfig(env) })), "budget").detail;
  assert.match(budget, /^Paid models may be used up to that amount a day\. Services that bill per use stay off\.$/);
  const named = item(buildStatus(base({ config: loadConfig({ ...env, IMPEX_DAILY_BUDGET_USD: "0", IMPEX_PAID_SERVICES: "openai" }) })), "budget").detail;
  assert.equal(named, "No paid model is used. Allowed by you, per use: openai.");
});

test("the report holds names and words only: no key, token or address", () => {
  const r = buildStatus(base({ config: loadConfig({ IMPEX_API_TOKEN: "TOKEN_" + "t".repeat(30), GROQ_API_KEY: "gsk_SECRET_KEY_VALUE", TELEGRAM_BOT_TOKEN: "123:BOTSECRET", IMPEX_TELEGRAM_CHAT_IDS: "99", IMPEX_NTFY_TOPIC: "ntfy-topic-secret-1234", IMPEX_DATA_DIR: "/tmp/x" }), channels: ["telegram", "ntfy"], gmail: true }));
  const text = JSON.stringify(r);
  for (const s of ["gsk_SECRET", "TOKEN_", "BOTSECRET", "ntfy-topic-secret", "99"]) assert.equal(text.includes(s), false, s);
});

test("a Telegram bot with nobody allowed is a gap with a plain next step, and names no chat id", () => {
  const r = buildStatus(base({ config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), GROQ_API_KEY: "gsk_x", TELEGRAM_BOT_TOKEN: "123:BOTSECRET", IMPEX_DATA_DIR: "/tmp/x" }), models: [{ provider: "groq", model: "m1", state: "ready", calls: 1 }] }));
  assert.equal(item(r, "reach").state, "missing");
  assert.match(item(r, "reach").title, /nobody is allowed/);
  assert.match(r.next?.text ?? "", /IMPEX_TELEGRAM_CHAT_IDS/);
  assert.equal(JSON.stringify(r).includes("BOTSECRET"), false);
  const ok = buildStatus(base({ config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), GROQ_API_KEY: "gsk_x", TELEGRAM_BOT_TOKEN: "123:B", IMPEX_TELEGRAM_CHAT_IDS: "5", IMPEX_DATA_DIR: "/tmp/x" }), channels: ["telegram"] }));
  assert.notEqual(item(ok, "reach").state, "missing");
});

test("the live app: GET is free, POST runs the checks once, and the page needs the token", async (t) => {
  resetStatusCache();
  const { app } = testApp({});
  const live = await (async () => {
    const srv = await startHttpServer(app, { token: "t".repeat(32), port: 0 });
    t.after(() => srv.close());
    return `http://127.0.0.1:${srv.port}`;
  })();
  const auth = { authorization: `Bearer ${"t".repeat(32)}` };
  assert.equal((await fetch(`${live}/v1/status`)).status, 401);
  const quiet = (await (await fetch(`${live}/v1/status`, { headers: auth })).json()) as ReturnType<typeof buildStatus>;
  assert.equal(quiet.checkedAt, undefined); // nothing was called just by asking
  assert.ok(quiet.items.some((i) => i.id === "brain"));
  const page = await fetch(`${live}/status`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.equal(/<script(?![^>]*src=)/.test(html), false);
  assert.equal((await fetch(`${live}/status.js`)).status, 200);
  let calls = 0;
  await Promise.all([runChecks({ app, check: async () => { calls += 1; await new Promise((r) => setTimeout(r, 20)); return [{ id: "groq", level: "ok", title: "Groq answers" }]; } }), runChecks({ app, check: async () => { calls += 1; return []; } })]);
  assert.equal(calls, 1); // two presses at once make one round of calls
  const after = setupStatus(app);
  assert.ok(after.checkedAt);
  assert.equal(after.items.find((i) => i.id === "brain")?.state, "verified");
});

test("E-392: the autonomy line never sends the owner to a Settings control that does not exist", () => {
  // The chat window's Settings page has no autonomy control and the window sets full access whenever it opens.
  for (const autonomy of ["ask", "auto", "full"] as const) {
    const detail = item(buildStatus(base({ autonomy })), "autonomy").detail;
    assert.doesNotMatch(detail, /Change it in Settings/, autonomy);
    assert.match(detail, /chat window/, autonomy);
  }
});

test("Dive's row says whether its keys work and what is missing (E-1839)", () => {
  const settings = { mode: "live", shortcut: "Control+Shift+Space" } as DiveStatus["settings"];
  const all: DiveStatus = { settings, notes: [], skills: [], live: true, hands: true, hears: true, keys: { shortcut: "Control+Shift+Space", ok: true } };
  const row = (d: Partial<DiveStatus>, o: Partial<StatusInput> = {}) => item(buildStatus(base({ dive: { ...all, ...d }, ...o })), "dive");
  assert.deepEqual([row({}).state, row({}).title], ["assumed", "Dive is ready: press Ctrl+Shift+Space"]);
  const taken = row({ keys: { shortcut: "Control+Super+J", ok: false }, hands: false });
  assert.equal(taken.state, "broken");
  assert.match(taken.title, /another program uses Ctrl\+Windows\+J/);
  assert.match(taken.detail, /choose Open Dive.*IMPEX_PC_CONTROL=on/s);
  const noKey = row({ live: false });
  assert.deepEqual([noKey.state, noKey.fix?.provider, noKey.fix?.url], ["missing", "gemini", "https://aistudio.google.com/apikey"]);
  assert.equal(row({ live: false, settings: { ...settings, mode: "private" } }).state, "assumed", "Private needs no Gemini key");
  assert.equal(row({ hands: false }).state, "missing");
  const { keys: _, ...silent } = all;
  assert.equal(item(buildStatus(base({ dive: silent })), "dive").state, "off", "no window has said anything");
  assert.equal(item(buildStatus(base({ dive: silent, platform: "linux" })), "dive"), undefined, "a server has no screen");
  assert.equal(buildStatus(base({ dive: { ...all, keys: { ...all.keys!, ok: false } } })).ready, true, "chat works without it");
});
