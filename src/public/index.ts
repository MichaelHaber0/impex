import type { Socket } from "node:net";
import { resolve } from "node:path";
import { brokerBilling, brokerVerificationEmail, relayBrokerWebhook } from "../billing/broker-client.ts";
import { BillingFirewall } from "../billing/firewall.ts";
import { brokerModels, brokerSpeech } from "../billing/model-broker-client.ts";
import { Accounts } from "./accounts.ts";
import { PublicAssistant } from "./assistant.ts";
import { billingAdmin } from "./billing-admin.ts";
import { e164, metaWhatsApp } from "./providers.ts";
import { backup } from "./backup.ts";
import { BACKUP_MAX } from "./platform-api.ts";
import { createPlatform, loadPolicies } from "./platform.ts";
import { inboundMail } from "./mail/inbound.ts";
import { brokerMailSender } from "./mail/outbound.ts";
import { brokerPhoton, photonInbound } from "./mail/photon.ts";
import { egressWarnings } from "./egress-check.ts";
import { feedbackFromEnv } from "./feedback.ts";
import { FREE_CAPACITY, type PilotMode } from "./imessage.ts";
import { createIMessageLine } from "./imessage-line.ts";
import { withMemorySettings } from "../shared/room.ts";
import { httpsOrigin, proxyWarnings, publicServer } from "./server.ts";
import { signerFrom } from "./shortcuts.ts";

process.umask(0o077);
const env = process.env;
withMemorySettings(env, (text) => console.error(`WARNING: ${text}`)); // before anything is opened: it may begin again
for (const warning of [...egressWarnings(env), ...proxyWarnings(env)]) console.error(`WARNING: ${warning}`);
const key = env.IMPEX_PUBLIC_ACCOUNT_KEY ?? "";
if (!/^[a-f\d]{64}$/i.test(key)) throw new Error("Set IMPEX_PUBLIC_ACCOUNT_KEY to 64 hex digits and keep the key with encrypted backups.");
const origin = new URL(env.IMPEX_PUBLIC_ORIGIN ?? "");
if (origin.protocol !== "https:" || origin.href !== `${origin.origin}/`) throw new Error("IMPEX_PUBLIC_ORIGIN must be an HTTPS origin.");

function settings(names: string[]): string[] | undefined {
  const values = names.map((name) => env[name]?.trim() ?? "");
  if (!values.some(Boolean)) return undefined;
  if (!values.every(Boolean)) throw new Error(`Complete the public provider configuration for ${names[0]}.`);
  return values;
}

function integer(name: string, fallback: number, max: number) {
  const raw = env[name] ?? String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max) throw new Error(`Invalid ${name}.`);
  return value;
}

const meta = settings(["IMPEX_PUBLIC_WA_SECRET", "IMPEX_PUBLIC_WA_VERIFY_TOKEN", "IMPEX_PUBLIC_WA_NUMBER_ID", "IMPEX_PUBLIC_WA_VERSION", "IMPEX_PUBLIC_WA_WABA_ID"]);
const whatsappNumber = env.IMPEX_PUBLIC_WA_DISPLAY_NUMBER?.trim();
if (meta && !e164.safeParse(whatsappNumber).success) throw new Error("Set IMPEX_PUBLIC_WA_DISPLAY_NUMBER to the sender phone number in international format.");
const port = integer("IMPEX_PUBLIC_PORT", 7710, 65535);
const accountPath = resolve(env.IMPEX_PUBLIC_DB ?? "data/public/accounts.sqlite");
const accounts = new Accounts(accountPath, Buffer.from(key, "hex"));
const billing = new BillingFirewall(resolve(env.IMPEX_BILLING_DB ?? `${accountPath}.billing`));
if (env.IMPEX_PUBLIC_WA_EMERGENCY_STOP === "1") billing.halt("whatsapp", "historical-billable-status");
const whatsapp = meta && metaWhatsApp({
  appSecret: meta[0]!, verifyToken: meta[1]!, numberId: meta[2]!, version: meta[3]!, wabaId: meta[4]!,
  onBillable: () => { billing.halt("whatsapp", "provider-reported-billable"); },
});
const useBroker = env.IMPEX_PUBLIC_BILLING_BROKER === "1";
const adminToken = env.IMPEX_BILLING_ADMIN_TOKEN;
const assistant = new PublicAssistant(accounts, undefined, integer("IMPEX_PUBLIC_DAILY_CHAT", 100, 100_000));
const verification = useBroker ? brokerVerificationEmail() : undefined;
// The platform (ADR-0096). Public AI stays off until the owner's reviewed provider file names a provider that allows
// end users AND IMPEX_PUBLIC_MODEL_BROKER=1 connects the model broker (ADR-0100), which checks every call again.
const reviewed = loadPolicies(env.IMPEX_PUBLIC_PROVIDERS || undefined);
const backupDir = env.IMPEX_PUBLIC_BACKUP_DIR ? resolve(env.IMPEX_PUBLIC_BACKUP_DIR) : undefined;
// Native email (ADR-0171): off until IMPEX_MAIL=on. Inbound needs the Worker's bearer secret; sending needs the broker's Brevo mail setup.
const mailOn = env.IMPEX_MAIL === "on";
const mailSecrets = [env.IMPEX_MAIL_INBOUND_SECRET, env.IMPEX_MAIL_INBOUND_SECRET_NEXT].filter((x): x is string => Boolean(x));
if (mailSecrets.some((x) => x.length < 32)) throw new Error("IMPEX_MAIL_INBOUND_SECRET must be at least 32 characters.");
// Photon Beta mail (ADR-0178): the signed webhook route needs the project id and at least one webhook signing secret.
const photonProject = env.IMPEX_MAIL_PHOTON_PROJECT_ID?.trim();
const photonSecrets = [env.IMPEX_MAIL_PHOTON_WEBHOOK_SECRET, env.IMPEX_MAIL_PHOTON_WEBHOOK_SECRET_NEXT].filter((x): x is string => Boolean(x));
if (photonProject && !/^pho_prj_[\w-]+$/.test(photonProject)) throw new Error("Invalid IMPEX_MAIL_PHOTON_PROJECT_ID.");
if (photonSecrets.some((x) => !/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(x))) throw new Error("Invalid Photon webhook secret.");
const photonBroker = photonProject && photonSecrets.length && mailOn ? brokerPhoton() : undefined;
// Sending opened for chosen accounts only (comma-separated account ids); unset means every account, as before.
const sendAccounts = env.IMPEX_MAIL_SEND_ACCOUNTS?.trim() ? new Set(env.IMPEX_MAIL_SEND_ACCOUNTS.split(",").map((x) => x.trim()).filter(Boolean)) : undefined;
const shortcutSigner = signerFrom(env);
const platform = createPlatform({
  accounts, ...(shortcutSigner ? { shortcutSigner } : {}), policies: reviewed.policies, candidates: reviewed.candidates,
  // Voice notes go to the broker too (ADR-0170); it refuses unless its provider file allows Groq for end users.
  ...(env.IMPEX_PUBLIC_MODEL_BROKER === "1" ? { providers: brokerModels(), speech: brokerSpeech() } : {}),
  dataDir: resolve(accountPath, ".."), log: console.error,
  memoryLimit: integer("IMPEX_PUBLIC_MEMORY_MAX_MB", 180, 65_536) * 1024 * 1024,
  ...(verification ? { sendCode: (email: string, code: string, purpose: "signup" | "reset") => verification.send(email, code, purpose), signupOpen: () => verification.available("signup") } : {}),
  ...(env.IMPEX_PUBLIC_ADMIN_TOKEN && env.IMPEX_PUBLIC_ADMIN_TOKEN.length >= 32 ? { adminToken: env.IMPEX_PUBLIC_ADMIN_TOKEN } : {}),
  ...(backupDir ? { backupDir } : {}),
  ...(mailOn ? { mail: {
    ...(env.IMPEX_MAIL_DOMAIN ? { domain: env.IMPEX_MAIL_DOMAIN } : {}),
    ...(env.IMPEX_MAIL_SEND === "broker" ? { sender: brokerMailSender() } : {}),
    ...(sendAccounts ? { sendAccounts: (account: string) => sendAccounts.has(account) } : {}),
    ...(photonBroker ? { photon: photonBroker } : {}),
    caps: { perAccountDay: integer("IMPEX_MAIL_SEND_PER_USER_DAY", 10, 1000), globalDay: integer("IMPEX_MAIL_SEND_DAY", 80, 100_000), globalMonth: integer("IMPEX_MAIL_SEND_MONTH", 2400, 1_000_000) },
    limits: { accountBytes: integer("IMPEX_MAIL_ACCOUNT_MB", 50, 4096) * 1024 * 1024 },
  } } : {}),
  // Wishes people text IMPEX reach the owner as a capped digest (ADR-0172); off until IMPEX_PUBLIC_FEEDBACK=1.
  ...(() => { const feedback = feedbackFromEnv(env, resolve(accountPath, ".."), undefined); return feedback ? { feedback } : {}; })(),
});
platform.feedback?.start(5 * 60_000, console.error);
const mail = platform.mail;
if (mail) {
  mail.store.backfill();
  setInterval(() => { void mail.tick().catch(() => console.error("Public mail tick failed.")); }, 30_000).unref();
}
if (backupDir) setInterval(() => {
  platform.jobs.prune();
  platform.store.pruneFiles();
  accounts.attach((db, k) => backup(db, k, backupDir, { keep: 7, maxBytes: BACKUP_MAX })).catch(() => console.error("Public IMPEX backup failed."));
}, 86_400_000).unref();
// The public iMessage line (ADR-0112 pilot, in git since ADR-0283): off unless the operator names a mode and a separate
// Photon project. "operator" admits only the operator's test phones; "public" also needs IMPEX_PUBLIC_IMESSAGE_VERIFIED=1,
// the operator's word that Photon billing, the fallback and a real round trip were checked.
const imessageMode = env.IMPEX_PUBLIC_IMESSAGE?.trim() || "off";
if (!["off", "operator", "public"].includes(imessageMode)) throw new Error("IMPEX_PUBLIC_IMESSAGE must be off, operator or public.");
const photon = imessageMode === "off" ? undefined : settings(["IMPEX_PUBLIC_PHOTON_PROJECT_ID", "IMPEX_PUBLIC_PHOTON_API_KEY", "IMPEX_PUBLIC_PHOTON_WEBHOOK_SECRET"]);
if (imessageMode !== "off" && !photon) throw new Error("Set the IMPEX_PUBLIC_PHOTON_ settings for the iMessage line's own Photon project.");
if (imessageMode === "public" && env.IMPEX_PUBLIC_IMESSAGE_VERIFIED !== "1") {
  throw new Error("Public iMessage stays closed until IMPEX_PUBLIC_IMESSAGE_VERIFIED=1 records that Photon billing, fallback and a real round trip were checked.");
}
// The landing page may live on another HTTPS origin (the apex) than the service; it is accepted for Start IMPEX only.
const landingOrigin = env.IMPEX_PUBLIC_LANDING_ORIGIN?.trim() ? httpsOrigin(env.IMPEX_PUBLIC_LANDING_ORIGIN.trim(), "IMPEX_PUBLIC_LANDING_ORIGIN") : undefined;
const line = photon ? createIMessageLine({
  mode: imessageMode as PilotMode, projectId: photon[0]!, apiKey: photon[1]!, webhookSecret: photon[2]!,
  capacity: integer("IMPEX_PUBLIC_IMESSAGE_CAPACITY", FREE_CAPACITY, FREE_CAPACITY),
  testHandles: (env.IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES ?? "").split(",").map((h) => h.trim()).filter(Boolean),
  accounts, platform, dbFile: resolve(accountPath, "..", "imessage-os.sqlite"), cardUrl: landingOrigin ?? origin.origin,
  ...(env.IMPEX_PUBLIC_CALLS === "off" ? {} : { callOrigin: landingOrigin ?? origin.origin }),
  log: (event, data) => console.error(event, data ? JSON.stringify(data).slice(0, 120) : ""),
}) : undefined;
const imessage = line?.imessage, imessageOs = line?.imessageOs;
const { server, drained } = publicServer({ platform: platform.api, ...(imessage ? { imessage } : {}), ...(imessageOs ? { imessageOs } : {}), ...(line?.callRoutes ? { calls: line.callRoutes } : {}), ...(landingOrigin ? { landingOrigin } : {}),
  accounts, assistant, origin: origin.origin, trustProxy: env.IMPEX_PUBLIC_TRUST_PROXY === "1",
  log: console.error,
  ...(mail && (mailSecrets.length || (photonBroker && photonProject)) ? { mail: {
    ...(mailSecrets.length ? { inbound: inboundMail({
      store: mail.store, accounts, secrets: () => mailSecrets, maxBytes: integer("IMPEX_MAIL_MAX_BYTES", 15 * 1024 * 1024, 25 * 1024 * 1024), log: console.error,
      onStored: (account, id, folder, info) => mail.onStored(account, id, folder, info),
    }) } : {}),
    ...(photonBroker && photonProject ? { photon: photonInbound({
      store: mail.store, accounts, broker: photonBroker, projectId: photonProject, secrets: () => photonSecrets, domain: env.IMPEX_MAIL_DOMAIN ?? "impex.dpdns.org",
      ...(env.IMPEX_MAIL_PHOTON_DOMAIN ? { photonDomain: env.IMPEX_MAIL_PHOTON_DOMAIN } : {}),
      maxBytes: integer("IMPEX_MAIL_MAX_BYTES", 15 * 1024 * 1024, 25 * 1024 * 1024), log: console.error,
      onStored: (account, id, folder, info) => mail.onStored(account, id, folder, info),
    }) } : {}),
  } } : {}),
  billingAdmin: billingAdmin(billing, adminToken, useBroker && adminToken ? (control) => brokerBilling(adminToken, control) : undefined),
  ...(verification ? { verificationEmail: verification, relayWebhook: relayBrokerWebhook } : {}),
  ...(whatsapp && whatsappNumber ? { whatsapp, whatsappNumber } : {}), ...(env.IMPEX_PUBLIC_INSTALLER ? { installer: env.IMPEX_PUBLIC_INSTALLER } : {}),
});
server.listen(port, "127.0.0.1", () => console.log(`Public IMPEX listening on loopback port ${port}.`));
/** Connections the proxy opened ahead: one that never asked anything would keep the server open for ever (E-1306). */
const connections = new Set<Socket>();
server.on("connection", (socket) => { connections.add(socket); socket.once("close", () => connections.delete(socket)); });
function stop() {
  line?.hangUp();
  // The end is an exit: a request of our own that nobody answers would keep the process alive with everything closed.
  server.close(async () => { await drained(); accounts.close(); billing.close(); process.exit(); });
  for (const socket of connections) if (!socket.bytesRead) socket.destroy();
  setTimeout(() => server.closeAllConnections(), 20_000).unref();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
