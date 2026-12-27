// Background processes (ADR-0095): a dev server, a watcher or a long build that keeps running after the tool call
// returns, like Claude Code's background shells. Each belongs to the conversation that started it: only that
// conversation sees it, Stop on that conversation ends it, a lifetime limit ends a forgotten one, and IMPEX ends them
// all when it exits. Ending one ends everything it started (taskkill /T on Windows, the process group elsewhere).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";
import { fencedPlan } from "../../shell/fence.ts";
import { commandIsThirdParty, keepingScratch } from "./trust.ts";
import { needFolder, programEnv } from "./pc.ts";
import { CODE_GROUP } from "./code.ts";
import { commandRefusal, watchProgram, type ProgramWatch, type ProtectedOptions } from "./protected.ts";

const KEEP_BYTES = 64 * 1024;
const PS_PREAMBLE = "$ProgressPreference='SilentlyContinue';try{[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false);$OutputEncoding=[Console]::OutputEncoding}catch{};";

export type ProcessState = "running" | "exited" | "stopped";

export interface ProcessInfo {
  id: string;
  name: string;
  command: string;
  cwd: string;
  owner: string;
  pid: number | undefined;
  startedAt: string;
  state: ProcessState;
  exitCode?: number | null;
  /** Why it was stopped: asked, conversation stopped, lifetime, IMPEX exit. */
  stopReason?: string;
}

export interface ProcessManager {
  start(o: { command: string; cwd?: string; owner: string; name?: string; tainted?: boolean }): ProcessInfo;
  /** The first look at it is over: what it changed of IMPEX's own files so far (ADR-0408). From now on it is a program in the background. */
  settled(id: string): string | undefined;
  /** Output kept so far (the last 64 KB), and how many bytes came in all. */
  output(id: string, owner?: string): { info: ProcessInfo; text: string; total: number } | undefined;
  stop(id: string, owner?: string, reason?: string): ProcessInfo | undefined;
  /** Ends every running process of a conversation; returns how many. */
  stopOwner(owner: string, reason?: string): number;
  list(owner?: string): ProcessInfo[];
  stopAll(reason?: string): void;
}

export interface ProcessManagerOptions {
  platform?: NodeJS.Platform;
  /** A process still running after this long is ended. Default 2 hours. */
  maxLifetimeMs?: number;
  maxPerOwner?: number;
  maxTotal?: number;
  now?: () => number;
  /** IMPEX's own files, which no background process may change (ADR-0281, ADR-0408). */
  protect?: ProtectedOptions;
}

/** `watch`: from its start to its end; `front`: only while the call that started it waits. */
interface Entry { info: ProcessInfo; child: ChildProcess; out: string; total: number; timer: NodeJS.Timeout; watch: ProgramWatch | undefined; front: ProgramWatch | undefined }

/** One exit listener for every manager in the process. */
const ON_EXIT = new Set<() => void>();
let exitHooked = false;

/** How a command line runs in this computer's shell: PowerShell (encoded, UTF-8 output) on Windows, bash elsewhere. */
export function shellArgv(command: string, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  return platform === "win32"
    ? { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(`${PS_PREAMBLE}${command}`, "utf16le").toString("base64")] }
    : { file: "bash", args: ["-lc", command] };
}

export function createProcessManager(o: ProcessManagerOptions = {}): ProcessManager {
  const platform = o.platform ?? process.platform;
  const windows = platform === "win32";
  const lifetime = o.maxLifetimeMs ?? 2 * 3_600_000;
  const perOwner = o.maxPerOwner ?? 5;
  const total = o.maxTotal ?? 12;
  const now = o.now ?? Date.now;
  const procs = new Map<string, Entry>();
  let seq = 0;

  const killTree = (e: Entry, sync = false) => {
    const pid = e.child.pid;
    if (pid === undefined) return;
    if (windows) {
      if (sync) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => e.child.kill());
      return;
    }
    try { process.kill(-pid, "SIGTERM"); } catch { e.child.kill("SIGTERM"); }
    if (!sync) {
      setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } }, 3000).unref();
    }
  };

  const end = (e: Entry, reason: string, sync = false) => {
    if (e.info.state !== "running") return;
    e.info.state = "stopped";
    e.info.stopReason = reason;
    clearTimeout(e.timer);
    killTree(e, sync);
    e.watch?.end();
  };
  const changedOwn = (e: Entry, note: string) => { e.info.stopReason = note; end(e, note); };

  const running = (owner?: string) => [...procs.values()].filter((e) => e.info.state === "running" && (owner === undefined || e.info.owner === owner));

  ON_EXIT.add(() => { for (const e of running()) end(e, "IMPEX exited", true); });
  if (!exitHooked) {
    exitHooked = true;
    process.once("exit", () => { for (const fn of ON_EXIT) fn(); });
  }

  return {
    start({ command, cwd, owner, name, tainted }) {
      if (running(owner).length >= perOwner) throw new Error(`This conversation is already running ${perOwner} background process${perOwner === 1 ? "" : "es"}: stop one first (process_list, process_stop).`);
      if (running().length >= total) throw new Error(`IMPEX is already running ${total} background processes: stop one first.`);
      const dir = path.resolve(cwd ?? ".");
      needFolder(dir);
      const refusal = o.protect && commandRefusal(command, dir, o.protect);
      if (refusal) throw new Error(refusal);
      const argv = shellArgv(command, platform);
      const plan = fencedPlan(argv.file, argv.args); // on a fenced server the kernel keeps it from IMPEX's rules and keys
      const watch = o.protect && watchProgram(o.protect, { tainted, what: "This program", background: (note) => changedOwn(e, note) });
      const front = o.protect && watchProgram(o.protect, { tainted, what: "This program" });
      const child = spawn(plan.file, plan.args, { cwd: dir, env: programEnv(), windowsHide: true, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
      const id = `p${++seq}`;
      const info: ProcessInfo = { id, name: (name ?? command).replace(/\s+/g, " ").slice(0, 60), command: command.slice(0, 500), cwd: dir, owner, pid: child.pid, startedAt: new Date(now()).toISOString(), state: "running" };
      const e: Entry = { info, child, watch, front, out: "", total: 0, timer: setTimeout(() => end(e, `lifetime of ${Math.round(lifetime / 60_000)} min reached`), lifetime) };
      e.timer.unref();
      const take = (c: Buffer) => {
        const s = c.toString("utf8");
        e.total += c.length;
        e.out = (e.out + s).slice(-KEEP_BYTES);
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      child.on("error", (err) => { take(Buffer.from(`\n[could not start: ${err.message}]\n`)); if (e.info.state === "running") e.info.state = "exited"; clearTimeout(e.timer); watch?.end(); });
      child.on("exit", (code) => {
        clearTimeout(e.timer);
        if (e.info.state === "running") { e.info.state = "exited"; e.info.exitCode = code; }
        watch?.end();
      });
      procs.set(id, e);
      return info;
    },
    settled(id) {
      const e = procs.get(id);
      const note = e?.front?.end();
      if (note) changedOwn(e!, note);
      return note;
    },
    output(id, owner) {
      const e = procs.get(id);
      if (!e || (owner !== undefined && e.info.owner !== owner)) return undefined;
      return { info: e.info, text: e.out, total: e.total };
    },
    stop(id, owner, reason = "stopped by request") {
      const e = procs.get(id);
      if (!e || (owner !== undefined && e.info.owner !== owner)) return undefined;
      end(e, reason);
      return e.info;
    },
    stopOwner(owner, reason = "its conversation was stopped") {
      const list = running(owner);
      for (const e of list) end(e, reason);
      return list.length;
    },
    list: (owner) => [...procs.values()].filter((e) => owner === undefined || e.info.owner === owner).map((e) => e.info),
    stopAll(reason = "IMPEX stopped them") {
      for (const e of running()) end(e, reason);
    },
  };
}

const describe = (p: ProcessInfo) => `${p.id} "${p.name}" ${p.state}${p.state === "exited" ? ` (exit code ${p.exitCode})` : ""}${p.stopReason ? ` (${p.stopReason})` : ""}, started ${p.startedAt}, in ${p.cwd}`;
const tail = (s: string, n: number) => (s.length > n ? `…${s.slice(-n)}` : s);
const ownerOf = (ctx: ToolContext) => ctx.sessionId ?? "local";

const startInput = z.object({
  command: z.string().min(1).max(4000).describe("The command, in this computer's shell (PowerShell on Windows, bash elsewhere)."),
  cwd: z.string().max(500).optional().describe("Folder to run in."),
  name: z.string().max(60).optional().describe("A short name, e.g. dev server."),
  wait_s: z.number().int().min(0).max(30).optional().describe("Seconds to wait for its first output before returning. Default 5."),
}).strict();
const idInput = z.object({ id: z.string().regex(/^p\d{1,6}$/), tail: z.number().int().min(200).max(60_000).optional().describe("Characters from the end. Default 6000.") }).strict();

export function processTools(pm: ProcessManager): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const start: Tool<z.infer<typeof startInput>> = {
    name: "process_start",
    description: "Start a command that keeps running in the background (a dev server, a watcher, a long build) and return at once with its first output. Read more with process_output, end it with process_stop. Use shell for commands that finish.",
    risk: "consequential",
    noReplay: true, // a second copy of a server or a job is not the same as one
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => commandIsThirdParty(i.command, i.cwd),
    input: startInput,
    run: (i, ctx) => keepingScratch(i.command, i.cwd, ctx, async (): Promise<ToolOutput & { failed: boolean }> => {
      const p = pm.start({ command: i.command, owner: ownerOf(ctx), ...(i.cwd ? { cwd: i.cwd } : {}), ...(i.name ? { name: i.name } : {}), ...(ctx.tainted ? { tainted: true } : {}) });
      const until = Date.now() + (i.wait_s ?? 5) * 1000;
      while (Date.now() < until && !ctx.signal.aborted && p.state === "running" && !(pm.output(p.id)?.text.trim())) await new Promise((r) => setTimeout(r, 100));
      if (p.state === "running" && !ctx.signal.aborted && Date.now() < until) await new Promise((r) => setTimeout(r, Math.min(500, until - Date.now()))); // a little more of it
      const out = pm.output(p.id)!;
      const changed = pm.settled(p.id);
      if (changed) return { text: `${changed}\n${p.id} was stopped.\n${tail(out.text.trim(), 3000)}`.trim(), failed: true };
      const failed = p.state === "exited" && p.exitCode !== 0;
      const head = p.state === "running" ? `Started ${p.id} (pid ${p.pid}); it is running.` : `${p.id} exited with code ${p.exitCode}.`;
      return { text: `${head}\n${tail(out.text.trim(), 3000) || "(no output yet)"}`, failed };
    }),
  };
  const output: Tool<z.infer<typeof idInput>> = {
    name: "process_output",
    description: "Read the latest output of a background process this conversation started, and whether it is still running.",
    risk: "read_only",
    group: CODE_GROUP,
    untrustedOutput: true,
    input: idInput,
    async run(i, ctx) {
      const o = pm.output(i.id, ownerOf(ctx));
      if (!o) throw new Error(`No process ${i.id} in this conversation.`);
      return `${describe(o.info)}\n${tail(o.text.trim(), i.tail ?? 6000) || "(no output)"}`;
    },
  };
  const stop: Tool<z.infer<typeof idInput>> = {
    name: "process_stop",
    description: "End a background process this conversation started, with everything it started.",
    risk: "reversible",
    group: CODE_GROUP,
    input: idInput,
    async run(i, ctx) {
      const p = pm.stop(i.id, ownerOf(ctx));
      if (!p) throw new Error(`No process ${i.id} in this conversation.`);
      return `Stopped ${p.id} "${p.name}".`;
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "process_list",
    description: "List the background processes this conversation started, running or ended.",
    risk: "read_only",
    group: CODE_GROUP,
    input: z.object({}).strict(),
    async run(_i, ctx) {
      const all = pm.list(ownerOf(ctx));
      return all.length ? all.map(describe).join("\n") : "No background processes in this conversation.";
    },
  };
  return [start, output, stop, list];
}
