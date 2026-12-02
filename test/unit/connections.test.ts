import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CATALOG, findInCatalog, searchRegistry } from "../../src/connections/catalog.ts";
import { createConnections, slug } from "../../src/connections/manager.ts";
import { discoverService } from "../../src/connections/discover.ts";
import { startHttpServer } from "../../src/http/server.ts";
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

test("concurrent calls share a replacement MCP session when the server forgets it", async () => {
  const srv = fakeServer({ expireSession: true });
  const client = await McpHttpClient.connect("svc", { url: "https://svc.test/mcp", fetch: srv.fetch, timeoutMs: 5000 });
  const lists = await Promise.all([client.listTools(), client.listTools()]);
  assert.deepEqual(lists.map((list) => list.length), [2, 2]);
  assert.equal(srv.calls.filter((c) => c.body.includes('"initialize"')).length, 2);
});

test("a streamed MCP reply completes even when the server leaves the event stream open", { timeout: 2_000 }, async () => {
  const srv = fakeServer();
  let cancelled = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string };
    if (request.method !== "tools/call") return srv.fetch(input, init);
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"method":"notifications/progress"}\r\n\r\n'));
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: request.id, result: { content: [{ type: "text", text: "done" }] } })}\r\n`));
        controller.enqueue(encoder.encode("\r\n"));
      },
      cancel() { cancelled = true; },
    }), { headers: { "content-type": "text/event-stream" } });
  };
  const client = await McpHttpClient.connect("svc", { url: "https://svc.test/mcp", fetch, timeoutMs: 5000 });
  assert.deepEqual(await client.callTool("create_page", {}, signal), { text: "done", isError: false });
  assert.equal(cancelled, true);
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
  // ADR-0092: the sign-in belongs to this computer: never in the synced list, kept in the device file.
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /refreshToken|accessToken/);
  assert.match(fs.readFileSync(path.join(path.dirname(file), "connections.device.json"), "utf8"), /"refreshToken": "refresh-1"/);
});

test("a connection removed during tool discovery cannot publish stale tools", async () => {
  const srv = fakeServer();
  const discover = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(init?.body).includes('"tools/list"')) {
      discover.resolve();
      await proceed.promise;
    }
    return srv.fetch(input, init);
  };
  const { connections, tools } = manager({ ...srv, fetch });
  const adding = connections.add({ name: "svc", url: "https://svc.test/mcp" });
  await discover.promise;
  assert.equal(connections.remove("svc"), true);
  proceed.resolve();
  await assert.rejects(adding, /removed or replaced/);
  assert.equal(connections.get("svc"), undefined);
  assert.equal(tools.get("svc__search"), undefined);
});

test("an OAuth callback cannot restore a connection removed during code exchange", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const exchanged = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(input) === "https://auth.svc.test/token") {
      exchanged.resolve();
      await proceed.promise;
    }
    return srv.fetch(input, init);
  };
  const { connections, tools, opened } = manager({ ...srv, fetch });
  await connections.add({ name: "svc", url: "https://svc.test/mcp" });
  const finish = connections.finishSignIn(new URL(opened[0]!).searchParams.get("state")!, "good-code");
  await exchanged.promise;
  assert.equal(connections.remove("svc"), true);
  proceed.resolve();
  assert.equal((await finish).ok, false);
  assert.equal(connections.get("svc"), undefined);
  assert.equal(tools.get("svc__search"), undefined);
});

test("a connection with no usable tools reports an error instead of claiming to connect", async () => {
  const { connections } = manager(fakeServer());
  const result = await connections.add({ name: "svc", url: "https://svc.test/mcp", tools: ["missing"] });
  assert.equal(result.status, "error");
  assert.match(result.error ?? "", /no usable tools/);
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

test("known connectors come with a chosen tool list; a big connector offers all tools in bounded groups", async () => {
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
  assert.deepEqual([c.tools, c.hidden, c.groups], [45, 0, ["big", "big-2"]]);
  const picked = await connections.add({ name: "big", url: "https://svc.test/mcp", tools: ["tool_1", "tool_2"] });
  assert.deepEqual([picked.tools, picked.hidden], [2, 0]);
  await assert.rejects(connections.add({ name: "x", url: "http://insecure.test/mcp" }), /https/);
  await assert.rejects(connections.add({ name: "unknown-thing" }), /not a connector IMPEX knows by name/);
});

test("the registry search keeps hosted servers and puts the ones needing no key first", async () => {
  const registry = (async (url: string) => {
    assert.match(url, /registry\.modelcontextprotocol\.io\/v0\.1\/servers\?search=notes&version=latest/);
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
  const { app, gemini } = testApp(
    {
      gemini: [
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
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "connect to my notes service and find my plans", { onlyProvider: "gemini" });
  assert.deepEqual(reply.steps.map((s) => [s.tool, s.ok]), [["connect_service", true], ["load_tools", true], ["notes__search", true]]);
  assert.match(reply.steps[0]!.output, /Connected notes: 2 tools\. Load them with load_tools/);
  // "connect to ..." loads the connection tools up front, and after connecting the new group is on offer
  const first = gemini.calls[0]!.tools!.map((t) => t.name);
  assert.ok(first.includes("connect_service") && first.includes("find_connectors"));
  assert.match(gemini.calls[1]!.tools!.find((t) => t.name === "load_tools")!.description, /notes \(search and write notes\)/);
  assert.ok(gemini.calls[2]!.tools!.some((t) => t.name === "notes__search"));
  assert.match(app.tools.get("list_connections")!.description, /connected/);
  app.close();
});

test("at the default autonomy connecting asks first, and a sign-in is reported as waiting for Michael", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  const { app } = testApp({ gemini: [toolCall("1", "connect_service", { name: "notes", url: "https://svc.test/mcp" }), { reply: "ok" }] }, {}, { fetch: srv.fetch, openUrl: () => {} });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "connect to notes", { onlyProvider: "gemini" });
  assert.equal(reply.steps[0]?.denied, true);
  app.setLocalUrl("http://127.0.0.1:7700");
  const direct = await app.tools.execute({ id: "x", name: "connect_service", input: { name: "notes", url: "https://svc.test/mcp" } }, { signal, now: Date.now, fetch });
  assert.match(direct.text, /needs a sign-in\. Open this one-time sign-in link on any trusted device: https:\/\/auth\.svc\.test/);
  assert.match((await app.tools.execute({ id: "y", name: "list_connections", input: {} }, { signal, now: Date.now, fetch })).text, /notes \(notes\): waiting for Michael to sign in/);
  app.close();
});

test("Google setup shares the exact link, requires IMPEX sign-in, and enables only the granted tools", async (t) => {
  const refreshToken = "mock-google-refresh-token";
  const clientSecret = "mock-google-client-secret";
  const fetchGoogle = (async (url, init) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    const fields = new URLSearchParams(String(init?.body));
    assert.equal(fields.get("code"), "test-code");
    assert.equal(fields.get("client_secret"), clientSecret);
    assert.ok(fields.get("code_verifier"));
    return json({ refresh_token: refreshToken, scope: "https://www.googleapis.com/auth/drive.readonly" });
  }) as typeof fetch;
  const { app, dataDir } = testApp({ gemini: [toolCall("1", "connect_service", { name: "google" }), { reply: "Open the setup page." }] },
    { IMPEX_AUTONOMY: "auto" }, { fetch: fetchGoogle });
  const token = "setup-token".repeat(3);
  const server = await startHttpServer(app, { token, port: 0 });
  t.after(async () => { await server.close(); app.close(); });
  const base = `http://127.0.0.1:${server.port}`;
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "Connect my Google account", { onlyProvider: "gemini" });
  const link = new URL(reply.text.match(/https?:\/\/\S+/)![0]);
  assert.equal(link.pathname, "/connect/setup");
  const id = link.searchParams.get("id");
  const api = `${base}/v1/connect/setup`;
  assert.equal((await fetch(base + link.pathname + link.search)).status, 200);
  assert.equal((await fetch(`${api}?id=${id}`)).status, 401);
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const form = await (await fetch(`${api}?id=${id}`, { headers })).json() as { callback: string };
  const submit = await fetch(api, { method: "POST", headers, body: JSON.stringify({
    id, passphrase: "my private vault phrase", clientId: "impex.apps.googleusercontent.com", clientSecret,
  }) });
  assert.equal(submit.status, 200);
  const auth = new URL(((await submit.json()) as { url: string }).url);
  assert.equal(auth.host, "accounts.google.com");
  assert.equal(auth.searchParams.get("redirect_uri"), form.callback);
  assert.equal(auth.searchParams.get("client_secret"), null);
  const callback = `${base}/oauth/google/callback`;
  assert.equal((await fetch(`${callback}?state=wrong&code=test-code`)).status, 400);
  const good = `${callback}?state=${auth.searchParams.get("state")}&code=test-code`;
  assert.equal((await fetch(good)).status, 200);
  assert.equal((await fetch(good)).status, 400);
  assert.equal((await fetch(`${api}?id=${id}`, { headers })).status, 404);
  assert.ok(app.tools.get("drive_search"));
  assert.equal(app.tools.get("email_search"), undefined);
  assert.equal(app.tools.get("google_calendar_events"), undefined);
  assert.equal(app.connections.get("google")?.status, "connected");
  const encrypted = fs.readFileSync(path.join(dataDir, "vault.json"), "utf8");
  assert.ok(!encrypted.includes(clientSecret) && !encrypted.includes(refreshToken));
  app.vault.lock();
  const unlockLink = app.connectionSetup.request({ name: "google" }).signInUrl!;
  assert.match((await app.connectionSetup.submit({ id: new URL(unlockLink).searchParams.get("id")!, passphrase: "my private vault phrase" })).message!, /is connected/);
  assert.equal(app.connections.remove("google"), true);
  assert.equal(app.tools.get("drive_search"), undefined);
});

test("private MCP setup saves the credential in the vault and sends it only to its fixed endpoint", async (t) => {
  const secret = "mock-mcp-token";
  const srv = fakeServer({ needsToken: secret });
  const fetchMcp = (async (url, init) => {
    assert.equal(url, "https://svc.test/mcp");
    assert.equal(init?.redirect, "error");
    return srv.fetch(url, init);
  }) as typeof fetch;
  const { app, dataDir } = testApp({}, {}, { fetch: fetchMcp });
  t.after(() => app.close());
  app.setLocalUrl("http://127.0.0.1:7700");
  const link = app.connectionSetup.request({ name: "notes", url: "https://svc.test/mcp" }).signInUrl!;
  const id = new URL(link).searchParams.get("id")!;
  const result = await app.connectionSetup.submit({ id, key: `Bearer ${secret}`, passphrase: "my private vault phrase" });
  assert.match(result.message!, /connected with 2 tools/);
  assert.ok(srv.calls.length && srv.calls.every((c) => c.headers.authorization === `Bearer ${secret}`));
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, "connections.json"), "utf8"), new RegExp(secret));
  assert.equal(app.connectionSetup.inspect(id), undefined);
  app.vault.lock();
  assert.match((await app.connections.reconnect("notes")).error!, /Unlock the IMPEX vault/);
  app.vault.unlock("my private vault phrase");
  assert.equal((await app.connections.reconnect("notes")).status, "connected");
  assert.equal(app.connections.remove("notes"), true);
  assert.equal(app.vault.get("connector.notes"), undefined);
});

test("direct API setup registers one fixed HTTPS operation without calling it during setup", async (t) => {
  const secret = "mock-api-key";
  let calls = 0;
  const fetchApi = (async (url, init) => {
    calls++;
    assert.equal(String(url), "https://api.example.test/v1/notes?workspace=personal");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("x-api-key"), secret);
    assert.deepEqual(JSON.parse(String(init?.body)), { title: "Test note" });
    return json({ id: 42, echo: secret }, 201);
  }) as typeof fetch;
  const { app } = testApp({}, {}, { fetch: fetchApi });
  t.after(() => app.close());
  app.setLocalUrl("http://127.0.0.1:7700");
  const link = app.connectionSetup.request({ name: "test-notes" }).signInUrl!;
  const id = new URL(link).searchParams.get("id")!;
  await assert.rejects(app.connectionSetup.submit({ id, endpoint: "https://127.0.0.1/api", apiMethod: "POST" }), /public HTTPS/);
  const setup = await app.connectionSetup.submit({ id, endpoint: "https://api.example.test/v1/notes", apiMethod: "POST",
    header: "X-API-Key", key: secret, passphrase: "my private vault phrase" });
  assert.match(setup.message!, /is ready/);
  assert.equal(app.connections.get("test-notes")?.status, "configured");
  assert.equal(app.connections.get("test-notes")?.evidence, undefined);
  assert.equal(calls, 0);
  const tool = app.tools.get("test-notes__request");
  assert.equal(tool?.risk, "consequential");
  const result = await app.tools.execute({ id: "call", name: "test-notes__request", input: { query: { workspace: "personal" }, body: { title: "Test note" } } }, { signal, now: Date.now, fetch });
  assert.equal(calls, 1);
  assert.equal(app.connections.get("test-notes")?.status, "connected");
  assert.equal(app.connections.get("test-notes")?.evidence?.kind, "operation");
  assert.deepEqual(result, { isError: false, text: 'HTTP 201\n{"id":42,"echo":"[REDACTED]"}' });
});

test("an unfamiliar service name produces a reviewable registry match without contacting it before setup", async (t) => {
  const srv = fakeServer();
  const fetchService = (async (url, init) => {
    if (String(url).startsWith("https://registry.modelcontextprotocol.io/")) {
      assert.equal(new URL(String(url)).searchParams.get("search"), "Example Notes");
      return json({ servers: [
        { server: { name: "com.example/example-notes", title: "Example Notes", remotes: [{ type: "streamable-http", url: "https://svc.test/mcp" }] } },
        { server: { name: "com.local/example-notes", title: "Example Notes", remotes: [{ type: "streamable-http", url: "https://127.0.0.1/mcp" }] } },
      ] });
    }
    return srv.fetch(url, init);
  }) as typeof fetch;
  const { app } = testApp({ gemini: [toolCall("1", "connect_service", { name: "Example Notes" }), { reply: "Review these options." }] }, {}, { fetch: fetchService });
  t.after(() => app.close());
  app.setLocalUrl("http://127.0.0.1:7700");
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "Connect to Example Notes", { onlyProvider: "gemini" });
  const link = new URL(reply.text.match(/https?:\/\/\S+/)![0]);
  const id = link.searchParams.get("id")!;
  assert.deepEqual(app.connectionSetup.inspect(id)?.choices.map((c) => c.url), ["https://svc.test/mcp"]);
  assert.equal(srv.calls.length, 0);
  await assert.rejects(app.connectionSetup.submit({ id, choice: 1 }), /Choose a connector/);
  await app.connectionSetup.submit({ id, choice: 0 });
  assert.equal(app.connections.get("example-notes")?.status, "connected");
  assert.ok(srv.calls.length);
});

test("website setup opens IMPEX's browser only after the user confirms the address", async (t) => {
  const visited: string[] = [];
  const { app } = testApp({}, {}, { browser: {
    endpoint: "http://127.0.0.1:9222", async ensure() {}, async frame() { throw new Error("not needed"); }, close() {},
    async act(action) { if (action.do === "go") visited.push(action.to); },
  } });
  t.after(() => app.close());
  app.setLocalUrl("http://127.0.0.1:7700");
  const link = app.connectionSetup.request({ name: "Website Service", websiteUrl: "https://site.test" }).signInUrl!;
  const id = new URL(link).searchParams.get("id")!;
  assert.equal(app.connectionSetup.inspect(id)?.websiteUrl, "https://site.test");
  assert.deepEqual(visited, []);
  await assert.rejects(app.connectionSetup.submit({ id, browserUrl: "https://127.0.0.1" }), /public HTTPS/);
  const result = await app.connectionSetup.submit({ id, browserUrl: "https://site.test" });
  assert.equal(result.url, "/?open=browser");
  assert.deepEqual(visited, ["https://site.test"]);
});

test("without a hosted match, discovery looks for API documentation and suggests a matching website", async () => {
  const fetchDocs = (async (value) => {
    const url = new URL(String(value));
    if (url.hostname === "registry.modelcontextprotocol.io") return json({ servers: [] });
    assert.equal(url.hostname, "html.duckduckgo.com");
    assert.match(url.searchParams.get("q") ?? "", /Paperbarn.*API.*documentation/);
    return new Response('<a class="result__a" href="https://paperbarn.test/developers">Paperbarn developers</a>');
  }) as typeof fetch;
  assert.deepEqual(await discoverService("Paperbarn", { signal, now: Date.now, fetch: fetchDocs }), {
    choices: [], docs: ["https://paperbarn.test/developers"], websiteUrl: "https://paperbarn.test",
  });
});
test("official provider setup verifies keys before replacing the active connection", async (t) => {
  const token = "test-provider-credential";
  const srv = fakeServer({ needsToken: token });
  const endpoints = new Map([["github", "https://api.githubcopilot.com/mcp/"], ["brevo", "https://mcp.brevo.com/v1/brevo/mcp"]]);
  const contacted: string[] = [];
  const fetchProvider: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.ok([...endpoints.values()].includes(url), url);
    assert.equal(init?.redirect, "error");
    contacted.push(url);
    if (url === endpoints.get("github")) assert.equal(new Headers(init?.headers).get("x-mcp-toolsets"), "all");
    return srv.fetch("https://svc.test/mcp", init);
  };
  const { app, dataDir } = testApp({}, {}, { fetch: fetchProvider });
  t.after(() => app.close());
  const server = await startHttpServer(app, { token: "impex-test-web-token-for-connectors", port: 0 });
  t.after(() => server.close());
  const http = async (route: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${route}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer impex-test-web-token-for-connectors", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() as { connection?: { signInUrl: string }; keySetup?: { label: string }; endpoint?: string; error?: string; reuseKey?: boolean } };
  };
  const draft = async (name: string) => {
    const setup = await http("/v1/manage", { kind: "connection", action: "setup", name });
    return new URL(setup.body.connection!.signInUrl).searchParams.get("id")!;
  };

  const id = await draft("github");
  const info = await http(`/v1/connect/setup?id=${id}`);
  assert.equal(info.body.keySetup?.label, "GitHub personal access token");
  assert.equal(info.body.endpoint, endpoints.get("github"));
  assert.equal((await http("/v1/connect/setup", { id, key: token, endpoint: "https://wrong.test/mcp" })).status, 400);
  assert.equal(contacted.length, 0);
  assert.equal((await http("/v1/connect/setup", { id, key: token, passphrase: "private fixture passphrase" })).status, 200);
  assert.equal(app.connections.get("github")?.status, "connected");

  const githubAgain = await draft("github");
  const failure = await http("/v1/connect/setup", { id: githubAgain, key: "wrong-key" });
  assert.equal(failure.status, 400);
  assert.match(failure.body.error ?? "", /rejected the credential/);
  assert.equal(app.connections.get("github")?.status, "connected");
  assert.equal(app.connections.get("github")?.evidence?.kind, "tool_discovery");
  assert.equal(app.connections.get("github")?.evidence?.credentialPresented, true);
  assert.equal(app.vault.get("connector.github"), undefined);
  assert.ok(app.tools.get("github__search"));

  app.vault.lock();
  const reuse = await http(`/v1/connect/setup?id=${githubAgain}`);
  assert.equal(reuse.body.reuseKey, true);
  assert.equal((await http("/v1/connect/setup", { id: githubAgain, reuseKey: true, passphrase: "private fixture passphrase" })).status, 200);
  assert.equal(app.connections.get("github")?.status, "connected");

  const brevo = await draft("brevo");
  assert.equal((await http("/v1/connect/setup", { id: brevo, key: `Bearer ${token}` })).status, 200);
  assert.equal(app.connections.get("brevo")?.url, endpoints.get("brevo"));
  assert.equal(app.connections.get("brevo")?.tools, 2);
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, "connections.json"), "utf8"), new RegExp(token));
});

test("an expired provider session can refresh even before the advertised token expiry", async () => {
  const srv = fakeServer({ needsToken: "tok" });
  let expired = false;
  const fetchEarlyExpiry: typeof fetch = async (url, init) => {
    if (String(url) === "https://auth.svc.test/token" && String(init?.body).includes("grant_type=refresh_token")) {
      return json({ access_token: "tok-new", expires_in: 3600 });
    }
    if (expired && String(init?.body).includes('"tools/call"')) {
      if (new Headers(init?.headers).get("authorization") !== "Bearer tok-new") return json({}, 401);
      init = { ...init, headers: { ...init?.headers, authorization: "Bearer tok" } };
    }
    return srv.fetch(url, init);
  };
  const { connections, tools, opened } = manager({ ...srv, fetch: fetchEarlyExpiry });
  await connections.add({ name: "svc", url: "https://svc.test/mcp" });
  await connections.finishSignIn(new URL(opened[0]!).searchParams.get("state")!, "good-code");
  expired = true;
  const result = await tools.execute({ id: "search", name: "svc__search", input: {} }, { signal, now: Date.now, fetch });
  assert.equal(result.isError, false);
  assert.equal(connections.get("svc")?.status, "connected");
  assert.equal(opened.length, 1);
  connections.close();
});

test("a new connection whose address is not there (HTTP 410) is reported and not kept (audit B-16)", async () => {
  const gone = (async () => json({ error: "gone" }, 410)) as typeof fetch;
  const dir = tmp();
  const file = path.join(dir, "connections.json");
  const connections = createConnections({ file, tools: createToolRegistry([]), logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }), redirectUri: () => "http://127.0.0.1:7700/oauth/callback", fetch: gone });
  const c = await connections.add({ name: "Spotty", url: "https://api.spotty.test/v1", about: "music" });
  assert.equal(c.status, "error");
  assert.match(c.error ?? "", /HTTP 410[\s\S]*not saved/);
  assert.equal(connections.list().length, 0);
  assert.doesNotMatch(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", /spotty/);
});

// Stage 4 (architecture): honest status, and key-based connectors that come back when the vault opens.
test("a key-based connector that waited for the locked vault reconnects by itself when the vault is unlocked", async (t) => {
  const secret = "mock-mcp-token";
  const srv = fakeServer({ needsToken: secret });
  const first = testApp({}, {}, { fetch: srv.fetch });
  first.app.setLocalUrl("http://127.0.0.1:7700");
  const id = new URL(first.app.connectionSetup.request({ name: "notes", url: "https://svc.test/mcp" }).signInUrl!).searchParams.get("id")!;
  await first.app.connectionSetup.submit({ id, key: `Bearer ${secret}`, passphrase: "my private vault phrase" });
  first.app.close();
  // A restart: the same data folder, the vault locked again.
  const { app, stderr } = testApp({}, { IMPEX_DATA_DIR: first.dataDir }, { fetch: srv.fetch });
  t.after(() => app.close());
  await app.connections.connectAll();
  const waiting = app.connections.get("notes")!;
  assert.equal(waiting.status, "error");
  assert.equal(waiting.waitingForVault, true);
  assert.match(waiting.error!, /Unlock the IMPEX vault/);
  assert.match(fs.readFileSync(path.join(first.dataDir, "log.jsonl"), "utf8"), /connection_waiting_for_vault/);
  app.vault.unlock("my private vault phrase");
  for (let i = 0; i < 200 && app.connections.get("notes")?.status !== "connected"; i++) await new Promise((r) => setTimeout(r, 10));
  const back = app.connections.get("notes")!;
  assert.equal(back.status, "connected");
  assert.equal(back.waitingForVault, undefined);
  assert.equal(back.tools, 2);
  void stderr;
});

test("connected is not called verified until a real request succeeded; a refused request shows as an error", async () => {
  const dir = tmp();
  let refuse = false;
  const srv = fakeServer();
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? init.body : "";
    if (refuse && body.includes('"tools/call"')) {
      const id = (JSON.parse(body) as { id: number }).id;
      return sse({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "401 Unauthorized: invalid token" }] } });
    }
    return srv.fetch(input, init);
  }) as typeof fetch;
  const tools = createToolRegistry([]);
  const conns = createConnections({ file: path.join(dir, "connections.json"), tools, logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }), redirectUri: () => undefined, fetch: fetchFn });
  const added = await conns.add({ name: "svc", url: "https://svc.test/mcp" });
  assert.equal(added.status, "connected");
  assert.equal(added.verified, false); // only the tool list loaded
  const tool = tools.get("svc__search")!;
  await tool.run({}, { signal, now: Date.now, fetch: fetchFn });
  assert.equal(conns.get("svc")!.verified, true);
  refuse = true;
  await tool.run({}, { signal, now: Date.now, fetch: fetchFn }).catch(() => {});
  const refused = conns.get("svc")!;
  assert.equal(refused.status, "error");
  assert.match(refused.error!, /refused the last request/);
  refuse = false;
  await tool.run({}, { signal, now: Date.now, fetch: fetchFn });
  assert.equal(conns.get("svc")!.status, "connected");
  conns.close();
});

test("a catalog connector proves its sign-in with one read-only call at connect time", async () => {
  const dir = tmp();
  const hf = findInCatalog("higgsfield")!;
  const calls: string[] = [];
  let refuse = false;
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? init.body : "";
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    if (String(input) !== hf.url) return json({}, 404);
    const msg = JSON.parse(body) as { id?: number; method: string; params?: { name?: string } };
    if (msg.method === "initialize") return json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, 200, { "mcp-session-id": "s" });
    if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (msg.method === "tools/list") return sse({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "balance", inputSchema: { type: "object", properties: {} } }, { name: "generate_image", inputSchema: { type: "object", properties: {} } }] } });
    calls.push(msg.params?.name ?? "");
    return sse({ jsonrpc: "2.0", id: msg.id, result: refuse ? { isError: true, content: [{ type: "text", text: "Unauthorized" }] } : { content: [{ type: "text", text: "120 credits" }] } });
  }) as typeof fetch;
  const make = () => createConnections({ file: path.join(dir, "connections.json"), tools: createToolRegistry([]), logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }), redirectUri: () => undefined, fetch: fetchFn });
  const conns = make();
  const ok = await conns.add({ name: "higgsfield" });
  assert.deepEqual(calls, ["balance"]);
  assert.equal(ok.status, "connected");
  assert.equal(ok.verified, true);
  conns.close();
  refuse = true;
  const again = make();
  await again.connectAll();
  const bad = again.get("higgsfield")!;
  assert.equal(bad.status, "error");
  assert.match(bad.error!, /refused a real request/);
  again.close();
});
