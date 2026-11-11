// Shared start-up for the long-running entry points (agent, telegram, email, whatsapp, serve):
// load config, build the app, work out which interfaces are configured, start them, stop on Ctrl+C.
import { connectMcp, createApp, type App } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { createEmailChannel, impexAddress } from "../email/channel.ts";
import { createTelegramApi } from "../telegram/bot.ts";
import { createWhatsAppApi } from "../whatsapp/whatsapp.ts";
import { startAgent, type AgentParts } from "./agent-runner.ts";
import { autonomyNote } from "./commands.ts";

export type InterfaceName = "telegram" | "email" | "whatsapp" | "http";
type Parts = Omit<AgentParts, "signal" | "onError">;

const SETUP: Record<InterfaceName, string> = {
  telegram: "TELEGRAM_BOT_TOKEN is not set. Create a bot with @BotFather and put its token in .env.",
  email: "Email could not start. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, run npm run gmail:auth, and add GMAIL_REFRESH_TOKEN to .env.",
  whatsapp: "WhatsApp is not set up: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN (see READ.md).",
  http: "IMPEX_API_TOKEN is not set. Put a long random value (24+ characters) in .env.",
};

/** Every interface the configuration allows. A problem with one (e.g. Gmail sign-in) is a warning, not a stop. */
export async function collectParts(app: App, signal: AbortSignal, warn: (line: string) => void): Promise<{ parts: Parts; notes: string[] }> {
  const { config } = app;
  const parts: Parts = {};
  const notes: string[] = [];

  const telegramToken = config.secrets.telegramToken;
  if (telegramToken) {
    if (config.telegramChats.length === 0) warn("IMPEX_TELEGRAM_CHAT_IDS is empty: the bot will only tell each sender their chat id. Add yours to .env and restart.");
    parts.telegram = { api: createTelegramApi(telegramToken), allowedChats: new Set(config.telegramChats) };
  }

  if (app.gmail) {
    try {
      const account = (await app.gmail.profile(signal)).emailAddress.toLowerCase();
      const address = config.email.address ?? impexAddress(account);
      const allow = new Set(config.email.allow.length ? config.email.allow : [account]);
      parts.email = { channel: createEmailChannel(app, { gmail: app.gmail, account, address, allow, signal }) };
      notes.push(`Email: write to ${address} (from ${[...allow].join(", ")}).`);
    } catch (e) {
      warn(`Email not started: ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    }
  }

  const wa = config.secrets.whatsapp;
  if (wa) {
    if (config.whatsapp.numbers.length === 0) warn("IMPEX_WHATSAPP_NUMBERS is empty: every WhatsApp message will be ignored.");
    parts.whatsapp = {
      api: createWhatsAppApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, version: config.whatsapp.version }),
      appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId,
      allowed: new Set(config.whatsapp.numbers), port: config.whatsapp.port, host: config.whatsapp.host,
    };
    notes.push(
      `WhatsApp: expose the webhook with a public HTTPS tunnel (e.g. cloudflared tunnel --url http://127.0.0.1:${config.whatsapp.port}) ` +
        "and register <tunnel URL>/whatsapp/webhook in the Meta app.",
    );
  }

  if (config.secrets.apiToken) {
    parts.http = { token: config.secrets.apiToken, port: config.apiPort };
    notes.push("HTTP API: POST /v1/messages (Authorization: Bearer <IMPEX_API_TOKEN>), GET /health.");
  }
  return { parts, notes };
}

/** Run the configured interfaces (or just `only`) until Ctrl+C. Sets the exit code on a fatal error. */
export async function runInterfaces(only?: InterfaceName, hooks: { onRunning?: (app: App) => void } = {}): Promise<void> {
  loadEnvFile(".env");
  let app: App | undefined;
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());
  process.once("SIGTERM", () => ac.abort()); // how a container host or service manager asks us to stop
  try {
    const config = loadConfig(process.env);
    app = createApp(config);
    const a = app;
    const warn = (line: string) => console.error(`! ${line}`);
    for (const w of config.warnings) warn(w);
    const all = await collectParts(a, ac.signal, warn);
    let parts = all.parts;
    if (only) {
      const part = parts[only];
      if (!part) throw new ConfigError(SETUP[only]);
      parts = { [only]: part };
    }
    const mcp = await connectMcp(a, config.mcpConfigFile).catch((e: unknown) => {
      warn(a.logger.redact(e instanceof Error ? e.message : String(e)));
      return { connected: [], failed: [] };
    });
    for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
    for (const f of mcp.failed) warn(`MCP server ${f.name} unavailable: ${f.error}`);
    const { running, done } = await startAgent(a, {
      ...parts, signal: ac.signal,
      onError: (name, e) => warn(`${name} stopped: ${a.logger.redact(e instanceof Error ? e.message : String(e))}`),
    });
    console.error(`IMPEX is running: ${running.join("; ")}.${autonomyNote(a)} Ctrl+C to stop.`);
    const label: Record<InterfaceName, string> = { telegram: "Telegram", email: "Email", whatsapp: "WhatsApp", http: "HTTP API" };
    for (const n of all.notes) if (!only || n.startsWith(label[only])) console.error(n);
    hooks.onRunning?.(a);
    await done;
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally {
    ac.abort(); // stop anything that did start
    app?.close();
  }
}
