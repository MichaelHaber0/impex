import { handKeyToWindow, openImpexWindow } from "../desktop/launch.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// Shared start-up for the long-running entry points (agent, telegram, email, serve):
// load config, build the app, work out which interfaces are configured, start them, stop on Ctrl+C.
import { connectMcp, createApp, type App } from "../app.ts";
import { writeSessionPointer } from "../sessionlog/index.ts";
import { MCP_BOOT_WAIT_MS, settleWithin } from "./boot-wait.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { explainLines } from "../setup/friendly.ts";
import { createEmailChannel, impexAddress } from "../email/channel.ts";
import { desktopChannel } from "../notify/desktop.ts";
import { createTelegramApi } from "../telegram/bot.ts";
import { startAgent, type AgentParts } from "./agent-runner.ts";
import { autonomyNote } from "./commands.ts";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { takeData } from "../shared/own-files.ts";
import { applyRestore } from "../recovery/backup.ts";
import { childEnv } from "../tools/builtin/pc.ts";
import { mergeVaultConflicts, sshVaultTransport, syncMemory, syncSoon, syncTarget, syncVault, syncWordSoon } from "./sync.ts";
import { shareClaude } from "./sync-claude.ts";
import { startAutomations } from "../automations/index.ts";
import { readyForLinkKey, startBridge } from "../bridge.ts";
import type { Who } from "../http/who.ts";
import { WINDOW_KEY, WINDOW_KEY_NAME } from "../shared/window-key.ts";
import { SERVICE_RESTART_CODE, cleanEnv, installHelper, nextPort, relaunchNote, restartMode, startRelauncher, takeMarker, writeMarker, type UpdateMarker } from "../self/restart.ts";
import { canListen, createGuard, notTheCode, type HealNote } from "../self/guard.ts";
import { wirePet } from "../pet/index.ts";
import { describeInterrupted, journalAsService, recoverInterrupted } from "../brain/open-tasks.ts";
import type { TaskRecord } from "../brain/agent.ts";
import { createResumeDesk } from "./resume.ts";
import { RESTARTING, TURNED_AWAY_CODE } from "../shared/stopping.ts";
import { stillRunning } from "../shared/running.ts";
import { ASK_STATE, askNews } from "../models/own-server.ts";
import { whileLocked } from "../shared/fs-retry.ts";
import { givesBackWhenIdle } from "../shared/room.ts";
import { lastSignOfLife, noteCrashes, noteFailedStart } from "../self/last-words.ts";
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type InterfaceName = "telegram" | "email" | "http";
type Parts = Omit<AgentParts, "signal" | "onError">;

const SETUP: Record<InterfaceName, string> = {
  telegram: "TELEGRAM_BOT_TOKEN is not set. Create a bot with @BotFather and put its token in .env.",
  email: "Email could not start. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, run npm run gmail:auth, and add GMAIL_REFRESH_TOKEN to .env.",
  http: "IMPEX_API_TOKEN is not set. Put a long random value (24+ characters) in .env.",
};

/** Every interface the configuration allows. A problem with one (e.g. Gmail sign-in) is a warning, not a stop. */
export async function collectParts(app: App, signal: AbortSignal, warn: (line: string) => void): Promise<{ parts: Parts; notes: string[] }> {
  const { config } = app;
  const parts: Parts = {};
  const notes: string[] = [];

  const telegramToken = config.secrets.telegramToken;
  if (telegramToken) {
    if (config.telegramChats.length === 0) warn("IMPEX_TELEGRAM_CHAT_IDS is empty: the bot will only tell each sender their chat id. Add yours to .env and restart.");
    parts.telegram = { api: createTelegramApi(telegramToken), allowedChats: new Set(config.telegramChats) };
  }

  if (app.gmail) {
    try {
      const account = (await app.gmail.profile(signal)).emailAddress.toLowerCase();
      const address = config.email.address ?? impexAddress(account);
      const allow = new Set(config.email.allow.length ? config.email.allow : [account]);
      parts.email = { channel: createEmailChannel(app, { gmail: app.gmail, account, address, allow, signal }) };
      notes.push(`Email: write to ${address} (from ${[...allow].join(", ")}).`);
    } catch (e) {
      warn(`Email not started: ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    }
  }

  if (config.secrets.apiToken) {
    parts.http = { token: config.secrets.apiToken, port: config.apiPort };
    notes.push(`HTTP API: the chat website is at http://127.0.0.1:${config.apiPort}/ (npm run app opens it signed in); POST /v1/messages (Authorization: Bearer <IMPEX_API_TOKEN>), GET /health.`);
  }
  return { parts, notes };
}

/**
 * Self-restart (ADR-0029): report what the last restart did, keep a known-good copy of the restart helper,
 * and give the app the way to restart (it needs the local web server, whose /health the helper watches, or systemd).
 * `marker`: what that restart left. `healed`: self-heal has put the last good code back since, and says so itself (E-1727).
 * `who`: when a window has the key of this IMPEX, the next one gets that key too, or the window would be a stranger to it (ADR-0408).
 */
function wireSelfRestart(a: App, self: NonNullable<App["self"]>, port: number | undefined, stop: () => void, marker: UpdateMarker | undefined, healed: boolean, who: Who | undefined): void {
  const { dataDir } = a.config;
  if (marker?.rolledBack) {
    void a.notifier.notify(
      `I changed my own code ("${marker.note}") but the changed program did not start, so I put the previous code back and am running that. Restored: ${(marker.restored ?? []).join(", ") || "nothing"}.`,
      { title: "IMPEX: update undone", kind: "result" },
    ).catch(() => {});
  } else if (marker) {
    const changed = self.journal.pending().length > 0;
    self.journal.commit(healed ? `${marker.note} (did not start: self-heal put the last good code back)` : marker.note);
    if (changed && !healed) void a.notifier.notify(`I restarted and am now running my updated code: ${marker.note}\nSay "undo your last change" to put the previous code back.`, { title: "IMPEX updated itself", kind: "result" }).catch(() => {});
    else if (!healed) void a.notifier.notify(`I restarted and am back. ${marker.note}`.trim(), { title: "IMPEX restarted", kind: "result" }).catch(() => {});
  }
  const how = marker ? relaunchNote(marker) : undefined;
  if (how) {
    a.logger.warn("relaunch_trouble", { tries: marker?.relaunchTries, failed: Boolean(marker?.relaunchFailed) });
    void a.notifier.notify(how, { title: "IMPEX: restart trouble", kind: "message" }).catch(() => {});
  }
  const helper = installHelper(self.root, dataDir);
  const entry = process.argv[1];
  const service = restartMode() === "service"; // under systemd: exit and let it start IMPEX again
  if (!service && (port === undefined || !entry)) return;
  let restarting = false;
  /** Whatever still holds the process open (a request that does not end) gets a few seconds; the log says that it ended (E-1729). */
  const end = (code: number) => {
    stop();
    setTimeout(() => {
      a.logger.info("stopped", { why: "asked to restart; something still held it open after 8 s" });
      process.exit(code);
    }, 8_000).unref();
  };
  a.setRestarter(async (note) => {
    if (restarting) return "A restart is already under way.";
    restarting = true;
    writeMarker(dataDir, { note, at: new Date().toISOString() });
    void (async () => {
      for (let i = 0; i < 180 && a.busy(); i++) await wait(500); // let the task that asked finish its reply
      await wait(1_500);
      if (service || port === undefined || !entry) {
        process.exitCode = SERVICE_RESTART_CODE;
        return end(SERVICE_RESTART_CODE);
      }
      const env = { ...cleanEnv(), ...(who?.known() ? { [WINDOW_KEY_NAME]: WINDOW_KEY } : {}) };
      let next = port;
      try { next = nextPort(env, path.join(self.root, ".env")); } catch { /* it cannot be read at the moment: the start will say so */ }
      startRelauncher({ pid: process.pid, at: new Date().toISOString(), port: next, entry, args: process.argv.slice(2), root: self.root, dataDir, currentSet: self.journal.current, env }, helper);
      end(0);
    })();
    return "Restarting in a moment. The chat window reconnects by itself, and I will say there when I am back on the new code.";
  });
}

/**
 * The phone app (ADR-0035): a Cloudflare quick tunnel gives this IMPEX a public https address with no account.
 * The address changes each time, so IMPEX sends the new sign-in link to Michael's own channels (Telegram).
 * Everything still needs the API token; the link carries it after "#", which is never sent to any server.
 */
function startTunnel(a: App, port: number): void {
  // A fixed public address (IMPEX_PUBLIC_URL, e.g. https://theimpex.duckdns.org) makes the quick tunnel pointless.
  if (process.env.IMPEX_PUBLIC_URL?.trim()) return;
  const child = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "ignore", "pipe"], env: childEnv() });
  child.on("error", (e) => a.logger.warn("tunnel_failed", { detail: e.message }));
  let sent = false;
  child.stderr.on("data", (c: Buffer) => {
    const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(c.toString("utf8"))?.[0];
    if (!url || sent) return;
    sent = true;
    a.setLocalUrl(url);
    a.logger.info("tunnel_ready", {});
    void a.notifier.notify(`IMPEX is reachable from your phone at this link (keep it private, it signs you in):\n${url}/#token=${a.config.secrets.apiToken ?? ""}\nOpen it in Chrome or Safari and choose "Add to Home screen".`, { title: "IMPEX phone link", kind: "result" }).catch(() => {});
  });
  a.onClose(() => child.kill());
}

function openWindow(port: number, token: string): void {
  openImpexWindow(port, token);
}

/**
 * The model scout once a day (ADR-0089), when IMPEX_MODEL_SCOUT is on: the server runs it, so the PC can be off.
 * A restart does not run it again: the last run's time is in data/model-scout.json. Michael hears about it only when
 * the rotation changed.
 */
export function dailyModelScout(a: Pick<App, "config" | "logger" | "notifier" | "runModelScout" | "onClose">, timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = globalThis): void {
  if (!a.config.modelScout) return;
  const file = path.join(a.config.dataDir, "model-scout.json");
  const lastRun = () => {
    try {
      return Date.parse((JSON.parse(fs.readFileSync(file, "utf8")) as { lastRunAt?: string }).lastRunAt ?? "") || 0;
    } catch {
      return 0;
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const next = (ms: number) => {
    if (stopped) return;
    timer = timers.setTimeout(run, ms);
    (timer as { unref?: () => void }).unref?.();
  };
  const run = async () => {
    const last = lastRun();
    const due = last + 23.5 * 3_600_000 - Date.now();
    if (due > 0) return next(Math.min(due, 3_600_000));
    try {
      // The very first run is the big sweep (larger test budgets); every later one the daily scan.
      const r = await a.runModelScout(last ? {} : { sweep: true });
      if (r.added.length || r.gone.length) await a.notifier.notify(r.summary, { title: "IMPEX models" }).catch(() => {});
    } catch (e) {
      a.logger.warn("model_scout_failed", { detail: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
    next(3_600_000);
  };
  next(5 * 60_000); // not in the way of starting up
  a.onClose(() => {
    stopped = true;
    if (timer) timers.clearTimeout(timer);
  });
}

/** IMPEX runs already in this data folder: this start is refused, and nothing is wrong with the code (E-1550). */
export class AlreadyRunning extends ConfigError {}

/** What a lock says about the run that took it. */
export interface HeldLock { pid: number; startedAt?: string }

/**
 * One IMPEX per data folder (2026-11-25: a second copy, started by IMPEX itself, split the Telegram chats and
 * wiped saved reminders). Takes data/impex.lock, replacing one left by a process that is gone; returns its release.
 * `onLeft` is told about a lock that was left behind: that run was cut off, it did not end by itself.
 */
export function takeLock(dataDir: string, pid: number = process.pid, name = "impex.lock", onLeft?: (held: HeldLock) => void, alive: (pid: number, since?: number) => boolean = stillRunning): () => void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, name);
  const read = () => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
  let left: HeldLock | undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, JSON.stringify({ pid, startedAt: new Date().toISOString() }));
      fs.closeSync(fd);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 5) throw e;
      if (!read()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_000); // made a moment ago: its text follows
      const text = read();
      let held: number | undefined;
      let startedAt: string | undefined;
      try {
        const data = JSON.parse(text) as { pid?: unknown; startedAt?: unknown };
        held = Number(data.pid);
        if (typeof data.startedAt === "string") startedAt = data.startedAt;
      } catch { /* unreadable: stale */ }
      const since = startedAt === undefined ? NaN : Date.parse(startedAt);
      // A lock from before this machine booted is stale whatever runs under its pid now: a shutdown ends IMPEX
      // without its exit handler, and Windows soon gives that pid to another program. The same happens without a
      // reboot when IMPEX was killed (E-1551): stillRunning compares when the program under that pid began.
      const beforeBoot = since < Date.now() - os.uptime() * 1000 - 5_000;
      if (held && Number.isSafeInteger(held) && held !== pid && !beforeBoot && alive(held, since)) {
        throw new AlreadyRunning(`IMPEX is already running (pid ${held}); use self_restart or /reset instead of starting another copy.`);
      }
      // That question takes a second on Windows. Another start may have cleared the same lock away meanwhile and taken it: only
      // the text this start has judged is removed (E-1712).
      const gone = whileLocked(() => { if (read() !== text) return false; fs.rmSync(file, { force: true }); return true; }); // Windows: a scanner may hold it for a moment
      if (gone && held && Number.isSafeInteger(held)) left = { pid: held, ...(startedAt ? { startedAt } : {}) };
    }
  }
  if (left) onLeft?.(left);
  return () => {
    try {
      if ((JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: unknown }).pid === pid) fs.rmSync(file, { force: true });
    } catch { /* already gone */ }
  };
}

/**
 * One Telegram listener per bot on this computer, whatever data folder each copy uses (bug B-08: data/impex.lock
 * only stops a second copy in the same folder; a copy of the repository with the same .env polled the same bot).
 * The lock is named after a hash of the token, never the token. Returns the release, or the pid that holds it.
 */
export function takeTelegramLock(token: string, dir: string = process.env.IMPEX_LOCK_DIR?.trim() || path.join(os.homedir(), ".impex"), pid: number = process.pid): (() => void) | { heldBy: string } {
  const name = `telegram-${createHash("sha256").update(token).digest("hex").slice(0, 16)}.lock`;
  try {
    return takeLock(dir, pid, name);
  } catch (e) {
    if (e instanceof ConfigError) return { heldBy: /pid (\d+)/.exec(e.message)?.[1] ?? "?" };
    return () => {}; // the lock folder cannot be written: never a reason to lose Telegram
  }
}

/**
 * Run the configured interfaces (or just `only`) until Ctrl+C. Sets the exit code on a fatal error, one of its own when this start
 * was turned away for a reason `outside` the code (IMPEX runs already, the port is taken, the disk is full; E-1550, E-1720).
 * `onCrash`: an error nobody caught is about to end the program. `freePort`: the port the guard has asked for already, before any of
 * this code was loaded.
 */
export async function runInterfaces(only?: InterfaceName, hooks: { freePort?: number | undefined; onRunning?: (app: App) => void; onFailed?: (reason: string, outside: boolean) => void; onCrash?: (e: unknown) => void } = {}): Promise<void> {
  loadEnvFile(".env");
  loadStoredKeys();
  let app: App | undefined;
  let release: (() => void) | undefined;
  let dataDir = process.env.IMPEX_DATA_DIR?.trim() || "./data";
  const ac = new AbortController();
  // A stop of IMPEX itself: what runs is interrupted, not cancelled, and the next start carries it on (E-1141).
  process.once("SIGINT", () => ac.abort(RESTARTING));
  process.once("SIGTERM", () => ac.abort(RESTARTING)); // how a container host or service manager asks us to stop
  try {
    const config = loadConfig(process.env);
    dataDir = config.dataDir;
    let cutOff: HeldLock | undefined;
    const lastSign = lastSignOfLife(dataDir); // before this start writes to the log itself
    release = takeLock(dataDir, process.pid, "impex.lock", (held) => { cutOff = held; });
    if (process.env.IMPEX_PC_TOKEN?.trim()) readyForLinkKey(dataDir); // the server: his computer may give it a key now
    let restored: string | undefined;
    try { restored = await applyRestore({ dataDir, dir: config.backups.dir }); } catch (e) { restored = `The backup is not back yet: ${(e as Error).message} IMPEX goes on with it at its next start.`; }
    if (restored) console.error(restored.split(/(?<=\.) /)[0]); // the rest names reminders and mails, which no log holds
    takeData(dataDir);
    process.once("exit", release); // also when a restart ends the process with process.exit
    // Before anything else: the window starts IMPEX again every minute while the port is taken, and each of those starts brought up the
    // tool servers, waited 15 s for them and took up tasks first (E-1716).
    if (config.secrets.apiToken && (!only || only === "http") && hooks.freePort !== config.apiPort) await canListen(config.apiPort);
    app = createApp(config);
    const a = app;
    noteCrashes(a.logger, { onCrash: hooks.onCrash });
    if (restored) void a.notifier.notify(restored, { title: "IMPEX: backup", private: true });
    if (cutOff) a.logger.warn("last_run_cut_off", { startedAt: cutOff.startedAt, lastSignOfLife: lastSign });
    // Tells the executive controller (its own clone) where this IMPEX keeps its conversation reviews (ADR-0185).
    if (a.sessionLog) writeSessionPointer(a.sessionLog.dir);
    const warn = (line: string) => console.error(`! ${line}`);
    // A Windows notification (and, if Michael wants, a spoken one) for what IMPEX says while its window is closed.
    if (config.desktopNotify && process.platform === "win32") {
      a.notifier.addChannel(desktopChannel({ logger: a.logger, windowOpen: () => a.windowOpen(), speak: () => a.settings.get().speakNotifications === true }));
    }
    for (const w of config.warnings) warn(w);
    // Tasks the last run was cut off in (B-10): recorded as interrupted, and carried on once the tools are connected
    // (ADR-0301). Before the interfaces start, so a chat finds the task of its own conversation waiting for it.
    journalAsService();
    const desk = createResumeDesk(a, { signal: ac.signal });
    a.resumes = desk;
    try {
      let report: TaskRecord[] = [];
      const cut = recoverInterrupted(path.join(config.dataDir, "tasks.jsonl"), {
        redact: (t) => a.logger.redact(t),
        keep: (records) => { report = desk.take(records); },
        alive: (pid, startedAt) => Date.parse(startedAt) > Date.now() - os.uptime() * 1000 && stillRunning(pid, Date.parse(startedAt)),
      });
      if (!cut.length) desk.take([]);
      else {
        a.logger.warn("tasks_interrupted", { count: cut.length, ids: cut.map((r) => r.id).slice(0, 10), carriedOn: desk.waiting().length });
        if (report.length) void a.notifier.notify(describeInterrupted(report, (tool) => (a.tools.get(tool)?.risk ?? "consequential") !== "read_only"), { title: "IMPEX: a task was cut off by a restart", kind: "message" }).catch(() => {});
      }
    } catch { /* never in the way of starting */ }
    const all = await collectParts(a, ac.signal, warn);
    let parts = all.parts;
    if (parts.telegram && config.secrets.telegramToken) {
      const lock = takeTelegramLock(config.secrets.telegramToken);
      if (typeof lock === "function") process.once("exit", lock);
      else {
        warn(`Telegram not started: another IMPEX on this computer (pid ${lock.heldBy}) already answers this bot. This copy runs without Telegram.`);
        a.logger.warn("telegram_not_started", { reason: "another copy on this computer holds the bot", pid: lock.heldBy });
        const { telegram: _taken, ...rest } = parts;
        parts = rest;
      }
    }
    if (only) {
      const part = parts[only];
      if (!part) throw new ConfigError(SETUP[only]);
      parts = { [only]: part };
    }
    const mcpWork = connectMcp(a, config.mcpConfigFile).catch((e: unknown) => {
      warn(a.logger.redact(e instanceof Error ? e.message : String(e)));
      return { connected: [], failed: [] };
    });
    const report = (m: { connected: { name: string; tools: number }[]; failed: { name: string; error: string }[] }) => {
      for (const s of m.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
      for (const f of m.failed) warn(`MCP server ${f.name} unavailable: ${f.error}`);
    };
    // E-1045: a slow tool server does not hold the HTTP API, the chat channels and the schedulers back. E-2980: no tool server does.
    // The interfaces open at once (on his PC the window waited 10.8 s at the median of 259 starts, 20 s at every tenth); a job
    // that begins before the servers answered waits for them instead, at most as long as the start used to.
    a.toolsComing(settleWithin(mcpWork, MCP_BOOT_WAIT_MS).then((mcp) => {
      if (mcp) return report(mcp);
      warn(`MCP servers are still connecting after ${MCP_BOOT_WAIT_MS / 1000} s: jobs start now and get their tools when they answer.`);
      void mcpWork.then(report);
    }));
    // What the start and each job took goes back to the computer when nothing runs (E-2983).
    a.onClose(givesBackWhenIdle({ busy: () => a.busy() }).stop);
    // Model lists change (new free models, retired ones): look again every six hours while IMPEX runs.
    const rediscover = setInterval(() => void a.discoverModels().catch(() => {}), 6 * 3_600_000);
    rediscover.unref();
    a.onClose(() => clearInterval(rediscover));
    const { running, done, who } = await startAgent(a, {
      ...parts, ...(parts.http ? { http: { ...parts.http, introduce: handKeyToWindow } } : {}), signal: ac.signal,
      onError: (name, e) => warn(`${name} stopped: ${a.logger.redact(e instanceof Error ? e.message : String(e))}`),
    });
    console.error(`IMPEX is running: ${running.join("; ")}.${autonomyNote(a)} Ctrl+C to stop.`);
    // Once the window is up, so a carried-on task takes its turn there, shows as busy and can be stopped (ADR-0095).
    void mcpWork.then(() => desk.start()); // after the tool servers answered, as before (E-1045)
    const label: Record<InterfaceName, string> = { telegram: "Telegram", email: "Email", http: "HTTP API" };
    for (const n of all.notes) if (!only || n.startsWith(label[only])) console.error(n);
    const marker = a.self && takeMarker(config.dataDir);
    let healed: HealNote | undefined;
    // It healed itself (ADR-0065): say so once.
    try {
      healed = createGuard({ root: path.resolve(import.meta.dirname, "../.."), dataDir: config.dataDir }).takeNote();
      if (healed) {
        a.logger.warn("self_healed", { reason: healed.reason, broken: healed.broken });
        void a.notifier.notify(`My code failed to start twice after a change (${marker?.note ? `"${marker.note}"; ` : ""}${healed.reason.slice(0, 160)}), so I put back the last version that worked. I'm running on it now. The broken version is saved in ${healed.broken} if you want it looked at.`, { title: "IMPEX fixed itself", kind: "message" }).catch(() => {});
      }
    } catch { /* never in the way of starting */ }
    // At once with self-improvement on; else when he first has a safeword (ADR-0404).
    a.onSelf((self) => wireSelfRestart(a, self, parts.http?.port, () => ac.abort(RESTARTING), marker, Boolean(healed), who));
    if (process.env.IMPEX_TUNNEL === "on" && parts.http) startTunnel(a, parts.http.port);
    dailyModelScout(a);
    startAutomations(a);
    // The PC keeps a tunnel open to the server, so texts to the server can reach this PC (ADR-0057).
    { const t = syncTarget(); if (process.platform === "win32" && t && parts.http && process.env.IMPEX_BRIDGE !== "off") startBridge(a, parts.http.port, t, who); }
    if (process.platform === "win32" && parts.http) {
      const port = parts.http.port, token = a.config.secrets.apiToken ?? "";
      try { wirePet(a, { platform: process.platform, port, token, ...(who ? { headers: who.own } : {}), openChat: () => openWindow(port, token) }); } catch { /* never in the way of starting */ }
    }
    // His IMPEX account saves by itself (ADR-0424). Only where there is a window to log in with: a server has none.
    if (restartMode() !== "service") a.account.start();
    // One memory with the server (ADR-0037): merge now and every 15 minutes, when IMPEX_SYNC_HOST is set.
    const target = syncTarget();
    shareClaude(a, target); // one key and one count for the paid Claude models on both machines (ADR-0401)
    if (target) {
      const mergeAside = () => {
        try {
          const r = mergeVaultConflicts(a.config.dataDir, a.vault);
          if (r && r.files) a.logger.info("vault_conflicts_merged", r);
        } catch (e) {
          a.logger.warn("vault_conflicts_merge_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
        }
      };
      a.vault.onUnlock(mergeAside);
      const sync = () => {
        try {
          a.logger.info("memory_sync", { result: syncMemory(a.config.dataDir, target, a.safeword).join(", ") });
        } catch (e) {
          a.logger.warn("memory_sync_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
        }
        // Connections added or removed on the other computer, and keys that arrived with the vault (ADR-0092).
        const refreshConnections = () => void a.connections.refresh().catch((e: unknown) => a.logger.warn("connections_refresh_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }));
        // The vault goes along as the sealed file it already is: the server never holds a key or a plain secret.
        try {
          const result = syncVault(a.config.dataDir, sshVaultTransport(target));
          if (result === "pulled" || result === "conflict-resolved") a.vault.reload();
          if (result !== "same") a.logger.info("vault_sync", { result });
          mergeAside(); // F-7: a copy set aside by a conflict goes back into the vault; the next sync carries it over
          if (result === "different-vault") a.logger.warn("vault_sync_different", { detail: "This device and the server made separate vaults; neither was changed. Keep one of them." });
        } catch (e) {
          a.logger.warn("vault_sync_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
        }
        refreshConnections();
      };
      setTimeout(sync, 20_000).unref();
      setInterval(sync, 15 * 60_000).unref();
      syncSoon(a, () => {
        try { a.logger.info("memory_sync", { result: syncMemory(a.config.dataDir, target, a.safeword).join(", "), reason: "rule" }); }
        catch (e) { a.logger.warn("memory_sync_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }); }
      });
      a.onClose(syncWordSoon(a.safeword, target, { failed: (detail) => a.logger.warn("safeword_sync_failed", { detail: a.logger.redact(detail).slice(0, 200) }) }));
    }
    // Michael hears what his standing rules hold back (first time, then at most weekly) and when one runs out; nothing else.
    const ruleFollowUps = () => {
      try {
        for (const text of a.directives.followUps()) void a.notifier.notify(text, { title: "IMPEX: your standing rule", kind: "message" }).catch(() => {});
      } catch (e) {
        a.logger.warn("directive_followup_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
    };
    setTimeout(ruleFollowUps, 2 * 60_000).unref();
    setInterval(ruleFollowUps, 15 * 60_000).unref();
    // The server is synced by the PC (it has no sync of its own): the same minute timer takes in a changed vault and connection list.
    setInterval(() => {
      try { a.vault.reload(); } catch { /* never in the way */ }
      void a.connections.refresh().catch(() => { /* logged by the manager; never in the way */ });
    }, 60_000).unref();
    // The free server for his own models (ADR-0416): told once, when Oracle gave it or said no.
    if (process.platform === "linux") setInterval(() => {
      const news = askNews(ASK_STATE, path.join(a.config.dataDir, "own-server-told"), a.modelProviders().some((p) => p.id === "modelhost" && p.on));
      if (news) void a.notifier.notify(news, { title: "IMPEX: your own model server", kind: "message", urgent: true }).catch(() => {});
    }, 5 * 60_000).unref();
    // For somebody who uses Dive on Windows: its helper once in advance, when the start itself is over (ADR-0393).
    setTimeout(() => void a.dive.warm(), 45_000).unref();
    hooks.onRunning?.(a);
    await done;
    a.logger.info("stopped", { why: ac.signal.aborted ? "asked to stop or restart" : "nothing left to run" });
  } catch (e) {
    noteFailedStart(app?.logger, dataDir, e, e instanceof AlreadyRunning);
    const outside = e instanceof AlreadyRunning || notTheCode(e, path.resolve(dataDir), hooks.freePort);
    process.exitCode = outside ? TURNED_AWAY_CODE : 1;
    const said = e instanceof Error ? e.message : String(e);
    const detail = (app?.logger.redact(said) ?? said).split("\n")[0]!.slice(0, 300);
    hooks.onFailed?.(`${e instanceof Error ? e.name : "Error"}: ${detail}`, outside);
    // Plain words first (ADR-0103); the technical line is for whoever helps, with any key in it blanked out.
    console.error(`\n${explainLines(e)}`);
    if (!(e instanceof ConfigError)) console.error(`  (Technical detail: ${detail})`);
  } finally {
    ac.abort(RESTARTING); // stop anything that did start
    app?.close();
    release?.();
  }
}
