// node src/cli/device.ts --home <folder> [--disconnect]
// The IMPEX app on a person's own PC (ADR-0180), started by the Windows launcher. Reads device.json (written by the consent
// screen), links to the iMessage line through the relay and runs each text as an IMPEX task. Approvals are asked on the
// PC. --disconnect cuts the link (the tray's Disconnect and the uninstaller) and works offline.
import path from "node:path";
import { createApp } from "../app.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { loadConfig } from "../config/index.ts";
import { createDeviceLink } from "../devicelink/client.ts";
import { askScript, createAuditLog, createDeviceRunner, deviceEnv, readSettings, writeStatus, type AskOnPc } from "../devicelink/device.ts";
import { powershell } from "../tools/builtin/pc.ts";

const ASK_TIMEOUT_MS = 10 * 60_000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const askOnPc: AskOnPc = async (title, question, signal) => {
  const r = await powershell(askScript(title, question), { signal, timeoutMs: ASK_TIMEOUT_MS });
  return r.code === 0 && r.stdout.trim() === "YES";
};

async function main() {
  const home = path.resolve(arg("--home") ?? path.join(process.env.LOCALAPPDATA ?? ".", "IMPEX"));
  const settings = readSettings(path.join(home, "device.json"));
  const statusFile = path.join(home, "status.json");
  const audit = createAuditLog(path.join(home, "audit.jsonl"));
  const link = createDeviceLink({
    relay: settings.relay,
    file: path.join(home, "link.json"),
    onMessage: (text, signal) => runner(text, signal),
    onPairRequest: async (label) => {
      audit("pair_requested", { label });
      const yes = await askOnPc("Link IMPEX to iMessage?", `The iMessage number ${label} wants to control IMPEX on this PC.\n\nLink only if this is your own number.`, new AbortController().signal).catch(() => false);
      audit("pair_answered", { allowed: yes });
      return yes;
    },
    onPaired: () => { audit("linked"); writeStatus(statusFile, { state: "linked" }); },
    onRevoked: () => { audit("unlinked"); writeStatus(statusFile, { state: "unlinked" }); },
  });

  if (process.argv.includes("--disconnect")) {
    await link.disconnect();
    writeStatus(statusFile, { state: "unlinked" });
    return;
  }

  const env = deviceEnv(home, settings);
  loadStoredKeys(env, home);
  const app = createApp(loadConfig(env));
  let runner: (text: string, signal: AbortSignal) => Promise<string> = async () => "IMPEX is still starting. Try again in a moment.";
  runner = createDeviceRunner({ orchestrator: app.orchestrator, sessions: app.sessions, sessionFile: path.join(home, "session.json"), name: settings.name, ask: askOnPc, audit });

  const stop = new AbortController();
  for (const s of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) process.on(s, () => stop.abort());
  writeStatus(statusFile, { state: "starting" });
  audit("started", { fullAccess: settings.fullAccess });
  for (;;) {
    let status: { linked: boolean; label?: string } | undefined;
    try { status = link.registered() ? await link.status() : undefined; } catch { status = undefined; }
    let signal = stop.signal;
    if (status?.linked) writeStatus(statusFile, { state: "linked", label: status.label });
    else {
      let got: { code: string; expires: number };
      try { got = await link.pairingCode(); }
      catch (e) {
        writeStatus(statusFile, { state: "error", message: `Cannot reach IMPEX's relay (${e instanceof Error ? e.message : String(e)}). Retrying.` });
        await new Promise((r) => setTimeout(r, 30_000));
        continue;
      }
      const { code, expires } = got;
      writeStatus(statusFile, { state: "pairing", code, expires, line: settings.line });
      // A code lasts 10 minutes: poll until then, then show a fresh one (unless the link was made meanwhile).
      signal = AbortSignal.any([stop.signal, AbortSignal.timeout(Math.max(30_000, expires - Date.now() - 15_000))]);
    }
    const end = await link.run(signal);
    if (stop.signal.aborted) break;
    void end; // "unlinked" or a code that ran out: either way, look again and show what is true now.
    // Unlinked (from iMessage or the relay): show a fresh code so the person can link again.
  }
  writeStatus(statusFile, { state: "unlinked" });
}

if (import.meta.main) {
  main().catch((e) => {
    const home = path.resolve(arg("--home") ?? path.join(process.env.LOCALAPPDATA ?? ".", "IMPEX"));
    try { writeStatus(path.join(home, "status.json"), { state: "error", message: e instanceof Error ? e.message : String(e) }); } catch { /* no folder */ }
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
