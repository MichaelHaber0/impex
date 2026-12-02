// Stage 4b: a key-based connector through two restarts and a lock, with honest status at every step (ADR-0086,
// stage 4a connector fixes). Secrets never reach disk outside the vault, the log or stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { testApp } from "./helpers.ts";

const SECRET = "mock-mcp-token-4b";
const PASS = "my private vault phrase";
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
const sse = (data: unknown) => new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });

/** A hosted MCP server that wants `Bearer <SECRET>`; `revoked` turns the key bad after the fact. */
function server() {
  const state = { revoked: false, calls: 0, toolCalls: 0 };
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    state.calls++;
    if (url !== "https://svc.test/mcp") return json({}, 404);
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    const msg = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { id?: number; method: string };
    if (state.revoked && msg.method === "tools/call") return sse({ jsonrpc: "2.0", id: msg.id, result: { isError: true, content: [{ type: "text", text: "401 Unauthorized: invalid token" }] } });
    if (headers.authorization !== `Bearer ${SECRET}`) return new Response("", { status: 401 });
    if (msg.method === "initialize") return json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, 200, { "mcp-session-id": "s1" });
    if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (msg.method === "tools/list") return sse({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "search", description: "Search", inputSchema: { type: "object", properties: {} } }] } });
    state.toolCalls++;
    return sse({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "found 3 notes" }] } });
  }) as typeof fetch;
  return { fetch: fetchFn, state };
}
const waitFor = async (cond: () => boolean) => { for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); };
const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch };

test("connector and vault through two restarts: honest status, a wrong passphrase changes nothing, no secret outside the vault", async (t) => {
  const srv = server();
  const first = testApp({}, {}, { fetch: srv.fetch });
  first.app.setLocalUrl("http://127.0.0.1:7700");
  const id = new URL(first.app.connectionSetup.request({ name: "notes", url: "https://svc.test/mcp" }).signInUrl!).searchParams.get("id")!;
  await first.app.connectionSetup.submit({ id, key: `Bearer ${SECRET}`, passphrase: PASS });
  assert.equal(first.app.connections.get("notes")!.status, "connected");
  first.app.close();

  for (const round of [1, 2]) {
    const { app, stderr } = testApp({}, { IMPEX_DATA_DIR: first.dataDir }, { fetch: srv.fetch });
    t.after(() => app.close());
    await app.connections.connectAll();
    const waiting = app.connections.get("notes")!;
    assert.equal(waiting.status, "error", `round ${round}: a locked vault is not 'connected'`);
    assert.equal(waiting.waitingForVault, true);
    assert.ok(!waiting.verified);
    assert.equal(app.tools.get("notes__search"), undefined, "no tools offered to the model while the key is unavailable");
    assert.equal(app.vault.state(), "locked");

    assert.throws(() => app.vault.unlock("not the right passphrase!"), /did not unlock/);
    assert.equal(app.vault.state(), "locked");
    assert.equal(app.connections.get("notes")!.status, "error", "a wrong passphrase reconnects nothing");

    app.vault.unlock(PASS);
    await waitFor(() => app.connections.get("notes")?.status === "connected");
    const back = app.connections.get("notes")!;
    assert.equal(back.status, "connected");
    assert.equal(back.waitingForVault, undefined);
    assert.equal(back.verified, false, "only the tool list loaded: not verified yet");
    const tool = app.tools.get("notes__search")!;
    assert.match(String(await tool.run({}, ctx)), /found 3 notes/);
    assert.equal(app.connections.get("notes")!.verified, true, "verified after a real request worked");

    // The key is revoked on the service's side: the next real request shows it.
    srv.state.revoked = true;
    await tool.run({}, ctx).catch(() => {});
    assert.equal(app.connections.get("notes")!.status, "error");
    assert.match(app.connections.get("notes")!.error ?? "", /refused/);
    srv.state.revoked = false;
    await tool.run({}, ctx);
    assert.equal(app.connections.get("notes")!.status, "connected", "it recovers by itself when the service accepts the key again");

    app.vault.lock();
    assert.throws(() => app.vault.list(), /Unlock the vault/);
    assert.equal(stderr.join("").includes(SECRET), false);
    app.close();
  }

  // The key lives only in the sealed vault file.
  for (const name of fs.readdirSync(first.dataDir)) {
    const full = path.join(first.dataDir, name);
    if (!fs.statSync(full).isFile()) continue;
    assert.equal(fs.readFileSync(full, "utf8").includes(SECRET), false, `${name} holds no secret in clear`);
  }
  assert.equal(fs.readFileSync(path.join(first.dataDir, "connections.json"), "utf8").includes(PASS), false);
});
