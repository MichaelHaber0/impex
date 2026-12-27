// The status report for the running app (ADR-0103): gathers what it already knows, optionally runs the live checks
// of `npm run doctor`, and hands both to the pure `buildStatus`. The live checks are one small read-only call per
// service that has a key; they are never run unless someone presses "Check now".
import fs from "node:fs";
import type { App } from "../app.ts";
import { checkServices, type Finding } from "../cli/doctor.ts";
import { loadedEnvFile } from "../config/env-file.ts";
import { dataDirFromRealEnv, findChores, fixChore, type ChoreId, type FixResult } from "./chores.ts";
import { syncServiceOf } from "./data-folder.ts";
import { scrubCredentials, type ScrubReport } from "./credentials.ts";
import { buildStatus, type StatusReport } from "./status.ts";

export interface StatusSource {
  app: App;
  /** For tests: the live checks. */
  check?: (app: App) => Promise<Finding[]>;
}

let last: { findings: Finding[]; at: string } | undefined;
let inFlight: Promise<Finding[]> | undefined;
/** The last look for saved credentials in the records ("Check now" runs it; it reads files, so not on every page load). */
let lastScan: ScrubReport | undefined;

function writable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Forget the last live check (tests). */
export function resetStatusCache(): void {
  last = undefined;
  inFlight = undefined;
  lastScan = undefined;
}

const redactor = (app: App) => (text: string) => app.logger.redact(text);

export async function runChecks(src: StatusSource): Promise<void> {
  const run = src.check ?? ((a: App) => checkServices(a.config));
  inFlight ??= run(src.app).finally(() => { inFlight = undefined; });
  last = { findings: await inFlight, at: new Date().toISOString() };
  lastScan = await scrubCredentials(src.app.config.dataDir, redactor(src.app)).catch(() => lastScan);
}

/** Where the chores look: the .env this IMPEX was started from (none in tests) and its data folder. */
const choreContext = (app: App) => ({ ...(loadedEnvFile() ? { envFile: loadedEnvFile()! } : {}), dataDir: app.config.dataDir, fromRealEnv: dataDirFromRealEnv() });

/** One press on the status page (POST /v1/status/fix). Without `apply` it only says what would change. */
export async function fixFromApp(app: App, id: ChoreId, apply: boolean): Promise<FixResult> {
  const r = await fixChore(id, { ...choreContext(app), apply, redact: redactor(app), restart: () => app.restart("Moving the data folder off the synced folder.") });
  if (id === "old-credentials" && r.changed) lastScan = await scrubCredentials(app.config.dataDir, redactor(app)).catch(() => undefined);
  return r;
}

export function setupStatus(app: App): StatusReport {
  const voice = app.voice;
  return buildStatus({
    config: app.config,
    platform: process.platform,
    nodeVersion: process.versions.node,
    providers: app.modelProviders(),
    privateRoutes: app.privateRoutes({ ollamaSeen: last?.findings.find((f) => f.id === "ollama-local")?.names ?? [] }),
    models: app.models().map((m) => ({ provider: m.provider, model: m.model, state: m.state, calls: m.calls, ...(m.reason ? { reason: m.reason } : {}) })),
    autonomy: app.autonomy(),
    pcControl: app.tools.groups().some((g) => g.name === "pc"),
    dive: app.dive.status(),
    gmail: Boolean(app.gmail),
    voice: { transcribe: voice.canTranscribe(), speech: voice.speechEngine() ?? null, problem: voice.speechProblem() ?? null },
    channels: app.notifier.channels(),
    dataWritable: writable(app.config.dataDir),
    ...(app.claude.line() ? { claude: app.claude.status() } : {}),
    ...(syncServiceOf(app.config.dataDir) ? { dataSynced: syncServiceOf(app.config.dataDir)! } : {}),
    chores: findChores({ ...choreContext(app), ...(lastScan ? { credentials: lastScan } : {}) }),
    ...(last ? { probes: last.findings, checkedAt: last.at } : {}),
  });
}
