// Sandboxed execution in a workspace (ADR-0093). The default backend runs JavaScript or TypeScript with Node's
// permission model: files only inside the workspace, no child processes, workers, addons, WASI or inspector, no
// node:sqlite (it ignores the permission model on Node 24.12), and no network (closed by sandbox-preload.mjs). The host
// enforces a wall-clock deadline, a memory ceiling, an output cap, the workspace's disk quota and concurrency limits,
// and kills the process on any breach. Honest limit: a sandbox inside Node, not an OS boundary; see the ADR.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fencedPlan } from "../shell/fence.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { cleanRelative, scanFiles } from "./paths.ts";
import type { Workspace } from "./store.ts";

export interface RunLimits {
  timeoutMs: number;
  /** Resident memory of the process, watched from outside; V8's heap gets the same ceiling. */
  memoryMb: number;
  /** stdout plus stderr kept and allowed; more kills the run. */
  outputBytes: number;
}

export const DEFAULT_LIMITS: RunLimits = { timeoutMs: 60_000, memoryMb: 256, outputBytes: 256 * 1024 };
export const MAX_LIMITS: RunLimits = { timeoutMs: 10 * 60_000, memoryMb: 1024, outputBytes: 1024 * 1024 };

export interface RunRequest {
  /** `node`: run one file; `test`: Node's test runner on the given files (all *.test.* files when none). */
  kind: "node" | "test";
  /** The folder of the workspace to start in, as someone who opened the program there (E-1573); its top when unset. `entry` and `files` may be named from there or from the top. */
  cwd?: string;
  entry?: string;
  files?: string[];
  args?: string[];
  stdin?: string;
  limits?: Partial<RunLimits>;
}

export type Stop = "timeout" | "memory" | "output" | "disk" | "cancelled";

export interface RunResult {
  backend: string;
  ok: boolean;
  exitCode: number | null;
  stopped?: Stop;
  stdout: string;
  stderr: string;
  durationMs: number;
  peakMemoryMb?: number;
  /** Files added, changed or removed by the run (relative paths). */
  changed: string[];
  /** The run broke the disk quota and the workspace was put back as it was before the run. */
  rolledBack?: boolean;
}

export interface BackendStatus { state: "available" | "unavailable" | "unsupported" | "failed"; reason: string }

export interface SandboxBackend {
  readonly id: string;
  readonly cost: "free" | "chargeable";
  status(): BackendStatus;
  run(ws: Workspace, req: RunRequest, signal: AbortSignal): Promise<RunResult>;
}

/** Resident memory of a process in MB, or undefined when it cannot be read (the process ended). */
export type MemoryProbe = (pid: number) => Promise<number | undefined>;

export const defaultMemoryProbe: MemoryProbe = async (pid) => {
  if (process.platform === "linux") {
    try {
      const m = /VmRSS:\s+(\d+)\s+kB/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"));
      return m ? Number(m[1]) / 1024 : undefined;
    } catch { return undefined; }
  }
  if (process.platform === "win32") {
    return await new Promise((resolve) => {
      const c = spawn("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      c.stdout.on("data", (d) => { out += d; });
      c.on("error", () => resolve(undefined));
      c.on("close", () => {
        const m = /"([\d.,\s]+)\s*K"\s*$/m.exec(out.trim());
        resolve(m ? Number(m[1]!.replace(/[^\d]/g, "")) / 1024 : undefined);
      });
    });
  }
  return undefined;
};

/** At most `global` runs at once, and `perTenant` for any one tenant; others wait up to `waitMs` in the order they came, then are refused. */
export class RunLimiter {
  private running = 0;
  private byTenant = new Map<string, number>();
  private queue: Array<() => void> = [];
  readonly global: number;
  readonly perTenant: number;
  readonly waitMs: number;
  private readonly what: string;
  constructor(o: { global?: number; perTenant?: number; waitMs?: number; what?: string } = {}) {
    this.what = o.what ?? "sandbox";
    this.global = o.global ?? 2;
    this.perTenant = o.perTenant ?? 1;
    this.waitMs = o.waitMs ?? 30_000;
  }
  private free(tenant: string): boolean {
    return this.running < this.global && (this.byTenant.get(tenant) ?? 0) < this.perTenant;
  }
  async acquire(tenant: string, signal?: AbortSignal): Promise<() => void> {
    const deadline = Date.now() + this.waitMs;
    while (!this.free(tenant)) {
      if (signal?.aborted) throw new Error(`Cancelled while waiting for a free ${this.what}.`);
      if (Date.now() >= deadline) throw new Error(`The ${this.what} is busy (${this.running} runs, limit ${this.global}; ${this.perTenant} per user). Try again shortly.`);
      await new Promise<void>((r) => { const t = setTimeout(r, 200); this.queue.push(() => { clearTimeout(t); r(); }); });
    }
    this.running++;
    this.byTenant.set(tenant, (this.byTenant.get(tenant) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.running--;
      this.byTenant.set(tenant, (this.byTenant.get(tenant) ?? 1) - 1);
      for (const wake of this.queue.splice(0)) wake();
    };
  }
  stats(): { running: number; global: number; perTenant: number } { return { running: this.running, global: this.global, perTenant: this.perTenant }; }
}

const PRELOAD = fileURLToPath(new URL("./sandbox-preload.mjs", import.meta.url));
/** Run once in the sandbox before the first real run: every door is tried, and one that opens (another Node version, a missing preload) closes the sandbox (E-1437). */
const PROBE = `
const net = require("net"), dgram = require("dgram"), dns = require("dns"), open = [];
const shut = (name, f) => { try { f(); open.push(name); } catch (e) { if (e.code !== "ERR_ACCESS_DENIED") open.push(name + " (" + (e.code || e.message) + ")"); } };
shut("files", () => require("fs").readdirSync(require("path").parse(process.cwd()).root));
shut("programs", () => require("child_process").spawnSync(process.execPath, ["-v"]));
shut("signals", () => (process._kill || process.kill)(process.pid, 0));
shut("connect", () => net.connect(9, "127.0.0.1"));
shut("listen", () => net.createServer().listen(0, "127.0.0.1"));
if (net._createServerHandle) shut("socket handle", () => net._createServerHandle("127.0.0.1", 0, 4));
const udp = dgram.createSocket("udp4"), state = udp[Object.getOwnPropertySymbols(udp).find((x) => String(x).includes("state"))];
shut("datagram", () => udp.send("x", 9, "127.0.0.1"));
shut("datagram handle", () => state.handle.bind("127.0.0.1", 0, 0));
shut("lookup", () => dns.lookup("localhost", () => {}));
shut("resolver", () => new dns.Resolver().resolveTxt("localhost", () => {}));
shut("resolver handle", () => new dns.Resolver()._handle.setServers([]));
if (process.platform === "win32") try { require.resolve(process.execPath); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") open.push("module lookup"); } // a share of another computer is reached the same way
if (open.length) console.log("open: " + open.join(", "));
process.exit(open.length ? 3 : 0);`;
const RUNNABLE = /\.(?:[cm]?js|[cm]?ts)$/i;
const SNAPSHOT_MAX = 16 * 1024 * 1024;

function clamp(l: Partial<RunLimits> | undefined): RunLimits {
  const v = { ...DEFAULT_LIMITS, ...l };
  return {
    timeoutMs: Math.max(1000, Math.min(MAX_LIMITS.timeoutMs, Math.floor(v.timeoutMs))),
    memoryMb: Math.max(32, Math.min(MAX_LIMITS.memoryMb, Math.floor(v.memoryMb))),
    outputBytes: Math.max(1024, Math.min(MAX_LIMITS.outputBytes, Math.floor(v.outputBytes))),
  };
}

/** The exact node arguments of a sandboxed run (exported for tests and for the ADR's claims). */
export function sandboxArgs(o: { filesDir: string; memoryMb: number; kind: "node" | "test"; entry?: string; files?: string[]; args?: string[] }): string[] {
  for (const p of [o.filesDir, PRELOAD]) if (/[,\n\r"]/.test(p)) throw new Error("The workspace path cannot be used with the sandbox (it contains a comma or quote).");
  const base = [
    "--no-experimental-sqlite",
    "--no-experimental-websocket",
    "--permission",
    `--allow-fs-read=${o.filesDir}`,
    `--allow-fs-read=${PRELOAD}`,
    `--allow-fs-write=${o.filesDir}`,
    `--max-old-space-size=${o.memoryMb}`,
    "--disable-proto=throw",
    "--import", pathToFileURL(PRELOAD).href,
  ];
  // "--" before names the project chose: read as switches, "--require=x/y.test.js" ran a file before the preload closed the network (E-1760).
  if (o.kind === "test") return [...base, "--test", "--test-isolation=none", "--test-reporter=spec", "--", ...(o.files ?? [])];
  return [...base, "--", o.entry!, ...(o.args ?? [])];
}

/**
 * Whether this Node has the fix for CVE-2025-55130 (crafted relative symlinks escape `--allow-fs-read`/`--allow-fs-write`):
 * 24.13.0, 25.3.0 or newer (nodejs.org, security release of 2026-01-13). Older Node lines have no stable permission model
 * for IMPEX's purposes. Anything unreadable counts as unpatched (E-454).
 */
export function permissionModelPatched(version: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) return false;
  const major = Number(m[1]), minor = Number(m[2]);
  if (major === 24) return minor >= 13;
  if (major === 25) return minor >= 3;
  return major > 25;
}

export class NodePermissionBackend implements SandboxBackend {
  readonly id = "node-permission";
  readonly cost = "free" as const;
  private readonly node: string;
  private readonly nodeVersion: string;
  private readonly preload: string;
  private readonly limiter: RunLimiter;
  private readonly memory: MemoryProbe;
  private readonly pollMs: number;
  private readonly quotaBytes: (ws: Workspace) => number;
  private checked?: BackendStatus;
  private readonly cores: number;

  constructor(o: { limiter?: RunLimiter; memoryProbe?: MemoryProbe; pollMs?: number; node?: string; quotaBytes?: (ws: Workspace) => number; nodeVersion?: string; preload?: string; cores?: number } = {}) {
    this.cores = o.cores ?? os.availableParallelism();
    this.node = o.node ?? process.execPath;
    this.preload = o.preload ?? PRELOAD;
    this.nodeVersion = o.nodeVersion ?? process.versions.node;
    this.limiter = o.limiter ?? new RunLimiter();
    this.memory = o.memoryProbe ?? defaultMemoryProbe;
    this.pollMs = o.pollMs ?? 500;
    this.quotaBytes = o.quotaBytes ?? ((ws) => ws.quotas.workspaceBytes);
  }

  status(): BackendStatus {
    if (this.checked) return this.checked;
    if (!permissionModelPatched(this.nodeVersion)) return (this.checked = { state: "unsupported", reason: `Node ${this.nodeVersion} is not safe for the permission sandbox (CVE-2025-55130: crafted symlinks escape it, fixed in 24.13.0 and 25.3.0); update Node to 24.13.0 or newer.` });
    if (!fs.existsSync(this.preload)) return (this.checked = { state: "failed", reason: "The sandbox preload file is missing." });
    // One real probe: a sandboxed process must be refused a read outside its folder, and every known way to the network.
    const probe = spawnSync(this.node, ["--permission", `--allow-fs-read=${path.dirname(this.preload)}`, "--import", pathToFileURL(this.preload).href, "-e", PROBE], {
      env: process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}, windowsHide: true, timeout: 15_000,
    });
    this.checked = probe.status === 0
      ? { state: "available", reason: "Node permission sandbox: workspace files only, no network, no child processes." }
      : { state: "failed", reason: `The permission probe did not confine the process (status ${probe.status}${String(probe.stdout ?? "").trim() ? `: ${String(probe.stdout).trim().slice(0, 200)}` : ""}).` };
    return this.checked;
  }

  async run(ws: Workspace, req: RunRequest, signal: AbortSignal): Promise<RunResult> {
    const s = this.status();
    if (s.state !== "available") throw new Error(`The ${this.id} sandbox is ${s.state}: ${s.reason}`);
    const limits = clamp(req.limits);
    let entry: string | undefined, files: string[] | undefined;
    const top = !req.cwd || /^\s*\.?[\\/]*\s*$/.test(req.cwd) || (cleanRelative(req.cwd) === ws.id && !fs.existsSync(path.join(ws.filesDir, ws.id)));
    const folder = top ? "" : ws.rel(req.cwd!);
    if (folder && !fs.statSync(ws.resolve(folder), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`No folder ${folder} in this workspace.`);
    const from = (file: string): string => { const f = ws.rel(file); return folder && ws.exists(`${folder}/${f}`) ? `${folder}/${f}` : f; };
    if (req.kind === "node") {
      if (!req.entry) throw new NotAttempted("Say which file to run.");
      entry = from(req.entry);
      if (!RUNNABLE.test(entry)) throw new NotAttempted("This sandbox runs JavaScript or TypeScript files (.js, .mjs, .cjs, .ts, .mts, .cts).");
      if (!ws.exists(entry)) throw new NotAttempted(`No file ${entry} in this workspace.`);
    } else {
      files = (req.files?.length ? req.files.map(from) : ws.list().map((f) => f.path).filter((f) => /\.test\.[cm]?[jt]s$/i.test(f) && (!folder || f.startsWith(`${folder}/`))));
      if (!files.length) throw new NotAttempted("No test files: name them *.test.ts or *.test.js, or list them.");
      for (const f of files) if (!RUNNABLE.test(f) || !ws.exists(f)) throw new NotAttempted(`No runnable test file ${f}.`);
    }
    const args = (req.args ?? []).map(String);
    if (args.length > 32 || args.some((a) => a.length > 1000 || a.includes("\0"))) throw new NotAttempted("Too many or too long arguments.");

    const release = await this.limiter.acquire(ws.meta.tenant, signal);
    const filesDir = fs.realpathSync(ws.filesDir);
    const before = new Map(scanFiles(filesDir).files);
    const beforeBytes = [...before.values()].reduce((a, b) => a + b, 0);
    const snapshot = beforeBytes <= SNAPSHOT_MAX ? path.join(ws.dir, "run-snapshot") : undefined;
    const tmp = path.join(filesDir, ".tmp");
    try {
      if (snapshot) {
        fs.rmSync(snapshot, { recursive: true, force: true });
        fs.cpSync(filesDir, snapshot, { recursive: true, verbatimSymlinks: true });
      }
      fs.mkdirSync(tmp, { recursive: true });
      const started = Date.now();
      const cwd = path.join(filesDir, folder), named = (f: string) => path.relative(cwd, path.join(filesDir, f));
      const [bin, argv] = this.command(limits, sandboxArgs({ filesDir, memoryMb: limits.memoryMb, kind: req.kind, ...(entry ? { entry: named(entry) } : {}), ...(files ? { files: files.map(named) } : {}), args }));
      // Node's own walls hold the files; on the server the kernel holds both, and the network, should a program get past them (E-2077).
      const plan = fencedPlan(bin, argv, { write: [filesDir], read: [this.node] });
      const child = spawn(plan.file, plan.args, {
        cwd,
        env: { IMPEX_SANDBOX_RSS_MB: String(limits.memoryMb), IMPEX_SANDBOX_PARENT: String(process.pid), TMP: tmp, TEMP: tmp, TMPDIR: tmp, NO_COLOR: "1", ...(process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const result = await this.watch(child, ws, filesDir, limits, req.stdin, signal);
      const after = new Map(scanFiles(filesDir).files);
      let rolledBack = false;
      if (result.stopped === "disk" || [...after.values()].reduce((a, b) => a + b, 0) > this.quotaBytes(ws)) {
        result.stopped ??= "disk";
        if (snapshot) {
          fs.rmSync(filesDir, { recursive: true, force: true });
          fs.cpSync(snapshot, filesDir, { recursive: true, verbatimSymlinks: true });
          rolledBack = true;
        } else {
          for (const [f] of after) if (!before.has(f)) fs.rmSync(path.join(filesDir, f), { force: true });
          rolledBack = true;
        }
      }
      fs.rmSync(path.join(filesDir, ".tmp"), { recursive: true, force: true });
      const final = new Map(scanFiles(filesDir).files);
      const changed = [...final.keys()].filter((f) => !before.has(f) || before.get(f) !== final.get(f));
      for (const f of before.keys()) if (!final.has(f)) changed.push(f);
      ws.touch();
      return {
        backend: this.id,
        ok: result.exitCode === 0 && !result.stopped,
        exitCode: result.exitCode,
        ...(result.stopped ? { stopped: result.stopped } : {}),
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs: Date.now() - started,
        ...(result.peak !== undefined ? { peakMemoryMb: Math.round(result.peak) } : {}),
        changed: changed.sort(),
        ...(rolledBack ? { rolledBack } : {}),
      };
    } finally {
      if (snapshot) fs.rmSync(snapshot, { recursive: true, force: true });
      release();
    }
  }

  /**
   * IMPEX ends a program that goes on too long; a killed IMPEX ends nothing (E-1708). A program that waits then sees for itself that it is alone
   * (the preload). One that never pauses sees nothing: the system ends it, after more processor time than this run can use while it is watched.
   * The shell only sets that limit and becomes the program. On Windows a child process ends with IMPEX by itself.
   */
  private command(limits: RunLimits, args: string[]): [string, string[]] {
    if (process.platform === "win32" || !fs.existsSync("/bin/sh")) return [this.node, args];
    return ["/bin/sh", ["-c", `ulimit -t ${Math.ceil(limits.timeoutMs / 1000) * this.cores + 2} 2>/dev/null; exec "$0" "$@"`, this.node, ...args]];
  }

  private watch(child: ChildProcess, ws: Workspace, filesDir: string, limits: RunLimits, stdin: string | undefined, signal: AbortSignal):
    Promise<{ exitCode: number | null; stopped?: Stop; stdout: string; stderr: string; peak?: number }> {
    return new Promise((resolve) => {
      let out = "", err = "", bytes = 0, stopped: Stop | undefined, peak: number | undefined, polling = false;
      const kill = (why: Stop) => {
        if (stopped) return;
        stopped = why;
        try { child.kill("SIGKILL"); } catch { /* gone */ }
      };
      const take = (which: "out" | "err") => (d: Buffer) => {
        bytes += d.length;
        if (bytes > limits.outputBytes) return kill("output");
        if (which === "out") out += d.toString("utf8"); else err += d.toString("utf8");
      };
      child.stdout!.on("data", take("out"));
      child.stderr!.on("data", take("err"));
      child.stdin!.on("error", () => {});
      child.stdin!.end(stdin ?? "");
      const deadline = setTimeout(() => kill("timeout"), limits.timeoutMs);
      const onAbort = () => kill("cancelled");
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) kill("cancelled");
      const quota = this.quotaBytes(ws);
      const poll = setInterval(async () => {
        if (polling || child.exitCode !== null) return;
        polling = true;
        try {
          if (scanFiles(filesDir).bytes > quota) return kill("disk");
          if (child.pid) {
            const mb = await this.memory(child.pid);
            if (mb !== undefined) {
              peak = Math.max(peak ?? 0, mb);
              if (mb > limits.memoryMb * 1.5 + 64) kill("memory");
            }
          }
        } finally { polling = false; }
      }, this.pollMs);
      child.on("error", (e) => { err += `\n${e.message}`; });
      child.on("close", (code) => {
        clearTimeout(deadline);
        clearInterval(poll);
        signal.removeEventListener("abort", onAbort);
        // The preload's own ceiling and V8's heap limit end the process themselves; report them as the memory limit.
        if (!stopped && (code === 137 || /JavaScript heap out of memory|\[sandbox\] memory limit/.test(err))) stopped = "memory";
        resolve({ exitCode: code, ...(stopped ? { stopped } : {}), stdout: out, stderr: err, ...(peak !== undefined ? { peak } : {}) });
      });
    });
  }
}

/** A container backend (Docker or Podman with a pinned image). Not configured on either machine today: it says so. */
export class ContainerBackend implements SandboxBackend {
  readonly id = "container";
  readonly cost = "free" as const;
  status(): BackendStatus {
    const image = process.env.IMPEX_WORKSPACE_IMAGE?.trim();
    if (!image || !/@sha256:[a-f0-9]{64}$/.test(image)) return { state: "unavailable", reason: "No pinned container image is configured (IMPEX_WORKSPACE_IMAGE with an @sha256 digest), and neither the PC nor the server has Docker set up for IMPEX." };
    return { state: "unavailable", reason: "Container runs are described but not enabled in this build; the node-permission sandbox is used." };
  }
  async run(): Promise<RunResult> {
    throw new Error(this.status().reason);
  }
}
