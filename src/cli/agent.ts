// Entry point: npm run agent -> every configured interface in one process (ADR-0012), under the self-heal guard
// (ADR-0065): a change to IMPEX's code that stops it from starting is rolled back by itself.
import path from "node:path";
import { guarded } from "../self/guard.ts";

const root = path.resolve(import.meta.dirname, "../..");
await guarded({
  root,
  dataDir: process.env.IMPEX_DATA_DIR ?? "./data",
  start: async (onRunning) => {
    const { runInterfaces } = await import("./boot.ts"); // imported here, so even code that cannot load is caught
    await runInterfaces(undefined, { onRunning: () => onRunning() });
  },
});
