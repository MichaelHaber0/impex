// Entry point: npm run telegram -> IMPEX as a private Telegram bot (see src/telegram/bot.ts).
import { connectMcp, createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { createTelegramApi, runTelegramBot } from "../telegram/bot.ts";

loadEnvFile(".env");
try {
  const config = loadConfig(process.env);
  const token = config.secrets.telegramToken;
  if (!token) throw new ConfigError("TELEGRAM_BOT_TOKEN is not set. Create a bot with @BotFather and put its token in .env.");
  if (config.telegramChats.length === 0) {
    console.error("! IMPEX_TELEGRAM_CHAT_IDS is empty: the bot will only reply with each sender's chat id. Add yours to .env and restart.");
  }
  const app = createApp(config);
  for (const w of config.warnings) console.error(`! ${w}`);
  const mcp = await connectMcp(app, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());
  console.error(`IMPEX Telegram bot running for ${config.telegramChats.length} allowed chat(s). Ctrl+C to stop.`);
  await runTelegramBot(app, { api: createTelegramApi(token), allowedChats: new Set(config.telegramChats), signal: ac.signal });
  app.close();
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
