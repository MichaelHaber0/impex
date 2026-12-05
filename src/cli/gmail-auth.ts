// Entry point: npm run gmail:auth -> one-time Gmail sign-in; prints GMAIL_REFRESH_TOKEN for .env (ADR-0009).
// (`--sales`, the sign-in of the retired Saunders outreach, is gone: a business's mailbox is an extra account, ADR-0085/0108.)
// Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (a Google Cloud OAuth client of type "Desktop app").
import { randomBytes } from "node:crypto";
import { loadEnvFile } from "../config/env-file.ts";
import { createGmailClient } from "../email/gmail.ts";
import { buildAuthUrl, exchangeCode, pkce, startLoopback } from "../email/oauth.ts";

loadEnvFile(".env");
if (process.argv.includes("--sales")) {
  console.error("The Saunders outreach this signed in for has been retired (ADR-0108). Connect a business's Gmail as an extra account in the IMPEX window instead (docs/business-os.md, step 3).");
  process.exit(1);
}
const envName = "GMAIL_REFRESH_TOKEN";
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
  console.error("Open this link in your browser and allow access (Google may warn that the app is unverified: it is your own):\n");
  console.error(buildAuthUrl({ clientId, redirectUri: lb.redirectUri, state, codeChallenge: challenge }));
  console.error("\nWaiting for Google (5 minutes)...");
  const code = await lb.code;
  const refreshToken = await exchangeCode({ clientId, clientSecret, code, verifier, redirectUri: lb.redirectUri });
  const { emailAddress } = await createGmailClient({ clientId, clientSecret, refreshToken }).profile();
  const fs = await import("node:fs");
  const text = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
  const line = `${envName}=${refreshToken}`;
  const re = new RegExp(`^${envName}=.*$`, "m");
  fs.writeFileSync(".env", re.test(text) ? text.replace(re, line) : `${text}${text.endsWith("\n") || !text ? "" : "\r\n"}${line}\r\n`, "utf8");
  console.error(`\nConnected to ${emailAddress}: Gmail, Google Drive and Google Calendar. The sign-in is saved in .env. Restart IMPEX to use it.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  lb.close();
}
