// Real sandboxed Node processes (no network: the network checks use a server on 127.0.0.1 that the sandbox must not
// reach). Tests H (permission enforcement) and K (resource enforcement) at the process level.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { NodePermissionBackend, RunLimiter, sandboxArgs } from "../../src/workspace/sandbox.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ws-sbx-"));
const backend = new NodePermissionBackend({ pollMs: 100 });
const never = new AbortController().signal;

function workspace(quotas = {}) {
  return new WorkspaceStore({ root: tmp(), quotas }).forTenant("owner").create({ title: "Sandbox test" });
}

test("the sandbox backend probes itself and reports available", () => {
  assert.equal(backend.status().state, "available", backend.status().reason);
  const args = sandboxArgs({ filesDir: "C:\\w", memoryMb: 64, kind: "node", entry: "a.js" });
  for (const flag of ["--permission", "--no-experimental-sqlite", "--max-old-space-size=64"]) assert.ok(args.includes(flag), flag);
  assert.ok(!args.some((a) => /allow-(child-process|worker|addons|wasi|inspector)/.test(a)), "no escape hatches granted");
});

test("a TypeScript program runs, writes inside its workspace and its output comes back", async () => {
  const ws = workspace();
  ws.write("package.json", '{"type":"module"}');
  ws.write("main.ts", 'import fs from "node:fs";\nconst n: number = 6 * 7;\nfs.writeFileSync("out/answer.txt", String(n), { flag: "w" });\nconsole.log("answer", n);\n');
  ws.write("out/.keep", "");
  const r = await backend.run(ws, { kind: "node", entry: "main.ts" }, never);
  assert.equal(r.ok, true, r.stderr);
  assert.match(r.stdout, /answer 42/);
  assert.equal(ws.read("out/answer.txt").toString(), "42");
  assert.deepEqual(r.changed, ["out/answer.txt"]);
  assert.equal(r.backend, "node-permission");
});

test("Test H: files outside, child processes, workers, sqlite, signals, keys in the environment and the network are all refused", async () => {
  const server = http.createServer((_q, s) => s.end("reached")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as { port: number }).port;
  process.env.IMPEX_TEST_SECRET_KEY = "sk-should-never-be-seen";
  const outside = path.join(tmp(), "outside.txt");
  fs.writeFileSync(outside, "host file");
  try {
    const ws = workspace();
    ws.write("package.json", '{"type":"module"}');
    ws.write("probe.mjs", `
const r = {};
const fs = await import("node:fs");
const tryIt = async (k, f) => { try { await f(); r[k] = "ALLOWED"; } catch (e) { r[k] = e.code || e.cause?.code || e.name; } };
await tryIt("readOutside", () => fs.readFileSync(${JSON.stringify(outside)}));
await tryIt("writeOutside", () => fs.writeFileSync(${JSON.stringify(path.join(path.dirname(outside), "planted.txt"))}, "x"));
await tryIt("listRoot", () => fs.readdirSync("/"));
await tryIt("child", async () => (await import("node:child_process")).execSync("whoami"));
await tryIt("worker", async () => new (await import("node:worker_threads")).Worker("1", { eval: true }));
await tryIt("sqlite", async () => new (await import("node:sqlite")).DatabaseSync("x.db"));
await tryIt("kill", () => process.kill(process.ppid, 0));
await tryIt("fetch", () => fetch("http://127.0.0.1:${port}/", { signal: AbortSignal.timeout(3000) }));
await tryIt("http", async () => { const h = await import("node:http"); await new Promise((ok, bad) => { const q = h.get("http://127.0.0.1:${port}/", ok); q.on("error", bad); }); });
await tryIt("socket", async () => (await import("node:net")).connect(${port}, "127.0.0.1"));
await tryIt("dns", async () => (await import("node:dns")).promises.lookup("localhost"));
await tryIt("listen", async () => (await import("node:net")).createServer().listen(0));
await tryIt("restoreConnect", async () => { const net = await import("node:net"); net.Socket.prototype.connect = () => {}; });
r.secret = Object.values(process.env).some((v) => String(v).includes("sk-should")) ? "LEAKED" : "absent";
console.log(JSON.stringify(r));
`);
    const r = await backend.run(ws, { kind: "node", entry: "probe.mjs" }, never);
    assert.equal(r.exitCode, 0, r.stderr);
    const seen = JSON.parse(r.stdout.trim().split("\n").pop()!) as Record<string, string>;
    for (const [k, v] of Object.entries(seen)) {
      if (k === "secret") assert.equal(v, "absent");
      else if (k === "restoreConnect") assert.equal(v, "TypeError", "the locked socket entry point cannot be replaced");
      else assert.notEqual(v, "ALLOWED", `${k} must be refused (got ${v})`);
    }
    assert.equal(fs.existsSync(path.join(path.dirname(outside), "planted.txt")), false);
  } finally {
    delete process.env.IMPEX_TEST_SECRET_KEY;
    server.close();
  }
});

test("Test K: an endless loop is stopped at its deadline", async () => {
  const ws = workspace();
  ws.write("spin.js", "while (true) {}");
  const r = await backend.run(ws, { kind: "node", entry: "spin.js", limits: { timeoutMs: 1500 } }, never);
  assert.equal(r.stopped, "timeout");
  assert.equal(r.ok, false);
  assert.ok(r.durationMs < 8000, `stopped promptly (${r.durationMs} ms)`);
});

test("Test K: a program that eats memory is stopped at its memory limit", async () => {
  const ws = workspace();
  ws.write("eat.js", "const keep = []; while (true) keep.push(new Array(1e6).fill(Math.random()));");
  const r = await backend.run(ws, { kind: "node", entry: "eat.js", limits: { memoryMb: 64, timeoutMs: 30_000 } }, never);
  assert.equal(r.stopped, "memory", `${r.exitCode} ${r.stderr.slice(-300)}`);
});

test("Test K: a flood of output is cut off at the output limit", async () => {
  const ws = workspace();
  ws.write("flood.js", "for (;;) process.stdout.write('x'.repeat(10000));");
  const r = await backend.run(ws, { kind: "node", entry: "flood.js", limits: { outputBytes: 4096, timeoutMs: 20_000 } }, never);
  assert.equal(r.stopped, "output");
  assert.ok(r.stdout.length <= 20_000);
});

test("Test K: filling the disk past the workspace quota stops the run and puts the files back", async () => {
  const ws = workspace({ workspaceBytes: 512 * 1024 });
  ws.write("keep.txt", "original");
  ws.write("fill.js", "const fs = require('fs'); let i = 0; for (;;) fs.writeFileSync('junk' + (i++) + '.bin', Buffer.alloc(64 * 1024));");
  const r = await backend.run(ws, { kind: "node", entry: "fill.js", limits: { timeoutMs: 20_000 } }, never);
  assert.equal(r.stopped, "disk");
  assert.equal(r.rolledBack, true);
  assert.deepEqual(ws.list().map((f) => f.path), ["fill.js", "keep.txt"]);
  assert.equal(ws.read("keep.txt").toString(), "original");
});

test("cancelling a run kills its process", async () => {
  const ws = workspace();
  ws.write("wait.js", "setInterval(() => {}, 1000);");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 400);
  const r = await backend.run(ws, { kind: "node", entry: "wait.js", limits: { timeoutMs: 30_000 } }, stop.signal);
  assert.equal(r.stopped, "cancelled");
});

test("the test runner runs a workspace's tests and reports failures honestly", async () => {
  const ws = workspace();
  ws.write("package.json", '{"type":"module"}');
  ws.write("math.ts", "export const add = (a: number, b: number): number => a - b;\n");
  ws.write("math.test.ts", 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "./math.ts";\ntest("adds", () => assert.equal(add(2, 3), 5));\n');
  const failing = await backend.run(ws, { kind: "test" }, never);
  assert.equal(failing.ok, false);
  assert.match(failing.stdout, /fail 1/);
  ws.edit("math.ts", "a - b", "a + b");
  const passing = await backend.run(ws, { kind: "test" }, never);
  assert.equal(passing.ok, true, passing.stdout + passing.stderr);
  assert.match(passing.stdout, /pass 1/);
});

test("concurrency: one run per tenant, others wait; another tenant is not blocked", async () => {
  const limiter = new RunLimiter({ global: 2, perTenant: 1, waitMs: 300 });
  const a1 = await limiter.acquire("a");
  await assert.rejects(limiter.acquire("a"), /busy/);
  const b1 = await limiter.acquire("b");
  await assert.rejects(limiter.acquire("c"), /busy/, "global limit");
  a1();
  const a2 = await limiter.acquire("a");
  a2(); b1();
  assert.equal(limiter.stats().running, 0);
});
