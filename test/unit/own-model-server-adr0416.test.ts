// ADR-0416: the owner's own model server. Offline: a stub Ollama behind the real gateway, a stub `oci` before the real
// create.sh. What the models really answered is in docs/evals/own-models-2026-12-27.md; nothing here proves that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, createPublicKey, createVerify, X509Certificate } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { asker, run, wrongOrder, type Kept } from "../../deploy/model-host/ask.mjs";
import { createGateway } from "../../deploy/model-host/gateway.mjs";
import { loadConfig } from "../../src/config/index.ts";
import { storedKeys } from "../../src/config/keys.ts";
import { DEFAULT_MODEL_ORDER } from "../../src/config/registry.ts";
import { eligibleModel, freeProvider, keepsDataPrivate, modelHostOf } from "../../src/models/free-providers.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { OllamaProvider } from "../../src/models/providers/ollama.ts";
import { askNews, findHostModel, hostModel, ownModelTools } from "../../src/models/own-server.ts";
import { probeOwnModel, verdictOf } from "../../src/models/own-probe.ts";
import { modelTransports } from "../../src/billing/model-broker.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";

const KEY = "k".repeat(64);
const LINE = `203-0-113-9.sslip.io:${KEY}`;
const catalog = JSON.parse(fs.readFileSync(new URL("../../deploy/model-host/models.json", import.meta.url), "utf8")) as { models: Array<{ name: string; license: string; sizeGB: number; verdict: string; tools?: boolean; keep?: boolean }> };
const listen = (s: http.Server) => new Promise<string>((resolve) => s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as { port: number }).port}`)));

/** An Ollama that holds names only. `slow` answers after that many milliseconds. */
async function stubOllama(have: string[], o: { slowMs?: number; answer?: unknown } = {}) {
  const seen: Array<{ route: string; body: Record<string, unknown> }> = [];
  let working = 0;
  let most = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      seen.push({ route: `${req.method} ${req.url}`, body });
      if (req.url === "/api/tags") return res.end(JSON.stringify({ models: have.map((name) => ({ name })) }));
      if (req.url === "/api/delete") { have.splice(have.indexOf(String(body.model)), 1); return res.end("{}"); }
      if (req.url === "/api/pull") { have.push(String(body.model)); return res.end('{"status":"pulling"}\n{"status":"success"}\n'); }
      most = Math.max(most, ++working);
      if (o.slowMs) await new Promise((r) => setTimeout(r, o.slowMs));
      working--;
      res.end(JSON.stringify(o.answer ?? { model: body.model, message: { content: `hello from ${String(body.model)}` }, done_reason: "stop", prompt_eval_count: 5, eval_count: 3 }));
    });
  });
  return { url: await listen(server), server, seen, have, most: () => most };
}
const models = [
  { name: "best:3b", sizeGB: 2, license: "Apache-2.0", verdict: "useful", tools: true, keep: true },
  { name: "old:1b", sizeGB: 1, license: "MIT", verdict: "answers" },
  { name: "new:1b", sizeGB: 1, license: "MIT", verdict: "answers" },
];
const ask = (model: string): AdapterRequest => ({
  model: { provider: "modelhost", id: model, maxOutputTokens: 4096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "x" },
  system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 50, signal: AbortSignal.timeout(20_000),
});

test("ADR-0416: the gateway lets nobody in without the key, and offers only the listed models and the few calls IMPEX makes", async (t) => {
  const ollama = await stubOllama(["best:3b"]);
  const { server } = createGateway({ key: KEY, models, ollama: ollama.url, freeBytes: () => 100e9, log: () => {} });
  const url = await listen(server);
  t.after(() => { server.close(); ollama.server.close(); });
  for (const authorization of [undefined, "Bearer ", "Bearer wrong", `Bearer ${KEY}x`, KEY]) {
    for (const [method, route] of [["GET", "/v1/models"], ["POST", "/api/chat"], ["POST", "/api/pull"]] as const) {
      const r = await fetch(url + route, { method, ...(method === "POST" ? { body: "{}" } : {}), headers: { ...(authorization ? { authorization } : {}) } });
      assert.equal(r.status, 401, `${route} with ${authorization?.slice(0, 12)}`);
    }
  }
  assert.equal(ollama.seen.length, 0, "nothing reached Ollama");
  const headers = { authorization: `Bearer ${KEY}` };
  for (const route of ["/api/pull", "/api/delete", "/api/create", "/api/generate", "/api/show"]) assert.equal((await fetch(url + route, { method: "POST", body: "{}", headers })).status, 404, route);
  const list = (await (await fetch(`${url}/v1/models`, { headers })).json()) as { data: Array<{ id: string; installed: boolean; keep?: boolean }> };
  assert.deepEqual(list.data.map((m) => [m.id, m.installed]), [["best:3b", true], ["old:1b", false], ["new:1b", false]]);
  const adapter = new OllamaProvider({ id: "modelhost", baseUrl: `${url}/v1`, apiKey: KEY });
  assert.equal((await adapter.complete(ask("best:3b"))).text, "hello from best:3b");
  await assert.rejects(adapter.complete(ask("llama3:8b")), (e: ProviderFailure) => e.status === 404 && /not on this server's list/.test(e.message));
  assert.throws(() => createGateway({ key: "short", models }), /32 signs/);
});

test("ADR-0416: a model that is not on the disk is fetched, the one used longest ago makes room, a kept one never does", async (t) => {
  const ollama = await stubOllama(["best:3b", "old:1b"]);
  let clock = 0;
  const { server } = createGateway({ key: KEY, models, ollama: ollama.url, reserveGB: 1, freeBytes: () => (5 - ollama.have.reduce((n, h) => n + models.find((m) => m.name === h)!.sizeGB, 0)) * 1e9 + clock, log: () => {} });
  const adapter = new OllamaProvider({ id: "modelhost", baseUrl: await listen(server), apiKey: KEY });
  t.after(() => { server.close(); ollama.server.close(); });
  clock = 0;
  assert.equal((await adapter.complete(ask("new:1b"))).text, "hello from new:1b");
  assert.deepEqual(ollama.have.sort(), ["best:3b", "new:1b"]);
  clock = -3e9; // no room even after everything that may go has gone
  await assert.rejects(adapter.complete(ask("old:1b")), /no room for old:1b/);
  assert.ok(ollama.have.includes("best:3b"), "the kept model stays");
});

test("ADR-0416: one question at a time, the line is kept open meanwhile, and a reader who left frees the place", async (t) => {
  const ollama = await stubOllama(["best:3b"], { slowMs: 150 });
  const { server } = createGateway({ key: KEY, models, ollama: ollama.url, freeBytes: () => 100e9, beatMs: 20, settleMs: 0, queueMax: 3, log: () => {} });
  const url = await listen(server);
  t.after(() => { server.close(); ollama.server.close(); });
  const post = (signal?: AbortSignal) => fetch(`${url}/api/chat`, { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model: "best:3b", messages: [], options: { num_ctx: 999_999 } }), ...(signal ? { signal } : {}) });
  const left = new AbortController();
  const all = [post(), post(left.signal).then((r) => r.text()), post()];
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await post()).status, 503, "a fourth is told that the server is busy");
  left.abort();
  await assert.rejects(all[1]!);
  const texts = await Promise.all([all[0]!, all[2]!].map(async (r) => (await (r as Promise<Response>)).text()));
  for (const text of texts) { assert.match(text, /^ {3,}\{/); assert.equal((JSON.parse(text) as { message: { content: string } }).message.content, "hello from best:3b"); }
  assert.equal(ollama.most(), 1);
  const chats = ollama.seen.filter((s) => s.route === "POST /api/chat");
  assert.equal(chats.length, 2, "the question of the reader who left was never worked on");
  assert.equal((chats[0]!.body.options as { num_ctx: number }).num_ctx, 16_384);
});

test("ADR-0416: an answer that takes longer than fetch's five minutes still arrives: the question goes to Ollama without fetch", async (t) => {
  const ollama = await stubOllama(["best:3b"]);
  const real = globalThis.fetch;
  globalThis.fetch = ((u: string, i?: RequestInit) => (String(u) === `${ollama.url}/api/chat` ? Promise.reject(new TypeError("fetch failed")) : real(u, i))) as never; // what Node does after 300 s
  const { server } = createGateway({ key: KEY, models, ollama: ollama.url, freeBytes: () => 100e9, log: () => {} });
  t.after(() => { globalThis.fetch = real; server.close(); ollama.server.close(); });
  assert.equal((await new OllamaProvider({ id: "modelhost", baseUrl: await listen(server), apiKey: KEY }).complete(ask("best:3b"))).text, "hello from best:3b");
});

test("ADR-0416: nothing of an answer leaves before the proxy in front is done with sending the question, or the answer can arrive empty", async (t) => {
  const ollama = await stubOllama(["best:3b"]);
  const { server } = createGateway({ key: KEY, models, ollama: ollama.url, freeBytes: () => 100e9, log: () => {} });
  const url = await listen(server);
  t.after(() => { server.close(); ollama.server.close(); });
  for (const [model, status] of [["best:3b", 200], ["llama3:8b", 404]] as const) {
    const start = performance.now();
    const r = await fetch(`${url}/api/chat`, { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify({ model, messages: [] }) }); // resolves at the first bytes
    assert.ok(performance.now() - start > 400, `${model} after ${Math.round(performance.now() - start)} ms`);
    assert.equal(r.status, status);
    await r.text();
  }
  const cut = new OllamaProvider({ id: "modelhost", baseUrl: "https://x.example", fetch: (async () => new Response("  ")) as never }); // what Caddy 2.6 hands on
  await assert.rejects(cut.complete(ask("best:3b")), (e: ProviderFailure) => e.status === 502 && /cut off before it began/.test(e.message));
  let calls = 0;
  const once = new OllamaProvider({ id: "modelhost", baseUrl: "https://x.example", fetch: (async () => new Response(calls++ ? ' {"message":{"content":"42"},"done_reason":"stop"}' : "  ")) as never });
  assert.equal((await once.complete(ask("best:3b"))).text, "42", "a cut answer is asked for once more");
  assert.equal(calls, 2);
});

test("ADR-0416: a server that said it is busy is left to rest, not asked again by every task", async () => {
  const host = new FakeProvider("modelhost", Array.from({ length: 9 }, () => ({ fail: { status: 429, message: "busy", retryAfterMs: 600_000 } })));
  const app = await appWith(new FakeProvider("groq", Array.from({ length: 40 }, () => down)), host);
  for (let i = 0; i < 4; i++) await assert.rejects(app.router.complete(request));
  assert.equal(host.calls.length, 1);
  app.close();
});

test("ADR-0416: only he connects his server: no tool takes its line, whoever asks, and he can take it out again", async () => {
  const { app } = testApp({}, { IMPEX_KEYLESS: "off" }, { fetch: (async () => hostList()) as never });
  const ctx = { signal: AbortSignal.timeout(10_000), now: Date.now, fetch: globalThis.fetch };
  for (const provider of ["modelhost", "ModelHost", " modelhost "]) await assert.rejects(async () => app.tools.get("add_model_key")!.run({ provider, key: LINE }, ctx), /only by himself, on the Models page/);
  assert.equal((await app.addVaultKey("modelhost", LINE)).ok, false);
  const on = () => app.modelProviders().find((p) => p.id === "modelhost")!.on;
  assert.equal(on(), false);
  assert.equal(app.disconnectModelHost().ok, false);
  assert.equal((await app.addKey("modelhost", LINE)).ok, true);
  assert.equal(on(), true);
  assert.deepEqual(app.disconnectModelHost(), { ok: true });
  assert.equal(on(), false);
  assert.equal(storedKeys(app.config.dataDir).MODELHOST_API_KEY, undefined, "and it stays out after a restart");
  await assert.rejects(app.router.complete({ ...request, ownModel: "best:3b" }), /not connected/);
  assert.equal((await app.addKey("modelhost", LINE.replace("203-0-113-9", "203-0-113-10"))).ok, true, "a new server takes its place");
  app.close();
});

test("ADR-0416: the printed line is an address and a password; anything else keeps the server off", () => {
  assert.deepEqual(modelHostOf(` ${LINE}\n`), { baseUrl: "https://203-0-113-9.sslip.io/v1", apiKey: KEY });
  for (const bad of ["", KEY, `http://x.sslip.io:${KEY}`, `127.0.0.1:${KEY}`, `localhost:${KEY}`, `a.sslip.io:short`, `a.sslip.io/x:${KEY}`, `a.sslip.io:${KEY}@evil.com`]) assert.equal(modelHostOf(bad), undefined, bad);
  const on = loadConfig({ MODELHOST_API_KEY: LINE }).freeProviders.find((p) => p.id === "modelhost");
  assert.deepEqual(on, { id: "modelhost", baseUrl: "https://203-0-113-9.sslip.io/v1", apiKey: KEY });
  const off = loadConfig({ MODELHOST_API_KEY: "nonsense-nonsense" });
  assert.equal(off.freeProviders.some((p) => p.id === "modelhost"), false);
  assert.match(JSON.stringify(off), /stays off/);
  assert.equal(DEFAULT_MODEL_ORDER.includes("modelhost"), false, "never in the rotation");
  assert.equal(keepsDataPrivate("modelhost"), true);
  assert.equal(modelTransports({ IMPEX_BROKER_MODELHOST_API_KEY: LINE }).has("modelhost"), false, "never for the public line");
});

const hostList = () => new Response(JSON.stringify({ data: models.map((m) => ({ id: m.name, ...m, installed: true })) }), { status: 200 });
const request = { system: "s", messages: [{ role: "user" as const, text: "hi" }], maxTokens: 10, sessionId: "t" };
async function appWith(groq: FakeProvider, host: FakeProvider) {
  const made = testApp({}, { GROQ_API_KEY: "gsk-000111222333", MODELHOST_API_KEY: LINE, IMPEX_KEYLESS: "off", IMPEX_MAX_WAIT_MIN: "0" }, { fetch: (async () => hostList()) as never, adapters: [groq, host] });
  await made.app.discoverModels();
  return made.app;
}
const down = { fail: { status: 429, message: "over the limit" } };

test("ADR-0416: his own server answers when nobody else can, and is left alone while somebody can", async () => {
  const host = new FakeProvider("modelhost", [{ reply: "from his server" }]);
  let app = await appWith(new FakeProvider("groq", [{ reply: "from groq" }]), host);
  assert.equal((await app.router.complete(request)).text, "from groq");
  assert.equal(host.calls.length, 0);
  assert.equal(app.models().some((m) => m.provider === "modelhost"), false, "not in the rotation");
  app.close();
  const again = new FakeProvider("modelhost", [{ reply: "from his server" }, { reply: "private too" }]);
  app = await appWith(new FakeProvider("groq", Array.from({ length: 40 }, () => down)), again);
  const r = await app.router.complete(request);
  assert.equal(r.text, "from his server");
  assert.equal(again.calls[0]!.model.id, "best:3b", "the kept model, not just any");
  assert.equal((await app.router.complete({ ...request, privateData: true })).text, "private too");
  await assert.rejects(app.router.complete({ ...request, fast: true }), "never for a spoken answer");
  await assert.rejects(app.router.complete({ ...request, onlyProvider: "groq" }), "not when he pinned another provider");
  app.close();
});

test("ADR-0416: his own server is enough: with no other provider at all, and the budget at $0, it answers", async () => {
  const { app } = testApp({}, { MODELHOST_API_KEY: LINE, IMPEX_KEYLESS: "off", IMPEX_DAILY_BUDGET_USD: "0" }, { fetch: (async () => hostList()) as never, adapters: [new FakeProvider("modelhost", [{ reply: "alone" }])] });
  await app.discoverModels();
  assert.equal((await app.router.complete(request)).text, "alone"); // was "Daily budget of $0.00 reached", seen with a real server
  app.close();
});

test("ADR-0416: ask_own_model lists the models, finds one by the words he uses, and asks exactly that one", async () => {
  const host = new FakeProvider("modelhost", [{ reply: "4" }]);
  const app = await appWith(new FakeProvider("groq", []), host);
  const tool = app.tools.get("ask_own_model")!;
  const ctx = { signal: AbortSignal.timeout(10_000), now: Date.now, fetch: globalThis.fetch };
  assert.match(String(await tool.run({}, ctx)), /3 open models on his own server[\s\S]*best:3b: useful, uses tools, 2 GB/);
  assert.match(String(await tool.run({ model: "old 1b", question: "2+2?" }, ctx)), /^old:1b says:\n4$/);
  assert.equal(host.calls[0]!.model.id, "old:1b");
  await assert.rejects(async () => tool.run({ model: "1b", question: "x" }, ctx), /Several models fit/);
  await assert.rejects(async () => tool.run({ model: "gpt-9", question: "x" }, ctx), /No model on the server fits/);
  app.close();
  const none = ownModelTools({ on: () => false, list: async () => [], ask: async () => "" })[0]!;
  await assert.rejects(async () => none.run({}, ctx), /docs\/model-host\.md/);
  const list = catalog.models.flatMap((m) => hostModel({ ...m, id: m.name }));
  assert.equal((findHostModel(list, "qwen3 8b") as { id?: string }).id, "qwen3:8b");
});

test("ADR-0416: a wrong line or a refused password is said plainly on the Models page", async () => {
  const { app } = testApp({}, {}, { fetch: (async (_u: string, init?: RequestInit) => (new Headers(init?.headers).get("authorization") === `Bearer ${KEY}` ? hostList() : new Response("{}", { status: 401 }))) as never });
  assert.match(JSON.stringify(await app.addKey("modelhost", "sk-something-else")), /not the line the setup command printed/);
  assert.match(JSON.stringify(await app.addKey("modelhost", `203-0-113-9.sslip.io:${"x".repeat(64)}`)), /refused that key/);
  assert.deepEqual(await app.addKey("modelhost", LINE), { ok: true, models: ["best:3b"] });
  app.close();
});

test("ADR-0416: the list holds 100 or more tested models, each with a licence that allows business work, and they fit the free server", () => {
  const names = catalog.models.map((m) => m.name.toLowerCase());
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length >= 100, String(names.length));
  for (const m of catalog.models) {
    assert.match(m.license, /^(Apache-2\.0|MIT)$/, m.name);
    assert.ok(m.sizeGB > 0 && m.sizeGB <= 9, `${m.name}: ${m.sizeGB} GB beside 12 GB of memory`);
    assert.match(m.verdict, /^(useful|answers)$/, m.name);
    assert.ok(eligibleModel("modelhost", m.name) && !freeProvider("modelhost")!.avoid.test(m.name) || !m.keep, m.name);
  }
  const kept = catalog.models.filter((m) => m.keep);
  assert.ok(kept.length >= 1 && kept.length <= 3 && kept.every((m) => m.verdict === "useful" && m.tools), "the ones IMPEX asks by itself passed every task");
});

test("ADR-0416: the test of a model judges by code: right answers, not nice words", async () => {
  assert.equal(verdictOf(["sum", "read", "sort", "tool"], true), "useful");
  assert.equal(verdictOf(["sum", "read", "sort"], true), "answers");
  assert.equal(verdictOf(["sum", "tool"], true), "weak");
  assert.equal(verdictOf([], false), "failed");
  const call = { reply: "", toolCalls: [{ id: "1", name: "save_order", input: { product: "garden chairs", quantity: 3 } }] };
  const good = await probeOwnModel(new FakeProvider("ollama", [{ reply: "<think>17 and 25</think>42" }, { reply: "4471" }, { reply: "Unhappy." }, call]), "m");
  assert.equal(good.verdict, "useful");
  const poor = await probeOwnModel(new FakeProvider("ollama", [{ reply: "142" }, { reply: "4471 for $250" }, { reply: "happy or unhappy: happy" }, { reply: "Saved 3 garden chairs!" }]), "m");
  assert.deepEqual(poor.passed, []);
});

/** `oci` as a small program: it answers from a table and writes down what it was asked to make. */
function oracle(o: { arm?: boolean; disk?: number; full?: number; refuse?: string; broken?: string; lost?: boolean; there?: boolean; rules?: number; unattended?: boolean; paid?: boolean; a1?: number; copies?: number; assigned?: boolean; a2?: boolean; ruled?: boolean; stuck?: boolean; again?: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-oci-"));
  const server = { id: "ocid1.instance.micro", "display-name": "main", "lifecycle-state": "RUNNING", shape: "VM.Standard.E2.1.Micro", "compartment-id": "ocid1.tenancy", "availability-domain": "AD-1" };
  const arm = { id: "ocid1.instance.arm", "display-name": "other", "lifecycle-state": "STOPPED", shape: "VM.Standard.A1.Flex", "shape-config": { ocpus: 1, "memory-in-gbs": 6 } };
  const made = { ...arm, id: "ocid1.instance.new", "display-name": "impex-models", "lifecycle-state": "PROVISIONING" };
  const data = (d: unknown) => JSON.stringify({ data: d });
  const table: Array<[string, string]> = [
    ["iam region-subscription list", data([{ "is-home-region": false, "region-name": "us-x-1" }, { "is-home-region": true, "region-name": "us-home-1" }])],
    ["iam compartment list", ""], // Oracle's program prints nothing at all for an empty list
    ["iam availability-domain list", data([{ name: "AD-1" }, { name: "AD-2" }])],
    ["bv volume list", ""],
    ["compute instance list-vnics", data([{ "subnet-id": "ocid1.subnet", "public-ip": "203.0.113.9" }])],
    ["network subnet get", data({ "vcn-id": "ocid1.vcn" })], ["network nsg list", data([])], ["network nsg create", data({ id: "ocid1.nsg" })], ["network nsg rules list", o.rules ? data(Array(o.rules).fill({})) : ""], ["network nsg rules add", "{}"],
    ["compute image list", data([{ id: "ocid1.image" }])],
    ["limits value list", data([{ name: "standard-a1-core-count", value: o.a1 ?? 2 }, { name: "standard-e2-1-micro-count", value: 2 }, { name: "gpu-a10-count", value: 0 }, { name: "standard-e4-core-count", value: o.paid ? 6 : 0 }, ...["AD-1", "AD-2"].map((z) => ({ name: "standard-a2-core-count", "scope-type": "AD", "availability-domain": z, value: o.a2 ? 8 : 0 }))])],
    ["limits quota list", o.ruled ? data([{ id: "ocid1.quota" }]) : ""],
    ["os bucket list", ""], ["os bucket create", "{}"], ["iam dynamic-group list", o.again ? data([{ id: "ocid1.group" }]) : ""], ["iam dynamic-group create", "{}"], ["iam dynamic-group update", "{}"], ["iam policy list", o.again ? data([{ id: "ocid1.rights" }]) : ""],
    ["compute boot-volume-attachment list", data([{ "lifecycle-state": "ATTACHED", "boot-volume-id": "ocid1.bootvolume.micro" }])],
    ["get-volume-backup-policy-asset-assignment", o.assigned ? data([{ id: "a" }]) : ""],
    ["bv boot-volume-backup list", data([...Array(o.copies ?? 0).fill({ "lifecycle-state": "AVAILABLE" }), { "lifecycle-state": "TERMINATED" }])], ["bv backup list", ""],
    ["bv volume-backup-policy list", ""], ["bv volume-backup-policy create", data({ id: "ocid1.policy" })], ["bv volume-backup-policy-assignment create", "{}"],
  ];
  const cases = table.map(([k, v]) => `  *"${k}"*) printf '%s' '${v}';;`).join("\n");
  fs.writeFileSync(path.join(dir, "oci"), `#!/bin/bash
echo "$*" >> "${dir}/asked"
case "$* " in
  *"${o.broken ?? "no such call"}"*) echo '{"status": 429, "code": "TooManyRequests"}' >&2; exit 1;;
  *"compute instance list "*) if [ -f "${dir}/lost" ]; then printf '%s' '${data([server, made])}'; else printf '%s' '${data([server, ...(o.arm ? [arm] : []), ...(o.there ? [made] : [])])}'; fi;;
  *"bv boot-volume list"*"AD-1"*) printf '%s' '${data([{ "lifecycle-state": "AVAILABLE", "size-in-gbs": o.disk ?? 47 }])}';;
  *"bv boot-volume list"*) ;;
  *"compute instance launch"*)
    n=$(cat "${dir}/n" 2>/dev/null || echo 0); echo $((n+1)) > "${dir}/n"
    if [ -n "${o.refuse ?? ""}" ]; then echo '${o.refuse ?? ""}' >&2; exit 1; fi
    if [ -n "${o.lost ? "yes" : ""}" ]; then touch "${dir}/lost"; echo 'The request timed out' >&2; exit 1; fi
    if [ "$n" -lt ${o.full ?? 0} ]; then echo '{"status": 500, "message": "Out of host capacity."}' >&2; exit 1; fi
    for a in "$@"; do [ "$last" = --user-data-file ] && cp "$a" "${dir}/start.sh"; last="$a"; done
    printf '%s' '${data({ id: "ocid1.instance.new" })}';;
  *"limits quota create"*|*"limits quota update"*) [ -n "${o.stuck ? "yes" : ""}" ] || touch "${dir}/locked"; echo '{}';;
  *"resource-availability get"*"--limit-name standard-a2-core-count --availability-domain AD-"*) if [ -f "${dir}/locked" ]; then printf '%s' '${data({ available: 0, used: 0, "effective-quota-value": 0 })}'; else printf '%s' '${data({ available: 8, used: 0, "effective-quota-value": null })}'; fi;;
  *"os object put"*|*"iam policy create"*|*"iam policy update"*) for a in "$@"; do a="\${a#file://}"; case "$a" in */job.json) cp "$a" "${dir}/job";; */policy.json) cp "$a" "${dir}/policy";; esac; done; echo '{}';;
${cases}
  *) echo "not expected: $*" >&2; exit 9;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "ssh-keygen"), '#!/bin/bash\n# As the real Cloud Shell did on 2026-12-27.\n[[ "$*" != *ed25519* ]] || { echo "ED25519 keys are not allowed in FIPS mode" >&2; exit 255; }\nwhile [ $# -gt 1 ]; do shift; done; echo key > "$1"; echo pub > "$1.pub"\n', { mode: 0o755 });
  if (o.there) fs.writeFileSync(path.join(dir, ".impex-models-key"), `${KEY}\n`);
  const run = spawnSync("bash", [path.resolve("deploy/model-host/create.sh"), ...(o.unattended ? ["--unattended"] : [])], { encoding: "utf8", timeout: 60_000, env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, OCI_TENANCY: "ocid1.tenancy", MODEL_HOST_PAUSE: "0", MODEL_HOST_TRIES: "3" } });
  const asked = fs.readFileSync(path.join(dir, "asked"), "utf8").split("\n");
  const start = fs.existsSync(path.join(dir, "start.sh")) ? fs.readFileSync(path.join(dir, "start.sh"), "utf8") : "";
  const left = (name: string) => (fs.existsSync(path.join(dir, name)) ? JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) : undefined);
  const job = left("job"), policy = left("policy") as string[] | undefined;
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...run, job, policy, launches: asked.filter((l) => l.includes("instance launch")), changes: asked.filter((l) => / (create|add|launch|put|update|delete|terminate)\b/.test(l)), start };
}
const bash = process.platform !== "win32" && spawnSync("jq", ["--version"]).status === 0 && spawnSync("openssl", ["version"]).status === 0;

test("ADR-0416: create.sh asks for exactly the free server, again while Oracle is full, and prints the line IMPEX takes", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const r = oracle({ full: 3 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.launches.length, 4, "three times full, then one server, and no second one");
  assert.match(r.launches[3]!, /--region us-home-1 .*VM\.Standard\.A1\.Flex --shape-config \{"ocpus":2,"memoryInGBs":12\}.*--boot-volume-size-in-gbs 150 .*--nsg-ids \["ocid1\.nsg"\]/);
  const line = r.stdout.trim().split("\n").at(-1)!;
  const host = modelHostOf(line);
  assert.equal(host?.baseUrl, "https://203-0-113-9.sslip.io/v1");
  assert.ok(r.start.includes(host!.apiKey), "the server gets the same password");
});

test("ADR-0416: create.sh makes nothing when it would go above what is free, or when Oracle says no", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  for (const [why, o, said] of [["an Arm server is there", { arm: true }, /in use already/], ["the disk is used up", { disk: 160 }, /only 40 GB/]] as const) {
    const r = oracle(o);
    assert.equal(r.status, 1, why);
    assert.match(r.stderr, said, why);
    assert.deepEqual(r.changes, [], why);
  }
  assert.match(oracle({ disk: 100 }).launches[0]!, /--boot-volume-size-in-gbs 100 /, "only what is left of the 200 GB");
  const no = oracle({ refuse: '{"status": 400, "message": "LimitExceeded"}' });
  assert.equal(no.status, 1);
  assert.equal(no.launches.length, 1, "a real refusal is not asked again");
  assert.match(no.stderr, /LimitExceeded[\s\S]*No server was made/);
});

test("ADR-0416: create.sh stops when Oracle does not answer a question about what is used, whichever it is", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  for (const broken of ["iam compartment list", "iam availability-domain list", "compute instance list ", "bv volume list", "bv boot-volume list", "network nsg rules list"]) {
    const r = oracle({ broken });
    assert.equal(r.status, 1, broken);
    assert.deepEqual(r.launches, [], broken);
    assert.match(r.stderr, /did not answer/, broken);
  }
});

test("ADR-0416: create.sh finds the server of a launch that only seemed to fail, or of a run that was cut off, and makes no second one", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const lost = oracle({ lost: true });
  assert.equal(lost.status, 0, lost.stderr);
  assert.equal(lost.launches.length, 1);
  assert.ok(modelHostOf(lost.stdout.trim().split("\n").at(-1)!));
  const there = oracle({ there: true });
  assert.equal(there.status, 0, there.stderr);
  assert.deepEqual(there.changes, []);
  assert.equal(there.stdout.trim().split("\n").at(-1), LINE);
  assert.equal(oracle({}).changes.filter((c) => c.includes("rules add")).length, 1);
  assert.equal(oracle({ rules: 2 }).changes.filter((c) => c.includes("rules add")).length, 0);
});

test("ADR-0416: create.sh --unattended makes no server; it lays down the exact free order and lets the running server send only that, for 30 days", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const r = oracle({ unattended: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.launches, []);
  assert.equal(wrongOrder(r.job), undefined);
  assert.deepEqual(r.job.zones, ["AD-1", "AD-2"]);
  assert.deepEqual(r.job.order.createVnicDetails, { subnetId: "ocid1.subnet", assignPublicIp: true, nsgIds: ["ocid1.nsg"] });
  assert.match(Buffer.from(r.job.order.metadata.user_data, "base64").toString(), /^#!\/bin\/bash\nexport MODEL_HOST_KEY='[0-9a-f]{64}'/);
  const days = (Date.parse(r.job.until) - Date.now()) / 86_400_000;
  assert.ok(days > 29 && days <= 30.01, String(days));
  assert.ok(r.changes.some((c) => c.includes("bucket create") && c.includes("NoPublicAccess")));
  assert.ok(r.changes.some((c) => c.includes("dynamic-group create") && c.includes("Any {instance.id = 'ocid1.instance.micro'}")));
  assert.ok(r.policy!.every((p) => p.includes(`request.utc-timestamp before '${r.job.until}'`)), "every right ends by itself");
  assert.deepEqual(r.policy!.map((p) => /-ask to (.*?) in tenancy/.exec(p)?.[1]), ["read objects", "read instances", "read instance-images", "read app-catalog-listing", "read vcns", "read subnets", "read vnics", "read network-security-groups", "manage instance-family", "use virtual-network-family", "{INSTANCE_CREATE, INSTANCE_IMAGE_READ, VNIC_CREATE, VNIC_ATTACH, SUBNET_ATTACH, NETWORK_SECURITY_GROUP_LIST_MEMBERS, NETWORK_SECURITY_GROUP_LIST_SECURITY_RULES, NETWORK_SECURITY_GROUP_UPDATE_MEMBERS, VNIC_ASSOCIATE_NETWORK_SECURITY_GROUP}"]);
  assert.ok(r.policy!.every((p) => !/ (use|manage) /.test(p) || p.includes("where all {request.operation = 'LaunchInstance', ")), "a wide right holds for the one call that makes a server, so nothing can be changed or deleted");
  assert.doesNotMatch(r.stdout + r.stderr, /[0-9a-f]{64}/, "the password is not shown");
});

test("E-2187: the same line pasted again puts the new rights in the place of the old ones", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const r = oracle({ unattended: true, again: true });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.changes.some((c) => c.includes("iam policy update --policy-id ocid1.rights") && c.includes("--force")));
  assert.ok(!r.changes.some((c) => /iam (policy|dynamic-group) create/.test(c)));
  assert.ok(r.policy!.some((p) => p.includes("read app-catalog-listing in tenancy")));
});

test("ADR-0416: create.sh --unattended gives no right in an account that may have servers that cost money, or when Oracle does not say", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const paid = oracle({ unattended: true, paid: true });
  assert.equal(paid.status, 1);
  assert.match(paid.stderr, /standard-e4-core-count/);
  const unsure = oracle({ unattended: true, broken: "limits value list" });
  assert.equal(unsure.status, 1);
  const cores = oracle({ unattended: true, a1: 80 });
  assert.match(cores.stderr, /standard-a1-core-count=80/);
  for (const r of [paid, unsure, cores]) assert.ok(!r.changes.some((c) => /bucket|object|policy|dynamic-group/.test(c)), "nothing was made for it");
  assert.equal(oracle({ unattended: true, there: true }).stdout.trim().split("\n").at(-1), LINE, "the same line prints the last line once the server is there");
});

test("E-2186: create.sh --unattended locks the paid A2 kind Oracle lists for a free account, and goes on only when Oracle confirms the lock", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const quota = (r: ReturnType<typeof oracle>) => r.changes.filter((c) => c.includes("limits quota"));
  const right = (r: ReturnType<typeof oracle>) => r.changes.some((c) => /bucket|object|iam policy|dynamic-group/.test(c));
  const r = oracle({ unattended: true, a2: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /copies your running server's whole disk[\s\S]*THAT IS ALL/);
  assert.equal(quota(r).length, 1, "locked once, also for the copies' question");
  assert.match(quota(r)[0]!, /quota create .*--name impex-free-only .*\["set compute-core quota standard-a2-core-count to 0 in tenancy"\]/);
  assert.ok(r.changes.findIndex((c) => c.includes("limits quota")) < r.changes.findIndex((c) => c.includes("dynamic-group")), "first the lock, then the right to ask");
  assert.match(quota(oracle({ unattended: true, a2: true, ruled: true }))[0]!, /quota update --quota-id ocid1\.quota/);
  for (const [o, why] of [[{ stuck: true }, /does not confirm it yet/], [{ broken: "resource-availability get" }, /standard-a2-core-count/], [{ broken: "limits quota create" }, /standard-a2-core-count/], [{ broken: "limits quota list" }, /standard-a2-core-count/], [{ paid: true }, /standard-a2-core-count standard-e4-core-count/], [{ a1: 16 }, /standard-a1-core-count=16/]] as const) {
    const no = oracle({ unattended: true, a2: true, ...o });
    assert.equal(no.status, 1, JSON.stringify(o));
    assert.match(no.stderr, why);
    assert.ok(!right(no), `no right was given: ${JSON.stringify(o)}`);
  }
  for (const o of [{ paid: true }, { a1: 16 }]) assert.deepEqual(quota(oracle({ unattended: true, a2: true, ...o })), [], "a paying account is left alone");
  assert.deepEqual(quota(oracle({ unattended: true })), []);
  assert.deepEqual(quota(oracle({ a2: true })), [], "the way with the open page gives no right, so it locks nothing");
});

test("ADR-0416: create.sh --unattended lets Oracle copy the running server's disk, never more than the 5 free copies, and nothing else waits for it", { skip: bash ? false : "needs bash, jq and openssl" }, () => {
  const of = (r: ReturnType<typeof oracle>) => r.changes.filter((c) => c.includes("volume-backup"));
  const done = oracle({ unattended: true, copies: 1 });
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /copies your running server's whole disk/);
  assert.match(of(done)[1]!, /assignment create --asset-id ocid1\.bootvolume\.micro --policy-id ocid1\.policy/);
  const plan = JSON.parse(/--schedules (\[.*\])/.exec(of(done)[0]!)![1]!) as Array<{ period: string; retentionSeconds: number }>;
  const every: Record<string, number> = { ONE_DAY: 86_400, ONE_WEEK: 604_800 };
  assert.ok(plan.reduce((n, x) => n + Math.floor(x.retentionSeconds / every[x.period]!) + 1, 0) + 1 <= 5, "with one copy of his own still inside the 5");
  for (const [o, why] of [[{ copies: 2 }, /2 of the 5/], [{ assigned: true }, /set up already/]] as const) {
    const r = oracle({ unattended: true, ...o });
    assert.deepEqual(of(r), []);
    assert.match(r.stdout, why);
  }
  for (const broken of ["boot-volume-attachment list", "asset-assignment", "bv boot-volume-backup list", "bv backup list", "bv volume-backup-policy list", "bv volume-backup-policy create"]) {
    const r = oracle({ unattended: true, broken });
    assert.equal(r.status, 0, broken);
    assert.ok(!r.changes.some((c) => c.includes("assignment create")), broken);
    assert.match(r.stdout, /could not be set up this time[\s\S]*THAT IS ALL/, broken);
  }
  assert.equal(of(oracle({ unattended: true, there: true })).length, 2, "also when the line is pasted the second time");
  assert.deepEqual(of(oracle({ unattended: true, there: true, paid: true })), []);
  assert.deepEqual(of(oracle({})), []);
});

const memory = () => { let v: Kept = {}; return { get: () => v, set: (n: Kept) => { v = n; } }; };
/** Oracle and the machine's own page as one small program: it checks every signature with the key it was told, like the real one. */
async function stubOracle(o: { job?: unknown; arms?: () => unknown[] | number; launch?: (n: number) => { status: number; body: unknown } }) {
  const cert = fs.mkdtempSync(path.join(os.tmpdir(), "impex-cert-"));
  spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${cert}/k`, "-out", `${cert}/c`, "-days", "2", "-subj", "/CN=ocid1.instance.micro/OU=opc-tenant:ocid1.tenancy.oc1..t"]);
  const pem = fs.readFileSync(`${cert}/c`, "utf8"), key = fs.readFileSync(`${cert}/k`, "utf8");
  fs.rmSync(cert, { recursive: true, force: true });
  let sessionKey = "";
  const launches: Array<{ body: Record<string, any>; mark: string }> = [], bad: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const url = req.url!, say = (status: number, b: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(typeof b === "string" ? b : JSON.stringify(b)); };
    if (url.startsWith("/opc/")) {
      if (req.headers.authorization !== "Bearer Oracle") return say(403, "");
      if (url.endsWith("regionInfo")) return say(200, { regionIdentifier: "us-home-1" });
      return say(200, url.endsWith("key.pem") ? key : pem);
    }
    const a = Object.fromEntries([...req.headers.authorization!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    const text = a.headers!.split(" ").map((h) => `${h}: ${h === "(request-target)" ? `${req.method!.toLowerCase()} ${url}` : req.headers[h]}`).join("\n");
    const pub = url === "/v1/x509" ? new X509Certificate(pem).publicKey : createPublicKey(sessionKey);
    if (!createVerify("RSA-SHA256").update(text).verify(pub, a.signature!, "base64")) { bad.push(url); return say(401, { code: "NotAuthenticated" }); }
    if (body && req.headers["x-content-sha256"] !== createHash("sha256").update(body).digest("base64")) bad.push(`${url} body`);
    if (url === "/v1/x509") {
      sessionKey = `-----BEGIN PUBLIC KEY-----\n${JSON.parse(body).publicKey}\n-----END PUBLIC KEY-----`;
      return say(200, { token: `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1200 })).toString("base64url")}.s` });
    }
    if (url === "/n") return say(200, '"space"');
    if (url === "/n/space/b/impex-models/o/job.json") return o.job ? say(200, o.job) : say(404, { code: "BucketNotFound" });
    if (req.method === "GET" && url.startsWith("/20160918/instances?")) { const r = o.arms?.() ?? []; return typeof r === "number" ? say(r, { code: "x" }) : say(200, r); }
    if (req.method === "POST" && url === "/20160918/instances") {
      launches.push({ body: JSON.parse(body), mark: String(req.headers["opc-retry-token"]) });
      const r = o.launch?.(launches.length) ?? { status: 200, body: { id: "ocid1.instance.new" } };
      return say(r.status, r.body);
    }
    say(404, { code: "NotFound" });
  });
  const base = await listen(server);
  return { launches, bad, base, close: () => server.close(), ask: (kept = memory()) => asker({ meta: `${base}/opc/v2`, service: () => base, kept }) };
}
const JOB = {
  until: new Date(Date.now() + 86_400_000).toISOString(), zones: ["AD-1", "AD-2"], compartments: ["ocid1.tenancy"],
  order: { compartmentId: "ocid1.tenancy", displayName: "impex-models", shape: "VM.Standard.A1.Flex", shapeConfig: { ocpus: 2, memoryInGBs: 12 }, sourceDetails: { sourceType: "image", imageId: "i", bootVolumeSizeInGBs: 100 } },
};
const FULL = { status: 500, body: { code: "InternalError", message: "Out of host capacity." } };
const noSsl = spawnSync("openssl", ["version"]).status === 0 ? false : "needs openssl";

test("ADR-0416: the server asks Oracle by itself: zone after zone while it is full, and never again once the server is there", { skip: noSsl }, async () => {
  let there: unknown[] = [];
  const s = await stubOracle({ job: JOB, arms: () => there, launch: (n) => (n < 3 ? FULL : { status: 200, body: { id: "new" } }) });
  try {
    const kept = memory(), round = () => run(s.ask(kept).round, 0); // each run is a new program that knows only what was written down
    assert.deepEqual(await round(), { state: "asking", why: "no free server right now" });
    assert.equal(s.launches.length, 2, "one run asks each zone once");
    assert.deepEqual(await round(), { state: "made", id: "new" });
    assert.deepEqual(s.launches.map((l) => l.body.availabilityDomain), ["AD-1", "AD-2", "AD-1"]);
    assert.equal(new Set(s.launches.map((l) => l.mark)).size, 3, "each new try has a mark of its own");
    there = [{ id: "new", displayName: "impex-models", shape: "VM.Standard.A1.Flex", lifecycleState: "PROVISIONING" }];
    assert.deepEqual(await round(), { state: "made", id: "new" });
    there = [];
    assert.equal((await round()).state, "ended", "he took it away: it is not made again");
    assert.equal(s.launches.length, 3);
    assert.deepEqual(s.bad, [], "every call was signed as Oracle checks it");
  } finally { s.close(); }
});

test("ADR-0416: the server that asks makes nothing when it cannot be sure it is free", { skip: noSsl }, async () => {
  const arm = { id: "a", displayName: "other", shape: "VM.Standard.A1.Flex", lifecycleState: "STOPPED" };
  const order = (o: object) => ({ ...JOB, order: { ...JOB.order, ...o } });
  const cases: Array<[string, Parameters<typeof stubOracle>[0], string | RegExp]> = [
    ["no order yet", {}, "waiting"],
    ["another Arm server, even a stopped one", { job: JOB, arms: () => [arm] }, "refused"],
    ["a bigger server", { job: order({ shapeConfig: { ocpus: 4, memoryInGBs: 24 } }) }, "refused"],
    ["another kind of server", { job: order({ shape: "VM.Standard.E4.Flex" }) }, "refused"],
    ["a bigger disk", { job: order({ sourceDetails: { bootVolumeSizeInGBs: 201 } }) }, "refused"],
    ["a faster disk", { job: order({ sourceDetails: { ...JOB.order.sourceDetails, bootVolumeVpusPerGB: 120 } }) }, "refused"],
    ["one more disk", { job: order({ launchVolumeAttachments: [{}] }) }, "refused"],
    ["the time is over", { job: { ...JOB, until: "2026-01-01T00:00Z" } }, "ended"],
    ["Oracle does not list the servers", { job: JOB, arms: () => 500 }, /did not say which servers/],
  ];
  await Promise.all(cases.map(async ([why, o, want]) => {
    const s = await stubOracle(o);
    try {
      const { round } = s.ask();
      if (typeof want === "string") assert.equal((await round()).state, want, why);
      else await assert.rejects(round(), want, why);
      assert.deepEqual(s.launches, [], why);
    } finally { s.close(); }
  }));
});

test("ADR-0416: after an unclear answer the same order goes out with the same mark, so Oracle cannot make two; a real refusal ends it", { skip: noSsl }, async () => {
  const s = await stubOracle({ job: JOB, launch: (n) => (n === 1 ? { status: 503, body: {} } : n === 2 ? { status: 429, body: {} } : { status: 400, body: { code: "LimitExceeded", message: "no" } }) });
  try {
    const kept = memory(), round = () => run(s.ask(kept).round, 0);
    assert.equal((await round()).state, "asking");
    assert.equal((await round()).state, "asking");
    assert.deepEqual(await round(), { state: "refused", why: "Oracle refused (400 LimitExceeded)" });
    assert.equal(new Set(s.launches.map((l) => `${l.mark} ${l.body.availabilityDomain}`)).size, 1);
    assert.equal((await round()).state, "refused");
    assert.equal(s.launches.length, 3, "a real no is not asked again");
  } finally { s.close(); }
});

test("ADR-0416: he hears once that Oracle gave the server, also after a restart, and nothing while it is still asked for or already connected", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ask-")), state = path.join(dir, "state.json"), told = path.join(dir, "told");
  const say = (s: object, connected = false) => { fs.writeFileSync(state, JSON.stringify(s)); return askNews(state, told, connected); };
  assert.equal(askNews(state, told, false), undefined, "no such program here");
  assert.equal(say({ state: "asking", why: "no free server right now" }), undefined);
  assert.equal(say({ state: "made", id: "a" }, true), undefined);
  assert.match(say({ state: "made", id: "a" })!, /gave you the free server[\s\S]*Settings, Models/);
  assert.equal(say({ state: "made", id: "a" }), undefined);
  assert.match(say({ state: "refused", why: "Oracle refused (400 LimitExceeded)" })!, /not asking.*LimitExceeded/);
  const no = (denied: number) => say({ state: "asking", why: "not allowed (404)", denied });
  assert.equal(no(Date.now() - 3_600_000), undefined, "a new permission takes a while to arrive");
  const day = Date.now() - 25 * 3_600_000;
  assert.match(no(day)!, /not allowed \(404\).*permission may be missing/);
  assert.equal(no(day), undefined, "once");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("ADR-0416: a mark of an older order, or one Oracle calls used up, does not hold the next try", { skip: noSsl }, async () => {
  const s = await stubOracle({ job: JOB, launch: (n) => (n === 1 ? { status: 409, body: { code: "InvalidatedRetryToken" } } : n === 2 ? { status: 503, body: {} } : FULL) });
  try {
    const kept = memory();
    await run(s.ask(kept).round, 0); // used up
    await run(s.ask(kept).round, 0); // no clear answer: kept
    kept.set({ ...kept.get(), retry: { ...kept.get().retry!, until: "2026-01-01T00:00Z" } }); // as if it were from an older order
    await run(s.ask(kept).round, 0);
    assert.equal(new Set(s.launches.map((l) => l.mark)).size, s.launches.length);
    assert.ok(s.launches.length >= 3);
  } finally { s.close(); }
});

test("ADR-0416: the program itself, with the very flags of its unit, gets the server; then it asks nobody any more", { skip: noSsl || process.platform === "win32" }, async () => {
  const flags = /^ExecStart=\/usr\/bin\/node (.*) \S+\.mjs$/m.exec(fs.readFileSync("deploy/model-host/impex-model-ask.service", "utf8"))![1]!.split(" ");
  let looks = 0;
  const s = await stubOracle({ job: JOB, arms: () => { looks++; return []; } }), dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-askrun-"));
  const start = () => new Promise<string>((done) => {
    execFile(process.execPath, [...flags, path.resolve("deploy/model-host/ask.mjs")], { env: { STATE_DIRECTORY: dir, MODEL_ASK_META: `${s.base}/opc/v2`, MODEL_ASK_SERVICE: s.base }, timeout: 60_000 }, (e, out) => done(e ? String(e) : out));
  });
  try {
    for (let i = 0; i < 2; i++) assert.deepEqual(JSON.parse(await start()), { state: "made", id: "ocid1.instance.new" });
    assert.equal(s.launches.length, 1);
    assert.equal(looks, 1, "the second start answers from what it wrote down");
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ADR-0416: the program writes down since when Oracle does not allow it, and forgets it when Oracle does", { skip: noSsl }, async () => {
  let launch: { status: number; body: unknown } = { status: 404, body: { code: "NotAuthorizedOrNotFound" } };
  let arms: unknown[] | number = [];
  const o: Parameters<typeof stubOracle>[0] = { job: { ...JOB, zones: ["AD-1"] }, launch: () => launch, arms: () => arms };
  const s = await stubOracle(o);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-denied-"));
  const program = () => new Promise<Record<string, unknown>>((done) => {
    execFile(process.execPath, ["deploy/model-host/ask.mjs"], { env: { PATH: process.env.PATH, STATE_DIRECTORY: dir, MODEL_ASK_META: `${s.base}/opc/v2`, MODEL_ASK_SERVICE: s.base } }, (_e, out) => done(JSON.parse(out)));
  });
  try {
    const first = await program(), second = await program();
    assert.equal(first.why, "not allowed (404)");
    assert.ok(Number(first.denied) > 0);
    assert.equal(second.denied, first.denied, "the first time counts");
    arms = 404;
    assert.deepEqual(await program(), { state: "asking", why: "Oracle did not say which servers are there (404)", denied: first.denied });
    arms = []; launch = FULL;
    assert.deepEqual(await program(), { state: "asking", why: "no free server right now" });
    delete o.job;
    const gone = await program();
    assert.equal(gone.why, "Oracle does not show me the order any more");
    assert.ok(Number(gone.denied) > 0);
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
