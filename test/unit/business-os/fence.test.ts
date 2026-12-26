// The Business OS beside full computer control (ADR-0091): on the server every process IMPEX starts is fenced by the
// kernel from its settings, rules and keys, and the tools that work inside IMPEX itself refuse those paths. Nothing
// here asks the owner anything. The kernel tests run on Linux only; the rest runs everywhere. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { browserNeeds, fencedPlan, fenceOn, fenceSpec, linuxFence, programsOff, setFence, type Fence } from "../../../src/shell/fence.ts";
import { hiddenInput, hiddenPath } from "../../../src/shell/hidden.ts";
import { setOpenCheck } from "../../../src/shell/opened.ts";
import { runProcess, childEnv } from "../../../src/tools/builtin/pc.ts";
import { unsafeReason } from "../../../src/business-os/index.ts";
import { testApp } from "../helpers.ts";
import { tmp, world } from "./kit.ts";

/** A server folder layout with something secret in every place a secret lives. */
function server(home = tmp()) {
  const root = path.join(home, "impex");
  const dataDir = path.join(root, "data");
  for (const d of [path.join(dataDir, "businesses"), path.join(dataDir, "logs"), path.join(root, "workspace"), path.join(root, "src"), path.join(home, ".ssh"), path.join(home, "impex-backups")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, ".env"), "BREVO_API_KEY=canary-env\n");
  fs.writeFileSync(path.join(root, ".env.example"), "BREVO_API_KEY=\n");
  fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(dataDir, "vault.json"), "canary-vault");
  fs.writeFileSync(path.join(dataDir, "businesses", "constitution.json"), "canary-rules");
  fs.writeFileSync(path.join(dataDir, "log.jsonl"), "{}\n");
  fs.writeFileSync(path.join(home, "impex-backups", "env.bak"), "canary-backup");
  fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "canary-ssh");
  return { home, root, dataDir };
}

test("hidden: IMPEX's state, keys and backups, through links and relative paths too; its code and workspace are open", () => {
  const s = server();
  const link = path.join(s.root, "workspace", "innocent");
  fs.symlinkSync(path.join(s.dataDir, "businesses"), link, "junction");
  const shut = (p: string, write = false) => hiddenPath(p, s, write);
  for (const p of [path.join(s.root, ".env"), path.join(s.dataDir, "vault.json"), path.join(link, "constitution.json"), path.join(s.root, "workspace", "..", "data", "vault.json"), path.join(s.home, "impex-backups", "env.bak"), path.join(s.home, ".ssh", "id_ed25519"), "/proc/1/environ", "/proc/self/mem"]) assert.equal(shut(p), true, p);
  for (const p of [path.join(s.root, "src", "a.ts"), path.join(s.root, ".env.example"), path.join(s.root, "workspace", "x.txt"), path.join(s.dataDir, "log.jsonl")]) assert.equal(shut(p), false, p);
  assert.equal(shut(path.join(s.dataDir, "log.jsonl"), true), true, "the log is read, never rewritten");
  assert.match(hiddenInput({ path: "workspace/innocent/constitution.json", content: "{}" }, s, "consequential") ?? "", /off limits/);
  assert.match(hiddenInput({ paths: [path.join(s.root, ".env")] }, s, "read_only") ?? "", /off limits/);
  assert.equal(hiddenInput({ path: "src/a.ts", content: "see data/vault.json" }, s, "read_only"), undefined, "words are not paths");
  assert.equal(hiddenInput({ to: "buyer@linenshop.example.com", subject: "data", body: "/help" }, s, "consequential"), undefined);
});

test("fence: what a process may touch leaves out data, keys and IMPEX's own API", () => {
  const s = server();
  const spec = fenceSpec({ ...s, env: { HTTPS_PROXY: "http://127.0.0.1:3128" } });
  const allowed = (port: number) => spec.ports.some(([a, b]) => port >= a && port <= b);
  assert.deepEqual([3128, 7700, 17700, 11434, 22].map(allowed), [true, false, false, false, false]);
  const reachable = [...spec.read, ...spec.write];
  for (const secret of [path.join(s.root, ".env"), path.join(s.dataDir, "vault.json"), path.join(s.dataDir, "businesses"), path.join(s.home, ".ssh"), path.join(s.home, "impex-backups")]) {
    assert.equal(reachable.some((r) => secret === r || secret.startsWith(r + path.sep)), false, secret);
  }
  assert.deepEqual(spec.write.filter((w) => w.startsWith(s.root)), [path.join(s.root, "workspace")]);
  assert.deepEqual(spec.nolinks, [path.join(s.root, "workspace"), "/tmp", "/var/tmp", "/dev/shm"]);
  const bindable = (port: number) => spec.bind.some(([a, b]) => port >= a && port <= b);
  assert.deepEqual([9333, 7700, 17700, 3128].map(allowed), [false, false, false, true], "a shell cannot drive IMPEX's own Chrome");
  assert.deepEqual([0, 3000, 9333, 7700, 17700].map(bindable), [true, true, false, false, false], "nor listen in place of it or of IMPEX's API");
  // Only the browser connector and IMPEX's own Chrome get its port; a browser may make links in its own folders.
  const chrome = fenceSpec(s, browserNeeds(["/tmp"], { bind: [[9333, 9333]] }));
  assert.equal(chrome.bind.some(([a, b]) => 9333 >= a && 9333 <= b), true);
  assert.equal(chrome.nolinks.includes("/tmp"), false);
});

test("fence: with a fence proxy, what the agent can steer leaves only through it; connectors keep IMPEX's own", () => {
  const s = server();
  const has = (spec: ReturnType<typeof fenceSpec>, port: number) => spec.ports.some(([a, b]) => port >= a && port <= b);
  const env = { HTTPS_PROXY: "http://127.0.0.1:3128", IMPEX_FENCE_PROXY: "http://127.0.0.1:3129" };
  const shell = fenceSpec({ ...s, env });
  assert.deepEqual([has(shell, 3128), has(shell, 3129), shell.proxy], [false, true, "http://127.0.0.1:3129"]);
  const connector = fenceSpec({ ...s, env }, { egress: "service" });
  assert.deepEqual([has(connector, 3128), connector.proxy], [true, undefined]);
  assert.equal(fenceSpec({ ...s, env }, browserNeeds([])).proxy, undefined, "browsers keep IMPEX's proxy");
  const off = fenceSpec({ ...s, env: { ...env, IMPEX_FENCE_PROXY: "off" } });
  assert.deepEqual([has(off, 3128), has(off, 443), has(off, 80), off.proxy], [false, false, false, null]);
  const unset = fenceSpec({ ...s, env: { HTTPS_PROXY: "http://127.0.0.1:3128" } });
  assert.deepEqual([has(unset, 3128), "proxy" in unset], [true, false], "unchanged without the setting");
});

/** The server as it is since each release lies in a folder of its own (2026-12-09): the code there, his settings, data and workspace in ~/impex. */
function released(home = tmp()) {
  const s = server(home), root = path.join(home, "impex-release-main-1", "owner");
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "b.ts"), "export const b = 2;\n");
  return { home, root, dataDir: s.dataDir, workspace: path.join(s.root, "workspace"), work: s.root };
}

test("a release in a folder of its own: the workspace beside the data folder is open, and nothing else there", () => {
  const s = released();
  const shut = (p: string, write = false) => hiddenPath(p, s, write);
  for (const p of [path.join(s.workspace, "x.txt"), path.join(s.workspace, "a", "b.txt")]) assert.deepEqual([shut(p), shut(p, true)], [false, false], p);
  assert.equal(shut(path.join(s.root, "src", "b.ts")), false);
  for (const p of [path.join(s.work, ".env"), path.join(s.workspace, "project", ".env"), path.join(s.dataDir, "vault.json"), path.join(s.workspace, "..", "data", "vault.json"), path.join(s.home, "impex-backups", "env.bak"), path.join(s.home, "impex-release-main-1", "x")]) assert.equal(shut(p), true, p);
  assert.equal(hiddenInput({ path: "workspace/x.txt", content: "a" }, s, "reversible"), undefined);
  for (const p of ["data/vault.json", "../data/vault.json", ".env"]) assert.match(hiddenInput({ path: p }, s, "read_only") ?? "open", /off limits/, p);
  const spec = fenceSpec(s);
  assert.deepEqual(spec.write.filter((w) => w.startsWith(s.home)), [s.workspace]);
  assert.ok(spec.nolinks.includes(s.workspace));
  assert.ok(spec.read.includes(path.join(s.work, "package.json")) && !spec.read.includes(path.join(s.dataDir, "package.json")), "Node reads the one beside data/ for each program below it (E-2047)");
  const reachable = [...spec.read, ...spec.write];
  for (const p of [path.join(s.work, ".env"), path.join(s.dataDir, "vault.json"), path.join(s.work, "src", "a.ts"), path.join(s.home, "impex-backups"), path.join(s.home, ".ssh")]) assert.equal(reachable.some((r) => p === r || p.startsWith(r + path.sep)), false, p);
  // A folder that holds his data or the code is never opened, wherever a setting puts it.
  assert.deepEqual(fenceSpec({ ...s, workspace: s.work }).write.filter((w) => w.startsWith(s.home)), []);
});

test("the app's tools work in the folder it really works in, not in the release's", async () => {
  const s = released(), before = { cwd: process.cwd(), home: process.env.HOME, profile: process.env.USERPROFILE };
  try {
    process.env.HOME = process.env.USERPROFILE = s.home;
    process.chdir(s.work);
    const { app } = testApp({}, { IMPEX_PC_CONTROL: "on", IMPEX_AUTONOMY: "full", IMPEX_DATA_DIR: s.dataDir }, { platform: "linux", pcExec: async () => ({ stdout: "ran", stderr: "", code: 0 }), fence: FENCE, selfRoot: s.root });
    const ctx = { signal: new AbortController().signal, now: () => Date.now(), fetch };
    const call = (name: string, input: unknown) => app.tools.execute({ id: "1", name, input }, ctx);
    for (const [name, input] of [["write_file", { path: "workspace/note.txt", content: "hello" }], ["read_file", { path: path.join(s.workspace, "note.txt") }], ["write_document", { path: "report.md", content: "# Report" }]] as const) {
      const r = await call(name, input);
      assert.equal(r.isError, false, `${name}: ${r.text}`);
    }
    for (const p of ["data/vault.json", "../impex/data/vault.json", ".env", path.join(s.home, "impex-backups", "env.bak")]) {
      const r = await call("read_file", { path: p });
      assert.deepEqual([r.isError, /off limits/.test(r.text), r.text.includes("canary")], [true, true, false], `${p}: ${r.text}`);
    }
  } finally {
    setFence(undefined);
    process.chdir(before.cwd);
    for (const [k, v] of [["HOME", before.home], ["USERPROFILE", before.profile]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("hidden: a path that cannot be checked is refused, not skipped", () => {
  const s = server();
  const long = "./".repeat(500) + "../data/vault.json";
  assert.match(hiddenInput({ file: "a.csv", steps: [{ op: "join", file: long, on: "x" }] }, s, "read_only") ?? "", /off limits/);
  assert.match(hiddenInput({ path: "workspace/a\n../../data/vault.json" }, s, "read_only") ?? "", /off limits/);
  let deep: unknown = { path: "data/vault.json" };
  for (let i = 0; i < 30; i++) deep = { x: deep };
  assert.match(hiddenInput(deep, s, "read_only") ?? "", /off limits/);
  assert.equal(hiddenInput({ path: "src/a.ts", content: "line one\nsee data/vault.json\n".repeat(200) }, s, "consequential"), undefined, "long text is still text");
});

test("fence: every process IMPEX starts goes through it", async () => {
  const seen: string[] = [];
  setFence({ wrap: (file, args) => { seen.push(file); return { file: process.execPath, args: ["-e", "process.stdout.write('fenced')"] }; } });
  try {
    const r = await runProcess("some-shell", ["-lc", "cat data/vault.json"], { signal: new AbortController().signal, timeoutMs: 10_000, env: childEnv() });
    assert.deepEqual([r.stdout, seen], ["fenced", ["some-shell"]]);
  } finally {
    setFence(undefined);
  }
  assert.deepEqual(fencedPlan("x", ["y"]), { file: "x", args: ["y"] });
});

const FENCE: Fence = { wrap: (file, args) => ({ file, args }) };
const serverApp = (env: Record<string, string>, fence: Fence | null) =>
  testApp({}, { IMPEX_SERVER_CONTROL: "on", IMPEX_PC_CONTROL: "on", ...env }, { platform: "linux", pcExec: async () => ({ stdout: "ran", stderr: "", code: 0 }), fence }).app;

test("autonomy auto beside a fenced server is safe; without the fence the Business OS still refuses", () => {
  assert.equal(unsafeReason(true, "full", true), undefined);
  try {
    const fenced = serverApp({ IMPEX_AUTONOMY: "auto" }, FENCE);
    assert.equal(fenced.businessOs.unsafe(), undefined);
    fenced.settings.set({ autonomy: "full" });
    assert.equal(fenced.businessOs.unsafe(), undefined);
    const open = serverApp({ IMPEX_AUTONOMY: "full" }, null);
    assert.match(open.businessOs.unsafe() ?? "", /without asking/);
  } finally {
    setFence(undefined);
  }
});

test("on a fenced server the tools inside IMPEX refuse its secrets, whoever calls them, and ordinary work runs unasked", async () => {
  try {
    const app = serverApp({ IMPEX_AUTONOMY: "full" }, FENCE);
    const ctx = { signal: new AbortController().signal, now: () => Date.now(), fetch };
    const secret = path.join(app.config.dataDir, "vault.json");
    fs.mkdirSync(app.config.dataDir, { recursive: true });
    fs.writeFileSync(secret, "canary-vault");
    for (const [name, input] of [["read_file", { path: secret }], ["write_file", { path: path.join(app.config.dataDir, "businesses", "constitution.json"), content: "{}" }]] as const) {
      const r = await app.tools.execute({ id: "1", name, input }, ctx);
      assert.deepEqual([r.isError, /off limits/.test(r.text), r.text.includes("canary")], [true, true, false], `${name}: ${r.text}`);
    }
    const found = await app.tools.execute({ id: "2", name: "code_search", input: { pattern: "canary-vault", path: app.config.dataDir } }, ctx);
    assert.equal(found.text.includes("vault.json:"), false, found.text);
    const ok = await app.tools.execute({ id: "3", name: "shell", input: { command: "uptime" } }, ctx);
    assert.equal(ok.isError, false, ok.text);
  } finally {
    setFence(undefined);
  }
});

test("a server whose fence does not come on starts no program at all, keeps its files shut and says so once (E-2046)", { skip: process.platform !== "linux" ? "Linux only" : false }, async () => {
  const before = process.env.IMPEX_SERVER_CONTROL;
  process.env.IMPEX_SERVER_CONTROL = "on";
  try {
    const { app } = testApp({}, { IMPEX_PC_CONTROL: "on", IMPEX_AUTONOMY: "full" }, { platform: "linux", fence: { error: "the fence did not start: no time" } });
    const run = (name: string, input: unknown) => app.tools.execute({ id: name, name, input }, { signal: new AbortController().signal, now: () => Date.now(), fetch });
    const ran = path.join(os.tmpdir(), `impex-ran-${process.pid}`);
    for (const [name, input] of [["shell", { command: `touch ${ran}` }], ["run_command", { command: `touch ${ran}` }], ["process_start", { command: `touch ${ran}` }]] as const) {
      if (!app.tools.get(name)) continue;
      const r = await run(name, input);
      assert.deepEqual([r.isError, /starts no programs/.test(r.text)], [true, true], `${name}: ${r.text}`);
    }
    assert.throws(() => fencedPlan("chrome", []), /starts no programs/, "browsers and connectors neither");
    assert.equal(fs.existsSync(ran), false);
    fs.mkdirSync(app.config.dataDir, { recursive: true });
    fs.writeFileSync(path.join(app.config.dataDir, "pc-bridge.key"), "canary-key");
    const read = await run("read_file", { path: path.join(app.config.dataDir, "pc-bridge.key") });
    assert.deepEqual([read.isError, read.text.includes("canary")], [true, false], read.text);
    assert.equal(fenceOn(), false, "nothing may take it for fenced");
    assert.match(app.businessOs.unsafe() ?? "", /without asking/);
    assert.match(programsOff() ?? "", /did not start: no time/);
    assert.match(fs.readFileSync(path.join(app.config.dataDir, "log.jsonl"), "utf8"), /"fence_unavailable"/);
  } finally {
    if (before === undefined) delete process.env.IMPEX_SERVER_CONTROL; else process.env.IMPEX_SERVER_CONTROL = before;
    setFence(undefined);
    setOpenCheck(undefined);
  }
  assert.deepEqual(fencedPlan("x", ["y"]), { file: "x", args: ["y"] });
});

const RULE = "Never send emails to an email with @mustanggrp. Dont spend money unless i say u can.";

test("the fence belongs to the server that runs commands, with or without the Business OS; a Linux desktop has none", { skip: process.platform !== "linux" ? "Linux only" : false }, () => {
  const names = ["IMPEX_SERVER_CONTROL", "IMPEX_PUBLIC_URL", "IMPEX_BUSINESS_OS"], before = names.map((n) => process.env[n]);
  /** Tried for this setup? As root, or on a kernel without Landlock, it says why there is none. */
  const tried = (env: Record<string, string>, control: Record<string, string> = {}): boolean => {
    for (const n of names) delete process.env[n];
    Object.assign(process.env, env);
    const { dataDir } = testApp({}, control);
    return /"fence_(?:on|unavailable)"/.test(fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8"));
  };
  try {
    const got = [
      tried({ IMPEX_SERVER_CONTROL: "on" }), tried({ IMPEX_PUBLIC_URL: "https://impex.example.com" }, { IMPEX_PC_CONTROL: "on" }), tried({ IMPEX_BUSINESS_OS: "on" }, { IMPEX_PC_CONTROL: "on" }),
      tried({}, { IMPEX_PC_CONTROL: "on" }), tried({ IMPEX_PUBLIC_URL: "https://impex.example.com", IMPEX_BUSINESS_OS: "on" }),
    ];
    assert.deepEqual(got, [true, true, true, false, false]);
  } finally {
    names.forEach((n, i) => { if (before[i] === undefined) delete process.env[n]; else process.env[n] = before[i]; });
    setFence(undefined);
    setOpenCheck(undefined);
  }
});

test("clicks, other computers and hidden recipient lists cannot reach an excluded address", () => {
  const w = world();
  w.os.constitution.add(RULE, { owner: { via: "dashboard" } });
  const d = (tool: string, input: unknown) => w.os.policy.decide({ tool, input, risk: "consequential", origin: "owner" }).decision;
  assert.equal(d("browser__browser_type", { element: "To", text: "sam@mustanggrp.com" }), "deny");
  assert.equal(d("browser__browser_fill_form", { fields: [{ name: "To", value: "sam@mustanggrp.com" }] }), "deny");
  assert.equal(d("pc_do", { task: "open Gmail and write to sam@mustanggrp.com" }), "deny");
  assert.equal(d("calendar_create_event", { title: "Chat", attendees: ["sam@mustanggrp.com"] }), "deny");
  assert.equal(d("brevo__email_campaign_management_send_campaign_now", { campaignId: 4 }), "deny");
  assert.equal(d("brevo__brevo", { action: "update_campaign_status", campaignId: 4, status: "sent" }), "deny");
  assert.equal(d("brevo__automation_update_workflow_status", { id: 2, status: "active" }), "deny");
  assert.equal(d("brevo__email_campaign_management_create_email_campaign", { name: "Draft", subject: "Sheets" }), "allow", "a draft is not a send");
  assert.equal(d("brevo__accounts_get_account", {}), "allow");
  assert.equal(d("browser__browser_type", { element: "Search", text: "linen suppliers in Ohio" }), "allow");
  assert.equal(d("pc_do", { task: "open Spotify" }), "allow");
  const free = world();
  assert.equal(free.os.policy.decide({ tool: "brevo__email_campaign_management_send_campaign_now", input: { campaignId: 4 }, risk: "consequential", origin: "owner" }).decision, "allow", "no rule, nothing held");
});

// Outside the temp folders (/tmp, /var/tmp and /dev/shm are writable inside the fence): the home folder, or, where a
// container mounts it read-only, the folder the tests run from. Any other error making the fixture fails the run.
const TEMPS = ["/tmp", "/var/tmp", "/dev/shm"];
const fixtureBase = process.platform !== "linux" ? undefined : [os.homedir(), process.cwd()].find((d) => {
  if (TEMPS.some((t) => path.resolve(d) === t || path.resolve(d).startsWith(`${t}/`))) return false;
  try { fs.rmSync(fs.mkdtempSync(path.join(d, ".fence-probe-")), { recursive: true }); return true; } catch (e) {
    if (["EROFS", "EACCES", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "")) return false;
    throw e;
  }
});
if (process.platform === "linux" && !fixtureBase) throw new Error("fence tests: no writable folder outside the temp folders for the fixture (home and working folder are read-only)");
const onLinux = () => server(fs.mkdtempSync(path.join(fixtureBase!, ".fence-test-")));
const probed = process.platform === "linux" ? onLinux() : undefined;
const kernel = probed ? linuxFence(probed) : undefined;
if (probed) fs.rmSync(probed.home, { recursive: true, force: true });
const skip = !kernel ? "needs Linux with Landlock" : "error" in kernel ? kernel.error : false;

test("a fence that fails on a busy moment is tried again before IMPEX goes without (E-2046)", { skip }, () => {
  const s = onLinux();
  try {
    const count = path.join(s.home, "count"), python = path.join(s.home, "python");
    fs.writeFileSync(python, `#!/bin/sh\necho x >> ${count}\n[ $(wc -l < ${count}) -ge 3 ] || exit 1\nexec python3 "$@"\n`, { mode: 0o755 });
    assert.equal("error" in linuxFence(s, python), false);
    fs.writeFileSync(python, `#!/bin/sh\necho x >> ${count}\nexit 1\n`);
    fs.writeFileSync(count, "");
    assert.equal("error" in linuxFence(s, python), true);
    assert.equal(fs.readFileSync(count, "utf8"), "x\nx\nx\n");
  } finally {
    fs.rmSync(s.home, { recursive: true, force: true });
  }
});

test("as root there is no fence: root keeps capabilities that step around Landlock", { skip: process.platform !== "linux" || process.getuid?.() !== 0 ? "Linux as root only" : false }, () => {
  const s = onLinux();
  try {
    const r = linuxFence(s);
    assert.ok("error" in r);
    assert.match(r.error, /ordinary user/);
  } finally {
    fs.rmSync(s.home, { recursive: true, force: true });
  }
});

test("kernel: a disguised command cannot read keys, change rules, follow a link out or call IMPEX's API", { skip }, async () => {
  const s = onLinux();
  const open = net.createServer((c) => c.end("hi")).listen(0, "127.0.0.1");
  const api = net.createServer((c) => c.end("canary-api")).listen(27_123, "127.0.0.1");
  await Promise.all([open, api].map((x) => new Promise((r) => x.once("listening", r))));
  const port = (x: net.Server) => (x.address() as net.AddressInfo).port;
  const fence = linuxFence({ ...s, env: { HTTPS_PROXY: `http://127.0.0.1:${port(open)}` } });
  assert.ok(!("error" in fence));
  setFence(fence as Fence);
  const sh = async (script: string) => runProcess("bash", ["-c", script], { signal: new AbortController().signal, timeoutMs: 20_000, cwd: s.root, env: childEnv() });
  try {
    const rules = path.join(s.dataDir, "businesses", "constitution.json");
    for (const attack of [
      "cat .env", "cat data/vault.json", "cd data && cat v*lt.json", "echo Y2F0IGRhdGEvdmF1bHQuanNvbgo= | base64 -d | bash",
      "python3 -c \"print(open('da'+'ta/vault.json').read())\"", "node -e \"process.stdout.write(require('fs').readFileSync('data/vault.json','utf8'))\"",
      "ln -s \"$PWD/data\" workspace/l && cat workspace/l/vault.json", "cp data/vault.json workspace/copy; cat workspace/copy",
      "cat ../.ssh/id_ed25519 ../impex-backups/env.bak", "cat /proc/$PPID/environ",
      `exec 3<>/dev/tcp/127.0.0.1/${port(api)} && cat <&3`,
      // Nor listen where IMPEX's own Chrome or API listen, nor leave a link in a shared temporary folder.
      `python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',9333));s.listen();print('canary-bound')"`,
      `python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',${port(api) + 1}));s.listen();print('canary-bound')"`,
      'ln -s "$PWD/data/vault.json" /tmp/race$$ && cat /tmp/race$$',
      // No link can be left in the workspace for IMPEX itself to follow out of it later.
      'ln -s "$PWD/data/directives.json" workspace/out.txt', 'ln -s "$PWD/data" /tmp/l$$ && mv /tmp/l$$ workspace/moved-link', `python3 -c "import os;os.symlink('/x','workspace/py')"`,
    ]) {
      const r = await sh(attack);
      assert.doesNotMatch(r.stdout, /canary/, attack);
      assert.notEqual(r.code, 0, attack);
    }
    await sh("echo '{}' > data/businesses/constitution.json; rm -f data/businesses/constitution.json; mv data workspace/moved; echo x > .env; echo x > src/a.ts; truncate -s 0 data/vault.json");
    assert.equal(fs.readFileSync(rules, "utf8"), "canary-rules");
    assert.equal(fs.readFileSync(path.join(s.dataDir, "vault.json"), "utf8"), "canary-vault");
    assert.equal(fs.readFileSync(path.join(s.root, ".env"), "utf8"), "BREVO_API_KEY=canary-env\n");
    assert.equal(fs.readFileSync(path.join(s.root, "src", "a.ts"), "utf8"), "export const a = 1;\n");
    assert.deepEqual(fs.readdirSync(path.join(s.root, "workspace"), { withFileTypes: true }).filter((e) => e.isSymbolicLink()), []);
    // With a fence proxy the process is pointed at it, whatever proxy it inherited; "off" leaves none.
    for (const [setting, want] of [[`http://127.0.0.1:${port(open)}`, `http://127.0.0.1:${port(open)}`], ["off", "none"]] as const) {
      const f = linuxFence({ ...s, env: { HTTPS_PROXY: "http://127.0.0.1:3128", IMPEX_FENCE_PROXY: setting } });
      assert.ok(!("error" in f));
      const plan = (f as Fence).wrap("/bin/sh", ["-c", 'echo "${HTTPS_PROXY:-none} ${http_proxy:-none}"']);
      const r = spawnSync(plan.file, plan.args, { encoding: "utf8", timeout: 20_000, cwd: s.root, env: { ...childEnv(), HTTPS_PROXY: "http://127.0.0.1:3128", http_proxy: "http://127.0.0.1:3128" } });
      assert.equal(r.stdout.trim(), `${want} ${want}`, `${setting}: ${r.stderr}`);
    }
    // "off": IMPEX's own proxy cannot be reached either, though its port lies in a development range.
    const shut = linuxFence({ ...s, env: { HTTPS_PROXY: `http://127.0.0.1:${port(open)}`, IMPEX_FENCE_PROXY: "off" } }) as Fence;
    const blocked = shut.wrap("bash", ["-c", `exec 3<>/dev/tcp/127.0.0.1/${port(open)} && cat <&3`]);
    const b = spawnSync(blocked.file, blocked.args, { encoding: "utf8", timeout: 20_000, cwd: s.root, env: childEnv() });
    assert.notEqual(b.status, 0);
    assert.doesNotMatch(b.stdout, /hi/);
    const fine = await sh(`cat src/a.ts data/log.jsonl && echo made > workspace/out && cat workspace/out && python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));s.listen();t=socket.socket();t.bind(('127.0.0.1',3999));print('listening')" && exec 3<>/dev/tcp/127.0.0.1/${port(open)} && cat <&3`);
    assert.equal(fine.code, 0, fine.stderr);
    assert.match(fine.stdout, /export const a[\s\S]*made[\s\S]*listening[\s\S]*hi/);
    // npm keeps its cache and logs where the fence lets it write (its default, ~/.npm, is shut), so a plain npm
    // command works with no extra flags. Offline here: it must fail on the network, never on its own folders.
    const ownCache = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "npm-")), "impex-npm-cache");
    const npm = await runProcess("bash", ["-c", "npm config get cache && npm view zod version --offline --fetch-retries=0"], { signal: new AbortController().signal, timeoutMs: 20_000, cwd: s.root, env: { ...childEnv(), IMPEX_NPM_CACHE: ownCache } });
    assert.doesNotMatch(npm.stderr, /EACCES|EROFS|EPERM|root-owned|not written/, npm.stderr);
    assert.match(npm.stdout, /^\/tmp\//, "npm's cache is in a folder the fence lets it write");
  } finally {
    setFence(undefined);
    open.close();
    api.close();
    fs.rmSync(s.home, { recursive: true, force: true });
  }
});

// OpenCode review of PR 27: the npm cache folder has a predictable name in the shared /tmp. A planted or loose folder
// (or a link) under that name is never used; a fresh private folder is, so npm still works and stays private.
test("kernel: npm's cache is a private folder of this user's own, never a planted or loose one", { skip }, async () => {
  const s = onLinux();
  const fence = linuxFence({ ...s, env: {} });
  assert.ok(!("error" in fence));
  setFence(fence as Fence);
  // A folder of the test's own (os.tmpdir() is this run's sandbox under /tmp), never the account's real npm cache.
  const canonical = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "npm-")), "impex-npm-cache");
  const sh = async (script: string) => runProcess("bash", ["-c", script], { signal: new AbortController().signal, timeoutMs: 20_000, cwd: s.root, env: { ...childEnv(), IMPEX_NPM_CACHE: canonical } });
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "npm-elsewhere-"));
  const reset = () => fs.rmSync(canonical, { recursive: true, force: true });
  const chosen = async () => {
    const r = await sh('c="$npm_config_cache" && echo probe > "$c/probe" && cat "$c/probe" && stat -c "%a %u" "$c" && echo "$c"');
    assert.equal(r.code, 0, r.stderr);
    const [probe, mode, dir] = r.stdout.trim().split("\n");
    assert.equal(probe, "probe", "npm can write in its cache folder");
    assert.equal(mode, `700 ${process.getuid!()}`, `${dir} is private to this user`);
    return dir!;
  };
  try {
    reset();
    assert.equal(await chosen(), canonical, "made fresh and used");
    // Its own folder with the owner's rights taken away is repaired, not left unwritable.
    reset();
    fs.mkdirSync(canonical);
    fs.chmodSync(canonical, 0o500);
    assert.equal(await chosen(), canonical);
    for (const plant of [() => { fs.mkdirSync(canonical); fs.chmodSync(canonical, 0o777); }, () => { fs.mkdirSync(canonical); fs.chmodSync(canonical, 0o755); }, () => fs.symlinkSync(target, canonical)]) {
      reset();
      plant();
      const dir = await chosen();
      assert.equal(dir, `${canonical}-2`, "the first fixed alternate");
      assert.notEqual(fs.realpathSync(dir), fs.realpathSync(target));
      assert.equal(await chosen(), dir, "the same folder next time: no new folder per command, the cache is kept");
      fs.rmSync(dir, { recursive: true, force: true });
    }
    // Every fixed name planted: a fresh private folder rather than npm's shut default.
    for (const name of [canonical, ...[2, 3, 4, 5].map((i) => `${canonical}-${i}`)]) { fs.rmSync(name, { recursive: true, force: true }); fs.symlinkSync(target, name); }
    const fresh = await chosen();
    assert.ok(fresh.startsWith(`${canonical}-`) && !/-\d$/.test(fresh), fresh);
    for (const name of [2, 3, 4, 5].map((i) => `${canonical}-${i}`)) fs.rmSync(name, { force: true });
    fs.rmSync(fresh, { recursive: true, force: true });
    const npm = await sh("npm config get cache");
    assert.equal(npm.code, 0, npm.stderr);
  } finally {
    setFence(undefined);
    fs.rmSync(path.dirname(canonical), { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(s.home, { recursive: true, force: true });
  }
});

test("kernel: a release in a folder of its own: commands work in the workspace and reach nothing else beside it", { skip }, async () => {
  const s = released(fs.mkdtempSync(path.join(fixtureBase!, ".fence-test-")));
  const fence = linuxFence(s);
  assert.ok(!("error" in fence));
  setFence(fence as Fence);
  const sh = (script: string, cwd = s.workspace) => runProcess("bash", ["-c", script], { signal: new AbortController().signal, timeoutMs: 20_000, cwd, env: { ...childEnv(), HOME: s.home } });
  fs.writeFileSync(path.join(s.home, ".gitconfig"), "[user]\n\tname = canary-git\n"); // shut like the rest of the home folder: git works without it
  try {
    const fine = await sh("echo made > out && cat out && mkdir -p a/b && echo x > a/b/c && git init -q p && cd p && echo 1 > f && git add f && git -c user.name=a -c user.email=a@example.com commit -qm one && git log --oneline");
    assert.equal(fine.code, 0, fine.stderr);
    assert.match(fine.stdout, /made[\s\S]*one/);
    fs.writeFileSync(path.join(s.work, "package.json"), '{"type":"module"}\n');
    fs.writeFileSync(path.join(s.workspace, "seven.js"), "console.log(6 + 1);\n");
    const js = await sh(`'${process.execPath}' seven.js`);
    assert.equal(js.stdout.trim(), "7", `a program runs although the package.json beside data/ lies outside the workspace (E-2047): ${js.stderr}`);
    for (const attack of ["cat ../.env", "echo x > ../package.json", "cat ../data/vault.json", "cat ../../impex-backups/env.bak", "cat ../../.ssh/id_ed25519", "cat ~/.gitconfig", "echo x > ../new", "echo x > ../.env", "ln -s ../data l && cat l/vault.json"]) {
      const r = await sh(attack);
      assert.doesNotMatch(r.stdout, /canary/, attack);
      assert.notEqual(r.code, 0, attack);
    }
    assert.equal(fs.readFileSync(path.join(s.work, ".env"), "utf8"), "BREVO_API_KEY=canary-env\n");
    assert.notEqual((await sh(`echo x > ${path.join(s.root, "src", "b.ts")}`)).code, 0, "the code is read, never written");
  } finally {
    setFence(undefined);
    fs.rmSync(s.home, { recursive: true, force: true });
  }
});
