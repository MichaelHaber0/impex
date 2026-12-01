import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { loadConfig } from "../config/index.ts";
import { engineeringSnapshotId, runEngineeringStage } from "../engineering/engine.ts";
import { readEngineeringManifest } from "../engineering/manifest.ts";
import { createEngineeringModel } from "../engineering/model.ts";
import { createEngineeringStore } from "../engineering/store.ts";
import { engineeringSecrets } from "../engineering/secrets.ts";
import type { EngineeringJob } from "../engineering/types.ts";
import { exportWorkspace } from "../engineering/workspace.ts";
import { pause } from "../shared/sleep.ts";
import { redact } from "../shared/logger.ts";

const HELP = `IMPEX engineering queue
  submit <manifest.json>        Capture a project and its acceptance checks
  work [job-id]                 Process the queue, or work until one job stops
  list                          List engineering jobs
  status <job-id>               Show persisted plan, progress and check evidence
  pause|resume|cancel <job-id>   Control an engineering job
  export <job-id> <directory>   Write a verified snapshot into a new directory
`;

function summary(job: EngineeringJob) {
  return { id: job.id, status: job.status, stage: job.stage, attempts: job.attempts, calls: job.calls, error: job.error };
}

async function main(): Promise<number> {
  const args = parseArgs({ args: process.argv.slice(2), options: { help: { short: "h", type: "boolean" } }, allowPositionals: true });
  const [action, parameter, destination, ...extra] = args.positionals;
  if (args.values.help || !action) {
    process.stdout.write(HELP);
    return 0;
  }
  if (extra.length || (destination && action !== "export") ||
      (["submit", "status", "pause", "resume", "cancel", "export"].includes(action) && !parameter) ||
      (action === "list" && parameter) || (action === "export" && !destination)) {
    throw new Error("Invalid command arguments. Run npm run engineering -- --help.");
  }
  loadEnvFile(".env");
  loadStoredKeys();
  const dataDir = path.resolve(process.env.IMPEX_DATA_DIR?.trim() || "data");
  const store = createEngineeringStore(path.join(dataDir, "engineering.sqlite"));
  const output = (value: unknown) => {
    const secrets = engineeringSecrets();
    process.stdout.write(JSON.stringify(value, (_key, item: unknown) => typeof item === "string" ? redact(item, secrets) : item, 2) + "\n");
  };
  try {
    if (action === "submit") {
      output(summary(store.add(readEngineeringManifest(parameter!, dataDir))));
    } else if (action === "list") {
      output(store.list());
    } else if (action === "status" || action === "export") {
      const job = store.get(parameter!);
      if (!job) throw new Error("Engineering job not found.");
      if (action === "status") {
        const { files, originals: _originals, projectKey: _projectKey, ...progress } = job;
        output({ ...progress, fileCount: Object.keys(files).length });
      } else {
        if (job.status !== "done" || job.verifiedSnapshot !== engineeringSnapshotId(job.files)) {
          throw new Error("Export requires a completed and verified engineering job.");
        }
        exportWorkspace(job.files, destination!);
        output({ id: job.id, directory: path.resolve(destination!) });
      }
    } else if (action === "pause" || action === "resume" || action === "cancel") {
      const job = store.control(parameter!, action);
      if (!job) throw new Error("Engineering job not found or this action is unavailable for its current status.");
      output(summary(job));
    } else if (action === "work") {
      if (parameter && !store.get(parameter)) throw new Error("Engineering job not found.");
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      try {
        const { createApp } = await import("../app.ts");
        const app = createApp(loadConfig(process.env));
        try {
          const model = createEngineeringModel(app.router, app.logger);
          while (!controller.signal.aborted) {
            if (parameter) {
              const job = store.get(parameter)!;
              if (job.status !== "queued") {
                output(summary(job));
                return job.status === "failed" || job.status === "blocked" ? 1 : 0;
              }
            }
            const worked = await runEngineeringStage({ store, model }, controller.signal, parameter);
            if (!worked) await pause(1_000, controller.signal);
          }
        } finally {
          app.close();
        }
      } finally {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
      }
    } else {
      throw new Error("Unknown engineering command. Run npm run engineering -- --help.");
    }
    return 0;
  } finally {
    store.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(redact(error instanceof Error ? error.message : String(error), engineeringSecrets()) + "\n");
  process.exitCode = 1;
}
