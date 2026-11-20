// Entry point: npm run app (and the desktop icon) -> start IMPEX if it is not running, then open the chat window (ADR-0018).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { guarded } from "../self/guard.ts";

process.chdir(path.resolve(import.meta.dirname, "../..")); // the icon may start us from anywhere
loadEnvFile(".env");
loadStoredKeys();

const port = Number(process.env.IMPEX_API_PORT) || 7700;
const token = process.env.IMPEX_API_TOKEN?.trim();
const base = `http://127.0.0.1:${port}`;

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

function openWindow(): void {
  const url = `${base}/#token=${token}`; // after "#": never sent over the network
  const browser = appBrowser();
  const child = browser
    ? spawn(browser, [`--app=${url}`, "--window-size=1180,820", "--autoplay-policy=no-user-gesture-required"], { detached: true, stdio: "ignore" })
    : spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" });
  child.on("error", () => console.error(`Could not open a browser. Open ${base}/ yourself.`));
  child.unref();
}

async function alreadyRunning(): Promise<boolean> {
  try {
    return (await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

if (!token) {
  console.error("IMPEX_API_TOKEN is not set. Run once: npm run setup:desktop");
  process.exitCode = 1;
} else if (await alreadyRunning()) {
  openWindow();
} else {
  // Restarted by itself (ADR-0029): the window is already open and reconnects.
  // Under the self-heal guard (ADR-0065): a change to IMPEX's code that stops it from starting is rolled back.
  await guarded({
    root: path.resolve(import.meta.dirname, "../.."),
    dataDir: process.env.IMPEX_DATA_DIR ?? "./data",
    start: async (onRunning) => {
      const { runInterfaces } = await import("./boot.ts");
      await runInterfaces(undefined, { onRunning: () => { onRunning(); if (!process.env.IMPEX_NO_WINDOW) openWindow(); } });
    },
  });
}
