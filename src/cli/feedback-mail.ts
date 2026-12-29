// npm run feedback:mail: mails the owner the digests of wishes people texted the public IMPEX (ADR-0172).
// The public service only drops small JSON files into a folder; this is the side that holds the Gmail sign-in. It sends to
// IMPEX_FEEDBACK_EMAIL only (a file can never name a recipient), at most two emails per run and six a day, and leaves a
// file where it is when the send failed. Run it every ten minutes or so (a systemd timer or a Task Scheduler job).
import path from "node:path";
import { createByEmail } from "../notify/by-email.ts";
import { loadEnvFile } from "../config/env-file.ts";
import { loadConfig } from "../config/index.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { createGmailClient } from "../email/gmail.ts";
import { drainFeedbackSpool } from "../public/feedback-digest.ts";

loadEnvFile(".env");
loadStoredKeys();
const config = loadConfig(process.env);
const to = config.feedback.email;
if (!to) { console.log("feedback:mail: IMPEX_FEEDBACK_EMAIL is not set; nothing is sent."); process.exit(0); }
if (!config.secrets.gmail) { console.log("feedback:mail: no Gmail sign-in (npm run gmail:auth); the digests wait in the folder."); process.exit(0); }
if (createByEmail({ file: path.join(config.dataDir, "email-wish.json") }).mode() === "urgent") { console.log("feedback:mail: only urgent things are emailed (ADR-0481); the digests wait in the folder."); process.exit(0); }
const gmail = createGmailClient(config.secrets.gmail);
const r = await drainFeedbackSpool({
  dir: config.feedback.spool,
  send: async (mail) => { await gmail.send({ to, subject: mail.subject, body: mail.body }, AbortSignal.timeout(30_000)); },
});
console.log(`feedback:mail: sent ${r.sent}, rejected ${r.rejected}, waiting ${r.left}${r.capped ? " (daily cap reached)" : ""}.`);
