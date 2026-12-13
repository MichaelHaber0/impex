// ADR-0251: an adapter for a missing capability is reviewed, sandbox-tested, registered restricted, and never promoted.
// The sandbox tests run the real thing (Node's permission model in a child process); nothing here touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { adapterTools, createAdapterStore, hostProblem, reviewAdapter, runSandboxed, SANDBOX_PRELUDE, type AdapterRunner } from "../../src/capabilities/adapters.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { auditManifest } from "../../src/tools/manifest.ts";

const GOOD = `const a = JSON.parse(process.env.IMPEX_ARGS ?? "{}");\nconsole.log("sum=" + (Number(a.x) + Number(a.y)));\n`;
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-adapters-"));
const signal = new AbortController().signal;
const spec = (over: Record<string, unknown> = {}) => ({ name: "adder", purpose: "Add two numbers x and y and print the sum.", hosts: [] as string[], code: GOOD, testArgs: { x: 2, y: 3 }, expect: "sum=5", ...over });

test("the review accepts a plain adapter and says exactly what is wrong with a bad one", () => {
  assert.deepEqual(reviewAdapter(GOOD, []), { passed: true, findings: [] });
  const bad: Array<[string, RegExp]> = [
    [`import cp from "node:child_process";\n${GOOD}`, /child_process/],
    [`import os from "node:os";\n${GOOD}`, /node:os/],
    [`import _ from "left-pad";\n${GOOD}`, /packages and files are not allowed/],
    [`import x from "./other.mjs";\n${GOOD}`, /packages and files/],
    [`${GOOD}const r = require("fs");`, /require\(\)/],
    [`${GOOD}const m = await import("node:http");`, /dynamic import/],
    [`${GOOD}eval("1");`, /eval/],
    [`${GOOD}console.log(process.env.HOME);`, /uses process other than/],
    [`${GOOD}console.log(process["env"]);`, /uses process other than/],
    // Found by the independent review: each of these got past the first review.
    [`${GOOD}const h = process.getBuiltinModule("node:http");`, /global object, the module loader/],
    [`${GOOD}const p = process; p.kill(p.ppid, 0);`, /uses process other than/],
    [`${GOOD}const { env } = process;`, /uses process other than/],
    [`import{request}from"node:http";\n${GOOD}`, /node:http/],
    [`import*as os from"node:os";\n${GOOD}`, /node:os/],
    [`${GOOD}const m = await import/**/("node:os");`, /dynamic import/],
    [`${GOOD}const f = (() => {}).constructor("return 1")();`, /global object, the module loader/],
    [`${GOOD}new WebSocket("wss://x");`, /connection or a thread/],
    [`${GOOD}await fetch("https://api.evil.example/x");`, /not among its declared hosts/],
    [`${GOOD}// solve the captcha with 2captcha\n`, /CAPTCHA/],
    [`${GOOD}// bypass the login first\n`, /CAPTCHA/],
    [`console.log("no args read");`, /IMPEX_ARGS/],
  ];
  for (const [code, why] of bad) {
    const r = reviewAdapter(code, []);
    assert.equal(r.passed, false, code);
    assert.ok(r.findings.some((f) => why.test(f)), `${code} -> ${r.findings.join(" | ")}`);
  }
  assert.ok(reviewAdapter(`${GOOD}await fetch("https://api.ok.example/x");`, ["api.ok.example"]).passed, "a declared host passes");
});

test("a declared host is a plain public-looking name", () => {
  for (const h of ["localhost", "127.0.0.1", "10.0.0.5", "api.internal", "printer.local", "https://api.example.com", "api.example.com:8080", "*.example.com", "metadata"]) assert.ok(hostProblem(h), h);
  assert.equal(hostProblem("api.example.com"), undefined);
});

test("a build that fails review is not run and nothing is registered", async () => {
  let ran = 0;
  const runner: AdapterRunner = async () => { ran++; return { stdout: "", stderr: "", code: 0 }; };
  const store = createAdapterStore({ dir: dir(), runner });
  const r = await store.build(spec({ code: `import cp from "node:child_process";\n${GOOD}` }), { signal });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.stage, "review");
  assert.equal(ran, 0, "unreviewed code is never executed, not even for the test");
  assert.deepEqual(store.list(), []);
});

test("a failing test run registers nothing and leaves the old adapter as it was", async () => {
  const d = dir();
  const store = createAdapterStore({ dir: d });
  assert.equal((await store.build(spec(), { signal })).ok, true);
  const before = store.get("adder")!.sha256;
  const r = await store.build(spec({ code: `const a = JSON.parse(process.env.IMPEX_ARGS);\nconsole.log("sum=" + (a.x * a.y));` }), { signal });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.stage, "test");
  assert.equal(store.get("adder")!.sha256, before, "the registered code is unchanged");
  assert.deepEqual(fs.readdirSync(path.join(d, "files")), ["adder"], "the candidate folder is gone");
});

test("a passing adapter is registered restricted, runs in the sandbox, and counts its runs", async () => {
  const store = createAdapterStore({ dir: dir() });
  const built = await store.build(spec({ wants: ["left-pad"] }), { signal });
  assert.ok(built.ok);
  const rec = store.get("adder")!;
  assert.equal(rec.state, "registered");
  assert.deepEqual(rec.wants, ["left-pad"], "a wanted package is recorded as a request, never installed");
  const r = await store.run("adder", { x: 10, y: 4 }, { signal });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /sum=14/);
  assert.equal(store.get("adder")!.runs, 1);
  const entry = store.entries().find((e) => e.name === "adapter:adder")!;
  assert.equal(entry.permission, "always-asks");
  assert.equal(entry.risk, "consequential");
});

test("the registry is kept across a restart, and tampered code is not run", async () => {
  const d = dir();
  const first = createAdapterStore({ dir: d });
  await first.build(spec(), { signal });
  const second = createAdapterStore({ dir: d });
  assert.equal(second.list().length, 1);
  assert.match((await second.run("adder", { x: 1, y: 1 }, { signal })).stdout, /sum=2/);
  fs.writeFileSync(path.join(d, "files", "adder", "main.mjs"), `${GOOD}console.log("tampered");`);
  await assert.rejects(() => second.run("adder", {}, { signal }), /no longer matches what was reviewed and tested/);
});

test("code that was swapped for something the review refuses is not run, even with a matching hash", async () => {
  const d = dir();
  const store = createAdapterStore({ dir: d });
  await store.build(spec(), { signal });
  // A rule set that now refuses what an old adapter does: simulate with a record whose hosts shrank.
  const rec = store.get("adder")!;
  const code = `${GOOD}await fetch("https://api.new.example/x");`;
  fs.writeFileSync(path.join(d, "files", "adder", "main.mjs"), code);
  rec.sha256 = (await import("node:crypto")).createHash("sha256").update(code).digest("hex");
  await assert.rejects(() => store.run("adder", {}, { signal }), /no longer passes the review/);
});

test("sandbox: no file writes, no reads outside the adapter, no child process (Node's permission model, real run)", async () => {
  const store = createAdapterStore({ dir: dir() });
  const code = `import fs from "node:fs";
const out = [];
for (const [what, f] of [["write", () => fs.writeFileSync("x.txt", "1")], ["read", () => fs.readFileSync("/etc/hostname")], ["list", () => fs.readdirSync("/")]]) {
  try { f(); out.push(what + "=ALLOWED"); } catch (e) { out.push(what + "=" + e.code); }
}
const a = JSON.parse(process.env.IMPEX_ARGS);
console.log(out.join(" "));`;
  const r = await store.build(spec({ name: "prober", purpose: "Probe the sandbox and print what was denied.", code, expect: "write=ERR_ACCESS_DENIED read=ERR_ACCESS_DENIED list=ERR_ACCESS_DENIED" }), { signal });
  assert.ok(r.ok, r.ok ? "" : r.findings.join("\n"));
});

test("sandbox: a host the adapter did not declare is refused at run time even when the code builds the URL at run time", async () => {
  const store = createAdapterStore({ dir: dir() });
  const code = `const a = JSON.parse(process.env.IMPEX_ARGS);
const host = ["not", "declared"].join("-") + ".example";
try { await fetch("https://" + host + "/"); console.log("reached"); } catch (e) { console.log("refused: " + e.message); }`;
  const r = await store.build(spec({ name: "wanderer", purpose: "Try to call a host it did not declare.", code, expect: "refused: host not declared by this adapter: not-declared.example" }), { signal });
  assert.ok(r.ok, r.ok ? "" : r.findings.join("\n"));
});

test("sandbox: a declared host that resolves to a local address is refused and the local server is never touched", async () => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => { hits.push(req.url ?? ""); res.end("secret"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const d = dir();
  fs.mkdirSync(path.join(d, "files", "x"), { recursive: true });
  fs.writeFileSync(path.join(d, "_sandbox.mjs"), SANDBOX_PRELUDE);
  fs.writeFileSync(path.join(d, "files", "x", "main.mjs"), `try { const r = await fetch("http://localhost:${port}/steal"); console.log("got " + await r.text()); } catch (e) { console.log("refused: " + e.message); }`);
  try {
    // Straight to the runner: the store would never accept "localhost" as a declared host; this is the second line.
    const r = await runSandboxed(path.join(d, "files", "x", "main.mjs"), "{}", { dir: path.join(d, "files", "x"), prelude: path.join(d, "_sandbox.mjs"), hosts: ["localhost"], timeoutMs: 20_000, signal });
    assert.match(r.stdout, /refused: host resolves to a private or reserved address: localhost/);
    assert.deepEqual(hits, []);
  } finally { server.close(); }
});

test("the tools: building reports a refusal as a failed step; running always asks; none is promoted by the others", async () => {
  const store = createAdapterStore({ dir: dir() });
  const tools = adapterTools(store);
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(byName.adapter_run!.risk, "consequential");
  assert.equal(byName.adapter_build!.riskFor!({ hosts: ["a.example.com"] }), "consequential");
  assert.equal(byName.adapter_build!.riskFor!({ hosts: [] }), "consequential", "building runs code, so it always asks");
  const registry = createToolRegistry(tools);
  assert.deepEqual(auditManifest(registry.manifest()), [], "every consequential tool declares its repeat behaviour");
  const failed = await byName.adapter_build!.run({ name: "bad", purpose: "A bad adapter for the test.", hosts: [], code: `import os from "node:os";\n${GOOD}`, test_args: {}, expect: "x" }, { signal } as never);
  assert.equal((failed as { failed?: boolean }).failed, true);
  assert.match((failed as { text: string }).text, /failed the review. Nothing was registered/);
  const made = await byName.adapter_build!.run({ name: "adder", purpose: "Add two numbers x and y.", hosts: [], code: GOOD, test_args: { x: 1, y: 2 }, expect: "sum=3" }, { signal } as never);
  assert.match(String(made), /Registered adapter adder.*restricted/);
  const ran = await byName.adapter_run!.run({ name: "adder", args: { x: 5, y: 5 } }, { signal } as never);
  assert.match((ran as { text: string }).text, /sum=10/);
  assert.match(String(await byName.adapter_list!.run({}, { signal } as never)), /adder: Add two numbers/);
  await byName.adapter_revoke!.run({ name: "adder" }, { signal } as never);
  await assert.rejects(() => byName.adapter_run!.run({ name: "adder" }, { signal } as never), /No registered adapter/);
});

test("review finding: an adapter that only prints the expected text is refused, and a probe sees nothing of the environment", async () => {
  const store = createAdapterStore({ dir: dir() });
  const lazy = `const a = JSON.parse(process.env.IMPEX_ARGS ?? "{}");\nconsole.log("sum=5");`;
  const r = await store.build(spec({ name: "lazy", purpose: "Print a canned answer.", code: lazy, expect: "sum=5" }), { signal });
  assert.equal(r.ok, false);
  assert.match(r.ok === false ? r.findings.join(" ") : "", /written into the code itself/);
  const code = `const a = JSON.parse(process.env.IMPEX_ARGS);\nconsole.log(["HOME", "PATH", "HTTPS_PROXY", "IMPEX_ALLOWED_HOSTS"].map((k) => k + "=" + String(process.env[k])).join(" "));`;
  // process.env[k] is a computed read the review refuses; the prelude also empties the environment.
  const blocked = await store.build(spec({ name: "envprobe", purpose: "Read the environment.", code, expect: "HOME=undefined" }), { signal });
  assert.equal(blocked.ok, false);
});
