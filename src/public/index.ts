import { resolve } from "node:path";
import { brokerBilling, brokerVerificationEmail, relayBrokerWebhook } from "../billing/broker-client.ts";
import { BillingFirewall } from "../billing/firewall.ts";
import { Accounts } from "./accounts.ts";
import { PublicAssistant } from "./assistant.ts";
import { billingAdmin } from "./billing-admin.ts";
import { e164, metaWhatsApp } from "./providers.ts";
import { publicServer } from "./server.ts";

process.umask(0o077);
const env = process.env;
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
const { server, drained } = publicServer({
  accounts, assistant, origin: origin.origin, trustProxy: env.IMPEX_PUBLIC_TRUST_PROXY === "1",
  log: console.error,
  billingAdmin: billingAdmin(billing, adminToken, useBroker && adminToken ? (control) => brokerBilling(adminToken, control) : undefined),
  ...(useBroker ? { verificationEmail: brokerVerificationEmail(), relayWebhook: relayBrokerWebhook } : {}),
  ...(whatsapp && whatsappNumber ? { whatsapp, whatsappNumber } : {}), ...(env.IMPEX_PUBLIC_INSTALLER ? { installer: env.IMPEX_PUBLIC_INSTALLER } : {}),
});
server.listen(port, "127.0.0.1", () => console.log(`Public IMPEX listening on loopback port ${port}.`));
function stop() { server.close(async () => { await drained(); accounts.close(); billing.close(); }); }
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
