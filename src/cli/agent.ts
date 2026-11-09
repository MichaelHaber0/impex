// Entry point: npm run agent -> every configured interface in one process (see agent-runner.ts, ADR-0012).
import { connectMcp, createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { createEmailChannel, impexAddress } from "../email/channel.ts";
import { createTelegramApi } from "../telegram/bot.ts";
import { createWhatsAppApi } from "../whatsapp/whatsapp.ts";
import { startAgent, type AgentParts } from "./agent-runner.ts";

loadEnvFile(".env");
try {
  const config = loadConfig(process.env);
  const app = createApp(config);
  for (const w of config.warnings) console.error(`! ${w}`);
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());

  const parts: AgentParts = { signal: ac.signal, onError: (name, e) => console.error(`! ${name} stopped: ${app.logger.redact(e instanceof Error ? e.message : String(e))}`) };
  const token = config.secrets.telegramToken;
  if (token) {
    if (config.telegramChats.length === 0) console.error("! IMPEX_TELEGRAM_CHAT_IDS is empty: the bot will only tell senders their chat id.");
    parts.telegram = { api: createTelegramApi(token), allowedChats: new Set(config.telegramChats) };
  }
  if (app.gmail) {
    const account = (await app.gmail.profile()).emailAddress.toLowerCase();
    const address = config.email.address ?? impexAddress(account);
    const allow = new Set(config.email.allow.length ? config.email.allow : [account]);
    parts.email = { channel: createEmailChannel(app, { gmail: app.gmail, account, address, allow, signal: ac.signal }) };
    console.error(`Email: write to ${address} (from ${[...allow].join(", ")}).`);
  }
  if (config.secrets.apiToken) parts.http = { token: config.secrets.apiToken, port: config.apiPort };
  const wa = config.secrets.whatsapp;
  if (wa) {
    if (config.whatsapp.numbers.length === 0) console.error("! IMPEX_WHATSAPP_NUMBERS is empty: WhatsApp messages will be ignored.");
    parts.whatsapp = {
      api: createWhatsAppApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, version: config.whatsapp.version }),
      appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId,
      allowed: new Set(config.whatsapp.numbers), port: config.whatsapp.port,
    };
  }

  const mcp = await connectMcp(app, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);

  const { running, done } = await startAgent(app, parts);
  console.error(`IMPEX is running: ${running.join("; ")}. Ctrl+C to stop.`);
  await done;
  app.close();
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
