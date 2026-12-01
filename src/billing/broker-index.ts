import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { BillingFirewall, parseFreeQuotaPolicies } from "./firewall.ts";
import { billingBroker } from "./broker.ts";
import { e164 } from "../public/providers.ts";

const env = process.env;
if (env.LISTEN_PID !== String(process.pid) || env.LISTEN_FDS !== "1" || !env.STATE_DIRECTORY) {
  throw new Error("Start the broker using its systemd socket.");
}
const secret = z.string().regex(/^[a-f\d]{64}$/i);
const subjectKey = secret.parse(env.IMPEX_BROKER_SUBJECT_KEY);
const adminToken = secret.optional().parse(env.IMPEX_BROKER_ADMIN_TOKEN);
const numericId = z.string().regex(/^\d{1,32}$/);
const brevo = env.IMPEX_BROKER_BREVO_KEY ? z.object({
  key: z.string().min(16), sender: z.email(), account: numericId, keySha256: secret,
}).parse({
  key: env.IMPEX_BROKER_BREVO_KEY, sender: env.IMPEX_BROKER_BREVO_SENDER,
  account: env.IMPEX_BROKER_BREVO_ACCOUNT_ID, keySha256: env.IMPEX_BROKER_BREVO_KEY_SHA256,
}) : undefined;
const meta = env.IMPEX_BROKER_META_TOKEN ? z.object({
  token: z.string().min(16), appSecret: z.string().min(16), numberId: numericId, wabaId: numericId,
  version: z.string().regex(/^v\d+\.\d+$/), recipientPrefix: z.string().regex(/^\+[1-9]\d{0,10}$/), recipient: e164,
}).refine((config) => config.recipient.startsWith(config.recipientPrefix)).parse({
  token: env.IMPEX_BROKER_META_TOKEN, appSecret: env.IMPEX_BROKER_META_APP_SECRET,
  numberId: env.IMPEX_BROKER_META_PHONE_NUMBER_ID, wabaId: env.IMPEX_BROKER_META_WABA_ID,
  version: env.IMPEX_BROKER_META_VERSION, recipientPrefix: env.IMPEX_BROKER_META_RECIPIENT_PREFIX,
  recipient: env.IMPEX_BROKER_META_AUTHORIZED_RECIPIENT,
}) : undefined;

const file = join(env.STATE_DIRECTORY, "billing.sqlite");
const billing = new BillingFirewall(file, () => {
  const descriptor = openSync("/etc/impex-broker/free-quota-policies.json", constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(descriptor);
    if (stat.uid !== 0 || (stat.mode & 0o022) !== 0 || !stat.isFile() || stat.size > 131_072) throw new Error("Invalid policy file.");
    return parseFreeQuotaPolicies(JSON.parse(readFileSync(descriptor, "utf8"))).filter((p) => {
      const source = new URL(p.source);
      return p.service === "whatsapp" ? source.origin === "https://developers.facebook.com" :
        p.service === "brevo" && ["https://developers.brevo.com", "https://help.brevo.com"].includes(source.origin);
    });
  } finally { closeSync(descriptor); }
});
const receipts = new DatabaseSync(file);
receipts.exec(`PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS whatsapp_broker_receipts (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);`);
const save = receipts.prepare("INSERT OR IGNORE INTO whatsapp_broker_receipts VALUES (?, ?)");
const prune = receipts.prepare("DELETE FROM whatsapp_broker_receipts WHERE seen_at < ?");
if (env.IMPEX_BROKER_META_EMERGENCY_STOP === "1") billing.halt("whatsapp", "historical-billable-status");
const server = billingBroker({ billing, subjectKey, adminToken, brevo, meta, claimMetaMessage(id, now) {
  prune.run(now - 24 * 60 * 60_000);
  return save.run(id, now).changes === 1;
} });
server.listen({ fd: 3 });
const stop = () => server.close(() => { receipts.close(); billing.close(); });
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
