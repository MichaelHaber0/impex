// Entry point: npm run whatsapp -> IMPEX on WhatsApp via the Cloud API webhook (see src/whatsapp/whatsapp.ts, ADR-0013).
import { connectMcp, createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { startAgent } from "./agent-runner.ts";
import { createWhatsAppApi } from "../whatsapp/whatsapp.ts";

loadEnvFile(".env");
try {
  const config = loadConfig(process.env);
  const wa = config.secrets.whatsapp;
  if (!wa) throw new ConfigError("WhatsApp is not set up: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN (see READ.md).");
  const app = createApp(config);
  for (const w of config.warnings) console.error(`! ${w}`);
  if (config.whatsapp.numbers.length === 0) console.error("! IMPEX_WHATSAPP_NUMBERS is empty: every message will be ignored.");
  const mcp = await connectMcp(app, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());
  const { running, done } = await startAgent(app, {
    signal: ac.signal,
    whatsapp: {
      api: createWhatsAppApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, version: config.whatsapp.version }),
      appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId,
      allowed: new Set(config.whatsapp.numbers), port: config.whatsapp.port,
    },
  });
  console.error(`IMPEX is running: ${running.join("; ")}. Point a public HTTPS tunnel at it (e.g. cloudflared tunnel --url http://127.0.0.1:${config.whatsapp.port}). Ctrl+C to stop.`);
  await done;
  app.close();
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
