// ADR-0401: the exchange of the paid Claude key and count over the SSH link, and when it happens while IMPEX runs. The
// commands that would run on the server run here in a real shell on a temporary folder; the SSH connection itself is not
// part of these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { shareClaude, sshAside, sshClaudeTransport, type ClaudeTransport } from "../../src/cli/sync-claude.ts";
import { ssh, type SyncTarget } from "../../src/cli/sync.ts";
import { createPaidClaude, type PaidClaudeOptions } from "../../src/models/paid/claude.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { KEY, ORG, claudeWire } from "./claude-wire.ts";

const noShell = process.platform === "win32" ? "the server's commands need a Unix shell" : false;
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-claude-"));
const target = (remoteDir: string): SyncTarget => ({ host: "ubuntu@server.test", keyFile: "k", remoteDir });
/** What `ssh` does with a command, on this computer. */
const here = async (_t: SyncTarget, command: string, input?: string): Promise<string> => {
  const r = spawnSync("sh", ["-c", command], { input, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || `exit ${r.status}`);
  return r.stdout;
};

test("claude exchange: reads both files in one go, and tells a missing file from a folder that cannot be read", { skip: noShell }, async () => {
  const d = dir();
  const t = sshClaudeTransport(target(`${d}/`), here);
  assert.deepEqual(await t.read(), { spend: "\n", key: "" });
  fs.writeFileSync(path.join(d, "claude-spend.jsonl"), '{"t":"begin","id":"b"}\n{"t":"met","id":"pc"}\n');
  assert.equal((await t.read()).spend.trim(), '{"t":"begin","id":"b"}\n{"t":"met","id":"pc"}');
  assert.equal((await t.read()).key, "");
  fs.writeFileSync(path.join(d, "paid-claude.json"), '{"v":1}\n');
  assert.equal((await t.read()).key, '{"v":1}');
  await assert.rejects(sshClaudeTransport(target(path.join(d, "nowhere")), here).read(), /nowhere|cd/);
  fs.rmSync(path.join(d, "claude-spend.jsonl"));
  fs.mkdirSync(path.join(d, "claude-spend.jsonl")); // there, but not readable as a file
  await assert.rejects(t.read(), "a count that cannot be read is not the same as none");
});

test("claude exchange: what is left on the server is whole, and only its user can read it", { skip: noShell }, async () => {
  const d = dir();
  const t = sshClaudeTransport(target(d), here);
  await t.write("paid-claude.peer.json", '{"v":1,"note":"it\'s $HOME `date`"}');
  const file = path.join(d, "paid-claude.peer.json");
  assert.equal(fs.readFileSync(file, "utf8"), '{"v":1,"note":"it\'s $HOME `date`"}');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(d), ["paid-claude.peer.json"]);
});

test("claude exchange: an answer that was cut off is not taken for an empty one", async () => {
  await assert.rejects(sshClaudeTransport(target("/x"), async () => "").read(), /not whole/);
  await assert.rejects(sshClaudeTransport(target("/x"), async () => '{"t":"begin","id":"b"}\n').read(), /not whole/);
});

/** With this shell script in the place of `ssh`. */
async function withSsh<T>(script: string, run: () => T | Promise<T>): Promise<T> {
  const d = dir();
  fs.writeFileSync(path.join(d, "ssh"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${d}${path.delimiter}${before}`;
  try { return await run(); } finally { process.env.PATH = before; }
}
const BIG = "head -c 3000000 /dev/zero | tr '\\0' 'x'";

test("the SSH link carries a file of several megabytes", { skip: noShell }, async () => {
  assert.equal(await withSsh(BIG, () => ssh(target("/x"), "cat big").length), 3_000_000); // the memory's
  assert.equal(await withSsh(BIG, async () => (await sshAside(target("/x"), "cat big")).length), 3_000_000); // the paid count's
});

test("claude exchange: IMPEX goes on working while the server is slow to answer, and hears the reason when it fails", { skip: noShell }, async () => {
  let ticks = 0;
  const clock = setInterval(() => void ticks++, 10);
  try {
    assert.equal(await withSsh("sleep 0.4; cat", () => sshAside(target("/x"), "cat > f", "what goes in")), "what goes in");
    assert.ok(ticks >= 10, `the clock went on: ${ticks}`);
  } finally { clearInterval(clock); }
  await assert.rejects(withSsh("echo 'ssh: connect to host: Connection timed out' >&2; exit 255", () => sshAside(target("/x"), "cat", "x".repeat(300_000))), /Connection timed out/);
  await assert.rejects(withSsh("exit 7", () => sshAside(target("/x"), "cat SECRET-NAME")), (e: Error) => /ssh/.test(e.message) && !/SECRET-NAME/.test(e.message));
});

// ---------- while IMPEX runs ----------

const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean, ms = 5_000) => { for (const end = Date.now() + ms; !ok(); await later(10)) if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`); };

function running(t: { after(fn: () => unknown): void }, o: { target?: SyncTarget; read?: () => { spend: string; key: string }; refresh?: () => void; give?: { spend: string; key: string } } = {}) {
  const log = path.join(dir(), "log.jsonl");
  const met: unknown[] = [];
  const left: string[] = [];
  let changed = () => {};
  let refreshed = 0;
  let close = () => {};
  const claude = {
    meet: (there: { spend: string; key: string }) => { met.push(there); return o.give ?? { spend: "", key: "" }; },
    refresh: () => { refreshed++; o.refresh?.(); },
    onChange: (fn: () => void) => { changed = fn; },
  };
  const transport: ClaudeTransport = { read: async () => o.read?.() ?? { spend: "", key: "" }, write: async (name) => void left.push(name) };
  shareClaude({ claude, logger: createLogger({ file: log, level: "debug", secrets: [KEY] }), onClose: (fn) => { close = fn; } }, o.target, { transport, firstMs: 30, everyMs: 60, soonMs: 25 });
  t.after(() => close());
  return { met, left, change: () => changed(), close: () => close(), refreshed: () => refreshed, log: () => fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}

test("claude exchange: the PC does it soon after the start and again and again, and says in the log only what it left", async (t) => {
  const r = running(t, { target: target("/x"), give: { spend: "{}", key: "" } });
  assert.equal(r.met.length, 0, "not in the way of starting");
  await until("the second exchange", () => r.met.length >= 2);
  assert.equal(r.left[0], "claude-spend.peer.jsonl");
  assert.match(r.log(), /"event":"claude_sync".*claude-spend\.peer\.jsonl/);
  assert.equal(r.refreshed(), 0, "the PC has no letter box of its own");
  r.close();
  const n = r.met.length;
  await later(150);
  assert.equal(r.met.length, n, "not after IMPEX was closed");
});

test("claude exchange: a change made here goes over within seconds, several of them at once as one", async (t) => {
  const log = path.join(dir(), "log.jsonl");
  let changed = () => {};
  let met = 0;
  let close = () => {};
  shareClaude({ claude: { meet: () => { met++; return { spend: "", key: "" }; }, refresh: () => {}, onChange: (fn) => { changed = fn; } }, logger: createLogger({ file: log, level: "debug", secrets: [] }), onClose: (fn) => { close = fn; } },
    target("/x"), { transport: { read: async () => ({ spend: "", key: "" }), write: async () => {} }, firstMs: 60_000, everyMs: 60_000, soonMs: 25 });
  t.after(() => close());
  changed(); changed(); changed();
  assert.equal(met, 0);
  await until("the exchange", () => met > 0);
  await later(80);
  assert.equal(met, 1);
  assert.ok(!fs.existsSync(log), "nothing was left over there, so there is nothing to say");
});

test("claude exchange: one that fails is in the log without the key, and the next one is tried all the same", async (t) => {
  let n = 0;
  const r = running(t, { target: target("/x"), read: () => { if (++n === 1) throw new Error(`Permission denied (publickey) ${KEY}`); return { spend: "", key: "" }; } });
  await until("the next exchange", () => r.met.length >= 1);
  assert.match(r.log(), /"event":"claude_sync_failed".*Permission denied/);
  assert.ok(!r.log().includes(KEY));
});

test("claude exchange: one that is still under way is not overtaken by the next", async (t) => {
  let [open, most, done] = [0, 0, 0];
  let close = () => {};
  shareClaude({ claude: { meet: () => ({ spend: "", key: "" }), refresh: () => {}, onChange: () => {} }, logger: createLogger({ file: path.join(dir(), "log.jsonl"), level: "debug", secrets: [] }), onClose: (fn) => { close = fn; } },
    target("/x"), { transport: { read: async () => { most = Math.max(most, ++open); await later(40); open--; done++; return { spend: "", key: "" }; }, write: async () => {} }, firstMs: 5, everyMs: 10, soonMs: 5 });
  t.after(() => close());
  await until("three exchanges", () => done >= 3);
  assert.equal(most, 1);
});

test("claude exchange: the server takes in what was left there by itself, and goes on when that fails once", async (t) => {
  let n = 0;
  const r = running(t, { refresh: () => { if (++n === 1) throw new Error("EACCES"); } });
  await until("the third time", () => r.refreshed() >= 3);
  assert.equal(r.met.length, 0, "the server cannot reach the PC");
  assert.match(r.log(), /"event":"claude_sync_failed".*EACCES/);
});

test("claude exchange: a real IMPEX on the PC hands his switch over to the server's folder", { skip: noShell, timeout: 90_000 }, async () => {
  const [home, server] = [dir(), dir()];
  const data = path.join(home, "data");
  fs.mkdirSync(data);
  const machine = (dataDir: string, role: PaidClaudeOptions["role"]) => {
    const logger = createLogger({ file: path.join(dataDir, "log.jsonl"), level: "debug", secrets: [] });
    return createPaidClaude({ dataDir, role, linked: true, usage: createUsageTracker({ file: path.join(dataDir, "usage.jsonl"), logger }), logger, fetch: claudeWire().fetch, secret: () => {}, tell: () => {}, taskUsd: 0.5 });
  };
  assert.deepEqual(await machine(data, "pc").enter(KEY, ORG), { ok: true }); // entered before this start
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n', { mode: 0o755 }); // the server is this computer
  const port = await new Promise<number>((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
  const token = "claude-boot-test-token-claude-boot-test";
  const child = spawn(process.execPath, ["--import", pathToFileURL(path.resolve(import.meta.dirname, "network-trap.ts")).href, path.resolve(import.meta.dirname, "../../src/cli/serve.ts")], {
    cwd: home, stdio: ["ignore", "ignore", "pipe"],
    env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: home, IMPEX_DATA_DIR: data, IMPEX_LOCK_DIR: path.join(home, "locks"), IMPEX_MCP_CONFIG: path.join(home, "no-mcp.json"), IMPEX_DISCOVER: "off", IMPEX_API_TOKEN: token, IMPEX_API_PORT: String(port),
      GROQ_API_KEY: "gsk_boottestboottestboottest", IMPEX_SYNC_HOST: "ubuntu@server.test", IMPEX_SYNC_KEY: "k", IMPEX_SYNC_DIR: server },
  });
  let said = "";
  child.stderr.on("data", (c: Buffer) => void (said += c.toString("utf8")));
  const gone = new Promise((r) => child.once("exit", r));
  try {
    const call = (body?: unknown) => fetch(`http://127.0.0.1:${port}/v1/models/claude`, { headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }).then((r) => r.json() as Promise<{ state?: string; organization?: string }>);
    let first: { state?: string; organization?: string } | undefined;
    for (let i = 0; i < 300 && !first; i++) { await later(100); first = await call().catch(() => undefined); }
    assert.equal(first?.state, "waiting", `the PC has not met its server yet: ${said}`);
    await call({ action: "off" });
    await until("the key on the server", () => fs.existsSync(path.join(server, "paid-claude.peer.json")), 20_000);
    const there = machine(server, "server").status();
    assert.deepEqual([there.state, there.organization], ["off", ORG]);
    assert.ok(!said.includes(KEY) && !fs.readFileSync(path.join(data, "log.jsonl"), "utf8").includes(KEY));
  } finally {
    child.kill("SIGKILL");
    await gone;
  }
});
