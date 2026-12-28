// Entry point: npm run app (and the desktop icon) -> start IMPEX if it is not running, then open the chat window (ADR-0018).
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { guarded } from "../self/guard.ts";
import { ensureFirstRun } from "../setup/first-run.ts";
import { finishPendingDataMove } from "../setup/data-folder.ts";
import { homeOf } from "../setup/installed.ts";
import { TURNED_AWAY_CODE } from "../shared/stopping.ts";
import { openImpexWindow } from "../desktop/launch.ts";
export { appBrowser } from "../desktop/launch.ts";
// Nothing else is imported up here: what loads before the guard below is on, a broken change to it is not caught (E-1558).

const root = path.resolve(import.meta.dirname, "../.."), home = homeOf(root);
process.chdir(home); // the icon may start us from anywhere
// First start (ADR-0103): a copy that was never set up makes its own .env (a private sign-in code, the recommended
// defaults, no keys). One that has been set up is not touched.
try {
  const first = ensureFirstRun(".env");
  if (first.created || first.added.length) console.log("First start: IMPEX set itself up. It needs no keys to begin; the window shows you where to add a free one.");
} catch (e) {
  console.error(`Could not make the .env file. ${(await import("../setup/friendly.ts")).explainLines(e)}`);
}
loadEnvFile(".env");
loadStoredKeys();
if (home !== root) process.env.IMPEX_MCP_CONFIG ??= path.join(root, "impex.mcp.json"); // it comes with the code

const port = Number(process.env.IMPEX_API_PORT) || 7700;
const token = process.env.IMPEX_API_TOKEN?.trim();
const base = `http://127.0.0.1:${port}`;

function openWindow(other = false): void {
  if (process.env.IMPEX_NO_WINDOW) return; // started by the window itself or by the restart helper: it is open, or hidden on purpose
  openImpexWindow(port, token ?? "", { other }); // the IMPEX desktop app (src/desktop), or a browser window without Electron
}

async function alreadyRunning(): Promise<boolean> {
  try {
    return (await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

if (!token) {
  const why = "IMPEX has no sign-in code and could not make one.";
  console.error(`${why} Run once: npm run setup`);
  (await import("../self/last-words.ts")).noteFailedStart(undefined, process.env.IMPEX_DATA_DIR ?? "./data", new Error(why), false);
  process.exitCode = TURNED_AWAY_CODE;
} else if (await alreadyRunning()) {
  openWindow(true);
} else {
  // A move of the data folder off OneDrive that Michael started in the window (S-06) finishes here, while nothing has
  // the folder open yet; it points this process at the new folder.
  await finishPendingDataMove();
  // Restarted by itself (ADR-0029): the window is already open and reconnects.
  // Under the self-heal guard (ADR-0065): a change to IMPEX's code that stops it from starting is rolled back.
  await guarded({
    root,
    dataDir: path.resolve(process.env.IMPEX_DATA_DIR ?? "data"),
    port,
    start: async (onRunning, onFailed, onCrash) => {
      const { runInterfaces } = await import("./boot.ts");
      await runInterfaces(undefined, { freePort: port, onFailed, onCrash, onRunning: () => { onRunning(); openWindow(); } });
    },
  });
}
