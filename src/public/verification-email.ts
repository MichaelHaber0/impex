import { createHash } from "node:crypto";
import type { BillingFirewall } from "../billing/firewall.ts";

export function brevoVerificationEmail(o: {
  key: string;
  sender: string;
  account: string;
  keySha256: string;
  billing: BillingFirewall;
  subject: (email: string) => string;
  fetch?: typeof fetch;
}) {
  const verifiedKey = /^\d{1,32}$/.test(o.account) && createHash("sha256").update(o.key).digest("hex") === o.keySha256;
  const request = (email: string) => ({ service: "brevo", operation: "verify-email", account: o.account, user: o.subject(email) });
  return {
    async send(email: string, code: string): Promise<boolean> {
      try {
        if (!verifiedKey) return o.billing.block(request(email), "unverified-provider-key").allowed;
        if (!o.billing.reserve(request(email)).allowed) return false;
        const response = await (o.fetch ?? fetch)("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: { "api-key": o.key, "content-type": "application/json" },
          body: JSON.stringify({
            sender: { email: o.sender, name: "IMPEX" },
            to: [{ email }],
            subject: "Your IMPEX verification code",
            textContent: `Your IMPEX code is ${code}. It expires in 10 minutes. Enter it only on the IMPEX site.`,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        if (response.status === 402 || response.status === 429) o.billing.halt("brevo", `provider-rejected-quota-${response.status}`);
        // A lost or rejected response does not return the reservation or cause a retry.
        return response.status === 201;
      } catch {
        return false;
      }
    },
  };
}
