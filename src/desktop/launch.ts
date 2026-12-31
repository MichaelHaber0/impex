// Opening IMPEX's window on the PC (2026-11-26): the IMPEX desktop app (src/desktop/electron) when Electron is
// installed, otherwise the old Edge or Chrome "--app" window. The desktop app is a single instance: opening it again
// brings the open window forward.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { electronExecutable } from "../pet/launcher.ts";
import { installedAt } from "../setup/installed.ts";
import { cleanEnv } from "../self/restart.ts";
import { WINDOW_KEY, WINDOW_KEY_NAME } from "../shared/window-key.ts";

export const DESKTOP_APP_DIR = path.resolve(import.meta.dirname, "electron");

/** How to start the desktop app: the program and its arguments, or undefined without Electron. */
export function desktopCommand(o: { electron?: string | undefined; node?: string; wake?: boolean; hidden?: boolean; root?: string; platform?: NodeJS.Platform } = {}): { file: string; args: string[] } | undefined {
  const flags = [...(o.wake ? ["--wake"] : []), ...(o.hidden ? ["--hidden"] : [])];
  const platform = o.platform ?? process.platform;
  if (platform === "darwin" || platform === "linux") { // the downloaded Mac app (ADR-0445) or Linux app (ADR-0500) is its own Electron
    const mac = installedAt(o.root ?? path.resolve(import.meta.dirname, "../.."), platform);
    if (mac) return { file: mac.launcher, args: flags };
  }
  const exe = "electron" in o ? o.electron : electronExecutable();
  if (!exe) return undefined;
  return { file: exe, args: [DESKTOP_APP_DIR, `--node=${o.node ?? process.execPath}`, ...flags] };
}

/** A browser that can show the page as its own window (no tabs or address bar). */
export function appBrowser(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): string | undefined {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((r): r is string => Boolean(r));
  // Edge first: its "Natural" voices are the best free ones for IMPEX's speech. IMPEX_APP_BROWSER=chrome keeps Chrome.
  const edge = "Microsoft\\Edge\\Application\\msedge.exe";
  const chrome = "Google\\Chrome\\Application\\chrome.exe";
  const tails = (env.IMPEX_APP_BROWSER ?? "").toLowerCase() === "chrome" ? [chrome, edge] : [edge, chrome];
  for (const tail of tails) for (const root of roots) if (exists(path.join(root, tail))) return path.join(root, tail);
  return undefined;
}

/**
 * The environment the desktop app gets: not what IMPEX read from .env, or the app would start IMPEX with those values whatever .env says later (E-1728).
 * `ours`: this process is the IMPEX that the window shows, so the window gets the key the two share (ADR-0408).
 */
export function windowEnv(ours = true): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _node, ...env } = cleanEnv(); // Electron must start as an app, not as node
  return ours ? { ...env, [WINDOW_KEY_NAME]: WINDOW_KEY } : env;
}

/** Gives the key to the desktop app that is open already; nothing comes forward (`--key`, main.cjs). false: this computer has no desktop app. */
export function handKeyToWindow(): boolean {
  const desktop = process.env.IMPEX_DESKTOP_APP === "off" ? undefined : desktopCommand();
  if (!desktop) return false;
  const child = spawn(desktop.file, [...desktop.args, "--key"], { detached: true, stdio: "ignore", windowsHide: true, env: windowEnv() });
  child.on("error", () => {});
  child.unref();
  return true;
}

/** Shows IMPEX: the desktop app, or a browser window on `port` with `token` after "#" (never sent anywhere). `other`: the IMPEX that runs there is not this process. */
export function openImpexWindow(port: number, token: string, o: { wake?: boolean; other?: boolean } = {}): void {
  const desktop = process.env.IMPEX_DESKTOP_APP === "off" ? undefined : desktopCommand({ wake: o.wake === true });
  let child;
  if (desktop) {
    child = spawn(desktop.file, desktop.args, { detached: true, stdio: "ignore", windowsHide: false, env: windowEnv(!o.other) });
  } else {
    const url = `http://127.0.0.1:${port}/#token=${token}${o.wake ? "&wake=1" : ""}`;
    const browser = appBrowser();
    child = browser
      ? spawn(browser, [`--app=${url}`, "--window-size=1180,820", "--autoplay-policy=no-user-gesture-required"], { detached: true, stdio: "ignore" })
      : spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" });
  }
  child.on("error", () => {});
  child.unref();
}
