// Entry point: npm run gmail:auth -> one-time Gmail sign-in; prints GMAIL_REFRESH_TOKEN for .env (ADR-0009).
// npm run gmail:auth -- --sales: the Saunders Wholesale mailbox the outreach sends from (ADR-0064), Gmail only;
// saved as IMPEX_SALES_GMAIL_REFRESH_TOKEN and, when IMPEX_SYNC_HOST is set, copied to the server, which restarts.
// Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (a Google Cloud OAuth client of type "Desktop app").
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { loadEnvFile } from "../config/env-file.ts";
import { createGmailClient } from "../email/gmail.ts";
import { buildAuthUrl, exchangeCode, pkce, startLoopback } from "../email/oauth.ts";
import { syncTarget } from "./sync.ts";

loadEnvFile(".env");
const sales = process.argv.includes("--sales");
const envName = sales ? "IMPEX_SALES_GMAIL_REFRESH_TOKEN" : "GMAIL_REFRESH_TOKEN";
const clientId = process.env.GMAIL_CLIENT_ID?.trim();
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
if (!clientId || !clientSecret) {
  console.error(
    "Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first:\n" +
      "  1. console.cloud.google.com: create a project and enable the Gmail API.\n" +
      "  2. OAuth consent screen: External; add your address as a test user; then Publish (In production),\n" +
      "     otherwise Google expires the token after 7 days.\n" +
      "  3. Credentials > Create OAuth client ID > Desktop app. Copy the id and secret into .env.",
  );
  process.exit(1);
}

const { verifier, challenge } = pkce();
const state = randomBytes(16).toString("base64url");
const lb = await startLoopback({ state });
try {
  if (sales) console.error("Sign in with the Saunders Wholesale Gmail (the one IMPEX will send the outreach from), not your own.\n");
  console.error("Open this link in your browser and allow access (Google may warn that the app is unverified: it is your own):\n");
  console.error(buildAuthUrl({ clientId, redirectUri: lb.redirectUri, state, codeChallenge: challenge, ...(sales ? { scope: "https://www.googleapis.com/auth/gmail.modify" } : {}) }));
  console.error("\nWaiting for Google (5 minutes)...");
  const code = await lb.code;
  const refreshToken = await exchangeCode({ clientId, clientSecret, code, verifier, redirectUri: lb.redirectUri });
  const { emailAddress } = await createGmailClient({ clientId, clientSecret, refreshToken }).profile();
  const fs = await import("node:fs");
  const text = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
  const line = `${envName}=${refreshToken}`;
  const re = new RegExp(`^${envName}=.*$`, "m");
  fs.writeFileSync(".env", re.test(text) ? text.replace(re, line) : `${text}${text.endsWith("\n") || !text ? "" : "\r\n"}${line}\r\n`, "utf8");
  if (!sales) {
    console.error(`\nConnected to ${emailAddress}: Gmail, Google Drive and Google Calendar. The sign-in is saved in .env. Restart IMPEX to use it.`);
  } else {
    console.error(`\nConnected to ${emailAddress} for the Saunders outreach. Saved in .env.`);
    const t = syncTarget();
    if (t) {
      const envFile = `${t.remoteDir.replace(/\/+$/, "")}/../.env`;
      // The token goes over stdin, never on a command line.
      const r = spawnSync("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host,
        `f='${envFile}'; (grep -v '^${envName}=' "$f"; cat) > "$f.new" && cat "$f.new" > "$f" && rm "$f.new" && sudo -n systemctl restart impex`], { input: `${line}\n`, encoding: "utf8", windowsHide: true, timeout: 60_000 });
      console.error(r.status === 0 ? "Copied to the server and restarted it: the outreach can start sending." : `Could not copy it to the server (${(r.stderr || `ssh exit ${r.status}`).trim().slice(0, 200)}). Copy the ${envName} line from .env into the server's .env.`);
    }
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  lb.close();
}
