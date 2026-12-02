// Universal connect (ADR-0092): API by base address, device-only sign-ins sealed with the vault key, website
// connections that only Michael signs in to, sync with tombstones. No network: every request goes to a stub fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { groupsFor } from "../../src/brain/intent.ts";
import { apiBaseTools, joinApiUrl, probeApi } from "../../src/connections/api.ts";
import { API_CATALOG, findApi } from "../../src/connections/apis.ts";
import { createDeviceStore } from "../../src/connections/device-store.ts";
import { createConnections, type PageState, type SiteBrowser } from "../../src/connections/manager.ts";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { checkTool } from "../../src/governor.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "uconnect-"));
const signal = new AbortController().signal;
const PASS = "a long private test phrase";
const KEY = "sk_test_51abcDEFsecretVALUE";

/** A stub API: answers 200 for the right key, 401 otherwise; records every request. */
function stubApi(goodKey = KEY) {
  const calls: Array<{ url: string; method: string; auth: string | undefined; body?: string }> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    calls.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization") ?? undefined, ...(init?.body ? { body: String(init.body) } : {}) });
    if (headers.get("authorization") !== `Bearer ${goodKey}`) return new Response(JSON.stringify({ error: "Invalid API key provided: " + (headers.get("authorization") ?? "") }), { status: 401 });
    return new Response(JSON.stringify({ ok: true, echo: `key ${goodKey} accepted`, path: new URL(url).pathname }), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

function setup(o: { browser?: SiteBrowser; fetch?: typeof globalThis.fetch; dir?: string; vault?: ReturnType<typeof createSecretVault> } = {}) {
  const dir = o.dir ?? tmp();
  const vault = o.vault ?? createSecretVault(path.join(dir, "vault.json"));
  if (vault.state() === "uninitialized") vault.create(PASS);
  const tools = createToolRegistry([]);
  const logFile = path.join(dir, "log.jsonl");
  const make = () => createConnections({
    file: path.join(dir, "connections.json"), tools, vault, watchMs: 0,
    logger: createLogger({ file: logFile, level: "info", secrets: [] }),
    redirectUri: () => "http://127.0.0.1:7700/oauth/callback", openUrl: () => {},
    fetch: o.fetch ?? stubApi().fetch, ...(o.browser ? { browser: o.browser } : {}),
  });
  return { dir, vault, tools, connections: make(), again: make, logFile };
}

test("vault seal/unseal: device-only ciphertext, unreadable when locked, tampered or under another key", () => {
  const dir = tmp();
  const v = createSecretVault(path.join(dir, "vault.json"));
  v.create(PASS);
  const sealed = v.seal('{"refresh":"r-1"}');
  assert.ok(!sealed.includes("r-1"));
  assert.equal(v.unseal(sealed), '{"refresh":"r-1"}');
  const raw = Buffer.from(sealed, "base64"); raw[raw.length - 1]! ^= 1;
  assert.equal(v.unseal(raw.toString("base64")), undefined, "tampering is detected");
  v.lock();
  assert.equal(v.unseal(sealed), undefined);
  assert.throws(() => v.seal("x"));
  const other = createSecretVault(path.join(tmp(), "vault.json"));
  other.create("another long test phrase");
  assert.equal(other.unseal(sealed), undefined);
});

test("device store: a sign-in is sealed once the vault opens, survives a reload, and in-place edits are saved only through setAuth", () => {
  const dir = tmp();
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create(PASS);
  vault.lock();
  const file = path.join(dir, "connections.device.json");
  const s = createDeviceStore<{ tokens: { refresh: string } }>(file, vault);
  const auth = { tokens: { refresh: "r-1" } };
  s.setAuth("svc", auth);
  assert.deepEqual(s.unsealed(), ["svc"], "saved readable while the vault was locked, and says so");
  auth.tokens.refresh = "changed-in-place";
  assert.equal((s.auth("svc") as { auth: typeof auth }).auth.tokens.refresh, "r-1", "an in-place edit is not stored without a save");
  vault.unlock(PASS);
  assert.equal(s.sealPending(), 1);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /r-1/);
  s.setAuth("svc", { tokens: { refresh: "r-2" } });
  vault.lock();
  const again = createDeviceStore<{ tokens: { refresh: string } }>(file, vault);
  assert.deepEqual(again.auth("svc"), { state: "locked" });
  again.setAuth("svc", { tokens: { refresh: "guess" } });
  vault.unlock(PASS);
  assert.deepEqual(again.auth("svc"), { state: "ready", auth: { tokens: { refresh: "r-2" } } }, "a sealed sign-in is never replaced while it cannot be read");
});

test("joinApiUrl: a request never leaves the API's base address", () => {
  assert.equal(joinApiUrl("https://api.example.com/v2", "/items", { q: "a b" }).href, "https://api.example.com/v2/items?q=a+b");
  for (const bad of ["/../admin", "//evil.example/x", "https://evil.example/", "/x?token=1", "/x#y", "items", "/a\\..\\b", "/%2e%2e/admin"]) {
    assert.throws(() => joinApiUrl("https://api.example.com/v2", bad), Error, bad);
  }
  assert.throws(() => joinApiUrl("http://api.example.com", "/x"), /public HTTPS/);
  assert.throws(() => joinApiUrl("https://127.0.0.1", "/x"), /public HTTPS/);
});

test("API tools: the key goes only to the base address, never appears in a result or an error, and a money API's writes always ask", async () => {
  const api = stubApi();
  const [read, write] = apiBaseTools({ name: "stripe", title: "Stripe", base: "https://api.stripe.com", api: { money: true, probe: "/v1/balance" }, credential: () => ({ header: "authorization", value: `Bearer ${KEY}` }), fetch: api.fetch });
  const out = await read.run({ path: "/v1/customers", query: { limit: "3" } }, { signal, now: Date.now, fetch: api.fetch } as never);
  assert.match(String(out), /HTTP 200/);
  assert.ok(!String(out).includes(KEY), "the key is scrubbed from the response");
  assert.equal(api.calls[0]!.url, "https://api.stripe.com/v1/customers?limit=3");
  const bad = apiBaseTools({ name: "stripe", title: "Stripe", base: "https://api.stripe.com", api: {}, credential: () => ({ header: "authorization", value: "Bearer sk_test_wrongWRONGwrong" }), fetch: api.fetch })[0];
  await assert.rejects(bad.run({ path: "/v1/x" }, { signal, now: Date.now, fetch: api.fetch } as never), (e: Error) => !e.message.includes("sk_test_wrongWRONGwrong") && /401/.test(e.message));
  assert.equal(read.risk, "read_only");
  assert.equal(write.risk, "consequential");
  assert.equal(checkTool(write, new Set(["stripe__write"]), { input: { method: "POST", path: "/v1/refunds" }, autonomy: "full" }).decision, "ask", "money moves only with Michael's yes, at any autonomy");
  assert.deepEqual(await probeApi({ name: "s", title: "S", base: "https://api.stripe.com", api: { probe: "/v1/balance" }, credential: () => ({ header: "authorization", value: "Bearer nope" }), fetch: api.fetch }, signal), { ok: false, status: 401, reason: "rejected" });
});

test("the API catalog: official HTTPS bases with a probe, found by name or address", () => {
  assert.ok(API_CATALOG.length >= 20);
  for (const e of API_CATALOG) {
    assert.match(e.base, /^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/, e.id);
    assert.ok(e.probe.startsWith("/"), e.id);
    assert.doesNotThrow(() => joinApiUrl(e.base, e.probe.split("?")[0]!), e.id);
  }
  assert.equal(findApi("Stripe")?.id, "stripe");
  assert.equal(findApi("https://api.notion.com")?.id, "notion");
  assert.equal(findApi("a service nobody has heard of"), undefined);
});

test("an API key is probed before it is saved: a rejected key is not stored and never written to a file or the log", async () => {
  const { connections, dir, vault, logFile } = setup();
  const entry = findApi("stripe")!;
  const spec = { name: "stripe", url: entry.base, title: entry.title, api: { probe: entry.probe, money: true } };
  const refused = await connections.add({ ...spec, credential: { header: "authorization", value: "Bearer sk_test_wrongWRONGwrong" } });
  assert.equal(refused.status, "error");
  assert.match(refused.error!, /rejected the key \(HTTP 401\)\. Nothing was saved/);
  assert.equal(connections.get("stripe"), undefined);
  assert.equal(vault.list().length, 0);
  const ok = await connections.add({ ...spec, credential: { header: "authorization", value: `Bearer ${KEY}` } });
  assert.equal(ok.status, "connected");
  assert.equal(ok.verified, true, "a real read succeeded");
  assert.equal(ok.route, "api");
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    if (f === "vault.json") continue;
    assert.ok(!text.includes(KEY) && !text.includes("sk_test_wrong"), `no key in ${f}`);
  }
  assert.ok(!fs.readFileSync(logFile, "utf8").includes(KEY));
});

test("a website connection: stored, says sign in while a form shows, connected only after a form was seen and then gone; never on a public page alone", async () => {
  let page: PageState = { host: "shop.example.com", loginForm: false, codeField: false, robotCheck: false };
  const browser: SiteBrowser = { open: async () => page, peek: async () => page };
  const { connections, again } = setup({ browser });
  const first = await connections.add({ name: "shop", url: "https://shop.example.com", browser: true });
  assert.equal(first.status, "configured", "a public page without a form proves nothing");
  assert.equal(first.route, "browser");
  page = { ...page, host: "login.example.com", loginForm: true };
  let v = await connections.reconnect("shop");
  assert.equal(v.status, "sign_in");
  assert.match(v.needs!, /yourself.*never types a password/);
  page = { ...page, codeField: true, loginForm: false };
  v = await connections.check("shop");
  assert.match(v.needs!, /one-time code/);
  page = { host: "shop.example.com", loginForm: false, codeField: false, robotCheck: false };
  v = await connections.check("shop");
  assert.equal(v.status, "connected");
  assert.equal(v.verified, true);
  connections.close();
  const next = again();
  await next.connectAll();
  assert.equal(next.get("shop")?.status, "connected", "the seen sign-in is remembered on this computer");
});

test("a website connection's group also loads the browser tools", async () => {
  const browser: SiteBrowser = { open: async () => ({ host: "acme.example", loginForm: false, codeField: false, robotCheck: false }), peek: async () => ({ host: "", loginForm: false, codeField: false, robotCheck: false }) };
  const { connections, tools } = setup({ browser });
  await connections.add({ name: "acme", url: "https://acme.example", browser: true, keywords: ["acme portal"] });
  const groups = [...tools.groups(), { name: "browser", description: "", tools: [] }];
  assert.deepEqual(groupsFor("check my orders on the acme portal", groups).sort(), ["acme", "browser"]);
});

test("sync: a connection added on one computer appears on the other; a removed one does not come back; sign-ins never travel", async () => {
  const pc = setup();
  const entry = findApi("notion")!;
  await pc.connections.add({ name: "notion", url: entry.base, api: { probe: entry.probe }, credential: { header: "authorization", value: `Bearer ${KEY}` } });
  // The server gets the synced list and the synced vault (same passphrase).
  const server = setup({ dir: tmp() });
  fs.copyFileSync(path.join(pc.dir, "vault.json"), path.join(server.dir, "vault.json"));
  server.vault.reload();
  if (server.vault.state() !== "unlocked") server.vault.unlock(PASS); // the synced vault opens with Michael's passphrase
  fs.copyFileSync(path.join(pc.dir, "connections.json"), path.join(server.dir, "connections.json"));
  await server.connections.refresh();
  assert.equal(server.connections.get("notion")?.status, "connected");
  assert.ok(!fs.existsSync(path.join(server.dir, "connections.device.json")) || !fs.readFileSync(path.join(server.dir, "connections.device.json"), "utf8").includes("notion\": {\"auth"));
  // Removed on the PC: the tombstone travels, the server drops it, and an old copy does not resurrect it.
  const old = fs.readFileSync(path.join(server.dir, "connections.json"), "utf8");
  assert.equal(pc.connections.remove("notion"), true);
  fs.copyFileSync(path.join(pc.dir, "connections.json"), path.join(server.dir, "connections.json"));
  await server.connections.refresh();
  assert.equal(server.connections.get("notion"), undefined);
  assert.match(fs.readFileSync(path.join(server.dir, "connections.json"), "utf8"), /"removed": true/);
  fs.writeFileSync(path.join(server.dir, "connections.json"), old.replace(/"updatedAt": "[^"]+"/, '"updatedAt": "2000-01-01T00:00:00.000Z"'));
  await server.connections.refresh();
  assert.equal(server.connections.get("notion"), undefined, "an older copy does not bring it back");
});

test("a key connection whose key arrives later (vault sync) connects by itself", async () => {
  const pc = setup();
  const entry = findApi("airtable")!;
  await pc.connections.add({ name: "airtable", url: entry.base, api: { probe: entry.probe }, credential: { header: "authorization", value: `Bearer ${KEY}` } });
  const server = setup({ dir: tmp() });
  server.vault.lock();
  fs.rmSync(path.join(server.dir, "vault.json"));
  const fresh = createSecretVault(path.join(server.dir, "vault.json"));
  const s2 = setup({ dir: server.dir, vault: fresh });
  fs.copyFileSync(path.join(pc.dir, "connections.json"), path.join(s2.dir, "connections.json"));
  await s2.connections.refresh();
  const waiting = s2.connections.get("airtable")!;
  assert.equal(waiting.status, "error");
  assert.match(waiting.error!, /not in the vault on this computer yet/);
  fs.copyFileSync(path.join(pc.dir, "vault.json"), path.join(s2.dir, "vault.json"));
  fresh.reload();
  if (fresh.state() !== "unlocked") fresh.unlock(PASS);
  await s2.connections.refresh();
  assert.equal(s2.connections.get("airtable")?.status, "connected");
});

test("connect_service: a service with an official API goes through that API first; the key is entered on the private page, checked, kept in the vault", async (t) => {
  const { testApp } = await import("./helpers.ts");
  const api = stubApi();
  const { app, dataDir } = testApp({}, {}, { fetch: api.fetch });
  t.after(() => app.close());
  app.setLocalUrl("http://127.0.0.1:7700");
  const connect = app.tools.get("connect_service")!;
  assert.equal(checkTool(connect, new Set(), { input: { name: "notion" }, autonomy: "ask" }).decision, "allow", "making a setup link changes nothing");
  const out = await connect.run({ name: "notion" }, { signal, now: Date.now, fetch: api.fetch } as never);
  const text = typeof out === "string" ? out : out.text;
  assert.match(text, /connect Notion through its own API/);
  assert.match(text, /hosted connector is the other way/);
  assert.equal(api.calls.length, 0, "nothing is contacted before Michael enters a key");
  const id = new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("id")!;
  const draft = app.connectionSetup.inspect(id)!;
  assert.equal(draft.keySetup?.label, "Notion integration secret");
  await assert.rejects(app.connectionSetup.submit({ id, key: "wrong key", passphrase: "my private vault phrase" }), /Enter your Notion integration secret/);
  const done = await app.connectionSetup.submit({ id, key: KEY, passphrase: "my private vault phrase" });
  assert.match(done.message!, /Notion is connected: IMPEX read from its API with your key/);
  assert.equal(api.calls.at(-1)!.url, "https://api.notion.com/v1/users/me");
  assert.equal(app.connections.get("notion")?.route, "api");
  assert.ok(app.tools.get("notion__read") && app.tools.get("notion__write"));
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, "connections.json"), "utf8"), new RegExp(KEY));
  const again = await connect.run({ name: "notion" }, { signal, now: Date.now, fetch: api.fetch } as never);
  assert.match(typeof again === "string" ? again : again.text, /Connected Notion through its API/);
});

test("sync of connections.json: newer copy per name wins, tombstones included; a copy that still holds sign-ins is not synced", async () => {
  const { mergeDocs, skipReason } = await import("../../src/cli/sync.ts");
  const local = { version: 1, connections: [{ name: "notion", url: "https://api.notion.com", updatedAt: "2026-12-01T10:00:00.000Z" }] };
  const remote = { version: 1, connections: [{ name: "notion", removed: true, updatedAt: "2026-12-02T10:00:00.000Z" }, { name: "shop", url: "https://shop.example.com", browser: true, updatedAt: "2026-12-01T09:00:00.000Z" }] };
  const merged = mergeDocs(local, remote, "connections", "name") as { connections: Array<{ name: string; removed?: boolean }> };
  assert.deepEqual(merged.connections.map((c) => `${c.name}${c.removed ? ":removed" : ""}`).sort(), ["notion:removed", "shop"]);
  assert.equal(skipReason("connections.json", local, remote), undefined);
  const old = { connections: [{ name: "linear", url: "https://mcp.linear.app/mcp", auth: { tokens: { refreshToken: "r" } } }] };
  assert.match(skipReason("connections.json", local, old)!, /older IMPEX still holds sign-ins/);
  assert.equal(skipReason("memory.json", old, old), undefined);
});
