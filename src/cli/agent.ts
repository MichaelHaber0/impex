// Entry point: npm run agent -> every configured interface in one process (ADR-0012), under the self-heal guard
// (ADR-0065): a change to IMPEX's code that stops it from starting is rolled back by itself.
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { guarded } from "../self/guard.ts";

const root = path.resolve(import.meta.dirname, "../..");
// .env first, as `npm run app` does (E-88): with IMPEX_DATA_DIR only in .env, the guard's notes went to <root>/data
// while IMPEX used the other folder (after a move off OneDrive, that recreated data/ there).
loadEnvFile(path.join(root, ".env"));
const port = process.env.IMPEX_API_TOKEN?.trim() ? Number(process.env.IMPEX_API_PORT) || 7700 : undefined; // no sign-in code: no HTTP API
await guarded({
  root,
  dataDir: process.env.IMPEX_DATA_DIR ?? "./data",
  port,
  start: async (onRunning, onFailed, onCrash) => {
    const { runInterfaces } = await import("./boot.ts"); // imported here, so even code that cannot load is caught
    await runInterfaces(undefined, { freePort: port, onRunning: () => onRunning(), onFailed, onCrash });
  },
});
