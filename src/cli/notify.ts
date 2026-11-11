// npm run notify -- "text": send one WhatsApp message to Michael (the first number in IMPEX_WHATSAPP_NUMBERS).
// Needs only WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID; no webhook, tunnel or running agent.
import { loadEnvFile } from "../config/env-file.ts";
import { createWhatsAppApi } from "../whatsapp/whatsapp.ts";

loadEnvFile(".env");
const env = process.env;
const text = process.argv.slice(2).join(" ").trim() || "IMPEX is set up and ready. You dream. IMPEX builds.";
const to = (env.IMPEX_WHATSAPP_NUMBERS ?? "").split(",")[0]?.replace(/[\s+()-]/g, "") ?? "";
const missing = [
  ...(env.WHATSAPP_TOKEN?.trim() ? [] : ["WHATSAPP_TOKEN"]),
  ...(env.WHATSAPP_PHONE_NUMBER_ID?.trim() ? [] : ["WHATSAPP_PHONE_NUMBER_ID"]),
  ...(/^\d{6,15}$/.test(to) ? [] : ["IMPEX_WHATSAPP_NUMBERS"]),
];
if (missing.length) {
  console.error(`Cannot send: set ${missing.join(", ")} in .env (see IMPEX-GUIDE.txt, WhatsApp).`);
  process.exitCode = 1;
} else {
  try {
    await createWhatsAppApi({ token: env.WHATSAPP_TOKEN!.trim(), phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!.trim(), version: env.WHATSAPP_API_VERSION?.trim() || "v24.0" }).sendText(to, text);
    console.log(`Sent to +${to}.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    console.error("If it says the message is outside the allowed window: send any WhatsApp message from your phone to the IMPEX number first, then run this again (Meta allows free-form messages only within 24 hours of your last message).");
    process.exitCode = 1;
  }
}
