// Entry point: npm run email -> Michael can email IMPEX (see src/email/channel.ts, ADR-0010).
import { connectMcp, createApp } from "../app.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { ConfigError, loadConfig } from "../config/index.ts";
import { createEmailChannel, impexAddress } from "../email/channel.ts";

loadEnvFile(".env");
try {
  const config = loadConfig(process.env);
  const app = createApp(config);
  if (!app.gmail) throw new ConfigError("Gmail is not connected: set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, run npm run gmail:auth, and add GMAIL_REFRESH_TOKEN to .env.");
  for (const w of config.warnings) console.error(`! ${w}`);
  const { emailAddress } = await app.gmail.profile();
  const account = emailAddress.toLowerCase();
  const address = config.email.address ?? impexAddress(account);
  const allow = new Set(config.email.allow.length ? config.email.allow : [account]);
  const mcp = await connectMcp(app, config.mcpConfigFile).catch((e: unknown) => {
    console.error(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`);
    return { connected: [], failed: [] };
  });
  for (const s of mcp.connected) console.error(`MCP: ${s.name} (${s.tools} tools)`);
  for (const f of mcp.failed) console.error(`! MCP server ${f.name} unavailable: ${f.error}`);
  const ac = new AbortController();
  process.once("SIGINT", () => ac.abort());
  console.error(`IMPEX answers email sent to ${address} from ${[...allow].join(", ")}; checking every minute. Ctrl+C to stop.`);
  await createEmailChannel(app, { gmail: app.gmail, account, address, allow, signal: ac.signal }).run(60_000);
  app.close();
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : `Fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
