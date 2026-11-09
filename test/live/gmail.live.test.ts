// Live Gmail checks (read-only: nothing is sent, drafted or modified). Run with: npm run test:live
// Skips unless GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN are set (npm run gmail:auth).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadEnvFile } from "../../src/config/env-file.ts";
import { createGmailClient } from "../../src/email/gmail.ts";

loadEnvFile(".env");
const clientId = process.env.GMAIL_CLIENT_ID?.trim();
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
const refreshToken = process.env.GMAIL_REFRESH_TOKEN?.trim();
const skip = !(clientId && clientSecret && refreshToken) && "Gmail not configured";

test("Gmail: sign in, read the profile, search and read the newest message", { skip }, async () => {
  const gmail = createGmailClient({ clientId: clientId!, clientSecret: clientSecret!, refreshToken: refreshToken! });
  const { emailAddress } = await gmail.profile();
  assert.match(emailAddress, /@/);
  const found = await gmail.search("in:inbox", 1);
  if (!found.length) return; // empty inbox: nothing more to check
  const m = await gmail.read(found[0]!.id);
  assert.equal(m.id, found[0]!.id);
  assert.ok(Array.isArray(m.labels));
  assert.equal(typeof m.text, "string");
});
