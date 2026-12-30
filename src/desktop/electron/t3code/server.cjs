// T3 Code inside IMPEX (ADR-0491): its server as a program of this app, and when it runs.
// Memory is what this file is about. T3 Code's server holds about 390 MB while nobody uses it, so:
//   - it runs only from the first "Open T3 Code" on, and it is stopped ten minutes after its window was closed, once no coding agent
//     of it is at work any more (unless the person chose "Keep running in the background");
//   - it is started straight, not through T3 Code's Node launcher that stays beside it (about 40 MB);
//   - its young heap is 1 MB instead of 16 (NODE_OPTIONS, about 55 MB less in the server; coding agents written for Node get the same).
// The numbers are from scripts/check-t3code.ts. No Electron in here: the tests and that script run it too.
"use strict";
const { spawn: realSpawn, execFile: realExecFile } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SMALL_YOUNG_HEAP = "--max-semi-space-size=1";
const FIRST_PORT = 3774; // T3 Code's own default is 3773: an installed T3 Code beside IMPEX keeps it
const PORTS = 10;
const START_MS = 120_000;
const IDLE_MS = 10 * 60_000;
const LOOK_MS = 60_000;
const END_MS = 5_000;

/**
 * What the server is started with: the person's own environment (their coding agents find their programs and sign-ins by it), without
 * IMPEX's and Electron's own names, with T3 Code's data in `home`, the small young heap, and no usage data sent to T3 Tools.
 */
function serverEnv(env, home) {
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !/^(IMPEX_|ELECTRON_|T3CODE_)/i.test(name)) out[name] = value;
  }
  const options = `${out.NODE_OPTIONS ?? ""}`.trim();
  out.NODE_OPTIONS = /--max[-_]semi[-_]space[-_]size/.test(options) ? options : `${options} ${SMALL_YOUNG_HEAP}`.trim();
  out.T3CODE_HOME = home;
  out.DO_NOT_TRACK = "1";
  out.T3CODE_TELEMETRY_ENABLED = "false";
  return out;
}

/** Is nobody listening on this port of this computer? */
const isFree = (port, host = "127.0.0.1") => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once("error", () => resolve(false));
  probe.listen({ port, host, exclusive: true }, () => probe.close(() => resolve(true)));
});

/** The first free one of a few fixed ports: the page keeps its settings by its address, so the port should stay the same. */
async function freePort(first = FIRST_PORT, count = PORTS, free = isFree) {
  for (let port = first; port < first + count; port++) if (await free(port)) return port;
  throw new Error(`The ports ${first} to ${first + count - 1} of this computer are all in use.`);
}

const PAIRING = /Pairing URL:\s*(http:\/\/127\.0\.0\.1:\d+\/pair#token=[\w.~-]+)/;
/** What the server printed, without the code that signs a browser in. */
const hush = (text) => `${text}`.replace(/token(=|%3D)[\w.~-]+/gi, "token$1…").replace(/Token:\s*\S+/g, "Token: …");
const lastLine = (text) => hush(text).trim().split(/\r?\n/).filter((line) => line.trim()).pop()?.trim().slice(0, 300) ?? "";

/** `[{ pid, ppid, name }]` of every program on this computer. */
function processes(platform = process.platform, execFile = realExecFile) {
  const [file, args] = platform === "win32"
    ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.Name }"]]
    : ["ps", ["-axo", "pid=,ppid=,comm="]];
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(readProcesses(stdout))));
  });
}
function readProcesses(text) {
  const list = [];
  for (const line of `${text}`.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) list.push({ pid: Number(m[1]), ppid: Number(m[2]), name: m[3].split(/[\\/]/).pop() });
  }
  return list;
}

/** T3 Code's own helpers. Linux cuts a name after 15 letters. */
const OWN = /^(t3(\.exe)?|t3-resource-mon\w*(\.exe)?|conhost\.exe)$/i;
/** The programs below `root` that are not T3 Code itself: a coding agent, a terminal, a git that runs. */
function atWork(list, root) {
  const below = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of list) if (below.has(p.ppid) && !below.has(p.pid)) { below.add(p.pid); grew = true; }
  }
  return list.filter((p) => p.pid !== root && below.has(p.pid) && !OWN.test(p.name));
}

/**
 * One T3 Code server. `exe()` resolves to its program (release.cjs). `start()` resolves to `{ origin, pairing }`: the address of its page
 * and the one-time address that signs this app's window in; `pair()` makes another such address for a server that runs.
 */
function createServer({ exe, home, cwd = os.homedir(), env = process.env, platform = process.platform, spawn = realSpawn, execFile = realExecFile, ports = freePort, list = () => processes(platform), stopped = () => {}, wait = setTimeout, cancel = clearTimeout }) {
  let child = null;
  let origin = "";
  let starting = null;
  let ending = null;

  function start() {
    if (child && origin) return Promise.resolve({ origin, pairing: "" });
    starting ??= (async () => {
      if (ending) await ending;
      const [file, port] = [await exe(), await ports()];
      return await new Promise((resolve, reject) => {
        const started = spawn(file, ["serve", "--host", "127.0.0.1", "--port", String(port), "--no-browser", cwd], { cwd, env: serverEnv(env, home), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        child = started;
        let said = "";
        let ready = false;
        const fail = (why) => { if (!ready) { ready = true; cancel(timer); reject(new Error(why)); } };
        const timer = wait(() => { fail("T3 Code did not start within two minutes."); end(started); }, START_MS);
        const hear = (chunk) => {
          said = (said + chunk).slice(-8_000);
          const m = ready ? null : PAIRING.exec(said);
          if (!m) return;
          ready = true;
          cancel(timer);
          said = "";
          origin = new URL(m[1]).origin;
          resolve({ origin, pairing: m[1] });
        };
        started.stdout?.on("data", hear); // read on, or the server stops at a full pipe
        started.stderr?.on("data", hear);
        started.once("error", (error) => fail(`T3 Code did not start: ${error.message}`));
        started.once("exit", (code) => {
          if (child === started) { child = null; origin = ""; }
          fail(`T3 Code did not start${lastLine(said) ? `: ${lastLine(said)}` : "."}`);
          stopped(code);
        });
      });
    })().finally(() => { starting = null; });
    return starting;
  }

  /** A fresh one-time address for the window, from T3 Code's own command. */
  function pair() {
    return new Promise((resolve, reject) => {
      Promise.resolve(exe()).then((file) => execFile(file, ["pair", "--ttl", "2m", "--label", "IMPEX"], { env: serverEnv(env, home), windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
        const m = PAIRING.exec(`${stdout}`);
        if (m) resolve(m[1]);
        else reject(new Error(`T3 Code gave no address to sign in with${error ? `: ${lastLine(error.message)}` : "."}`));
      }), reject);
    });
  }

  /** Ends the server and what it started. Windows has no polite way for a program without a window. */
  function end(which = child) {
    if (!which || which.exitCode !== null || which.signalCode) return;
    if (platform === "win32") {
      const kill = spawn("taskkill", ["/pid", String(which.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, detached: true });
      kill.once("error", () => which.kill());
      kill.unref?.();
      return;
    }
    which.kill("SIGTERM");
    const hard = wait(() => which.kill("SIGKILL"), END_MS);
    hard.unref?.();
    which.once("exit", () => cancel(hard));
  }

  function stop() {
    const which = child;
    if (!which) return ending ?? Promise.resolve();
    ending ??= new Promise((resolve) => { which.once("exit", resolve); end(which); }).finally(() => { ending = null; });
    return ending;
  }

  /** Is a coding agent, a terminal or another program of the server running? A list that cannot be read counts as yes. */
  async function busy() {
    if (!child) return false;
    try { return atWork(await list(), child.pid).length > 0; } catch { return true; }
  }

  return { start, pair, stop, end: () => end(), busy, running: () => Boolean(child), pid: () => child?.pid, origin: () => origin };
}

/**
 * Stops a server nobody needs: `look()` runs every minute while it is up. The clock starts when the window is closed and no program of the
 * server is at work, and starts again whenever one is. `keep()`: the person wants it to stay.
 */
function createIdle({ server, open, keep = () => false, clock = Date.now, idleMs = IDLE_MS }) {
  let since = 0;
  let working = true; // until looked at
  async function look() {
    if (!server.running()) { since = 0; working = false; return "off"; }
    if (open()) { since = 0; working = true; return "open"; }
    working = await server.busy();
    if (working || keep()) { since = 0; return working ? "working" : "kept"; }
    since ||= clock();
    if (clock() - since < idleMs) return "waiting";
    since = 0;
    await server.stop();
    return "stopped";
  }
  return { look, working: () => server.running() && working };
}

module.exports = { createServer, createIdle, serverEnv, freePort, processes, readProcesses, atWork, hush, SMALL_YOUNG_HEAP, FIRST_PORT, IDLE_MS, LOOK_MS };
