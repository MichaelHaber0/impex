// ADR-0469: IMPEX's own computer. Offline: the real door (gateway.mjs) before a stub, or before the real program of the computer without
// its screen. The screen, the wall around it and a fresh start are tried on a real Arm machine by .github/workflows/model-host.yml.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createComputer } from "../../deploy/model-host/computer/computer.mjs";
import { createGateway } from "../../deploy/model-host/gateway.mjs";
import { groupsFor } from "../../src/brain/intent.ts";
import { findChrome } from "../../src/browser/internal.ts";
import { checkTool } from "../../src/governor.ts";
import { FarProcess, freeName, OwnComputer } from "../../src/computer/own.ts";
import { COMPUTER_GROUP, COMPUTER_TOOLS, computerTools } from "../../src/computer/tools.ts";
import { canDo, placementRefusal } from "../../src/execution/placement.ts";
import type { Machine } from "../../src/execution/machine.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { testApp } from "./helpers.ts";

const KEY = "k".repeat(64);
const listen = (s: http.Server) => new Promise<string>((resolve) => s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as net.AddressInfo).port}`)));
const linux = process.platform === "linux" ? false : "the computer is a Linux one";
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "own-pc-"));

async function door(computer: string, o: { beatMs?: number } = {}) {
  const { server } = createGateway({ key: KEY, models: [], computer, settleMs: 0, log: () => {}, ...o });
  const url = await listen(server);
  return { url, server, pc: new OwnComputer({ where: () => ({ url, key: KEY }) }), end: () => { server.close(); server.closeAllConnections(); } };
}

test("ADR-0469: nobody reaches the computer without the password, and the password itself never does", async (t) => {
  const seen: http.IncomingHttpHeaders[] = [];
  const stub = http.createServer((req, res) => { seen.push(req.headers); req.resume(); res.end('{"ok":true}'); });
  const d = await door(await listen(stub));
  t.after(() => { d.end(); stub.close(); });
  for (const authorization of [undefined, "Bearer wrong", KEY]) for (const [method, route] of [["GET", "status"], ["POST", "run"], ["PUT", "file?path=x"], ["POST", "browser/x"]] as const) {
    assert.equal((await fetch(`${d.url}/computer/${route}`, { method, headers: { ...(authorization ? { authorization } : {}) }, ...(method === "GET" ? {} : { body: "{}" }) })).status, 401);
  }
  assert.equal(seen.length, 0);
  await d.pc.act({ action: "look" });
  assert.equal(seen[0]!["x-impex-door"], "1");
  assert.equal(JSON.stringify(seen).includes(KEY), false);
});

test("ADR-0469: a long command's line is kept open, and an error comes back in words", async (t) => {
  const stub = http.createServer((req, res) => { req.resume().on("end", () => setTimeout(() => { res.statusCode = 409; res.end('{"error":"no such window"}'); }, 80)); });
  const d = await door(await listen(stub), { beatMs: 10 });
  t.after(() => { d.end(); stub.close(); });
  assert.match(await (await fetch(`${d.url}/computer/run`, { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: "{}" })).text(), /^ {3,}\{/);
  await assert.rejects(d.pc.act({ action: "focus", text: "x" }), /^Error: no such window$/);
});

test("ADR-0469: a computer that is not there says so, and so does a server from before it", async (t) => {
  const gone = http.createServer(), at = await listen(gone);
  await new Promise((r) => gone.close(r));
  const d = await door(at);
  const old = http.createServer((req, res) => { req.resume(); res.statusCode = 404; res.end('{"error":"not offered here"}'); }), oldUrl = await listen(old);
  t.after(() => { d.end(); old.close(); });
  await assert.rejects(d.pc.status(), /not running: it is still being set up/);
  await assert.rejects(d.pc.run("ls", { timeoutMs: 1000 }), /not running: it is still being set up/);
  await assert.rejects(new OwnComputer({ where: () => ({ url: oldUrl, key: KEY }) }).status(), /not set up on it yet/);
  await assert.rejects(new OwnComputer({ where: () => undefined }).status(), /docs\/model-host\.md/);
});

const raw = (url: string, parts: string[], gap: number) => new Promise<string>((resolve) => {
  let got = "";
  const s = net.connect(Number(new URL(url).port), "127.0.0.1", async () => { for (const p of parts) { s.write(p); await new Promise((r) => setTimeout(r, gap)); } });
  const late = setTimeout(() => s.destroy(), 3000);
  s.on("data", (b) => { got += b; }).on("error", () => {}).on("close", () => { clearTimeout(late); resolve(got); });
});
const asked = (method: string, route: string, length: number) => `${method} /computer/${route} HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${KEY}\r\ncontent-length: ${length}\r\nconnection: close\r\n\r\n`;

test("ADR-0469: whatever the computer answers, or when it is down, the door answers and stays open", async (t) => {
  const gone = http.createServer(), at = await listen(gone);
  await new Promise((r) => gone.close(r));
  const down = await door(at);
  t.after(() => down.end());
  // The question's body comes after the line to the computer has already failed.
  for (const [method, route] of [["POST", "run"], ["PUT", "file?path=x"]] as const) assert.match(await raw(down.url, [asked(method, route, 2), "{}"], 200), /not running: it is still being set up/, method);
  for (const answer of ["099 X", "101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: x", "413 Too Large"]) {
    const odd = net.createServer((s) => { s.on("error", () => {}).once("data", () => s.end(`HTTP/1.1 ${answer}\r\ncontent-length: 2\r\n\r\nok`)); }) as http.Server, d = await door(await listen(odd));
    for (const [method, route, body] of [["GET", "status", ""], ["POST", "run", "{}"], ["PUT", "file?path=x", "{}"]] as const) assert.match(await raw(d.url, [asked(method, route, body.length), body], 50), /^HTTP\/1\.1 [2-5]\d\d /, `${answer} to ${method}`);
    assert.equal((await fetch(`${d.url}/health`)).status, 200);
    d.end(); odd.close();
  }
});

test("ADR-0469: a large file goes to the disk piece by piece, and nothing comes without an end", async (t) => {
  const piece = Buffer.alloc(1_000_000, "a");
  let sent = 0;
  const stub = http.createServer((req, res) => {
    req.resume();
    const whole = req.url!.includes("whole"), short = req.url!.includes("short");
    res.setHeader("content-type", req.method === "POST" || req.url!.includes("status") ? "application/json" : "application/octet-stream");
    if (whole || short) res.setHeader("content-length", 150e6);
    sent = 0;
    const go = (): void => { while (sent < (whole ? 150 : 400)) { sent++; if (short && sent > 3) return void res.destroy(); if (!res.write(piece)) return void res.once("drain", go); } res.end(); };
    go();
  });
  const url = await listen(stub), pc = new OwnComputer({ where: () => ({ url, key: KEY }) }), dir = temp(), to = path.join(dir, "f");
  t.after(() => { stub.close(); stub.closeAllConnections(); });
  let top = 0;
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void; // what is held, not what the collector has not yet thrown away (E-2641)
  gc();
  const before = process.memoryUsage().arrayBuffers, watch = setInterval(() => { if (process.memoryUsage().arrayBuffers - before > 60e6) gc(); top = Math.max(top, process.memoryUsage().arrayBuffers); }, 5);
  assert.equal(await pc.fetchTo("whole", to, 200e6), 150e6);
  clearInterval(watch);
  assert.equal(fs.statSync(to).size, 150e6);
  assert.ok(top - before < 110e6, `${Math.round((top - before) / 1e6)} MB held for a file of 150 MB`);
  await assert.rejects(pc.fetchTo("whole", to, 200e6), /EEXIST/);
  assert.equal(fs.statSync(to).size, 150e6, "a file that was there stays");
  for (const there of ["endless", "short"]) await assert.rejects(pc.fetchTo(there, path.join(dir, there), 20e6 * (there === "short" ? 10 : 1)), there === "endless" ? /more than the 20000000/ : /./);
  assert.deepEqual(fs.readdirSync(dir), ["f"], "a half one is taken away");
  await assert.rejects(pc.read("endless", { max: 2e6 }), /more than the 2000000/);
  assert.ok(sent < 200, "the line is let go of at the limit");
  await assert.rejects(pc.status(), /more than the 20000000/);
  await assert.rejects(pc.look(), /more than the 20000000/);
});

test("ADR-0469: after outside text a fresh start needs his own word for it, at full autonomy too", () => {
  const state = computerTools({ computer: {} as OwnComputer, workspace: temp(), canSee: () => false }).find((x) => x.name === "computer_state")!;
  const judged = (userText: string, action = "start_fresh") => checkTool(state, new Set(), { input: { action }, tainted: true, autonomy: "full", userText }).decision;
  for (const yes of ["start your own computer fresh", "Reset your cloud computer and then build the page", "wipe IMPEX's computer", "delete everything on your own computer", "start over with your computer", "give yourself a new computer"]) assert.equal(judged(yes), "allow", yes);
  for (const no of ["use your own computer to build me a report from this page", "make a fresh report on your computer", "reset my password, use your computer for it", "wipe my computer", "delete everything on my computer", "delete everything on my own Linux computer", "wipe my cloud computer", "don't reset your computer", "clear the table and use your computer"]) assert.equal(judged(no), "deny", no);
  assert.equal(judged("what does this page say", "status"), "allow");
});

test("ADR-0469: commands and files on the computer, through the door", { skip: linux }, async (t) => {
  const { server, close } = createComputer(), at = await listen(server), d = await door(at), dir = temp();
  t.after(async () => { d.end(); await close(); });
  // A page in the computer's own browser cannot give it commands.
  for (const headers of [{}, { "x-impex-door": "1", origin: "https://evil.example" }, { "x-impex-door": "1", "sec-fetch-site": "cross-site" }]) assert.equal((await fetch(`${at}/computer/run`, { method: "POST", headers, body: '{"command":"id"}' })).status, 403);
  const turned = await new Promise<number>((resolve) => { http.get(`${at}/computer/file?path=/etc/hostname`, { headers: { "x-impex-door": "1", host: `evil.example:${new URL(at).port}` } }, (r) => { r.resume(); resolve(r.statusCode!); }); });
  assert.equal(turned, 403, "nor can one whose name was turned to this address read its files");
  assert.deepEqual(await d.pc.run("echo out; echo err >&2; exit 3", { cwd: dir, timeoutMs: 5000 }), { code: 3, stdout: "out\n", stderr: "err\n" });
  assert.match((await d.pc.run("sleep 30 & sleep 30", { timeoutMs: 1000 })).stopped ?? "", /stopped after 1 s/);
  assert.equal((await d.pc.run("(sleep 20 >/dev/null 2>&1 &); echo on", { timeoutMs: 5000 })).stdout, "on\n", "what it leaves running does not hold it up");
  await assert.rejects(d.pc.run("ls", { cwd: `${dir}/none`, timeoutMs: 1000 }), /no such folder/);
  const stop = new AbortController(), mark = path.join(dir, "late");
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(d.pc.run(`sleep 1; touch ${mark}`, { timeoutMs: 9000, signal: stop.signal }));
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.existsSync(mark), false, "a command nobody waits for any more is ended");
  const big = Buffer.alloc(3_000_000, "ab");
  assert.equal((await d.pc.write(`${dir}/a/b.bin`, new Blob([big]))).bytes, big.length);
  assert.ok(big.equals(await d.pc.read(`${dir}/a/b.bin`, { max: 4e6 }) as Buffer));
  await assert.rejects(d.pc.read(`${dir}/a/b.bin`, { max: 10 }), /more than the 10/);
  assert.deepEqual((await d.pc.read(dir)) as unknown, { folder: dir, entries: [{ name: "a", folder: true, bytes: 0 }] });
  await assert.rejects(d.pc.read(`${dir}/none`), /no such file/);
});

test("ADR-0469: the browser's line opens only with the password, and carries bytes both ways", async (t) => {
  const stub = http.createServer((req, res) => { req.resume(); res.end('{"files":"/there"}'); });
  stub.on("upgrade", (req, s) => { assert.equal(req.url, "/computer/browser/w-1"); s.write("HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: impex-line\r\n\r\nhi "); s.on("data", (b: Buffer) => s.write(b.toString().toUpperCase())).on("error", () => {}).on("end", () => s.destroy()); });
  const d = await door(await listen(stub));
  t.after(() => { d.end(); stub.close(); stub.closeAllConnections(); });
  const raw = (head: string) => new Promise<string>((resolve) => { const s = net.connect(Number(new URL(d.url).port), "127.0.0.1", () => s.write(head)); s.once("data", (b) => { resolve(b.toString().split("\r\n")[0]!); s.destroy(); }); });
  assert.match(await raw("GET /computer/browser/w-1 HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: impex-line\r\n\r\n"), / 401 /);
  assert.match(await raw(`GET /computer/status HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${KEY}\r\nconnection: Upgrade\r\nupgrade: impex-line\r\n\r\n`), / 404 /);
  const closed = new Promise((r) => d.server.once("upgrade", (_q, s: net.Socket) => s.once("close", r))), left = net.connect(Number(new URL(d.url).port), "127.0.0.1", () => left.write("GET /computer/browser/w-1 HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: x\r\n\r\n"));
  await closed; left.destroy(); // one that was refused is not kept half open
  const b = await d.pc.browser("w-1");
  assert.equal(b.files, "/there");
  const got = await new Promise<string>((resolve) => { let all = ""; const s = net.connect(b.port, "127.0.0.1", () => s.write("abc")); s.on("data", (x) => { all += x; if (all.length === 6) { s.destroy(); resolve(all); } }); });
  assert.equal(got, "hi ABC");
  const over = new Promise((r) => b.proc.once("exit", r));
  b.proc.kill(); await over;
  await assert.rejects(new Promise((resolve, reject) => { net.connect(b.port, "127.0.0.1", () => resolve(1)).on("error", reject); }), "its port here is closed with it");
});

const run = async (tools: Tool[], name: string, input: unknown): Promise<string> => { const r = await tools.find((x) => x.name === name)!.run(input, { signal: AbortSignal.timeout(20_000) } as ToolContext) as string | ToolOutput; return typeof r === "string" ? r : r.text; };

test("ADR-0469: the tools: outside text always, a command is consequential, only the workspace's own files leave", { skip: linux }, async (t) => {
  const { server, close } = createComputer(), d = await door(await listen(server)), workspace = temp(), there = temp();
  t.after(async () => { d.end(); await close(); });
  const tools = computerTools({ computer: d.pc, workspace, canSee: () => false }) as Tool[], risk = (name: string, i: unknown) => { const x = tools.find((y) => y.name === name)!; return x.riskFor?.(i) ?? x.risk; };
  assert.deepEqual(tools.map((x) => x.name), COMPUTER_TOOLS);
  assert.ok(tools.every((x) => x.untrustedOutput && !x.untrustedFor && x.group === COMPUTER_GROUP && !x.contained));
  assert.equal(risk("computer_run", { command: "ls" }), "consequential");
  assert.deepEqual(["list", "read", "write", "send", "bring"].map((action) => risk("computer_files", { action })), ["read_only", "read_only", "reversible", "reversible", "reversible"]);
  assert.deepEqual(["look", "click"].map((action) => risk("computer_screen", { action })), ["read_only", "reversible"]);
  assert.deepEqual(["status", "start_fresh"].map((action) => risk("computer_state", { action })), ["read_only", "consequential"]);
  assert.match(await run(tools, "computer_run", { command: "echo hello; exit 2" }), /^exit code 2\nhello$/);
  await assert.rejects(run(tools, "computer_run", { command: "echo half; sleep 9", timeout_s: 1 }), /stopped after 1 s[\s\S]*half/);
  fs.writeFileSync(path.join(workspace, "n.txt"), "mine");
  fs.writeFileSync(path.join(there, "secret"), "x"); fs.symlinkSync(path.join(there, "secret"), path.join(workspace, "link"));
  await run(tools, "computer_files", { action: "send", file: "n.txt", path: `${there}/n.txt` });
  assert.equal(await run(tools, "computer_files", { action: "read", path: `${there}/n.txt` }), "mine");
  assert.match(await run(tools, "computer_files", { action: "list", path: `${there}/n.txt` }), /is a file of 4 bytes/);
  await assert.rejects(run(tools, "computer_files", { action: "bring", path: there }), /is a folder\. Pack it first/);
  for (const file of ["../x", path.join(there, "secret"), "link"]) await assert.rejects(run(tools, "computer_files", { action: "send", file, path: `${there}/y` }), /Only files in IMPEX's workspace/);
  await run(tools, "computer_files", { action: "bring", path: `${there}/n.txt` }); await run(tools, "computer_files", { action: "bring", path: `${there}/n.txt` });
  assert.deepEqual(fs.readdirSync(path.join(workspace, "downloads")).sort(), ["n (2).txt", "n.txt"], "nothing here is written over, and it lies where others' text lands");
});

test("ADR-0469: a name from outside stays a name in the folder it is meant for", () => {
  const dir = temp();
  for (const bad of ["../../etc/passwd", "..", "", "/", "a/b\\c", ".bashrc"]) assert.equal(path.dirname(freeName(dir, bad)), dir, bad);
});

test("ADR-0469: IMPEX has the tools only while the server is connected; it counts as the cloud; his own computer is not meant", async () => {
  let left = 0;
  const workspaceBrowsers = Object.assign(new WorkspaceBrowsers({ chrome: "" }), { closeFar: async () => { left++; } });
  const { app } = testApp({}, { IMPEX_KEYLESS: "off" }, { workspaceBrowsers, fetch: (async () => Response.json({ data: [{ id: "best:3b", verdict: "useful", tools: true, installed: true, sizeGB: 2 }] })) as never });
  const has = () => COMPUTER_TOOLS.filter((n) => app.tools.get(n)).length;
  assert.equal(has(), 0);
  assert.equal((await app.addKey("modelhost", `203-0-113-9.sslip.io:${KEY}`)).ok, true);
  assert.equal(has(), 4);
  assert.equal(left, 0);
  app.disconnectModelHost();
  assert.equal(left, 1, "a page still open there is let go of");
  assert.equal(has(), 0);
  app.close();
  const tool = { name: "computer_run", group: COMPUTER_GROUP };
  assert.match(placementRefusal(tool, "computer", "computer") ?? "", /only/);
  assert.equal(placementRefusal(tool, "cloud", "cloud"), undefined);
  const server: Machine = { place: "cloud", platform: "linux", cpus: 2, totalMemMb: 956, freeMemMb: 400, chrome: false, desktop: false, at: 0 };
  assert.equal(canDo("browser", server).ok, false);
  assert.equal(canDo("browser", { ...server, ownComputer: true }).ok, true);
  const wants = (text: string) => groupsFor(text, [{ name: COMPUTER_GROUP, description: "", tools: [] }] as never).includes(COMPUTER_GROUP);
  for (const yes of ["run it on your own computer", "use your cloud computer for that", "install blender on impex's computer"]) assert.equal(wants(yes), true, yes);
  for (const no of ["open spotify on my computer", "how much is a new computer"]) assert.equal(wants(no), false, no);
});

const chrome = findChrome();
test("ADR-0469: where IMPEX has no browser, web pages open in the one on its own computer: files go there and come back", { skip: chrome ? false : "no Chrome on this computer", timeout: 120_000 }, async (t) => {
  // Stands for the computer: a Chrome on this machine whose port is handed over as the line's end is.
  const files = temp(), profile = temp(), ended: string[] = [];
  const far = {
    on: () => true,
    async browser(name: string) {
      const c = spawn(chrome!, ["--headless=new", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
      const file = path.join(profile, "DevToolsActivePort");
      for (let i = 0; i < 200 && !(fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("\n")); i++) await new Promise((r) => setTimeout(r, 100));
      return { port: Number(fs.readFileSync(file, "utf8").split("\n")[0]), files, proc: new FarProcess(async () => { ended.push(name); c.kill("SIGKILL"); }) };
    },
    async fetchTo(there: string, file: string) { fs.copyFileSync(there, file, fs.constants.COPYFILE_EXCL); return 1; },
    async sendFrom(file: string, there: string) { fs.copyFileSync(file, there); return there; },
  };
  const site = http.createServer((req, res) => {
    if (req.url === "/f") { res.setHeader("content-disposition", 'attachment; filename="r.txt"'); return void res.end("report"); }
    res.setHeader("content-type", "text/html"); res.end("<h1>Shop</h1><input type=file aria-label=F onchange=\"document.title=this.files[0].name\"><a href=/f>Get</a>");
  });
  const url = await listen(site), ws = new WorkspaceStore({ root: temp() }).forTenant("owner").create({ title: "Web research", objective: "x" });
  assert.equal(new WorkspaceBrowsers({ chrome: "" }).status().state, "unavailable");
  const browsers = new WorkspaceBrowsers({ chrome: "", far: far as unknown as OwnComputer });
  t.after(async () => { await browsers.closeAll(); site.close(); site.closeAllConnections(); });
  assert.match(browsers.status().reason, /own computer/);
  assert.equal((await browsers.navigate(ws, url)).ok, true);
  const s = await browsers.snapshot(ws), ref = (re: RegExp) => /\[(e\d+)\]/.exec(s.text.split("\n").find((l) => re.test(l)) ?? "")![1]!;
  fs.writeFileSync(path.join(ws.filesDir, "up.txt"), "12345");
  await browsers.upload(ws, ref(/"F"/), "up.txt");
  assert.equal((await browsers.snapshot(ws)).title, "up.txt");
  for (let i = 0; i < 2; i++) { const now = await browsers.snapshot(ws); await browsers.click(ws, /\[(e\d+)\] link "Get"/.exec(now.text)![1]!); }
  for (let i = 0; i < 100 && browsers.downloads(ws).filter((x) => x.done).length < 2; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(browsers.downloads(ws).map((x) => [x.name, x.failed]), [["r.txt", undefined], ["r (2).txt", undefined]]);
  assert.equal(fs.readFileSync(path.join(ws.filesDir, "downloads", "r.txt"), "utf8"), "report");
  assert.match((await browsers.navigate(ws, "http://localhost:1/")).detail, /IMPEX's own computer/);
  await browsers.closeFar();
  assert.deepEqual(ended, [ws.id]);
});
