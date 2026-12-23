import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpClient } from "../../src/mcp/client.ts";
import { loadMcpConfig } from "../../src/mcp/config.ts";
import { mcpTools } from "../../src/mcp/tools.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const SERVER = path.resolve("test/fixtures/fake-mcp-server.mjs");
const cfg = (env: Record<string, string> = {}) => ({ command: process.execPath, args: [SERVER], env });
const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch };

test("connects, lists tools across pages, calls a tool", async (t) => {
  const client = await McpClient.connect("fake", cfg(), { timeoutMs: 5000 });
  t.after(() => client.close());
  const tools = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name), ["echo", "delete_thing", "fail", "weird", "slow"]);
  assert.deepEqual(await client.callTool("echo", { text: "hi" }, ctx.signal), { text: "echo: hi", isError: false });
  assert.deepEqual(await client.callTool("fail", {}, ctx.signal), { text: "it broke", isError: true });
  await assert.rejects(client.callTool("nope", {}, ctx.signal), /Unknown tool nope/);
});

test("a server that exits during startup fails fast with a clear error", async () => {
  await assert.rejects(McpClient.connect("dead", cfg({ FAKE_MCP_MODE: "crash-on-init" }), { timeoutMs: 5000 }), /dead.*exited/);
});

test("a server that never answers times out", async () => {
  await assert.rejects(McpClient.connect("mute", cfg({ FAKE_MCP_MODE: "silent" }), { timeoutMs: 300 }), /mute.*timed out/);
});

test("a tool call can be cancelled", async (t) => {
  const client = await McpClient.connect("fake", cfg(), { timeoutMs: 5000 });
  t.after(() => client.close());
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 50);
  await assert.rejects(client.callTool("slow", {}, ac.signal), /cancelled/i);
});

test("MCP tools: prefixed names, server schema, risk, allowlist", async (t) => {
  const client = await McpClient.connect("fake", cfg(), { timeoutMs: 5000 });
  t.after(() => client.close());
  const tools = await mcpTools("fake", client, { ...cfg(), allowedTools: ["echo", "delete_thing"] });
  // Annotations are untrusted by default: everything asks unless the config says otherwise.
  assert.deepEqual(tools.map((x) => [x.name, x.risk]), [["fake__echo", "consequential"], ["fake__delete_thing", "consequential"]]);
  assert.ok(tools.every((x) => x.untrustedOutput));
  const trusting = await mcpTools("fake", client, { ...cfg(), allowedTools: ["echo", "delete_thing"], trustAnnotations: true });
  assert.deepEqual(trusting.map((x) => x.risk), ["read_only", "consequential"]);
  const listed = await mcpTools("fake", client, { ...cfg(), allowedTools: ["echo", "delete_thing"], readOnlyTools: ["echo"] });
  assert.deepEqual(listed.map((x) => x.risk), ["read_only", "consequential"]);
  const reversible = await mcpTools("fake", client, { ...cfg(), allowedTools: ["echo", "delete_thing"], readOnlyTools: ["echo"], reversibleTools: ["delete_thing"] });
  assert.deepEqual(reversible.map((x) => x.risk), ["read_only", "reversible"]);

  const reg = createToolRegistry(tools);
  const spec = reg.specs().find((s) => s.name === "fake__echo");
  assert.deepEqual(spec?.inputSchema, { type: "object", properties: { text: { type: "string" } }, required: ["text"] });
  assert.match(spec?.description ?? "", /\[MCP: fake\] Echo text back/);
  assert.deepEqual(await reg.execute({ id: "1", name: "fake__echo", input: { text: "yo" } }, ctx), { text: "echo: yo", isError: false });
  assert.equal((await reg.execute({ id: "2", name: "fake__echo", input: "not an object" }, ctx)).isError, true);

  const forced = await mcpTools("fake", client, { ...cfg(), risk: "reversible" });
  assert.ok(forced.every((x) => x.risk === "reversible"));
});

test("config: missing file is empty; env values expand ${VAR}; invalid config names the problem", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mcpcfg-"));
  assert.deepEqual(loadMcpConfig(path.join(dir, "none.json"), {}), {});
  const good = path.join(dir, "good.json");
  fs.writeFileSync(good, JSON.stringify({ servers: { gh: { command: "npx", args: ["-y", "x"], env: { TOKEN: "${GH}" } } } }));
  assert.deepEqual(loadMcpConfig(good, { GH: "secret" }).gh?.env, { TOKEN: "secret" });
  const bad = path.join(dir, "bad.json");
  fs.writeFileSync(bad, JSON.stringify({ servers: { "bad name!": { command: "" } } }));
  assert.throws(() => loadMcpConfig(bad, {}), /impex\.mcp\.json|bad\.json/);
});

test("connectMcp registers tools from configured servers and reports failures", async (t) => {
  const { connectMcp } = await import("../../src/app.ts");
  const { testApp } = await import("./helpers.ts");
  const { app } = testApp({});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mcpapp-"));
  const file = path.join(dir, "impex.mcp.json");
  fs.writeFileSync(file, JSON.stringify({ servers: {
    fake: { command: process.execPath, args: [SERVER] },
    dead: { command: process.execPath, args: [SERVER], env: { FAKE_MCP_MODE: "crash-on-init" } },
  } }));
  const status = await connectMcp(app, file, { timeoutMs: 5000 });
  t.after(() => app.close());
  assert.deepEqual(status.connected, [{ name: "fake", tools: 4 }]);
  assert.equal(status.failed.length, 1);
  assert.match(status.failed[0]?.error ?? "", /dead/);
  assert.ok(app.tools.specs().some((s) => s.name === "fake__echo"));
});

test("E-1557: a tool server that has not answered yet is closed with IMPEX, and what comes later is closed at once", async () => {
  const { connectMcp } = await import("../../src/app.ts");
  const { testApp } = await import("./helpers.ts");
  const { app } = testApp({});
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-mcplate-")), "impex.mcp.json");
  fs.writeFileSync(file, JSON.stringify({ servers: { slow: { command: process.execPath, args: [SERVER], env: { FAKE_MCP_MODE: "silent" } } } }));
  const began = Date.now();
  const work = connectMcp(app, file, { timeoutMs: 20_000 });
  app.close(); // the start failed elsewhere, or IMPEX was asked to stop
  const status = await work;
  assert.ok(Date.now() - began < 15_000, `it was waited for ${Date.now() - began} ms`);
  assert.match(status.failed[0]?.error ?? "", /slow/);
  let closed = 0;
  app.onClose(() => void (closed += 1));
  assert.equal(closed, 1);
});

test("MCP servers do not inherit IMPEX secrets from the environment", async (t) => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-should-not-leak";
  process.env.IMPEX_API_TOKEN = "token-should-not-leak-0123456789";
  t.after(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.IMPEX_API_TOKEN; });
  const client = await McpClient.connect("fake", cfg({ ALLOWED: "yes" }), { timeoutMs: 5000 });
  t.after(() => client.close());
  const env = JSON.parse((await client.callTool("env", {}, ctx.signal)).text) as Record<string, string>;
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.IMPEX_API_TOKEN, undefined);
  assert.equal(env.ALLOWED, "yes");
  assert.ok(env.PATH || env.Path, "PATH is kept so servers can find their tools");
});

// --- Windows spawning and robustness (review I5 + minors) ---
const ARGS = ["a b", "x&echo INJECTED", 'q"uote', "100%", "C:\dir with space\\"];

test("arguments with spaces, & and quotes reach the server intact (.exe command)", async (t) => {
  const client = await McpClient.connect("fake", { command: "node", args: [SERVER, ...ARGS] }, { timeoutMs: 5000 });
  t.after(() => client.close());
  assert.deepEqual(JSON.parse((await client.callTool("argv", {}, ctx.signal)).text), ARGS);
});

test("arguments reach the server intact through a .cmd shim (like npx)", { skip: process.platform !== "win32" && "Windows only" }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex shim "));
  const shim = path.join(dir, "fake-server.cmd");
  fs.writeFileSync(shim, `@"${process.execPath}" "${SERVER}" %*\r\n`);
  const client = await McpClient.connect("fake", { command: shim, args: ARGS }, { timeoutMs: 5000 });
  t.after(() => client.close());
  assert.deepEqual(JSON.parse((await client.callTool("argv", {}, ctx.signal)).text), ARGS);
});

test("a crashing server's stderr is included in the error", async () => {
  await assert.rejects(McpClient.connect("dead", cfg({ FAKE_MCP_MODE: "crash-on-init" }), { timeoutMs: 5000 }), /Cannot find module 'left-pad'/);
});

test("responses with string ids are matched", async (t) => {
  const client = await McpClient.connect("fake", cfg({ FAKE_MCP_MODE: "string-ids" }), { timeoutMs: 2000 });
  t.after(() => client.close());
  assert.equal((await client.callTool("echo", { text: "s" }, ctx.signal)).text, "echo: s");
});

test("tools with schemas Claude would reject are skipped, with a reason", async (t) => {
  const client = await McpClient.connect("fake", cfg(), { timeoutMs: 5000 });
  t.after(() => client.close());
  const skipped: string[] = [];
  const tools = await mcpTools("fake", client, cfg(), (name, why) => skipped.push(`${name}: ${why}`));
  assert.ok(!tools.some((x) => x.name === "fake__weird"));
  assert.match(skipped.join(), /weird: .*object/);
});

test("a missing ${VAR} is reported by name for that server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mcpcfg-"));
  const f = path.join(dir, "c.json");
  fs.writeFileSync(f, JSON.stringify({ servers: { gh: { command: "npx", env: { TOKEN: "${GITHUB_TOKEN}" } } } }));
  assert.deepEqual(loadMcpConfig(f, {}).gh?.missingEnv, ["GITHUB_TOKEN"]);
});
