// Entry point: npm run mcp -> IMPEX as an MCP server on stdin/stdout (src/mcp/server.ts, ADR-0016).
// MCP clients start this from their own folder, so paths (.env, data/) are anchored to the project.
import path from "node:path";
import { connectMcp, createApp, type App } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { serveMcp } from "../mcp/server.ts";

process.chdir(path.resolve(import.meta.dirname, "../.."));
loadEnvFile(".env");
loadStoredKeys();
let app: App | undefined;
try {
  const config = loadConfig(process.env);
  app = createApp(config);
  const a = app;
  // stdout belongs to the protocol: everything for humans goes to stderr.
  const mcp = await connectMcp(a, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${a.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);
  console.error("IMPEX MCP server ready (stdio).");
  await serveMcp(a, { input: process.stdin, output: process.stdout });
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  app?.close();
}
