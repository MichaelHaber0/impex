// Entry point: npm run agent -> every configured interface in one process (ADR-0012).
import { runInterfaces } from "./boot.ts";

await runInterfaces();
