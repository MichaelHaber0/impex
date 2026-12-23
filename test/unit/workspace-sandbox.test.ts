// Real sandboxed Node processes (no network: the network checks use a server on 127.0.0.1 that the sandbox must not
// reach). Tests H (permission enforcement) and K (resource enforcement) at the process level.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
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

test("E-1760: a test file whose name looks like a switch of Node runs as a test and switches nothing on", async () => {
  let reached = 0;
  const server = net.createServer((s) => { reached += 1; s.on("error", () => {}); s.destroy(); }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as net.AddressInfo).port;
  try {
    const ws = workspace(), passes = (name: string) => `require("node:test").test(${JSON.stringify(name)}, () => new Promise((r) => setTimeout(r, 300)));`;
    // Read as `--require=early/early.test.js`, the name below ran this file before the sandbox had closed its doors, and it kept one open.
    ws.write("node_modules/early/early.test.js", `
const net = require("net"), first = net.connect(9, "127.0.0.1").on("error", () => {});
const TCP = first._handle?.constructor, kept = TCP?.prototype.connect; let Wrap;
if (TCP) TCP.prototype.connect = function (req, ...a) { Wrap = req.constructor; TCP.prototype.connect = kept; return kept.call(this, req, ...a); };
process._tickCallback?.();
setTimeout(() => { if (Wrap) kept.call(new TCP(0), new Wrap(), "127.0.0.1", ${port}); }, 100);
${passes("early")}`);
    const names = { "--require=early/early.test.js": "named like --require", "--throw-deprecation.test.js": "named like --throw-deprecation", "plain.test.js": "plain" };
    for (const [file, name] of Object.entries(names)) ws.write(file, passes(name));
    for (const files of [["--require=early/early.test.js"], undefined, Object.keys(names)]) {
      const r = await backend.run(ws, { kind: "test", ...(files ? { files } : {}) }, never);
      assert.equal(reached, 0, "a file of the project ran before the network was closed, and got out");
      assert.equal(r.ok, true, `${r.stderr}\n${r.stdout}`);
      for (const f of (files ?? Object.keys(names)) as Array<keyof typeof names>) assert.ok(r.stdout.includes(names[f]), `${f} did not run as a test:\n${r.stdout}`);
    }
  } finally { server.close(); }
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

// ---------------------------------------------------------------- E-1437: a way out by name lookups

test("E-1437: no name lookup gets out, however it is imported, whatever the record type, and with a server of its own", async () => {
  // Before: `import { lookup } from "node:dns"` kept the real function, and a Resolver sent any TXT question to any address.
  const ws = workspace();
  ws.write("probe.mjs", `
import * as dns from "node:dns"; import * as promises from "node:dns/promises"; import * as os from "node:os"; import plain from "node:dns";
const seen = {};
const code = (e) => e?.code ?? e?.name ?? "ALLOWED";
const tryIt = async (k, f) => { try { await Promise.race([f(), new Promise((_ok, no) => setTimeout(no, 1500, { code: "ASKED" }))]); seen[k] = "ALLOWED"; } catch (e) { seen[k] = code(e); } };
const ask = (o, k) => () => new Promise((ok, no) => { const r = o[k]("127.0.0.1", ...(k === "lookupService" ? [80] : []), (e) => (e ? no(e) : ok())); r?.then?.(ok, no); });
const all = (o) => Object.getOwnPropertyNames(o).filter((k) => /^(?:lookup|resolve|reverse)/.test(k));
for (const k of new Set([...all(plain), "lookup", "resolve4", "resolveTxt"])) for (const [n, o] of [["dns", dns], ["default dns", plain], ["dns.promises", plain.promises], ["dns/promises", promises.default ?? promises]]) if (o[k]) await tryIt(n + "." + k, ask(o, k));
for (const [n, R] of [["Resolver", plain.Resolver], ["promises.Resolver", plain.promises.Resolver]]) {
  const r = new R();
  await tryIt(n + ".setServers", async () => r.setServers(["127.0.0.1:9"]));
  for (const k of all(R.prototype).concat(all(Object.getPrototypeOf(R.prototype)))) await tryIt(n + "." + k, ask(r, k));
}
await tryIt("setServers", async () => plain.setServers(["127.0.0.1:9"]));
await tryIt("os.userInfo", async () => os.userInfo());
await tryIt("os.networkInterfaces", async () => os.networkInterfaces());
console.log(JSON.stringify(seen));
process.exit(0);
`);
  const r = await backend.run(ws, { kind: "node", entry: "probe.mjs" }, never);
  assert.equal(r.exitCode, 0, r.stderr);
  const seen = JSON.parse(r.stdout.trim().split("\n").pop()!) as Record<string, string>;
  assert.ok(Object.keys(seen).length > 60, JSON.stringify(seen));
  assert.deepEqual(Object.entries(seen).filter(([, v]) => v !== "ERR_ACCESS_DENIED"), []);
});

test("E-1437: the objects behind a socket are closed too, and the sandboxed code cannot signal the process that started it", async () => {
  // Before: a server's own handle connected and sent text over TCP, a datagram handle over UDP, and process._kill reached IMPEX itself.
  const got: string[] = [];
  const tcp = net.createServer((s) => { got.push("tcp"); s.on("error", () => {}); }).listen(0, "127.0.0.1");
  await new Promise((r) => tcp.once("listening", r));
  const udp = dgram.createSocket("udp4").on("message", () => got.push("udp")).bind(0, "127.0.0.1");
  await new Promise((r) => udp.once("listening", r));
  try {
    const ws = workspace();
    ws.write("raw.cjs", `
const net = require("net"), dgram = require("dgram"), dns = require("dns"), seen = {};
const tryIt = (k, f) => { try { f(); seen[k] = "ALLOWED"; } catch (e) { seen[k] = e.code || e.message; } };
const udp = () => { const s = dgram.createSocket("udp4"); return s[Object.getOwnPropertySymbols(s).find((x) => String(x).includes("state"))].handle; };
tryIt("tcp handle", () => { const a = net._createServerHandle("127.0.0.1", 0, 4), b = net._createServerHandle("127.0.0.1", 0, 4); new a.constructor(0).connect(b, "127.0.0.1", ${(tcp.address() as net.AddressInfo).port}); });
tryIt("listen", () => net.createServer()._listen2("127.0.0.1", 0, 4, 1));
tryIt("udp handle", () => udp().send(udp(), [Buffer.from("x")], 1, ${udp.address().port}, "127.0.0.1", false));
tryIt("pipe", () => new process.stdout._handle.constructor(0).connect(udp(), "/tmp/any.sock"));
tryIt("resolver handle", () => new dns.Resolver()._handle.setServers([[4, "127.0.0.1", 9]]));
tryIt("group", () => dgram.createSocket("udp4").addMembership("239.255.77.7"));
tryIt("group handle", () => udp().addMembership("239.255.77.7", undefined));
try { process.report.excludeNetwork = false; } catch { /* it stays out */ }
process.report.writeReport("report.json");
const told = [process.report.getReport(), JSON.parse(require("fs").readFileSync("report.json", "utf8"))].flatMap((r) => r.header.networkInterfaces ?? []);
seen.report = told.length ? "ALLOWED" : "ERR_ACCESS_DENIED"; // the network cards, whichever way a report is made
tryIt("engine flags", () => require("v8").setFlagsFromString("--allow-natives-syntax"));
tryIt("kill", () => process._kill(process.ppid, 0));
tryIt("debug", () => process._debugProcess(process.ppid));
if (process.execve) tryIt("execve", () => process.execve(process.execPath, ["node", "-v"], {}));
setTimeout(() => console.log(JSON.stringify(seen)), 200);
`);
    const r = await backend.run(ws, { kind: "node", entry: "raw.cjs" }, never);
    const seen = JSON.parse(r.stdout.trim().split("\n").pop() ?? "{}") as Record<string, string>;
    assert.ok(Object.keys(seen).length >= 7, r.stdout + r.stderr);
    assert.deepEqual(Object.entries(seen).filter(([, v]) => v !== "ERR_ACCESS_DENIED"), []);
    assert.deepEqual(got, []);
  } finally { tcp.close(); udp.close(); }
});

test("E-1437: looking for a module looks at nothing outside the project, however the path is given", async () => {
  // Before: require.resolve and import() asked the system about any path without a permission check. That tells what is on this
  // computer, and on Windows "\\\\host\\share" is another computer, called by a name the program chose.
  const outside = tmp();
  fs.mkdirSync(path.join(outside, "node_modules", "there"), { recursive: true });
  fs.writeFileSync(path.join(outside, "there.mjs"), "export {}");
  fs.writeFileSync(path.join(outside, "node_modules", "there", "package.json"), '{"name":"there","main":"i.js"}');
  const ws = workspace();
  ws.write("own dir/a b.cjs", 'module.exports = "own file";');
  ws.write("node_modules/own/package.json", '{"name":"own","type":"module","exports":"./i.js"}');
  ws.write("node_modules/own/i.js", 'export default "own package";');
  ws.write("look.mjs", `
import Module, { createRequire } from "node:module"; import vm from "node:vm"; import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url), out = ${JSON.stringify(outside)}, seen = {};
const said = async (f) => { try { await f(); return "found"; } catch (e) { return e.code; } };
const script = (from, name) => new vm.Script("import(" + JSON.stringify(name) + ")", { filename: from, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }).runInThisContext();
for (const n of ["there", "gone"]) seen[n] = [
  await said(() => require.resolve(out + "/" + n + ".mjs")), await said(() => require.resolve(n, { paths: [out] })), await said(() => createRequire(out + "/x.js").resolve(n)),
  await said(() => import(pathToFileURL(out + "/" + n + ".mjs").href)), await said(() => script(pathToFileURL(out + "/x.js").href, n)), await said(() => Module.findPackageJSON(n, pathToFileURL(out + "/x.js"))),
];
const own = [require("./own dir/a b.cjs"), (await import("own")).default, (await import("node:path")).default.sep.length];
console.log(JSON.stringify({ seen, own }));
`);
  const r = await backend.run(ws, { kind: "node", entry: "look.mjs" }, never);
  assert.equal(r.exitCode, 0, r.stderr);
  const { seen, own } = JSON.parse(r.stdout.trim().split("\n").pop()!) as { seen: Record<string, string[]>; own: unknown[] };
  assert.deepEqual(seen.there, seen.gone, "what is there cannot be told from what is not");
  assert.ok(!seen.there!.includes("found"), JSON.stringify(seen));
  assert.deepEqual(own, ["own file", "own package", 1]);
  assert.doesNotMatch(r.stderr, /_stat/);
});

test("E-1437: closing the doors leaves a program its own input and output, read at once or as it comes", async () => {
  const ws = workspace();
  ws.write("sync.cjs", 'const text = require("fs").readFileSync(0, "utf8"); console.log(text.toUpperCase()); console.error("told"); process.emitWarning("careful");\n');
  ws.write("stream.mjs", 'let all = ""; for await (const part of process.stdin) all += part; process.stdout.write(all.toUpperCase());\n');
  const sync = await backend.run(ws, { kind: "node", entry: "sync.cjs", stdin: "typed text" }, never);
  assert.deepEqual([sync.exitCode, sync.stdout.trim()], [0, "TYPED TEXT"], sync.stderr);
  assert.match(sync.stderr, /^told[\s\S]*Warning: careful/);
  const stream = await backend.run(ws, { kind: "node", entry: "stream.mjs", stdin: "typed text" }, never);
  assert.deepEqual([stream.exitCode, stream.stdout], [0, "TYPED TEXT"], stream.stderr);
});

test("E-1437: a sandbox whose doors do not close refuses to run anything", () => {
  const preload = path.join(tmp(), "preload.mjs");
  fs.writeFileSync(preload, "// closes nothing\n");
  const s = new NodePermissionBackend({ preload }).status();
  assert.equal(s.state, "failed");
  assert.match(s.reason, /open: .*connect.*datagram.*resolver/);
});

// ---------------------------------------------------------------- E-1438: tests that start the program they test

test("E-1438: a run that tried to start another program says so, also when the code hid the refusal", async () => {
  // Live: twelve red tests of a command-line program, each only "'' does not match": the test's own catch had taken the reason.
  const ws = workspace();
  ws.write("cli.js", 'console.log("ok");\n');
  ws.write("cli.test.js", `
const { test } = require("node:test"); const assert = require("node:assert"); const { execFileSync } = require("node:child_process");
const run = () => { try { return execFileSync(process.execPath, [__dirname + "/cli.js"], { encoding: "utf8" }); } catch (e) { return e.stdout || ""; } };
test("first", () => assert.match(run(), /ok/)); test("second", () => assert.match(run(), /ok/)); test("third", () => assert.ok(true));
`);
  const r = await backend.run(ws, { kind: "test", files: ["cli.test.js"] }, never);
  assert.equal(r.ok, false);
  assert.match(r.stderr, /\[sandbox\] This code tried to start another program 2 times \(child_process\.execFileSync\)[\s\S]*import the file[\s\S]*workspace_run/i);
  // Code that only imports it, or never starts anything, is not told so.
  ws.write("quiet.mjs", 'import { spawn } from "node:child_process";\nconsole.log(typeof spawn);\n');
  const quiet = await backend.run(ws, { kind: "node", entry: "quiet.mjs" }, never);
  assert.deepEqual([quiet.exitCode, quiet.stdout.trim(), quiet.stderr], [0, "function", ""]);
});

test("E-1573: a program in a folder of the project runs from there, as its README says", async () => {
  // Live: "node cli.js export expenses.csv --file sample-data.json" could only be started from the project's top. It exported
  // 0 expenses there; 22 runs and seven scripts that change the folder themselves went into finding out whether the README is right.
  const ws = workspace();
  ws.write("tracker/cli.js", "const fs = require('fs'); const [from, to] = process.argv.slice(2);\nconst n = fs.existsSync(from) ? JSON.parse(fs.readFileSync(from, 'utf8')).length : 0;\nfs.writeFileSync(to, 'id'); console.log(`Exported ${n} expenses to ${to}`);\n");
  ws.write("tracker/sample.json", "[1,2,3]");
  ws.write("tracker/sample.test.js", "const { test } = require('node:test'); const fs = require('fs');\ntest('reads the sample next to it', () => { if (JSON.parse(fs.readFileSync('sample.json', 'utf8')).length !== 3) throw new Error('no'); });\n");
  ws.write("other.test.js", "require('node:test').test('another program', () => {});\n");
  const top = await backend.run(ws, { kind: "node", entry: "tracker/cli.js", args: ["sample.json", "out.csv"] }, never);
  assert.match(top.stdout, /Exported 0 expenses/, "as before without a folder");
  const there = await backend.run(ws, { kind: "node", cwd: "tracker", entry: "cli.js", args: ["sample.json", "out.csv"] }, never);
  assert.match(there.stdout, /Exported 3 expenses to out\.csv/, there.stderr);
  assert.deepEqual(there.changed, ["tracker/out.csv"], "what changed is named from the project's top");
  // The same file named from the top is not a mistake to be punished.
  assert.match((await backend.run(ws, { kind: "node", cwd: "tracker/", entry: "tracker/cli.js", args: ["sample.json", "out.csv"] }, never)).stdout, /Exported 3/);
  assert.match((await backend.run(ws, { kind: "node", cwd: ".", entry: "tracker/cli.js", args: ["tracker/sample.json", "out.csv"] }, never)).stdout, /Exported 3/);
  // Its tests: those of that folder, also the named ones.
  const tests = await backend.run(ws, { kind: "test", cwd: "tracker" }, never);
  assert.ok(tests.ok, tests.stdout + tests.stderr);
  assert.match(tests.stdout, /reads the sample next to it/);
  assert.doesNotMatch(tests.stdout, /another program/);
  assert.ok((await backend.run(ws, { kind: "test", cwd: "tracker", files: ["sample.test.js"] }, never)).ok);
  assert.equal((await backend.run(ws, { kind: "test", files: ["tracker/sample.test.js"] }, never)).ok, false);
});

test("E-1573: the start folder is one of the project's own", async () => {
  const ws = workspace();
  ws.write("a/main.js", "console.log(process.cwd());\n");
  const out = tmp();
  await assert.rejects(backend.run(ws, { kind: "node", cwd: "../..", entry: "a/main.js" }, never), /cannot go up/);
  await assert.rejects(backend.run(ws, { kind: "node", cwd: out, entry: "a/main.js" }, never), /relative to the workspace/);
  await assert.rejects(backend.run(ws, { kind: "node", cwd: "b", entry: "main.js" }, never), /No folder b in this workspace/);
  await assert.rejects(backend.run(ws, { kind: "node", cwd: "a/main.js", entry: "main.js" }, never), /No folder a\/main\.js in this workspace/);
  if (process.platform !== "win32") {
    fs.symlinkSync(out, path.join(ws.filesDir, "link"));
    await assert.rejects(backend.run(ws, { kind: "node", cwd: "link", entry: "a/main.js" }, never), /Links are not followed/);
  }
});

test("E-1708: when IMPEX is killed, a program it was running ends too, also one that never pauses", { timeout: 60_000 }, async () => {
  const root = tmp(), src = (f: string) => JSON.stringify(new URL(`../../src/workspace/${f}`, import.meta.url).href);
  const impex = spawn(process.execPath, ["--input-type=module", "-e", `
import { NodePermissionBackend } from ${src("sandbox.ts")};
import { WorkspaceStore } from ${src("store.ts")};
const backend = new NodePermissionBackend({ cores: 1 }), store = new WorkspaceStore({ root: ${JSON.stringify(root)} });
for (const [who, rest] of [["waits", "setInterval(() => {}, 1000);"], ["computes", "for (;;);"]]) {
  const ws = store.forTenant(who).create({ title: who });
  ws.write("p.mjs", "import fs from 'node:fs'; fs.writeFileSync('pid', String(process.pid)); " + rest);
  console.log(JSON.stringify([who, ws.filesDir]));
  void backend.run(ws, { kind: "node", entry: "p.mjs", limits: { timeoutMs: 4000 } }, new AbortController().signal);
}`], { stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  impex.stdout.on("data", (d) => { out += d; });
  const until = async (what: string, ms: number, ok: () => boolean) => {
    for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) assert.fail(`not in ${ms} ms: ${what}`);
  };
  const pids = () => out.split("\n").slice(0, -1).map((l) => JSON.parse(l) as [string, string])
    .flatMap(([who, dir]) => { try { return [[who, Number(fs.readFileSync(path.join(dir, "pid"), "utf8"))] as const]; } catch { return []; } }).filter(([, pid]) => pid > 0);
  const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await until("both programs started", 20_000, () => pids().length === 2);
  const left = pids();
  try {
    assert.ok(left.every(([, pid]) => runs(pid)));
    impex.kill("SIGKILL");
    for (const [who, pid] of left) await until(`the program that ${who} ended`, 15_000, () => !runs(pid));
  } finally {
    for (const [, pid] of left) if (runs(pid)) process.kill(pid, "SIGKILL");
  }
});
