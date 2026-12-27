// ADR-0416: the owner's own model server. Offline: a stub Ollama behind the real gateway, a stub `oci` before the real
// create.sh. What the models really answered is in docs/evals/own-models-2026-12-27.md; nothing here proves that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createGateway } from "../../deploy/model-host/gateway.mjs";
import { loadConfig } from "../../src/config/index.ts";
import { storedKeys } from "../../src/config/keys.ts";
import { DEFAULT_MODEL_ORDER } from "../../src/config/registry.ts";
import { eligibleModel, freeProvider, keepsDataPrivate, modelHostOf } from "../../src/models/free-providers.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { OllamaProvider } from "../../src/models/providers/ollama.ts";
import { findHostModel, hostModel, ownModelTools } from "../../src/models/own-server.ts";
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
function oracle(o: { arm?: boolean; disk?: number; full?: number; refuse?: string; broken?: string; lost?: boolean; there?: boolean; rules?: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-oci-"));
  const server = { id: "ocid1.instance.micro", "display-name": "main", "lifecycle-state": "RUNNING", shape: "VM.Standard.E2.1.Micro" };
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
${cases}
  *) echo "not expected: $*" >&2; exit 9;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "ssh-keygen"), '#!/bin/bash\n# As the real Cloud Shell did on 2026-12-27.\n[[ "$*" != *ed25519* ]] || { echo "ED25519 keys are not allowed in FIPS mode" >&2; exit 255; }\nwhile [ $# -gt 1 ]; do shift; done; echo key > "$1"; echo pub > "$1.pub"\n', { mode: 0o755 });
  if (o.there) fs.writeFileSync(path.join(dir, ".impex-models-key"), `${KEY}\n`);
  const run = spawnSync("bash", [path.resolve("deploy/model-host/create.sh")], { encoding: "utf8", timeout: 60_000, env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, OCI_TENANCY: "ocid1.tenancy", MODEL_HOST_PAUSE: "0", MODEL_HOST_TRIES: "3" } });
  const asked = fs.readFileSync(path.join(dir, "asked"), "utf8").split("\n");
  const start = fs.existsSync(path.join(dir, "start.sh")) ? fs.readFileSync(path.join(dir, "start.sh"), "utf8") : "";
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...run, launches: asked.filter((l) => l.includes("instance launch")), changes: asked.filter((l) => / (create|add|launch|update|delete|terminate)\b/.test(l)), start };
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
