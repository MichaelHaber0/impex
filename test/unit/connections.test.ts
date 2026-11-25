import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CATALOG, findInCatalog, searchRegistry } from "../../src/connections/catalog.ts";
import { createConnections, slug } from "../../src/connections/manager.ts";
import { McpAuthRequired, McpHttpClient, isAllowedRemote, parseEventStream } from "../../src/mcp/http.ts";
import { authorizationUrl, discoverAuth, exchangeCode, pkce, refreshTokens, registerClient } from "../../src/mcp/oauth.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-conn-"));
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
const sse = (data: unknown, headers: Record<string, string> = {}) => new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream", ...headers } });
const signal = new AbortController().signal;

interface Call { url: string; method: string; headers: Record<string, string>; body: string }

/**
 * A hosted MCP server in a function. `needsToken`: answers 401 until the right bearer arrives.
 * It also plays its own OAuth server (metadata, registration, token).
 */
function fakeServer(o: { needsToken?: string; tools?: Array<{ name: string; description?: string }>; expireSession?: boolean } = {}) {
  const calls: Call[] = [];
  let session = 1;
  let refreshes = 0;
  const tools = o.tools ?? [{ name: "search", description: "Search the workspace" }, { name: "create_page", description: "Create a page" }];
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({ url, method: init.method ?? "GET", headers, body });
    if (url === "https://svc.test/.well-known/oauth-protected-resource/mcp") return json({ resource: "https://svc.test/mcp", authorization_servers: ["https://auth.svc.test"], scopes_supported: ["read", "write"] });
    if (url === "https://svc.test/.well-known/oauth-authorization-server") return json({}, 404);
    if (url === "https://auth.svc.test/.well-known/oauth-authorization-server") {
      return json({ authorization_endpoint: "https://auth.svc.test/authorize", token_endpoint: "https://auth.svc.test/token", registration_endpoint: "https://auth.svc.test/register" });
    }
    if (url === "https://auth.svc.test/register") return json({ client_id: "client-123" }, 201);
    if (url === "https://auth.svc.test/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "refresh_token") {
        refreshes++;
        return form.get("refresh_token") === "refresh-1" ? json({ access_token: o.needsToken, expires_in: 3600 }) : json({ error: "invalid_grant" }, 400);
      }
      return form.get("code") === "good-code" && form.get("code_verifier") ? json({ access_token: o.needsToken, refresh_token: "refresh-1", expires_in: 3600 }) : json({ error: "invalid_grant", error_description: "bad code" }, 400);
    }
    if (url.includes("/.well-known/")) return json({}, 404);
    if (url !== "https://svc.test/mcp") return json({}, 404);
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    if (o.needsToken && headers.authorization !== `Bearer ${o.needsToken}`) {
      return new Response("", { status: 401, headers: { "www-authenticate": 'Bearer resource_metadata="https://svc.test/.well-known/oauth-protected-resource/mcp"' } });
    }
    const msg = JSON.parse(body) as { id?: number; method: string; params?: { name?: string; arguments?: unknown } };
    if (msg.method === "initialize") return json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, 200, { "mcp-session-id": `sess-${session}` });
    if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (o.expireSession && headers["mcp-session-id"] === "sess-1") {
      session = 2;
      return json({ error: "no such session" }, 404);
    }
    if (msg.method === "tools/list") return sse({ jsonrpc: "2.0", id: msg.id, result: { tools: tools.map((t) => ({ ...t, inputSchema: { type: "object", properties: {} } })) } });
    if (msg.method === "tools/call") return sse({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `ran ${msg.params?.name} with ${JSON.stringify(msg.params?.arguments)}` }] } });
    return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "no such method" } });
  }) as typeof fetch;
  return { fetch: fetchFn, calls, refreshes: () => refreshes };
}

test("only https reaches a hosted server; http is for this computer", () => {
  assert.equal(isAllowedRemote("https://mcp.notion.com/mcp"), true);
  assert.equal(isAllowedRemote("http://127.0.0.1:9000/mcp"), true);
  assert.equal(isAllowedRemote("http://mcp.notion.com/mcp"), false);
  assert.equal(isAllowedRemote("file:///etc/passwd"), false);
  assert.equal(isAllowedRemote("not a url"), false);
});

test("an event stream is read message by message; junk between them is skipped", () => {
  const text = ': keep-alive\n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0",\ndata: "id":3,"result":{"ok":true}}\n\ndata: not json\n\n';
  const msgs = parseEventStream(text);
  assert.equal(msgs.length, 2);
  assert.deepEqual(msgs[1], { jsonrpc: "2.0", id: 3, result: { ok: true } });
});

test("MCP over HTTP: initialize, keep the session, list tools, call one; JSON and event-stream answers both work", async () => {
  const srv = fakeServer();
  const client = await McpHttpClient.connect("svc", { url: "https://svc.test/mcp", fetch: srv.fetch, timeoutMs: 5000 });
  assert.deepEqual((await client.listTools()).map((t) => t.name), ["search", "create_page"]);
  assert.deepEqual(await client.callTool("search", { q: "plans" }, signal), { text: 'ran search with {"q":"plans"}', isError: false });
  const list = srv.calls.find((c) => c.body.includes('"tools/list"'))!;
  assert.equal(list.headers["mcp-session-id"], "sess-1");
  assert.equal(list.headers["mcp-protocol-version"], "2025-06-18");
  assert.match(list.headers.accept!, /text\/event-stream/);
  client.close();
  assert.equal(srv.calls.at(-1)?.method, "DELETE");
  await assert.rejects(client.listTools(), /disconnected/);
  await assert.rejects(McpHttpClient.connect("x", { url: "http://svc.test/mcp", fetch: srv.fetch, timeoutMs: 5000 }), /https/);
});

test("a server that forgot the session gets a new one and the call is repeated once", async () => {
  const srv = fakeServer({ expireSession: true });
  const client = await McpHttpClient.connect("svc", { url: "https://svc.test/mcp", fetch: srv.fetch, timeoutMs: 5000 });
  assert.equal((await client.listTools()).length, 2);
  assert.equal(srv.calls.filter((c) => c.body.includes('"initialize"')).length, 2);
});

test("a server that wants a sign-in says so with a 401, which names where its sign-in details are", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  await assert.rejects(McpHttpClient.connect("svc", { url: "https://svc.test/mcp", fetch: srv.fetch, timeoutMs: 5000 }), (e: unknown) =>
    e instanceof McpAuthRequired && e.resourceMetadataUrl === "https://svc.test/.well-known/oauth-protected-resource/mcp");
});

test("sign-in: discovery, registration, the page to open, the code exchange and a refresh", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const auth = await discoverAuth("https://svc.test/mcp", srv.fetch);
  assert.deepEqual(auth, { authorizationEndpoint: "https://auth.svc.test/authorize", tokenEndpoint: "https://auth.svc.test/token", registrationEndpoint: "https://auth.svc.test/register", resource: "https://svc.test/mcp", scopes: ["read", "write"] });
  const client = await registerClient(auth, "http://127.0.0.1:7700/oauth/callback", srv.fetch);
  assert.deepEqual(client, { clientId: "client-123" });
  const reg = JSON.parse(srv.calls.find((c) => c.url.endsWith("/register"))!.body) as Record<string, unknown>;
  assert.deepEqual(reg.redirect_uris, ["http://127.0.0.1:7700/oauth/callback"]);
  assert.equal(reg.token_endpoint_auth_method, "none"); // a public client: there is no secret to keep
  const p = pkce();
  assert.notEqual(p.verifier, p.challenge);
  const page = new URL(authorizationUrl(auth, client, { redirectUri: "http://127.0.0.1:7700/oauth/callback", challenge: p.challenge, state: "st" }));
  assert.equal(page.origin + page.pathname, "https://auth.svc.test/authorize");
  assert.deepEqual(
    Object.fromEntries(page.searchParams),
    { response_type: "code", client_id: "client-123", redirect_uri: "http://127.0.0.1:7700/oauth/callback", code_challenge: p.challenge, code_challenge_method: "S256", state: "st", resource: "https://svc.test/mcp", scope: "read write" },
  );
  const tokens = await exchangeCode(auth, client, { code: "good-code", verifier: p.verifier, redirectUri: "http://127.0.0.1:7700/oauth/callback" }, srv.fetch, () => 1000);
  assert.deepEqual(tokens, { accessToken: "tok", refreshToken: "refresh-1", expiresAt: 1000 + 3_600_000 });
  await assert.rejects(exchangeCode(auth, client, { code: "bad", verifier: p.verifier, redirectUri: "x" }, srv.fetch), /Sign-in was not accepted: bad code/);
  const fresh = await refreshTokens(auth, client, "refresh-1", srv.fetch, () => 5000);
  assert.deepEqual(fresh, { accessToken: "tok", refreshToken: "refresh-1", expiresAt: 5000 + 3_600_000 }); // the old refresh token is kept
});

test("a service that does not let apps register themselves is reported in plain words", async () => {
  await assert.rejects(registerClient({ authorizationEndpoint: "https://a.test/a", tokenEndpoint: "https://a.test/t", resource: "https://a.test/mcp" }, "http://127.0.0.1:7700/oauth/callback"), /does not let new apps register themselves/);
  // no metadata anywhere: the old fixed paths on the server's own origin
  const none = (async () => json({}, 404)) as typeof fetch;
  assert.deepEqual(await discoverAuth("https://old.test/mcp", none), { authorizationEndpoint: "https://old.test/authorize", tokenEndpoint: "https://old.test/token", registrationEndpoint: "https://old.test/register", resource: "https://old.test/mcp" });
});

function manager(srv: ReturnType<typeof fakeServer>, o: { redirect?: string | undefined; now?: () => number } = {}) {
  const dir = tmp();
  const tools = createToolRegistry([]);
  const opened: string[] = [];
  const file = path.join(dir, "connections.json");
  const make = () => createConnections({
    file, tools, logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }),
    redirectUri: () => ("redirect" in o ? o.redirect : "http://127.0.0.1:7700/oauth/callback"), openUrl: (u) => void opened.push(u), fetch: srv.fetch,
    ...(o.now ? { now: o.now } : {}),
  });
  return { connections: make(), tools, opened, file, again: make };
}

test("a connection that needs no sign-in connects at once; its tools are an on-demand group", async () => {
  const srv = fakeServer();
  const { connections, tools, file } = manager(srv);
  const c = await connections.add({ name: "My Service", url: "https://svc.test/mcp", about: "search and write pages in the test service" });
  assert.deepEqual([c.name, c.status, c.tools], ["my-service", "connected", 2]);
  assert.deepEqual(tools.groups(), [{ name: "my-service", description: "search and write pages in the test service", tools: ["my-service__search", "my-service__create_page"] }]);
  assert.equal(tools.specsFor(new Set()).length, 0); // nothing in the prompt until a task needs it
  const out = await tools.execute({ id: "1", name: "my-service__search", input: { q: "x" } }, { signal, now: Date.now, fetch });
  assert.equal(out.text, 'ran search with {"q":"x"}');
  assert.equal(tools.get("my-service__create_page")?.risk, "consequential"); // an unknown server's tools ask first
  assert.equal(tools.get("my-service__search")?.untrustedOutput, true);
  assert.match(fs.readFileSync(file, "utf8"), /"url": "https:\/\/svc\.test\/mcp"/);
  assert.equal(connections.remove("my-service"), true);
  assert.equal(tools.groups().length, 0);
  assert.equal(connections.remove("my-service"), false);
  assert.equal(slug("https://mcp.Example.com/v1"), "mcp-example-com-v1");
});

test("a connection that needs a sign-in: IMPEX opens the page, the service sends Michael back, the tools appear", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const { connections, tools, opened, file, again } = manager(srv);
  const c = await connections.add({ name: "svc", url: "https://svc.test/mcp" });
  assert.equal(c.status, "sign_in");
  assert.equal(opened.length, 1);
  const page = new URL(opened[0]!);
  assert.equal(page.searchParams.get("client_id"), "client-123");
  assert.equal(c.signInUrl, opened[0]);
  assert.equal(tools.groups().length, 0);
  assert.deepEqual(await connections.finishSignIn("wrong-state", "good-code"), { ok: false, message: "This sign-in link has expired. Start again from Connections in the IMPEX window." });
  const done = await connections.finishSignIn(page.searchParams.get("state")!, "good-code");
  assert.deepEqual(done, { ok: true, name: "svc", message: "svc is connected (2 tools)." });
  assert.equal(connections.get("svc")?.status, "connected");
  assert.equal(connections.get("svc")?.signInUrl, undefined);
  assert.equal(srv.calls.filter((x) => x.url === "https://svc.test/mcp" && x.method === "POST").at(-1)?.headers.authorization, "Bearer tok");
  assert.equal((await connections.finishSignIn(page.searchParams.get("state")!, "good-code")).ok, false); // a state works once
  // after a restart the stored sign-in is used; nothing opens by itself
  connections.close();
  assert.equal(tools.groups().length, 0);
  const next = again();
  await next.connectAll();
  assert.equal(next.get("svc")?.status, "connected");
  assert.equal(opened.length, 1);
  assert.match(fs.readFileSync(file, "utf8"), /"refreshToken": "refresh-1"/);
});

test("a cancelled sign-in, and one tried without the local web server, are plain errors", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const a = manager(srv);
  await a.connections.add({ name: "svc", url: "https://svc.test/mcp" });
  const state = new URL(a.opened[0]!).searchParams.get("state")!;
  const r = await a.connections.finishSignIn(state, undefined, "access_denied");
  assert.deepEqual([r.ok, r.message], [false, "svc: the sign-in was not completed."]);
  assert.equal(a.connections.get("svc")?.status, "error");
  const b = manager(srv, { redirect: undefined });
  const c = await b.connections.add({ name: "svc", url: "https://svc.test/mcp" });
  assert.equal(c.status, "error");
  assert.match(c.error ?? "", /needs the IMPEX window running/);
  assert.equal(b.opened.length, 0);
});

test("an access token about to expire is refreshed before the call", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  let now = 0;
  const { connections, opened, tools } = manager(srv, { now: () => now });
  await connections.add({ name: "svc", url: "https://svc.test/mcp" });
  await connections.finishSignIn(new URL(opened[0]!).searchParams.get("state")!, "good-code");
  assert.equal(srv.refreshes(), 0);
  now = 3_590_000; // ten seconds before the hour is up
  await tools.execute({ id: "1", name: "svc__search", input: {} }, { signal, now: () => now, fetch });
  assert.equal(srv.refreshes(), 1);
});

test("known connectors come with a chosen tool list; a big unknown server is capped", async () => {
  assert.equal(findInCatalog("Higgsfield")?.url, "https://mcp.higgsfield.ai/mcp");
  assert.equal(findInCatalog("https://mcp.notion.com/mcp/")?.id, "notion");
  assert.equal(findInCatalog("nope"), undefined);
  for (const c of CATALOG) {
    assert.match(c.url, /^https:\/\//);
    for (const t of c.readOnlyTools ?? []) assert.ok(c.tools?.includes(t), `${c.id}: ${t} is read-only but not offered`);
  }
  assert.equal(findInCatalog("stripe")?.tools?.includes("stripe_api_write"), false); // IMPEX is not given the tool that moves money
  const many = fakeServer({ tools: Array.from({ length: 45 }, (_, i) => ({ name: `tool_${i}` })) });
  const { connections } = manager(many);
  const c = await connections.add({ name: "big", url: "https://svc.test/mcp" });
  assert.deepEqual([c.tools, c.hidden], [30, 15]);
  const picked = await connections.add({ name: "big", url: "https://svc.test/mcp", tools: ["tool_1", "tool_2"] });
  assert.deepEqual([picked.tools, picked.hidden], [2, 0]);
  await assert.rejects(connections.add({ name: "x", url: "http://insecure.test/mcp" }), /https/);
  await assert.rejects(connections.add({ name: "unknown-thing" }), /not a connector IMPEX knows by name/);
});

test("the registry search keeps hosted servers and puts the ones needing no key first", async () => {
  const registry = (async (url: string) => {
    assert.match(url, /registry\.modelcontextprotocol\.io\/v0\/servers\?search=notes/);
    return json({
      servers: [
        { server: { name: "a/keyed", description: "Needs a key", remotes: [{ type: "streamable-http", url: "https://keyed.test/mcp", headers: [{ isRequired: true, isSecret: true }] }] } },
        { server: { name: "b/local-only", description: "npm only", packages: [{}] } },
        { server: { name: "c/open", title: "Open Notes", description: "Notes for all", remotes: [{ type: "sse", url: "https://old.test/sse" }, { type: "streamable-http", url: "https://open.test/mcp" }] } },
        { server: { name: "d/template", remotes: [{ type: "streamable-http", url: "https://{tenant}.test/mcp" }] } },
      ],
    });
  }) as typeof fetch;
  const hits = await searchRegistry("notes", registry);
  assert.deepEqual(hits.map((h) => [h.name, h.title, h.url, h.needsKey]), [["c/open", "Open Notes", "https://open.test/mcp", false], ["a/keyed", "keyed", "https://keyed.test/mcp", true]]);
});

const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("IMPEX connects itself: it finds a connector, connects, and can use the new tools in the same task", async () => {
  const srv = fakeServer();
  const { app, anthropic } = testApp(
    {
      anthropic: [
        toolCall("1", "connect_service", { name: "notes", url: "https://svc.test/mcp", about: "search and write notes" }),
        toolCall("2", "load_tools", { group: "notes" }),
        toolCall("3", "notes__search", { q: "plans" }),
        { reply: "Found it." },
      ],
    },
    { IMPEX_AUTONOMY: "auto" },
    { fetch: srv.fetch, openUrl: () => {} },
  );
  app.setLocalUrl("http://127.0.0.1:7700");
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "connect to my notes service and find my plans");
  assert.deepEqual(reply.steps.map((s) => [s.tool, s.ok]), [["connect_service", true], ["load_tools", true], ["notes__search", true]]);
  assert.match(reply.steps[0]!.output, /Connected notes: 2 tools\. Load them with load_tools/);
  // "connect to ..." loads the connection tools up front, and after connecting the new group is on offer
  const first = anthropic.calls[0]!.tools!.map((t) => t.name);
  assert.ok(first.includes("connect_service") && first.includes("find_connectors"));
  assert.match(anthropic.calls[1]!.tools!.find((t) => t.name === "load_tools")!.description, /notes \(search and write notes\)/);
  assert.ok(anthropic.calls[2]!.tools!.some((t) => t.name === "notes__search"));
  assert.match(app.tools.get("list_connections")!.description, /connected/);
  app.close();
});

test("at the default autonomy connecting asks first, and a sign-in is reported as waiting for Michael", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const { app } = testApp({ anthropic: [toolCall("1", "connect_service", { name: "notes", url: "https://svc.test/mcp" }), { reply: "ok" }] }, {}, { fetch: srv.fetch, openUrl: () => {} });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "connect to notes");
  assert.equal(reply.steps[0]?.denied, true);
  app.setLocalUrl("http://127.0.0.1:7700");
  const direct = await app.tools.execute({ id: "x", name: "connect_service", input: { name: "notes", url: "https://svc.test/mcp" } }, { signal, now: Date.now, fetch });
  assert.match(direct.text, /needs a sign-in\. Open this one-time sign-in link on any trusted device: https:\/\/auth\.svc\.test/);
  assert.match((await app.tools.execute({ id: "y", name: "list_connections", input: {} }, { signal, now: Date.now, fetch })).text, /notes \(notes\): waiting for Michael to sign in/);
  app.close();
});
