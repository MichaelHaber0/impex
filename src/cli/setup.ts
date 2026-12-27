// npm run setup: the one step a new person needs (ADR-0103). Makes .env when there is none (a private sign-in code and
// the recommended defaults, no keys), and on Windows puts the IMPEX icon on the desktop. Safe to run again: nothing that is
// already set is changed. Provider keys are never asked for here: the window walks you through them when they are needed.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { ensureEnvFile } from "../setup/first-run.ts";
import { explainLines } from "../setup/friendly.ts";
import { isEntryPoint } from "../shared/entry.ts";

export interface SetupDeps {
  root: string;
  platform?: NodeJS.Platform;
  out?: (line: string) => void;
  /** Make the desktop icons (Windows). */
  shortcuts?: () => void;
}

/** Returns the exit code: 0 ready to start, 1 a setting in .env is wrong. */
export function runSetup(d: SetupDeps): number {
  const out = d.out ?? console.log;
  const platform = d.platform ?? process.platform;
  const envFile = path.join(d.root, ".env");
  const r = ensureEnvFile(envFile, { platform });
  out(r.created ? "Made .env with a private sign-in code and the recommended settings (no keys: IMPEX asks for them only if it needs them)."
    : r.added.length ? `Added to .env: ${r.added.join(", ")}.` : ".env is already set up; nothing changed.");
  if (platform === "win32" && d.shortcuts) {
    try {
      d.shortcuts();
      out("Put an IMPEX icon on the desktop and in the Start menu.");
    } catch (e) {
      out(`Could not make the desktop icon (${e instanceof Error ? e.message.split("\n")[0] : String(e)}). You can still start IMPEX with start-impex.cmd.`);
    }
  }
  loadEnvFile(envFile);
  loadStoredKeys(process.env, d.root); // the keys of the folder being set up, not of wherever setup runs from
  try {
    const config = loadConfig(process.env);
    for (const w of config.warnings) out(`Note: ${w}`);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    out(explainLines(e));
    return 1;
  }
  out(platform === "win32" ? "Ready. Start IMPEX with the desktop icon, start-impex.cmd, or: npm run app" : "Ready. Start IMPEX with: npm run app (the window), npm start (this terminal) or npm run agent (all channels, no window)");
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, "../..");
  process.chdir(root);
  process.exitCode = runSetup({
    root,
    shortcuts: () => { execFileSync(process.execPath, [path.join(root, "src", "cli", "desktop-setup.ts")], { stdio: "pipe", cwd: root, timeout: 120_000 }); },
  });
}
