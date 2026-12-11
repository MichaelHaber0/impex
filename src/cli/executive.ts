// `npm run executive -- <command>`: the IMPEX Executive Controller (docs/exec/README.md).
// An internal development tool for Michael's own computer, not part of the IMPEX product or its public service.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { readSessionPointer } from "../sessionlog/ship.ts";
import { ClaudeAgent, CodexAgent, DEFAULT_CLAUDE_TOOLS, OpenCodeAgent, defaultChecks, fastForward, relaunchSpec, spawnRunner } from "../executive/agents.ts";
import type { AgentPort } from "../executive/agents.ts";
import { BUILD_MODEL, DEFAULT_LIMITS, ExecutiveController, PLAN_MODELS } from "../executive/controller.ts";
import type { Limits } from "../executive/controller.ts";
import { dashboardToken, ownerAction, startDashboard, statusOf } from "../executive/dashboard.ts";
import { readDirectives, reportProblems } from "../executive/documents.ts";
import { loadQueue, nextFor, queueBench, queueProblems } from "../executive/queue.ts";
import { Store, openChildLog, pidAlive } from "../executive/store.ts";
import { Sidecar } from "../executive/sidecar.ts";
import type { SideOutcome } from "../executive/sidecar.ts";
import { readPlanUsage } from "../executive/usage.ts";
import { DEFAULT_WATCHDOG, assess, recover, writeLoop } from "../executive/watchdog.ts";

const HELP = `IMPEX Executive Controller
  init                 Write data/executive/config.json from what is installed on this computer
  probe                Check that GPT, Claude, the Codex auditor and OpenCode can be reached at $0
  run [--cycles N]     Run up to N management cycles now (default from the config), then exit
  daemon [--dashboard] Keep running: one cycle, then wait; survives restarts through its checkpoints
  watchdog [--recover] Judge whether the controller is alive, hung or silent; with --recover, start or restart it (bounded)
  dashboard            Only the local owner dashboard (prints its address)
  status               What each agent is doing, as JSON
  start|pause|resume|stop [reason]
  redirect "<title>"   Put an owner priority at the top of the queue
  reject T-nnn "<why>" Send a change in review back
  restore cycle-nnnnn.json
  seed [file]          Import the repository backlog (docs/exec/queue.json) into an empty controller queue
  validate             Check docs/exec: backlog, directives and reports
Options: --state <dir> (default <repo>/data/executive)
`;

const Config = z.object({
  repo: z.string(),
  workdir: z.string(),
  codex: z.array(z.string()),
  codexModel: z.string().optional(),
  claude: z.array(z.string()),
  claudeModel: z.string().optional(),
  claudeEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  claudeTools: z.array(z.string()).optional(),
  opencode: z.object({ command: z.array(z.string()), model: z.string() }).optional(),
  port: z.number().int().min(1024).max(65535),
  intervalMin: z.number().min(1).max(24 * 60),
  /** Push a verified task's claude/exec-t-nnn branch to origin, so it can become a draft PR. */
  pushBranches: z.boolean().optional(),
  /** Between cycles, fast-forward the controller's own checkout; when it moved, start again on the new code. */
  selfUpdate: z.boolean().optional(),
  limits: z.record(z.string(), z.unknown()).optional(),
  /** Pace GPT and Codex by the ChatGPT plan's own 5-hour and weekly windows (default on). */
  planPacing: z.boolean().optional(),
  /** Percent of each plan window left unused for Michael's own work (default 5). */
  reservePercent: z.number().min(0).max(50).optional(),
  /** Read-only GPT research and Codex reviews while Claude builds (default on). */
  sidecar: z.boolean().optional(),
  /** Plan each task before Claude builds it (default on): owner rule 2026-12-04, "Always plan with Fable 5.2". */
  plan: z.boolean().optional(),
  /** The planning model (default claude-fable-5-2) and the one used only when it is refused or out of quota. */
  planModel: z.string().optional(),
  planFallbackModel: z.string().optional(),
  /** How much planning may use (owner 2026-12-04 20:08Z: "use less usage for fable 5.2"); defaults in PLAN_DEFAULTS. */
  planEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  planPerDay: z.number().int().min(0).max(50).optional(),
  planMinChars: z.number().int().min(0).optional(),
  /** Where the live IMPEX keeps its conversation reviews (its data/session-reports folder, ADR-0185). Unset: not read. */
  sessionReports: z.string().optional(),
  /** Watchdog thresholds in minutes (defaults in src/executive/watchdog.ts). */
  watchdog: z.object({ marginMin: z.number().min(0), silentMin: z.number().min(1), heartbeatMin: z.number().min(1) }).partial().optional(),
}).strict();
type Config = z.infer<typeof Config>;

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

function detect(): Config {
  const home = os.homedir();
  const exe = process.platform === "win32" ? ".exe" : "";
  const codexJs = path.join(home, "impex-tools", "codex", "node_modules", "@openai", "codex", "bin", "codex.js");
  const claude = path.join(home, ".local", "bin", `claude${exe}`);
  const opencode = process.platform === "win32" ? path.join(process.env.LOCALAPPDATA ?? "", "Programs", "ai.opencode.desktop", "resources", "opencode-cli.exe") : "";
  return {
    repo: repoRoot,
    workdir: `${repoRoot}-executive-work`,
    codex: fs.existsSync(codexJs) ? [process.execPath, codexJs] : [],
    claude: fs.existsSync(claude) ? [claude] : [],
    ...(opencode && fs.existsSync(opencode) ? { opencode: { command: [opencode], model: "opencode/deepseek-v4.1-flash-free" } } : {}),
    port: 7721,
    intervalMin: 15,
  };
}

function loadConfig(store: Store): Config {
  const file = path.join(store.dir, "config.json");
  if (!fs.existsSync(file)) throw new Error(`No ${file}. Run: npm run executive -- init`);
  // Windows PowerShell 5.1 writes a byte-order mark when it saves UTF-8; accept a file edited that way.
  return Config.parse(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
}

function build(store: Store, config: Config, signal?: AbortSignal, sideSignal: AbortSignal | undefined = signal) {
  const limits: Limits = { ...DEFAULT_LIMITS, ...(config.limits as Partial<Limits> | undefined) };
  const executive = new CodexAgent("gpt", { command: config.codex, sandbox: "read-only", ...(config.codexModel ? { model: config.codexModel } : {}) });
  const auditor = new CodexAgent("codex", { command: config.codex, sandbox: "read-only", ...(config.codexModel ? { model: config.codexModel } : {}) });
  const engineer = new ClaudeAgent({ command: config.claude, allowedTools: config.claudeTools ?? DEFAULT_CLAUDE_TOOLS, model: config.claudeModel ?? BUILD_MODEL, ...(config.claudeEffort ? { effort: config.claudeEffort } : {}) });
  const support: AgentPort | undefined = config.opencode ? new OpenCodeAgent(config.opencode) : undefined;
  const mandateFile = path.join(config.repo, "docs", "exec", "EXECUTIVE.md");
  const controller = new ExecutiveController({
    store, executive, engineer, auditor, ...(support ? { support } : {}), run: spawnRunner, checks: defaultChecks(), repo: config.repo,
    workdir: config.workdir, mandate: fs.readFileSync(mandateFile, "utf8"), limits, now: () => new Date(), ...(signal ? { signal } : {}),
    pushBranches: config.pushBranches === true,
    // The live IMPEX's own pointer when the config names no folder (the controller runs from a clone, not the live checkout).
    ...(config.sessionReports || readSessionPointer() ? { sessionFindings: path.resolve(config.sessionReports ?? readSessionPointer()!) } : {}),
    ...(config.planPacing !== false ? { planUsage: (now: Date) => readPlanUsage(now) } : {}),
    ...(config.reservePercent !== undefined ? { reservePercent: config.reservePercent } : {}),
    ...(config.plan !== false ? { planModels: {
      primary: config.planModel ?? PLAN_MODELS.primary, fallback: config.planFallbackModel ?? PLAN_MODELS.fallback,
      ...(config.planEffort ? { effort: config.planEffort } : {}), ...(config.planPerDay !== undefined ? { perDay: config.planPerDay } : {}),
      ...(config.planMinChars !== undefined ? { minChars: config.planMinChars } : {}),
    } } : {}),
  });
  const sidecar = config.sidecar === false ? undefined : new Sidecar({
    store, executive, auditor, run: spawnRunner, repo: config.repo, now: () => new Date(), perDay: limits.sidecarPerDay,
    timeoutMs: limits.timeoutMs.gpt, diffChars: limits.auditDiffChars, ...(config.planPacing !== false ? { planUsage: (now: Date) => readPlanUsage(now) } : {}),
    ...(config.reservePercent !== undefined ? { reservePercent: config.reservePercent } : {}), ...(sideSignal ? { signal: sideSignal } : {}),
  });
  return { controller, sidecar, agents: [executive, engineer, auditor, ...(support ? [support] : [])] };
}

const alive = pidAlive;

/**
 * Takes the one-controller lock and beats every minute while this process lives, so a cycle that runs for an hour
 * (Claude's work, a full check) never looks stale and a second copy started by the scheduler cannot take over.
 */
function holdLock(store: Store, now: Date): () => void {
  store.acquireLock(process.pid, now, alive);
  const beat = setInterval(() => store.heartbeat(process.pid, new Date()), 60_000);
  beat.unref();
  return () => {
    clearInterval(beat);
    store.releaseLock(process.pid);
  };
}

async function sleepUntil(ms: number, store: Store, signal: AbortSignal): Promise<void> {
  const end = Date.now() + ms;
  const before = store.control().mode;
  while (Date.now() < end && !signal.aborted) {
    await new Promise((r) => setTimeout(r, Math.min(5_000, end - Date.now())));
    // The owner pressed resume or start: go now instead of finishing the wait.
    if (before !== "run" && store.control().mode === "run") return;
  }
}

async function main(): Promise<number> {
  const args = parseArgs({ args: process.argv.slice(2), options: { state: { type: "string" }, cycles: { type: "string" }, dashboard: { type: "boolean" }, recover: { type: "boolean" }, help: { type: "boolean", short: "h" } }, allowPositionals: true });
  const [command, ...rest] = args.positionals;
  if (args.values.help || !command) {
    process.stdout.write(HELP);
    return 0;
  }
  const store = new Store(path.resolve(args.values.state ?? path.join(repoRoot, "data", "executive")));
  const now = new Date();
  const out = (v: unknown) => process.stdout.write(`${typeof v === "string" ? v : JSON.stringify(v, null, 2)}\n`);
  switch (command) {
    case "init": {
      const file = path.join(store.dir, "config.json");
      if (fs.existsSync(file)) {
        out(`${file} already exists; edit it or delete it to detect again.`);
        return 0;
      }
      const config = detect();
      fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
      out({ written: file, config });
      return 0;
    }
    case "probe": {
      const { agents } = build(store, loadConfig(store));
      for (const a of agents) out({ agent: a.label, ...(await a.probe()) });
      return 0;
    }
    case "run": {
      const config = loadConfig(store);
      const release = holdLock(store, now);
      try {
        const { controller } = build(store, config);
        out(await controller.run(args.values.cycles ? Number(args.values.cycles) : undefined));
      } finally {
        release();
      }
      return 0;
    }
    case "daemon": {
      const config = loadConfig(store);
      const release = holdLock(store, now);
      const abort = new AbortController();
      const shutdown = () => abort.abort();
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      const server = args.values.dashboard ? startDashboard(store, config.port) : undefined;
      if (server) out(`dashboard: http://127.0.0.1:${config.port}/?t=${dashboardToken(store)}`);
      const sideStop = new AbortController();
      const { controller, sidecar } = build(store, config, abort.signal, AbortSignal.any([abort.signal, sideStop.signal]));
      let updated = false;
      // GPT and Codex work read-only beside the cycle while Claude builds (research, reviews of main), paced by the plan.
      const sideLoop = (async () => {
        while (sidecar && !sideStop.signal.aborted) {
          let r: SideOutcome;
          try {
            r = await sidecar.step();
          } catch (error) {
            r = { kind: "idle", reason: error instanceof Error ? error.message : String(error) };
          }
          if (r.kind !== "idle") out({ at: new Date().toISOString(), sidecar: r });
          const wait = r.kind !== "idle" ? 5_000 : r.until ? Math.min(Math.max(60_000, Date.parse(r.until) - Date.now()), 15 * 60_000) : 60_000;
          await sleepUntil(wait, store, sideStop.signal);
        }
      })();
      try {
        while (!abort.signal.aborted) {
          store.heartbeat(process.pid, new Date());
          writeLoop(store, { runningSince: new Date().toISOString() });
          // A thrown error must not end the daemon (it would sit idle until the next scheduled start): log it, back off, go on.
          let outcomes: Awaited<ReturnType<typeof controller.run>> = [];
          try {
            outcomes = await controller.run(1);
          } catch (error) {
            out({ at: new Date().toISOString(), crashed: error instanceof Error ? error.message : String(error) });
            outcomes = [{ kind: "failed", step: "idle", error: error instanceof Error ? error.message : String(error) }];
          }
          const last = outcomes[outcomes.length - 1];
          out({ at: new Date().toISOString(), outcomes });
          if (config.selfUpdate && store.loadState(new Date()).step === "idle") {
            const moved = await fastForward(config.repo);
            if (moved) {
              out(`controller updated to ${moved}; starting the new code`);
              updated = true;
              break;
            }
          }
          let wait = config.intervalMin * 60_000;
          if (last?.kind === "waiting") wait = Math.min(Math.max(60_000, Date.parse(last.until) - Date.now()), 60 * 60_000);
          else if (last?.kind === "failed") wait = Math.max(60_000, controller.backoffMs());
          else if (last?.kind === "stopped" || last?.kind === "paused") wait = 60_000;
          writeLoop(store, { finishedAt: new Date().toISOString(), ...(last ? { outcome: last.kind } : {}), wakeAt: new Date(Date.now() + wait).toISOString() });
          await sleepUntil(wait, store, abort.signal);
        }
      } finally {
        sideStop.abort();
        await sideLoop;
        server?.closeAllConnections();
        await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
        release();
      }
      if (updated) {
        // The lock and the dashboard port are free: the new copy takes them (a scheduler copy that wins the race is fine too).
        const { cmd, args: argv } = relaunchSpec(process.execPath, process.execArgv, process.argv);
        const log = openChildLog(store.dir, "daemon.log");
        spawn(cmd, argv, { cwd: process.cwd(), detached: true, windowsHide: true, stdio: ["ignore", log, log] }).unref();
      }
      return 0;
    }
    case "watchdog": {
      const config = loadConfig(store);
      const limits: Limits = { ...DEFAULT_LIMITS, ...(config.limits as Partial<Limits> | undefined) };
      const a = assess(store, now, limits, { ...DEFAULT_WATCHDOG, ...config.watchdog });
      if (!args.values.recover) {
        out(a);
        return a.verdict === "healthy" || a.verdict === "held" ? 0 : 1;
      }
      const result = await recover(store, a, {
        now,
        kill: async (pid) => {
          try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
          for (let i = 0; i < 20 && pidAlive(pid); i++) await new Promise((r) => setTimeout(r, 500));
          if (pidAlive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
        },
        start: async () => {
          const log = openChildLog(store.dir, "daemon.log");
          const child = spawn(process.execPath, [path.join(repoRoot, "src", "cli", "executive.ts"), "daemon", "--dashboard", "--state", store.dir], { detached: true, stdio: ["ignore", log, log], windowsHide: true, cwd: repoRoot });
          child.unref();
        },
      });
      out({ assessment: a, recovery: result });
      return 0;
    }
    case "dashboard": {
      const config = loadConfig(store);
      startDashboard(store, config.port);
      out(`dashboard: http://127.0.0.1:${config.port}/?t=${dashboardToken(store)}`);
      await new Promise(() => {});
      return 0;
    }
    case "status":
      out(statusOf(store, now));
      return 0;
    case "start":
    case "pause":
    case "resume":
    case "stop":
      out(ownerAction(store, { action: command, reason: rest.join(" ") || "command line" }, now));
      return 0;
    case "redirect":
      out(ownerAction(store, { action: "redirect", title: rest.join(" ") }, now));
      return 0;
    case "reject":
      out(ownerAction(store, { action: "reject", taskId: rest[0], reason: rest.slice(1).join(" ") }, now));
      return 0;
    case "restore":
      out(ownerAction(store, { action: "restore", checkpoint: rest[0] }, now));
      return 0;
    case "seed": {
      const current = store.loadQueue();
      if (current.items.length) throw new Error("The controller queue is not empty; seeding only fills an empty one.");
      const source = loadQueue(path.resolve(rest[0] ?? path.join(repoRoot, "docs", "exec", "queue.json")));
      store.saveQueue(source);
      out({ seeded: source.items.length, next: nextFor(source, "claude")?.id ?? null, bench: queueBench(source) });
      return 0;
    }
    case "validate": {
      const dir = path.join(repoRoot, "docs", "exec");
      const problems: string[] = [];
      problems.push(...queueProblems(JSON.parse(fs.readFileSync(path.join(dir, "queue.json"), "utf8"))).map((p) => `queue.json: ${p}`));
      for (const d of readDirectives(path.join(dir, "directives"))) problems.push(...d.problems.map((p) => `directives/${d.file}: ${p}`));
      const reports = path.join(dir, "reports");
      for (const f of fs.existsSync(reports) ? fs.readdirSync(reports).filter((f) => f.endsWith(".md")) : []) {
        problems.push(...reportProblems(fs.readFileSync(path.join(reports, f), "utf8")).map((p) => `reports/${f}: ${p}`));
      }
      out(problems.length ? problems : "docs/exec is valid");
      return problems.length ? 1 : 0;
    }
    default:
      throw new Error(`Unknown command ${command}. Run npm run executive -- --help`);
  }
}

main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
