import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// Shared start-up for the long-running entry points (agent, telegram, email, whatsapp, serve):
// load config, build the app, work out which interfaces are configured, start them, stop on Ctrl+C.
import { connectMcp, createApp, type App } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { createEmailChannel, impexAddress } from "../email/channel.ts";
import { desktopChannel } from "../notify/desktop.ts";
import { createTelegramApi } from "../telegram/bot.ts";
import { createWhatsAppApi } from "../whatsapp/whatsapp.ts";
import { startAgent, type AgentParts } from "./agent-runner.ts";
import { autonomyNote } from "./commands.ts";
import { spawn } from "node:child_process";
import { childEnv } from "../tools/builtin/pc.ts";
import { syncMemory, syncTarget } from "./sync.ts";
import { startWakeListener } from "../voice/wake.ts";
import { startAutomations } from "../automations/index.ts";
import { claudeAllowed, runClaude } from "../self/claude.ts";
import { startBridge } from "../bridge.ts";
import { SERVICE_RESTART_CODE, cleanEnv, installHelper, restartMode, startRelauncher, takeMarker, writeMarker } from "../self/restart.ts";
import { createGuard } from "../self/guard.ts";
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type InterfaceName = "telegram" | "email" | "whatsapp" | "http";
type Parts = Omit<AgentParts, "signal" | "onError">;

const SETUP: Record<InterfaceName, string> = {
  telegram: "TELEGRAM_BOT_TOKEN is not set. Create a bot with @BotFather and put its token in .env.",
  email: "Email could not start. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, run npm run gmail:auth, and add GMAIL_REFRESH_TOKEN to .env.",
  whatsapp: "WhatsApp is not set up: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN (see READ.md).",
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

  const wa = config.secrets.whatsapp;
  if (wa) {
    if (config.whatsapp.numbers.length === 0) warn("IMPEX_WHATSAPP_NUMBERS is empty: every WhatsApp message will be ignored.");
    parts.whatsapp = {
      api: createWhatsAppApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, version: config.whatsapp.version }),
      appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId,
      allowed: new Set(config.whatsapp.numbers), port: config.whatsapp.port, host: config.whatsapp.host,
    };
    notes.push(
      `WhatsApp: expose the webhook with a public HTTPS tunnel (e.g. cloudflared tunnel --url http://127.0.0.1:${config.whatsapp.port}) ` +
        "and register <tunnel URL>/whatsapp/webhook in the Meta app.",
    );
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
 */
function wireSelfRestart(a: App, self: NonNullable<App["self"]>, port: number | undefined, stop: () => void): void {
  const { dataDir } = a.config;
  const marker = takeMarker(dataDir);
  if (marker?.rolledBack) {
    void a.notifier.notify(
      `I changed my own code ("${marker.note}") but the changed program did not start, so I put the previous code back and am running that. Restored: ${(marker.restored ?? []).join(", ") || "nothing"}.`,
      { title: "IMPEX: update undone", kind: "result" },
    ).catch(() => {});
  } else if (marker) {
    self.journal.commit(marker.note);
    void a.notifier.notify(`I restarted and am now running my updated code: ${marker.note}\nSay "undo your last change" to put the previous code back.`, { title: "IMPEX updated itself", kind: "result" }).catch(() => {});
  }
  const helper = installHelper(self.root, dataDir);
  const entry = process.argv[1];
  const service = restartMode() === "service"; // under systemd: exit and let it start IMPEX again
  if (!service && (port === undefined || !entry)) return;
  let restarting = false;
  a.setRestarter(async (note) => {
    if (restarting) return "A restart is already under way.";
    restarting = true;
    writeMarker(dataDir, { note, at: new Date().toISOString() });
    void (async () => {
      for (let i = 0; i < 180 && a.busy(); i++) await wait(500); // let the task that asked finish its reply
      await wait(1_500);
      if (service || port === undefined || !entry) {
        process.exitCode = SERVICE_RESTART_CODE;
        stop();
        setTimeout(() => process.exit(SERVICE_RESTART_CODE), 8_000).unref(); // whatever still holds the process open
        return;
      }
      startRelauncher({ pid: process.pid, port, entry, args: process.argv.slice(2), root: self.root, dataDir, currentSet: self.journal.current, env: cleanEnv() }, helper);
      stop();
      setTimeout(() => process.exit(0), 8_000).unref(); // whatever still holds the process open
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

/** The offline wake word (ADR-0038): runs while "Listen for my name" is on; opens the window when it is closed. */
/** Seconds since the last keyboard or mouse input on this PC. */
async function pcIdleSeconds(): Promise<number> {
  const { powershell } = await import("../tools/builtin/pc.ts");
  const r = await powershell(`Add-Type -Name I -Namespace Idle -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L l);'; $l = New-Object Idle.I+L; $l.s = 8; [void][Idle.I]::GetLastInputInfo([ref]$l); [int](([Environment]::TickCount - $l.t) / 1000)`, { signal: AbortSignal.timeout(8000), timeoutMs: 8000 });
  const n = Number(r.stdout.trim());
  return Number.isFinite(n) ? n : 0;
}

function wakeWord(a: App, port: number): void {
  let listener: ReturnType<typeof startWakeListener> | undefined;
  let heard = 0; // wakes that count: Michael was at the PC
  const check = () => {
    const on = a.settings.get().alwaysListen === true;
    if (on && !listener) {
      const words = a.settings.get().wakeWords ?? ["impex"];
      listener = startWakeListener({
        words: [...words, ...words.map((w) => `hey ${w}`), ...words.map((w) => `okay ${w}`)],
        onWake: () => {
          void pcIdleSeconds().then((idle) => {
            if (idle > 600) return void a.logger.info("wake_word_ignored", { idle }); // away from the PC: the phone answers
            heard++;
            a.logger.info("wake_word", {});
            if (!a.windowOpen()) openWindow(port, a.config.secrets.apiToken ?? "");
          }).catch(() => { heard++; });
        },
        onError: (detail) => a.logger.warn("wake_listener_failed", { detail: detail.slice(0, 200) }),
      });
      wakeCount = () => heard;
      wakeRunning = () => listener?.running() ?? false;
    } else if (!on && listener) {
      listener.stop();
      listener = undefined;
    }
  };
  check();
  const t = setInterval(check, 3_000);
  t.unref();
  a.onClose(() => (clearInterval(t), listener?.stop()));
}
export let wakeCount = (): number => 0;
export let wakeRunning = (): boolean => false;

function startDesktopPet(): void {
  try {
    const petDir = path.resolve(import.meta.dirname, "../../workspace/desktop-pet");
    if (fs.existsSync(path.join(petDir, "package.json"))) {
      const child = process.platform === "win32"
        ? spawn("cmd.exe", ["/d", "/s", "/c", "npm start"], { cwd: petDir, detached: true, stdio: "ignore", windowsHide: true })
        : spawn("npm", ["start"], { cwd: petDir, detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
    }
  } catch { /* ignore if desktop pet cannot start */ }
}

function openWindow(port: number, token: string): void {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter((r): r is string => Boolean(r));
  const edge = roots.map((r) => path.join(r, "Microsoft", "Edge", "Application", "msedge.exe")).find((p) => fs.existsSync(p));
  const url = `http://127.0.0.1:${port}/#token=${token}&wake=1`;
  const child = edge ? spawn(edge, [`--app=${url}`, "--window-size=1180,820", "--autoplay-policy=no-user-gesture-required"], { detached: true, stdio: "ignore" }) : spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

/** The whole unit suite once a night (03:30); a message only when it fails (ADR-0036). */
function nightlyTests(a: App): void {
  const root = path.resolve(import.meta.dirname, "../..");
  if (!fs.existsSync(path.join(root, "test", "unit"))) return;
  const schedule = () => {
    const next = new Date();
    next.setHours(3, 30, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    const t = setTimeout(run, next.getTime() - Date.now());
    t.unref();
  };
  const run = () => {
    const child = spawn(process.execPath, ["--test", "--test-timeout=120000", "test/unit/**/*.test.ts"], { cwd: root, env: childEnv(), windowsHide: true });
    let out = "";
    child.stdout.on("data", (c: Buffer) => void (out = (out + c.toString("utf8")).slice(-20_000)));
    child.on("close", (code) => {
      const fail = /^\W*fail (\d+)/m.exec(out)?.[1];
      a.logger.info("nightly_tests", { code, fail });
      if (code !== 0) {
        const names = [...new Set(out.split("\n").filter((l) => /^\s*✖/.test(l) && !/failing tests:/.test(l)).map((l) => l.trim()))].slice(0, 8).join("\n");
        // Where Claude Code is installed and signed in (the server), Claude fixes it right away (ADR-0054).
        if (claudeAllowed()) {
          void (async () => {
            const details = out.slice(out.indexOf("failing tests:")).slice(0, 6000);
            const r = await runClaude(root, `The nightly unit tests fail. Find the cause of each failure and fix it.\n\n${details}`, { dataDir: a.config.dataDir });
            const again = await new Promise<number | null>((done) => { const c = spawn(process.execPath, ["--test", "--test-timeout=120000", "test/unit/**/*.test.ts"], { cwd: root, env: childEnv(), windowsHide: true }); c.on("close", done); c.on("error", () => done(1)); });
            await a.notifier.notify(`My nightly self-test found ${fail ?? "some"} failing test(s), and Claude worked on it.\n\n${r.summary.slice(-1200)}\n\n${again === 0 ? "All tests pass now; restarting on the fix." : "Some tests still fail: say \"fix your failing tests\" and I'll try again."}`, { title: again === 0 ? "IMPEX fixed itself" : "IMPEX self-test still failing", kind: "alert" }).catch(() => {});
            if (again === 0 && r.patch) setTimeout(() => a.restart("Restarted on Claude's nightly fix."), 5000).unref();
            schedule();
          })();
          return;
        }
        void a.notifier.notify(`My nightly self-test found ${fail ?? "some"} failing test(s):\n${names}\nSay "fix your failing tests" to have me look.`, { title: "IMPEX self-test failed", kind: "alert" }).catch(() => {});
      }
      schedule();
    });
    child.on("error", () => schedule());
  };
  schedule();
}

/** Whether `pid` is a running IMPEX (a node process); on Linux a recycled pid of something else does not count. */
function impexAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
  if (process.platform !== "linux") return true;
  try { return /node/i.test(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8")); } catch { return true; }
}

/**
 * One IMPEX per data folder (2026-11-25: a second copy, started by IMPEX itself, split the Telegram chats and
 * wiped saved reminders). Takes data/impex.lock, replacing one left by a process that is gone; returns its release.
 */
export function takeLock(dataDir: string, pid: number = process.pid): () => void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "impex.lock");
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, JSON.stringify({ pid, startedAt: new Date().toISOString() }));
      fs.closeSync(fd);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) throw e;
      let held: number | undefined;
      let since = NaN;
      try {
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: unknown; startedAt?: unknown };
        held = Number(data.pid);
        since = typeof data.startedAt === "string" ? Date.parse(data.startedAt) : NaN;
      } catch { /* unreadable: stale */ }
      // A lock from before this machine booted is stale whatever runs under its pid now: a shutdown ends IMPEX
      // without its exit handler, and Windows soon gives that pid to another program.
      const beforeBoot = since < Date.now() - os.uptime() * 1000 - 5_000;
      if (held && Number.isSafeInteger(held) && held !== pid && !beforeBoot && impexAlive(held)) {
        throw new ConfigError(`IMPEX is already running (pid ${held}); use self_restart or /restart instead of starting another copy.`);
      }
      fs.rmSync(file, { force: true });
    }
  }
  return () => {
    try {
      if ((JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: unknown }).pid === pid) fs.rmSync(file, { force: true });
    } catch { /* already gone */ }
  };
}

/** Run the configured interfaces (or just `only`) until Ctrl+C. Sets the exit code on a fatal error. */
export async function runInterfaces(only?: InterfaceName, hooks: { onRunning?: (app: App) => void } = {}): Promise<void> {
  loadEnvFile(".env");
  loadStoredKeys();
  let app: App | undefined;
  let release: (() => void) | undefined;
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());
  process.once("SIGTERM", () => ac.abort()); // how a container host or service manager asks us to stop
  try {
    const config = loadConfig(process.env);
    release = takeLock(config.dataDir);
    process.once("exit", release); // also when a restart ends the process with process.exit
    app = createApp(config);
    const a = app;
    const warn = (line: string) => console.error(`! ${line}`);
    // A Windows notification (and, if Michael wants, a spoken one) for what IMPEX says while its window is closed.
    if (config.desktopNotify && process.platform === "win32") {
      a.notifier.addChannel(desktopChannel({ logger: a.logger, windowOpen: () => a.windowOpen(), speak: () => a.settings.get().speakNotifications === true }));
    }
    for (const w of config.warnings) warn(w);
    const all = await collectParts(a, ac.signal, warn);
    let parts = all.parts;
    if (only) {
      const part = parts[only];
      if (!part) throw new ConfigError(SETUP[only]);
      parts = { [only]: part };
    }
    const mcp = await connectMcp(a, config.mcpConfigFile).catch((e: unknown) => {
      warn(a.logger.redact(e instanceof Error ? e.message : String(e)));
      return { connected: [], failed: [] };
    });
    // Model lists change (new free models, retired ones): look again every six hours while IMPEX runs.
    const rediscover = setInterval(() => void a.discoverModels().catch(() => {}), 6 * 3_600_000);
    rediscover.unref();
    a.onClose(() => clearInterval(rediscover));
    for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
    for (const f of mcp.failed) warn(`MCP server ${f.name} unavailable: ${f.error}`);
    const { running, done } = await startAgent(a, {
      ...parts, signal: ac.signal,
      onError: (name, e) => warn(`${name} stopped: ${a.logger.redact(e instanceof Error ? e.message : String(e))}`),
    });
    console.error(`IMPEX is running: ${running.join("; ")}.${autonomyNote(a)} Ctrl+C to stop.`);
    const label: Record<InterfaceName, string> = { telegram: "Telegram", email: "Email", whatsapp: "WhatsApp", http: "HTTP API" };
    for (const n of all.notes) if (!only || n.startsWith(label[only])) console.error(n);
    if (a.self) wireSelfRestart(a, a.self, parts.http?.port, () => ac.abort());
    if (process.env.IMPEX_TUNNEL === "on" && parts.http) startTunnel(a, parts.http.port);
    nightlyTests(a);
    startAutomations(a);
    // The PC keeps a tunnel open to the server, so texts to the server can reach this PC (ADR-0057).
    { const t = syncTarget(); if (process.platform === "win32" && t && parts.http && process.env.IMPEX_BRIDGE !== "off") startBridge(a, parts.http.port, t); }
    if (process.platform === "win32" && parts.http) {
      wakeWord(a, parts.http.port);
      startDesktopPet();
    }
    // One memory with the server (ADR-0037): merge now and every 15 minutes, when IMPEX_SYNC_HOST is set.
    const target = syncTarget();
    if (target) {
      const sync = () => {
        try {
          a.logger.info("memory_sync", { result: syncMemory(a.config.dataDir, target).join(", ") });
        } catch (e) {
          a.logger.warn("memory_sync_failed", { detail: a.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
        }
      };
      setTimeout(sync, 20_000).unref();
      setInterval(sync, 15 * 60_000).unref();
    }
    hooks.onRunning?.(a);
    // It healed itself (ADR-0065): say so once.
    try {
      const healed = createGuard({ root: path.resolve(import.meta.dirname, "../.."), dataDir: a.config.dataDir }).takeNote();
      if (healed) {
        a.logger.warn("self_healed", { reason: healed.reason, broken: healed.broken });
        void a.notifier.notify(`My code failed to start twice after a change (${healed.reason.slice(0, 160)}), so I put back the last version that worked. I'm running on it now. The broken version is saved in ${healed.broken} if you want it looked at.`, { title: "IMPEX fixed itself", kind: "message" }).catch(() => {});
      }
    } catch { /* never in the way of starting */ }
    await done;
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally {
    ac.abort(); // stop anything that did start
    app?.close();
    release?.();
  }
}
