// Entry point: npm run app (and the desktop icon) -> start IMPEX if it is not running, then open the chat window (ADR-0018).
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { guarded } from "../self/guard.ts";
import { openImpexWindow } from "../desktop/launch.ts";
export { appBrowser } from "../desktop/launch.ts";

process.chdir(path.resolve(import.meta.dirname, "../..")); // the icon may start us from anywhere
loadEnvFile(".env");
loadStoredKeys();

const port = Number(process.env.IMPEX_API_PORT) || 7700;
const token = process.env.IMPEX_API_TOKEN?.trim();
const base = `http://127.0.0.1:${port}`;

function openWindow(): void {
  openImpexWindow(port, token ?? ""); // the IMPEX desktop app (src/desktop), or a browser window without Electron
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
