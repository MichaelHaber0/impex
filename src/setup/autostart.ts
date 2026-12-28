// Start with Windows (E-362): IMPEX and the local Ollama come back by themselves after a reboot or a power cut, so the
// owner never has to open them. A shortcut in the user's Startup folder: no stored password, no elevation, no service,
// removed by deleting the file (`npm run setup:desktop -- --no-autostart`). Windows only; elsewhere there is nothing to do.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { desktopCommand } from "../desktop/launch.ts";
import { type PcExec, powershell, psQuote } from "../tools/builtin/pc.ts";
import type { Where } from "./data-folder.ts";
import { installedAt } from "./installed.ts";

const root = path.resolve(import.meta.dirname, "../..");

/** The app from the Microsoft Store starts with Windows through Windows' own settings (ADR-0460): a shortcut of ours would outlive it. */
export const startsByWindows = (): boolean => Boolean(installedAt(root)?.store);

export interface Shortcut {
  folder: "Desktop" | "Programs" | "Startup";
  file: string;
  args: string;
  icon?: string;
  workDir?: string;
  /** 1 normal, 7 minimised. */
  style?: 1 | 7;
  description: string;
  name: string;
}

/** The IMPEX desktop app (src/desktop/electron) when Electron is installed, else node running the old launcher. */
export function impexTarget(folder?: Shortcut["folder"]): { file: string; args: string; icon: string } {
  const installed = installedAt(root); // its launcher looks for a newer version first (ADR-0412)
  if (installed) return { file: installed.launcher, args: folder === "Startup" ? "--hidden" : "", icon: installed.launcher };
  const app = desktopCommand({ node: process.execPath });
  const icon = path.join(root, "src", "desktop", "electron", "shortcut.ico");
  if (app) return { file: app.file, args: app.args.map((a) => `"${a}"`).join(" "), icon };
  return { file: process.execPath, args: `"${path.join(root, "src", "cli", "app.ts")}"`, icon };
}

export function impexShortcut(folder: Shortcut["folder"]): Shortcut {
  const t = impexTarget(folder);
  return { folder, name: "IMPEX", file: t.file, args: t.args, icon: t.icon, workDir: root, style: 1, description: "IMPEX - You dream. IMPEX builds." };
}

/** PowerShell that creates the shortcut and prints its path. */
export function shortcutScript(s: Shortcut): string {
  return (
    `$dir=[Environment]::GetFolderPath(${psQuote(s.folder)});$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $dir ${psQuote(`${s.name}.lnk`)}));` +
    `$s.TargetPath=${psQuote(s.file)};$s.Arguments=${psQuote(s.args)};` +
    (s.icon ? `$s.IconLocation=${psQuote(`${s.icon},0`)};` : "") +
    (s.workDir ? `$s.WorkingDirectory=${psQuote(s.workDir)};` : "") +
    `$s.WindowStyle=${s.style ?? 1};$s.Description=${psQuote(s.description)};$s.Save();(Join-Path $dir ${psQuote(`${s.name}.lnk`)})`
  );
}

export type RunShell = (script: string) => Promise<string>;

/** Two minutes, only so that nothing waits for ever: the first PowerShell on a busy machine can need more than 30 s before it does anything (E-1768). */
export const shellOn = (exec: PcExec): RunShell => async (script) => {
  const r = await exec(script, { signal: new AbortController().signal, timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `PowerShell exit code ${r.code}`);
  return r.stdout.trim();
};

/** Runs a PowerShell script on this machine (Windows). */
export const runShell: RunShell = shellOn(powershell);

export interface AutostartWhere extends Where {
  exists?: (p: string) => boolean;
  /** Whether a shortcut in the Startup folder ("IMPEX.lnk") is switched off in Task Manager; read from Windows. */
  switchedOff?: (lnk: string) => boolean;
}

/** Where Windows keeps what Task Manager's "Startup apps" page says about the shortcuts in the Startup folder. */
const APPROVED = "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder";

/** What `reg query` printed for one shortcut: an odd first byte is off, an even one or no entry at all is on. */
export function switchedOffIn(regQuery: string): boolean {
  const first = /REG_BINARY\s+([0-9a-f]{2})/i.exec(regQuery)?.[1];
  return first !== undefined && Number.parseInt(first, 16) % 2 === 1;
}

function readSwitchedOff(lnk: string): boolean {
  if (process.platform !== "win32") return false;
  try {
    return switchedOffIn(execFileSync("reg.exe", ["query", `HKCU\\${APPROVED}`, "/v", lnk], { encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false; // no entry
  }
}

/** PowerShell that takes the "off" of Task Manager away. It goes first: PowerShell ends with the outcome of its last step, and with nothing to take away this one fails. */
const switchOnScript = (lnk: string) => `Remove-ItemProperty -Path ${psQuote(`HKCU:\\${APPROVED}`)} -Name ${psQuote(lnk)} -ErrorAction SilentlyContinue;`;

/** The user's Startup folder (undefined off Windows or when Windows did not say where the user's folder is). */
export function startupFolder(w: AutostartWhere = {}): string | undefined {
  if ((w.platform ?? process.platform) !== "win32") return undefined;
  const appData = (w.env ?? process.env).APPDATA;
  return appData ? path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup") : undefined;
}

/** Where Ollama's own Windows app is installed by its installer (per user), when it is there. */
export function ollamaApp(w: AutostartWhere = {}): string | undefined {
  if ((w.platform ?? process.platform) !== "win32") return undefined;
  const local = (w.env ?? process.env).LOCALAPPDATA;
  if (!local) return undefined;
  const exe = path.win32.join(local, "Programs", "Ollama", "ollama app.exe");
  return (w.exists ?? fs.existsSync)(exe) ? exe : undefined;
}

export interface Autostart {
  /** IMPEX starts when this user signs in to Windows. */
  impex: boolean;
  /** It is in the Startup folder, but switched off in Task Manager: it does not start (E-1555). */
  impexOff: boolean;
  /** Ollama is installed (its tray app is found). */
  ollamaInstalled: boolean;
  /** Ollama starts when this user signs in to Windows. */
  ollama: boolean;
  ollamaOff: boolean;
}

/** What starts with Windows now. Undefined off Windows. */
export function autostartState(w: AutostartWhere = {}): Autostart | undefined {
  const dir = startupFolder(w);
  if (!dir) return undefined;
  const has = w.exists ?? fs.existsSync;
  const off = w.switchedOff ?? readSwitchedOff;
  const [impexThere, ollamaThere] = [has(path.win32.join(dir, "IMPEX.lnk")), has(path.win32.join(dir, "Ollama.lnk"))];
  const [impexOff, ollamaOff] = [impexThere && off("IMPEX.lnk"), ollamaThere && off("Ollama.lnk")];
  return { impex: impexThere && !impexOff, impexOff, ollamaInstalled: Boolean(ollamaApp(w)), ollama: ollamaThere && !ollamaOff, ollamaOff };
}

/** Put IMPEX into the Startup folder, switched on. Returns the shortcut's path. */
export async function enableImpexAutostart(run: RunShell = runShell): Promise<string> {
  return run(switchOnScript("IMPEX.lnk") + shortcutScript(impexShortcut("Startup")));
}

/** Put Ollama's tray app into the Startup folder (minimised), switched on. Returns the shortcut's path. */
export async function enableOllamaAutostart(w: AutostartWhere = {}, run: RunShell = runShell): Promise<string> {
  const exe = ollamaApp(w);
  if (!exe) throw new Error("Ollama's app was not found, so there is nothing to start. Install it from ollama.com first.");
  return run(switchOnScript("Ollama.lnk") + shortcutScript({ folder: "Startup", name: "Ollama", file: exe, args: "", style: 7, description: "Ollama (local models for IMPEX)" }));
}

export async function disableImpexAutostart(run: RunShell = runShell): Promise<void> {
  await run("$lnk=Join-Path ([Environment]::GetFolderPath('Startup')) 'IMPEX.lnk';if(Test-Path $lnk){Remove-Item $lnk}");
}
