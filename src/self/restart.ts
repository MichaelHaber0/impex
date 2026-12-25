// IMPEX restarting itself (ADR-0029). The running process cannot start its successor on the same port, so
// it hands over to a small helper (src/cli/relaunch.ts): the helper waits for this process to end, starts
// the program again, and checks that it answers. When it does not, the helper puts the previous source
// files back from the undo journal and starts that instead. A marker file tells the new process what to
// report to Michael.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ownWork } from "../shared/own-files.ts";
import { LOADED_FROM_FILES, loadEnvFile } from "../config/env-file.ts";

export interface RestartJob {
  pid: number;
  /** When the restart was asked for: a program that began later under this number is not the old IMPEX (E-1551). */
  at?: string;
  port: number;
  /** The script this process was started with, and its arguments. */
  entry: string;
  args: string[];
  root: string;
  dataDir: string;
  /** The open change set of the undo journal. */
  currentSet: string;
  env: Record<string, string>;
}

export interface UpdateMarker {
  note: string;
  at: string;
  /** The new code did not start and the previous files were put back. */
  rolledBack?: boolean;
  restored?: string[];
  /** Starts the helper needed (more than one: it had to retry). */
  relaunchTries?: number;
  /** The helper could not bring IMPEX back; something else started it later (data/relaunch-last.log says why). */
  relaunchFailed?: boolean;
}

/** What Michael is told about how the restart itself went, when it did not go smoothly; undefined when it did. */
export function relaunchNote(m: UpdateMarker): string | undefined {
  if (m.relaunchFailed) {
    return `My restart did not bring me back by itself (${m.relaunchTries ?? 0} start${m.relaunchTries === 1 ? "" : "s"} failed), so I was down until something else started me. Why is in data/relaunch-last.log.`;
  }
  if ((m.relaunchTries ?? 1) > 1) return `My restart needed ${m.relaunchTries} starts before I answered again (details in data/relaunch-last.log).`;
  return undefined;
}

const MARKER = "self-update.json";

export function writeMarker(dataDir: string, marker: UpdateMarker): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, MARKER), JSON.stringify(marker, null, 1), "utf8");
}

/** The marker a restart left, removed as it is read. */
export function takeMarker(dataDir: string): UpdateMarker | undefined {
  const file = path.join(dataDir, MARKER);
  try {
    const m = JSON.parse(fs.readFileSync(file, "utf8")) as UpdateMarker;
    fs.rmSync(file, { force: true });
    return typeof m?.note === "string" ? m : undefined;
  } catch {
    return undefined;
  }
}

/** This process's environment without what was read from .env and the key store: the successor reads those files afresh. */
export function cleanEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !LOADED_FROM_FILES.has(k) && k !== "IMPEX_RELAUNCH") out[k] = v;
  return out;
}

/**
 * The port the next start will answer on, read as that start reads it: `env`, then the .env file as it is now. It may name another one
 * since this IMPEX began, and the helper that watched the old port ended the new IMPEX every 90 s (E-1723).
 */
export function nextPort(env: Record<string, string>, file: string): number {
  const next: Record<string, string | undefined> = { ...env };
  loadEnvFile(file, next);
  return Number(next.IMPEX_API_PORT) || 7700;
}

/** The helper and every local module it imports at run time (type-only imports are erased), relative to src/. */
export function helperFiles(src: string, entry = "cli/relaunch.ts"): string[] {
  const seen = new Set<string>();
  const visit = (rel: string) => {
    const norm = rel.split(path.sep).join("/");
    if (seen.has(norm)) return;
    seen.add(norm);
    const text = fs.readFileSync(path.join(src, norm), "utf8");
    for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+["'](\.{1,2}\/[^"']+\.ts)["']/gm)) {
      visit(path.posix.normalize(path.posix.join(path.posix.dirname(norm), m[1]!)));
    }
  };
  visit(entry);
  return [...seen];
}

/**
 * Keep a copy of the restart helper as it is in the code that is running now. A later change to IMPEX's own
 * code could break the helper itself; the copy from the last good start still knows the way back.
 */
export function installHelper(root: string, dataDir: string): string | undefined {
  return ownWork(path.join(dataDir, "self-backups"), () => copyHelper(root, dataDir));
}

function copyHelper(root: string, dataDir: string): string | undefined {
  try {
    const dir = path.join(dataDir, "self-backups", "helper");
    // Every module the helper loads, followed through its imports. 2026-12-02: the copy was a fixed list of two files;
    // journal.ts had since started importing shared/fs-retry.ts, so the copy failed to load and no restart came back.
    for (const rel of helperFiles(path.join(root, "src"))) {
      const to = path.join(dir, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(root, "src", rel), to);
    }
    // Node runs these .ts files as modules only when a package.json beside them says so.
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ type: "module", private: true }), "utf8");
    return path.join(dir, "cli", "relaunch.ts");
  } catch {
    return undefined;
  }
}

/**
 * How this IMPEX restarts. Under systemd (the Linux server: systemd sets INVOCATION_ID for a service) the helper
 * cannot be used: it lives in the service's control group, so systemd kills it with IMPEX, or it would start a
 * second copy beside the one systemd starts (data/impex.lock refuses that). There IMPEX just exits with a failure
 * code and systemd starts it again (Restart=always or on-failure); a new start that fails is rolled back by the
 * self-heal guard (ADR-0065). Everywhere else the helper restarts it and rolls back itself.
 */
export function restartMode(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): "service" | "helper" {
  return platform === "linux" && Boolean(env.INVOCATION_ID?.trim()) ? "service" : "helper";
}

/** The exit code that asks systemd for a restart (EX_TEMPFAIL): not 0, so Restart=on-failure restarts too. */
export const SERVICE_RESTART_CODE = 75;

/** Start the helper, detached: it outlives this process. */
export function startRelauncher(job: RestartJob, helper?: string): void {
  const child = spawn(process.execPath, [helper && fs.existsSync(helper) ? helper : path.join(job.root, "src", "cli", "relaunch.ts")], {
    cwd: job.root, detached: true, stdio: "ignore", windowsHide: true,
    env: { ...job.env, IMPEX_RELAUNCH: JSON.stringify(job) },
  });
  child.on("error", () => {});
  child.unref();
}
