// Start with Windows (E-362): IMPEX and the local Ollama come back by themselves after a reboot or a power cut, so the
// owner never has to open them. A shortcut in the user's Startup folder: no stored password, no elevation, no service,
// removed by deleting the file (`npm run setup:desktop -- --no-autostart`). Windows only; elsewhere there is nothing to do.
import fs from "node:fs";
import path from "node:path";
import { desktopCommand } from "../desktop/launch.ts";
import { powershell, psQuote } from "../tools/builtin/pc.ts";
import type { Where } from "./data-folder.ts";

const root = path.resolve(import.meta.dirname, "../..");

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
export function impexTarget(): { file: string; args: string; icon: string } {
  const app = desktopCommand({ node: process.execPath });
  const icon = path.join(root, "src", "desktop", "electron", "shortcut.ico");
  if (app) return { file: app.file, args: app.args.map((a) => `"${a}"`).join(" "), icon };
  return { file: process.execPath, args: `"${path.join(root, "src", "cli", "app.ts")}"`, icon };
}

export function impexShortcut(folder: Shortcut["folder"]): Shortcut {
  const t = impexTarget();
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

/** Runs a PowerShell script on this machine (Windows). */
export const runShell: RunShell = async (script) => {
  const r = await powershell(script, { signal: new AbortController().signal, timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `PowerShell exit code ${r.code}`);
  return r.stdout.trim();
};

export interface AutostartWhere extends Where {
  exists?: (p: string) => boolean;
}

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
  /** Ollama is installed (its tray app is found). */
  ollamaInstalled: boolean;
  /** Ollama starts when this user signs in to Windows. */
  ollama: boolean;
}

/** What starts with Windows now. Undefined off Windows. */
export function autostartState(w: AutostartWhere = {}): Autostart | undefined {
  const dir = startupFolder(w);
  if (!dir) return undefined;
  const has = w.exists ?? fs.existsSync;
  const ollamaInstalled = Boolean(ollamaApp(w));
  return { impex: has(path.win32.join(dir, "IMPEX.lnk")), ollamaInstalled, ollama: has(path.win32.join(dir, "Ollama.lnk")) };
}

/** Put IMPEX into the Startup folder. Returns the shortcut's path. */
export async function enableImpexAutostart(run: RunShell = runShell): Promise<string> {
  return run(shortcutScript(impexShortcut("Startup")));
}

/** Put Ollama's tray app into the Startup folder (minimised). Returns the shortcut's path. */
export async function enableOllamaAutostart(w: AutostartWhere = {}, run: RunShell = runShell): Promise<string> {
  const exe = ollamaApp(w);
  if (!exe) throw new Error("Ollama's app was not found, so there is nothing to start. Install it from ollama.com first.");
  return run(shortcutScript({ folder: "Startup", name: "Ollama", file: exe, args: "", style: 7, description: "Ollama (local models for IMPEX)" }));
}

export async function disableImpexAutostart(run: RunShell = runShell): Promise<void> {
  await run("Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'IMPEX.lnk') -ErrorAction SilentlyContinue");
}
