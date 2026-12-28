// Setup chores IMPEX finds and fixes itself (S-06): a setting written twice in .env, the data folder inside a synced
// folder, and passwords or keys left in old records. One list for `npm run doctor` and the window's status page, so
// both say the same thing. Nothing changes without `apply` (the window's button, or `--fix ... --apply`): asking only
// describes what would happen. Unknown setting names wait for the settings table (S-05).
import { LOADED_FROM_FILES, backupEnvFile, duplicateSettings, readEnvText, withoutDuplicates, writeEnvText } from "../config/env-file.ts";
import { finishDataMove, heldByRunningImpex, planDataMove, prepareDataMove, readMoveRecord, readMoveRequest, syncServiceOf, type Where } from "./data-folder.ts";
import { scrubCredentials, type Redact, type ScrubReport } from "./credentials.ts";
import { autostartState, enableImpexAutostart, enableOllamaAutostart, type AutostartWhere, type RunShell, runShell, startsByWindows } from "./autostart.ts";
import fs from "node:fs";
import path from "node:path";

/** In the order they are best done: credentials are removed before a move, so the copy left behind as a backup is clean too. */
export const CHORE_IDS = ["env-duplicates", "old-credentials", "data-folder", "autostart", "ollama-autostart"] as const;
export type ChoreId = (typeof CHORE_IDS)[number];

export interface Chore {
  id: ChoreId;
  level: "warn" | "fail" | "info";
  title: string;
  detail: string;
  /** What the button says. Absent when only a person can decide (for example which of two different values to keep). */
  action?: string;
  /** Somebody chose it this way on this computer: done only when asked for by name, not by `doctor --fix` for everything. */
  chosen?: boolean;
}

export interface ChoreContext extends Where {
  /** The .env IMPEX reads (absent: none was loaded, so there is nothing to check). */
  envFile?: string;
  dataDir: string;
  /** IMPEX_DATA_DIR comes from the real environment, not .env. */
  fromRealEnv?: boolean;
  /** The last credential scan, when one ran. */
  credentials?: ScrubReport;
  /** For tests: whether a file exists (the Startup folder check), and whether Task Manager has a shortcut switched off. */
  exists?: (p: string) => boolean;
  switchedOff?: (lnk: string) => boolean;
  /** For tests: Windows' settings start this IMPEX, not a shortcut (the app from the Microsoft Store). */
  startsByWindows?: boolean;
}

/** IMPEX_DATA_DIR is set outside .env (a shell, a service file), where .env cannot change it. */
export function dataDirFromRealEnv(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.IMPEX_DATA_DIR?.trim()) && !LOADED_FROM_FILES.has("IMPEX_DATA_DIR");
}

const list = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const mb = (bytes: number | undefined): string => ((bytes ?? 0) < 500_000 ? "under 1 MB" : `${Math.round((bytes ?? 0) / 1e6)} MB`);

let moving: Promise<unknown> | undefined;

function envChores(file: string): Chore[] {
  const env = readEnvText(file);
  if (!env) return [];
  const dups = duplicateSettings(env.text);
  const out: Chore[] = [];
  const fixable = dups.filter((d) => !d.emptyWins);
  if (fixable.length) {
    out.push({
      id: "env-duplicates", level: "warn",
      title: fixable.length === 1 ? `${fixable[0]!.name} is written twice in .env` : `${fixable.length} settings are written twice in .env: ${list(fixable.map((d) => d.name))}`,
      detail: `IMPEX uses the last line of each (${fixable.map((d) => `${d.name}: lines ${d.lines.join(", ")}`).join("; ")}). Fixing removes the earlier lines, so what IMPEX reads stays the same, and keeps a dated copy of the old file beside it.`,
      action: "Remove the repeated lines",
    });
  }
  for (const d of dups.filter((x) => x.emptyWins)) {
    out.push({
      id: "env-duplicates", level: "warn",
      title: `${d.name} is written ${d.lines.length} times in .env, and the line in use is empty`,
      detail: `IMPEX reads the last one (line ${d.lines.at(-1)}), so the value on line ${list(d.lines.slice(0, -1).map(String))} is ignored. Delete the line you do not want; IMPEX does not guess which value you meant.`,
    });
  }
  return out;
}

function dataChores(c: ChoreContext): Chore[] {
  const request = readMoveRequest(c.dataDir);
  if (request) {
    if (request.state === "copying" && moving) return [{ id: "data-folder", level: "info", title: `Copying the data folder off ${request.service}`, detail: `To ${request.to}. IMPEX keeps working meanwhile, then restarts once to switch over.` }];
    if (request.state === "copied") return [{ id: "data-folder", level: "info", title: `The data folder is copied off ${request.service}; IMPEX switches when it next starts`, detail: `New place: ${request.to}. On the next start IMPEX copies what changed since, checks both folders match, and only then uses the new one.`, action: "Restart and switch now" }];
    const why = request.state === "failed" ? request.failed ?? "unknown reason" : "The copy was cut off before it finished.";
    return [{ id: "data-folder", level: "fail", title: `Moving the data folder off ${request.service} did not finish`, detail: `${why} Nothing was switched: IMPEX still uses ${c.dataDir}.`, action: "Try again" }];
  }
  const record = readMoveRecord(c.dataDir);
  if (record && path.resolve(record.to) === path.resolve(c.dataDir) && fs.existsSync(record.from)) {
    return [{ id: "data-folder", level: "info", title: `The old copy of the data folder is still in ${record.service}`, detail: `IMPEX moved its data to ${record.to} on ${record.movedAt.slice(0, 10)} and no longer uses ${record.from}. Delete that old folder once IMPEX has worked well for a while; until then ${record.service} keeps a copy of it in the cloud.` }];
  }
  const service = syncServiceOf(c.dataDir, c);
  if (!service) return [];
  const plan = planDataMove(c.dataDir, c);
  const why = `${service} can hold IMPEX's files while it saves them (saves were lost that way), turn them into online-only copies, and uploads your memory, keys and task history to the cloud.`;
  if ("refused" in plan) return [{ id: "data-folder", level: "warn", title: `IMPEX's data folder is inside ${service}`, detail: `${why} ${plan.refused}` }];
  const first = c.credentials?.changed ? " Remove the saved passwords above first, so the copy left behind is clean too." : "";
  return [{ id: "data-folder", level: "warn", title: `IMPEX's data folder is inside ${service}`, detail: `${why} Moving copies it to ${plan.to}, restarts IMPEX once to switch over, and keeps the old folder as a backup.${first}`, action: `Move it off ${service}` }];
}

function credentialChores(r: ScrubReport | undefined): Chore[] {
  if (!r) return [];
  const out: Chore[] = r.skipped?.length ? [{ id: "old-credentials", level: "info", title: `${list(r.skipped)} ${r.skipped.length === 1 ? "is" : "are"} too large to check for saved passwords`, detail: "Over 256 MB. Delete or archive an old log file to have it checked." }] : [];
  if (!r.changed && !r.busy.length) return out;
  if (!r.changed) return [...out, { id: "old-credentials", level: "info", title: "Some records changed while they were checked", detail: `${list(r.busy)}: check again in a moment.` }];
  const where = r.files.slice(0, 6).map((f) => `${f.file} (${f.changed})`).join(", ") + (r.files.length > 6 ? `, and ${r.files.length - 6} more` : "");
  return [...out, {
    id: "old-credentials", level: "warn",
    title: `Old records still hold ${r.changed} saved password${r.changed === 1 ? "" : "s"} or key${r.changed === 1 ? "" : "s"}`,
    detail: `In ${where}. IMPEX cleans every new record, but these were written before that. Removing them rewrites only those lines, and no copy is kept (a copy would keep the secret). Change that password too: it was saved in plain text.`,
    action: "Remove them",
  }];
}

const autostartWhere = (c: ChoreContext): AutostartWhere => ({ ...(c.platform ? { platform: c.platform } : {}), ...(c.env ? { env: c.env } : {}), ...(c.exists ? { exists: c.exists } : {}), ...(c.switchedOff ? { switchedOff: c.switchedOff } : {}) });

/** E-362: IMPEX and Ollama come back by themselves after a reboot (Windows only; both are a shortcut in the Startup folder). */
function autostartChores(c: ChoreContext): Chore[] {
  const w = autostartWhere(c);
  const a = autostartState(w);
  if (!a) return [];
  const out: Chore[] = [];
  if (!a.impex && !(c.startsByWindows ?? startsByWindows())) {
    out.push({
      id: "autostart", level: "info", title: "IMPEX does not start when Windows starts",
      detail: `After a restart or a power cut IMPEX stays off until someone opens it, so reminders, goals and messages to it wait. ${a.impexOff ? "It is in your Startup folder, but switched off in Task Manager (Startup apps). This switches it on again; the same page switches it off." : "This puts IMPEX in your Startup folder (a shortcut, nothing else); delete that shortcut, or run npm run setup:desktop -- --no-autostart, to undo it."}`,
      action: "Start IMPEX with Windows",
      ...(a.impexOff ? { chosen: true } : {}),
    });
  }
  if (a.ollamaInstalled && !a.ollama) {
    out.push({
      id: "ollama-autostart", level: "info", title: "Ollama (IMPEX's local model) does not start when Windows starts",
      detail: `Private mail and other work kept on this computer uses the local model. Without Ollama running after a restart those tasks wait or fail. ${a.ollamaOff ? "It is in your Startup folder, but switched off in Task Manager (Startup apps). This switches it on again; the same page switches it off." : "This puts Ollama's own app in your Startup folder, minimised."}`,
      action: "Start Ollama with Windows",
      ...(a.ollamaOff ? { chosen: true } : {}),
    });
  }
  return out;
}

/** What needs doing, in plain words. Reads only; the credential part needs a scan (`scrubCredentials` without apply). */
export function findChores(c: ChoreContext): Chore[] {
  return [...(c.envFile ? envChores(c.envFile) : []), ...credentialChores(c.credentials), ...dataChores(c), ...autostartChores(c)];
}

export interface FixContext extends ChoreContext {
  /** Change things. Without it the answer only says what would happen. */
  apply: boolean;
  redact: Redact;
  /** The running window: restart IMPEX so it switches to the new data folder (undefined where it cannot). */
  restart?: () => Promise<string> | undefined;
  now?: () => Date;
  /** Runs PowerShell (the Startup shortcuts); a stub in tests. */
  shell?: RunShell;
}

export interface FixResult {
  ok: boolean;
  changed: boolean;
  message: string;
}

async function fixEnv(c: FixContext): Promise<FixResult> {
  const env = c.envFile ? readEnvText(c.envFile) : undefined;
  if (!c.envFile || !env) return { ok: false, changed: false, message: "IMPEX did not read a .env file, so there is nothing to fix." };
  const r = withoutDuplicates(env.text);
  if (!r.fixed.length) return { ok: false, changed: false, message: r.left.length ? `${list(r.left)}: the line in use is empty, so IMPEX does not guess which value you meant. Delete the line you do not want.` : "No setting is written twice in .env." };
  if (!c.apply) return { ok: true, changed: false, message: `Would remove the earlier lines of ${list(r.fixed)} from .env (IMPEX reads the same settings afterwards) and keep a dated copy of the old file.` };
  const backup = backupEnvFile(c.envFile, (c.now ?? (() => new Date()))());
  writeEnvText(c.envFile, r.text, env.encoding);
  return { ok: true, changed: true, message: `Removed the earlier lines of ${list(r.fixed)} from .env. IMPEX reads the same settings as before. The old file is kept as ${path.basename(backup)}.` };
}

async function fixData(c: FixContext): Promise<FixResult> {
  if (moving) return { ok: false, changed: false, message: "The data folder is being copied already." };
  const request = readMoveRequest(c.dataDir);
  if (request?.state === "copied" && c.apply && c.restart) {
    const restarting = c.restart();
    return restarting ? { ok: true, changed: true, message: `Restarting to switch to ${request.to}. ${await restarting}` } : { ok: true, changed: false, message: `IMPEX switches to ${request.to} the next time it starts.` };
  }
  const plan = planDataMove(c.dataDir, c);
  if ("refused" in plan) return { ok: false, changed: false, message: plan.refused };
  if (!c.apply) return { ok: true, changed: false, message: `Would copy the data folder to ${plan.to}, ${c.restart ? "restart IMPEX once to switch over" : "then set IMPEX_DATA_DIR in .env to it (IMPEX must be closed)"}, and keep the old folder as a backup.` };
  if (!c.restart && heldByRunningImpex(c.dataDir)) return { ok: false, changed: false, message: "IMPEX is running from this folder. Use the button on its status page, or close IMPEX and run this again." };
  const job = prepareDataMove(plan, c.now);
  moving = job;
  let copied;
  try { copied = await job; } finally { moving = undefined; }
  if (copied.state !== "copied") return { ok: false, changed: false, message: `Nothing was moved: ${copied.failed}` };
  if (!c.restart) {
    // `npm run doctor` with IMPEX closed: nothing else writes the folder, so switch at once.
    const done = await finishDataMove({ dataDir: c.dataDir, envFile: c.envFile ?? ".env", ...(c.now ? { now: c.now } : {}) });
    if (!done || !("moved" in done)) return { ok: false, changed: false, message: `Copied, but not switched: ${done && "failed" in done ? done.failed : done && "waiting" in done ? done.waiting : "no copy was waiting."}` };
    return { ok: true, changed: true, message: `Moved ${done.moved.files} files (${mb(done.moved.bytes)}) to ${done.moved.to} and set IMPEX_DATA_DIR in .env${done.envBackup ? ` (old .env kept as ${path.basename(done.envBackup)})` : ""}. The old folder is still there as a backup.` };
  }
  const restarting = c.restart();
  const head = `Copied ${copied.files} files (${mb(copied.bytes)}) to ${plan.to}.`;
  return restarting
    ? { ok: true, changed: true, message: `${head} IMPEX restarts now, copies what changed meanwhile and switches over. ${await restarting}` }
    : { ok: true, changed: true, message: `${head} IMPEX switches over the next time it starts.` };
}

async function fixCredentials(c: FixContext): Promise<FixResult> {
  const r = await scrubCredentials(c.dataDir, c.redact, { apply: c.apply });
  const busy = r.busy.length ? ` ${list(r.busy)} kept changing; run it again in a moment.` : "";
  if (!r.changed) return { ok: r.busy.length === 0, changed: false, message: `No saved password or key was found in the records.${busy}` };
  const n = `${r.changed} saved password${r.changed === 1 ? "" : "s"} or key${r.changed === 1 ? "" : "s"}`;
  return c.apply
    ? { ok: true, changed: true, message: `Removed ${n} from ${list(r.files.map((f) => f.file))}. Change that password as well: it was stored in plain text.${busy}` }
    : { ok: true, changed: false, message: `Would remove ${n} from ${list(r.files.map((f) => f.file))}. No copy is kept.${busy}` };
}

async function fixAutostart(id: "autostart" | "ollama-autostart", c: FixContext): Promise<FixResult> {
  const w = autostartWhere(c);
  const a = autostartState(w);
  if (!a) return { ok: false, changed: false, message: "Starting with Windows only applies on a Windows computer." };
  const run = c.shell ?? runShell;
  if (id === "autostart") {
    if (a.impex) return { ok: true, changed: false, message: "IMPEX already starts with Windows." };
    if (!c.apply) return { ok: true, changed: false, message: a.impexOff ? "Would switch IMPEX on again in Task Manager's Startup apps." : "Would add an IMPEX shortcut to your Startup folder." };
    const lnk = await enableImpexAutostart(run);
    return { ok: true, changed: true, message: `IMPEX now starts when you sign in to Windows (${lnk}). Delete that shortcut to undo it.` };
  }
  if (!a.ollamaInstalled) return { ok: false, changed: false, message: "Ollama's app was not found on this computer. Install it from ollama.com, then this works." };
  if (a.ollama) return { ok: true, changed: false, message: "Ollama already starts with Windows." };
  if (!c.apply) return { ok: true, changed: false, message: a.ollamaOff ? "Would switch Ollama on again in Task Manager's Startup apps." : "Would add Ollama's app to your Startup folder, minimised." };
  const lnk = await enableOllamaAutostart(w, run);
  return { ok: true, changed: true, message: `Ollama now starts when you sign in to Windows (${lnk}). Delete that shortcut to undo it.` };
}

/** Do one chore (or, without `apply`, say what it would do). */
export async function fixChore(id: ChoreId, c: FixContext): Promise<FixResult> {
  try {
    if (id === "env-duplicates") return await fixEnv(c);
    if (id === "data-folder") return await fixData(c);
    if (id === "autostart" || id === "ollama-autostart") return await fixAutostart(id, c);
    return await fixCredentials(c);
  } catch (e) {
    return { ok: false, changed: false, message: (e as Error).message };
  }
}
