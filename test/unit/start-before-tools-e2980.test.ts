// E-2980: the start waited for the tool servers before it opened anything: on the owner's PC the window stood at its waiting page
// for 10.8 s at the median of 259 starts (20 s at every tenth, 65 s at worst), on the server up to 15 s of each update. Now the
// interfaces open at once and a job that begins before the servers answered waits for them instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { testApp } from "./helpers.ts";

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const lateTool = { name: "late_tool", description: "A tool of a server that answered late.", risk: "read_only" as const, input: z.object({}), run: async () => "ok" };

test("E-2980: a job that begins while the tool servers connect waits for them and starts with their tools", async () => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Done." }], groq: [{ reply: "Done." }] });
  let answered!: () => void;
  app.toolsComing(new Promise<void>((r) => { answered = r; }));
  let over = false;
  const job = app.orchestrator.handle(app.orchestrator.createSession(), "What is on my list?").then((r) => { over = true; return r; });
  await tick(150);
  assert.equal(gemini.calls.length + groq.calls.length, 0, "no model was asked before the tools were there");
  assert.equal(over, false);
  app.tools.add([lateTool]);
  answered();
  await job;
  const first = [...gemini.calls, ...groq.calls][0]!;
  assert.ok(first.tools?.some((t) => t.name === "late_tool"), "the job has the tool that came while it waited");
  // The next job waits for nothing.
  const t0 = performance.now();
  await app.orchestrator.handle(app.orchestrator.createSession(), "And tomorrow?");
  assert.ok(performance.now() - t0 < 5_000);
});

test("E-2980: his Stop ends the wait, and tool servers that fail hold no job back", async () => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Done." }, { reply: "Done." }], groq: [{ reply: "Done." }, { reply: "Done." }] });
  app.toolsComing(new Promise<void>(() => {})); // never answers
  const ac = new AbortController();
  const job = app.orchestrator.handle(app.orchestrator.createSession(), "What is on my list?", { signal: ac.signal }).catch((e: unknown) => e);
  await tick(100);
  assert.equal(gemini.calls.length + groq.calls.length, 0);
  ac.abort();
  await Promise.race([job, tick(5_000).then(() => assert.fail("the job still waits after Stop"))]);
  app.toolsComing(Promise.reject(new Error("no tool server started")));
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "What is on my list?");
  assert.equal(r.text, "Done.");
});

const SERVE = path.resolve(import.meta.dirname, "../../src/cli/serve.ts");
const TRAP = pathToFileURL(path.resolve(import.meta.dirname, "network-trap.ts")).href;
const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
});

test("E-2980: serve.ts answers /health while a tool server has not answered yet, and takes its tools when it does", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-early-"));
  const port = await freePort();
  const go = path.join(dir, "go");
  const mcp = path.join(dir, "mcp.json");
  fs.writeFileSync(mcp, JSON.stringify({ servers: { slow: { command: process.execPath, args: [path.resolve(import.meta.dirname, "../fixtures/fake-mcp-server.mjs")], env: { FAKE_MCP_GO: go } } } }));
  const child = spawn(process.execPath, ["--import", TRAP, SERVE], {
    cwd: dir, stdio: ["ignore", "ignore", "pipe"],
    env: {
      PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, TRAP_LOG: path.join(dir, "trap.log"), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      IMPEX_DATA_DIR: path.join(dir, "data"), IMPEX_LOCK_DIR: path.join(dir, "locks"), IMPEX_MCP_CONFIG: mcp, IMPEX_INTERNAL_BROWSER: "off",
      IMPEX_API_TOKEN: "early-test-token-early-test-token-12", IMPEX_API_PORT: String(port), IMPEX_DISCOVER: "off", GROQ_API_KEY: "gsk_boottestboottestboottest",
    },
  });
  let stderr = "";
  child.stderr.on("data", (c: Buffer) => void (stderr += c.toString("utf8")));
  let gone = false;
  const exited = new Promise<void>((r) => child.once("exit", () => { gone = true; r(); }));
  try {
    let up = false;
    for (let i = 0; i < 600 && !up && !gone; i++) {
      try { up = (await fetch(`http://127.0.0.1:${port}/health`)).ok; } catch { /* not listening yet */ }
      if (!up) await tick(100);
    }
    assert.ok(up, `serve.ts never answered /health. stderr:\n${stderr}`);
    // Before the repair the first answer came only after the whole wait, with this line already said.
    assert.doesNotMatch(stderr, /still connecting after/, "the HTTP API was open before the wait for the tool servers was over");
    assert.doesNotMatch(stderr, /MCP: slow/);
    fs.writeFileSync(go, "");
    for (let i = 0; i < 300 && !/MCP: slow \(\d+ tools\)/.test(stderr) && !gone; i++) await tick(100);
    assert.match(stderr, /MCP: slow \(\d+ tools\)/, `the late server's tools were taken. stderr:\n${stderr}`);
  } finally {
    child.kill("SIGKILL");
    await exited;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
