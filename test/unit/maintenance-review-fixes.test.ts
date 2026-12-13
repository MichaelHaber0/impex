// Review of 47998cb (E-889..): check commands may not carry npm options, and a node check runs read-only inside the product folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner, parseCommand } from "../../src/maintenance/checks.ts";

test("a check command carries no npm option: --prefix, --script-shell, --userconfig are refused", () => {
  for (const c of ["npm run x --prefix=/tmp/other", "npm run x --script-shell=/tmp/sh.sh", "npm run x --userconfig=/tmp/npmrc", "npm run x -- --prefix=/tmp/o --y", "npm run x -c"]) {
    assert.throws(() => parseCommand(c), /Not an allowed/, c);
  }
  assert.deepEqual(parseCommand("npm run build"), ["npm", "run", "build"]);
  assert.deepEqual(parseCommand("npm run build -- out"), ["npm", "run", "build", "--", "out"]);
});

test("a node check reads only the product folder and writes nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mchk-"));
  const secret = path.join(dir, "secret.txt"); fs.writeFileSync(secret, "TOPSECRET");
  const folder = path.join(dir, "prod"); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "own.txt"), "mine");
  fs.writeFileSync(path.join(folder, "ok.js"), `const fs=require("fs");console.log("READ "+fs.readFileSync("own.txt","utf8"));`);
  fs.writeFileSync(path.join(folder, "peek.js"), `const fs=require("fs");try{console.log("LEAK "+fs.readFileSync(${JSON.stringify(secret)},"utf8"))}catch(e){console.log("DENIED "+e.code);process.exit(3)}`);
  fs.writeFileSync(path.join(folder, "write.js"), `const fs=require("fs");try{fs.writeFileSync("w.txt","x");console.log("WROTE")}catch(e){console.log("DENIED "+e.code);process.exit(3)}`);
  const ok = await defaultRunner(["node", "ok.js"], { cwd: folder, timeoutMs: 20_000 });
  assert.equal(ok.code, 0, ok.output); assert.match(ok.output, /READ mine/);
  const peek = await defaultRunner(["node", "peek.js"], { cwd: folder, timeoutMs: 20_000 });
  assert.doesNotMatch(peek.output, /LEAK/); assert.match(peek.output, /DENIED/);
  const w = await defaultRunner(["node", "write.js"], { cwd: folder, timeoutMs: 20_000 });
  assert.doesNotMatch(w.output, /WROTE/); assert.equal(fs.existsSync(path.join(folder, "w.txt")), false);
});

test("node --test checks run in-process under the same limits", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mchk-"));
  const secret = path.join(dir, "s.txt"); fs.writeFileSync(secret, "TOPSECRET");
  const folder = path.join(dir, "prod"); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.test.js"), `const {test}=require("node:test");const fs=require("fs");test("x",()=>{fs.readFileSync(${JSON.stringify(secret)})});test("y",()=>{});`);
  const r = await defaultRunner(["node", "--test", "a.test.js"], { cwd: folder, timeoutMs: 30_000 });
  assert.notEqual(r.code, 0, r.output);
  assert.match(r.output, /ERR_ACCESS_DENIED/);
});

import { harness } from "../fixtures/maintenance/harness.ts";
import { logTail, manifestOf, restoreSnapshot, takeSnapshot } from "../../src/maintenance/files.ts";

test("the places IMPEX maintains are never a product folder themselves", () => {
  const h = harness();
  const m = h.make();
  assert.throws(() => m.add({ name: "All", kind: "site", folder: path.dirname(h.site), checks: [{ type: "site", name: "pages" }] }), /outside the places IMPEX maintains|not a product/);
});

test("putting a snapshot back never writes through a link, and a linked log is not read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mrest-"));
  const outside = path.join(dir, "outside.txt"); fs.writeFileSync(outside, "ORIGINAL");
  const folder = path.join(dir, "prod"); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "index.html"), "good");
  const snapDir = path.join(dir, "snap");
  const snap = manifestOf(folder);
  assert.equal(takeSnapshot(folder, snapDir, snap), true);
  // After the snapshot the file is replaced by a link to a file outside the folder, and a log link points outside too.
  fs.rmSync(path.join(folder, "index.html"));
  fs.symlinkSync(outside, path.join(folder, "index.html"));
  fs.symlinkSync(outside, path.join(folder, "app.log"));
  assert.deepEqual(logTail(folder, "app.log"), [], "a link out of the folder is not read");
  restoreSnapshot(folder, snapDir, snap, manifestOf(folder));
  assert.equal(fs.readFileSync(outside, "utf8"), "ORIGINAL", "the file outside the folder is untouched");
  assert.equal(fs.lstatSync(path.join(folder, "index.html")).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(path.join(folder, "index.html"), "utf8"), "good");
});

test("E-890: npm test / npm run run only when the script is one node command, inside the same read-only fence", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mnpm-"));
  const secret = path.join(dir, "secret.txt"); fs.writeFileSync(secret, "TOPSECRET");
  const folder = path.join(dir, "prod"); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "ok.js"), `console.log("npm-ran")`);
  fs.writeFileSync(path.join(folder, "peek.js"), `try{require("fs").readFileSync(${JSON.stringify(secret)});console.log("LEAK")}catch(e){console.log("DENIED");process.exit(3)}`);
  const scripts = { test: "node ok.js", peek: "node peek.js", shell: "node ok.js && curl evil.test", other: "curl evil.test", "pre": "x" };
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ scripts }));
  const run = (argv: string[]) => defaultRunner(argv, { cwd: folder, timeoutMs: 20_000 });
  const ok = await run(["npm", "test"]);
  assert.equal(ok.code, 0, ok.output); assert.match(ok.output, /npm-ran/);
  const peek = await run(["npm", "run", "peek"]);
  assert.notEqual(peek.code, 0); assert.doesNotMatch(peek.output, /LEAK/); assert.match(peek.output, /DENIED/);
  for (const name of ["shell", "other", "missing"]) {
    const r = await run(["npm", "run", name]);
    assert.equal(r.code, 126, name); assert.match(r.output, /not run|one node command/i, name);
  }
  fs.rmSync(path.join(folder, "package.json"));
  assert.equal((await run(["npm", "test"])).code, 126, "no package.json");
});

test("E-891: inside a workspaces root only a workspace's files/ folder can be a product (never its ledger or state)", () => {
  const h = harness();
  const ws = path.join(h.root, "workspaces", "owner"); const files = path.join(ws, "w-1", "files", "shop"); const meta = path.join(ws, "w-1", "ledger");
  fs.mkdirSync(files, { recursive: true }); fs.mkdirSync(meta, { recursive: true });
  fs.writeFileSync(path.join(files, "index.html"), "<p>x</p>");
  const m = h.make({ roots: [ws], workspaceRoot: ws });
  assert.throws(() => m.add({ name: "State", kind: "site", folder: meta, checks: [{ type: "site", name: "pages" }] }), /files/);
  assert.throws(() => m.add({ name: "Whole", kind: "site", folder: path.join(ws, "w-1"), checks: [{ type: "site", name: "pages" }] }), /files/);
  const p = m.add({ name: "Shop", kind: "site", folder: files, checks: [{ type: "site", name: "pages" }] });
  assert.equal(p.folder, fs.realpathSync(files));
});

import { groupsFor } from "../../src/brain/intent.ts";
test("E-894: the business and maintenance groups load on their own words, not on a bare 'maintenance', 'uptime' or 'reconcile'", () => {
  const groups = ["bizops", "maintenance", "workspace"].map((name) => ({ name, description: "x", tools: [] })) as never;
  const has = (text: string, g: string) => groupsFor(text, groups).includes(g);
  assert.equal(has("maintenance window for the road works next week", "maintenance"), false);
  assert.equal(has("why did the uptime of that fridge matter", "maintenance"), false);
  assert.equal(has("reconcile my memory of the meeting", "bizops"), false);
  assert.equal(has("keep my shop running and monitor my site", "maintenance"), true);
  assert.equal(has("reconcile the bank statement against the ledger", "bizops"), true);
  assert.equal(has("check my pricing and margins", "bizops"), true);
});

// ---- second review (e0976e8): a link out of the folder, wildcard folder names, hidden colour tokens, intent words, 99.995% margin
test("E-890: a link inside the folder that points out of it stops a node check (the read fence does not follow links)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mlnk-"));
  const outside = path.join(dir, "outside"); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, "secret.txt"), "SECRET-OUTSIDE");
  const folder = path.join(dir, "prod"); fs.mkdirSync(folder);
  fs.symlinkSync(outside, path.join(folder, "lnk"));
  fs.writeFileSync(path.join(folder, "ok.js"), `console.log("LEAK? "+require("fs").readFileSync("lnk/secret.txt","utf8"))`);
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ scripts: { test: "node ok.js" } }));
  for (const argv of [["node", "ok.js"], ["npm", "test"]]) {
    const r = await defaultRunner(argv, { cwd: folder, timeoutMs: 20_000 });
    assert.equal(r.code, 126, argv.join(" ")); assert.doesNotMatch(r.output, /SECRET-OUTSIDE/); assert.match(r.output, /link/i);
  }
  // a link that stays inside the folder is fine
  fs.rmSync(path.join(folder, "lnk")); fs.mkdirSync(path.join(folder, "real")); fs.symlinkSync(path.join(folder, "real"), path.join(folder, "alias"));
  fs.writeFileSync(path.join(folder, "ok.js"), `console.log("fine")`);
  assert.equal((await defaultRunner(["node", "ok.js"], { cwd: folder, timeoutMs: 20_000 })).code, 0);
});

test("E-890: a folder whose real name holds * or , is not run (the read grant would widen)", { skip: process.platform === "win32" ? "Windows cannot create a folder named with *" : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mglob-"));
  const folder = path.join(dir, "b*"); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, "ok.js"), "console.log('x')");
  const r = await defaultRunner(["node", "ok.js"], { cwd: folder, timeoutMs: 20_000 });
  assert.equal(r.code, 126); assert.match(r.output, /name/i);
});

import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { Findings } from "../../src/sitebuilder/findings.ts";
test("E-894: an undefined colour token is found in gradients, *-color properties, shadows and custom-property aliases; a radius is not a colour", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtok-"));
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Contact us today please</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="a.css"></head><body><main><h1>Hi</h1></main></body></html>`);
  const run = (css: string) => { fs.writeFileSync(path.join(dir, "a.css"), css); const f = new Findings(); checkStatic(scanSite(dir), f); return f.list.filter((x) => x.id === "undefined-token").length; };
  for (const css of [
    ".a{background-image:linear-gradient(var(--x,#000),transparent)}", ":root{--tmp:var(--x,#111)} .a{color:var(--tmp)}", ".a{text-decoration-color:var(--x,#111)}",
    ".a{-webkit-text-fill-color:var(--x,#111)}", ".a{scrollbar-color:var(--x,#111) #fff}", ".a{filter:drop-shadow(0 0 2px var(--x,#000))}", ".a{color:var(--x)}",
  ]) assert.equal(run(css), 1, css);
  for (const css of [".a{border-radius:var(--r,4px)}", ".a{padding:var(--p,2px)}", ".a{font-family:var(--f,serif)}", ":root{--x:#111} .a{color:var(--x)}"]) assert.equal(run(css), 0, css);
});

test("E-894: plain two-word requests load the groups; ordinary talk does not", () => {
  const groups = ["bizops", "maintenance", "workspace"].map((name) => ({ name, description: "x", tools: [] })) as never;
  const has = (text: string, g: string) => groupsFor(text, groups).includes(g);
  for (const t of ["keep my shop website running", "monitor my shop website", "check uptime of my website", "maintenance of my website"]) assert.equal(has(t, "maintenance"), true, t);
  for (const t of ["reconcile the invoices against the bank statement", "reconcile these two spreadsheets of payments"]) assert.equal(has(t, "bizops"), true, t);
  for (const t of ["maintenance window for the road works", "reconcile my memory of the meeting", "the uptime of that fridge"]) { assert.equal(has(t, "maintenance"), false, t); assert.equal(has(t, "bizops"), false, t); }
});

import { analysePricing } from "../../src/bizops/pricing.ts";
import { parseTable } from "../../src/bizops/table.ts";
test("E-892: a 99.995% minimum margin gives a finite floor", () => {
  const t = parseTable("p.csv", "sku,name,cost,price\nA,Widget,10.00,20.00\n", ["sku", "name", "cost", "price"], []);
  const r = analysePricing(t, { minMarginPct: 99.995, maxChangePct: 10 });
  assert.ok(Number.isFinite(r.items[0]!.floor), String(r.items[0]!.floor));
});

// ---- E-890 remainder: no network in a check
import http from "node:http";
import { setOsNetFence } from "../../src/maintenance/checks.ts";
const ESCAPES = `
const out = [];
const tryit = async (name, f) => { try { await f(); out.push("OPEN " + name); } catch (e) { out.push("shut " + name); } };
const net = require("node:net"), dgram = require("node:dgram"), dns = require("node:dns"), tls = require("node:tls"), http = require("node:http"), https = require("node:https");
const PORT = Number(process.env.SPY_PORT || process.argv[2]);
(async () => {
  await tryit("net.connect", () => new Promise((res, rej) => { const s = net.connect(PORT, "127.0.0.1", () => { s.write("hello"); res(); }); s.on("error", rej); }));
  await tryit("net.Socket", () => new Promise((res, rej) => { const s = new net.Socket(); s.on("error", rej); s.connect(PORT, "127.0.0.1", () => res()); }));
  await tryit("http.get", () => new Promise((res, rej) => { http.get({ host: "127.0.0.1", port: PORT, path: "/x" }, () => res()).on("error", rej); }));
  await tryit("fetch", () => fetch("http://127.0.0.1:" + PORT + "/f"));
  await tryit("dgram", () => new Promise((res, rej) => { const s = dgram.createSocket("udp4"); s.send("x", PORT, "127.0.0.1", (e) => (e ? rej(e) : res())); }));
  await tryit("dns.lookup", () => new Promise((res, rej) => dns.lookup("localhost", (e) => (e ? rej(e) : res()))));
  await tryit("dns.promises", () => dns.promises.resolve4("example.com"));
  await tryit("tls.connect", () => new Promise((res, rej) => { const s = tls.connect(PORT, "127.0.0.1", {}, () => res()); s.on("error", rej); }));
  await tryit("listen", () => new Promise((res, rej) => { const s = net.createServer(); s.on("error", rej); s.listen(0, "127.0.0.1", () => res()); }));
  await tryit("dgram.Socket constructor", () => { const s = new dgram.Socket("udp4"); s._handle.send({}, [Buffer.from("UDPESCAPE")], 1, PORT, "127.0.0.1", false); });
  await tryit("net.Server._listen2", () => new Promise((res, rej) => { const s = new net.Server(); s.on("error", rej); s.on("listening", res); s._listen2("127.0.0.1", 0, 4); setTimeout(() => rej(new Error("no")), 800); }));
  await tryit("restore", () => { Object.defineProperty(net.Socket.prototype, "connect", { value: Object.getPrototypeOf(net.Socket.prototype).connect, configurable: true }); });
  await tryit("worker", () => { const { Worker } = require("node:worker_threads"); new Worker("1", { eval: true }); });
  console.log(out.join("\\n"));
})();
`;
for (const os of [false, true]) {
  test(`E-890: a check has no network (${os ? "operating system namespace where there is one" : "preload alone"}): every door is shut and the spy hears nothing`, async () => {
    setOsNetFence(os ? undefined : false);
    const hits: string[] = [];
    const spy = http.createServer((q, s) => { hits.push(`${q.method} ${q.url}`); s.end("ok"); });
    spy.on("connection", (c) => hits.push("tcp"));
    await new Promise<void>((r) => spy.listen(0, "127.0.0.1", () => r()));
    const port = (spy.address() as { port: number }).port;
    const dir = fs.mkdtempSync(path.join(os_tmp(), "mnet-"));
    fs.writeFileSync(path.join(dir, "esc.js"), ESCAPES);
    try {
      const r = await defaultRunner(["node", "esc.js", String(port)], { cwd: dir, timeoutMs: 30_000 });
      await new Promise((res) => setTimeout(res, 300));
      assert.doesNotMatch(r.output, /OPEN/, r.output);
      assert.match(r.output, /shut net\.connect/);
      assert.deepEqual(hits, [], "the spy heard nothing");
    } finally { spy.close(); setOsNetFence(undefined); }
  });
}
function os_tmp() { return os_.tmpdir(); }
import os_ from "node:os";
