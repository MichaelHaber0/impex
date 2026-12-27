import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { BillingFirewall, parseFreeQuotaPolicies } from "./firewall.ts";
import { billingBroker } from "./broker.ts";
import { mailBroker } from "./mail-broker.ts";
import { SqliteMailStore } from "./mail-store.ts";
import { PhotonCreditLedger } from "./photon-credit.ts";
import { photonMailBroker } from "./photon-mail.ts";
import { photonMailApi } from "./photon-mail-api.ts";
import { modelBroker, modelTransports, ModelPool, speakTransports, speechTransports } from "./model-broker.ts";
import { providerPolicies } from "../public/model-gate.ts";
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
// Outbound mail for public accounts (ADR-0171, Brevo by ADR-0177). It uses the same Brevo key, account and pin as the sign-up codes
// unless a separate mail key is given, and shares their daily allowance. Off unless IMPEX_BROKER_BREVO_MAIL=on.
const mailConfig = env.IMPEX_BROKER_BREVO_MAIL === "on" ? z.object({
  key: z.string().min(16), account: numericId, domain: z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/), keySha256: secret,
  headroom: z.coerce.number().int().min(0).max(280), termsAck: z.string().regex(/^[a-z0-9._:-]{8,128}$/i).optional(),
}).parse({
  key: env.IMPEX_BROKER_BREVO_MAIL_KEY ?? env.IMPEX_BROKER_BREVO_KEY, account: env.IMPEX_BROKER_BREVO_ACCOUNT_ID,
  domain: env.IMPEX_BROKER_BREVO_MAIL_DOMAIN, keySha256: env.IMPEX_BROKER_BREVO_MAIL_KEY_SHA256 ?? env.IMPEX_BROKER_BREVO_KEY_SHA256,
  headroom: env.IMPEX_BROKER_BREVO_MAIL_HEADROOM ?? "100", ...(env.IMPEX_BROKER_BREVO_TERMS_REF ? { termsAck: env.IMPEX_BROKER_BREVO_TERMS_REF } : {}),
}) : undefined;
// Mail through Photon Beta (ADR-0178). With it, the broker takes over the mail routes. Sending also needs IMPEX_BROKER_PHOTON_MAIL_SEND=on AND a
// budget in cents: with either missing nothing is sent (inbound mail is still counted).
const photonMail = env.IMPEX_BROKER_PHOTON_MAIL_KEY ? z.object({
  key: z.string().min(16), project: z.string().regex(/^pho_prj_[\w-]+$/), domain: z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/),
  photonDomain: z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/).optional(), organization: z.string().regex(/^pho_org_[\w-]+$/).optional(),
  send: z.enum(["on", "off"]).default("off"), budget: z.coerce.number().int().min(0).max(1_000_000).default(0),
  reserve: z.coerce.number().int().min(0).max(1_000_000).default(1500), dayUnits: z.coerce.number().int().min(1).max(100_000).default(300),
  userDayUnits: z.coerce.number().int().min(1).max(1000).default(10), kill: z.enum(["off", "release-domain"]).default("off"),
}).parse({
  key: env.IMPEX_BROKER_PHOTON_MAIL_KEY, project: env.IMPEX_BROKER_PHOTON_PROJECT_ID, domain: env.IMPEX_BROKER_PHOTON_MAIL_DOMAIN,
  photonDomain: env.IMPEX_BROKER_PHOTON_DOMAIN || undefined, organization: env.IMPEX_BROKER_PHOTON_ORG_ID || undefined,
  send: env.IMPEX_BROKER_PHOTON_MAIL_SEND || undefined, budget: env.IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS || undefined,
  reserve: env.IMPEX_BROKER_PHOTON_MAIL_RESERVE_CENTS || undefined, dayUnits: env.IMPEX_BROKER_PHOTON_MAIL_DAY_UNITS || undefined,
  userDayUnits: env.IMPEX_BROKER_PHOTON_MAIL_USER_DAY_UNITS || undefined, kill: env.IMPEX_BROKER_PHOTON_MAIL_KILL || undefined,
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
/** A root-owned file nobody else can write, read without following links. */
function rootFile(path: string): unknown {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(descriptor);
    if (stat.uid !== 0 || (stat.mode & 0o022) !== 0 || !stat.isFile() || stat.size > 131_072) throw new Error("Invalid policy file.");
    return JSON.parse(readFileSync(descriptor, "utf8"));
  } finally { closeSync(descriptor); }
}
const billing = new BillingFirewall(file, () =>
  parseFreeQuotaPolicies(rootFile("/etc/impex-broker/free-quota-policies.json")).filter((p) => {
    const source = new URL(p.source);
    return p.service === "whatsapp" ? source.origin === "https://developers.facebook.com" :
      p.service === "brevo" && ["https://developers.brevo.com", "https://help.brevo.com"].includes(source.origin);
  }));
const receipts = new DatabaseSync(file);
receipts.exec(`PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS whatsapp_broker_receipts (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);`);
const save = receipts.prepare("INSERT OR IGNORE INTO whatsapp_broker_receipts VALUES (?, ?)");
const prune = receipts.prepare("DELETE FROM whatsapp_broker_receipts WHERE seen_at < ?");
if (env.IMPEX_BROKER_META_EMERGENCY_STOP === "1") billing.halt("whatsapp", "historical-billable-status");
// Public AI (ADR-0100): only when the owner turned it on, with his reviewed provider file copied root-owned for the
// broker. Without the file nothing is eligible, so a missing or unreviewed file refuses every request.
const transports = modelTransports(env);
const models = env.IMPEX_BROKER_MODELS === "1" && transports.size ? modelBroker({
  policies: () => providerPolicies(rootFile("/etc/impex-broker/model-providers.json")),
  transports, pool: new ModelPool(receipts), speech: speechTransports(env), speak: speakTransports(env),
  log: (line) => { console.error(line); },
}) : undefined;
const mail = mailConfig && !photonMail && mailBroker({ billing, subjectKey, brevo: mailConfig, store: new SqliteMailStore(receipts) });
const photon = photonMail && photonMailBroker({
  api: photonMailApi({ apiKey: photonMail.key, projectId: photonMail.project, ...(photonMail.organization ? { organizationId: photonMail.organization } : {}) }),
  ledger: new PhotonCreditLedger(receipts, { budgetCents: photonMail.budget, reserveCents: photonMail.reserve, dayUnits: photonMail.dayUnits, userDayUnits: photonMail.userDayUnits }),
  domain: photonMail.domain, ...(photonMail.photonDomain ? { photonDomain: photonMail.photonDomain } : {}), sendEnabled: photonMail.send === "on", killInbound: photonMail.kill === "release-domain", subjectKey,
});
if (photon) { void photon.refresh(); setInterval(() => { void photon.refresh(); }, 60_000).unref(); }
const server = billingBroker({ billing, subjectKey, adminToken, brevo, meta, ...(models ? { models } : {}), ...(mail ? { mail } : {}), ...(photon ? { photon } : {}), claimMetaMessage(id, now) {
  prune.run(now - 24 * 60 * 60_000);
  return save.run(id, now).changes === 1;
} });
server.listen({ fd: 3 });
const stop = () => server.close(() => { receipts.close(); billing.close(); });
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
