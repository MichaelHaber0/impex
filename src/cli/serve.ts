// Entry point: npm run serve -> local HTTP API (see src/http/server.ts).
import { connectMcp, createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { startHttpServer } from "../http/server.ts";

loadEnvFile(".env");
try {
  const config = loadConfig(process.env);
  const token = config.secrets.apiToken;
  if (!token) throw new ConfigError("IMPEX_API_TOKEN is not set. Put a long random value (24+ characters) in .env.");
  const app = createApp(config);
  for (const w of config.warnings) console.error(`! ${w}`);
  const mcp = await connectMcp(app, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);
  const server = await startHttpServer(app, { token, port: config.apiPort });
  console.error(`IMPEX API listening on http://127.0.0.1:${server.port} (POST /v1/messages, GET /health). Ctrl+C to stop.`);
  process.once("SIGINT", () => {
    void server.close().then(() => {
      app.close();
      process.exit(0);
    });
  });
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
