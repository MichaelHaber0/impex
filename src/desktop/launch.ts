// Opening IMPEX's window on the PC (2026-11-26): the IMPEX desktop app (src/desktop/electron) when Electron is
// installed, otherwise the old Edge or Chrome "--app" window. The desktop app is a single instance: opening it again
// brings the open window forward.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { electronExecutable } from "../pet/launcher.ts";
import { cleanEnv } from "../self/restart.ts";

export const DESKTOP_APP_DIR = path.resolve(import.meta.dirname, "electron");

/** How to start the desktop app: the program and its arguments, or undefined without Electron. */
export function desktopCommand(o: { electron?: string | undefined; node?: string; wake?: boolean; hidden?: boolean } = {}): { file: string; args: string[] } | undefined {
  const exe = "electron" in o ? o.electron : electronExecutable();
  if (!exe) return undefined;
  const args = [DESKTOP_APP_DIR, `--node=${o.node ?? process.execPath}`];
  if (o.wake) args.push("--wake");
  if (o.hidden) args.push("--hidden");
  return { file: exe, args };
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

/** The environment the desktop app gets: not what IMPEX read from .env, or the app would start IMPEX with those values whatever .env says later (E-1728). */
export function windowEnv(): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _node, ...env } = cleanEnv(); // Electron must start as an app, not as node
  return env;
}

/** Shows IMPEX: the desktop app, or a browser window on `port` with `token` after "#" (never sent anywhere). */
export function openImpexWindow(port: number, token: string, o: { wake?: boolean } = {}): void {
  const desktop = process.env.IMPEX_DESKTOP_APP === "off" ? undefined : desktopCommand({ wake: o.wake === true });
  let child;
  if (desktop) {
    child = spawn(desktop.file, desktop.args, { detached: true, stdio: "ignore", windowsHide: false, env: windowEnv() });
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
