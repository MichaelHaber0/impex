// The status report for the running app (ADR-0103): gathers what it already knows, optionally runs the live checks
// of `npm run doctor`, and hands both to the pure `buildStatus`. The live checks are one small read-only call per
// service that has a key; they are never run unless someone presses "Check now".
import fs from "node:fs";
import type { App } from "../app.ts";
import { checkServices, type Finding } from "../cli/doctor.ts";
import { buildStatus, type StatusReport } from "./status.ts";

export interface StatusSource {
  app: App;
  /** For tests: the live checks. */
  check?: (app: App) => Promise<Finding[]>;
}

let last: { findings: Finding[]; at: string } | undefined;
let inFlight: Promise<Finding[]> | undefined;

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
}

export async function runChecks(src: StatusSource): Promise<void> {
  const run = src.check ?? ((a: App) => checkServices(a.config));
  inFlight ??= run(src.app).finally(() => { inFlight = undefined; });
  last = { findings: await inFlight, at: new Date().toISOString() };
}

export function setupStatus(app: App): StatusReport {
  const voice = app.voice;
  return buildStatus({
    config: app.config,
    platform: process.platform,
    nodeVersion: process.versions.node,
    providers: app.modelProviders(),
    models: app.models().map((m) => ({ provider: m.provider, model: m.model, state: m.state, calls: m.calls, ...(m.reason ? { reason: m.reason } : {}) })),
    autonomy: app.autonomy(),
    pcControl: app.tools.groups().some((g) => g.name === "pc"),
    gmail: Boolean(app.gmail),
    voice: { transcribe: voice.canTranscribe(), speech: voice.speechEngine() ?? null, problem: voice.speechProblem() ?? null },
    channels: app.notifier.channels(),
    dataWritable: writable(app.config.dataDir),
    ...(last ? { probes: last.findings, checkedAt: last.at } : {}),
  });
}
