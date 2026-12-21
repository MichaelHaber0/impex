// E-414: src/cli/serve.ts (the entry point of `npm run serve`) was never loaded by a test. This boots the real process on
// a free port with every outbound connection refused and recorded (network-trap.ts), reads /health and checks the
// token wall. Nothing here reaches the network: with model discovery off (IMPEX_DISCOVER=off) the start-up makes no attempt at all, and
// with them on (the default) it tries only the model lists, is refused, and still serves. The start-up time and the
// default request size are measured in docs/engineering/ISSUES.md (E-414).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { testApp } from "./helpers.ts";

const SERVE = path.resolve(import.meta.dirname, "../../src/cli/serve.ts");
const TRAP = pathToFileURL(path.resolve(import.meta.dirname, "network-trap.ts")).href; // --import takes a URL: "D:\\..." is read as one on Windows
const TOKEN = "boot-test-token-boot-test-token-1234";

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

interface Boot { health: unknown; unauthorized: number; wrongToken: number; readyMs: number; trapped: string[]; exitCode: number | null; stderr: string; }

/** Start serve.ts alone in a fresh folder (own HOME, no .env, no MCP servers), wait for /health, then stop it. `keep` reuses a folder and leaves it. */
async function boot(extra: Record<string, string>, o: { keep?: string; signal?: NodeJS.Signals } = {}): Promise<Boot> {
  const dir = o.keep ?? fs.mkdtempSync(path.join(os.tmpdir(), "impex-serve-"));
  const port = await freePort();
  const trapLog = path.join(dir, "trap.log");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, TRAP_LOG: trapLog,
    IMPEX_DATA_DIR: path.join(dir, "data"), IMPEX_LOCK_DIR: path.join(dir, "locks"), IMPEX_MCP_CONFIG: path.join(dir, "no-mcp.json"),
    IMPEX_API_TOKEN: TOKEN, IMPEX_API_PORT: String(port), ...extra,
  };
  const t0 = performance.now();
  const child = spawn(process.execPath, ["--import", TRAP, SERVE], { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (c: Buffer) => void (stderr += c.toString("utf8")));
  let gone = false;
  const exited = new Promise<number | null>((r) => child.once("exit", (code) => { gone = true; r(code); }));
  try {
    let health: unknown;
    let readyMs = -1;
    for (let i = 0; i < 200 && readyMs < 0 && !gone; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`);
        if (r.ok) { health = await r.json(); readyMs = performance.now() - t0; }
      } catch { /* not listening yet */ }
      if (readyMs < 0) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(readyMs >= 0, `serve.ts never answered /health. stderr:\n${stderr}`);
    const post = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers, body: "{}" }).then((r) => r.status);
    const unauthorized = await post({});
    const wrongToken = await post({ authorization: "Bearer not-the-token-not-the-token-0000" });
    child.kill(o.signal ?? "SIGTERM");
    const exitCode = await Promise.race([exited, new Promise<null>((r) => setTimeout(() => r(null), 10_000))]);
    const trapped = fs.existsSync(trapLog) ? fs.readFileSync(trapLog, "utf8").split("\n").filter(Boolean) : [];
    return { health, unauthorized, wrongToken, readyMs, trapped, exitCode, stderr };
  } finally {
    child.kill("SIGKILL");
    await exited; // Windows keeps the files of a running process locked
    if (!o.keep) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test("serve.ts boots, answers /health and keeps the token wall, with model discovery off and no network attempt at all", async () => {
  const b = await boot({ IMPEX_DISCOVER: "off", GROQ_API_KEY: "gsk_boottestboottestboottest" });
  assert.equal((b.health as { ok?: boolean }).ok, true);
  assert.equal(b.unauthorized, 401);
  assert.equal(b.wrongToken, 401);
  assert.deepEqual(b.trapped, [], "a start-up with discovery off must not reach the network");
  assert.match(b.stderr, /IMPEX is running: HTTP API on http:\/\/127\.0\.0\.1:\d+/);
  assert.ok(b.readyMs < 20_000, `start-up took ${Math.round(b.readyMs)} ms`);
  console.error(`serve.ts ready in ${Math.round(b.readyMs)} ms (discovery off)`);
});

test("serve.ts still serves when every outbound connection is refused; the only attempts are the keyless model lists", async () => {
  const b = await boot({});
  assert.equal((b.health as { ok?: boolean }).ok, true);
  assert.equal(b.unauthorized, 401);
  assert.ok(b.trapped.length > 0, "the default start-up looks up the open endpoints' model lists");
  for (const line of b.trapped) assert.match(line, /^(fetch|lookup|connect) (oai\.endpoints\.kepler\.ai\.cloud\.ovh\.net|api\.llm7\.io|text\.pollinations\.ai|api\.kilo\.ai|opencode\.ai)/, `unexpected outbound attempt at start-up: ${line}`);
  console.error(`serve.ts ready in ${Math.round(b.readyMs)} ms (discovery on, ${b.trapped.length} refused attempts)`);
});

const QUIET = { IMPEX_DISCOVER: "off", GROQ_API_KEY: "gsk_boottestboottestboottest" };
const inFolder = async (work: (dir: string) => Promise<void>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-serve-"));
  try { await work(dir); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
};

test("serve.ts shuts down on SIGTERM and frees its lock", { skip: process.platform === "win32" && "Windows has no SIGTERM: kill() ends the process at once (the next test covers that end)" }, () => inFolder(async (dir) => {
  const b = await boot(QUIET, { keep: dir });
  assert.equal(b.exitCode, 0, `exit code after SIGTERM (stderr: ${b.stderr.slice(-300)})`);
  assert.equal(fs.existsSync(path.join(dir, "data", "impex.lock")), false, "the lock is gone");
}));

test("serve.ts starts again after it was killed: the lock it left behind does not hold the next start back", () => inFolder(async (dir) => {
  await boot(QUIET, { keep: dir, signal: "SIGKILL" });
  assert.equal(fs.existsSync(path.join(dir, "data", "impex.lock")), true, "a killed process leaves its lock");
  const b = await boot(QUIET, { keep: dir });
  assert.equal((b.health as { ok?: boolean }).ok, true);
}));

// The first request of a plain question, as the free tiers count it (about 4 characters a token): the system prompt, the
// tool specs and the question. tool-budget.test.ts and learning.test.ts guard the two parts; this guards the sum.
test("the default request is small enough for the free tiers", async () => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Hi." }], groq: [{ reply: "Hi." }] });
  await app.orchestrator.handle(app.orchestrator.createSession(), "What is 17 times 23?");
  const first = [...gemini.calls, ...groq.calls][0];
  assert.ok(first?.tools?.length, "a model call with tools was made");
  const chars = first.system.length + JSON.stringify(first.tools).length + JSON.stringify(first.messages).length;
  console.error(`default request: ${first.system.length} system + ${JSON.stringify(first.tools).length} tools + ${JSON.stringify(first.messages).length} messages = ${chars} characters, about ${Math.round(chars / 4)} tokens`);
  assert.ok(chars <= 22_000, `the default request is ${chars} characters (about ${Math.round(chars / 4)} tokens)`);
});
